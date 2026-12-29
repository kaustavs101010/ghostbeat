// Test helper for Ghostbeat Together: makes camera frames of two people whose
// skin colour pulses with a known heartbeat and whose shoulders rise and fall
// with a known breath. Used by the automatic tests and by the validation run
// on real heart and breathing recordings (scripts/validate_together.js).
"use strict";
const T = require("../together-core.js");

/** Seeded normal random numbers. */
function gauss(rand) { let u = 0, v = 0; while (u === 0) u = rand(); while (v === 0) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

/** Slowly wandering noise (for head sway and heart rate drift), unit spread. */
function wander(n, fs, tau, rand) {
  const a = Math.exp(-1 / (tau * fs)), x = new Float64Array(n); let s = 0;
  for (let i = 0; i < n; i++) { s = a * s + Math.sqrt(1 - a * a) * gauss(rand); x[i] = s; }
  return x;
}

/** Beat times from a heart rate curve (bpm sampled at fs), integrate and fire. */
function beatsFromRate(rate, fs) {
  const beats = []; let acc = Math.random() * 0 + 0.3;
  for (let i = 0; i < rate.length; i++) { acc += rate[i] / 60 / fs; if (acc >= 1) { acc -= 1; beats.push(i / fs); } }
  return beats;
}

/** A pulse wave (blood volume, 0 to about 1) from beat times: a main bump and a smaller second one. */
function pulseFromBeats(beats, n, fs, delay = 0.2) {
  const p = new Float64Array(n);
  for (const b of beats) {
    const i0 = Math.max(0, Math.floor((b - 0.2) * fs)), i1 = Math.min(n, Math.ceil((b + 1.2) * fs));
    for (let i = i0; i < i1; i++) {
      const t = i / fs - b - delay;
      p[i] += Math.exp(-0.5 * (t / 0.08) ** 2) + 0.35 * Math.exp(-0.5 * ((t - 0.28) / 0.1) ** 2);
    }
  }
  return p;
}

/**
 * Synthetic physiology for one person over `dur` seconds at fs.
 * opts: { bpm, breathsPerMin, rsa (bpm), seed, guide: [t0, t1] when they follow the guide,
 *         follow: {rate, resp, lagS, weight} to copy part of another person's signals }
 */
function physiology(dur, fs, opts = {}) {
  const rand = T.rng(opts.seed || 1), n = Math.round(dur * fs);
  const bpm = opts.bpm || 68, br = (opts.breathsPerMin || 14) / 60, rsa = opts.rsa == null ? 4 : opts.rsa;
  const resp = new Float64Array(n), rate = new Float64Array(n);
  const drift = wander(n, fs, 8, rand), fwob = wander(n, fs, 20, rand);
  let ph = rand() * 2 * Math.PI;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    ph += 2 * Math.PI * br * (1 + 0.15 * fwob[i]) / fs;
    let r = Math.sin(ph);
    if (opts.guide && t >= opts.guide[0] && t < opts.guide[1]) r = 0.9 * T.guideAt(t - opts.guide[0]) + 0.1 * Math.sin(ph);
    resp[i] = r;
    rate[i] = bpm + 2.5 * drift[i] + rsa * r;
  }
  if (opts.follow) {
    const f = opts.follow, k = Math.round(f.lagS * fs), w = f.weight;
    const mr = T.mean(f.rate), ms = T.std(f.rate) || 1, mine = T.mean(rate), sd = T.std(rate) || 1;
    for (let i = 0; i < n; i++) {
      const j = Math.max(0, Math.min(n - 1, i - k));
      rate[i] = (1 - w) * rate[i] + w * (mine + (f.rate[j] - mr) / ms * sd);
      resp[i] = (1 - w) * resp[i] + w * f.resp[j];
    }
  }
  const beats = beatsFromRate(rate, fs);
  return { resp, rate, beats, pulse: pulseFromBeats(beats, n, fs) };
}

/** Heart rate curve (bpm at fs) from real beat times, for copying into another person. */
function rateFromBeats(beats, n, fs) {
  const t = [], v = [];
  for (let i = 1; i < beats.length; i++) { t.push((beats[i] + beats[i - 1]) / 2); v.push(60 / (beats[i] - beats[i - 1])); }
  return T.resample(t, v, fs, 0, (n - 1) / fs);
}

const SKIN = {
  light: { rgb: [224, 172, 140], k: 0.0035 },
  medium: { rgb: [186, 128, 96], k: 0.0026 },
  dark: { rgb: [112, 74, 54], k: 0.0016 },
};

/**
 * Draws frames of two people side by side: skin colour pulses with each
 * person's pulse wave, shoulders rise and fall with their breathing, heads sway
 * a little, the light flickers and the sensor adds grain.
 * people: [{pulse, resp, skin}], each sampled at fs.
 * opts: { W, H, fps, noise, sway (px), breathPx, seed }
 */
function renderer(people, dur, fs, opts = {}) {
  const W = opts.W || 480, H = opts.H || 360, fps = opts.fps || 30, rand = T.rng(opts.seed || 7);
  const noise = opts.noise == null ? 3 : opts.noise, swayPx = opts.sway == null ? 1.2 : opts.sway, breathPx = opts.breathPx == null ? 1.6 : opts.breathPx;
  const nf = Math.floor(dur * fps);
  const img = new Uint8ClampedArray(W * H * 4);
  // background: a soft gradient wall with fixed grain
  const bg = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = 4 * (y * W + x), g = 150 + 40 * (x / W) - 30 * (y / H) + 6 * gauss(rand);
    bg[o] = g * 0.95; bg[o + 1] = g * 0.97; bg[o + 2] = g; bg[o + 3] = 255;
  }
  const NT = 1 << 16, ntab = new Float32Array(NT); for (let i = 0; i < NT; i++) ntab[i] = noise * gauss(rand);
  const seatsX = [0.3 * W, 0.7 * W], faceY = 0.36 * H, rx = 0.085 * W, ry = 0.15 * H;
  const shirts = [[40, 60, 110], [120, 40, 40]];
  const sway = people.map(() => [wander(nf, fps, 3, rand), wander(nf, fps, 3, rand)]);
  const at = (arr, t) => { const i = Math.max(0, Math.min(arr.length - 1, t * fs)); const k = Math.floor(i), f = i - k; return k + 1 < arr.length ? arr[k] * (1 - f) + arr[k + 1] * f : arr[k]; };
  function frame(fi) {
    const t = fi / fps;
    img.set(bg);
    const flick = 1 + 0.004 * Math.sin(2 * Math.PI * 0.05 * t) + 0.0015 * gauss(rand);
    for (let s = 0; s < people.length; s++) {
      const P = people[s], skin = SKIN[P.skin || "light"];
      const resp = at(P.resp, t), pulse = at(P.pulse, t);
      const dx = swayPx * sway[s][0][fi], dy = swayPx * sway[s][1][fi] - 0.35 * breathPx * resp;
      const cx = seatsX[s] + dx, cy = faceY + dy, shoulderY = 0.66 * H - breathPx * resp + 0.5 * dy;
      const m = [1 - 0.3 * skin.k * pulse, 1 - skin.k * pulse, 1 - 0.6 * skin.k * pulse];
      const x0 = Math.max(0, Math.floor(seatsX[s] - 2.6 * rx)), x1 = Math.min(W, Math.ceil(seatsX[s] + 2.6 * rx));
      for (let y = Math.max(0, Math.floor(faceY - 1.4 * ry)); y < H; y++) for (let x = x0; x < x1; x++) {
        const o = 4 * (y * W + x);
        const ex = (x - cx) / rx, ey = (y - cy) / ry;
        let col = null;
        if (ex * ex + ey * ey <= 1) {
          // face, lit from the left so that moving the head changes its brightness a little
          const shade = 1 - 0.18 * ex - 0.08 * ey;
          col = [skin.rgb[0] * m[0] * shade, skin.rgb[1] * m[1] * shade, skin.rgb[2] * m[2] * shade];
        } else if (Math.abs(x - cx) < 0.45 * rx && y > cy && y < shoulderY + 4) {
          const shade = 0.82; col = [skin.rgb[0] * m[0] * shade, skin.rgb[1] * m[1] * shade, skin.rgb[2] * m[2] * shade]; // neck
        } else {
          // shoulders: a rounded top edge that rises and falls with the breath
          const half = 2.3 * rx, u = (x - seatsX[s] - 0.5 * dx) / half;
          if (Math.abs(u) < 1 && y > shoulderY + 18 * u * u) { const c = shirts[s], sh = 1 - 0.15 * (y - shoulderY) / H; col = [c[0] * sh, c[1] * sh, c[2] * sh]; }
        }
        if (col) { img[o] = col[0]; img[o + 1] = col[1]; img[o + 2] = col[2]; }
      }
    }
    // sensor noise and flicker over the whole frame
    let q = Math.floor(rand() * NT);
    for (let o = 0; o < img.length; o += 4) {
      img[o] = img[o] * flick + ntab[q]; img[o + 1] = img[o + 1] * flick + ntab[(q + 7) & (NT - 1)]; img[o + 2] = img[o + 2] * flick + ntab[(q + 13) & (NT - 1)];
      q = (q + 17) & (NT - 1);
    }
    return img;
  }
  return { W, H, fps, nf, frame, seatsX, faceY, rx, ry, rand };
}

/**
 * Renders frames and feeds them to two Seat trackers exactly like the web
 * page does. Returns the recording that Together.analyze expects.
 * opts as renderer, plus { parts, jitterMs, drop }.
 */
function record(people, dur, fs, opts = {}) {
  const R = renderer(people, dur, fs, opts), { W, H, rand } = R;
  let seats = null;
  const frames = [];
  for (let fi = 0; fi < R.nf; fi++) {
    const t = fi / R.fps, img = R.frame(fi);
    // the page asks both people to sit in the guide ovals, then samples the skin colour there
    if (!seats) seats = R.seatsX.map(x => new T.Seat(x, R.faceY, 2 * R.rx, 2 * R.ry, T.sampleSkin(img, W, H, x, R.faceY, 0.5 * R.rx, 0.5 * R.ry)));
    if (opts.drop && rand() < opts.drop) continue; // a dropped frame
    const tCam = t + (opts.jitterMs == null ? 4 : opts.jitterMs) / 1000 * gauss(rand);
    frames.push({ t: tCam, seats: seats.map(seat => seat.read(img, W, H)) });
  }
  return { frames, parts: opts.parts || [{ key: "gaze", t0: 0, t1: dur }], names: ["Ana", "Ben"], W, H };
}

module.exports = { gauss, wander, beatsFromRate, pulseFromBeats, physiology, rateFromBeats, renderer, record, SKIN };
