/*
 * Ghostbeat analysis worker. Runs off the main thread so the page stays
 * responsive; the page can stop it at any moment with worker.terminate().
 * Receives: { buf: ArrayBuffer } to analyse, or { mode: "clean", buf } to
 * remove the heart blip. Sends: progress, done, cleaned or error messages.
 * No network access is used or needed here.
 */
importScripts("ghostbeat.js?v=0.9.0");   // versioned so a cached old copy is never mixed in
const G = self.Ghostbeat;
const MAX_SECONDS = 8 * 3600;   // analyse at most the first 8 hours
const RANK_SECONDS = 20 * 60;   // channels are ranked on the first 20 minutes

const say = (stage, p) => postMessage({ type: "progress", stage, p: Math.max(0, Math.min(1, p)) });

/** Bring very fast recordings down to about 256 Hz to save time and memory. */
function decimate(x, fs) {
  const k = Math.max(1, Math.round(fs / 256));
  if (k === 1) return [x, fs];
  const y = G.bandpass(x, fs, 0.5, 0.4 * fs / k), out = new Float32Array(Math.floor(y.length / k));
  for (let i = 0; i < out.length; i++) out[i] = y[i * k];
  return [out, fs / k];
}

/** Median bpm in bins of `bin` seconds, for a light chart. */
function binCurve(curve, bin) {
  const out = [];
  let i = 0;
  while (i < curve.length) {
    const t0 = Math.floor(curve[i][0] / bin) * bin, vals = [];
    while (i < curve.length && curve[i][0] < t0 + bin) vals.push(curve[i++][1]);
    out.push([t0 + bin / 2, G.median(vals)]);
  }
  return out;
}

/**
 * Clean mode: return a copy of the file with the heart blip subtracted from
 * every brain channel, using the file's own heart channel for beat times.
 * Other channels and the header are copied unchanged.
 */
function cleanFile(buf) {
  say("Checking the file", 0.02);
  const edf = G.readEDF(buf);
  const usable = edf.signals.filter(s => s.fs >= 100 && s.n >= G.LIMITS.minSeconds * s.fs);
  const ecgSig = usable.find(s => G.isECG(s.label));
  if (!ecgSig) throw new G.GhostbeatError("This file has no heart (ECG) channel, so the heart blip can't be located.");
  let eeg = usable.filter(s => G.isEEGlike(s.label));
  if (!eeg.length) eeg = usable.filter(s => G.isEEGloose(s.label));
  if (!eeg.length) throw new G.GhostbeatError("No brain (EEG) channels at 100 Hz or more were found to clean.");
  say("Finding every heartbeat", 0.08);
  const [ex, efs] = decimate(edf.read(ecgSig.idx), ecgSig.fs);
  const ref = G.detectECG(ex, efs);
  if (ref.length < 30) throw new G.GhostbeatError("Too few heartbeats were found in the heart channel to clean anything.");
  const out = buf.slice(0), report = [];
  eeg.forEach((s, i) => {
    say(`Removing the heart from ${s.label}`, 0.15 + 0.8 * i / eeg.length);
    const x = edf.read(s.idx);
    const beats = Array.from(new Set(ref.map(b => Math.round(b * s.fs / efs)))).sort((a, b) => a - b);
    const hour = Math.min(x.length, Math.round(3600 * s.fs)), inHour = beats.filter(b => b < hour);
    const before = G.heartLeak(x.subarray(0, hour), s.fs, inHour);
    const y = G.removeHeartbeats(x, beats, s.fs);
    edf.write(out, s.idx, y);
    const after = G.heartLeak(y.subarray(0, hour), s.fs, inHour);
    report.push({ label: s.label, before: before.leakRatio, after: after.leakRatio, levelBefore: before.level, levelAfter: after.level,
      shapeBefore: before.shape, shapeAfter: after.shape });
  });
  say("Saving the clean copy", 0.98);
  return { out, report, beats: ref.length, bdf: edf.isBDF };
}

self.onmessage = (ev) => {
  if (ev.data && ev.data.mode === "clean") {
    try {
      const r = cleanFile(ev.data.buf);
      postMessage({ type: "cleaned", buf: r.out, report: r.report, beats: r.beats, bdf: r.bdf }, [r.out]);
    } catch (e) {
      const friendly = e && e.name === "GhostbeatError";
      postMessage({ type: "error", message: friendly ? e.message : "Something unexpected went wrong while cleaning this file." });
    }
    return;
  }
  try {
    say("Checking the file", 0.02);
    const edf = G.readEDF(ev.data && ev.data.buf);
    const usable = edf.signals.filter(s => s.fs >= 100 && s.n >= G.LIMITS.minSeconds * s.fs);
    if (!usable.length) throw new G.GhostbeatError("No channel is long enough or sampled fast enough (at least 100 Hz and 60 seconds are needed).");
    let eeg = usable.filter(s => G.isEEGlike(s.label));
    if (!eeg.length) eeg = usable.filter(s => G.isEEGloose(s.label));
    if (!eeg.length) throw new G.GhostbeatError("No brainwave (EEG) channels were found in this file.");
    const ecgSig = usable.find(s => G.isECG(s.label));
    const take = (s, maxS) => decimate(edf.read(s.idx, maxS), s.fs);

    // 1. rank channels by how strongly they repeat at a heart rhythm (fast, no ECG used)
    const ranked = [];
    eeg.forEach((s, i) => {
      say(`Listening to ${s.label}`, 0.05 + 0.3 * i / eeg.length);
      const [x, fs] = take(s, RANK_SECONDS);
      ranked.push({ label: s.label, fs, periodicity: G.periodicity(x, fs), referenced: G.isReferenced(s.label) });
    });
    // Ear or mastoid referenced channels first: on real nights they carry
    // several times more heart than neighbour to neighbour channels.
    ranked.sort((a, b) => (b.referenced - a.referenced) || (b.periodicity - a.periodicity));

    // 2. answer key from a real heart channel, if the file has a usable one
    let ref = null, refFs = null, refCurve = null, ecgNote = null, rhythm = null;
    if (ecgSig) {
      say("Reading the heart channel", 0.38);
      try {
        const [x, fs] = take(ecgSig, MAX_SECONDS);
        ref = G.detectECG(x, fs); refFs = fs; refCurve = binCurve(G.heartRateCurve(ref, fs), 30);
        if (ref.length < 30) { ref = null; ecgNote = "The heart channel was too noisy to use as an answer key."; }
        else rhythm = G.heartRhythm(ref, fs);
      } catch (e) { ref = null; ecgNote = "The heart channel could not be read, so accuracy was not checked."; }
    }
    // Brain and heart channels may use different sampling rates (CAP night n4:
    // 100 Hz and 200 Hz). Beats are moved between rates by time.
    const refAt = (fs) => Array.from(new Set(ref.map(b => Math.round(b * fs / refFs)))).sort((a, b) => a - b);

    // 3. full search on the best channels (top 3 when there is an answer key)
    const top = ranked.slice(0, ref ? Math.min(3, ranked.length) : 1);
    let best = null;
    top.forEach((c, i) => {
      const s = eeg.find(e => e.label === c.label);
      const [x, fs] = take(s, MAX_SECONDS);
      const r = G.findHeartbeats(x, fs, p => say(`Finding heartbeats in ${c.label}`, 0.42 + 0.45 * (i + p) / top.length));
      const win = G.nightGate(G.confidence(x, fs, r.beats)), sure = G.confidentBeats(r.beats, win, fs);
      const curve = G.heartRateCurve(sure, fs);
      Object.assign(c, { beats: sure.length, allBeats: r.beats.length, quality: r.quality,
        confidentShare: win.length ? win.filter(w => w.ok).length / win.length : 0,
        bpm: curve.length ? G.median(curve.map(p => p[1])) : null });
      if (ref) {
        const rx = refAt(fs), all = G.score(r.beats, rx, fs);
        c.sensitivity = all.sensitivity;
        const rs = G.confidentBeats(rx, win, fs);
        if (rs.length) { const sc = G.score(sure, rs, fs); c.sureSensitivity = sc.sensitivity; c.surePrecision = sc.precision; }
      }
      if (!best || c.confidentShare > best.confidentShare) best = { label: c.label, curve: binCurve(curve, 30), beats: sure.length, confidentShare: c.confidentShare };
    });

    // 4. heart leak meter: how much heart each brain channel carries (needs the heart channel)
    let leak = null;
    if (ref) {
      leak = eeg.map((s, i) => {
        say(`Measuring heart leak in ${s.label}`, 0.87 + 0.03 * i / eeg.length);
        const [x, fs] = take(s, 3600);
        const lk = G.heartLeak(x, fs, refAt(fs).filter(b => b < x.length));
        return { label: s.label, referenced: G.isReferenced(s.label), ...lk };
      }).sort((a, b) => (b.leakRatio || 0) - (a.leakRatio || 0));
    }

    // 5. recording health check on every usable channel (first 30 minutes)
    say("Checking recording health", 0.9);
    const healthRows = usable.map(sig => {
      const [x, fs] = decimate(edf.read(sig.idx, 1800), sig.fs);
      const rk = ranked.find(r => r.label === sig.label);
      const kind = G.isECG(sig.label) ? "heart" : eeg.includes(sig) ? "brain" : "other";
      const h = { label: sig.label, kind, fs: sig.fs, ...G.health(x, fs, kind === "brain" && rk ? rk.periodicity : undefined) };
      // With a heart channel, the leak meter is the better judge of heart in the signal.
      const lk = leak && leak.find((c) => c.label === sig.label);
      if (lk && Number.isFinite(lk.leakRatio) && h.status !== "flat" && h.status !== "clipped" && h.status !== "mains hum") {
        h.status = lk.level === "strong" ? "heart in signal" : (h.status === "heart in signal" ? "good" : h.status);
      }
      return h;
    });

    const warnings = edf.warnings.slice();
    if (ecgNote) warnings.push(ecgNote);
    if (ref && ecgSig.fs < 250) warnings.push(`The heart channel is sampled at ${ecgSig.fs} Hz, so beat to beat variability (RMSSD) is rough. 250 Hz or more is better.`);
    if (edf.durationS > MAX_SECONDS) warnings.push("Only the first 8 hours were analysed.");
    postMessage({ type: "done", duration: Math.min(edf.durationS, MAX_SECONDS), channels: ranked, best, warnings,
      health: healthRows, rhythm, leak,
      ecg: ref ? { label: ecgSig.label, curve: refCurve, beats: ref.length } : null });
  } catch (e) {
    const friendly = e && e.name === "GhostbeatError";
    postMessage({ type: "error", message: friendly ? e.message : "Something unexpected went wrong while reading this file." });
  }
};
