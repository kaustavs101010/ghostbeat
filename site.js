/*
 * Ghostbeat site shell: tabs, menu, header and gentle reveals. Made by Kaustav Sharma.
 * The tabs are views of one page, so the analysis app keeps working while you move between them.
 */
{
  "use strict";
  const root = document.documentElement;
  root.classList.add("js");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const head = document.querySelector(".top-x");
  const views = [...document.querySelectorAll(".tabview")];
  const tabs = [...document.querySelectorAll(".tabs-x a[data-tab]")];

  // ---------- header
  const onScroll = () => head && head.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", onScroll, { passive: true }); onScroll();

  // ---------- menu on phones
  const btn = document.querySelector(".menu-x");
  const setMenu = (open) => {
    document.body.classList.toggle("menu-open", open);
    if (btn) { btn.setAttribute("aria-expanded", String(open)); btn.setAttribute("aria-label", open ? "Close menu" : "Open menu"); }
  };
  if (btn) btn.addEventListener("click", () => setMenu(!document.body.classList.contains("menu-open")));
  addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
  tabs.forEach((a) => a.addEventListener("click", () => setMenu(false)));
  matchMedia("(min-width: 921px)").addEventListener("change", (m) => { if (m.matches) setMenu(false); });

  // ---------- reveals
  let io = null;
  const watch = (scope) => {
    const els = scope.querySelectorAll(".reveal:not(.in), .head, .figures > div, .uses > div, .lessons > div, .method > div, .promises > div, .road > div, .need-card");
    if (reduce || !("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
    io = io || new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });
    els.forEach((e, i) => { if (!e.classList.contains("in")) { e.classList.add("rv"); e.style.setProperty("--d", (i % 4) * 70 + "ms"); io.observe(e); } });
  };

  // ---------- views
  if (views.length) {
    let current = null;
    const show = (view) => {
      if (view === current) return false;
      views.forEach((v) => { v.hidden = v !== view; });
      current = view;
      const name = view.dataset.view;
      tabs.forEach((a) => { if (a.dataset.tab === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
      document.body.dataset.view = name;
      watch(view);
      return true;
    };
    const route = (first) => {
      const id = decodeURIComponent(location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      let view = el ? (el.classList.contains("tabview") ? el : el.closest(".tabview")) : null;
      if (!view) view = views[0];
      const changed = show(view);
      if (el && el !== view) {
        requestAnimationFrame(() => el.scrollIntoView({ behavior: changed || first || reduce ? "auto" : "smooth", block: "start" }));
      } else if (changed && !first) scrollTo({ top: 0, behavior: "auto" });
    };
    addEventListener("hashchange", () => route(false));
    route(true);
  } else watch(document);
}

/* Ghostbeat overview motion: the headline, the scroll to average scene and the two pulses.
   Made by Kaustav Sharma. */
{
  "use strict";
  const $ = (id) => document.getElementById(id);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hero = document.querySelector(".hero-x");
  if (hero) requestAnimationFrame(() => requestAnimationFrame(() => hero.classList.add("in")));

  // ---------- the averaging scene: the count, the words, and scroll scrubbing on wide screens
  const scene = $("idea"), nOut = $("nOut"), slider = $("nBeats");
  if (scene && nOut && slider) {
    const big = $("avgBig"), unit = $("avgUnit"), says = [...$("avgSay").children], bar = scene.querySelector(".avg-prog b");
    const sync = () => {
      const n = Number(nOut.textContent) || 1;
      big.textContent = String(n); unit.textContent = n === 1 ? "heartbeat averaged" : "heartbeats averaged";
      const k = n < 12 ? 0 : n < 150 ? 1 : 2;
      says.forEach((h, i) => h.classList.toggle("on", i === k));
    };
    new MutationObserver(sync).observe(nOut, { childList: true, characterData: true, subtree: true });
    sync();
    const wide = matchMedia("(min-width: 761px)");
    let raf = 0, lastN = 0;
    const scrub = () => {
      raf = 0;
      if (!wide.matches || scene.closest("[hidden]")) return;
      const r = scene.getBoundingClientRect(), span = r.height - innerHeight;
      const p = Math.max(0, Math.min(1, (-r.top) / Math.max(1, span)));
      if (bar) bar.style.width = (p * 100).toFixed(2) + "%";
      if (r.top > innerHeight || r.bottom < 0) return;
      const n = Math.max(1, Math.min(400, Math.round(1 + 399 * Math.pow(Math.max(0, (p - 0.04) / 0.86), 2.2))));
      if (n !== lastN) { lastN = n; slider.value = String(n); slider.dispatchEvent(new Event("input", { bubbles: true })); }
    };
    addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(scrub); }, { passive: true });
    addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(scrub); });
  }

  // ---------- Ghostbeat Together band: two pulses that fall into step
  const cv = $("pairCv");
  if (cv) {
    const g = cv.getContext("2d"); let vis = false, raf = 0, t0 = performance.now();
    const beat = (ph) => { const x = ((ph % 1) + 1) % 1; return Math.exp(-Math.pow((x - 0.18) / 0.018, 2)) * 1 - Math.exp(-Math.pow((x - 0.215) / 0.014, 2)) * 0.32 + Math.exp(-Math.pow((x - 0.48) / 0.06, 2)) * 0.18; };
    const draw = (now) => {
      raf = 0;
      const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = r.width, H = r.height;
      if (cv.width !== Math.round(W * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
      g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
      const t = reduce ? 6 : (now - t0) / 1000, lock = Math.min(1, Math.max(0, (Math.sin(t * 0.25) + 0.35) * 0.9));
      const rows = [[H - 118, 1.08, 0], [H - 46, 1.0, 0.37 * (1 - lock)]];
      g.lineWidth = 2; g.lineJoin = "round";
      rows.forEach(([mid, rate, off], k) => {
        g.strokeStyle = k ? "rgba(255,255,255,.55)" : "rgba(255,255,255,.95)"; g.beginPath();
        const amp = 52, rr = rate + (1 - rate) * lock;
        for (let x = 0; x <= W; x += 2) { const ph = (x / W) * 7 * rr - t * rr * 1.1 + off; const y = mid - beat(ph) * amp; x ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      });
      if (vis && !reduce) raf = requestAnimationFrame(draw);
    };
    new IntersectionObserver((e) => { vis = e[0].isIntersecting; if (vis && !raf) raf = requestAnimationFrame(draw); }).observe(cv);
    addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(draw); });
  }
}

/* Ghostbeat: the full stop that beats, and the statement that inks in as you read. Made by Kaustav Sharma. */
{
  "use strict";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dot = document.getElementById("beatDot"), bpm = document.getElementById("bpm");
  if (dot && bpm && !reduce) {
    const loop = () => {
      const r = Number(bpm.textContent) || 60, gap = 60000 / Math.max(40, Math.min(120, r));
      if (!document.hidden && dot.getBoundingClientRect().bottom > 0) { dot.classList.remove("on"); void dot.offsetWidth; dot.classList.add("on"); }
      setTimeout(loop, gap);
    };
    setTimeout(loop, 1400);
  }
  const st = document.querySelector(".statement p");
  if (st) {
    const red = new Set(["second", "signal", "heart."]);
    const words = st.textContent.trim().split(/\s+/);
    st.textContent = "";
    const spans = words.map((w, i) => { const s = document.createElement("span"); s.className = "w" + (red.has(w) ? " red" : ""); s.textContent = w; st.append(s, i < words.length - 1 ? " " : ""); return s; });
    if (reduce) spans.forEach((s) => s.classList.add("lit"));
    else {
      let raf = 0;
      const paint = () => {
        raf = 0; const r = st.getBoundingClientRect(), vh = innerHeight;
        const p = Math.max(0, Math.min(1, (vh * 0.85 - r.top) / (r.height + vh * 0.35)));
        const n = Math.round(p * spans.length);
        spans.forEach((s, i) => s.classList.toggle("lit", i < n));
      };
      addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(paint); }, { passive: true });
      addEventListener("hashchange", () => setTimeout(paint, 50));
      paint();
    }
  }
}
