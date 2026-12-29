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
