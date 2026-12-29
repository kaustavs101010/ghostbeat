/* Ghostbeat Home and the Together opening: stars, gentle reveals, the header over the night sky,
   and two pulses that fall into step. Made by Kaustav Sharma.
   Everything here is decoration: the tools work the same without it. */
{
  "use strict";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- stars, placed the same way on every visit
  document.querySelectorAll("[data-stars]").forEach((box) => {
    let s = Number(box.dataset.stars) || 7;
    const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const n = innerWidth < 600 ? 46 : 90, frag = document.createDocumentFragment();
    for (let i = 0; i < n; i++) {
      const st = document.createElement("i"), size = 1 + rand() * rand() * 2.2;
      st.style.cssText = `left:${(rand() * 100).toFixed(2)}%;top:${(rand() * 100).toFixed(2)}%;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px;--o:${(0.25 + rand() * 0.65).toFixed(2)};--dur:${(3 + rand() * 5).toFixed(1)}s;--del:${(-rand() * 8).toFixed(1)}s`;
      frag.append(st);
    }
    box.append(frag);
  });

  // ---------- reveals as each part comes into view
  const parts = document.querySelectorAll(".h-anim, .h-sun");
  if (reduce || !("IntersectionObserver" in window)) parts.forEach((e) => e.classList.add("in"));
  else {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }), { rootMargin: "0px 0px -10% 0px", threshold: 0.2 });
    parts.forEach((e) => io.observe(e));
  }

  // ---------- light header while it sits over a dark part of the page
  const dark = [...document.querySelectorAll("[data-dark]")];
  if (dark.length) {
    let raf = 0;
    const check = () => {
      raf = 0;
      const y = 32;
      const over = dark.some((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top <= y && r.bottom > y; });
      document.body.classList.toggle("head-night", over);
    };
    const soon = () => { if (!raf) raf = requestAnimationFrame(check); };
    addEventListener("scroll", soon, { passive: true });
    addEventListener("resize", soon);
    addEventListener("hashchange", () => { setTimeout(check, 30); setTimeout(check, 400); });
    check();
  }

  // ---------- Together opening: two pulses drifting, then falling into step
  const cv = document.getElementById("tPair");
  if (cv) {
    const g = cv.getContext("2d");
    let vis = false, raf = 0;
    const t0 = performance.now();
    const beat = (ph) => { const x = ((ph % 1) + 1) % 1; return Math.exp(-Math.pow((x - 0.18) / 0.02, 2)) - 0.32 * Math.exp(-Math.pow((x - 0.218) / 0.015, 2)) + 0.16 * Math.exp(-Math.pow((x - 0.48) / 0.07, 2)); };
    const draw = (now) => {
      raf = 0;
      const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), W = r.width, H = r.height;
      if (!W || !H) return;
      if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
      g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
      const t = reduce ? 9 : (now - t0) / 1000;
      const lock = reduce ? 1 : Math.min(1, Math.max(0, (Math.sin(t * 0.32 - 1.2) + 0.45) * 0.95));
      const amp = Math.min(70, H * 0.22), cycles = W < 600 ? 3.2 : 5.5;
      const rows = [[H * 0.4, 1.12, 0.0, "rgba(255,255,255,.95)"], [H * 0.72, 1.0, 0.42 * (1 - lock), "rgba(255,163,181,.95)"]];
      g.lineWidth = 2; g.lineJoin = "round";
      rows.forEach(([mid, rate, off, col]) => {
        const rr = rate + (1 - rate) * lock;
        g.strokeStyle = col; g.beginPath();
        for (let x = 0; x <= W; x += 2) {
          const ph = (x / W) * cycles * rr - t * rr * 1.05 + off, y = mid - beat(ph) * amp;
          x ? g.lineTo(x, y) : g.moveTo(x, y);
        }
        g.stroke();
      });
      cv.parentElement.style.setProperty("--lock", lock.toFixed(3));
      if (vis && !reduce && !document.hidden) raf = requestAnimationFrame(draw);
    };
    new IntersectionObserver((e) => { vis = e[0].isIntersecting; if (vis && !raf) raf = requestAnimationFrame(draw); }).observe(cv);
    addEventListener("resize", () => { if (!raf) raf = requestAnimationFrame(draw); });
    document.addEventListener("visibilitychange", () => { if (vis && !raf) raf = requestAnimationFrame(draw); });
  }
}
