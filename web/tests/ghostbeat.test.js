// Run with: node --test web/tests
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const G = require("../ghostbeat.js");

/** Build a minimal valid EDF file in memory. channels: [{label, fs, data: Float32Array}] */
function makeEDF(channels, recDur = 1) {
  const ns = channels.length, n = channels[0].data.length / (channels[0].fs * recDur);
  const pad = (s, len) => (String(s) + " ".repeat(len)).slice(0, len);
  let h = pad("0", 8) + pad("x", 80) + pad("x", 80) + pad("01.01.26", 8) + pad("23.00.00", 8) +
          pad(256 + ns * 256, 8) + pad("", 44) + pad(n, 8) + pad(recDur, 8) + pad(ns, 4);
  const each = (f) => channels.map(f).join("");
  h += each(c => pad(c.label, 16)) + each(() => pad("", 80)) + each(() => pad("uV", 8)) +
       each(() => pad(-3200, 8)) + each(() => pad(3200, 8)) + each(() => pad(-32768, 8)) + each(() => pad(32767, 8)) +
       each(() => pad("", 80)) + each(c => pad(c.fs * recDur, 8)) + each(() => pad("", 32));
  const head = Buffer.from(h, "latin1"), body = Buffer.alloc(2 * ns * channels[0].data.length);
  let o = 0;
  for (let r = 0; r < n; r++) for (const c of channels) {
    const spr = c.fs * recDur;
    for (let j = 0; j < spr; j++) { body.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(c.data[r * spr + j] * 32767 / 3200))), o); o += 2; }
  }
  const b = Buffer.concat([head, body]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

/** Synthetic EEG with a heart blip every 60/bpm seconds. */
function synth(seconds, fs, leak, bpm = 62, seed = 1) {
  let s = seed; const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5;
  const n = seconds * fs, eeg = new Float32Array(n), ecg = new Float32Array(n), beats = [];
  for (let t = 0.5; t < seconds - 1; t += 60 / bpm + 0.01 * rand()) beats.push(Math.round(t * fs));
  let brown = 0;
  for (let i = 0; i < n; i++) { brown = 0.98 * brown + rand() * 8; eeg[i] = brown + 6 * rand(); }
  for (const b of beats) for (let j = -6; j <= 6; j++) {
    const v = 1000 * Math.exp(-0.5 * (j / 2.5) ** 2);
    if (b + j >= 0 && b + j < n) { ecg[b + j] += v; eeg[b + j] += leak * v; }
  }
  return { eeg, ecg, beats };
}

test("reads a valid EDF and gets values back", () => {
  const data = new Float32Array(256 * 120).map((_, i) => Math.sin(i / 10) * 100);
  const e = G.readEDF(makeEDF([{ label: "C4-A1", fs: 256, data }]));
  assert.strictEqual(e.signals[0].label, "C4-A1");
  assert.strictEqual(e.durationS, 120);
  const x = e.read(0);
  assert.ok(Math.abs(x[10] - data[10]) < 0.2);
  assert.strictEqual(e.read(0, 10).length, 2560);
});

test("rejects damaged or hostile files with a clear message", () => {
  const bad = [new ArrayBuffer(10), Buffer.from("hello".repeat(100)).buffer];
  for (const b of bad) assert.throws(() => G.readEDF(b), e => e.name === "GhostbeatError");
  const good = Buffer.from(makeEDF([{ label: "C4", fs: 256, data: new Float32Array(256 * 61) }]));
  const tooMany = Buffer.from(good); tooMany.write("9999", 252, "latin1");
  assert.throws(() => G.readEDF(tooMany.buffer.slice(tooMany.byteOffset, tooMany.byteOffset + tooMany.length)), /channels/);
  const bdf = Buffer.from(good); bdf[0] = 0xff;
  assert.throws(() => G.readEDF(bdf.buffer.slice(bdf.byteOffset, bdf.byteOffset + bdf.length)), /BDF/);
  const cut = good.subarray(0, 400);
  assert.throws(() => G.readEDF(cut.buffer.slice(cut.byteOffset, cut.byteOffset + cut.length)), /cut short/);
  const badSpr = Buffer.from(good); badSpr.write("abc     ", 256 + 216, "latin1");
  assert.throws(() => G.readEDF(badSpr.buffer.slice(badSpr.byteOffset, badSpr.byteOffset + badSpr.length)), /samples per record/);
  assert.throws(() => G.readEDF("not a buffer"), e => e.name === "GhostbeatError");
});

test("a truncated file is used up to where it ends, with a warning", () => {
  const good = Buffer.from(makeEDF([{ label: "C4", fs: 256, data: new Float32Array(256 * 100) }]));
  const cut = good.subarray(0, good.length - 256 * 2 * 30);
  const e = G.readEDF(cut.buffer.slice(cut.byteOffset, cut.byteOffset + cut.length));
  assert.strictEqual(e.durationS, 70);
  assert.ok(e.warnings.length === 1);
});

test("finds heartbeats hidden in synthetic EEG", () => {
  const { eeg, beats } = synth(300, 256, 0.08);
  const r = G.findHeartbeats(eeg, 256);
  const s = G.score(r.beats, beats, 256);
  assert.ok(s.sensitivity > 0.9 && s.precision > 0.9, JSON.stringify(s));
});

test("flat, short and broken channels fail safely", () => {
  assert.deepStrictEqual(G.findHeartbeats(new Float32Array(256 * 120), 256).beats, []);
  assert.throws(() => G.findHeartbeats(new Float32Array(100), 256), /too short/);
  assert.throws(() => G.findHeartbeats(new Float32Array(256 * 120), 0), /sampling rate/);
  const withNaN = synth(200, 256, 0.08).eeg; withNaN.fill(NaN, 1000, 2000);
  assert.ok(G.findHeartbeats(withNaN, 256).beats.length > 100);
});

test("ECG detector and score agree on a clean heart channel", () => {
  const { ecg, beats } = synth(200, 256, 0);
  assert.ok(G.score(G.detectECG(ecg, 256), beats, 256).f1 > 0.98);
  assert.strictEqual(G.score([], [1, 2], 256).f1, 0);
});

test("channel names are classified", () => {
  for (const l of ["C4-A1", "EEG Fpz-Cz", "Fp2-F4", "O2-M1"]) assert.ok(G.isEEGlike(l), l);
  for (const l of ["ECG1-ECG2", "EMG1-EMG2", "ROC-LOC", "SAO2", "EDF Annotations"]) assert.ok(!G.isEEGlike(l), l);
  assert.ok(G.isECG("EKG"));
});

test("the practice night bundled with the app analyses end to end", () => {
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "practice-night.json"), "utf8"));
  const b = Buffer.from(j.base64, "base64");
  const e = G.readEDF(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const c4 = e.signals.find(s => s.label === "C4-A1"), ecg = e.signals.find(s => G.isECG(s.label));
  const ref = G.detectECG(e.read(ecg.idx, 600), ecg.fs);
  const r = G.findHeartbeats(e.read(c4.idx, 600), c4.fs);
  assert.ok(G.score(r.beats, ref, c4.fs).sensitivity > 0.9);
});

// ---------------- round three: lessons from the first real nights ----------------

test("pure noise is never marked confident; a clear heart is", () => {
  const noise = synth(300, 256, 0).eeg;
  const rn = G.findHeartbeats(noise, 256);
  assert.strictEqual(G.confidence(noise, 256, rn.beats).filter(w => w.ok).length, 0);
  const { eeg, beats } = synth(300, 256, 0.08);
  const r = G.findHeartbeats(eeg, 256), win = G.confidence(eeg, 256, r.beats);
  assert.ok(win.filter(w => w.ok).length / win.length > 0.5);
  const sb = G.confidentBeats(r.beats, win, 256), sr = G.confidentBeats(beats, win, 256);
  assert.ok(G.score(sb, sr, 256).precision > 0.9);
});

test("a broken scaling field is read with defaults and a warning (like CAP night ins1)", () => {
  const good = Buffer.from(makeEDF([{ label: "C4", fs: 256, data: new Float32Array(256 * 61) }]));
  good.write("bad     ", 256 + 16 + 80 + 8 + 8 + 8, "latin1");  // digital minimum of channel 1
  const e = G.readEDF(good.buffer.slice(good.byteOffset, good.byteOffset + good.length));
  assert.strictEqual(e.signals.length, 1);
  assert.ok(e.warnings.some(w => /scaling/.test(w)));
});

test("health check names the problem", () => {
  const n = 256 * 60, x = synth(60, 256, 0).eeg;
  assert.strictEqual(G.health(new Float32Array(n), 256).status, "flat");
  assert.strictEqual(G.health(x.map(v => Math.max(-2, Math.min(2, v))), 256).status, "clipped");
  assert.strictEqual(G.health(x.map((v, i) => v + 300 * Math.sin(2 * Math.PI * 50 * i / 256)), 256, 0).status, "mains hum");
  assert.strictEqual(G.health(x, 256, 0.5).status, "heart in signal");
  assert.strictEqual(G.health(x, 256, 0).status, "good");
});

test("heart rhythm summary", () => {
  const beats = Array.from({ length: 600 }, (_, i) => 256 * (i + 1));
  const r = G.heartRhythm(beats, 256);
  assert.ok(Math.abs(r.medianBpm - 60) < 0.5 && r.rmssdMs < 1);
  assert.strictEqual(G.heartRhythm([1, 2], 256), null);
});

// ---------------------------------------------------------------- round four

test("night gate hides a few scattered sure windows", () => {
  const few = Array.from({ length: 100 }, (_, i) => ({ startS: i * 30, rhythm: 0.2, ok: i === 0 }));
  const many = few.map((w, i) => ({ ...w, ok: i % 3 === 0 }));
  assert.strictEqual(G.nightGate(few).filter(w => w.ok).length, 0);
  assert.strictEqual(G.nightGate(many).filter(w => w.ok).length, many.filter(w => w.ok).length);
  assert.deepStrictEqual(G.nightGate([]), []);
});

test("knows which channels are ear or mastoid referenced", () => {
  for (const l of ["C4-A1", "EEG C3-M2", "C4 - A2", "C4A1", "O2A1"]) assert.ok(G.isReferenced(l), l);
  for (const l of ["C4A1", "F3A2"]) assert.ok(G.isEEGlike(l), l);
  for (const l of ["CHIN1", "ECG", "EOG-L"]) assert.ok(!G.isEEGlike(l), l);
  for (const l of ["C4-P4", "Fpz-Cz", "ECG", "C4"]) assert.ok(!G.isReferenced(l), l);
});

test("heart leak meter sees a planted blip and not an absent one", () => {
  const withLeak = synth(400, 256, 0.08, 62, 3), without = synth(400, 256, 0, 62, 3);
  const a = G.heartLeak(withLeak.eeg, 256, withLeak.beats), b = G.heartLeak(without.eeg, 256, without.beats);
  assert.ok(a.leakRatio > 4 * b.leakRatio, `${a.leakRatio} vs ${b.leakRatio}`);
  assert.ok(["clear", "strong"].includes(a.level) && ["none", "slight"].includes(b.level));
  assert.ok(a.shape.length > 50);
  assert.strictEqual(G.heartLeak(new Float32Array(256 * 120), 256, withLeak.beats).level, "flat channel");
});

test("ECG beats stay on one wave when up and down swings are the same size", () => {
  const fs = 256, n = 180 * fs, x = new Float32Array(n), truth = [];
  let s = 7; const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let t = 0.5; t < 178; t += 0.9) truth.push(Math.round(t * fs));
  for (let i = 0; i < n; i++) x[i] = 5 * (rand() - 0.5);
  for (const b of truth) {
    const sAmp = 500 * (0.9 + 0.2 * rand());
    for (let j = -8; j <= 16; j++) {
      const tt = j / fs;
      if (b + j < n) x[b + j] += 500 * Math.exp(-(tt ** 2) / (2 * 0.006 ** 2)) - sAmp * Math.exp(-((tt - 0.03) ** 2) / (2 * 0.006 ** 2));
    }
  }
  const found = G.detectECG(x, fs);
  const lags = truth.map(q => { let best = Infinity; for (const f of found) if (Math.abs(f - q) < Math.abs(best)) best = f - q; return best / fs; });
  const m = lags.reduce((a, b) => a + b, 0) / lags.length;
  const sd = Math.sqrt(lags.reduce((a, b) => a + (b - m) ** 2, 0) / lags.length);
  assert.ok(sd < 0.005, `timing spread ${sd}`);
});

test("reads 24 bit BDF files (BioSemi, OpenBCI) with the right values", () => {
  const fs = 256, n = fs * 4, data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = 400 * Math.sin(i / 9) - 123.4;
  const pad = (s, len) => (String(s) + " ".repeat(len)).slice(0, len);
  let h = "\xffBIOSEMI" + pad("x", 80) + pad("x", 80) + pad("01.01.26", 8) + pad("23.00.00", 8) +
          pad(512, 8) + pad("24BIT", 44) + pad(4, 8) + pad(1, 8) + pad(1, 4) +
          pad("C4-A1", 16) + pad("", 80) + pad("uV", 8) + pad(-262144, 8) + pad(262143, 8) +
          pad(-8388608, 8) + pad(8388607, 8) + pad("", 80) + pad(fs, 8) + pad("", 32);
  const head = Buffer.from(h, "latin1"), body = Buffer.alloc(3 * n);
  const gain = (262143 + 262144) / (8388607 + 8388608);
  for (let i = 0; i < n; i++) {
    let v = Math.round((data[i] + 262144) / gain - 8388608);
    if (v < 0) v += 1 << 24;
    body[3 * i] = v & 255; body[3 * i + 1] = (v >> 8) & 255; body[3 * i + 2] = (v >> 16) & 255;
  }
  const b = Buffer.concat([head, body]);
  const e = G.readEDF(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  assert.equal(e.signals.length, 1); assert.equal(e.signals[0].fs, fs); assert.equal(e.durationS, 4);
  const x = e.read(0);
  let worst = 0; for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(x[i] - data[i]));
  assert.ok(worst < 0.05, `max error ${worst}`);
});

test("writing values back gives a byte for byte copy, and changes land where they belong", () => {
  const { eeg, ecg } = synth(120, 256, 0.05, 62, 5);
  const buf = makeEDF([{ label: "C4-A1", fs: 256, data: eeg }, { label: "ECG", fs: 256, data: ecg }]);
  const e = G.readEDF(buf), copy = buf.slice(0);
  e.write(copy, 0, e.read(0)); e.write(copy, 1, e.read(1));
  assert.deepStrictEqual(new Uint8Array(copy), new Uint8Array(buf));
  const shifted = e.read(0).map(v => v + 50);
  e.write(copy, 0, shifted);
  const back = G.readEDF(copy);
  assert.ok(Math.abs(back.read(0)[1000] - shifted[1000]) < 0.2);
  assert.deepStrictEqual(back.read(1), e.read(1));
  const huge = new Float32Array(eeg.length).fill(1e9);       // held inside the digital range, never wrapped
  e.write(copy, 0, huge);
  assert.ok(Math.abs(G.readEDF(copy).read(0)[5] - 3200) < 0.2);
  assert.throws(() => e.write(new ArrayBuffer(10), 0, eeg), e => e.name === "GhostbeatError");
});

test("removing the heart blip leaves the brainwaves and takes the blip away", () => {
  const { eeg, beats } = synth(600, 256, 0.08, 62, 9), clean = synth(600, 256, 0, 62, 9).eeg;
  const y = G.removeHeartbeats(eeg, beats, 256);
  const before = G.heartLeak(eeg, 256, beats).leakRatio, after = G.heartLeak(y, 256, beats).leakRatio;
  assert.ok(after < 0.25 * before, `${before} -> ${after}`);
  let err = 0, sig = 0;
  for (let i = 0; i < y.length; i++) { err += (y[i] - clean[i]) ** 2; sig += clean[i] ** 2; }
  assert.ok(err / sig < 0.02, `left over ${err / sig}`);
  assert.strictEqual(eeg.length, y.length);
});

test("the clean worker returns a valid copy with the heart removed and the heart channel untouched", () => {
  const vm = require("node:vm");
  const { eeg, ecg, beats } = synth(400, 256, 0.08, 62, 11);
  const buf = makeEDF([{ label: "C4-A1", fs: 256, data: eeg }, { label: "ECG", fs: 256, data: ecg }]);
  const sent = [];
  const ctx = { postMessage: (m) => sent.push(m), Float32Array, Float64Array, Uint8Array, Int16Array, DataView, ArrayBuffer, Math, Set, Array, Number, Object, String, Error };
  ctx.self = ctx; ctx.importScripts = (f) => vm.runInContext(fs.readFileSync(path.join(__dirname, "..", f.split("?")[0]), "utf8"), ctx);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8"), ctx);
  ctx.onmessage({ data: { mode: "clean", buf } });
  const done = sent.find(m => m.type === "cleaned");
  assert.ok(done, JSON.stringify(sent.filter(m => m.type === "error")));
  assert.strictEqual(done.report.length, 1);
  assert.ok(done.report[0].after < 0.25 * done.report[0].before, JSON.stringify(done.report));
  const out = G.readEDF(done.buf);
  assert.deepStrictEqual(out.read(1), G.readEDF(buf).read(1));
  assert.ok(G.heartLeak(out.read(0), 256, beats).leakRatio < 0.25 * G.heartLeak(G.readEDF(buf).read(0), 256, beats).leakRatio);
  sent.length = 0;
  ctx.onmessage({ data: { mode: "clean", buf: makeEDF([{ label: "C4-A1", fs: 256, data: eeg }]) } });
  assert.ok(sent.some(m => m.type === "error" && /no heart/i.test(m.message)));
});
