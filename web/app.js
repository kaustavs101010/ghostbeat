/*
 * Ghostbeat page logic. Made by Kaustav Sharma.
 * Sections: content, demo strip, charts, the app (choose, analyse, results).
 * Every value that comes from a file is inserted as text, never as markup.
 */
{
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Resolve a CSS colour variable to a real colour (canvas and SVG attributes can't read light-dark()).
  const probe = document.createElement("span");
  probe.style.display = "none"; document.body.appendChild(probe);
  const cssVar = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const MAX_BYTES = 2 * 1024 ** 3;
  const WATCHDOG_MS = 120000;   // stop if the analysis goes quiet for 2 minutes

  // Label table cells for the stacked phone layout.
  const labelCells = new MutationObserver(() => {
    for (const c of document.querySelectorAll(".stack td:not([data-l])")) {
      let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
      c.dataset.l = c.closest("table").rows[0].cells[i]?.textContent || "";
    }
  });
  labelCells.observe(document.body, { childList: true, subtree: true });

  // ------------------------------------------------------------ content
  const USES = [
    ["EEG researchers", "See which channels carry the heart and how much, then save a copy with the heart removed, right in the browser, before any brain analysis.", "Works now"],
    ["Sleep labs", "The health check flags flat, clipped, humming or heart contaminated channels before anyone spends hours scoring a bad recording.", "Works now"],
    ["Wearable and headband makers", "Measure how much heart reaches each electrode. It decides whether heart rate from the headband alone is possible, more than the algorithm does.", "Works now"],
    ["Sleep scientists", "Time the heart against the brain at every wake up, night by night and group by group, with 95% intervals. Tested on 24 real nights.", "Works now"],
    ["Old recordings with no heart sensor", "Recovers heart rate where the heart signal is strong enough, and says so plainly when it isn't. On real lab nights that's about 1 night in 5.", "Works on some nights"],
    ["Students and teachers", "Real body signals, open code and tests: averaging, filtering and rhythm finding you can see working.", "Works now"],
  ];
  $("useList").innerHTML = USES.map(([who, what, stage]) => `<div><span class="stage-tag${/planned/i.test(stage) ? " later" : ""}">${stage}</span><p class="who">${who}</p><p class="muted small" style="margin:0">${what}</p></div>`).join("");

  const ROAD = [
    ["Now", "Tested on 24 real nights. Open source on GitHub. Heart leak meter, heart blip remover in the browser and the toolkit, channel health check, honest heartbeat finding and heart versus brain timing.", true],
    ["Next", "Run all 108 CAP nights, including narcolepsy and epilepsy, and test other public sleep databases with different electrode layouts.", false],
    ["Then", "Train a small neural network on real nights, with the heart channel as its teacher, to catch fainter heartbeats.", false],
    ["Later", "Pro reports, and work with headband makers on electrode placement.", false],
  ];
  $("roadList").innerHTML = ROAD.map(([when, what, now]) => `<div class="${now ? "now" : ""}"><p class="when">${when}</p><p class="muted small">${what}</p></div>`).join("");

  const FAQ = [
    ["Is Ghostbeat a medical device?", "No. It doesn't diagnose, treat or monitor any condition. It is for wellness, education and research."],
    ["Do I need special equipment?", "Not to try it: a real sleep lab night and a practice night are built in. To analyse your own night you need a brainwave (EEG) recording, made with scalp electrodes at a sleep clinic or with an EEG headset such as Emotiv, OpenBCI or Muse. A stethoscope, smartwatch or phone can't record brainwaves."],
    ["Which files work?", "EDF, EDF+ and BDF files (BDF is the 24 bit version used by OpenBCI and BioSemi), the standard formats for sleep studies and EEG headsets, up to 2 GB. Channels need at least 100 samples a second and a minute of recording."],
    ["Does my file get uploaded?", "No. It is read inside this browser tab. The page's security policy blocks it from talking to any other server, and nothing is stored after you close the tab."],
    ["How accurate is it?", "It depends on how strong the heart is in your brain channels. On practice nights, where the heart signal is strong, it finds about 98% of heartbeats. On 24 real lab nights it was usually too faint to catch beat by beat, so Ghostbeat marked those nights unsure. On nights where it was sure, it was right almost every time. If your file has a heart channel, Ghostbeat checks itself against it and shows the heart leak for every channel."],
    ["Can it remove the heart from my EEG?", "Yes, if the file has a heart (ECG) channel. After an analysis, press Save a clean copy under the heart leak meter: Ghostbeat subtracts the average heart blip at every beat from each brain channel and saves a new EDF or BDF file, right in your browser. The Python toolkit does the same for whole folders: ghostbeat clean in.edf out.edf. The original file is never changed."],
    ["What does the health check look for?", "Flat channels (a loose or dead electrode), clipping (the signal hitting its limits), mains hum at 50 or 60 Hz, and the heart leaking into a brain channel."],
    ["Why does one electrode work better than others?", "A channel measured against the ear or mastoid (such as C4-A1) picks up the heart's electric field far more than one measured between two nearby scalp spots (such as C4-P4). Ghostbeat tries those channels first."],
    ["Who made this?", "Kaustav Sharma, a biomedical engineering student in Melbourne."],
  ];
  $("faqList").innerHTML = FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("");

  // ------------------------------------------------------------ demo strip
  let demo = null, clip = null, showMarks = true, t = 0, last = 0, visible = true, raf = 0;
  const cv = $("scope"), ctx = cv.getContext("2d");
  function sizeCanvas() {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    cv.width = Math.max(1, r.width * d); cv.height = Math.max(1, r.height * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  function drawStrip() {
    const c = clip || (demo && demo.clip);
    if (!c) return;
    const W = cv.clientWidth, H = cv.clientHeight, win = W < 600 ? 5 : 8;
    const dur = c.eeg.length / c.fs, s0 = t % (dur - win), i0 = Math.floor(s0 * c.fs), n = Math.floor(win * c.fs);
    const red = cssVar("--red"), trace = cssVar("--trace"), muted = cssVar("--ink-2");
    ctx.clearRect(0, 0, W, H);
    const line = (arr, mid, scale, color, width) => {
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = "round"; ctx.beginPath();
      for (let k = 0; k < n; k++) { const x = (k / n) * W, y = mid - (arr[i0 + k] || 0) * scale; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    };
    line(c.eeg, H * 0.38, (0.24 * H) / 120, trace, 1.5);
    line(c.ecg, H * 0.84, (0.11 * H) / 1000, muted, 1.1);
    if (showMarks) {
      ctx.fillStyle = red; ctx.strokeStyle = red;
      for (const b of c.eegBeats) {
        if (b < s0 || b >= s0 + win) continue;
        const x = ((b - s0) / win) * W;
        ctx.globalAlpha = 0.35; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x, H * 0.14); ctx.lineTo(x, H * 0.72); ctx.stroke();
        ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, H * 0.14, 4, 0, Math.PI * 2); ctx.fill();
      }
      const inView = c.eegBeats.filter((b) => b > s0 + win - 5 && b < s0 + win);
      if (inView.length > 2) $("bpm").textContent = Math.round((60 * (inView.length - 1)) / (inView[inView.length - 1] - inView[0]));
    }
  }
  function tick(ts) {
    raf = 0;
    if (!visible || document.hidden) { last = 0; return; }
    t += last ? Math.min(0.1, (ts - last) / 1000) : 0; last = ts;
    drawStrip(); raf = requestAnimationFrame(tick);
  }
  const startStrip = () => { if (!reduceMotion && !raf) raf = requestAnimationFrame(tick); };
  const stripRO = new ResizeObserver(() => { sizeCanvas(); drawStrip(); });
  stripRO.observe(cv);
  const stripIO = new IntersectionObserver((e) => { visible = e[0].isIntersecting; if (visible) startStrip(); });
  stripIO.observe(cv);
  document.addEventListener("visibilitychange", startStrip);
  $("toggleMarks").addEventListener("click", (e) => {
    showMarks = !showMarks;
    e.currentTarget.textContent = showMarks ? "Hide the heartbeat" : "Show the heartbeat";
    e.currentTarget.setAttribute("aria-pressed", String(showMarks));
    drawStrip();
  });

  // ------------------------------------------------------------ charts
  /** Line chart in an SVG, drawn at its real width. series: [{x, y, color, width, dash, scaleRight}] */
  function lineChart(svg, series, { yLabel, xFmt = (v) => `${v}s`, xStep = 10, vline, vlabel = "brain wakes" } = {}) {
    const W = svg.clientWidth || 600, H = svg.clientHeight || 260, m = { l: 44, r: 12, t: 22, b: 30 };
    const xs = series.flatMap((s) => s.x), ys = series.filter((s) => !s.scaleRight).flatMap((s) => s.y).filter(Number.isFinite);
    if (!xs.length || !ys.length) { svg.innerHTML = ""; return; }
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * 0.08 || 1; y0 -= pad; y1 += pad;
    const X = (v) => m.l + ((v - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
    const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
    const rule = cssVar("--rule");
    let g = "";
    for (let v = Math.ceil(x0 / xStep) * xStep; v <= x1; v += xStep) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${m.t}" y2="${H - m.b}" stroke="${rule}"/><text x="${X(v)}" y="${H - 9}" text-anchor="middle">${esc(xFmt(v))}</text>`;
    for (let k = 0; k <= 4; k++) { const v = y0 + ((y1 - y0) * k) / 4; g += `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${(Math.round(v) || 0).toFixed(0)}</text>`; }
    if (yLabel) g += `<text x="${m.l}" y="12">${esc(yLabel)}</text>`;
    if (vline !== undefined) g += `<line x1="${X(vline)}" x2="${X(vline)}" y1="${m.t}" y2="${H - m.b}" stroke="${cssVar("--ink")}" stroke-dasharray="4 5"/><text x="${X(vline) + 6}" y="${m.t + 12}">${esc(vlabel)}</text>`;
    for (const s of series) {
      let y = s.y;
      if (s.scaleRight) { const a = Math.min(...y), b = Math.max(...y); y = y.map((v) => y0 + ((v - a) / (b - a || 1)) * (y1 - y0) * 0.85); }
      const d = s.x.map((v, i) => (Number.isFinite(y[i]) ? `${i ? "L" : "M"}${X(v).toFixed(1)},${Y(y[i]).toFixed(1)}` : "")).join("");
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ""} stroke-linejoin="round"/>`;
    }
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = g;
  }

  function drawWake() {
    if (!demo) return;
    const a = demo.average;
    lineChart($("avgChart"), [
      { x: a.t, y: a.brain, color: cssVar("--trace"), width: 1.6, scaleRight: true },
      { x: a.t, y: a.hrEeg, color: "#8a8f98", width: 2, dash: "5 4" },
      { x: a.t, y: a.hr, color: cssVar("--red"), width: 2.6 },
    ], { yLabel: "Heart rate change, beats per minute", vline: 0 });
  }
  const wakeRO = new ResizeObserver(drawWake);
  wakeRO.observe($("avgChart"));

  function drawPlanted() {
    const byRec = {};
    for (const r of demo.records) (byRec[r.record] ||= {})[r.source.startsWith("EEG") ? "eeg" : "ecg"] = r;
    const max = 5;
    const line = (label, v, color) => `<div class="line"><span>${label}</span><div class="track"><div class="fill" style="width:${Math.max(0, Math.min(100, (v / max) * 100))}%;background:${color}"></div></div><span class="val">${v.toFixed(1)} s</span></div>`;
    $("plant").innerHTML = Object.keys(byRec).sort().map((k, i) => {
      const { ecg, eeg } = byRec[k];
      return `<div class="rec"><b>Practice night ${i + 1}</b>${line("Planted", ecg.planted, cssVar("--ink"))}${line("Found, heart sensor", ecg.median, cssVar("--red"))}${eeg ? line("Found, brainwave only", eeg.median, "#8a8f98") : ""}</div>`;
    }).join("");
  }

  // Real nights: results built by the toolkit from the CAP Sleep Database (real-results.json).
  let real = null;
  const fmtS = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} s`;
  function drawRealChart() {
    if (!real) return;
    const g = real.groups, t = real.t, series = [];
    const all = Object.values(g), n = all.reduce((a, x) => a + x.nights, 0);
    const brain = t.map((_, i) => all.reduce((a, x) => a + x.brain[i] * x.nights, 0) / n);
    series.push({ x: t, y: brain, color: cssVar("--trace"), width: 1.6, scaleRight: true });
    if (g.insomnia) series.push({ x: t, y: g.insomnia.heart, color: "#b0626e", width: 2 });
    if (g.healthy) series.push({ x: t, y: g.healthy.heart, color: cssVar("--red"), width: 2.6 });
    lineChart($("realChart"), series, { yLabel: "Heart rate change, beats per minute", vline: 0, vlabel: "expert's mark" });
  }
  /** Scatter: heart leak (x) against share of the night with a sure heartbeat (y), one dot per night. */
  function drawLeakScatter() {
    const svg = $("leakChart"), pts = real && real.eeg_beats && real.eeg_beats.per_night.filter((p) => Number.isFinite(p.leak_ratio));
    if (!pts || !pts.length) return;
    const W = svg.clientWidth || 600, H = svg.clientHeight || 300, m = { l: 48, r: 22, t: 24, b: 48 };
    const xMax = Math.ceil(Math.max(...pts.map((p) => p.leak_ratio)) + 0.2);
    const X = (v) => m.l + (v / xMax) * (W - m.l - m.r), Y = (v) => H - m.b - (v / 100) * (H - m.t - m.b);
    const rule = cssVar("--rule"), red = cssVar("--red"), ink2 = cssVar("--ink-2");
    let g = "";
    for (let v = 0; v <= xMax; v += 1) g += `<line x1="${X(v)}" x2="${X(v)}" y1="${m.t}" y2="${H - m.b}" stroke="${rule}"/><text x="${X(v)}" y="${H - 28}" text-anchor="middle">${v}x</text>`;
    for (const v of [0, 25, 50, 75, 100]) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${rule}"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v}%</text>`;
    g += `<text x="${m.l}" y="14">Night with a sure heartbeat</text><text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle">Heart blip size next to the brainwaves (heart leak)</text>`;
    for (const p of pts) {
      const sure = p.sure_share > 0;
      g += `<circle cx="${X(p.leak_ratio).toFixed(1)}" cy="${Y(100 * p.sure_share).toFixed(1)}" r="${sure ? 6 : 4.5}" fill="${sure ? red : "none"}" stroke="${sure ? red : ink2}" stroke-width="1.5"><title>${esc(p.record)}: heart leak ${p.leak_ratio.toFixed(2)}x, sure ${Math.round(100 * p.sure_share)}%</title></circle>`;
      if (sure) g += `<text x="${X(p.leak_ratio) + 9}" y="${Y(100 * p.sure_share) + 4}">${esc(p.record)}</text>`;
    }
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = g;
  }
  const leakSRO = new ResizeObserver(drawLeakScatter);
  leakSRO.observe($("leakChart"));
  const realRO = new ResizeObserver(drawRealChart);
  realRO.observe($("realChart"));
  function drawRealBars() {
    const rows = (real.onsets || []).filter((o) => o.group !== "all" && Number.isFinite(o.head_start_s));
    if (!rows.length) return;
    const lo = -2.5, hi = 2.5, X = (v) => ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100;
    $("realBars").innerHTML = `<div class="ci-axis">${[-2, -1, 0, 1, 2].map((v) => `<span style="left:${X(v)}%">${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} s</span>`).join("")}</div>` +
      rows.map((o) => `<div class="ci"><span class="small">${esc(o.group[0].toUpperCase() + o.group.slice(1))}, ${o.nights} nights</span><div class="ci-track"><i class="zero" style="left:${X(0)}%"></i><i class="range" style="left:${X(o.head_start_ci_low)}%;width:${X(o.head_start_ci_high) - X(o.head_start_ci_low)}%"></i><i class="point" style="left:${X(o.head_start_s)}%"></i></div><span class="val">${fmtS(o.head_start_s)}</span></div>`).join("") +
      '<p class="ci-key tiny muted"><span>← brain first</span><span>heart first →</span></p><p class="tiny muted" style="margin-top:6px">Dot: heart head start from the night averaged curves. Bar: 95% range. Both groups sit on the brain first side.</p>';
  }
  fetch("real-results.json")
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((d) => {
      real = d; drawRealChart(); drawRealBars(); drawLeakScatter();
      for (const el of document.querySelectorAll("[data-r]")) {
        const v = d.texts && d.texts[el.dataset.r];
        if (v !== undefined && v !== null) el.textContent = String(v);
      }
    })
    .catch(() => { $("realBars").textContent = "The real data results didn't load. Reloading the page usually fixes this."; });

  fetch("demo.json")
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((d) => {
      demo = d; $("nEv").textContent = d.average.events;
      drawPlanted(); drawWake();
      if (!clip) { sizeCanvas(); if (reduceMotion) { t = 18; drawStrip(); } else startStrip(); }
    })
    .catch(() => { $("plant").textContent = "The demo data didn't load. Reloading the page usually fixes this."; });

  // Real clips: the hero strip (a real night) and the averaging demo.
  fetch("real-clips.json")
    .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((d) => {
      clip = d.clip; $("chLabel").textContent = clip.channel;
      sizeCanvas(); if (reduceMotion) { t = 12; drawStrip(); } else startStrip();
      avgData = d.averaging; setAvg(reduceMotion ? 400 : 1); drawAvg();
    })
    .catch(() => {
      $("srcChip").textContent = "Practice recording";
      $("stripCaption").textContent = "Figure 1. A practice brainwave with each heartbeat Ghostbeat found marked in red. The real data didn't load; reloading the page usually fixes this.";
    });

  // ------------------------------------------------------------ averaging demo
  let avgData = null, avgCh = "C4-A1", avgN = 1, avgTimer = 0;
  const avgCv = $("avgCanvas"), avgCtx = avgCv.getContext("2d");
  function avgStats() {
    const segs = avgData.channels[avgCh].slice(0, avgN), L = segs[0].length, mean = new Float64Array(L);
    for (const sgm of segs) for (let i = 0; i < L; i++) mean[i] += sgm[i] / segs.length;
    let mx = -Infinity, mn = Infinity; for (const v of mean) { if (v > mx) mx = v; if (v < mn) mn = v; }
    // brainwave level: typical spread of one snippet; leftover: that level shrunk by the square root of the count
    const sd = Ghostbeat.median(avgData.channels[avgCh].map((sg) => { const m = sg.reduce((a, b) => a + b, 0) / L; return Math.sqrt(sg.reduce((a, b) => a + (b - m) ** 2, 0) / L); }));
    return { mean, p2p: mx - mn, sd, left: sd / Math.sqrt(segs.length) };
  }
  function drawAvg() {
    if (!avgData) return;
    const r = avgCv.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    avgCv.width = Math.max(1, r.width * dpr); avgCv.height = Math.max(1, r.height * dpr);
    const W = r.width, H = r.height, c = avgCtx; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H);
    const fs = avgData.fs, pre = avgData.pre, segs = avgData.channels[avgCh], L = segs[0].length, st = avgStats();
    const scale = (0.36 * H) / 40, X = (i) => (i / (L - 1)) * W, mid = H * 0.5;
    // time grid every 100 ms and the heartbeat line
    c.lineWidth = 1;
    for (let ms = -300; ms <= 400; ms += 100) {
      const x = X((ms / 1000 + pre) * fs);
      c.strokeStyle = ms === 0 ? cssVar("--ink-2") : cssVar("--rule"); c.setLineDash(ms === 0 ? [4, 5] : []);
      c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H - 24); c.stroke();
    }
    c.setLineDash([]);
    c.fillStyle = cssVar("--ink-2"); c.font = "12px system-ui, sans-serif"; c.textAlign = "center";
    const lab = W < 520 ? 200 : 100;
    for (let ms = -300; ms <= 400; ms += 100) {
      if (ms % lab !== 0 && ms !== 0) continue;
      c.fillText(ms === 0 ? (W < 520 ? "beat" : "heartbeat") : `${ms > 0 ? "+" : ""}${ms} ms`, X((ms / 1000 + pre) * fs), H - 8);
    }
    const shown = Math.min(avgN, 60);
    c.strokeStyle = cssVar("--trace"); c.globalAlpha = Math.max(0.06, 0.55 / Math.sqrt(shown)); c.lineWidth = 1;
    for (let k = avgN - shown; k < avgN; k++) {
      c.beginPath(); for (let i = 0; i < L; i++) { const y = mid - segs[k][i] * scale; i ? c.lineTo(X(i), y) : c.moveTo(X(i), y); } c.stroke();
    }
    c.globalAlpha = 1; c.strokeStyle = cssVar("--red"); c.lineWidth = 3; c.lineJoin = "round"; c.beginPath();
    for (let i = 0; i < L; i++) { const y = mid - st.mean[i] * scale; i ? c.lineTo(X(i), y) : c.moveTo(X(i), y); }
    c.stroke();
    $("blipOut").textContent = `${st.p2p.toFixed(1)} µV`;
    $("noiseOut").textContent = `${st.left.toFixed(1)} µV`;
    $("leakOut").textContent = avgN >= 100 ? `${(st.p2p / st.sd).toFixed(1)}x` : "needs 100+ beats";
  }
  function setAvg(n) { avgN = Math.max(1, Math.min(400, Math.round(n))); $("nBeats").value = String(avgN); $("nOut").textContent = String(avgN); }
  $("nBeats").addEventListener("input", (e) => { stopPlay(); setAvg(Number(e.target.value)); drawAvg(); });
  for (const b of document.querySelectorAll(".seg button")) b.addEventListener("click", () => {
    avgCh = b.dataset.ch;
    for (const o of document.querySelectorAll(".seg button")) { o.classList.toggle("on", o === b); o.setAttribute("aria-pressed", String(o === b)); }
    drawAvg();
  });
  function stopPlay() { clearInterval(avgTimer); avgTimer = 0; $("playAvg").textContent = "Play"; }
  function play() {
    if (!avgData) return;
    if (avgTimer) return stopPlay();
    if (avgN >= 400) setAvg(1);
    $("playAvg").textContent = "Pause";
    avgTimer = setInterval(() => { setAvg(avgN < 20 ? avgN + 1 : avgN * 1.08); drawAvg(); if (avgN >= 400) stopPlay(); }, 70);
  }
  $("playAvg").addEventListener("click", play);
  new ResizeObserver(drawAvg).observe(avgCv);
  // Play once by itself the first time the demo scrolls into view.
  let avgSeen = false;
  // On wide screens the scroll position drives the slider instead (see site.js).
  if (avgCv.closest("[data-scrub]") && matchMedia("(min-width: 761px)").matches) avgSeen = true;
  new IntersectionObserver((e) => { if (e[0].isIntersecting && !avgSeen && avgData && !reduceMotion) { avgSeen = true; play(); } }, { threshold: 0.5 }).observe(avgCv);

  $("copyCite").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("citeText").textContent); $("citeMsg").textContent = "Copied."; }
    catch { $("citeMsg").textContent = "Copying was blocked here. Select the text instead."; }
  });

  // ------------------------------------------------------------ the app
  const panels = { 1: "pChoose", 2: "pWork", 3: "pDone", error: "pError" };
  function show(step) {
    for (const [k, id] of Object.entries(panels)) $(id).hidden = String(k) !== String(step);
    const n = step === "error" ? 1 : step;
    for (const li of $("steps").children) {
      const s = Number(li.dataset.step);
      li.classList.toggle("on", s === n); li.classList.toggle("done", s < n);
    }
  }
  const fmtBytes = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);

  let worker = null, watchdog = 0, lastResult = null, lastName = "", lastSource = null, lastBase = "recording";
  function stopWorker() { if (worker) { worker.terminate(); worker = null; } clearTimeout(watchdog); }
  function fail(message) { stopWorker(); $("eMsg").textContent = message; show("error"); $("retry").focus(); }
  function progress(p, stage) {
    const pct = Math.round(p * 100);
    $("meterFill").style.width = `${pct}%`; $("meter").setAttribute("aria-valuenow", String(pct));
    $("wPct").textContent = `${pct}%`; if (stage) $("wStage").textContent = stage;
    clearTimeout(watchdog);
    watchdog = setTimeout(() => fail("The analysis stopped responding. The file may be too large for this device. The Python toolkit can handle it instead."), WATCHDOG_MS);
  }

  /** Validate a chosen file before reading a single byte of it. */
  function checkFile(f) {
    if (!f) return "No file was chosen.";
    if (!/\.(edf|bdf)$/i.test(f.name)) return "Ghostbeat reads EDF and BDF files (ending in .edf or .bdf), the formats sleep labs and most EEG headsets export. No file yet? Try the real night that's built in.";
    if (f.size < 512) return "This file is too small to be a recording.";
    if (f.size > MAX_BYTES) return `This file is ${fmtBytes(f.size)}. The browser app takes up to 2 GB. The Python toolkit can handle bigger files.`;
    return null;
  }

  async function startFile(f) {
    const problem = checkFile(f);
    if (problem) return fail(problem);
    show(2); $("wName").textContent = f.name; $("wSize").textContent = fmtBytes(f.size); progress(0.01, "Opening the file");
    let buf;
    try { buf = await f.arrayBuffer(); } catch { return fail("This device ran out of memory opening the file. Try a shorter recording."); }
    run(buf, f.name, () => f.arrayBuffer(), f.name.replace(/\.(edf|bdf)$/i, ""));
  }

  function run(buf, name, source, base) {
    stopWorker(); stopClean(); lastName = name; lastSource = source || null; lastBase = base || "recording";
    try { worker = new Worker("worker.js?v=0.9.0"); } catch { return fail("This browser blocked the analysis. Try a recent version of Chrome, Safari, Edge or Firefox."); }
    worker.onmessage = ({ data: m }) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "progress") progress(m.p, `${m.stage}`);
      else if (m.type === "error") fail(m.message);
      else if (m.type === "done") { stopWorker(); lastResult = m; renderResult(m); show(3); }
    };
    worker.onerror = (e) => { e.preventDefault?.(); fail("Something went wrong while reading this file. Is it a standard EDF file?"); };
    worker.postMessage({ buf }, [buf]);
  }

  const pct = (v) => `${Math.round(v * 100)}%`;
  const HEALTH_TEXT = {
    good: ["Good", "ok", () => "No problems found."],
    "heart in signal": ["Heart in signal", "info", () => "The heart leaks into this channel. Useful for Ghostbeat, noise for brain analysis."],
    "mains hum": ["Mains hum", "warn", (h) => `Hum at 50 or 60 Hz stands ${Math.round(h.mains)} times above nearby frequencies.`],
    clipped: ["Clipped", "warn", (h) => `${(h.clipped * 100).toFixed(1)}% of samples sit at the recording limit.`],
    flat: ["Flat", "warn", () => "No signal. The electrode may be loose or switched off."],
    "too short": ["Too short", "warn", () => "Less than 10 seconds of data."],
  };

  function renderResult(m) {
    const key = !!m.ecg;
    const best = m.channels.find((c) => m.best && c.label === m.best.label) || m.channels[0];
    const share = best.confidentShare || 0, found = share >= 0.05 && best.bpm;
    $("rAnswer").innerHTML = found
      ? `<em>${esc(best.label)}</em> carries a heartbeat Ghostbeat trusts for ${pct(share)} of the night, at about ${Math.round(best.bpm)} beats per minute.`
      : "Ghostbeat couldn't find a heartbeat it trusts in these brainwaves. On real lab nights that's the usual result: the heart is there on average but too faint beat by beat, so it doesn't guess.";
    const tiles = [
      ["Night with a sure heartbeat", pct(share)],
      ["Median heart rate, sure stretches", found ? `${Math.round(best.bpm)} bpm` : "None"],
      key && best.surePrecision !== undefined ? ["Right in sure stretches", pct(best.surePrecision)]
        : ["Analysed", `${(m.duration / 3600).toFixed(1)} h`],
    ];
    $("rTiles").innerHTML = tiles.map(([k, v]) => `<div class="tile"><span class="tiny muted">${k}</span><b>${esc(v)}</b></div>`).join("");
    $("rLegend").innerHTML = `<span style="--c:#8a8f98">Found in the brainwave (sure stretches only)</span>${key ? '<span style="--c:var(--red)">Real heart channel</span>' : ""}`;
    const notes = (m.warnings || []).map((w) => `<p class="note">${esc(w)}</p>`);
    if (!key) notes.push('<p class="note ok">This file has no heart channel, so Ghostbeat can\'t check itself. That is normal for most headbands.</p>');
    $("rNotes").innerHTML = notes.join("");

    const head = `<thead><tr><th>Brain channel</th><th>Heart rhythm strength</th><th>Sure part of night</th><th>Median bpm</th>${key ? "<th>Right when sure</th>" : ""}</tr></thead>`;
    const rows = m.channels.map((c) => `<tr><td>${esc(c.label)}${c === best ? '<span class="badge">best</span>' : ""}</td><td>${Math.round(c.periodicity * 100)}</td><td>${c.confidentShare !== undefined ? pct(c.confidentShare) : ""}</td><td>${c.bpm ? Math.round(c.bpm) : ""}</td>${key ? `<td>${c.surePrecision !== undefined ? pct(c.surePrecision) : ""}</td>` : ""}</tr>`).join("");
    $("rTable").innerHTML = head + `<tbody>${rows}</tbody>`;

    const hrows = (m.health || []).map((h) => {
      const [word, tone, detail] = HEALTH_TEXT[h.status] || [h.status, "info", () => ""];
      return `<tr><td>${esc(h.label)}</td><td>${esc(h.kind)}</td><td><span class="status ${tone}">${esc(word)}</span></td><td class="muted">${esc(detail(h))}</td></tr>`;
    }).join("");
    $("rHealth").innerHTML = `<thead><tr><th>Channel</th><th>Type</th><th>Status</th><th>Detail</th></tr></thead><tbody>${hrows}</tbody>`;
    const bad = (m.health || []).filter((h) => ["flat", "clipped", "mains hum"].includes(h.status)).length;
    $("rHealthNote").textContent = bad
      ? `${bad} of ${m.health.length} channels have a problem worth fixing before analysis.`
      : `All ${(m.health || []).length} channels passed the basic checks.`;

    const lk = (m.leak || []).filter((c) => Number.isFinite(c.leakRatio));
    $("rLeakWrap").hidden = !lk.length;
    if (lk.length) {
      const rel = (r) => (r >= 1 ? `${r.toFixed(1)} times` : `${Math.round(r * 100)}%`);
      const LEAK_WORD = { strong: ["Strong", "warn"], clear: ["Clear", "info"], slight: ["Slight", "info"], none: ["None", "ok"] };
      $("rLeak").innerHTML = `<thead><tr><th>Brain channel</th><th>Heart blip (µV)</th><th>Size next to brainwaves</th><th>Leak</th></tr></thead><tbody>${lk.map((c) => {
        const [word, tone] = LEAK_WORD[c.level] || [c.level, "info"];
        return `<tr><td>${esc(c.label)}</td><td>${c.blipP2p.toFixed(1)}</td><td>${rel(c.leakRatio)}</td><td><span class="status ${tone}">${esc(word)}</span></td></tr>`;
      }).join("")}</tbody>`;
      const top = lk[0], strong = lk.filter((c) => c.level === "strong" || c.level === "clear");
      $("rLeakNote").textContent = strong.length
        ? `${strong.length} of ${lk.length} brain channels ${strong.length === 1 ? "carries" : "carry"} a clear heart blip. ${top.label} carries the most: its heart blip is ${rel(top.leakRatio)} the size of its normal brainwaves. Save a clean copy below, or leave these channels out of brain analysis.`
        : `No brain channel carries much of the heart. ${top.label} carries the most: its heart blip is ${rel(top.leakRatio)} the size of its normal brainwaves.`;
    }
    drawLeak();
    $("rClean").hidden = !(m.ecg && lk.length && lastSource);
    $("cleanBtn").disabled = false; $("cleanBtn").hidden = false; $("cleanBtn").textContent = "Save a clean copy"; $("cleanOut").innerHTML = "";

    const r = m.rhythm;
    $("rRhythmWrap").hidden = !r;
    if (r) {
      const f = (v, unit) => (Number.isFinite(v) ? `${Math.round(v)} ${unit}` : "Not enough data");
      $("rRhythm").innerHTML = [
        ["Median heart rate", f(r.medianBpm, "bpm")],
        ["Lowest to highest (5 min)", Number.isFinite(r.lowBpm) ? `${Math.round(r.lowBpm)} to ${Math.round(r.highBpm)}` : "Not enough data"],
        ["Beat to beat change (RMSSD)", f(r.rmssdMs, "ms")],
      ].map(([k, v]) => `<div class="tile"><span class="tiny muted">${k}</span><b>${esc(v)}</b></div>`).join("");
    }
    drawNight();
  }

  function drawLeak() {
    const m = lastResult, lk = m && (m.leak || []).filter((c) => c.shape);
    if (!lk || !lk.length) return;
    const series = lk.slice(0, 3).reverse().map((c, i, arr) => ({ x: c.shape.map((p) => p[0]), y: c.shape.map((p) => p[1]),
      color: i === arr.length - 1 ? cssVar("--red") : "#8a8f98", width: i === arr.length - 1 ? 2.4 : 1.4 }));
    lineChart($("rLeakChart"), series, { yLabel: `Average blip, ${lk[0].label} in red (microvolts)`, xFmt: (v) => `${v} ms`, xStep: 100 });
  }
  const leakRO = new ResizeObserver(drawLeak);
  leakRO.observe($("rLeakChart"));

  function drawNight() {
    const m = lastResult; if (!m || !m.best) return;
    const hours = (v) => `${(v / 3600).toFixed(v % 3600 ? 1 : 0)}h`;
    const span = m.duration, step = span > 4 * 3600 ? 3600 : span > 3600 ? 1800 : 600;
    const series = [];
    if (m.ecg) series.push({ x: m.ecg.curve.map((p) => p[0]), y: m.ecg.curve.map((p) => p[1]), color: cssVar("--red"), width: 2.4 });
    series.push({ x: m.best.curve.map((p) => p[0]), y: m.best.curve.map((p) => p[1]), color: "#8a8f98", width: 1.8, dash: m.ecg ? "5 4" : "" });
    lineChart($("rChart"), series, { yLabel: "Heart rate, beats per minute", xFmt: hours, xStep: step });
  }
  const nightRO = new ResizeObserver(drawNight);
  nightRO.observe($("rChart"));

  // Remove the heart: a second worker run that returns a copy of the file.
  let cleaner = null, cleanUrl = "";
  function stopClean() {
    if (cleaner) { cleaner.terminate(); cleaner = null; }
    if (cleanUrl) { URL.revokeObjectURL(cleanUrl); cleanUrl = ""; }
  }
  function cleanFailed(message) {
    stopClean(); $("cleanBtn").disabled = false; $("cleanBtn").textContent = "Try again";
    $("cleanOut").innerHTML = `<p class="note">${esc(message)}</p>`;
  }
  $("cleanBtn").addEventListener("click", async () => {
    if (!lastSource) return;
    stopClean();
    const btn = $("cleanBtn"); btn.disabled = true; btn.textContent = "Removing the heart";
    $("cleanOut").innerHTML = "";
    let buf;
    try { buf = await lastSource(); } catch { return cleanFailed("The file couldn't be read again. Choose it once more and try again."); }
    try { cleaner = new Worker("worker.js?v=0.9.0"); } catch { return cleanFailed("This browser blocked the cleaning step."); }
    cleaner.onmessage = ({ data: m }) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "progress") btn.textContent = `Removing the heart, ${Math.round(m.p * 100)}%`;
      else if (m.type === "error") cleanFailed(m.message);
      else if (m.type === "cleaned") {
        cleaner.terminate(); cleaner = null;
        const ext = m.bdf ? "bdf" : "edf", fileName = `${lastBase}_heart-removed.${ext}`;
        cleanUrl = URL.createObjectURL(new Blob([m.buf], { type: "application/octet-stream" }));
        const ratio = (v) => (Number.isFinite(v) ? (v >= 1 ? `${v.toFixed(1)} times` : `${Math.round(v * 100)}%`) : "not measured");
        const rows = m.report.map((c) => `<tr><td>${esc(c.label)}</td><td>${esc(ratio(c.before))}</td><td><b>${esc(ratio(c.after))}</b></td></tr>`).join("");
        const topC = m.report.filter((c) => c.shapeBefore && c.shapeAfter).sort((a, b) => (b.before || 0) - (a.before || 0))[0];
        $("cleanOut").innerHTML = `<p class="small done-line">Done. The heart blip was removed at ${esc(m.beats.toLocaleString())} heartbeats in ${m.report.length} brain ${m.report.length === 1 ? "channel" : "channels"}.</p>
          <div class="scroll"><table class="stack"><thead><tr><th>Brain channel</th><th>Heart leak before</th><th>Heart leak after</th></tr></thead><tbody>${rows}</tbody></table></div>
          ${topC ? `<svg class="chart" id="cleanChart" role="img" aria-label="The average heart blip in ${esc(topC.label)} before and after cleaning" style="height:190px"></svg><div class="legend"><span style="--c:var(--red)">${esc(topC.label)} before</span><span style="--c:#8a8f98">After cleaning</span></div>` : ""}
          <p class="row"><a class="btn primary" id="cleanLink" download="${esc(fileName)}" href="${cleanUrl}">Download ${esc(fileName)}</a></p>`;
        btn.textContent = "Saved"; btn.hidden = true;
        lastClean = topC || null; drawClean();
        $("cleanLink").click();
      }
    };
    cleaner.onerror = (e) => { e.preventDefault?.(); cleanFailed("Something went wrong while cleaning this file."); };
    cleaner.postMessage({ mode: "clean", buf }, [buf]);
  });

  let lastClean = null;
  function drawClean() {
    const c = lastClean, svg = $("cleanChart"); if (!c || !svg) return;
    const ser = (sh, color, width) => ({ x: sh.map((p) => p[0]), y: sh.map((p) => p[1]), color, width });
    lineChart(svg, [ser(c.shapeAfter, "#8a8f98", 2), ser(c.shapeBefore, cssVar("--red"), 2.4)],
      { yLabel: `Average heart blip, ${c.label} (microvolts)`, xFmt: (v) => `${v} ms`, xStep: 100 });
  }
  new ResizeObserver(() => drawClean()).observe($("rClean"));

  $("printBtn").addEventListener("click", () => window.print());

  // Copy results as plain text (tab separated), with a fallback if the clipboard is refused.
  $("copy").addEventListener("click", async () => {
    const m = lastResult; if (!m) return;
    const lines = [`Ghostbeat results for ${lastName}`, `Analysed ${(m.duration / 3600).toFixed(2)} hours`, "",
      "Heartbeat from brainwaves",
      ["Channel", "Heart rhythm strength", "Sure part of night", "Median bpm", "Right when sure"].join("\t"),
      ...m.channels.map((c) => [c.label, c.periodicity.toFixed(3), c.confidentShare !== undefined ? c.confidentShare.toFixed(3) : "",
        c.bpm ? c.bpm.toFixed(1) : "", c.surePrecision !== undefined ? c.surePrecision.toFixed(3) : ""].join("\t")),
      "", "Recording health check", ["Channel", "Type", "Status"].join("\t"),
      ...(m.health || []).map((h) => [h.label, h.kind, h.status].join("\t"))];
    if (m.leak && m.leak.length) lines.push("", "Heart leak meter", ["Channel", "Heart blip (p2p)", "Leak ratio", "Leak"].join("\t"),
      ...m.leak.filter((c) => Number.isFinite(c.leakRatio)).map((c) => [c.label, c.blipP2p.toFixed(2), c.leakRatio.toFixed(3), c.level].join("\t")));
    if (m.rhythm) lines.push("", "Heart through the night (wellness only)",
      `Median ${m.rhythm.medianBpm.toFixed(1)} bpm, RMSSD ${m.rhythm.rmssdMs.toFixed(0)} ms, SDNN ${m.rhythm.sdnnMs.toFixed(0)} ms`);
    try { await navigator.clipboard.writeText(lines.join("\n")); $("copyMsg").textContent = "Copied. Paste it into a spreadsheet."; }
    catch { $("copyMsg").textContent = "Copying was blocked here. Select the table and copy it instead."; }
  });
  $("again").addEventListener("click", () => { lastResult = null; stopClean(); show(1); $("drop").focus(); });
  $("retry").addEventListener("click", () => { show(1); $("drop").focus(); });
  $("cancel").addEventListener("click", () => { stopWorker(); show(1); $("drop").focus(); });

  // Choosing a file: press, keyboard or drag and drop.
  const input = $("file"), drop = $("drop");
  input.addEventListener("change", () => { const f = input.files && input.files[0]; input.value = ""; if (f) startFile(f); });
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } });
  ["dragenter", "dragover"].forEach((k) => drop.addEventListener(k, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((k) => drop.addEventListener(k, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => {
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    if (files.length > 1) return fail("Please drop one recording at a time.");
    startFile(files[0]);
  });
  // Stop browsers from opening a file dropped anywhere else on the page.
  ["dragover", "drop"].forEach((k) => window.addEventListener(k, (e) => { if (!drop.contains(e.target)) e.preventDefault(); }));

  async function practiceNight() {
    show(2); $("wName").textContent = "Practice night"; $("wSize").textContent = "made up, 40 minutes"; progress(0.01, "Loading the practice night");
    try {
      const r = await fetch("practice-night.json"); if (!r.ok) throw new Error();
      const j = await r.json(), s = atob(j.base64), u = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      run(u.buffer.slice(0), "the practice night", async () => u.buffer.slice(0), "ghostbeat-practice-night");
    } catch { fail("The practice night didn't load. Reloading the page usually fixes this."); }
  }
  async function realNight() {
    show(2); $("wName").textContent = "Real sleep lab night"; $("wSize").textContent = "CAP Sleep Database, night ins3, 30 minutes"; progress(0.01, "Loading the real night");
    try {
      const r = await fetch("real-night-ins3.edf"); if (!r.ok) throw new Error();
      const b = await r.arrayBuffer();
      run(b.slice(0), "the real night", async () => b.slice(0), "cap-ins3-30min");
    } catch { fail("The real night didn't load. Reloading the page usually fixes this."); }
  }
  $("practice").addEventListener("click", practiceNight);
  $("realNight").addEventListener("click", realNight);
  // "Try a real night" buttons elsewhere on the page jump to the app and start it.
  document.querySelectorAll("[data-sample='real']").forEach((a) => a.addEventListener("click", () => {
    if (!$("pChoose").hidden) realNight();
  }));

  // Redraw charts when the viewer switches light and dark.
  new MutationObserver(() => { drawWake(); drawNight(); drawLeak(); drawClean(); drawRealChart(); drawLeakScatter(); drawAvg(); if (demo) drawPlanted(); drawStrip(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => { drawWake(); drawNight(); drawLeak(); drawClean(); drawRealChart(); drawLeakScatter(); drawStrip(); });
}
