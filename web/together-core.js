/*
 * Ghostbeat Together core (browser and Node).
 * Two people, one ordinary webcam: finds each person's pulse in the tiny
 * colour changes of their skin, their breathing in the rise and fall of their
 * shoulders, then checks whether the two hearts and the two breaths move
 * together more than chance would give, and who leads whom.
 * Made by Kaustav Sharma. For learning and wellness. Not a medical device.
 *
 * Everything here is pure computation on numbers already in memory.
 * There is no network code and no video is stored: only a few averages per
 * frame (mean skin colour, face position, shoulder shift).
 */
(function (root) {
  "use strict";

  const FS = 30;            // analysis rate for camera signals (frames per second)
  const RATE_FS = 4;        // rate for heart rate and breathing series
  const PULSE_BAND = [0.7, 3.0];   // 42 to 180 beats a minute
  const BREATH_BAND = [0.07, 0.7]; // about 4 to 42 breaths a minute
  const MAX_LAG_S = 4;      // how far apart in time two hearts may follow each other
  const SURROGATES = 199;   // chance check: number of stand in pairings

  // ------------------------------------------------------------- helpers

  const mean = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i]; return x.length ? s / x.length : 0; };
  function std(x) { const m = mean(x); let s = 0; for (let i = 0; i < x.length; i++) s += (x[i] - m) ** 2; return x.length > 1 ? Math.sqrt(s / (x.length - 1)) : 0; }
  function median(a) { const s = Array.from(a).filter(Number.isFinite).sort((p, q) => p - q); if (!s.length) return NaN; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; }
  function zscore(x) { const m = mean(x), s = std(x) || 1; const y = new Float64Array(x.length); for (let i = 0; i < x.length; i++) y[i] = (x[i] - m) / s; return y; }

  /** Seeded random numbers so the chance check gives the same answer for the same data. */
  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  // ------------------------------------------------------------- filters

  function biquad(type, f0, fs, q = Math.SQRT1_2) {
    const w = 2 * Math.PI * f0 / fs, c = Math.cos(w), al = Math.sin(w) / (2 * q);
    const b = type === "low" ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2];
    const a0 = 1 + al;
    return { b0: b[0] / a0, b1: b[1] / a0, b2: b[2] / a0, a1: -2 * c / a0, a2: (1 - al) / a0 };
  }
  function runBiquad(x, k) {
    const y = new Float64Array(x.length); let x1 = x[0], x2 = x[0], y1 = x[0], y2 = x[0];
    if (k.b0 + k.b1 + k.b2 < 0.5) { y1 = 0; y2 = 0; } // high pass starts from rest
    for (let i = 0; i < x.length; i++) {
      const v = k.b0 * x[i] + k.b1 * x1 + k.b2 * x2 - k.a1 * y1 - k.a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  /** Zero phase band pass (4th order each side, run forwards and backwards). */
  function bandpass(x, fs, lo, hi) {
    let y = Float64Array.from(x); if (y.length < 4) return y;
    const m = mean(y); for (let i = 0; i < y.length; i++) y[i] -= m;
    // pad with mirrored ends so the filter does not ring at the edges
    const pad = Math.min(y.length - 1, Math.round(fs / lo));
    const z = new Float64Array(y.length + 2 * pad);
    for (let i = 0; i < pad; i++) { z[i] = 2 * y[0] - y[pad - i]; z[z.length - 1 - i] = 2 * y[y.length - 1] - y[y.length - 1 - pad + i]; }
    z.set(y, pad);
    const stages = [];
    if (lo > 0) stages.push(biquad("high", lo, fs), biquad("high", lo, fs));
    if (hi < fs / 2) stages.push(biquad("low", hi, fs), biquad("low", hi, fs));
    let w = z;
    for (const k of stages) w = runBiquad(w, k);
    w.reverse(); for (const k of stages) w = runBiquad(w, k); w.reverse();
    return w.slice(pad, pad + y.length);
  }

  /** Put samples taken at uneven times onto an even grid (linear between neighbours). */
  function resample(t, v, fs, t0, t1) {
    const n = Math.max(0, Math.floor((t1 - t0) * fs) + 1), out = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const ti = t0 + i / fs;
      while (j < t.length - 2 && t[j + 1] < ti) j++;
      if (t.length === 1 || ti <= t[0]) out[i] = v[0];
      else if (ti >= t[t.length - 1]) out[i] = v[t.length - 1];
      else { const d = t[j + 1] - t[j]; const a = d > 0 ? (ti - t[j]) / d : 0; out[i] = v[j] + a * (v[j + 1] - v[j]); }
    }
    return out;
  }

  // ------------------------------------------------------------- FFT

  function fftInPlace(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }
  const nextPow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };

  /** Power spectrum of x (Hann window), zero padded to at least nfft points. */
  function powerSpectrum(x, fs, nfft = 0) {
    const n = nextPow2(Math.max(nfft, x.length)), re = new Float64Array(n), im = new Float64Array(n);
    const m = mean(x);
    for (let i = 0; i < x.length; i++) re[i] = (x[i] - m) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / Math.max(1, x.length - 1)));
    fftInPlace(re, im);
    const p = new Float64Array(n / 2 + 1);
    for (let i = 0; i <= n / 2; i++) p[i] = re[i] * re[i] + im[i] * im[i];
    return { p, df: fs / n };
  }

  /** Strongest frequency in [lo, hi] and how much it stands out (signal to noise in dB). */
  function spectralPeak(x, fs, lo, hi, nfft = 2048) {
    const { p, df } = powerSpectrum(x, fs, nfft);
    const i0 = Math.max(1, Math.ceil(lo / df)), i1 = Math.min(p.length - 2, Math.floor(hi / df));
    let best = i0;
    for (let i = i0; i <= i1; i++) if (p[i] > p[best]) best = i;
    // parabolic interpolation for a finer frequency
    const a = p[best - 1], b = p[best], c = p[best + 1], den = a - 2 * b + c;
    const off = den !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)) : 0;
    const f = (best + off) * df;
    // signal = within 0.1 Hz of the peak and of its second harmonic; noise = the rest of the band
    let sig = 0, noise = 0;
    for (let i = i0; i <= i1; i++) {
      const fi = i * df, near = Math.abs(fi - f) <= 0.1 || Math.abs(fi - 2 * f) <= 0.1;
      if (near) sig += p[i]; else noise += p[i];
    }
    return { freq: f, snr: 10 * Math.log10((sig + 1e-12) / (noise + 1e-12)), spectrum: p, df };
  }

  /** Phase of a narrow band signal (analytic signal through the FFT). */
  function phase(x) {
    const n = nextPow2(x.length), re = new Float64Array(n), im = new Float64Array(n);
    const m = mean(x); for (let i = 0; i < x.length; i++) re[i] = x[i] - m;
    fftInPlace(re, im);
    for (let i = 1; i < n / 2; i++) { re[i] *= 2; im[i] *= 2; }
    for (let i = n / 2 + 1; i < n; i++) { re[i] = 0; im[i] = 0; }
    // inverse FFT by conjugation
    for (let i = 0; i < n; i++) im[i] = -im[i];
    fftInPlace(re, im);
    const ph = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) ph[i] = Math.atan2(-im[i] / n, re[i] / n);
    return ph;
  }

  // ------------------------------------------------------------- pulse from skin colour

  /**
   * Plane orthogonal to skin (POS), Wang, den Brinker, Stuijk and de Haan,
   * IEEE Trans Biomed Eng 2017. Turns mean red, green and blue of the skin into
   * a pulse wave that ignores most changes in light and small movements.
   */
  function pos(r, g, b, fs) {
    const n = r.length, out = new Float64Array(n), L = Math.max(2, Math.round(1.6 * fs));
    if (n < L) return out;
    for (let s = 0; s + L <= n; s++) {
      let mr = 0, mg = 0, mb = 0;
      for (let i = s; i < s + L; i++) { mr += r[i]; mg += g[i]; mb += b[i]; }
      mr /= L; mg /= L; mb /= L;
      if (!(mr > 0 && mg > 0 && mb > 0)) continue;
      const s1 = new Float64Array(L), s2 = new Float64Array(L);
      for (let k = 0; k < L; k++) {
        const cr = r[s + k] / mr, cg = g[s + k] / mg, cb = b[s + k] / mb;
        s1[k] = cg - cb; s2[k] = -2 * cr + cg + cb;
      }
      const alpha = std(s1) / (std(s2) || 1);
      const h = new Float64Array(L); for (let k = 0; k < L; k++) h[k] = s1[k] + alpha * s2[k];
      const hm = mean(h);
      for (let k = 0; k < L; k++) out[s + k] += h[k] - hm;
    }
    return out;
  }

  /** Clean pulse wave from mean skin colour. Positive peaks are the blood arriving. */
  function pulseWave(r, g, b, fs = FS) {
    // POS swings negative when blood arrives (skin gets a little darker), so flip it: peaks = pulse
    const y = bandpass(pos(r, g, b, fs), fs, PULSE_BAND[0], PULSE_BAND[1]);
    for (let i = 0; i < y.length; i++) y[i] = -y[i];
    return y;
  }

  /**
   * Heart rate every second from a pulse wave, 10 s windows. Picks the
   * spectral peak, but prefers one close to the rate a moment ago so a single
   * noisy window cannot make the rate jump.
   */
  function trackRate(x, fs = FS, winS = 10, stepS = 1) {
    const W = Math.round(winS * fs), step = Math.round(stepS * fs), out = [];
    let prev = NaN;
    for (let s = 0; s + W <= x.length; s += step) {
      const seg = x.subarray ? x.subarray(s, s + W) : x.slice(s, s + W);
      const pk = spectralPeak(seg, fs, PULSE_BAND[0], PULSE_BAND[1]);
      let f = pk.freq;
      if (Number.isFinite(prev)) {
        // look for a peak within 0.25 Hz (15 bpm) of the last rate that is at least half as strong
        const { spectrum: p, df } = pk;
        const lo = Math.max(1, Math.round((prev - 0.25) / df)), hi = Math.min(p.length - 2, Math.round((prev + 0.25) / df));
        let best = lo; for (let i = lo; i <= hi; i++) if (p[i] > p[best]) best = i;
        const top = p[Math.round(f / df)] || 0;
        if (Math.abs(f - prev) > 0.25 && p[best] > 0.5 * top) f = best * df;
      }
      prev = f;
      out.push({ t: (s + W / 2) / fs, bpm: 60 * f, snr: pk.snr });
    }
    return out;
  }

  /** Pulse peaks, at least 60% of the local beat period apart. Returns times in seconds. */
  function findBeats(x, fs = FS, rates = null) {
    rates = rates || trackRate(x, fs);
    const periodAt = (t) => {
      if (!rates.length) return 1;
      let best = rates[0]; for (const r of rates) if (Math.abs(r.t - t) < Math.abs(best.t - t)) best = r;
      return 60 / Math.max(40, Math.min(180, best.bpm));
    };
    // local scale for a threshold: running spread over 4 s
    const beats = [];
    let last = -Infinity;
    const W = Math.round(2 * fs);
    for (let i = 1; i < x.length - 1; i++) {
      if (!(x[i] > x[i - 1] && x[i] >= x[i + 1] && x[i] > 0)) continue;
      const t = i / fs, P = periodAt(t);
      // must be the highest point within 40% of a period on each side
      const half = Math.max(1, Math.round(0.4 * P * fs));
      let ok = true;
      for (let j = Math.max(0, i - half); j <= Math.min(x.length - 1, i + half); j++) if (x[j] > x[i]) { ok = false; break; }
      if (!ok) continue;
      // and stand out from the local spread
      let s = 0, c = 0; for (let j = Math.max(0, i - W); j < Math.min(x.length, i + W); j++) { s += x[j] * x[j]; c++; }
      if (x[i] < 0.3 * Math.sqrt(s / c)) continue;
      if (t - last < 0.6 * P) continue;
      // refine the peak time with a parabola through three samples
      const a = x[i - 1], b = x[i], cc = x[i + 1], den = a - 2 * b + cc;
      const off = den !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - cc) / den)) : 0;
      beats.push((i + off) / fs); last = t;
    }
    return beats;
  }

  /**
   * Sharpen beat times: average all beats into one typical pulse shape, then
   * slide that shape over each beat to find where it fits best. Beats that do
   * not look like a pulse at all are dropped (the interval check then skips them).
   */
  function refineBeats(x, beats, fs = FS) {
    if (beats.length < 8) return beats;
    const half = Math.round(0.3 * fs), L = 2 * half + 1, tpl = new Float64Array(L);
    let used = 0;
    for (const b of beats) {
      const c = Math.round(b * fs); if (c - half < 0 || c + half >= x.length) continue;
      for (let k = 0; k < L; k++) tpl[k] += x[c - half + k]; used++;
    }
    if (!used) return beats;
    const tm = mean(tpl); for (let k = 0; k < L; k++) tpl[k] -= tm;
    const tn = Math.sqrt(tpl.reduce((a, v) => a + v * v, 0)) || 1;
    const search = Math.round(0.12 * fs), out = [];
    for (const b of beats) {
      const c = Math.round(b * fs); let best = -2, bk = 0; const cs = [];
      for (let d = -search; d <= search; d++) {
        const s0 = c + d - half; if (s0 < 0 || s0 + L > x.length) { cs.push(-2); continue; }
        let m = 0; for (let k = 0; k < L; k++) m += x[s0 + k]; m /= L;
        let num = 0, den = 0; for (let k = 0; k < L; k++) { const v = x[s0 + k] - m; num += v * tpl[k]; den += v * v; }
        const r = den > 0 ? num / (Math.sqrt(den) * tn) : 0; cs.push(r);
        if (r > best) { best = r; bk = d; }
      }
      if (best < 0.4) continue;
      // parabola through the best fit and its neighbours for a time finer than one frame
      const i = bk + search, a = cs[i - 1], m2 = cs[i], c2 = cs[i + 1];
      let off = 0; if (a > -2 && c2 > -2) { const den = a - 2 * m2 + c2; if (den !== 0) off = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c2) / den)); }
      out.push((c + bk + off) / fs);
    }
    return out;
  }

  /**
   * Beat to beat heart rate on an even grid. Intervals that disagree with
   * their neighbours by more than 25% are treated as missed or extra beats
   * and skipped. Returns the series and the share of intervals kept.
   */
  function beatRate(beats, t0, t1, fs = RATE_FS) {
    const ibi = [], tm = [];
    for (let i = 1; i < beats.length; i++) { ibi.push(beats[i] - beats[i - 1]); tm.push((beats[i] + beats[i - 1]) / 2); }
    const keepT = [], keepV = [];
    for (let i = 0; i < ibi.length; i++) {
      const loc = median(ibi.slice(Math.max(0, i - 5), Math.min(ibi.length, i + 6)));
      if (ibi[i] > 0.33 && ibi[i] < 1.5 && Math.abs(ibi[i] - loc) <= 0.25 * loc) { keepT.push(tm[i]); keepV.push(60 / ibi[i]); }
    }
    const kept = ibi.length ? keepT.length / ibi.length : 0;
    if (keepT.length < 2) return { rate: new Float64Array(Math.max(0, Math.floor((t1 - t0) * fs) + 1)).fill(NaN), kept, beats: beats.length };
    return { rate: resample(keepT, keepV, fs, t0, t1), kept, beats: beats.length, times: keepT, values: keepV };
  }

  // ------------------------------------------------------------- breathing from shoulders

  /**
   * How far a 1 D brightness profile has moved since a reference profile, in
   * pixels. A whole pixel search first, then Lucas and Kanade steps in one
   * dimension for the fraction. Positive means the picture moved down the frame.
   */
  function profileShift(ref, cur, maxShift = 6) {
    const n = Math.min(ref.length, cur.length); if (n < 3 * maxShift) return 0;
    const sample = (k, f) => ref[k] + f * (ref[k + 1] - ref[k]);
    // whole pixel search: cur[i] should match ref[i - d]
    let best = 0, bestE = Infinity;
    for (let d = -maxShift; d <= maxShift; d++) {
      let e = 0, c = 0;
      for (let i = maxShift + 1; i < n - maxShift - 1; i++) { const v = cur[i] - ref[i - d]; e += v * v; c++; }
      e /= c; if (e < bestE) { bestE = e; best = d; }
    }
    let d = best;
    for (let it = 0; it < 3; it++) {
      let num = 0, den = 0;
      for (let i = maxShift + 2; i < n - maxShift - 2; i++) {
        const x = i - d, k = Math.floor(x), f = x - k;
        if (k < 1 || k >= n - 2) continue;
        const gr = 0.5 * (sample(k + 1, f) - sample(k - 1, f));
        num += (cur[i] - sample(k, f)) * gr; den += gr * gr;
      }
      if (den <= 0) break;
      const step = -num / den;
      if (!Number.isFinite(step)) break;
      d = Math.max(-maxShift, Math.min(maxShift, d + Math.max(-1, Math.min(1, step))));
      if (Math.abs(step) < 0.002) break;
    }
    return d;
  }

  /**
   * Tracks shoulder height over time. The band of the picture it looks at is
   * fixed in place (not moved with the face, which also moves when you
   * breathe), and it re anchors when the shoulders drift more than 3 px.
   */
  class ShoulderTracker {
    constructor() { this.ref = null; this.offset = 0; this.last = 0; }
    reset() { this.offset += this.last; this.last = 0; this.ref = null; }
    update(profile) {
      if (!profile || profile.length < 20) return this.offset + this.last;
      if (!this.ref || this.ref.length !== profile.length) { this.offset += this.last; this.last = 0; this.ref = Float64Array.from(profile); return this.offset; }
      const d = profileShift(this.ref, profile);
      this.last = d;
      if (Math.abs(d) > 3) { this.offset += d; this.ref = Float64Array.from(profile); this.last = 0; }
      return this.offset + this.last;
    }
  }

  // ------------------------------------------------------------- reading one camera frame

  /** Mean chroma (Cb, Cr) of the pixels in an ellipse: the skin colour to look for. */
  function sampleSkin(data, W, H, cx, cy, rx, ry) {
    const cbs = [], crs = [];
    for (let y = Math.max(0, Math.round(cy - ry)); y < Math.min(H, Math.round(cy + ry)); y++)
      for (let x = Math.max(0, Math.round(cx - rx)); x < Math.min(W, Math.round(cx + rx)); x++) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
        const o = 4 * (y * W + x), R = data[o], G = data[o + 1], B = data[o + 2];
        cbs.push(128 - 0.168736 * R - 0.331264 * G + 0.5 * B);
        crs.push(128 + 0.5 * R - 0.418688 * G - 0.081312 * B);
      }
    return { cb: median(cbs), cr: median(crs), n: cbs.length };
  }

  /**
   * One seat (one person). Keeps a box around the face by following the
   * skin coloured pixels, and returns per frame numbers:
   * mean R, G, B of the skin, how many skin pixels, face position and size,
   * and a brightness profile of the shoulders below the face.
   */
  class Seat {
    constructor(cx, cy, w, h, skin) {
      this.cx = cx; this.cy = cy; this.w = w; this.h = h; this.w0 = w; this.h0 = h; this.skin = skin;
      this.shoulders = new ShoulderTracker();
    }
    read(data, W, H) {
      const { cb: cb0, cr: cr0 } = this.skin;
      const sx0 = Math.max(0, Math.round(this.cx - 0.8 * this.w)), sx1 = Math.min(W, Math.round(this.cx + 0.8 * this.w));
      const sy0 = Math.max(0, Math.round(this.cy - 0.8 * this.h)), sy1 = Math.min(H, Math.round(this.cy + 0.8 * this.h));
      let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
      let R = 0, G = 0, B = 0, nr = 0;
      const top = this.cy - 0.5 * this.h, cut = this.cy + 0.2 * this.h; // skip mouth and chin: they move when people talk or smile
      for (let y = sy0; y < sy1; y++) {
        for (let x = sx0; x < sx1; x++) {
          const o = 4 * (y * W + x), r = data[o], g = data[o + 1], b = data[o + 2];
          const Y = 0.299 * r + 0.587 * g + 0.114 * b;
          if (Y < 25 || Y > 245) continue;
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (Math.abs(cb - cb0) > 10 || Math.abs(cr - cr0) > 9) continue;
          n++; sx += x; sy += y; sxx += x * x; syy += y * y;
          if (y >= top && y <= cut && Math.abs(x - this.cx) <= 0.42 * this.w) { R += r; G += g; B += b; nr++; }
        }
      }
      const area = (sx1 - sx0) * (sy1 - sy0) || 1;
      const found = n > 0.08 * area && nr > 30;
      if (found) {
        const mx = sx / n, my = sy / n;
        const wx = 4 * Math.sqrt(Math.max(1, sxx / n - mx * mx)), wy = 4 * Math.sqrt(Math.max(1, syy / n - my * my));
        const a = 0.12;
        this.cx += a * (mx - this.cx); this.cy += a * (my - this.cy);
        // the box may grow or shrink as people lean in or back, but not run away down the neck
        this.w += a * (Math.max(0.6 * this.w0, Math.min(1.6 * this.w0, wx)) - this.w);
        this.h += a * (Math.max(0.6 * this.h0, Math.min(1.6 * this.h0, wy)) - this.h);
      }
      // shoulders: a band below the chin, a bit wider than the face, fixed in the frame
      // until the face has clearly moved (so breathing in the head does not leak in)
      const b = this.band;
      if (!b || Math.abs(this.cy - b.cy) > 0.25 * this.h || Math.abs(this.cx - b.cx) > 0.25 * this.w) {
        this.band = { cx: this.cx, cy: this.cy,
          y0: Math.round(this.cy + 0.75 * this.h), y1: Math.min(H, Math.round(this.cy + 1.7 * this.h)),
          x0: Math.max(0, Math.round(this.cx - 1.2 * this.w)), x1: Math.min(W, Math.round(this.cx + 1.2 * this.w)) };
        this.shoulders.reset();
      }
      const { y0: by0, y1: by1, x0: bx0, x1: bx1 } = this.band;
      let profile = null;
      if (by1 - by0 >= 20 && bx1 - bx0 >= 8) {
        profile = new Float64Array(by1 - by0);
        for (let y = by0; y < by1; y++) {
          let s = 0; for (let x = bx0; x < bx1; x++) { const o = 4 * (y * W + x); s += data[o] + data[o + 1] + data[o + 2]; }
          profile[y - by0] = s / (3 * (bx1 - bx0));
        }
      }
      const shoulder = this.shoulders.update(profile);
      return { r: nr ? R / nr : NaN, g: nr ? G / nr : NaN, b: nr ? B / nr : NaN, n: nr, found, x: this.cx, y: this.cy, w: this.w, h: this.h, shoulder };
    }
  }

  // ------------------------------------------------------------- one person's signals

  /** Fill missing values (face lost for a moment) by joining the neighbours. */
  function fillGaps(v) {
    const y = Float64Array.from(v); let last = -1;
    for (let i = 0; i < y.length; i++) {
      if (Number.isFinite(y[i])) {
        if (last >= 0 && i - last > 1) for (let k = last + 1; k < i; k++) y[k] = y[last] + (y[i] - y[last]) * (k - last) / (i - last);
        else if (last < 0) for (let k = 0; k < i; k++) y[k] = y[i];
        last = i;
      }
    }
    if (last >= 0) for (let k = last + 1; k < y.length; k++) y[k] = y[last];
    return y;
  }

  /**
   * Everything for one person from the per frame readings.
   * frames: [{t, r, g, b, found, y, h, shoulder}] for this seat.
   */
  function person(frames, t0, t1) {
    const ok = frames.filter(f => f.found && Number.isFinite(f.r));
    const seen = frames.length ? ok.length / frames.length : 0;
    if (ok.length < FS * 20) return { seen, usable: false };
    const tt = ok.map(f => f.t);
    const r = resample(tt, ok.map(f => f.r), FS, t0, t1), g = resample(tt, ok.map(f => f.g), FS, t0, t1), b = resample(tt, ok.map(f => f.b), FS, t0, t1);
    const pulse = pulseWave(r, g, b, FS);
    const rates = trackRate(pulse, FS);
    const beats = refineBeats(pulse, findBeats(pulse, FS, rates), FS).map(s => s + t0);
    const hr = beatRate(beats, t0, t1, RATE_FS);
    // breathing: shoulder height, and the face height as a back up
    const ft = frames.map(f => f.t);
    // picture rows count downwards, so flip both: breathing in (shoulders and head rise) is positive
    const shoulder = resample(ft, fillGaps(frames.map(f => -f.shoulder)), FS, t0, t1);
    const head = resample(ft, fillGaps(frames.map(f => f.found ? -f.y : NaN)), FS, t0, t1);
    const pick = [shoulder, head].map(sig => {
      const smooth = bandpass(sig, FS, 0, 1.5); // remove fast jitter before going down to 4 samples a second
      const down = resample(Array.from(smooth, (_, i) => i / FS), smooth, RATE_FS, 0, (smooth.length - 1) / FS);
      const br = bandpass(down, RATE_FS, BREATH_BAND[0], BREATH_BAND[1]);
      const pk = spectralPeak(br, RATE_FS, 0.08, 0.6, 1024);
      return { br, pk };
    });
    const best = pick[0].pk.snr >= pick[1].pk.snr - 1 ? 0 : 1;
    return {
      usable: true, seen, pulse, beats, rates, hr: hr.rate, kept: hr.kept,
      pulseSnr: median(rates.map(x => x.snr)), bpm: median(rates.map(x => x.bpm)),
      breath: pick[best].br, breathSource: best ? "head" : "shoulders", breathSnr: pick[best].pk.snr, breathsPerMin: 60 * pick[best].pk.freq,
    };
  }

  // ------------------------------------------------------------- do two signals move together?

  /** Correlation of a with b shifted by k samples (b later when k > 0), over the overlap. */
  function corrAt(a, b, k) {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (let i = Math.max(0, -k); i < Math.min(a.length, b.length - k); i++) {
      const x = a[i], y = b[i + k]; if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; n++;
    }
    if (n < 8) return 0;
    const cov = sab / n - (sa / n) * (sb / n), va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
  }
  /** Best positive correlation within plus or minus maxLag seconds, and at which lag. */
  function bestLag(a, b, fs, maxLagS = MAX_LAG_S) {
    const K = Math.round(maxLagS * fs); let r = -2, lag = 0;
    for (let k = -K; k <= K; k++) { const c = corrAt(a, b, k); if (c > r) { r = c; lag = k; } }
    return { r, lagS: lag / fs };
  }
  /**
   * A stand in for one person's series with the same rhythm content (same
   * power at every frequency) but scrambled timing: the Fourier transform is
   * kept, its phases are made random. Uses an exact length transform, so the
   * stand in has no false jump where a padded or wrapped series would.
   */
  const dftCache = new Map();
  function dftTable(n) {
    if (!dftCache.has(n)) {
      const c = new Float64Array(n), s = new Float64Array(n);
      for (let k = 0; k < n; k++) { c[k] = Math.cos(2 * Math.PI * k / n); s[k] = Math.sin(2 * Math.PI * k / n); }
      if (dftCache.size > 8) dftCache.clear();
      dftCache.set(n, { c, s });
    }
    return dftCache.get(n);
  }
  function spectrumOf(x) {
    const n = x.length, { c, s } = dftTable(n), H = Math.floor(n / 2), amp = new Float64Array(H + 1);
    const m = mean(x);
    for (let k = 0; k <= H; k++) {
      let re = 0, im = 0;
      for (let t = 0, idx = 0; t < n; t++, idx = (idx + k) % n) { const v = x[t] - m; re += v * c[idx]; im -= v * s[idx]; }
      amp[k] = Math.hypot(re, im);
    }
    return amp;
  }
  function surrogate(amp, n, rand) {
    const { c, s } = dftTable(n), H = amp.length - 1, ph = new Float64Array(H + 1), y = new Float64Array(n);
    for (let k = 1; k <= H; k++) ph[k] = 2 * Math.PI * rand();
    if (n % 2 === 0) ph[H] = 0; // the middle frequency must stay real
    for (let t = 0; t < n; t++) {
      let v = 0;
      for (let k = 1, idx = t % n; k <= H; k++, idx = (idx + t) % n) {
        const w = (n % 2 === 0 && k === H) ? 1 : 2;
        // cos(2 pi k t / n + phase)
        v += w * amp[k] * (c[idx] * Math.cos(ph[k]) - s[idx] * Math.sin(ph[k]));
      }
      y[t] = v / n;
    }
    return y;
  }

  /**
   * Chance check: compare person A with many stand ins for person B that have
   * B's own rhythm but random timing, and see how often a stand in scores as
   * high as the real B. p below 0.05 means the real pairing beat 95% of them.
   * prep turns a stand in into what stat expects (for example its phase).
   */
  function chance(stat, a, b, seed, prep = (x) => x) {
    const obs = stat(a, prep(b)), rand = rng(seed), amp = spectrumOf(b), nul = [];
    for (let s = 0; s < SURROGATES; s++) nul.push(stat(a, prep(surrogate(amp, b.length, rand))));
    const above = nul.filter((v) => v >= obs).length;
    return { p: (above + 1) / (SURROGATES + 1), null: nul, obs };
  }

  /** Prepare a heart rate series for comparison: fill short gaps, keep 0.02 to 0.5 Hz changes. */
  function prepRate(x) {
    const f = fillGaps(x); return bandpass(f, RATE_FS, 0.02, 0.5);
  }

  /** Heart sync between two people over one part of the session. */
  function heartSync(hrA, hrB, seed = 1) {
    const a = prepRate(hrA), b = prepRate(hrB);
    const best = bestLag(a, b, RATE_FS);
    const c = chance((x, y) => bestLag(x, y, RATE_FS).r, a, b, seed);
    return { r: best.r, lagS: best.lagS, p: c.p, beats: 1 - c.p };
  }

  /** Breathing sync: how steady the gap between the two breathing cycles is (0 = random, 1 = locked). */
  function plv(pa, pb) {
    let s = 0, c = 0; const n = Math.min(pa.length, pb.length), edge = Math.round(0.1 * n);
    for (let i = edge; i < n - edge; i++) { const d = pa[i] - pb[i]; s += Math.sin(d); c += Math.cos(d); }
    const m = n - 2 * edge; return m > 0 ? { plv: Math.hypot(s, c) / m, angle: Math.atan2(s, c) } : { plv: 0, angle: 0 };
  }
  function breathSync(brA, brB, seed = 2) {
    // Phases come from the analytic signal; the shaky first and last 10% are dropped.
    const edge = Math.round(0.1 * Math.min(brA.length, brB.length));
    const trim = (ph) => ph.slice(edge, ph.length - edge);
    const lock = (x, y) => { let s = 0, c = 0; const n = Math.min(x.length, y.length); for (let i = 0; i < n; i++) { const d = x[i] - y[i]; s += Math.sin(d); c += Math.cos(d); } return n ? { plv: Math.hypot(s, c) / n, angle: Math.atan2(s, c) } : { plv: 0, angle: 0 }; };
    const pa = trim(phase(brA)), o = lock(pa, trim(phase(brB)));
    const c = chance((x, y) => lock(x, y).plv, pa, brB, seed, (y) => trim(phase(y)));
    // turn the average phase gap into seconds with the average breathing rate
    const f = (spectralPeak(brA, RATE_FS, 0.08, 0.6, 1024).freq + spectralPeak(brB, RATE_FS, 0.08, 0.6, 1024).freq) / 2;
    // a gap near half a breath could be either person leading, so only small gaps name a leader
    const clear = Math.abs(o.angle) <= 0.35 * 2 * Math.PI;
    return { plv: o.plv, lagS: f > 0 ? o.angle / (2 * Math.PI * f) : 0, leadClear: clear, periodS: f > 0 ? 1 / f : 0, p: c.p, beats: 1 - c.p };
  }

  /** How closely one breathing signal follows the on screen guide (0 to 1). */
  function followsGuide(br, guide) {
    const o = plv(phase(br), phase(guide));
    return o.plv;
  }

  /** Heart sync in a sliding 20 s window, for the timeline chart. */
  function syncTimeline(hrA, hrB, winS = 20, stepS = 2) {
    const a = prepRate(hrA), b = prepRate(hrB), W = Math.round(winS * RATE_FS), st = Math.round(stepS * RATE_FS), out = [];
    for (let s = 0; s + W <= a.length; s += st) out.push({ t: (s + W / 2) / RATE_FS, r: bestLag(a.slice(s, s + W), b.slice(s, s + W), RATE_FS, 3).r });
    return out;
  }

  /** Who leads, in words, from a lag in seconds (positive = A first). Needs a real sync to mean anything. */
  function leader(lagS, sig, names, minS = 0.75) {
    if (!sig || Math.abs(lagS) < minS) return { who: null, text: "No clear leader: you moved together." };
    const [a, b] = lagS > 0 ? names : [names[1], names[0]];
    return { who: lagS > 0 ? 0 : 1, text: `${a} led and ${b} followed, about ${Math.abs(lagS).toFixed(1)} s behind.` };
  }

  // ------------------------------------------------------------- the whole session

  /** The guide shape used in "Breathe together": 4 s in, 6 s out, as a smooth wave (+1 full, -1 empty). */
  function guideAt(t) {
    const c = ((t % 10) + 10) % 10;
    return c < 4 ? -Math.cos(Math.PI * c / 4) : Math.cos(Math.PI * (c - 4) / 6);
  }

  /**
   * rec: { frames: [{t, seats: [reading, reading]}], parts: [{key, t0, t1}], names: [a, b] }
   * Times in seconds. Returns results for every part plus overall checks.
   */
  function analyze(rec) {
    const names = rec.names || ["Left", "Right"];
    const out = { names, parts: [], people: [] };
    for (const part of rec.parts) {
      const fr = rec.frames.filter(f => f.t >= part.t0 && f.t <= part.t1);
      const ppl = [0, 1].map(s => person(fr.map(f => Object.assign({ t: f.t }, f.seats[s])), part.t0, part.t1));
      const res = { key: part.key, t0: part.t0, t1: part.t1, people: ppl.map(summary) };
      const heartOk = ppl.every(p => p.usable && p.kept >= 0.6 && p.pulseSnr > -6);
      const breathOk = ppl.every(p => p.usable && p.breathSnr > -3);
      res.heartOk = heartOk; res.breathOk = breathOk;
      if (heartOk) { res.heart = heartSync(ppl[0].hr, ppl[1].hr, 11 + rec.parts.indexOf(part)); res.timeline = syncTimeline(ppl[0].hr, ppl[1].hr); }
      if (breathOk) res.breath = breathSync(ppl[0].breath, ppl[1].breath, 23 + rec.parts.indexOf(part));
      if (part.key === "guide") {
        const n = ppl[0].usable ? ppl[0].breath.length : 0;
        const guide = Float64Array.from({ length: n }, (_, i) => guideAt(part.t0 + i / RATE_FS - (part.guideStart || part.t0)));
        res.guide = ppl.map(p => p.usable ? followsGuide(p.breath, guide) : 0);
      }
      res.series = ppl.map(p => p.usable ? { hr: Array.from(p.hr, v => Math.round(v * 10) / 10), breath: Array.from(p.breath, v => Math.round(v * 1000) / 1000) } : null);
      out.parts.push(res);
    }
    // The built in check: in "Breathe together" both people follow the same guide,
    // so if the camera can see breathing, both breathing signals must follow it.
    const g = out.parts.find(p => p.key === "guide");
    out.breathCheck = g && g.guide ? g.guide.map(v => v >= 0.5) : [false, false];
    const main = out.parts.find(p => p.key === "gaze") || out.parts[out.parts.length - 1];
    const apart = out.parts.find(p => p.key === "apart");
    out.verdict = verdict(main, apart, out.breathCheck, names);
    return out;
  }

  function summary(p) {
    if (!p.usable) return { usable: false, seen: p.seen };
    return { usable: true, seen: p.seen, bpm: p.bpm, pulseSnr: p.pulseSnr, kept: p.kept, breathsPerMin: p.breathsPerMin, breathSnr: p.breathSnr, breathSource: p.breathSource, beats: p.beats.length };
  }

  function verdict(main, apart, breathCheck, names) {
    const v = { heart: null, breath: null };
    if (main && main.heart) {
      const sig = main.heart.p < 0.05;
      v.heart = { sync: sig, score: Math.round(100 * main.heart.beats), r: main.heart.r, apartR: apart && apart.heart ? apart.heart.r : null, lead: leader(main.heart.lagS, sig, names) };
    }
    if (main && main.breath && breathCheck.every(Boolean)) {
      const sig = main.breath.p < 0.05;
      v.breath = { sync: sig, score: Math.round(100 * main.breath.beats), plv: main.breath.plv, apartPlv: apart && apart.breath ? apart.breath.plv : null, lead: { who: null, text: "" } }; // breathing is too regular to tell who leads (in tests it was right only 1 time in 5), so it never names a leader
    }
    return v;
  }

  const api = { FS, RATE_FS, PULSE_BAND, BREATH_BAND, SURROGATES, mean, std, median, zscore, rng, bandpass, resample, powerSpectrum, spectralPeak, phase,
                pos, pulseWave, trackRate, findBeats, refineBeats, beatRate, profileShift, ShoulderTracker, sampleSkin, Seat, fillGaps, person,
                corrAt, bestLag, chance, prepRate, heartSync, plv, breathSync, followsGuide, syncTimeline, leader, guideAt, analyze };
  root.Together = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
