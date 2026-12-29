/*
 * Ghostbeat Together: the page.
 * Camera in, a few numbers per frame out, all in this tab.
 * Made by Kaustav Sharma. For learning and wellness. Not a medical device.
 */
(function () {
  "use strict";
  const T = window.Together;
  const $ = (id) => document.getElementById(id);
  const PARTS = [
    { key: "settle", dur: 10, name: "Settle in", tip: "Sit still and breathe normally" },
    { key: "apart", dur: 60, name: "Apart", tip: "Look away from each other. Breathe normally and stay still." },
    { key: "guide", dur: 60, name: "Breathe together", tip: "Breathe in as the circle grows, out as it shrinks" },
    { key: "gaze", dur: 120, name: "Eye contact", tip: "Look into each other's eyes. Stay quiet and still. Smiling is fine." },
  ];
  const TOTAL = PARTS.reduce((s, p) => s + p.dur, 0);
  const W = 480;
  let H = 360;

  // ---------------------------------------------------------------- state
  let stream = null, video = null, proc = null, pctx = null, running = false, seats = null, frames = [], t0 = null, lastT = -1;
  let guides = null, liveTimer = 0, hiddenAt = null, hiddenTotal = 0, wake = null, lastResult = null, loopId = 0;
  const lost = [0, 0];

  function color(v) { const d = document.createElement("span"); d.style.color = `var(${v})`; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; }
  function names() { return [($("nameA").value || "").trim() || "Left", ($("nameB").value || "").trim() || "Right"]; }
  function show(id) { for (const p of ["pSetup", "pCam", "pDone", "pError"]) $(p).hidden = p !== id; }
  function step(n) { document.querySelectorAll("#steps li").forEach((li) => { const k = +li.dataset.step; li.classList.toggle("on", k === n); li.classList.toggle("done", k < n); }); }
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, "0")}`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------------------------------------------------------- camera
  async function camOn() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail("This browser can't use the camera here.", "Try a recent Chrome, Edge, Safari or Firefox, and open the page from its https address.");
    $("camOn").disabled = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
    } catch (e) {
      $("camOn").disabled = false;
      const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
      return fail(denied ? "The camera wasn't allowed." : "The camera didn't start.", denied ? "Allow the camera for this page in your browser's address bar or settings, then try again." : "Check that no other app is using the camera, then try again.");
    }
    video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.setAttribute("playsinline", ""); video.srcObject = stream;
    await video.play().catch(() => {});
    await new Promise((r) => { if (video.videoWidth) r(); else video.onloadedmetadata = () => r(); });
    H = Math.round(W * video.videoHeight / video.videoWidth) || 360;
    proc = document.createElement("canvas"); proc.width = W; proc.height = H;
    pctx = proc.getContext("2d", { willReadFrequently: true });
    const view = $("view"); view.width = W; view.height = H; view.parentElement.style.aspectRatio = `${W} / ${H}`;
    const rx = 0.09 * W, ry = Math.min(0.16 * H, 1.32 * rx);
    guides = [{ x: 0.3 * W, y: 0.36 * H, rx, ry }, { x: 0.7 * W, y: 0.36 * H, rx, ry }];
    const [a, b] = names(); $("seatAName").textContent = a; $("seatBName").textContent = b;
    seats = null; frames = []; running = false;
    show("pCam"); step(2); $("placeBox").hidden = false; $("runBox").hidden = true; $("overlay").hidden = true; $("camWarn").hidden = true;
    if (H > W) warn("Turn the phone sideways so both faces fit side by side.");
    $("camOn").disabled = false;
    loop();
  }

  function camOff() {
    loopId++;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null; running = false;
    if (wake) { wake.release().catch(() => {}); wake = null; }
  }

  function loop() {
    const id = ++loopId;
    const next = (fn) => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(fn) : requestAnimationFrame((now) => fn(now, null)));
    const tick = (now, meta) => {
      if (id !== loopId || !stream) return;
      const tm = (meta && Number.isFinite(meta.captureTime) && meta.captureTime > 0 ? meta.captureTime : now) / 1000;
      if (tm > lastT) { lastT = tm; frame(tm); }
      next(tick);
    };
    next(tick);
  }

  // generic skin test, only used to tell people when a face is inside an oval
  function skinShare(data, g) {
    let n = 0, k = 0;
    for (let y = Math.round(g.y - 0.6 * g.ry); y < g.y + 0.6 * g.ry; y += 2) for (let x = Math.round(g.x - 0.6 * g.rx); x < g.x + 0.6 * g.rx; x += 2) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const o = 4 * (y * W + x), r = data[o], gg = data[o + 1], b = data[o + 2];
      const cb = 128 - 0.168736 * r - 0.331264 * gg + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * gg - 0.081312 * b;
      n++; if (cr > 133 && cr < 180 && cb > 75 && cb < 130) k++;
    }
    return n ? k / n : 0;
  }

  function frame(tm) {
    pctx.save(); pctx.translate(W, 0); pctx.scale(-1, 1); pctx.drawImage(video, 0, 0, W, H); pctx.restore(); // mirror, like a selfie
    const img = pctx.getImageData(0, 0, W, H), data = img.data;
    const view = $("view").getContext("2d");
    view.drawImage(proc, 0, 0);
    const red = color("--red"), blue = color("--blue");
    view.lineWidth = 2.5;
    if (!seats) {
      const ok = guides.map((g) => skinShare(data, g) > 0.45);
      guides.forEach((g, i) => { view.strokeStyle = ok[i] ? "#3fd38a" : "rgba(255,255,255,.9)"; view.setLineDash(ok[i] ? [] : [8, 6]); view.beginPath(); view.ellipse(g.x, g.y, g.rx, g.ry, 0, 0, 2 * Math.PI); view.stroke(); });
      view.setLineDash([]);
      seatStatus(0, ok[0] ? ["ok", "In place"] : ["warn", "Move into the oval"]);
      seatStatus(1, ok[1] ? ["ok", "In place"] : ["warn", "Move into the oval"]);
      $("ready").disabled = !(ok[0] && ok[1]);
      $("placeTip").textContent = ok[0] && ok[1] ? "Both faces found. Press the button when you're comfortable." : "Move so that each face sits inside one oval, with your shoulders showing below. Light on your faces helps.";
      return;
    }
    const t = tm - t0;
    const read = seats.map((s) => s.read(data, W, H));
    if (running) frames.push({ t, seats: read });
    read.forEach((r, i) => {
      view.strokeStyle = i ? blue : red; view.strokeRect(r.x - r.w / 2, r.y - r.h / 2, r.w, r.h);
      const b = seats[i].band; if (b) { view.globalAlpha = 0.5; view.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); view.globalAlpha = 1; }
      lost[i] = r.found ? 0 : lost[i] + 1;
    });
    if (running) progress(t);
    if (performance.now() - liveTimer > 1000) { liveTimer = performance.now(); live(); }
  }

  function seatStatus(i, [kind, text]) { const el = $(i ? "seatBStatus" : "seatAStatus"); el.className = `status ${kind}`; el.textContent = text; }
  function warn(text) { const w = $("camWarn"); w.textContent = text; w.hidden = !text; }

  // live heart rate and pulse wave from the last 10 seconds
  function live() {
    if (!frames.length) return;
    const tEnd = frames[frames.length - 1].t, recent = frames.filter((f) => f.t > tEnd - 10);
    const c = $("live"), dpr = window.devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    c.width = w * dpr; c.height = h * dpr; const g = c.getContext("2d"); g.scale(dpr, dpr);
    [0, 1].forEach((s) => {
      const ok = recent.filter((f) => f.seats[s].found);
      const el = $(s ? "seatBBpm" : "seatABpm");
      if (lost[s] > 60) seatStatus(s, ["warn", "Can't see you"]);
      if (ok.length < 8 * T.FS || recent[recent.length - 1].t - recent[0].t < 8) { el.textContent = "--"; if (lost[s] <= 60) seatStatus(s, ["info", "Finding pulse"]); return; }
      const tt = ok.map((f) => f.t), t1 = tt[tt.length - 1], ta = tt[0];
      const R = T.resample(tt, ok.map((f) => f.seats[s].r), T.FS, ta, t1), G = T.resample(tt, ok.map((f) => f.seats[s].g), T.FS, ta, t1), B = T.resample(tt, ok.map((f) => f.seats[s].b), T.FS, ta, t1);
      const p = T.pulseWave(R, G, B, T.FS), pk = T.spectralPeak(p, T.FS, T.PULSE_BAND[0], T.PULSE_BAND[1]);
      const clear = pk.snr > -4;
      el.textContent = clear ? Math.round(60 * pk.freq) : "--";
      if (lost[s] <= 60) seatStatus(s, clear ? ["ok", "Pulse found"] : ["warn", "Pulse not clear, more light helps"]);
      // last 6 seconds of the wave
      const n = Math.min(p.length, 6 * T.FS), seg = p.slice(p.length - n), sd = T.std(seg) || 1;
      g.strokeStyle = color(s ? "--blue" : "--red"); g.lineWidth = 2; g.beginPath();
      for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * w, y = h * (s ? 0.72 : 0.3) - (seg[i] / sd) * h * 0.09; i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    });
  }

  // ---------------------------------------------------------------- the session
  function ready() {
    const pctxData = pctx.getImageData(0, 0, W, H).data;
    seats = guides.map((g) => new T.Seat(g.x, g.y, 2 * g.rx, 2 * g.ry, T.sampleSkin(pctxData, W, H, g.x, g.y, 0.5 * g.rx, 0.5 * g.ry)));
    frames = []; t0 = lastT; running = true; hiddenTotal = 0; hiddenAt = null;
    $("placeBox").hidden = true; $("runBox").hidden = false; $("overlay").hidden = false; step(3);
    if (navigator.wakeLock) navigator.wakeLock.request("screen").then((w) => { wake = w; }).catch(() => {});
    progress(0);
  }

  function partAt(t) { let s = 0; for (const p of PARTS) { if (t < s + p.dur) return { part: p, start: s }; s += p.dur; } return null; }

  function progress(t) {
    $("meterFill").style.width = `${Math.min(100, (100 * t) / TOTAL)}%`;
    $("meter").setAttribute("aria-valuenow", Math.round((100 * t) / TOTAL));
    $("timeLeft").textContent = fmt(TOTAL - t);
    const at = partAt(t);
    if (!at) return finish();
    const { part, start } = at;
    if ($("partName").textContent !== part.name) {
      $("partName").textContent = part.name; $("partTip").textContent = part.tip; $("stageText").textContent = part.name;
      document.querySelectorAll("#partsList li").forEach((li) => { const idx = PARTS.findIndex((p) => p.key === li.dataset.part), me = PARTS.indexOf(part); li.classList.toggle("on", idx === me); li.classList.toggle("done", idx < me); });
    }
    const pacer = $("pacer");
    pacer.hidden = part.key !== "guide";
    if (part.key === "guide") {
      const g = T.guideAt(t - start); // +1 full, -1 empty
      pacer.style.setProperty("--s", (0.45 + 0.55 * (g + 1) / 2).toFixed(3));
      const c = (t - start) % 10; $("pacerWord").textContent = c < 4 ? "In" : "Out";
    }
    if (lost[0] > 60 || lost[1] > 60) warn("One of you is out of view. Move back into place: the boxes follow your faces.");
    else if (!$("camWarn").textContent.startsWith("The tab")) warn("");
  }

  function finish() {
    if (!running) return;
    running = false;
    const recFrames = frames.slice();
    camOff();
    show("pDone"); step(4);
    $("result").innerHTML = '<p class="answer">Working out your result…</p>';
    setTimeout(() => {
      let s = 0; const parts = [];
      for (const p of PARTS) { if (p.key !== "settle") parts.push({ key: p.key, name: p.name, t0: s, t1: s + p.dur, guideStart: s }); s += p.dur; }
      try {
        const res = T.analyze({ frames: recFrames, parts, names: names() });
        res.hiddenS = hiddenTotal; res.made = new Date().toISOString();
        lastResult = res;
        render(res, $("result"), false);
      } catch (e) {
        $("result").innerHTML = '<p class="answer">Something went wrong working out the result.</p><p class="muted">Please try again. If it keeps happening, let us know on GitHub.</p>';
      }
    }, 60);
  }

  function stop() { camOff(); seats = null; frames = []; show("pSetup"); step(1); }

  function fail(title, text) { camOff(); $("errTitle").textContent = title; $("errText").textContent = text; show("pError"); }

  document.addEventListener("visibilitychange", () => {
    if (!running) return;
    if (document.hidden) hiddenAt = performance.now();
    else if (hiddenAt) { hiddenTotal += (performance.now() - hiddenAt) / 1000; hiddenAt = null; warn("The tab was in the background for a moment, so part of the recording is missing. Keep this tab in front."); }
  });

  // ---------------------------------------------------------------- the result
  const pct = (v) => `${Math.round(100 * v)}%`;
  const r2 = (v) => (v == null || !Number.isFinite(v) ? "–" : v.toFixed(2));

  function headline(v, res) {
    const hs = v.heart, B = v.breath;
    if (!hs) return ["We couldn't read both pulses clearly.", "Add light in front of your faces (a lamp or a window), sit a little closer, and keep still, then try again."];
    if (hs.sync && B && B.sync) return ["Your hearts <em>and</em> your breathing were in sync.", "Both moved together during eye contact more than 95 of 100 chance pairings."];
    if (hs.sync) return ["Your hearts were <em>in sync.</em>", "Your heart rates rose and fell together during eye contact more than 95 of 100 chance pairings."];
    if (B && B.sync) return ["Your breathing was <em>in sync.</em>", "Your hearts didn't pass the chance check this time, but your breaths moved together."];
    return ["No clear sync <em>this time.</em>", "That's the most common result, and it's fine: heart sync is small and comes and goes. Try again after laughing together, a walk side by side, or humming the same note."];
  }

  function scoreTile(label, s, sync, note) {
    if (s == null) return `<div class="score"><span class="muted">${label}</span><b>–</b><span class="muted">${note}</span></div>`;
    return `<div class="score${sync ? " yes" : ""}"><span class="muted">${label}</span><b>${s}<small>/100</small></b><div class="ring"><i style="width:${s}%"></i></div><p class="muted" style="margin:8px 0 0">${sync ? "In sync: stronger than " + Math.min(99, s) + " of 100 chance pairings." : "Not above chance."}</p></div>`;
  }

  function render(res, box, example) {
    const v = res.verdict, [nA, nB] = res.names.map(esc);
    const [h1, sub] = headline(v, res);
    const gaze = res.parts.find((p) => p.key === "gaze"), guide = res.parts.find((p) => p.key === "guide");
    const breathNote = res.breathCheck && !res.breathCheck.every(Boolean)
      ? `Not measured: in "Breathe together" the camera couldn't follow ${res.breathCheck[0] ? "" : nA}${!res.breathCheck[0] && !res.breathCheck[1] ? " and " : ""}${res.breathCheck[1] ? "" : nB} breathing with the guide. Make sure shoulders show.`
      : "Not measured: breathing wasn't clear.";
    const lead = v.heart && v.heart.sync ? v.heart.lead.text : v.breath && v.breath.sync ? v.breath.lead.text : "";
    let html = `<div class="verdict"><div><p class="kicker">${example ? "Example" : "Your result"} · ${nA} and ${nB}</p><p class="answer">${h1}</p><p class="muted">${sub}</p>${lead ? `<p class="lead-line"><b>Who led:</b> ${esc(lead)}</p>` : ""}</div>
      <div class="scores">${scoreTile("Heart sync", v.heart ? v.heart.score : null, v.heart && v.heart.sync, "Not measured: pulse not clear.")}${scoreTile("Breathing sync", v.breath ? v.breath.score : null, v.breath && v.breath.sync, breathNote)}</div></div>`;
    if (v.heart && v.heart.apartR != null) html += `<p class="note${v.heart.r > v.heart.apartR ? " ok" : ""}">How closely your heart rates moved together, from 0 (not at all) to 1 (perfectly): <b>${r2(Math.max(0, v.heart.apartR))}</b> while apart, <b>${r2(Math.max(0, v.heart.r))}</b> during eye contact.</p>`;
    // people
    html += '<div class="people">';
    res.names.forEach((nm, i) => {
      const g = gaze && gaze.people[i], all = res.parts.map((p) => p.people[i]).filter((p) => p.usable);
      const own = res.parts.filter((p) => p.key !== "guide").map((p) => p.people[i]).filter((p) => p.usable); // the guide sets its own pace
      const bpm = T.median(all.map((p) => p.bpm)), br = T.mean(own.map((p) => p.breathsPerMin)), snr = T.median(all.map((p) => p.pulseSnr)), kept = T.median(all.map((p) => p.kept));
      const clear = all.length && snr > -2 && kept > 0.75 ? "Clear" : all.length && snr > -6 ? "Fair" : "Weak";
      html += `<div class="person"><h3>${esc(nm)}</h3><dl>
        <dt>Average heart rate</dt><dd>${Number.isFinite(bpm) ? Math.round(bpm) + " a minute" : "–"}</dd>
        <dt>Breathing</dt><dd>${Number.isFinite(br) ? Math.round(br) + " breaths a minute" : "–"}</dd>
        <dt>Pulse signal</dt><dd>${clear}</dd>
        <dt>Followed the breathing guide</dt><dd>${guide && guide.guide ? (guide.guide[i] >= 0.5 ? "Yes" : "Not clearly") + ` (${pct(guide.guide[i])})` : "–"}</dd>
        <dt>Face in view</dt><dd>${g ? pct(g.seen) : "–"}</dd></dl></div>`;
    });
    html += "</div>";
    html += `<div class="chartbox"><h3>Heart rates through the session</h3><canvas id="${example ? "x" : "r"}Hr"></canvas><div class="legend"><span>${nA}</span><span>${nB}</span></div></div>`;
    if (gaze && gaze.timeline && gaze.timeline.length) html += `<div class="chartbox"><h3>Heart sync moment by moment, eye contact</h3><p class="tiny muted" style="margin:0">Each point compares the last 20 seconds. Above the line, your heart rates were moving together.</p><canvas id="${example ? "x" : "r"}Sync"></canvas></div>`;
    html += `<div class="chartbox"><h3>Breathing</h3><canvas id="${example ? "x" : "r"}Br"></canvas><div class="legend"><span>${nA}</span><span>${nB}</span></div></div>`;
    // table by part
    html += '<div class="scroll"><table class="parttable"><thead><tr><th>Part</th><th>Heart match (0 to 1)</th><th>Heart chance score</th><th>Breathing match (0 to 1)</th><th>Breathing chance score</th></tr></thead><tbody>';
    for (const p of res.parts) {
      const nm = { apart: "Apart", guide: "Breathe together", gaze: "Eye contact" }[p.key] || p.key;
      html += `<tr><td>${nm}</td><td>${p.heart ? r2(Math.max(0, p.heart.r)) : "–"}</td><td>${p.heart ? Math.round(100 * p.heart.beats) : "–"}</td><td>${p.breath ? r2(p.breath.plv) : "–"}</td><td>${p.breath ? Math.round(100 * p.breath.beats) : "–"}</td></tr>`;
    }
    html += "</tbody></table></div>";
    html += `<p class="tiny muted" style="margin-top:14px">In "Breathe together" you both follow the same guide, so your breathing and hearts are expected to match there: it's the camera check, not part of your score. Your score comes from eye contact. A chance score above 95 counts as in sync. Heart rates are camera estimates. For fun and learning, not a medical test.${res.hiddenS > 2 ? ` The tab was in the background for ${Math.round(res.hiddenS)} s.` : ""}</p>`;
    box.innerHTML = html;
    const pre = example ? "x" : "r";
    requestAnimationFrame(() => { drawHr($(pre + "Hr"), res); if ($(pre + "Sync")) drawSync($(pre + "Sync"), gaze); drawBreath($(pre + "Br"), res); });
  }

  // ---------------------------------------------------------------- charts
  function setup(c, h = 240) {
    const dpr = window.devicePixelRatio || 1, w = c.clientWidth || 600; c.width = w * dpr; c.height = h * dpr; c.style.height = h + "px";
    const g = c.getContext("2d"); g.scale(dpr, dpr); g.font = "12.5px system-ui, sans-serif"; return { g, w, h };
  }
  function axes(g, w, h, pad, x0, x1, y0, y1, ylab) {
    g.strokeStyle = color("--rule"); g.fillStyle = color("--ink-2"); g.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const y = pad.t + (h - pad.t - pad.b) * k / 4; g.beginPath(); g.moveTo(pad.l, y); g.lineTo(w - pad.r, y); g.stroke(); g.fillText((y1 - (y1 - y0) * k / 4).toFixed(ylab), 2, y + 4); }
  }
  const sx = (pad, w, x0, x1) => (x) => pad.l + (w - pad.l - pad.r) * (x - x0) / (x1 - x0);
  const sy = (pad, h, y0, y1) => (y) => h - pad.b - (h - pad.t - pad.b) * (y - y0) / (y1 - y0);
  function line(g, xs, ys, X, Y, col, wdt = 2) { g.strokeStyle = col; g.lineWidth = wdt; g.beginPath(); let on = false; for (let i = 0; i < xs.length; i++) { if (!Number.isFinite(ys[i])) { on = false; continue; } const x = X(xs[i]), y = Y(ys[i]); on ? g.lineTo(x, y) : g.moveTo(x, y); on = true; } g.stroke(); }

  function drawHr(c, res) {
    if (!c) return; const { g, w, h } = setup(c), pad = { l: 34, r: 8, t: 22, b: 18 };
    const sers = [0, 1].map((i) => res.parts.flatMap((p) => (p.series[i] ? p.series[i].hr.map((v, k) => [p.t0 + k / T.RATE_FS, v]) : [])));
    const all = sers.flat().map((p) => p[1]).filter(Number.isFinite); if (!all.length) return;
    const x0 = res.parts[0].t0, x1 = res.parts[res.parts.length - 1].t1, y0 = Math.floor(Math.min(...all) - 3), y1 = Math.ceil(Math.max(...all) + 3);
    axes(g, w, h, pad, x0, x1, y0, y1, 0);
    const X = sx(pad, w, x0, x1), Y = sy(pad, h, y0, y1);
    g.fillStyle = color("--ink-2");
    for (const p of res.parts) { g.strokeStyle = color("--ink-2"); g.setLineDash([3, 4]); g.beginPath(); g.moveTo(X(p.t0), pad.t - 6); g.lineTo(X(p.t0), h - pad.b); g.stroke(); g.setLineDash([]); g.fillText({ apart: "Apart", guide: "Breathe together", gaze: "Eye contact" }[p.key] || p.key, X(p.t0) + 5, pad.t - 8); }
    [color("--red"), color("--blue")].forEach((col, i) => line(g, sers[i].map((p) => p[0]), sers[i].map((p) => p[1]), X, Y, col));
  }
  function drawSync(c, gaze) {
    const { g, w, h } = setup(c, 180), pad = { l: 34, r: 8, t: 10, b: 18 };
    const tl = gaze.timeline, x0 = gaze.t0 + tl[0].t, x1 = gaze.t0 + tl[tl.length - 1].t;
    axes(g, w, h, pad, x0, x1, -1, 1, 1);
    const X = sx(pad, w, x0, x1), Y = sy(pad, h, -1, 1);
    g.strokeStyle = color("--ink"); g.setLineDash([2, 3]); g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(w - pad.r, Y(0)); g.stroke(); g.setLineDash([]);
    line(g, tl.map((p) => gaze.t0 + p.t), tl.map((p) => p.r), X, Y, color("--ink"), 2.5);
  }
  function drawBreath(c, res) {
    if (!c) return; const { g, w, h } = setup(c, 200), pad = { l: 8, r: 8, t: 22, b: 10 };
    const parts = res.parts.filter((p) => p.key !== "apart");
    const x0 = parts[0].t0, x1 = parts[parts.length - 1].t1;
    const X = sx(pad, w, x0, x1);
    g.fillStyle = color("--ink-2");
    for (const p of parts) { g.strokeStyle = color("--ink-2"); g.setLineDash([3, 4]); g.beginPath(); g.moveTo(X(p.t0), pad.t - 6); g.lineTo(X(p.t0), h - pad.b); g.stroke(); g.setLineDash([]); g.fillText({ guide: "Breathe together", gaze: "Eye contact" }[p.key] || p.key, X(p.t0) + 5, pad.t - 8); }
    [0, 1].forEach((i) => {
      const col = color(i ? "--blue" : "--red"), mid = pad.t + (h - pad.t - pad.b) * (i ? 0.72 : 0.3), amp = (h - pad.t - pad.b) * 0.16;
      for (const p of parts) {
        if (!p.series[i]) continue; const s = p.series[i].breath, sd = T.std(s) || 1;
        line(g, s.map((_, k) => p.t0 + k / T.RATE_FS), s.map((v) => v / sd), X, (y) => mid - y * amp, col, 1.8);
      }
    });
  }

  // ---------------------------------------------------------------- saving
  function download(name, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }

  function saveCsv() {
    if (!lastResult) return;
    const rows = ["part,seconds,heart_rate_" + lastResult.names[0] + ",heart_rate_" + lastResult.names[1] + ",breathing_" + lastResult.names[0] + ",breathing_" + lastResult.names[1]];
    for (const p of lastResult.parts) {
      const a = p.series[0], b = p.series[1], n = Math.max(a ? a.hr.length : 0, b ? b.hr.length : 0);
      for (let k = 0; k < n; k++) rows.push([p.key, (p.t0 + k / T.RATE_FS).toFixed(2), a ? a.hr[k] : "", b ? b.hr[k] : "", a ? a.breath[k] : "", b ? b.breath[k] : ""].join(","));
    }
    download("ghostbeat-together.csv", new Blob([rows.join("\n") + "\n"], { type: "text/csv" }));
  }

  function saveCard() {
    if (!lastResult) return;
    const res = lastResult, v = res.verdict, c = document.createElement("canvas"); c.width = 1080; c.height = 1350;
    const g = c.getContext("2d"), red = "#d3203b", blue = "#2d6cdf", ink = "#111316", ink2 = "#4f5560";
    g.fillStyle = "#fff"; g.fillRect(0, 0, 1080, 1350);
    g.strokeStyle = "#f6d9dd"; g.lineWidth = 1; for (let x = 0; x <= 1080; x += 27) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 1350); g.stroke(); } for (let y = 0; y <= 1350; y += 27) { g.beginPath(); g.moveTo(0, y); g.lineTo(1080, y); g.stroke(); }
    const serif = '"Iowan Old Style", Palatino, Georgia, serif', sans = "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif";
    g.fillStyle = red; g.font = `600 34px ${sans}`; g.fillText("GHOSTBEAT TOGETHER", 80, 120);
    g.fillStyle = ink; g.font = `400 64px ${serif}`; wrap(g, `${res.names[0]} and ${res.names[1]}`, 80, 210, 920, 70);
    const [h1] = headline(v, res); g.font = `400 84px ${serif}`; wrap(g, h1.replace(/<[^>]+>/g, ""), 80, 340, 920, 92);
    const tile = (x, label, s, sync) => {
      g.strokeStyle = "#e4e3df"; g.lineWidth = 3; g.strokeRect(x, 640, 440, 260);
      g.fillStyle = ink2; g.font = `500 34px ${sans}`; g.fillText(label, x + 30, 700);
      g.fillStyle = sync ? red : ink; g.font = `400 120px ${serif}`; const txt = s == null ? "–" : String(s); g.fillText(txt, x + 30, 830);
      const wNum = g.measureText(txt).width;
      if (s != null) { g.font = `400 44px ${serif}`; g.fillStyle = ink2; g.fillText("/100", x + 40 + wNum, 830); }
      g.fillStyle = ink2; g.font = `400 28px ${sans}`; g.fillText(s == null ? "not measured" : sync ? "in sync" : "not above chance", x + 30, 875);
    };
    tile(80, "Heart sync", v.heart ? v.heart.score : null, v.heart && v.heart.sync);
    tile(560, "Breathing sync", v.breath ? v.breath.score : null, v.breath && v.breath.sync);
    const lead = v.heart && v.heart.sync ? v.heart.lead.text : v.breath && v.breath.sync ? v.breath.lead.text : "";
    if (lead) { g.fillStyle = ink; g.font = `400 36px ${sans}`; wrap(g, lead, 80, 970, 920, 44); }
    // heart rates during eye contact
    const gaze = res.parts.find((p) => p.key === "gaze");
    if (gaze && gaze.series[0] && gaze.series[1]) {
      const all = gaze.series.flatMap((s) => s.hr).filter(Number.isFinite), lo = Math.min(...all) - 2, hi = Math.max(...all) + 2;
      [red, blue].forEach((col, i) => {
        const s = gaze.series[i].hr; g.strokeStyle = col; g.lineWidth = 5; g.beginPath();
        s.forEach((y, k) => { const X = 80 + 920 * k / (s.length - 1), Y = 1180 - 120 * (y - lo) / (hi - lo); k ? g.lineTo(X, Y) : g.moveTo(X, Y); }); g.stroke();
      });
      g.fillStyle = ink2; g.font = `400 26px ${sans}`; g.fillText("Heart rates during eye contact", 80, 1040 + (lead ? 30 : 0));
    }
    g.fillStyle = ink2; g.font = `400 26px ${sans}`;
    g.fillText("kaustavs101010.github.io/ghostbeat/together.html", 80, 1260);
    g.fillText("Made by Kaustav Sharma · for fun and learning, not a medical test", 80, 1300);
    c.toBlob((b) => b && download("ghostbeat-together.png", b), "image/png");
  }
  function wrap(g, text, x, y, maxW, lh) { const words = text.split(" "); let line = ""; for (const w of words) { const t = line ? line + " " + w : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t; } if (line) g.fillText(line, x, y); return y; }

  // ---------------------------------------------------------------- wiring
  $("camOn").addEventListener("click", camOn);
  $("camOff").addEventListener("click", stop);
  $("ready").addEventListener("click", ready);
  $("stop").addEventListener("click", stop);
  $("again").addEventListener("click", () => { lastResult = null; show("pSetup"); step(1); });
  $("errBack").addEventListener("click", () => { show("pSetup"); step(1); });
  $("saveCsv").addEventListener("click", saveCsv);
  $("saveCard").addEventListener("click", saveCard);
  window.addEventListener("pagehide", camOff);

  fetch("together-example.json?v=0.8.0").then((r) => (r.ok ? r.json() : null)).then((res) => { if (res) render(res, $("exampleResult"), true); else $("exampleResult").innerHTML = '<p class="muted">The example could not be loaded.</p>'; }).catch(() => { $("exampleResult").innerHTML = '<p class="muted">The example could not be loaded.</p>'; });

  // for the automatic browser test
  window.__together = { state: () => ({ running, frames: frames.length, seats: !!seats, result: lastResult }) };
})();
