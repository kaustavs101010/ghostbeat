// Validation of Ghostbeat Together on real heart and breathing recordings.
//
// Data: CEBS database (PhysioNet, Garcia-Gonzalez et al.), 20 healthy adults
// lying still, ECG beat marks and a chest breathing band. Prepare it with
//   python3 scripts/prep_cebs.py <folder with b001..b020> phys.json
// then run
//   node scripts/validate_together.js phys.json out.json [pairs]
//
// Each test renders a two person camera recording: person A's skin pulses with
// A's real heartbeats and A's shoulders move with A's real breathing, same for
// B, then runs the exact analysis the web page runs.
//   1. Strangers: A and B are different people recorded on different days.
//      Their hearts cannot be in sync, so "in sync" here is a false alarm.
//   2. Linked: B's heart rate and breathing are part copied from A, 1.5 s later.
//      Here "in sync, A leads" is the right answer.
"use strict";
const fs = require("node:fs");
const T = require("../web/together-core.js");
const S = require("../web/tests/together-sim.js");

const [, , inFile, outFile, nPairsArg] = process.argv;
const phys = JSON.parse(fs.readFileSync(inFile, "utf8"));
const ids = Object.keys(phys).sort();
const FSIM = 30, DUR = 120, skins = ["light", "medium", "dark"];

function take(id, start) {
  const p = phys[id], n = Math.round(DUR * FSIM);
  const beats = p.beats.filter(b => b >= start && b < start + DUR).map(b => b - start);
  const resp = Float64Array.from(p.resp30.slice(Math.round(start * FSIM), Math.round(start * FSIM) + n));
  return { beats, resp, pulse: S.pulseFromBeats(beats, n, FSIM), rate: S.rateFromBeats(beats, n, FSIM) };
}
function linked(a, b, lagS, w) {
  const n = a.rate.length, k = Math.round(lagS * FSIM), ma = T.mean(a.rate), sa = T.std(a.rate), mb = T.mean(b.rate), sb = T.std(b.rate);
  const rate = new Float64Array(n), resp = new Float64Array(n);
  for (let i = 0; i < n; i++) { const j = Math.max(0, i - k); rate[i] = (1 - w) * b.rate[i] + w * (mb + (a.rate[j] - ma) / sa * sb); resp[i] = (1 - w) * b.resp[i] + w * a.resp[j]; }
  const beats = S.beatsFromRate(rate, FSIM);
  return { beats, resp, rate, pulse: S.pulseFromBeats(beats, n, FSIM) };
}
const trueBpm = (beats) => { const d = []; for (let i = 1; i < beats.length; i++) d.push(beats[i] - beats[i - 1]); return 60 / T.mean(d); };

/** The same chance test on the perfect reference signals (no camera), to see the test itself is fair. */
function reference(a, b) {
  const ra = T.beatRate(a.beats, 0, DUR - 0.25).rate, rb = T.beatRate(b.beats, 0, DUR - 0.25).rate;
  const dn = (x) => T.bandpass(T.resample(Array.from(x, (_, i) => i / FSIM), x, 4, 0, DUR - 0.25), 4, 0.07, 0.7);
  return { heart: T.heartSync(ra, rb, 5), breath: T.breathSync(dn(a.resp), dn(b.resp), 6) };
}

const pairs = [];
for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i], ids[j]]);
// spread the pairs out so a short run still covers many people
const order = pairs.map((p, k) => [((k * 7919) % pairs.length), p]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
const N = Math.min(order.length, Number(nPairsArg) || 40);
const rows = [];
for (let k = 0; k < N; k++) {
  const [ia, ib] = order[k];
  const a = take(ia, 30), bOwn = take(ib, 110);
  for (const kind of ["strangers", "linked"]) {
    const b = kind === "linked" ? linked(a, bOwn, 1.5, 0.5) : bOwn;
    const skinA = skins[k % 3], skinB = skins[(k + 1) % 3];
    const rec = S.record([{ ...a, skin: skinA }, { ...b, skin: skinB }], DUR, FSIM, { seed: 100 + k });
    const res = T.analyze(rec), p = res.parts[0], ref = reference(a, b);
    rows.push({
      kind, a: ia, b: ib, skinA, skinB,
      bpmA: trueBpm(a.beats), bpmB: trueBpm(b.beats), camA: p.people[0].bpm, camB: p.people[1].bpm,
      heartOk: p.heartOk, breathOk: p.breathOk,
      heart: p.heart || null, breath: p.breath || null, ref,
    });
    const h = p.heart ? `heart r ${p.heart.r.toFixed(2)} p ${p.heart.p.toFixed(3)} lag ${p.heart.lagS}` : "heart not measured";
    const br = p.breath ? `breath plv ${p.breath.plv.toFixed(2)} p ${p.breath.p.toFixed(3)} lag ${p.breath.lagS.toFixed(1)}` : "breath not measured";
    console.log(`${k} ${kind} ${ia}-${ib} ${skinA}/${skinB} bpm ${rows.at(-1).bpmA.toFixed(1)}/${(p.people[0].bpm || 0).toFixed(1)} ${rows.at(-1).bpmB.toFixed(1)}/${(p.people[1].bpm || 0).toFixed(1)} | ${h} | ${br} | ref heart p ${ref.heart.p.toFixed(3)} breath p ${ref.breath.p.toFixed(3)}`);
  }
}

function rate(sel, f) { const r = rows.filter(sel); return { n: r.length, k: r.filter(f).length, share: r.length ? r.filter(f).length / r.length : NaN }; }
const s = rows.filter(r => r.kind === "strangers"), l = rows.filter(r => r.kind === "linked");
const err = rows.flatMap(r => [Math.abs(r.camA - r.bpmA), Math.abs(r.camB - r.bpmB)]).filter(Number.isFinite);
const errBy = (skin) => rows.flatMap(r => [r.skinA === skin ? Math.abs(r.camA - r.bpmA) : NaN, r.skinB === skin ? Math.abs(r.camB - r.bpmB) : NaN]).filter(Number.isFinite);
const summary = {
  pairs: N, seconds: DUR,
  heartRateError: { median: T.median(err), within3: err.filter(e => e <= 3).length / err.length, light: T.median(errBy("light")), medium: T.median(errBy("medium")), dark: T.median(errBy("dark")) },
  strangers: {
    heartFalseAlarm: rate(r => r.kind === "strangers" && r.heart, r => r.heart.p < 0.05),
    breathFalseAlarm: rate(r => r.kind === "strangers" && r.breath, r => r.breath.p < 0.05),
    refHeartFalseAlarm: rate(r => r.kind === "strangers", r => r.ref.heart.p < 0.05),
    refBreathFalseAlarm: rate(r => r.kind === "strangers", r => r.ref.breath.p < 0.05),
  },
  linked: {
    heartFound: rate(r => r.kind === "linked" && r.heart, r => r.heart.p < 0.05),
    heartLeaderRight: rate(r => r.kind === "linked" && r.heart && r.heart.p < 0.05, r => r.heart.lagS >= 0.75),
    breathFound: rate(r => r.kind === "linked" && r.breath, r => r.breath.p < 0.05),
    breathLeaderRight: rate(r => r.kind === "linked" && r.breath && r.breath.p < 0.05, r => r.breath.leadClear && r.breath.lagS >= 0.5),
    refHeartFound: rate(r => r.kind === "linked", r => r.ref.heart.p < 0.05),
    refBreathFound: rate(r => r.kind === "linked", r => r.ref.breath.p < 0.05),
  },
  measured: { heart: rate(() => true, r => r.heartOk), breath: rate(() => true, r => r.breathOk) },
};
console.log(JSON.stringify(summary, null, 1));
if (outFile) fs.writeFileSync(outFile, JSON.stringify({ summary, rows }, null, 1));
