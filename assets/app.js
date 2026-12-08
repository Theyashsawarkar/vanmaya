/* Vāṅmaya: the little the static pages need — search, sort, likes, resuming, and motion. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const html = document.documentElement;
  const VM = window.VM || {};
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode, full */ } },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const navType = (performance.getEntriesByType("navigation")[0] || {}).type || "navigate";

  /* ── toast ── */
  const toastEl = $("#toast");
  let toastTimer;
  function toast(text, actions = [], ms = 1800) {
    if (!toastEl) return;
    toastEl.innerHTML = `<span>${esc(text)}</span>` + actions.map((a, i) => `<button type="button" data-i="${i}" class="${a.primary ? "primary" : ""}">${esc(a.label)}</button>`).join("");
    $$("button", toastEl).forEach((b) => b.addEventListener("click", () => { actions[+b.dataset.i].run(); hideToast(); }));
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() { toastEl && toastEl.classList.remove("on"); }

  /* ── entrance + reveal ── */
  requestAnimationFrame(() => requestAnimationFrame(() => html.classList.add("ready")));
  const io = "IntersectionObserver" in window && !reduce
    ? new IntersectionObserver((es) => es.forEach((e, i) => {
        if (e.isIntersecting) { setTimeout(() => e.target.classList.add("in"), (i % 6) * 70); io.unobserve(e.target); }
      }), { threshold: 0.06, rootMargin: "0px 0px -4% 0px" })
    : null;
  $$(".reveal").forEach((el) => (io ? io.observe(el) : el.classList.add("in")));

  /* ── depth: rim light follows the pointer, cards tilt toward it ── */
  if (!reduce && matchMedia("(hover: hover)").matches) {
    $$(".lit").forEach((c) => {
      c.addEventListener("pointermove", (e) => {
        const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        c.style.setProperty("--mx", x + "px");
        c.style.setProperty("--my", y + "px");
        if (c.classList.contains("card")) {
          const dx = x / r.width - 0.5, dy = y / r.height - 0.5;
          c.style.transform = `translateY(-6px) rotateY(${dx * 6}deg) rotateX(${-dy * 6}deg)`;
          c.style.transition = "transform .9s cubic-bezier(.22,1,.36,1), background .6s";   // trails the pointer like water
        }
      });
      c.addEventListener("pointerleave", () => { c.style.transform = ""; c.style.transition = ""; });
    });
  }

  /* ── nav hides going down, returns going up ── */
  const nav = $("#nav");
  let lastY = scrollY;
  addEventListener("scroll", () => {
    const y = scrollY;
    if (nav) {
      if (y > 400 && y > lastY + 6) nav.classList.add("hide");
      else if (y < lastY - 6 || y < 400) nav.classList.remove("hide");
    }
    lastY = y;
  }, { passive: true });
  nav && nav.addEventListener("focusin", () => nav.classList.remove("hide"));

  /* ── likes ── */
  const API = (VM.likes || "").replace(/\/$/, "");
  const liked = new Set(store.get("vm-liked", []));
  const client = store.get("vm-client", null) || (() => {
    const id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
    store.set("vm-client", id);
    return id;
  })();
  const counts = {};
  function paintLikes() {
    $$("[data-likes]").forEach((el) => {
      const s = el.dataset.likes, n = counts[s];
      if (n === undefined) { el.hidden = true; return; }
      el.hidden = false;
      $("b", el).textContent = n.toLocaleString();
      el.classList.toggle("mine", liked.has(s));
    });
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const st = $("#stat-likes");
    if (st && API && Object.keys(counts).length) { st.hidden = false; $("b", st).textContent = total.toLocaleString(); }
  }
  async function loadCounts() {
    if (!API) return;
    const slugs = [...new Set($$("[data-likes],[data-slug]").map((e) => e.dataset.likes || e.dataset.slug))].filter(Boolean);
    if (!slugs.length) return;
    try {
      const r = await fetch(`${API}/likes?slugs=${encodeURIComponent(slugs.join(","))}`, { mode: "cors" });
      if (!r.ok) return;
      Object.assign(counts, await r.json());
      paintLikes();
      paintLikeButton();
      if (sortState === "liked") applySort();
    } catch { /* offline: no counts, nothing breaks */ }
  }

  const likeBtn = $("#like");
  function paintLikeButton() {
    if (!likeBtn) return;
    const s = likeBtn.dataset.slug, on = liked.has(s);
    likeBtn.classList.toggle("liked", on);
    likeBtn.setAttribute("aria-pressed", String(on));
    const n = counts[s];
    $(".num", likeBtn).hidden = n === undefined;
    $(".label", likeBtn).textContent = (on ? "Liked" : "Like") + (n !== undefined ? ` · ${n.toLocaleString()}` : "");   // the count, readable while the pill is open
    if (n !== undefined) $("#likes-num").textContent = n.toLocaleString();
    likeBtn.setAttribute("aria-label", on ? "Unlike this post" : "Like this post");
  }
  let likeBusy = false;
  async function toggleLike() {
    if (likeBusy) return;
    const s = likeBtn.dataset.slug, on = !liked.has(s);
    on ? liked.add(s) : liked.delete(s);
    store.set("vm-liked", [...liked]);
    const had = counts[s];
    if (had !== undefined) counts[s] = Math.max(0, had + (on ? 1 : -1));
    const num = $("#likes-num");
    if (num && !reduce && had !== undefined) {
      num.style.transition = "transform .7s cubic-bezier(.65,0,.35,1)";
      num.style.transform = `translateY(${on ? "-" : ""}100%)`;
      setTimeout(() => {
        paintLikeButton();
        num.style.transition = "none";
        num.style.transform = `translateY(${on ? "" : "-"}100%)`;
        requestAnimationFrame(() => requestAnimationFrame(() => { num.style.transition = ""; num.style.transform = ""; }));
      }, 700);
    } else paintLikeButton();
    if (!API) return;
    likeBusy = true;
    try {
      const r = await fetch(`${API}/like`, {
        method: "POST", mode: "cors", headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: s, client, on }),
      });
      if (r.ok) { const d = await r.json(); counts[s] = d.count; paintLikeButton(); }
      else if (r.status === 429) toast("Easy there: try again in a minute");
    } catch { /* kept locally; the count catches up next visit */ }
    finally { likeBusy = false; }
  }
  if (likeBtn) {
    // the red blooms out from where you clicked (from the middle for the keyboard)
    likeBtn.addEventListener("click", (e) => {
      const r = $(".in", likeBtn).getBoundingClientRect(), mouse = e.detail > 0;
      likeBtn.style.setProperty("--cx", mouse ? e.clientX - r.left + "px" : "50%");
      likeBtn.style.setProperty("--cy", mouse ? e.clientY - r.top + "px" : "50%");
      toggleLike();
    });
    paintLikeButton();
  }

  // The gliding lens, used by every group of buttons on the site (the post's buttons, the nav): tinted glass that travels
  // to the item you point at, in its colour, and fits it (and its name, as it opens). A critically damped spring moves
  // it in small fixed steps, so it glides the same at any frame rate and bends toward a new item instead of restarting;
  // it stretches a little along its path, like a drop.
  function glide(host, items, { pill = (el) => el, colour = () => "#f4f4f2", skip = () => false } = {}) {
    if (!host || !items.length || reduce || !matchMedia("(hover:hover) and (pointer:fine)").matches) return;
    const lens = document.createElement("span"); lens.className = "glide-lens"; lens.setAttribute("aria-hidden", "true"); host.append(lens);
    const W = 2 * Math.PI;   // settles in about a second
    const at = (el) => { const h = host.getBoundingClientRect(), r = pill(el).getBoundingClientRect();
      return { x: r.left - h.left - host.clientLeft, y: r.top - h.top - host.clientTop, w: r.width, h: r.height }; };
    let cur = null, raf = 0, last = 0, idle = 0, live = false, p = null, v = { x: 0, y: 0, w: 0, h: 0 };
    const step = (now) => {
      let dt = Math.min(0.25, (now - (last || now)) / 1000); last = now;
      if (cur) {
        const g = at(cur);
        while (dt > 0) { const s = Math.min(1 / 120, dt); dt -= s;
          for (const k of ["x", "y", "w", "h"]) { v[k] += (W * W * (g[k] - p[k]) - 2 * W * v[k]) * s; p[k] += v[k] * s; } }
      }
      const sx = Math.min(22, Math.abs(v.x) * 0.045), sy = Math.min(22, Math.abs(v.y) * 0.045);   // the stretch along the path
      lens.style.transform = `translate(${(p.x - sx / 2).toFixed(2)}px,${(p.y - sy / 2).toFixed(2)}px)`;
      lens.style.width = (p.w + sx).toFixed(2) + "px"; lens.style.height = (p.h + sy).toFixed(2) + "px";
      const still = !cur || Object.values(v).every((x) => Math.abs(x) < 0.5);
      raf = live || !still ? requestAnimationFrame(step) : 0;
    };
    items.forEach((el) => el.addEventListener("pointerenter", () => {
      if (skip(el)) return;
      clearTimeout(idle);
      if (!cur) {   // appear on the item, in its colour, without gliding in from somewhere else
        p = at(el); v = { x: 0, y: 0, w: 0, h: 0 };
        lens.style.transition = "none"; lens.style.setProperty("--lc", colour(el)); void lens.offsetWidth; lens.style.transition = "";
      }
      cur = el; live = true; host.classList.add("gliding"); lens.style.setProperty("--lc", colour(el));
      if (!raf) { last = 0; raf = requestAnimationFrame(step); }
    }));
    host.addEventListener("pointerleave", () => {
      host.classList.remove("gliding");
      idle = setTimeout(() => { live = false; cur = null; }, 1100);   // keep fitting while a name closes and the lens fades
    });
  }
  const fab = $("#dock");
  if (fab) glide(fab, $$(".sp", fab), { pill: (sp) => $(".in", sp), colour: (sp) => getComputedStyle(sp).getPropertyValue("--b").trim() || "#f4f4f2", skip: (sp) => sp.matches(".top:not(.show)") });
  const navEl = $("nav.top");
  if (navEl) glide(navEl, $$(".tabs a, .icon-btn", navEl));
  loadCounts();

  /* ── sort (lists hold every post, so sorting happens here) ── */
  const SORTS = { newest: "Newest", oldest: "Oldest", liked: "Most liked", az: "Title A–Z", za: "Title Z–A" };
  const list = $("#list");
  let sortState = sessionStorage.getItem("vm-sort:" + location.pathname) || "newest";
  if (sortState === "liked" && !API) sortState = "newest";
  function applySort() {
    if (!list) return;
    const cards = $$(".card", list);
    const by = {
      newest: (a, b) => b.dataset.date.localeCompare(a.dataset.date),
      oldest: (a, b) => a.dataset.date.localeCompare(b.dataset.date),
      liked: (a, b) => (counts[b.dataset.slug] || 0) - (counts[a.dataset.slug] || 0),
      az: (a, b) => a.dataset.title.localeCompare(b.dataset.title),
      za: (a, b) => b.dataset.title.localeCompare(a.dataset.title),
    }[sortState];
    cards.sort((a, b) => by(a, b) || b.dataset.date.localeCompare(a.dataset.date) || a.dataset.slug.localeCompare(b.dataset.slug));
    const go = () => cards.forEach((c) => { c.classList.add("in"); list.appendChild(c); });
    document.startViewTransition && !reduce ? document.startViewTransition(go) : go();
  }
  $$(".sortbtn").forEach((wrap) => {
    const btn = $("button", wrap), menu = $(".menu", wrap);
    const opts = Object.entries(SORTS).filter(([k]) => k !== "liked" || API);
    const paint = () => {
      $("b", btn).textContent = SORTS[sortState];
      menu.innerHTML = opts.map(([k, v]) => `<button type="button" role="menuitemradio" aria-checked="${k === sortState}" data-k="${k}" class="${k === sortState ? "on" : ""}">${v}${k === sortState ? " ✓" : ""}</button>`).join("");
      $$("button", menu).forEach((b) => b.addEventListener("click", () => {
        sortState = b.dataset.k;
        sessionStorage.setItem("vm-sort:" + location.pathname, sortState);
        close(); paint(); applySort();
      }));
    };
    const close = () => { menu.classList.remove("on"); btn.setAttribute("aria-expanded", "false"); };
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = !menu.classList.contains("on");
      menu.classList.toggle("on", open);
      btn.setAttribute("aria-expanded", String(open));
      if (open) { const cur = $("button.on", menu) || $("button", menu); cur && cur.focus(); }
    });
    menu.addEventListener("keydown", (e) => {
      const items = $$("button", menu), i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      if (e.key === "Escape") { close(); btn.focus(); }
    });
    addEventListener("click", close);
    paint();
  });
  if (sortState !== "newest") applySort();

  /* ── search sheet ── */
  const sheet = $("#sheet"), scrim = $("#scrim"), q = $("#q"), results = $("#results"), chips = $("#qchips");
  let index = null, qcat = "all", sel = 0, hits = [], lastFocus = null;
  async function loadIndex() {
    if (index) return index;
    try { index = await (await fetch("/index.json")).json(); } catch { index = []; }
    return index;
  }
  async function openSearch() {
    if (!sheet) return;
    lastFocus = document.activeElement;
    sheet.classList.add("on"); scrim.classList.add("on");
    q.focus();
    await loadIndex();
    render();
  }
  function closeSearch() {
    sheet.classList.remove("on"); scrim.classList.remove("on");
    lastFocus && lastFocus.focus && lastFocus.focus();
  }
  function render() {
    const raw = q.value, words = raw.toLowerCase().split(/\s+/).filter(Boolean);
    sheet.classList.toggle("has", !!raw);
    const cats = [...new Map((index || []).map((p) => [p.c, p.ct])).entries()];
    chips.innerHTML = [["all", "Everything"], ...cats].map(([k, t]) => `<button type="button" class="chipb ${qcat === k ? "on" : ""}" data-c="${k}">${esc(t)}</button>`).join("");
    $$(".chipb", chips).forEach((b) => b.addEventListener("click", () => { qcat = b.dataset.c; sel = 0; render(); q.focus(); }));
    hits = (index || []).filter((p) => (qcat === "all" || p.c === qcat) &&
      words.every((w) => `${p.t} ${p.d} ${p.o} ${p.ct}`.toLowerCase().includes(w)));
    sel = Math.min(sel, Math.max(0, hits.length - 1));
    const hl = (t) => {
      let s = esc(t);
      words.forEach((w) => { s = s.replace(new RegExp("(" + esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>"); });
      return s;
    };
    if (!index || !index.length) { results.innerHTML = `<div class="none">No posts yet.</div>`; return; }
    results.innerHTML = hits.length
      ? hits.map((p, i) => `<a class="res ${i === sel ? "on" : ""}" role="option" aria-selected="${i === sel}" href="/p/${p.s}/"><span class="sw cover art-${p.c}"></span><span><b>${hl(p.t)}</b><small>${esc(p.ct)}${p.o ? " · " + esc(p.o) : ""} · ${fmtDate(p.date)} · ${p.m} min</small></span></a>`).join("")
      : `<div class="none">Nothing matches “${esc(raw)}”${qcat !== "all" ? " in " + esc(cats.find(([k]) => k === qcat)[1]) : ""}. Try fewer words${qcat !== "all" ? ", or Everything" : ""}.</div>`;
    const on = $(".res.on", results);
    on && on.scrollIntoView({ block: "nearest" });
  }
  if (sheet) {
    $("#open-search").addEventListener("click", openSearch);
    scrim.addEventListener("click", closeSearch);
    $("#q-clear").addEventListener("click", () => { q.value = ""; sel = 0; render(); q.focus(); });
    q.addEventListener("input", () => { sel = 0; render(); });
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, hits.length - 1); render(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(sel - 1, 0); render(); }
      else if (e.key === "Enter" && hits[sel]) { e.preventDefault(); location.href = `/p/${hits[sel].s}/`; }
      else if (e.key === "Escape") { e.preventDefault(); closeSearch(); }
    });
    sheet.addEventListener("keydown", (e) => {   // keep Tab inside the sheet
      if (e.key !== "Tab") return;
      const f = $$("input,button,a[href]", sheet).filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
  }

  /* ── reading: progress, contents, copy, share ── */
  const post = $("article.post"), prose = $("#prose");
  const bar = $("#progress b"), dock = $("#dock");
  function progress() {
    if (!prose) return 0;
    const r = prose.getBoundingClientRect();
    return Math.min(1, Math.max(0, (innerHeight * 0.35 - r.top) / r.height));
  }
  if (prose) {
    const heads = $$("h2", prose), toc = $$(".toc a"), mark = $(".toc-mark"), top = $("#to-top");
    let ticking = false;
    const onScroll = () => {
      ticking = false;
      const p = progress();   // through the post's text: what Resume keeps
      // the bar follows the page itself, exactly like the scrollbar (header and cover included)
      const room = document.documentElement.scrollHeight - innerHeight;
      if (bar) bar.style.width = (room > 0 ? Math.min(1, Math.max(0, scrollY / room)) * 100 : 0).toFixed(2) + "%";
      // the section you're in, and how far through it (the marker sits on its title and grows as you read it)
      const line = innerHeight * 0.4;
      let i = -1;
      heads.forEach((h, k) => { if (h.getBoundingClientRect().top < line) i = k; });
      const cur = i >= 0 ? heads[i].id : null;
      toc.forEach((a) => a.classList.toggle("on", a.dataset.h === cur));
      if (mark) {
        const a = toc.find((x) => x.dataset.h === cur);
        mark.classList.toggle("on", !!a);
        if (a) {
          const t0 = heads[i].getBoundingClientRect().top;
          const t1 = i + 1 < heads.length ? heads[i + 1].getBoundingClientRect().top : prose.getBoundingClientRect().bottom;
          const part = Math.min(1, Math.max(0, (line - t0) / Math.max(1, t1 - t0)));
          mark.style.top = a.offsetTop + 4 + "px";
          mark.style.height = Math.max(10, part * (a.offsetHeight - 8)) + "px";
        }
      }
      if (top) top.classList.toggle("show", scrollY > innerHeight * 0.6);
      saveReading(p);
    };
    addEventListener("scroll", () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
    addEventListener("resize", () => requestAnimationFrame(onScroll), { passive: true });
    requestAnimationFrame(onScroll);
    toc.forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      const h = document.getElementById(a.dataset.h);
      h.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
      history.replaceState(history.state, "", "#" + a.dataset.h);
    }));
    $$("pre .copy", prose).forEach((b) => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText($("code", b.parentNode).innerText); toast("Code copied"); }
      catch { toast("Couldn't copy: select the code instead"); }
    }));
    setTimeout(() => dock && dock.classList.add("on"), 500);
  }
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(location.origin + location.pathname); toast("Link copied"); }
    catch { toast("Couldn't copy the link"); }
  };
  $("#copy-link") && $("#copy-link").addEventListener("click", copyLink);
  $("#share") && $("#share").addEventListener("click", async () => {
    if (navigator.share) {
      try { await navigator.share({ title: document.title, url: location.origin + location.pathname }); } catch { /* closed */ }
    } else copyLink();
  });
  $("#to-top") && $("#to-top").addEventListener("click", () => scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }));

  /* ── resume: back from the portfolio (or anywhere) lands where you were;
        a later visit offers to pick up a half-read post ── */
  const scrollKey = "vm-scroll:" + location.pathname;
  const saveScroll = () => { try { sessionStorage.setItem(scrollKey, String(Math.round(scrollY))); } catch { /* */ } };
  addEventListener("pagehide", saveScroll);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveScroll(); });
  $$('a[href^="http"]').forEach((a) => a.addEventListener("click", saveScroll));
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  function restoreTo(y) {
    // Wait for fonts so the page has its full height, then go back to the same place.
    const go = () => scrollTo({ top: y, behavior: "instant" });
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => requestAnimationFrame(go));
  }
  const savedY = +(sessionStorage.getItem(scrollKey) || 0);
  if ((navType === "back_forward" || navType === "reload") && savedY > 0 && !location.hash) restoreTo(savedY);
  addEventListener("pageshow", (e) => { if (e.persisted) { html.classList.add("ready"); } });

  const READ_KEY = "vm-reading";
  let lastSave = 0;
  function saveReading(p) {
    if (!post || Date.now() - lastSave < 800) return;
    lastSave = Date.now();
    const all = store.get(READ_KEY, {});
    const slug = post.dataset.slug;
    if (p > 0.96) delete all[slug];               // finished: nothing to resume
    else if (p > 0.03) all[slug] = { p: +p.toFixed(3), y: Math.round(scrollY), t: post.dataset.title, at: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 30);
    store.set(READ_KEY, Object.fromEntries(keep));
  }
  if (post && navType === "navigate" && !location.hash) {
    const r = store.get(READ_KEY, {})[post.dataset.slug];
    if (r && r.p > 0.05 && r.p < 0.96) {
      setTimeout(() => toast(`Pick up where you left off · ${Math.round(r.p * 100)}%`, [
        { label: "Resume", primary: true, run: () => {
          const top = prose.getBoundingClientRect().top + scrollY - innerHeight * 0.35 + r.p * prose.offsetHeight;
          scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
        } },
        { label: "Start over", run: () => { const all = store.get(READ_KEY, {}); delete all[post.dataset.slug]; store.set(READ_KEY, all); } },
      ], 9000), 900);
    }
  }
  const resume = $("#resume");
  if (resume) {
    const entries = Object.entries(store.get(READ_KEY, {})).sort((a, b) => b[1].at - a[1].at);
    if (entries.length) {
      const [slug, r] = entries[0];
      resume.innerHTML = `<a class="resume glass lit" href="/p/${esc(slug)}/"><small>Continue reading</small><span class="t">${esc(r.t)}</span><span class="bar"><b style="width:${Math.round(r.p * 100)}%"></b></span><small>${Math.round(r.p * 100)}%</small><button class="x" type="button" aria-label="Forget this">✕</button></a>`;
      resume.hidden = false;
      $(".x", resume).addEventListener("click", (e) => {
        e.preventDefault();
        const all = store.get(READ_KEY, {}); delete all[slug]; store.set(READ_KEY, all);
        resume.hidden = true;
      });
    }
  }

  /* ── keys ── */
  addEventListener("keydown", (e) => {
    const typing = e.target.closest && e.target.closest("input,textarea,[contenteditable]");
    if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
      e.preventDefault();
      sheet && sheet.classList.contains("on") ? closeSearch() : openSearch();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && sheet && sheet.classList.contains("on")) closeSearch();
    if (e.key === "l" && likeBtn) toggleLike();
  });
})();
