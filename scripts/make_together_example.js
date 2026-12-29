// Builds the example result shown on together.html.
//   node scripts/make_together_example.js phys.json web/together-example.json
// phys.json comes from scripts/prep_cebs.py (CEBS database on PhysioNet).
// Two real people (b003 and b009) for "Apart"; a breathing guide followed by both
// for "Breathe together"; for "Eye contact", 55% of Ben's heart rate and
// breathing copied from Ana, 1.5 s later, so the right answer is "in sync, Ana led".
"use strict";
const fs = require("node:fs");
const T = require("../web/together-core.js");
const S = require("../web/tests/together-sim.js");

const [, , inFile, outFile] = process.argv;
const phys = JSON.parse(fs.readFileSync(inFile, "utf8"));
const F = 30, DUR = 250, n = DUR * F;
const parts = [{ key: "apart", t0: 10, t1: 70 }, { key: "guide", t0: 70, t1: 130, guideStart: 70 }, { key: "gaze", t0: 130, t1: 250 }];

function realFrom(id, start) {
  const p = phys[id];
  const beats = p.beats.filter((b) => b >= start && b < start + DUR).map((b) => b - start);
  return { rate: S.rateFromBeats(beats, n, F), resp: Float64Array.from(p.resp30.slice(start * F, start * F + n)) };
}
function guided(own, seed) {
  const rand = T.rng(seed), drift = S.wander(n, F, 8, rand), m = T.mean(own.rate.slice(10 * F, 70 * F));
  for (let i = 70 * F; i < 130 * F; i++) {
    const r = 0.9 * T.guideAt(i / F - 70) + 0.15 * S.gauss(rand) * 0.3;
    own.resp[i] = 1.4 * r; own.rate[i] = m + 5 * r + 1.5 * drift[i];
  }
}
const A = realFrom("b003", 20), B = realFrom("b009", 120);
guided(A, 5); guided(B, 6);
// eye contact: Ben follows Ana
const k = Math.round(1.5 * F), w = 0.55, s0 = 130 * F;
const ma = T.mean(A.rate.slice(s0)), sa = T.std(A.rate.slice(s0)), mb = T.mean(B.rate.slice(s0)), sb = T.std(B.rate.slice(s0));
for (let i = s0; i < n; i++) { const j = i - k; B.rate[i] = (1 - w) * B.rate[i] + w * (mb + (A.rate[j] - ma) / sa * sb); B.resp[i] = (1 - w) * B.resp[i] + w * A.resp[j]; }
for (const P of [A, B]) { P.beats = S.beatsFromRate(P.rate, F); P.pulse = S.pulseFromBeats(P.beats, n, F); }

const rec = S.record([{ ...A, skin: "light" }, { ...B, skin: "medium" }], DUR, F, { seed: 42, parts });
rec.names = ["Ana", "Ben"];
const res = T.analyze(rec);
res.example = true; res.hiddenS = 0;
console.log(JSON.stringify(res.verdict), "breath check", res.breathCheck, "guide", res.parts[1].guide);
for (const p of res.parts) console.log(p.key, "heart", p.heart && p.heart.r.toFixed(2), p.heart && p.heart.p, "breath", p.breath && p.breath.plv.toFixed(2), p.breath && p.breath.p, p.people.map((q) => q.bpm && q.bpm.toFixed(1)));
fs.writeFileSync(outFile, JSON.stringify(res));
