// Ghostbeat Together tests. Run with: node --test web/tests/together.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const T = require("../together-core.js");
const S = require("./together-sim.js");

const FS = 30;

test("POS turns skin colour changes into a pulse at the right rate, despite light changes", () => {
  const n = 30 * FS, bpm = 72, r = new Float64Array(n), g = new Float64Array(n), b = new Float64Array(n);
  const rand = T.rng(3);
  for (let i = 0; i < n; i++) {
    const t = i / FS, p = Math.sin(2 * Math.PI * bpm / 60 * t), light = 1 + 0.05 * Math.sin(2 * Math.PI * 0.07 * t);
    r[i] = 200 * light * (1 - 0.001 * p) + 0.3 * S.gauss(rand);
    g[i] = 150 * light * (1 - 0.003 * p) + 0.3 * S.gauss(rand);
    b[i] = 120 * light * (1 - 0.0018 * p) + 0.3 * S.gauss(rand);
  }
  const pk = T.spectralPeak(T.pulseWave(r, g, b, FS), FS, 0.7, 3);
  assert.ok(Math.abs(60 * pk.freq - bpm) < 1.5, `got ${60 * pk.freq}`);
  assert.ok(pk.snr > 3);
});

test("beats and beat to beat heart rate come back from a clean pulse wave", () => {
  const P = S.physiology(60, FS, { bpm: 64, seed: 2 });
  const pulse = T.bandpass(P.pulse, FS, 0.7, 3);
  const beats = T.refineBeats(pulse, T.findBeats(pulse, FS), FS);
  assert.ok(Math.abs(beats.length - P.beats.length) <= 2, `${beats.length} vs ${P.beats.length}`);
  const hr = T.beatRate(beats, 0, 59);
  assert.ok(hr.kept > 0.95);
  const ib = P.beats.slice(1).map((v, i) => v - P.beats[i]);
  assert.ok(Math.abs(T.median(hr.rate) - 60 / T.median(ib)) < 1.5);
});

test("shoulder tracker measures sub pixel shifts", () => {
  const prof = (d) => Float64Array.from({ length: 60 }, (_, i) => 100 + 60 / (1 + Math.exp(-(i - 30 - d) / 1.5)));
  for (const d of [-2.5, -0.3, 0, 0.4, 1.7, 4.2]) assert.ok(Math.abs(T.profileShift(prof(0), prof(d)) - d) < 0.05, `shift ${d}`);
  const tr = new T.ShoulderTracker(); let v = 0;
  for (let k = 0; k <= 40; k++) v = tr.update(prof(0.2 * k)); // drifts 8 px, re anchoring on the way
  assert.ok(Math.abs(v - 8) < 0.3, `tracked ${v}`);
});

test("stand ins keep the rhythm of the series they replace", () => {
  const rand = T.rng(9), x = Float64Array.from({ length: 240 }, (_, i) => Math.sin(i / 6) + 0.3 * S.gauss(rand));
  const chance = T.chance((a, b) => T.corrAt(a, b, 0), x, x, 4);
  assert.ok(chance.p < 0.02, "a series matches itself far better than its stand ins");
  const pa = T.spectralPeak(x, 4, 0.05, 1.5).freq, nul = chance.null;
  assert.ok(nul.every(Number.isFinite));
  assert.ok(pa > 0.1 && pa < 0.12);
});

test("heart sync: a follower is found with the right leader, strangers are not", () => {
  const A = S.physiology(120, 4, { bpm: 66, seed: 11 });
  const B = S.physiology(120, 4, { bpm: 75, seed: 12, follow: { rate: A.rate, resp: A.resp, lagS: 2, weight: 0.6 } });
  const C = S.physiology(120, 4, { bpm: 70, seed: 13 });
  const ab = T.heartSync(A.rate, B.rate, 1), ac = T.heartSync(A.rate, C.rate, 1);
  assert.ok(ab.p < 0.05, `linked p ${ab.p}`);
  assert.ok(Math.abs(ab.lagS - 2) <= 0.5, `lag ${ab.lagS}`);
  assert.match(T.leader(ab.lagS, true, ["Ana", "Ben"]).text, /^Ana led/);
  assert.ok(ac.p >= 0.05, `strangers p ${ac.p}`);
});

test("the chance check is fair: about 1 in 20 unrelated pairs pass", () => {
  let fh = 0, fb = 0, n = 0;
  for (let k = 0; k < 40; k++) {
    const A = S.physiology(60, 4, { bpm: 60 + k % 15, breathsPerMin: 11 + (k % 7), seed: 100 + k });
    const B = S.physiology(60, 4, { bpm: 72 - k % 9, breathsPerMin: 13 + (k % 5), seed: 500 + k });
    if (T.heartSync(A.rate, B.rate, k).p < 0.05) fh++;
    const br = (x) => T.bandpass(x, 4, 0.07, 0.7);
    if (T.breathSync(br(A.resp), br(B.resp), k).p < 0.05) fb++;
    n++;
  }
  assert.ok(fh / n <= 0.15, `heart false alarms ${fh}/${n}`);
  assert.ok(fb / n <= 0.15, `breath false alarms ${fb}/${n}`);
});

test("a whole session through the camera: hearts and breaths followed, the guide check passes", () => {
  const dur = 190, parts = [{ key: "apart", t0: 0, t1: 30 }, { key: "guide", t0: 30, t1: 70, guideStart: 30 }, { key: "gaze", t0: 70, t1: 190 }];
  const A = S.physiology(dur, FS, { bpm: 64, breathsPerMin: 13, seed: 21, guide: [30, 70] });
  const own = S.physiology(dur, FS, { bpm: 76, breathsPerMin: 16, seed: 22, guide: [30, 70] });
  // Ben follows Ana 1.5 s later, but only during eye contact
  const B = S.physiology(dur, FS, { bpm: 76, breathsPerMin: 16, seed: 22, guide: [30, 70], follow: { rate: A.rate, resp: A.resp, lagS: 1.5, weight: 0.6 } });
  for (let i = 0; i < 70 * FS; i++) { B.rate[i] = own.rate[i]; B.resp[i] = own.resp[i]; }
  B.beats = S.beatsFromRate(B.rate, FS); B.pulse = S.pulseFromBeats(B.beats, B.rate.length, FS);
  const rec = S.record([{ ...A, skin: "light" }, { ...B, skin: "medium" }], dur, FS, { seed: 3, parts });
  const res = T.analyze(rec);
  const gaze = res.parts[2];
  assert.ok(Math.abs(gaze.people[0].bpm - 64) < 4 && Math.abs(gaze.people[1].bpm - 76) < 5, `bpm ${gaze.people[0].bpm} ${gaze.people[1].bpm}`);
  assert.deepStrictEqual(res.breathCheck, [true, true]);
  assert.ok(res.verdict.heart && res.verdict.heart.sync, `heart p ${gaze.heart && gaze.heart.p}`);
  assert.strictEqual(res.verdict.heart.lead.who, 0);
  assert.ok(res.verdict.breath && res.verdict.breath.sync, `breath p ${gaze.breath && gaze.breath.p}`);
  assert.strictEqual(res.verdict.breath.lead.text, "", "no leader is named from breathing");
});

test("an empty room gives no result instead of a made up one", () => {
  const W = 160, H = 120, img = new Uint8ClampedArray(W * H * 4).fill(90);
  const seats = [new T.Seat(48, 43, 27, 36, { cb: 110, cr: 150 }), new T.Seat(112, 43, 27, 36, { cb: 110, cr: 150 })];
  const frames = []; for (let i = 0; i < 40 * FS; i++) frames.push({ t: i / FS, seats: seats.map((s) => s.read(img, W, H)) });
  const res = T.analyze({ frames, parts: [{ key: "gaze", t0: 0, t1: 40 }], names: ["A", "B"] });
  assert.strictEqual(res.parts[0].heartOk, false);
  assert.strictEqual(res.verdict.heart, null);
  assert.strictEqual(res.verdict.breath, null);
});

test("the breathing guide is 4 s in and 6 s out", () => {
  assert.ok(Math.abs(T.guideAt(0) + 1) < 1e-9);
  assert.ok(Math.abs(T.guideAt(4) - 1) < 1e-9);
  assert.ok(Math.abs(T.guideAt(10) + 1) < 1e-9);
  assert.ok(T.guideAt(2) > -0.1 && T.guideAt(2) < 0.1);
});
