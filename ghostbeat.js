/*
 * Ghostbeat core (browser and Node).
 * Finds the heartbeat hidden in brainwave (EEG) recordings.
 * Made by Kaustav Sharma. Not a medical device.
 *
 * Same method as the Python package (ghostbeat/heartbeat.py):
 *   1. band pass 12 to 40 Hz, where the heart blip in EEG is sharpest
 *   2. estimate the heart period per 30 s window from the repeating pattern
 *   3. build a median beat template from the clearest blips
 *   4. keep the best template matches that fit the local rhythm
 *
 * Everything here is pure computation on numbers already in memory.
 * There is no network code in this file.
 */
(function (root) {
  "use strict";

  /** Error with a message that is safe and friendly to show to a person. */
  class GhostbeatError extends Error {
    constructor(message) { super(message); this.name = "GhostbeatError"; }
  }

  const LIMITS = {
    maxSignals: 512,          // EDF channels
    maxSamplesPerRecord: 1e6, // per channel per data record
    minSeconds: 60,           // shortest recording worth analysing
  };

  // ------------------------------------------------------------------ EDF

  /**
   * Parse an EDF or EDF+ file held in an ArrayBuffer.
   * Every header field is checked before any data is read, so a damaged or
   * hostile file produces a clear GhostbeatError, never a crash or a hang.
   * Returns { start, signals, read(i, maxS), durationS, warnings }.
   */
  function readEDF(buf) {
    if (!(buf instanceof ArrayBuffer)) throw new GhostbeatError("Expected file data.");
    if (buf.byteLength < 256) throw new GhostbeatError("This file is too small to be an EDF recording.");
    const u8 = new Uint8Array(buf);
    const text = (a, n) => {
      let s = "";
      for (let i = a; i < a + n; i++) { const c = u8[i]; s += c >= 32 && c < 127 ? String.fromCharCode(c) : " "; }
      return s.trim();
    };
    const int = (a, n, what) => {
      const s = text(a, n);
      if (!/^-?\d+$/.test(s)) throw new GhostbeatError(`This is not a valid EDF file (bad ${what}).`);
      return parseInt(s, 10);
    };
    const num = (s, what) => {
      const v = Number(s);
      if (s === "" || !Number.isFinite(v)) throw new GhostbeatError(`This is not a valid EDF file (bad ${what}).`);
      return v;
    };
    // EDF stores 16 bit samples. BDF (BioSemi, OpenBCI) is the same layout with 24 bit samples.
    const isBDF = u8[0] === 0xff && text(1, 7) === "BIOSEMI";
    if (!isBDF && text(0, 8) !== "0") throw new GhostbeatError("This is not an EDF or BDF file (wrong version field).");
    const bps = isBDF ? 3 : 2;

    const warnings = [];
    const ns = int(252, 4, "channel count");
    if (ns < 1 || ns > LIMITS.maxSignals) throw new GhostbeatError(`This file says it has ${ns} channels, which is not supported.`);
    const headerBytes = 256 + ns * 256;
    if (buf.byteLength < headerBytes) throw new GhostbeatError("This EDF file is cut short inside its header.");
    if (/^[EB]DF\+D/.test(text(192, 44))) warnings.push("This recording has gaps (EDF+D). Times after a gap may be shifted.");
    const recDur = num(text(244, 8), "record duration");
    if (!(recDur > 0)) throw new GhostbeatError("This EDF file has an invalid record duration.");

    let o = 256;
    const field = (len) => { const out = []; for (let i = 0; i < ns; i++) { out.push(text(o, len)); o += len; } return out; };
    const labels = field(16);
    field(80);                                    // transducer type, not needed
    const dims = field(8);
    // Scaling fields: some real files break the rules here (CAP night ins1).
    // Fall back to EDF defaults with a warning instead of refusing the file.
    let patched = false;
    const soft = (s, d) => { const v = Number(s); if (s === "" || !Number.isFinite(v)) { patched = true; return d; } return v; };
    const pmin = field(8).map(s => soft(s, NaN)), pmax = field(8).map(s => soft(s, NaN));
    const dmin = field(8).map(s => soft(s, isBDF ? -8388608 : -32768)), dmax = field(8).map(s => soft(s, isBDF ? 8388607 : 32767));
    field(80);                                    // prefiltering, not needed
    const spr = field(8).map(s => num(s, "samples per record"));
    if (spr.some(v => !Number.isInteger(v) || v < 1 || v > LIMITS.maxSamplesPerRecord)) {
      throw new GhostbeatError("This EDF file has an invalid number of samples per record.");
    }

    const recSamples = spr.reduce((a, b) => a + b, 0);
    const fitRecords = Math.floor((buf.byteLength - headerBytes) / (bps * recSamples));
    const declared = parseInt(text(236, 8), 10);
    const nrec = Number.isFinite(declared) && declared > 0 ? Math.min(declared, fitRecords) : fitRecords;
    if (Number.isFinite(declared) && declared > fitRecords) warnings.push("The file is shorter than its header says. The part that exists was used.");
    if (nrec < 1) throw new GhostbeatError("This EDF file has a header but no recorded data.");

    const before = []; let acc = 0;
    for (const v of spr) { before.push(acc); acc += v; }
    if (patched) warnings.push("Some scaling fields in this file break the EDF rules. Defaults were used, so signal sizes may be off, but timing is unaffected.");
    const signals = labels.map((label, i) => {
      const dRange = dmax[i] - dmin[i];
      const okScale = Number.isFinite(pmin[i]) && Number.isFinite(pmax[i]) && pmax[i] !== pmin[i] && dRange !== 0;
      const gain = okScale ? (pmax[i] - pmin[i]) / dRange : 1;
      return { idx: i, label: label || `Channel ${i + 1}`, unit: dims[i], fs: spr[i] / recDur, n: spr[i] * nrec,
               gain, offset: okScale ? pmin[i] - dmin[i] * gain : 0 };
    });
    const dv = new DataView(buf, headerBytes);

    /** Read channel i as physical values (Float32Array), optionally only the first maxS seconds. */
    function read(i, maxS = Infinity) {
      const s = signals[i];
      if (!s) throw new GhostbeatError("Unknown channel.");
      const recs = Math.min(nrec, Math.ceil(maxS / recDur));
      const out = new Float32Array(spr[i] * recs);
      for (let r = 0; r < recs; r++) {
        const base = (r * recSamples + before[i]) * bps;
        if (bps === 2) {
          for (let j = 0; j < spr[i]; j++) out[r * spr[i] + j] = dv.getInt16(base + j * 2, true) * s.gain + s.offset;
        } else {
          for (let j = 0; j < spr[i]; j++) {
            const k = base + j * 3;
            const v = (dv.getUint8(k) | (dv.getUint8(k + 1) << 8) | (dv.getInt8(k + 2) << 16));
            out[r * spr[i] + j] = v * s.gain + s.offset;
          }
        }
      }
      return out;
    }
    /**
     * Write physical values x back into channel i of out (a copy of the
     * original file, same layout). Values are turned back into the file's own
     * digital units and held inside its digital range, so the copy stays a
     * valid EDF or BDF that any reader opens.
     */
    function write(out, i, x) {
      const s = signals[i];
      if (!s) throw new GhostbeatError("Unknown channel.");
      if (!(out instanceof ArrayBuffer) || out.byteLength !== buf.byteLength) throw new GhostbeatError("The copy must be the same size as the original.");
      const w = new DataView(out, headerBytes), lo = Math.min(dmin[i], dmax[i]), hi = Math.max(dmin[i], dmax[i]);
      const n = Math.min(x.length, spr[i] * nrec);
      for (let k = 0; k < n; k++) {
        const r = Math.floor(k / spr[i]), j = k - r * spr[i], at = (r * recSamples + before[i] + j) * bps;
        let d = Math.round((x[k] - s.offset) / s.gain);
        if (!Number.isFinite(d)) continue;
        d = d < lo ? lo : d > hi ? hi : d;
        if (bps === 2) w.setInt16(at, d, true);
        else { w.setUint8(at, d & 0xff); w.setUint8(at + 1, (d >> 8) & 0xff); w.setUint8(at + 2, (d >> 16) & 0xff); }
      }
    }
    const start = { date: text(168, 8), time: text(176, 8) };
    return { start, signals, read, write, isBDF, durationS: nrec * recDur, warnings };
  }

  // -------------------------------------------------------------- filters

  /** Second order Butterworth section (RBJ cookbook). */
  function biquad(type, f0, fs) {
    const w = 2 * Math.PI * f0 / fs, c = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2);
    const b = type === "lp" ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
    const a0 = 1 + al;
    return [b[0] / a0, b[1] / a0, b[2] / a0, (-2 * c) / a0, (1 - al) / a0];
  }
  function runBiquad(x, k) {
    const y = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = k[0] * x[i] + k[1] * x1 + k[2] * x2 - k[3] * y1 - k[4] * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  const reverse = (x) => { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[x.length - 1 - i]; return y; };
  function filtfilt(x, stages) {
    let y = x;
    for (const k of stages) y = runBiquad(y, k);
    y = reverse(y);
    for (const k of stages) y = runBiquad(y, k);
    return reverse(y);
  }
  /** Zero phase band pass. The upper edge is capped below the Nyquist rate. */
  function bandpass(x, fs, lo, hi) {
    hi = Math.min(hi, 0.45 * fs);
    if (!(lo < hi)) throw new GhostbeatError(`A sampling rate of ${fs} Hz is too low for this analysis.`);
    const hp = biquad("hp", lo, fs), lp = biquad("lp", hi, fs);
    return filtfilt(x, [hp, hp, lp, lp]);
  }
  function movingAverage(x, n) {
    n = Math.max(1, Math.round(n));
    const y = new Float32Array(x.length), h = n >> 1, c = new Float64Array(x.length + 1);
    for (let i = 0; i < x.length; i++) c[i + 1] = c[i] + x[i];
    for (let i = 0; i < x.length; i++) {
      const a = Math.max(0, i - h), b = Math.min(x.length, i - h + n);
      y[i] = (c[b] - c[a]) / n;
    }
    return y;
  }

  // ---------------------------------------------------------------- stats

  function median(a) {
    const s = Float64Array.from(a).sort(), m = s.length >> 1;
    return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN;
  }
  function percentile(a, p) {
    const s = Float64Array.from(a).sort();
    if (!s.length) return NaN;
    const k = (s.length - 1) * p / 100, f = Math.floor(k);
    return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (k - f);
  }
  function std(x) {
    let m = 0; for (const v of x) m += v; m /= x.length || 1;
    let s = 0; for (const v of x) s += (v - m) ** 2;
    return Math.sqrt(s / (x.length || 1));
  }
  /** Copy, replacing any non finite sample with 0, so one bad value can't poison the filters. */
  function sanitize(x) {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) y[i] = Number.isFinite(x[i]) ? x[i] : 0;
    return y;
  }
  function check(x, fs, what) {
    if (!(fs > 0) || !Number.isFinite(fs)) throw new GhostbeatError(`The ${what} has an invalid sampling rate.`);
    if (x.length < LIMITS.minSeconds * fs) throw new GhostbeatError(`The ${what} is too short. At least ${LIMITS.minSeconds} seconds are needed.`);
    return sanitize(x);
  }

  // ------------------------------------------------------------ heartbeats

  /**
   * Heart period (s) and its strength (0 to 1) from the envelope's autocorrelation.
   * Lessons from real nights: remove the envelope's slow drift first (or noise
   * looks most "periodic" at the shortest lag and the heart rate comes out
   * far too high), and only accept a true peak, not the edge of the range.
   * The range is 0.5 to 1.6 s: sleeping heart rates of 37 to 120 bpm.
   */
  function localPeriod(env, fs) {
    const step = Math.max(1, Math.floor(fs / 64)), raw = [];
    for (let i = 0; i < env.length; i += step) raw.push(env[i]);
    const f2 = fs / step, n = raw.length;
    const slow = movingAverage(Float32Array.from(raw), 2 * f2), e = new Float64Array(n);
    let m = 0; for (let i = 0; i < n; i++) { e[i] = raw[i] - slow[i]; m += e[i]; } m /= n || 1;
    let a0 = 0; for (let i = 0; i < n; i++) { e[i] -= m; a0 += e[i] * e[i]; }
    if (!(a0 > 0)) return [null, 0];
    const lo = Math.round(0.5 * f2), hi = Math.round(1.6 * f2);
    if (hi + 1 >= n) return [null, 0];
    const ac = new Float64Array(hi + 2);
    for (let k = lo - 1; k <= hi + 1; k++) { let s = 0; for (let i = 0; i + k < n; i++) s += e[i] * e[i + k]; ac[k] = s / a0; }
    let best = -Infinity, bk = -1;
    for (let k = lo; k <= hi; k++) if (ac[k] > ac[k - 1] && ac[k] >= ac[k + 1] && ac[k] > best) { best = ac[k]; bk = k; }
    return bk < 0 ? [null, 0] : [bk / f2, Math.max(0, best)];
  }

  /** Typical size of a signal (median absolute deviation, sampled for speed). */
  function spread(x) {
    const step = Math.max(1, Math.floor(x.length / 200000)), s = [];
    for (let i = 0; i < x.length; i += step) s.push(x[i]);
    const m = median(s);
    return 1.4826 * median(s.map(v => Math.abs(v - m)));
  }

  /** Filtered signal and an energy envelope clipped at 4x the typical level, so movement can't drown the heart. */
  function envelope(x, fs) {
    const f = bandpass(x, fs, 12, 40), lim = 4 * spread(f) + 1e-12;
    return [f, movingAverage(f.map(v => { const c = Math.max(-lim, Math.min(lim, v)); return c * c; }), 0.06 * fs)];
  }

  /** How strongly a channel repeats at a heart rhythm (0 to 1). Picks the best channel without an ECG. */
  function periodicity(x, fs) {
    x = check(x, fs, "channel");
    if (std(x) < 1e-9) return 0;
    const [, env] = envelope(x, fs), n = Math.round(30 * fs), sc = [];
    for (let i = 0; i + n <= env.length; i += n) sc.push(localPeriod(env.subarray(i, i + n), fs)[1]);
    return sc.length ? median(sc) : 0;
  }

  /** Local maxima above thr, at least dist samples apart (taller wins). */
  function findPeaks(x, thr, dist) {
    const c = [];
    for (let i = 1; i < x.length - 1; i++) if (x[i] > thr && x[i] >= x[i - 1] && x[i] > x[i + 1]) c.push(i);
    if (dist <= 1) return c;
    const order = c.slice().sort((a, b) => x[b] - x[a]), taken = new Uint8Array(x.length), keep = [];
    for (const p of order) {
      let ok = true;
      for (let j = Math.max(0, p - dist + 1); j < Math.min(x.length, p + dist); j++) if (taken[j]) { ok = false; break; }
      if (ok) { taken[p] = 1; keep.push(p); }
    }
    return keep.sort((a, b) => a - b);
  }

  /**
   * Find heartbeats in one EEG channel.
   * Returns { beats: sample indices, quality: 0 to 1 }. A flat channel or one
   * with no heart rhythm returns no beats instead of throwing.
   * onProgress(fraction) is called now and then; shouldStop() can cancel.
   */
  function findHeartbeats(x, fs, onProgress, shouldStop) {
    x = check(x, fs, "brainwave channel");
    if (std(x) < 1e-9) return { beats: [], quality: 0 };
    const [f, env] = envelope(x, fs), n = Math.round(30 * fs), periods = [];
    for (let i = 0; i < f.length; i += n) {
      const [p, s] = localPeriod(env.subarray(i, i + n), fs);
      periods.push(p !== null && s > 0.05 ? p : NaN);
      if (onProgress) onProgress(0.4 * i / f.length);
      if (shouldStop && shouldStop()) throw new GhostbeatError("Stopped.");
    }
    const ok = periods.filter(Number.isFinite);
    if (!ok.length) return { beats: [], quality: 0 };
    const med = median(ok), per = periods.map(p => (Number.isFinite(p) ? p : med));
    const periodAt = i => per[Math.min(per.length - 1, Math.floor(i / n))];

    let beats = findPeaks(env, -Infinity, Math.round(0.6 * med * fs));
    const half = Math.round(0.15 * fs), L = 2 * half;
    let quality = 0;
    for (let it = 0; it < 2; it++) {
      const good = beats.filter(b => b > half && b < f.length - half);
      if (good.length < 10) return { beats: [], quality: 0 };
      const em = median(good.map(b => env[b]));
      const strong = good.filter(b => env[b] >= em).slice(0, 4000);
      // median template: one movement spike or loose electrode can't take it over
      const t = new Float32Array(L), col = new Float32Array(strong.length);
      for (let j = 0; j < L; j++) {
        for (let k = 0; k < strong.length; k++) col[k] = f[strong[k] - half + j];
        t[j] = median(col);
      }
      let tm = 0; for (const v of t) tm += v; tm /= L;
      let tn = 0; for (let j = 0; j < L; j++) { t[j] -= tm; tn += t[j] * t[j]; }
      tn = Math.sqrt(tn) || 1;
      for (let j = 0; j < L; j++) t[j] /= tn;

      const e2 = movingAverage(f.map(v => v * v), L), ncc = new Float32Array(f.length);
      for (let i = half; i < f.length - half; i++) {
        let s = 0; const a = i - half;
        for (let j = 0; j < L; j++) s += f[a + j] * t[j];
        ncc[i] = s / (Math.sqrt(e2[i] * L) + 1e-12);
        if ((i & 0xffff) === 0) {
          if (onProgress) onProgress(0.4 + 0.3 * it + 0.3 * i / f.length);
          if (shouldStop && shouldStop()) throw new GhostbeatError("Stopped.");
        }
      }
      const sample = ncc.filter((_, i) => i % 7 === 0), m = median(sample);
      const mad = median(sample.map(v => Math.abs(v - m)));
      const peaks = findPeaks(ncc, m + 1.5 * mad, Math.max(1, Math.round(0.6 * percentile(per, 10) * fs)));
      const keep = [];
      for (const p of peaks) {                     // of two close peaks keep the stronger
        const last = keep[keep.length - 1];
        if (last !== undefined && (p - last) / fs < 0.7 * periodAt(p)) { if (ncc[p] > ncc[last]) keep[keep.length - 1] = p; }
        else keep.push(p);
      }
      beats = keep;
      quality = keep.length ? median(keep.map(b => ncc[b])) : 0;
    }
    return { beats, quality };
  }

  /** Pan Tompkins style detector for a real ECG channel (the answer key). */
  function detectECG(x, fs) {
    x = check(x, fs, "heart channel");
    const f = bandpass(x, fs, 5, 20), d = new Float32Array(f.length);
    for (let i = 1; i < f.length; i++) d[i] = (f[i] - f[i - 1]) ** 2;
    const e = movingAverage(d, 0.15 * fs), blk = Math.round(10 * fs), out = [];
    for (let a = 0; a < e.length; a += blk) {
      const seg = e.subarray(a, a + blk), thr = 0.3 * percentile(seg.filter((_, i) => i % 3 === 0), 98);
      for (const p of findPeaks(seg, thr, Math.round(0.3 * fs))) out.push(a + p);
    }
    // Snap to the R wave tip, always on the same wave. Polarity is decided for
    // the whole night; a 60 s block only overrides it when it clearly points
    // the other way (a lead that flipped). Beat by beat choice moved some
    // beats by tens of milliseconds on real nights.
    const w = Math.round(0.08 * fs), ref = [], pblk = Math.round(60 * fs), ups = [], downs = [];
    for (const p of out) {
      let mx = -Infinity, mn = Infinity;
      for (let j = Math.max(0, p - w); j < Math.min(f.length, p + w); j++) { if (f[j] > mx) mx = f[j]; if (f[j] < mn) mn = f[j]; }
      ups.push(mx); downs.push(-mn);
    }
    const night = median(ups) >= median(downs) ? 1 : -1;
    for (let a = 0, k = 0; a < f.length; a += pblk) {
      const k0 = k;
      while (k < out.length && out[k] < a + pblk) k++;
      if (k === k0) continue;
      const u = median(ups.slice(k0, k)), d = median(downs.slice(k0, k));
      const sign = night > 0 && d > 1.5 * u ? -1 : night < 0 && u > 1.5 * d ? 1 : night;
      for (let q = k0; q < k; q++) {
        const p = out[q];
        let bi = p, bv = -Infinity;
        for (let j = Math.max(0, p - w); j < Math.min(f.length, p + w); j++) if (sign * f[j] > bv) { bv = sign * f[j]; bi = j; }
        ref.push(bi);
      }
    }
    return Array.from(new Set(ref)).sort((a, b) => a - b);
  }

  /** Sensitivity, precision and F1 of found beats against reference beats (within tol seconds). */
  function score(found, ref, fs, tol = 0.05) {
    const t = Math.round(tol * fs), used = new Uint8Array(found.length);
    let tp = 0, j = 0;
    for (const r of ref) {
      while (j < found.length && found[j] < r - t) j++;
      for (let k = j; k < found.length && found[k] <= r + t; k++) if (!used[k]) { used[k] = 1; tp++; break; }
    }
    const sensitivity = ref.length ? tp / ref.length : NaN, precision = found.length ? tp / found.length : NaN;
    const f1 = found.length && ref.length && sensitivity + precision ? 2 * sensitivity * precision / (sensitivity + precision) : 0;
    return { sensitivity, precision, f1 };
  }

  /** [[time s, bpm], ...] from beats, with impossible intervals removed. */
  function heartRateCurve(beats, fs) {
    const raw = [];
    for (let i = 1; i < beats.length; i++) {
      const rr = (beats[i] - beats[i - 1]) / fs;
      if (rr >= 0.3 && rr <= 2) raw.push([(beats[i] + beats[i - 1]) / 2 / fs, 60 / rr]);
    }
    return raw.filter((p, i) => {
      const m = median(raw.slice(Math.max(0, i - 3), i + 4).map(q => q[1]));
      return Math.abs(p[1] - m) < 0.25 * m;
    });
  }

  // ------------------------------------------------------------ confidence

  /** Limits calibrated on hard practice nights: pure noise never passed them. */
  const CONFIDENT = { rhythm: 0.12, agree: 0.15, steady: 0.20 };

  /**
   * For each 30 s window: is the heartbeat clear enough to trust?
   * Needs a clear rhythm, beats that agree with it within 15%, and steady
   * spacing. Returns [{ startS, rhythm, ok }].
   */
  function confidence(x, fs, beats) {
    x = check(x, fs, "brainwave channel");
    if (std(x) < 1e-9) return [];
    const [, env] = envelope(x, fs), n = Math.round(30 * fs), out = [];
    let j = 0;
    for (let i = 0; i + n <= env.length; i += n) {
      const [p, strength] = localPeriod(env.subarray(i, i + n), fs);
      let ok = p !== null && strength >= CONFIDENT.rhythm;
      while (j < beats.length && beats[j] < i) j++;
      const inWin = []; for (let k = j; k < beats.length && beats[k] < i + n; k++) inWin.push(beats[k]);
      if (ok) {
        const rr = []; for (let k = 1; k < inWin.length; k++) rr.push((inWin[k] - inWin[k - 1]) / fs);
        if (rr.length < 5) ok = false;
        else { const med = median(rr); ok = Math.abs(med - p) / p <= CONFIDENT.agree && std(rr) / med <= CONFIDENT.steady; }
      }
      out.push({ startS: i / fs, rhythm: strength, ok });
    }
    return out;
  }

  /**
   * A night needs at least this share of sure windows before any are trusted.
   * On 10 real CAP nights, nights below it had a few scattered "sure" windows
   * that were often wrong, while nights above it were right 98% of the time.
   */
  const MIN_SURE_SHARE = 0.02;
  function nightGate(windows) {
    if (!windows.length) return windows;
    const share = windows.filter(w => w.ok).length / windows.length;
    return share < MIN_SURE_SHARE ? windows.map(w => ({ ...w, ok: false, gated: true })) : windows;
  }

  /** Keep only beats inside confident windows. */
  function confidentBeats(beats, windows, fs) {
    return beats.filter(b => { const w = windows[Math.floor(b / fs / 30)]; return w && w.ok; });
  }

  // ----------------------------------------------------------- heart leak

  const LEAK_LEVELS = [[1.0, "strong"], [0.4, "clear"], [0.15, "slight"]];   // blip size compared with brainwaves

  /**
   * Heart leak meter for one EEG channel, using real heart beats (samples at
   * this channel's rate). Averaging around every beat cancels the brainwaves
   * and leaves the heart's own blip. Returns its size, the channel's typical
   * level, their ratio, a plain level word and the blip (for a small chart).
   */
  function heartLeak(x, fs, beats, halfS = 0.25) {
    x = sanitize(x);
    if (std(x) < 1e-9) return { level: "flat channel" };
    const f = bandpass(x, fs, 1, 40), h = Math.round(halfS * fs);
    let b = beats.filter(q => q > h && q < f.length - h);
    if (b.length < 50) return { level: "unknown" };
    if (b.length > 6000) { const k = b.length / 6000; b = Array.from({ length: 6000 }, (_, i) => b[Math.floor(i * k)]); }
    const L = 2 * h, blip = new Float32Array(L), col = new Float32Array(b.length);
    for (let j = 0; j < L; j++) { for (let k = 0; k < b.length; k++) col[k] = f[b[k] - h + j]; blip[j] = median(col); }
    const mid = median(blip); for (let j = 0; j < L; j++) blip[j] -= mid;
    let mx = -Infinity, mn = Infinity; for (const v of blip) { if (v > mx) mx = v; if (v < mn) mn = v; }
    const sds = b.filter((_, i) => i % 4 === 0).map(q => std(f.subarray(q - h, q + h)));
    const p2p = mx - mn, background = median(sds), ratio = background > 0 ? p2p / background : NaN;
    const level = (LEAK_LEVELS.find(([lim]) => ratio >= lim) || [0, "none"])[1];
    const stepB = Math.max(1, Math.floor(L / 100)), shape = [];
    for (let j = 0; j < L; j += stepB) shape.push([(j - h) / fs * 1000, blip[j]]);
    return { blipP2p: p2p, background, leakRatio: ratio, level, beatsUsed: b.length, shape };
  }

  /**
   * Remove the heart blip from one EEG channel. Every 5 minutes the median
   * blip around the real heartbeats is learned and subtracted at each beat
   * (same method as the Python toolkit's remove_heartbeats). The template is
   * tilted so it starts and ends at zero, which leaves no steps behind.
   */
  function removeHeartbeats(x, beats, fs, blockS = 300, halfS = 0.3) {
    const y = Float32Array.from(x), h = Math.round(halfS * fs), blk = Math.round(blockS * fs), L = 2 * h;
    const tmpl = new Float32Array(L);
    for (let a = 0; a < y.length; a += blk) {
      const bb = beats.filter(b => b >= Math.max(a, h) && b < Math.min(a + blk, y.length - h));
      if (bb.length < 10) continue;
      const col = new Float32Array(bb.length);
      for (let j = 0; j < L; j++) { for (let k = 0; k < bb.length; k++) col[k] = x[bb[k] - h + j]; tmpl[j] = median(col); }
      const t0 = tmpl[0], t1 = tmpl[L - 1];
      for (let j = 0; j < L; j++) tmpl[j] -= t0 + (t1 - t0) * j / (L - 1);
      for (const b of bb) for (let j = 0; j < L; j++) y[b - h + j] -= tmpl[j];
    }
    return y;
  }

  /** Channels measured against an ear or mastoid (C4-A1) carry far more heart. */
  function isReferenced(label) {
    return /^(EEG)?[A-Z]{1,2}\d*Z?[-:]?(A1|A2|M1|M2)$/.test(String(label).replace(/\s+/g, "").toUpperCase());
  }

  // ------------------------------------------------------- health and rhythm

  /** Power at one frequency, averaged over 4 s pieces of the first 10 minutes (Goertzel). */
  function powerAt(x, fs, hz) {
    const L = Math.round(4 * fs), w = 2 * Math.cos(2 * Math.PI * hz / fs);
    let total = 0, count = 0;
    for (let a = 0; a + L <= Math.min(x.length, 600 * fs); a += L) {
      let s1 = 0, s2 = 0;
      for (let i = 0; i < L; i++) { const s0 = x[a + i] + w * s1 - s2; s2 = s1; s1 = s0; }
      total += s1 * s1 + s2 * s2 - w * s1 * s2; count++;
    }
    return count ? total / count : 0;
  }

  /**
   * Recording health check for one channel: flat, clipped, mains hum or
   * heart in the signal. Returns { status, clipped, mains, rhythm }.
   */
  function health(x, fs, rhythm) {
    x = sanitize(x);
    if (x.length < 10 * fs) return { status: "too short" };
    if (std(x) < 1e-9) return { status: "flat", clipped: 0, mains: 0, rhythm };
    let lo = Infinity, hi = -Infinity; for (const v of x) { if (v < lo) lo = v; if (v > hi) hi = v; }
    let atEdge = 0; for (const v of x) if (v <= lo + 1e-9 || v >= hi - 1e-9) atEdge++;
    const clipped = atEdge / x.length;
    let mains = 0;
    if (fs >= 130) for (const hz of [50, 60]) {
      const side = [-4, -3, 3, 4].map(d => powerAt(x, fs, hz + d)).reduce((a, b) => a + b) / 4 + 1e-20;
      mains = Math.max(mains, powerAt(x, fs, hz) / side);
    }
    const status = clipped > 0.01 ? "clipped" : mains > 10 ? "mains hum" : rhythm >= CONFIDENT.rhythm ? "heart in signal" : "good";
    return { status, clipped, mains, rhythm };
  }

  /** Heart rate and variability from beats. Wellness numbers, not medical ones. */
  function heartRhythm(beats, fs) {
    const t = beats.map(b => b / fs), rr = [];
    for (let i = 1; i < t.length; i++) rr.push(t[i] - t[i - 1]);
    if (rr.length < 10) return null;
    const ok = rr.map((v, i) => v > 0.3 && v < 2 && Math.abs(v - median(rr.slice(Math.max(0, i - 2), i + 3))) < 0.2 * v);
    const good = rr.filter((_, i) => ok[i]), succ = [];
    for (let i = 1; i < rr.length; i++) if (ok[i] && ok[i - 1]) succ.push(rr[i] - rr[i - 1]);
    const blocks = [];
    for (let a = t[0]; a < t[t.length - 1]; a += 300) {
      const v = rr.filter((r, i) => ok[i] && t[i + 1] >= a && t[i + 1] < a + 300);
      if (v.length > 20) blocks.push(60 / median(v));
    }
    return {
      beats: beats.length,
      medianBpm: good.length ? 60 / median(good) : NaN,
      lowBpm: blocks.length ? Math.min(...blocks) : NaN, highBpm: blocks.length ? Math.max(...blocks) : NaN,
      rmssdMs: succ.length ? 1000 * Math.sqrt(succ.reduce((a, b) => a + b * b, 0) / succ.length) : NaN,
      sdnnMs: good.length > 1 ? 1000 * std(good) : NaN,
    };
  }

  // ------------------------------------------------------------- channels

  const NOT_BRAIN = /annotation|emg|eog|resp|spo2|sao2|flow|thor|abdo|pleth|light|pos|snore|leg|plm|mic|status|event|loc|roc|termist|torace|addome|dx|sx|chin|ecg|ekg/i;
  const SCALP = /^(eeg\s*)?(fp|af|fc|cp|po|tp|ft|f|c|p|o|t)\d*z?(\s*[-:]?\s*(fp|af|fc|cp|po|tp|ft|f|c|p|o|t|a|m)\d*z?)?(\b|$)/i;
  const isECG = l => /ecg|ekg/i.test(l);
  const isEEGlike = l => !NOT_BRAIN.test(l) && SCALP.test(l.trim());
  const isEEGloose = l => !NOT_BRAIN.test(l);

  const api = { GhostbeatError, LIMITS, CONFIDENT, MIN_SURE_SHARE, readEDF, bandpass, findHeartbeats, detectECG, score,
                heartRateCurve, periodicity, confidence, nightGate, confidentBeats, heartLeak, removeHeartbeats, isReferenced, health,
                heartRhythm, isECG, isEEGlike, isEEGloose, median };
  root.Ghostbeat = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
