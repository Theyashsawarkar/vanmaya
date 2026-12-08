/* Vāṅmaya: the little the static pages need — search, sort, likes, resuming, motion, and moving between pages
   without ever reloading: the background, the nav and its pill stay alive, and only the page's content changes. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const html = document.documentElement;
  const VM = window.VM || {};
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode, full */ } },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const main = $("#main");

  /* ── toast ── */
  const toastEl = $("#toast");
  let toastTimer;
  function toast(text, actions = [], ms = 1800, kind = "") {
    if (!toastEl) return;
    toastEl.dataset.kind = kind;
    toastEl.innerHTML = `<span>${esc(text)}</span>` + actions.map((a, i) => `<button type="button" data-i="${i}" class="${a.primary ? "primary" : ""}">${esc(a.label)}</button>`).join("");
    $$("button", toastEl).forEach((b) => b.addEventListener("click", () => { actions[+b.dataset.i].run(); hideToast(); }));
    toastEl.classList.add("on");
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() { clearTimeout(toastTimer); toastEl && toastEl.classList.remove("on"); }

  const frame = (fn) => {
    let done = false;
    const go = () => { if (!done) { done = true; fn(performance.now()); } };
    requestAnimationFrame(go);
    setTimeout(go, 40);
  };

  /* ── scrolling the page for you (back to the top, the contents, Resume): slow in, slow out, its pace set by the
     distance, the same in every browser (the browser's own smooth scroll is quick and differs everywhere). Your own
     wheel, touch or keys take over at once. ── */
  let glideId = 0, gliding = false;
  const stopGlide = () => { glideId++; gliding = false; };
  ["wheel", "touchstart", "keydown", "pointerdown"].forEach((t) => addEventListener(t, (e) => { if (gliding && !(t === "pointerdown" && e.target.closest && e.target.closest("a,button"))) stopGlide(); }, { passive: true }));
  function glideTo(y) {
    stopGlide();
    const from = scrollY, to = Math.max(0, Math.min(y, document.documentElement.scrollHeight - innerHeight)), d = to - from;
    if (reduce || Math.abs(d) < 2) { scrollTo({ top: to, behavior: "instant" }); return; }
    const dur = Math.min(2200, 700 + Math.sqrt(Math.abs(d)) * 22), t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const mine = ++glideId;
    gliding = true;
    const step = (now) => {
      if (mine !== glideId) return;   // stopped, or a newer glide took over
      const t = Math.min(1, (now - t0) / dur);
      scrollTo({ top: from + d * ease(t), behavior: "instant" });
      if (t < 1) frame(step); else gliding = false;
    };
    frame(step);
  }
  const glideToEl = (el, offset = 24) => el && glideTo(el.getBoundingClientRect().top + scrollY - offset);

  /* ── entrance: the hero's lines rise and the page's parts fade up; replayed for every page ── */
  const play = () => frame(() => frame(() => html.classList.add("ready")));
  play();

  /* ── depth: rim light follows the pointer, cards tilt toward it ── */
  function depth(els, signal) {
    if (reduce || !matchMedia("(hover: hover)").matches) return;
    els.forEach((c) => {
      c.addEventListener("pointermove", (e) => {
        const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        c.style.setProperty("--mx", x + "px");
        c.style.setProperty("--my", y + "px");
        if (c.classList.contains("card")) {
          const dx = x / r.width - 0.5, dy = y / r.height - 0.5;
          c.style.transform = `translateY(-6px) rotateY(${dx * 6}deg) rotateX(${-dy * 6}deg)`;
          c.style.transition = "transform .9s cubic-bezier(.22,1,.36,1), background .6s";   // trails the pointer like water
        }
      }, { signal });
      c.addEventListener("pointerleave", () => { c.style.transform = ""; c.style.transition = ""; }, { signal });
    });
  }
  depth($$(".lit").filter((el) => !main || !main.contains(el)));   // outside the page's content: once

  /* ── likes (the counts and what you liked live for the whole visit) ── */
  const API = (VM.likes || "").replace(/\/$/, "");
  const liked = new Set(store.get("vm-liked", []));
  const client = store.get("vm-client", null) || (() => {
    const id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
    store.set("vm-client", id);
    return id;
  })();
  const counts = {};
  let page = { likeBtn: null, sortState: "newest", applySort: () => {}, ac: new AbortController(), io: null };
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
    if (st && API && Object.keys(counts).length) { st.hidden = false; $("b", st).textContent = total.toLocaleString(); $("span", st).textContent = total === 1 ? "like" : "likes"; }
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
      if (page.sortState === "liked") page.applySort();
    } catch { /* offline: no counts, nothing breaks */ }
  }
  function paintLikeButton() {
    const likeBtn = page.likeBtn;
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
    const likeBtn = page.likeBtn;
    if (likeBusy || !likeBtn) return;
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
        frame(() => frame(() => { num.style.transition = ""; num.style.transform = ""; }));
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

  // The gliding lens, used by every group of buttons on the site (the post's buttons, the nav): tinted glass that travels
  // to the item you point at, in its colour, and fits it (and its name, as it opens). A critically damped spring moves
  // it in small fixed steps, so it glides the same at any frame rate and bends toward a new item instead of restarting;
  // it stretches a little along its path, like a drop.
  function glide(host, items, { pill = (el) => el, colour = () => "#f4f4f2", skip = () => false, name = null } = {}) {
    if (!host || !items.length || reduce || !finePointer) return;
    const lens = document.createElement("span"); lens.className = "glide-lens"; lens.setAttribute("aria-hidden", "true"); host.append(lens);
    // the name of what you point at, in a glass tag above the host that follows the lens (nothing grows, nothing shifts)
    const tag = name ? Object.assign(document.createElement("span"), { className: "dock-tag", innerHTML: '<span class="tx"></span>' }) : null;
    if (tag) { tag.setAttribute("aria-hidden", "true"); host.append(tag); }
    let tagText = "", swapT = 0;
    const showTag = (el) => {
      if (!tag) return;
      const t = name(el);
      if (!t) { tag.classList.remove("on"); return; }
      if (!tag.classList.contains("on") || !tagText) { tag.firstChild.textContent = tagText = t; tag.classList.add("on"); return; }
      if (t === tagText) return;
      tagText = t; clearTimeout(swapT); tag.classList.add("swap");
      swapT = setTimeout(() => { tag.firstChild.textContent = tagText; tag.classList.remove("swap"); }, 220);
    };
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
      if (tag && tag.classList.contains("on")) tag.style.transform = `translateX(${(p.x + p.w / 2 - tag.offsetWidth / 2).toFixed(2)}px)`;
      const still = !cur || Object.values(v).every((x) => Math.abs(x) < 0.5);
      raf = live || !still ? requestAnimationFrame(step) : 0;
    };
    // the item under the pointer is picked from real pointer movement only: an item sliding under a still pointer
    // (as names open and close) changes nothing, so the bar never jumps
    host.classList.add("js-hot");
    const pick = (el) => {
      clearTimeout(idle);
      if (!cur) {   // appear on the item, in its colour, without gliding in from somewhere else
        p = at(el); v = { x: 0, y: 0, w: 0, h: 0 };
        lens.style.transition = "none"; lens.style.setProperty("--lc", colour(el)); void lens.offsetWidth; lens.style.transition = "";
      }
      cur = el; live = true; host.classList.add("gliding"); lens.style.setProperty("--lc", colour(el));
      if (!raf) { last = 0; raf = requestAnimationFrame(step); }
      items.forEach((i) => i.classList.toggle("hot", i === el));
      showTag(el);
    };
    host.addEventListener("pointermove", (e) => { const el = items.find((i) => i.contains(e.target)); if (el && (el !== cur || !host.classList.contains("gliding")) && !skip(el)) pick(el); });
    host.addEventListener("pointerleave", () => {
      host.classList.remove("gliding"); items.forEach((i) => i.classList.remove("hot")); tag && tag.classList.remove("on");
      idle = setTimeout(() => { live = false; cur = null; }, 1100);   // keep fitting while a name closes and the lens fades
    });
  }
  const navEl = $("nav.dock");
  if (navEl) glide(navEl, $$(".mark, .tabs:not(.pill-ink) a, .icon-btn", navEl), {
    // the current page already shows its name; the others float theirs above the bar
    name: (el) => el.classList.contains("on") ? null : el.classList.contains("mark") ? "All posts" : el.classList.contains("icon-btn") ? "Search" : ($(".lb .t", el) || el).textContent.trim(),
  });

  /* ── the nav's near-white pill: it sits on the page you're on, and travels to the next one when you move. It carries
     a dark copy of the tab row inside it, so whatever passes under it reads dark and nothing vanishes on white. ── */
  let pillEl = null, pillInk = null, tabsEl = null, pillAt = null, pillV = { x: 0, w: 0, o: 0 }, pillRaf = 0, pillLast = 0, pillAlive = 0;
  const onItem = () => navEl && ($(".tabs:not(.pill-ink) a.on", navEl) || $(".mark.on", navEl));
  let pillLastGoal = null;
  const pillGoal = () => {
    const el = onItem();
    if (!el) return pillLastGoal ? { ...pillLastGoal, o: 0 } : null;   // no page of the nav: fade away where it is
    const h = navEl.getBoundingClientRect(), r = el.getBoundingClientRect();
    pillLastGoal = { x: r.left - h.left - navEl.clientLeft, w: r.width, o: el.classList.contains("mark") ? 0 : 1, y: r.top - h.top - navEl.clientTop, h: r.height };
    if (pillAt && pillAt.o < 0.02 && pillLastGoal.o === 1) { pillAt.x = pillLastGoal.x; pillAt.w = pillLastGoal.w; }   // reappearing: start on the tab, not from far away
    return pillLastGoal; };
  const pillStep = (now) => {
    let dt = Math.min(0.25, (now - (pillLast || now)) / 1000); pillLast = now;
    const g = pillGoal(); if (!g) { pillRaf = 0; return; }
    if (!pillAt) pillAt = { x: g.x, w: g.w, o: g.o };
    const W = 2 * Math.PI;
    while (dt > 0) { const s = Math.min(1 / 120, dt); dt -= s;
      for (const k of ["x", "w", "o"]) { pillV[k] += (W * W * (g[k] - pillAt[k]) - 2 * W * pillV[k]) * s; pillAt[k] += pillV[k] * s; } }
    pillEl.style.transform = `translate(${pillAt.x.toFixed(2)}px,${g.y.toFixed(2)}px)`;
    pillEl.style.width = pillAt.w.toFixed(2) + "px"; pillEl.style.height = g.h + "px";
    if (pillInk) {   // the dark copy lines up with the real row
      const h = navEl.getBoundingClientRect(), t = tabsEl.getBoundingClientRect();
      pillInk.style.transform = `translate(${(t.left - h.left - navEl.clientLeft - pillAt.x).toFixed(2)}px,${(t.top - h.top - navEl.clientTop - g.y).toFixed(2)}px)`;
    }
    pillEl.style.opacity = Math.max(0, Math.min(1, pillAt.o)).toFixed(3);
    const still = Math.abs(pillV.x) < 0.3 && Math.abs(pillV.w) < 0.3 && Math.abs(pillV.o) < 0.01 && Math.abs(g.x - pillAt.x) < 0.3 && Math.abs(g.w - pillAt.w) < 0.3 && Math.abs(g.o - pillAt.o) < 0.01;
    pillRaf = now < pillAlive || !still ? (frame(pillStep), 1) : 0;
  };
  const pillKick = (ms = 1400) => { if (!pillEl) return; pillAlive = performance.now() + ms; if (!pillRaf) { pillLast = 0; pillRaf = 1; frame(pillStep); } };
  if (navEl && !reduce) {
    pillEl = document.createElement("span"); pillEl.className = "dock-pill"; pillEl.setAttribute("aria-hidden", "true");
    tabsEl = $(".tabs", navEl);
    if (tabsEl) {
      pillInk = tabsEl.cloneNode(true); pillInk.className = "tabs pill-ink"; pillInk.removeAttribute("id");
      $$("a", pillInk).forEach((a) => { a.removeAttribute("href"); a.removeAttribute("aria-current"); a.tabIndex = -1; });
      pillEl.append(pillInk);
      const real = $$("a", tabsEl), copy = $$("a", pillInk);
      new MutationObserver(() => real.forEach((a, i) => { copy[i].className = a.className; })).observe(tabsEl, { subtree: true, attributes: true, attributeFilter: ["class"] });
    }
    navEl.prepend(pillEl); navEl.classList.add("js-pill");
    pillKick(600);
    navEl.addEventListener("transitionrun", () => pillKick());
    addEventListener("resize", () => { pillAt = null; pillKick(300); });
    if ("ResizeObserver" in window) new ResizeObserver(() => pillKick(600)).observe(navEl);   // fonts arriving, names opening
    document.fonts && document.fonts.ready.then(() => { pillAt = null; pillKick(300); });
  }
  const setOn = (el) => {
    if (!navEl) return;
    $$(".tabs:not(.pill-ink) a, .mark", navEl).forEach((t) => { t.classList.toggle("on", t === el); t === el ? t.setAttribute("aria-current", "page") : t.removeAttribute("aria-current"); });
    pillKick();
  };
  const navItemFor = (path) => navEl && $$(".tabs:not(.pill-ink) a, .mark", navEl).find((t) => new URL(t.href, location.href).pathname === path);

  /* ── search: filters live in the field as chips. While you type, matching topics and tags are offered above the posts;
     whatever is highlighted is what Enter does (a filter is added, a post opens). Tab adds the first filter; "#tag " or
     "in:topic " with a space becomes a filter at once; Backspace in an empty field arms the last chip, a second removes
     it. Several topics = any of them; every tag must match; words search within. Before you type: every topic, the
     most used tags, the latest posts. On wide screens the highlighted post is previewed beside the results. ── */
  const sheet = $("#sheet"), scrim = $("#scrim"), q = $("#q"), results = $("#results"), toksEl = $("#qtoks"), hintEl = $("#qhint"), prevEl = $("#qprev");
  const CATS = (VM.cats || []).map(([k, t, ic]) => ({ k, t, ic }));
  const catOf = (k) => CATS.find((c) => c.k === k) || { k, t: k, ic: "" };
  let index = null, tokens = [], sel = 0, armed = false, items = [], lastFocus = null;
  const tagsOf = (p) => [p.o, ...(p.g || [])].filter(Boolean);
  let TAGS = [];
  async function loadIndex() {
    if (index) return index;
    try { index = await (await fetch("/index.json")).json(); } catch { index = []; }
    const n = {};
    index.forEach((p) => tagsOf(p).forEach((t) => { n[t] = (n[t] || 0) + 1; }));
    TAGS = Object.entries(n).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([t, c]) => ({ t, n: c }));
    return index;
  }
  async function openSearch(filter) {
    if (!sheet) return;
    if (filter) {   // from a post's tag: start with that filter, nothing typed
      tokens = filter.topic ? [{ kind: "topic", value: filter.topic, label: catOf(filter.topic).t }] : filter.tag ? [{ kind: "tag", value: filter.tag, label: filter.tag }] : [];
      q.value = ""; sel = 0; armed = false;
    }
    lastFocus = document.activeElement;
    sheet.classList.add("on"); scrim.classList.add("on");
    q.focus();
    await loadIndex();
    render();
  }
  function closeSearch() {
    if (!sheet) return;
    sheet.classList.remove("on"); scrim.classList.remove("on");
    lastFocus && lastFocus.focus && document.contains(lastFocus) && lastFocus.focus({ preventScroll: true });
  }
  const lastWord = () => {
    const m = /(^|\s)(#|in:)?([^\s]*)$/i.exec(q.value);
    return { prefix: (m[2] || "").toLowerCase(), word: m[3] || "", start: m.index + m[1].length };
  };
  function suggestions() {
    const { prefix, word } = lastWord(), w = word.toLowerCase();
    if (!prefix && w.length < 2) return [];
    const have = (kind, v) => tokens.some((t) => t.kind === kind && t.value === v);
    const tops = prefix === "#" ? [] : CATS.filter((c) => (c.t.toLowerCase().includes(w) || c.k.includes(w)) && !have("topic", c.k))
      .map((c) => ({ kind: "topic", value: c.k, label: c.t, n: index.filter((p) => p.c === c.k).length }));
    const tags = prefix === "in:" ? [] : TAGS.filter((x) => x.t.toLowerCase().includes(w) && !have("tag", x.t)).map((x) => ({ kind: "tag", value: x.t, label: x.t, n: x.n }));
    return [...tops, ...tags].sort((x, y) => (y.label.toLowerCase().startsWith(w)) - (x.label.toLowerCase().startsWith(w))).slice(0, prefix ? 8 : 4);
  }
  function matches() {
    const words = q.value.toLowerCase().split(/\s+/).filter((x) => x && !x.startsWith("#") && !x.startsWith("in:"));
    const topics = tokens.filter((t) => t.kind === "topic").map((t) => t.value), tags = tokens.filter((t) => t.kind === "tag").map((t) => t.value.toLowerCase());
    const hits = (index || []).filter((p) => (!topics.length || topics.includes(p.c)) && tags.every((t) => tagsOf(p).some((x) => x.toLowerCase() === t)) &&
      words.every((w) => `${p.t} ${p.d} ${tagsOf(p).join(" ")} ${p.ct}`.toLowerCase().includes(w)));
    return { hits, words };
  }
  const hl = (t, words) => {
    let s = esc(t);
    words.forEach((w) => { s = s.replace(new RegExp("(" + esc(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>"); });
    return s;
  };
  const thumb = (p) => p.i ? `<span class="th"><img src="${esc(p.i)}" alt="" loading="lazy"></span>` : `<span class="th cover art-${esc(p.c)}"></span>`;
  const postRow = (p, words, i) => `<a class="res ${i === sel ? "on" : ""}" role="option" aria-selected="${i === sel}" data-i="${i}" href="/p/${p.s}/">${thumb(p)}<span><b>${hl(p.t, words)}</b>` +
    `<small>${esc(p.ct)}${p.o ? " · " + esc(p.o) : ""}${(p.g || []).length ? " · #" + p.g.map(esc).join(" #") : ""} · ${fmtDate(p.date)} · ${p.m} min</small></span><span class="act">↵ open</span></a>`;
  function addToken(s) {
    tokens.push({ kind: s.kind, value: s.value, label: s.label });
    const { start } = lastWord();
    q.value = q.value.slice(0, start).trimEnd() + (q.value.slice(0, start).trim() ? " " : "");
    sel = 0; armed = false; render(); q.focus();
  }
  function render() {
    if (!sheet) return;
    sheet.classList.toggle("has", !!q.value || tokens.length > 0);
    toksEl.innerHTML = tokens.map((t, i) => `<span class="tok ${t.kind} ${armed && i === tokens.length - 1 ? "armed" : ""}">${t.kind === "topic" ? catOf(t.value).ic + esc(t.label) : "# " + esc(t.label)}` +
      `<button type="button" data-rm="${i}" aria-label="Remove the filter ${esc(t.label)}">✕</button></span>`).join("");
    q.placeholder = tokens.length ? "Add words or filters…" : "Search posts · # for tags · in: for topics";
    if (!index || !index.length) { results.innerHTML = `<div class="none">No posts yet.</div>`; items = []; prevEl.innerHTML = ""; hintEl.innerHTML = ""; return; }
    let html = "", i = 0;
    items = [];
    if (!q.value.trim() && !tokens.length) {
      // before you type: every topic, the most used tags, the latest posts
      html += `<div class="s-lbl">Topics</div><div class="s-pills">` + CATS.map((c) => { const n = index.filter((p) => p.c === c.k).length;
        return `<button type="button" class="s-pill ${n ? "" : "off"}" data-topic="${esc(c.k)}" ${n ? "" : 'disabled aria-disabled="true"'}>${c.ic}${esc(c.t)}<span class="n">${n || "soon"}</span></button>`; }).join("") + "</div>";
      if (TAGS.length) html += `<div class="s-lbl">Tags</div><div class="s-pills">` + TAGS.slice(0, 8).map((x) => `<button type="button" class="s-pill tag" data-tag="${esc(x.t)}"># ${esc(x.t)}<span class="n">${x.n}</span></button>`).join("") + "</div>";
      const latest = index.slice(0, 4);
      html += `<div class="s-lbl">Latest</div>` + latest.map((p) => { items.push({ p }); return postRow(p, [], i++); }).join("");
    } else {
      const sugs = suggestions(), { hits, words } = matches(), { word } = lastWord();
      if (sugs.length) html += `<div class="s-lbl">Filters<em>Tab adds the first</em></div>` + sugs.map((s) => { items.push({ s });
        return `<div class="res sug ${i === sel ? "on" : ""}" role="option" aria-selected="${i === sel}" data-i="${i++}"><span class="ico">${s.kind === "topic" ? catOf(s.value).ic : "#"}</span>` +
          `<span><b>${s.kind === "tag" ? "# " : ""}${hl(s.label, word ? [word] : [])}</b><small>${s.kind === "topic" ? "topic" : "tag"} · ${s.n} post${s.n === 1 ? "" : "s"}</small></span><span class="act">↵ filter</span></div>`; }).join("");
      html += `<div class="s-lbl">Posts<em>${hits.length}</em></div>`;
      html += hits.length ? hits.map((p) => { items.push({ p }); return postRow(p, words, i++); }).join("")
        : `<div class="none">Nothing matches${q.value.trim() ? " “" + esc(q.value.trim()) + "”" : ""}${tokens.length ? " with these filters" : ""}. ${tokens.length ? "Remove a filter (✕, or Backspace twice)" : "Try fewer words"}.</div>`;
    }
    sel = Math.min(sel, Math.max(0, items.length - 1));
    results.innerHTML = html;
    paintSide();
  }
  // the highlight, the key hint and the preview follow the selected row (without rebuilding the list)
  function paintSide() {
    $$(".res", results).forEach((x) => { const on = +x.dataset.i === sel; x.classList.toggle("on", on); x.setAttribute("aria-selected", String(on)); });
    const it = items[sel];
    hintEl.innerHTML = `<span>↑ ↓ move</span><span>↵ ${it && it.s ? "add filter" : "open"}</span>${tokens.length ? "<span>⌫ remove filter</span>" : ""}<span>esc ${q.value ? "clear" : "close"}</span>`;
    const p = it && it.p;
    prevEl.innerHTML = p ? `<div class="pv-cov">${p.i ? `<img src="${esc(p.i)}" alt="">` : `<span class="cover art-${esc(p.c)}" style="display:block;height:100%"></span>`}</div>` +
      `<small>${esc(p.ct)} · ${fmtDate(p.date)} · ${p.m} min</small><h4>${esc(p.t)}</h4><p>${esc(p.d)}</p>` +
      `<div class="pv-tags">${tagsOf(p).map((t) => `<button type="button" class="s-pill tag" data-tag="${esc(t)}"># ${esc(t)}</button>`).join("")}</div><a class="pv-go" href="/p/${p.s}/">Read the post ↵</a>`
      : `<div class="pv-empty">${it && it.s ? "Enter adds this filter" : "Nothing to preview"}</div>`;
    const on = $(".res.on", results);
    on && on.scrollIntoView({ block: "nearest" });
  }
  if (sheet) {
    $("#open-search").addEventListener("click", () => openSearch());
    scrim.addEventListener("click", closeSearch);
    $("#qfield").addEventListener("click", (e) => { if (!e.target.closest("button")) q.focus(); });
    $("#q-clear").addEventListener("click", (e) => { e.preventDefault(); q.value = ""; tokens = []; sel = 0; armed = false; render(); q.focus(); });
    q.addEventListener("input", () => {
      armed = false; sel = 0;
      // "#tag " or "in:topic " typed with a space becomes a filter at once
      const m = /(^|\s)(#|in:)(\S+)\s$/i.exec(q.value);
      if (m && index) {
        const w = m[3].toLowerCase();
        const hit = m[2] === "#" ? TAGS.find((x) => x.t.toLowerCase() === w) : CATS.find((c) => c.k === w || c.t.toLowerCase().split(" ")[0] === w);
        if (hit && !tokens.some((t) => t.value === (hit.t || hit.k))) {
          q.value = q.value.slice(0, m.index + m[1].length);
          tokens.push(m[2] === "#" ? { kind: "tag", value: hit.t, label: hit.t } : { kind: "topic", value: hit.k, label: hit.t });
        }
      }
      render();
    });
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); paintSide(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(sel - 1, 0); paintSide(); }
      else if (e.key === "Tab" && !e.shiftKey && index && suggestions().length) { e.preventDefault(); addToken(suggestions()[0]); }
      else if (e.key === "Enter") { e.preventDefault(); const it = items[sel]; if (!it) return; if (it.s) addToken(it.s); else go(new URL(`/p/${it.p.s}/`, location.href)); }
      else if (e.key === "Backspace" && !q.value && tokens.length) { e.preventDefault(); if (armed) { tokens.pop(); armed = false; } else armed = true; render(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (q.value) { q.value = ""; sel = 0; render(); } else closeSearch(); }
    });
    sheet.addEventListener("click", (e) => {
      const rm = e.target.closest("[data-rm]");
      if (rm) { e.preventDefault(); tokens.splice(+rm.dataset.rm, 1); armed = false; sel = 0; render(); q.focus(); return; }
      const tp = e.target.closest("[data-topic]");
      if (tp) { addToken({ kind: "topic", value: tp.dataset.topic, label: catOf(tp.dataset.topic).t }); return; }
      const tg = e.target.closest("[data-tag]");
      if (tg) { if (!tokens.some((t) => t.kind === "tag" && t.value === tg.dataset.tag)) addToken({ kind: "tag", value: tg.dataset.tag, label: tg.dataset.tag }); return; }
      const sg = e.target.closest(".res.sug");
      if (sg) { const it = items[+sg.dataset.i]; it && it.s && addToken(it.s); }
    });
    results.addEventListener("mousemove", (e) => {   // the pointer highlights a row (and its preview) as the arrows do
      const r = e.target.closest(".res"); if (!r) return;
      const i = +r.dataset.i; if (i !== sel) { sel = i; paintSide(); }
    });
    sheet.addEventListener("keydown", (e) => {   // keep Tab inside the sheet (when it isn't adding a filter)
      if (e.key !== "Tab" || e.defaultPrevented) return;
      const f = $$("input,button:not([disabled]),a[href]", sheet).filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    });
  }

  /* ── where you were: back from the portfolio (or anywhere) lands where you were ── */
  const scrollKey = (path) => "vm-scroll:" + path;
  const saveScroll = () => { try { sessionStorage.setItem(scrollKey(location.pathname), String(Math.round(scrollY))); } catch { /* */ } };
  addEventListener("pagehide", saveScroll);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveScroll(); });
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  function restoreTo(y) {
    // Wait for fonts so the page has its full height, then go back to the same place.
    const go = () => scrollTo({ top: y, behavior: "instant" });
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(() => frame(go));
  }
  addEventListener("pageshow", (e) => { if (e.persisted) { html.classList.add("ready"); html.classList.remove("leaving", "arriving"); setOn(navItemFor(location.pathname)); } });
  const READ_KEY = "vm-reading";
  let lastSave = 0;

  /* ── one page's parts: mounted into #main, and taken down (every listener with it) before the next page ── */
  function mount(how) {
    const ac = new AbortController(), signal = ac.signal, on = { signal };
    page = { ac, likeBtn: $("#like"), sortState: "newest", applySort: () => {}, io: null };

    // reveal as you scroll
    page.io = "IntersectionObserver" in window && !reduce
      ? new IntersectionObserver((es) => es.forEach((e, i) => {
          if (e.isIntersecting) { setTimeout(() => e.target.classList.add("in"), (i % 6) * 70); page.io.unobserve(e.target); }
        }), { threshold: 0.06, rootMargin: "0px 0px -4% 0px" })
      : null;
    $$(".reveal", main).forEach((el) => (page.io ? page.io.observe(el) : el.classList.add("in")));
    depth($$(".lit", main), signal);

    // the like button: the red blooms out from where you clicked (from the middle for the keyboard), then fades
    const likeBtn = page.likeBtn;
    if (likeBtn) {
      likeBtn.addEventListener("click", (e) => {
        const r = $(".in", likeBtn).getBoundingClientRect(), mouse = e.detail > 0;
        likeBtn.style.setProperty("--cx", mouse ? e.clientX - r.left + "px" : "50%");
        likeBtn.style.setProperty("--cy", mouse ? e.clientY - r.top + "px" : "50%");
        const willLike = !likeBtn.classList.contains("liked");
        likeBtn.classList.remove("pop");
        if (willLike && !reduce) { void likeBtn.offsetWidth; likeBtn.classList.add("pop"); }
        toggleLike();
      }, on);
      paintLikeButton();
    }
    const fab = $("#dock");
    if (fab) glide(fab, $$(".sp", fab), { pill: (sp) => $(".in", sp), colour: (sp) => getComputedStyle(sp).getPropertyValue("--b").trim() || "#f4f4f2", skip: (sp) => sp.matches(".top:not(.show)") });

    // sort (lists hold every post, so sorting happens here)
    const SORTS = { newest: "Newest", oldest: "Oldest", liked: "Most liked", az: "Title A–Z", za: "Title Z–A" };
    const list = $("#list", main);
    page.sortState = sessionStorage.getItem("vm-sort:" + location.pathname) || "newest";
    if (page.sortState === "liked" && !API) page.sortState = "newest";
    page.applySort = () => {
      if (!list) return;
      const cards = $$(".card", list);
      const by = {
        newest: (a, b) => b.dataset.date.localeCompare(a.dataset.date),
        oldest: (a, b) => a.dataset.date.localeCompare(b.dataset.date),
        liked: (a, b) => (counts[b.dataset.slug] || 0) - (counts[a.dataset.slug] || 0),
        az: (a, b) => a.dataset.title.localeCompare(b.dataset.title),
        za: (a, b) => b.dataset.title.localeCompare(a.dataset.title),
      }[page.sortState];
      cards.sort((a, b) => by(a, b) || b.dataset.date.localeCompare(a.dataset.date) || a.dataset.slug.localeCompare(b.dataset.slug));
      // FLIP: every card glides from where it was to its new place (the same in every browser)
      const before = new Map(cards.map((c) => [c, c.getBoundingClientRect()]));
      cards.forEach((c) => { c.classList.add("in"); list.appendChild(c); });
      if (reduce) return;
      cards.forEach((c) => {
        const a = before.get(c), b = c.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
        if (!dx && !dy) return;
        c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: 900, easing: "cubic-bezier(.65,0,.35,1)" });
      });
    };
    $$(".sortbtn", main).forEach((wrap) => {
      const btn = $("button", wrap), menu = $(".menu", wrap);
      const opts = Object.entries(SORTS).filter(([k]) => k !== "liked" || API);
      const paint = () => {
        $("b", btn).textContent = SORTS[page.sortState];
        menu.innerHTML = opts.map(([k, v]) => `<button type="button" role="menuitemradio" aria-checked="${k === page.sortState}" data-k="${k}" class="${k === page.sortState ? "on" : ""}">${v}${k === page.sortState ? " ✓" : ""}</button>`).join("");
        $$("button", menu).forEach((b) => b.addEventListener("click", () => {
          page.sortState = b.dataset.k;
          sessionStorage.setItem("vm-sort:" + location.pathname, page.sortState);
          close(); paint(); page.applySort();
        }));
      };
      const close = () => { menu.classList.remove("on"); btn.setAttribute("aria-expanded", "false"); };
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = !menu.classList.contains("on");
        menu.classList.toggle("on", open);
        btn.setAttribute("aria-expanded", String(open));
        if (open) { const cur = $("button.on", menu) || $("button", menu); cur && cur.focus(); }
      }, on);
      menu.addEventListener("keydown", (e) => {
        const items = $$("button", menu), i = items.indexOf(document.activeElement);
        if (e.key === "ArrowDown" || e.key === "j") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
        if (e.key === "ArrowUp" || e.key === "k") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
        if (e.key === "Escape") { close(); btn.focus(); }
      }, on);
      addEventListener("click", close, on);
      paint();
    });
    if (page.sortState !== "newest") page.applySort();

    // reading: where you are (the contents marker), copy, share
    const post = $("article.post", main), prose = $("#prose", main);
    const progress = () => {
      if (!prose) return 0;
      const r = prose.getBoundingClientRect();
      return Math.min(1, Math.max(0, (innerHeight * 0.35 - r.top) / r.height));
    };
    const saveReading = (p, now = false) => {
      if (!post || (!now && Date.now() - lastSave < 800)) return;
      lastSave = Date.now();
      const all = store.get(READ_KEY, {});
      const slug = post.dataset.slug;
      if (p > 0.96) delete all[slug];               // finished: nothing to resume
      else if (p > 0.03) all[slug] = { p: +p.toFixed(3), y: Math.round(scrollY), t: post.dataset.title, at: Date.now() };
      const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 30);
      store.set(READ_KEY, Object.fromEntries(keep));
    };
    // leaving the post (another page here, a link out, closing the tab) keeps your place at once
    if (prose) {
      page.leave = () => saveReading(progress(), true);
      addEventListener("pagehide", page.leave, on);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") page.leave(); }, on);
    }
    if (prose) {
      const heads = $$("h2", prose), toc = $$(".toc a", main), mark = $(".toc-mark", main), top = $("#to-top", main);
      let ticking = false;
      const onScroll = () => {
        ticking = false;
        if (html.classList.contains("leaving")) return;
        const p = progress();   // through the post's text: what Resume keeps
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
      addEventListener("scroll", () => { if (!ticking) { ticking = true; frame(onScroll); } }, { passive: true, signal });
      addEventListener("resize", () => frame(onScroll), { passive: true, signal });
      frame(onScroll);
      toc.forEach((a) => a.addEventListener("click", (e) => {
        e.preventDefault();
        const h = document.getElementById(a.dataset.h);
        glideToEl(h, 28);
        history.replaceState(history.state, "", "#" + a.dataset.h);
      }, on));
      $$("pre .copy", prose).forEach((b) => b.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText($("code", b.parentNode).innerText); toast("Code copied"); }
        catch { toast("Couldn't copy: select the code instead"); }
      }, on));
      setTimeout(() => { const d = $("#dock", main); d && d.classList.add("on"); }, 500);
    }
    const copyLink = async () => {
      try { await navigator.clipboard.writeText(location.origin + location.pathname); toast("Link copied"); }
      catch { toast("Couldn't copy the link"); }
    };
    // one Share button: the system's share sheet where there is one (phones, Safari, Chrome and Edge on Windows and
    // macOS), and the link copied everywhere else (Firefox and Zen on the desktop)
    $("#share", main) && $("#share", main).addEventListener("click", async () => {
      const data = { title: document.title, url: location.origin + location.pathname };
      if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
        try { await navigator.share(data); } catch (e) { if (e && e.name !== "AbortError") copyLink(); }
      } else copyLink();
    }, on);
    $("#to-top", main) && $("#to-top", main).addEventListener("click", () => glideTo(0), on);
    $$(".cats .chip[data-tag], .cats .chip[data-topic]", main).forEach((b) => b.addEventListener("click", () =>
      openSearch({ topic: b.dataset.topic, tag: b.dataset.tag }), on));
    $$('a[href^="http"]', main).forEach((a) => a.addEventListener("click", saveScroll, on));

    // a later visit offers to pick up a half-read post
    if (post && how === "navigate" && !location.hash) {
      const r = store.get(READ_KEY, {})[post.dataset.slug];
      if (r && r.p > 0.05 && r.p < 0.96) {
        // reading on your own answers it: a scroll before it shows means no offer, and a scroll while it shows puts it away
        let read = false;
        const own = () => { read = true; if (toastEl && toastEl.dataset.kind === "resume") hideToast(); };
        ["wheel", "touchmove", "keydown"].forEach((ev) => addEventListener(ev, own, { ...on, once: true, passive: true }));
        const t = setTimeout(() => !read && toast(`Pick up where you left off · ${Math.round(r.p * 100)}%`, [
          { label: "Resume", primary: true, run: () => {
            const top = prose.getBoundingClientRect().top + scrollY - innerHeight * 0.35 + r.p * prose.offsetHeight;
            glideTo(Math.max(0, top));
          } },
          { label: "Start over", run: () => { const all = store.get(READ_KEY, {}); delete all[post.dataset.slug]; store.set(READ_KEY, all); } },
        ], 9000, "resume"), 900);
        signal.addEventListener("abort", () => clearTimeout(t));
      }
    }
    loadCounts();
  }
  function unmount() {
    page.ac.abort();
    page.io && page.io.disconnect();
  }

  /* ── moving between pages, without reloading: the pill travels to where you're going while the page drifts away,
     the next page (fetched meanwhile, usually already warm from hovering its link) takes its place, and rises in.
     Standard fetch + history in every browser; if anything goes wrong, it simply loads the page. ── */
  const pages = new Map();
  const getPage = (href) => {
    const key = href.split("#")[0];
    if (!pages.has(key)) pages.set(key, fetch(key, { credentials: "same-origin" }).then((r) => {
      if (!r.ok || !/text\/html/.test(r.headers.get("content-type") || "")) throw new Error(String(r.status));
      return r.text();
    }).catch((e) => { pages.delete(key); throw e; }));
    return pages.get(key);
  };
  const ours = (a) => {
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || /\.(xml|json|svg|png|jpe?g|webp|pdf|txt)$/i.test(url.pathname)) return null;
    return url;
  };
  const syncHead = (doc) => {
    document.title = doc.title;
    for (const sel of ['meta[name="description"]', 'link[rel="canonical"]', 'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[property="og:url"]', 'meta[property="og:image"]', 'meta[name="twitter:image"]']) {
      const a = $(sel), b = doc.querySelector(sel);
      if (a && b) a.replaceWith(b.cloneNode(true)); else if (a) a.remove(); else if (b) document.head.append(b.cloneNode(true));
    }
    $$('script[type="application/ld+json"]', document.head).forEach((s) => s.remove());
    doc.querySelectorAll('head script[type="application/ld+json"]').forEach((s) => document.head.append(s.cloneNode(true)));
  };
  let trip = 0, shown = location.pathname;
  async function go(url, { push = true, back = false } = {}) {
    const me = ++trip;   // a newer click (or Back) takes over this one
    if (location.pathname === shown) saveScroll();
    const item = navItemFor(url.pathname), was = onItem();
    if (item && item !== was) setOn(item);   // the pill sets off at once
    hideToast();
    if (sheet && sheet.classList.contains("on")) closeSearch();
    if (!reduce) html.classList.add("leaving");
    let text;
    try { [text] = await Promise.all([getPage(url.href), wait(reduce ? 0 : 600)]); }
    catch { if (me === trip) location.href = url.href; return; }
    if (me !== trip) return;   // you chose somewhere else meanwhile
    const doc = new DOMParser().parseFromString(text, "text/html"), next = doc.getElementById("main");
    if (!next) { location.href = url.href; return; }
    page.leave && page.leave();   // keep your place in the post you're leaving
    unmount(); stopGlide();
    if (push) history.pushState({ vm: 1 }, "", url.href);
    shown = url.pathname;
    syncHead(doc);
    document.body.className = doc.body.className;
    const nextOn = doc.querySelector("nav.dock .tabs a.on, nav.dock .mark.on");
    setOn(nextOn ? navItemFor(new URL(nextOn.getAttribute("href"), location.href).pathname) : null);
    // the new content arrives just below, softened, and rises into place
    html.classList.remove("ready");
    if (!reduce) html.classList.add("arriving");
    html.classList.remove("leaving");
    main.innerHTML = next.innerHTML;
    const y = back ? +(sessionStorage.getItem(scrollKey(url.pathname)) || 0) : 0;
    const target = url.hash && document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (target) target.scrollIntoView(); else scrollTo({ top: y, behavior: "instant" });
    mount(back ? "back_forward" : "navigate");
    main.focus({ preventScroll: true });   // screen readers hear the new page
    void main.offsetWidth;
    frame(() => { html.classList.remove("arriving"); play(); });
  }
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const url = ours(a);
    if (!url) return;
    if (url.pathname === location.pathname && url.search === location.search) { if (!url.hash) e.preventDefault(); return; }   // already here
    e.preventDefault();
    go(url);
  });
  // warm the next page while the pointer rests on its link (or the finger touches it)
  const warm = (e) => { const url = ours(e.target.closest && e.target.closest("a[href]")); if (url && url.pathname !== location.pathname) getPage(url.href).catch(() => {}); };
  document.addEventListener("pointerover", warm, { passive: true });
  document.addEventListener("touchstart", warm, { passive: true });
  addEventListener("popstate", () => {
    if (location.pathname !== shown) go(new URL(location.href), { push: false, back: true });
    else if (html.classList.contains("leaving")) { trip++; html.classList.remove("leaving"); setOn(navItemFor(shown)); }   // Back mid-trip: stay here
  });   // a #section on the same page is the browser's

  /* ── the feed: a feed is for a reader app (Feedly, NetNewsWire…), not a page to read, so the RSS button copies its
     address and says how to use it, instead of opening raw XML ── */
  $$('a[href$="/feed.xml"]').forEach((a) => a.addEventListener("click", async (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault();
    const url = new URL(a.getAttribute("href"), location.href).href;
    try { await navigator.clipboard.writeText(url); toast("Feed link copied · paste it into your feed reader", [], 3200); }
    catch { toast("Feed: " + url, [], 6000); }
  }));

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
    if (e.key === "l" && page.likeBtn) toggleLike();
  });

  /* ── the first page ── */
  const navType = (performance.getEntriesByType("navigation")[0] || {}).type || "navigate";
  history.replaceState({ vm: 1 }, "");
  mount(navType);
  const savedY = +(sessionStorage.getItem(scrollKey(location.pathname)) || 0);
  if ((navType === "back_forward" || navType === "reload") && savedY > 0 && !location.hash) restoreTo(savedY);
})();
