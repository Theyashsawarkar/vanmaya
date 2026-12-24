// A walk through the built site in a headless browser: going back from the portfolio, resuming, likes, search, sort.
// BROWSER=chromium (default) | firefox | webkit: the same walk in each engine, so the site behaves alike everywhere
// (the CI runs it on Linux, macOS and Windows; .github/workflows/browsers.yml).
// Needs playwright-core in PW_DIR (default ~/.cache/vanmaya: npm i --prefix ~/.cache/vanmaya playwright-core) and a site served at BASE (default http://127.0.0.1:8765)
// with tests/fixtures/posts, and any page at AWAY standing in for the portfolio. scripts/test-browser.sh does all that.
import { createRequire } from "node:module";
import os from "node:os";
import fs from "node:fs";

const pw = createRequire((process.env.PW_DIR || os.homedir() + "/.cache/vanmaya") + "/")("playwright-core");
const ENGINE = process.env.BROWSER || "chromium";

const B = process.env.BASE || "http://127.0.0.1:8765";
const AWAY = process.env.AWAY || "http://127.0.0.1:8766/";
const local = process.env.CHROMIUM || (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
const browser = ENGINE === "chromium" ? await pw.chromium.launch({ executablePath: local, args: ["--disable-gpu"] }) : await pw[ENGINE].launch();
console.log("engine " + ENGINE + " " + browser.version());
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
let failed = 0;
page.on("pageerror", (e) => errors.push(e.message));
page.on("response", (r) => r.status() >= 400 && !r.url().includes("draft-one") && errors.push(r.status() + " " + r.url()));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
const ok = (c, msg) => { console.log((c ? "PASS " : "FAIL ") + msg); if (!c) failed++; };

// back from the portfolio lands where you were
await page.goto(B + "/p/never-post-twice/");
await page.evaluate(() => scrollTo(0, 900));
await page.waitForTimeout(300);
await page.goto(AWAY);
await page.goBack();
await page.waitForTimeout(800);
const y = await page.evaluate(() => scrollY);
ok(Math.abs(y - 900) < 40, `back from the portfolio restores the scroll (${y})`);

// every "Yash Sawarkar" goes to the portfolio
const hrefs = await page.$$eval("a", (as) => as.filter((a) => /Yash Sawarkar/.test(a.textContent + " " + (a.getAttribute("aria-label") || ""))).map((a) => a.href));
ok(hrefs.length >= 2 && hrefs.every((h) => h === "https://theyashsawarkar.dev/"), `the name links to the portfolio (${hrefs.length} links)`);

// a later visit offers to resume
await page.evaluate(() => scrollTo(0, document.body.scrollHeight * 0.4));
await page.waitForTimeout(1200);
await page.evaluate(() => scrollBy(0, 5));
await page.waitForTimeout(900);
await page.goto(B + "/");
await page.waitForTimeout(500);
ok(!(await page.$("#resume, .resume")), "home has no Continue reading bar");
await page.goto(B + "/p/never-post-twice/");
await page.waitForTimeout(1500);
ok(/Pick up where you left off/.test(await page.textContent("#toast")), "the post offers Resume");
await page.click("#toast button.primary");
await page.waitForFunction(() => scrollY > 300, null, { timeout: 5000 }).catch(() => {});
await page.waitForTimeout(2500);   // let the glide (up to 2.2 s) settle
ok(await page.evaluate(() => scrollY) > 300, "Resume scrolls to where you were");

// the contents marker and back to the top follow the reading
ok(await page.evaluate(() => document.querySelector(".toc-mark")?.classList.contains("on")), "the contents marker sits on the section you're in");
ok(await page.evaluate(() => document.querySelector("#to-top").classList.contains("show")), "back to the top shows once you've scrolled");
ok(await page.evaluate(() => [...document.querySelectorAll(".toc a")].every((a) => !/^\p{Extended_Pictographic}/u.test(a.textContent))), "the contents list has no emoji");
// back to the top, and stay there (a smooth scroll still under way could pull the page down again)
await page.waitForFunction(() => { scrollTo({ top: 0, behavior: "instant" }); return scrollY === 0; }, null, { timeout: 4000, polling: 200 }).catch(() => {});
await page.waitForTimeout(400);
ok(await page.evaluate(() => !document.querySelector("#to-top").classList.contains("show")), "back to the top hides at the top");
ok(await page.evaluate(() => !document.querySelector("#progress, .progress")), "no reading bar at the top (the contents marker shows where you are)");
// the contents marker keeps pace with the reading: going down the page it only ever moves down the list (or grows),
// never back, and it reaches the last section at the end; also after the window changes size
async function markerFollows(label) {
  const seen = [];
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); await page.waitForTimeout(500);   // start from the top, settled
  for (const f of [0.1, 0.3, 0.5, 0.7, 0.9, 1]) {
    await page.evaluate((f) => scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * f, behavior: "instant" }), f);
    await page.waitForTimeout(450);
    seen.push(await page.evaluate(() => { const m = document.querySelector(".toc-mark"); return m && m.classList.contains("on") ? parseFloat(m.style.top) + parseFloat(m.style.height) : -1; }));
  }
  const last = await page.evaluate(() => { const a = [...document.querySelectorAll(".toc a")].at(-1); return a ? a.offsetTop + a.offsetHeight : 0; });
  const steady = seen.every((v, i) => i === 0 || v >= seen[i - 1] - 0.5);
  ok(steady && seen.at(-1) >= last - 12, `the contents marker keeps pace with the reading (${label}) ${JSON.stringify(seen)} → ${last}`);
}
await markerFollows("desktop");
const size = page.viewportSize();
await page.setViewportSize({ width: 1100, height: 700 });
await page.waitForTimeout(300);
await markerFollows("after resizing");
await page.setViewportSize(size);
await page.waitForTimeout(300);
await page.evaluate(() => scrollTo(0, 600));
await page.waitForTimeout(300);
await page.evaluate(() => scrollTo(0, 600));
await page.waitForTimeout(400);

// like, without the likes API: kept in this browser
await page.click("#like");
ok((await page.getAttribute("#like", "aria-pressed")) === "true", "Like turns on");
ok(/^Liked/.test(await page.textContent("#like .label")), "the like button says Liked");
// the liked button looks like every other sphere: same glass and rim, only the heart is red
await page.waitForTimeout(1800);
const same = await page.evaluate(() => { const a = getComputedStyle(document.querySelector("#like .in")), b = getComputedStyle(document.querySelector("#share .in"));
  return { bg: a.backgroundImage === b.backgroundImage && a.backgroundColor === b.backgroundColor, rim: a.borderTopColor === b.borderTopColor,
    heart: getComputedStyle(document.querySelector("#like .heart .fill")).color }; });
ok(same.bg && same.rim, "the liked button has the same glass as the others " + JSON.stringify(same));
await page.keyboard.press("l");
ok((await page.getAttribute("#like", "aria-pressed")) === "false", "l turns it off");

// search: before typing it offers every topic, tags and the latest posts; words in any order, any case; an empty
// state that names the search; filters as chips (Tab, Enter on a suggestion, "#tag " with a space, Backspace twice)
await page.goto(B + "/");
await page.keyboard.press("/");
await page.waitForTimeout(500);
const idle = await page.evaluate(() => ({ topics: document.querySelectorAll("#results [data-topic]").length, cats: (window.VM.cats || []).length,
  tags: document.querySelectorAll("#results .s-pill.tag").length, latest: document.querySelectorAll("#results .res:not(.sug)").length }));
ok(idle.topics === idle.cats && idle.cats >= 5 && idle.tags > 0 && idle.latest > 0, "search opens with every topic, tags and the latest posts " + JSON.stringify(idle));
await page.keyboard.type("browser SAFELY");
await page.waitForTimeout(200);
ok((await page.$$("#results .res:not(.sug)")).length === 1, "search: any case, words in any order");
await page.keyboard.type(" zzz");
await page.waitForTimeout(100);
ok(/Nothing matches/.test(await page.textContent("#results")), "search: the empty state names the search");
await page.keyboard.press("Escape");
await page.waitForTimeout(100);
ok(await page.isVisible("#sheet.on") && (await page.inputValue("#q")) === "", "Esc first clears the words");
// filters: "kī" suggests the tool Kīrti; Tab makes it a chip; posts narrow to it
await page.keyboard.type("Kī");
await page.waitForTimeout(150);
const sug = await page.$$eval("#results .res.sug b", (b) => b.map((x) => x.textContent));
await page.keyboard.press("Tab");
await page.waitForTimeout(200);
const afterTab = await page.evaluate(() => ({ chips: [...document.querySelectorAll("#qtoks .tok")].map((t) => t.textContent.replace("✕", "").trim()), text: document.querySelector("#q").value,
  posts: [...document.querySelectorAll("#results .res:not(.sug) small")].map((x) => x.textContent) }));
ok(sug.some((x) => /Kīrti/.test(x)) && afterTab.chips.length === 1 && /Kīrti/.test(afterTab.chips[0]) && afterTab.text === "" && afterTab.posts.length >= 1 && afterTab.posts.every((x) => /Kīrti/.test(x)),
  "a matching tag is suggested and Tab makes it a filter " + JSON.stringify({ sug, ...afterTab }));
// "#reliability " typed with a space becomes a filter at once; Backspace twice removes the last filter
await page.keyboard.type("#reliability ");
await page.waitForTimeout(200);
const two = await page.$$eval("#qtoks .tok", (t) => t.length);
await page.keyboard.press("Backspace"); await page.waitForTimeout(100);
const armed = await page.$$eval("#qtoks .tok.armed", (t) => t.length);
await page.keyboard.press("Backspace"); await page.waitForTimeout(150);
const one = await page.$$eval("#qtoks .tok", (t) => t.length);
ok(two === 2 && armed === 1 && one === 1, "#tag with a space adds a filter; Backspace twice removes it " + JSON.stringify({ two, armed, one }));
// in: lists the topics; Enter on the highlighted suggestion adds it
await page.keyboard.type("in:");
await page.waitForTimeout(150);
const tops = await page.$$eval("#results .res.sug", (r) => r.length);
await page.keyboard.press("Enter"); await page.waitForTimeout(200);
const withTopic = await page.$$eval("#qtoks .tok.topic", (t) => t.length);
ok(tops >= 5 && withTopic === 1, "in: lists every topic and Enter adds the highlighted one " + JSON.stringify({ tops, withTopic }));
await page.click("#q-clear"); await page.waitForTimeout(150);
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
ok(!(await page.isVisible("#sheet.on")), "Esc on an empty field closes search");

// sort (scroll to it first and let its section finish revealing, so the button isn't moving when clicked)
await page.locator(".sortbtn > button").scrollIntoViewIfNeeded();
await page.waitForTimeout(1500);
await page.click(".sortbtn > button");
await page.click(".menu button[data-k=az]");
await page.waitForFunction(() => { const t = [...document.querySelectorAll("#list .card")].map((c) => c.dataset.title); return JSON.stringify(t) === JSON.stringify([...t].sort((a, b) => a.localeCompare(b))); }, null, { timeout: 3000 }).catch(() => {});
const titles = await page.$$eval("#list .card", (cs) => cs.map((c) => c.dataset.title));
ok(JSON.stringify(titles) === JSON.stringify([...titles].sort((a, b) => a.localeCompare(b))), "sort A–Z " + JSON.stringify(titles) + " " + page.url());
ok(!(await page.$(".menu button[data-k=liked]")), "no Most liked without the likes API");

// every button's name opens slow in, slow out (a symmetric curve, about a second) to its whole width
await page.goto(B + "/");
await page.mouse.move(5, 5);
const gh = page.locator(".fl.gh");
await gh.scrollIntoViewIfNeeded();
await page.waitForTimeout(1200);
await gh.hover();
const anim = await page.$eval(".fl.gh .lb", (el) => el.getAnimations().map((x) => ({ p: x.transitionProperty, e: x.effect.getComputedTiming().easing, d: x.effect.getComputedTiming().duration })));
const grow = anim.find((x) => x.p === "grid-template-columns");
const bez = grow && (grow.e.match(/cubic-bezier\(([^)]+)\)/) || [])[1]?.split(",").map(Number);
ok(bez && Math.abs(bez[0] + bez[2] - 1) < .01 && Math.abs(bez[1] + bez[3] - 1) < .01 && bez[0] > .4 && grow.d >= 900,
  "the name eases in and out, the same on both sides " + JSON.stringify(grow));
await page.waitForFunction(() => { const t = document.querySelector(".fl.gh .t"); return t.clientWidth > 30 && t.scrollWidth <= t.clientWidth + 1; }, null, { timeout: 3000 }).catch(() => {});
ok(await page.$eval(".fl.gh .t", (t) => t.clientWidth > 30 && t.scrollWidth <= t.clientWidth + 1), "the footer name opens to its whole width");
for (const [url, sel] of [[B + "/p/never-post-twice/", "#share"], [B + "/p/never-post-twice/", "#like"]]) {
  await page.goto(url);
  await page.mouse.move(5, 5);
  await page.evaluate(() => scrollTo(0, 600));
  await page.waitForTimeout(1500);
  await page.hover(sel);
  await page.waitForTimeout(1400);
  ok(await page.$eval(sel + " .t", (t) => t.clientWidth > 25 && t.scrollWidth <= t.clientWidth + 1), "the post's " + sel + " shows its whole name");
}
// the lens glides to the button you point at, fits its pill exactly, takes its colour; the icon stays right, the name opens to its left
await page.hover("#share");
await page.waitForFunction(() => { const l = document.querySelector("#dock .glide-lens"), i = document.querySelector("#share .in");
  return Math.abs(l.getBoundingClientRect().width - i.offsetWidth) < 1 && Math.abs(l.getBoundingClientRect().top - i.getBoundingClientRect().top) < 1; }, null, { timeout: 4000 }).catch(() => {});
const fit = await page.evaluate(() => { const l = document.querySelector("#dock .glide-lens").getBoundingClientRect(), i = document.querySelector("#share .in").getBoundingClientRect(),
  ic = document.querySelector("#share .ic").getBoundingClientRect(), t = document.querySelector("#share .t").getBoundingClientRect();
  return { dw: Math.round(Math.abs(l.width - i.width)), dy: Math.round(Math.abs(l.top - i.top)), lc: getComputedStyle(document.querySelector("#dock .glide-lens")).getPropertyValue("--lc"), iconRight: ic.left >= t.right - 1, square: [...document.querySelectorAll("#dock, nav.dock")].some((e) => getComputedStyle(e, "::after").content !== "none" && getComputedStyle(e, "::after").borderRadius === "0px") }; });
ok(fit.dw <= 1 && fit.dy <= 1, "the lens fits the button it's on " + JSON.stringify(fit));
ok(/147, 196, 255|93c4ff/i.test(fit.lc) || /oklch/.test(fit.lc), "the lens takes the button's colour " + fit.lc);
ok(fit.iconRight, "the icon stays on the right and the name opens to its left");
ok(!fit.square, "no square rim is drawn around the buttons");
// the nav is the portfolio's dock, at the bottom, and has no browser tooltips
const dockBox = await page.evaluate(() => { const r = document.querySelector("nav.dock").getBoundingClientRect(); return { bottom: Math.round(innerHeight - r.bottom), tips: document.querySelectorAll("nav [title]").length }; });
ok(dockBox.bottom >= 10 && dockBox.bottom <= 40 && dockBox.tips === 0, "the nav is a dock at the bottom, without browser tooltips " + JSON.stringify(dockBox));
// the nav has the same lens: it glides to the tab you point at and fits it
await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); await page.waitForTimeout(600);
const tab = (await page.$$("nav.dock .tabs:not(.pill-ink) a")).at(-1); await tab.hover();
await page.waitForFunction(() => { const l = document.querySelector("nav.dock .glide-lens"), a = [...document.querySelectorAll("nav.dock .tabs:not(.pill-ink) a")].at(-1);
  return l && Math.abs(l.getBoundingClientRect().left - a.getBoundingClientRect().left) < 1 && Math.abs(l.getBoundingClientRect().width - a.getBoundingClientRect().width) < 1; }, null, { timeout: 4000 }).catch(() => {});
const navFit = await page.evaluate(() => { const l = document.querySelector("nav.dock .glide-lens")?.getBoundingClientRect(), a = [...document.querySelectorAll("nav.dock .tabs:not(.pill-ink) a")].at(-1).getBoundingClientRect();
  return l ? { dx: Math.round(Math.abs(l.left - a.left)), dw: Math.round(Math.abs(l.width - a.width)), dy: Math.round(Math.abs(l.top - a.top)) } : null; });
ok(navFit && navFit.dx <= 1 && navFit.dw <= 1 && navFit.dy <= 1, "the nav's lens fits the tab you point at " + JSON.stringify(navFit));
// a still pointer keeps its tab while names open and close around it (no jumping)
{ const tabsNow = await page.$$("nav.dock .tabs:not(.pill-ink) a"); const r = await tabsNow[2].boundingBox(); await page.mouse.move(r.x + 14, r.y + r.height / 2); await page.waitForTimeout(2200);
  const hot = await page.evaluate(() => [...document.querySelectorAll("nav.dock .tabs:not(.pill-ink) a")].findIndex((a) => a.classList.contains("hot")));
  ok(hot === 2, "a still pointer keeps its tab while the bar settles (hot tab " + hot + ")"); await page.mouse.move(5, 500); }
await page.mouse.move(5, 500);
const curves = await page.evaluate(() => [...new Set([...document.querySelectorAll("a,button,.sp .in,.lb,.fl,.card,.menu,.sheet,.toast")]
  .flatMap((el) => getComputedStyle(el).transitionTimingFunction.match(/cubic-bezier\([^)]+\)/g) || []))]);
ok(curves.length === 1, "one easing curve for every transition " + JSON.stringify(curves));

// clicking a tab travels there: the pill glides to it and the page drifts away before the new page loads (no flicker)
await page.goto(B + "/"); await page.waitForTimeout(1200);
{ const tabsNow = await page.$$("nav.dock .tabs:not(.pill-ink) a"); const target = await tabsNow.at(-1).getAttribute("href");
  const x0 = await page.evaluate(() => document.querySelector("nav.dock .dock-pill")?.getBoundingClientRect().left ?? -1);
  await tabsNow.at(-1).click();
  await page.waitForTimeout(500);
  const mid = await page.evaluate(() => ({ leaving: document.documentElement.classList.contains("leaving"), x: document.querySelector("nav.dock .dock-pill").getBoundingClientRect().left, url: location.pathname }));
  await page.waitForURL("**" + target, { timeout: 4000 }).catch(() => {});
  ok(mid.leaving && mid.url === "/" && mid.x !== x0, "a tab click glides the pill and fades the page before leaving " + JSON.stringify({ x0, ...mid }));
  ok(new URL(page.url()).pathname === target, "and then arrives at " + target); }
// moving between pages never reloads: the page (and its nav, pill and background) stays alive; Back works the same way
{ await page.goto(B + "/"); await page.waitForTimeout(1200);
  await page.evaluate(() => { window.__alive = 1; });
  const tabsNow = await page.$$("nav.dock .tabs:not(.pill-ink) a"); const target = await tabsNow[0].getAttribute("href");
  await tabsNow[0].click();
  await page.waitForFunction((t) => location.pathname === t && !document.documentElement.classList.contains("leaving"), target, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  const there = await page.evaluate(() => ({ alive: window.__alive === 1, on: document.querySelector("nav.dock .tabs:not(.pill-ink) a.on")?.getAttribute("href"), title: document.title, h1: document.querySelector("main h1")?.textContent.trim() }));
  ok(there.alive && there.on === target && there.h1, "a tab opens its page without reloading " + JSON.stringify(there));
  await page.goBack(); await page.waitForFunction(() => location.pathname === "/" && !document.documentElement.classList.contains("leaving"), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);
  const home = await page.evaluate(() => ({ alive: window.__alive === 1, path: location.pathname, markOn: document.querySelector("nav.dock .home")?.classList.contains("on"), cards: document.querySelectorAll("main .card").length }));
  ok(home.alive && home.path === "/" && home.markOn && home.cards > 0, "Back returns home without reloading " + JSON.stringify(home)); }
// from a topic to one of its posts: the topic stays current, and the pill fits its tab exactly, name and all
{ const topics = await page.$$eval("nav.dock .tabs:not(.pill-ink) a", (as) => as.map((a) => a.getAttribute("href")));
  let topic = null;
  for (const t of topics) { await page.goto(B + t); if (await page.$("main a[href^='/p/']")) { topic = t; break; } }
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector("main a[href^='/p/']").click());
  await page.waitForFunction(() => location.pathname.startsWith("/p/"), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2200);
  const fit = await page.evaluate(() => { const on = document.querySelector("nav.dock .tabs:not(.pill-ink) a.on"), pill = document.querySelector("nav.dock .dock-pill");
    if (!on) return null; const a = on.getBoundingClientRect(), b = pill.getBoundingClientRect(), copy = document.querySelector(".pill-ink a.on .lb");
    return { href: on.getAttribute("href"), dx: Math.round(Math.abs(a.left - b.left)), dw: Math.round(Math.abs(a.width - b.width)), name: copy && +getComputedStyle(copy).opacity }; });
  ok(fit && fit.href === topic && fit.dx <= 1 && fit.dw <= 1 && fit.name > 0.9, "on a post, the pill fits its topic's tab, name showing " + JSON.stringify({ topic, ...fit })); }
// back to the top glides: slow in, slow out, paced (not the browser's quick jump)
{ await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })); await page.waitForTimeout(900);
  const start = await page.evaluate(() => scrollY);
  await page.click("#to-top");
  const ys = await page.evaluate(() => new Promise((ok) => { const v = [], t0 = performance.now(); const tick = () => { v.push([Math.round(performance.now() - t0), Math.round(scrollY)]); scrollY > 0 && performance.now() - t0 < 4000 ? requestAnimationFrame(tick) : ok(v); }; tick(); }));
  const took = ys.at(-1)[0], early = ys.find(([t]) => t >= took * 0.06 && t <= took * 0.35);
  // starts slowly: in its first third it has covered far less than a third of the way (an ease-in-out covers ~10%)
  ok(took >= 700 && early && (start - early[1]) / start < early[0] / took, "back to the top glides slow in, slow out " + JSON.stringify({ start, took, early })); }
// RSS copies the feed's link instead of leaving the site for raw XML
{ const before = page.url();
  await page.evaluate(() => document.querySelector('a[href$="/feed.xml"]').click()); await page.waitForTimeout(500);
  ok(page.url() === before && /Feed/.test(await page.textContent("#toast")), "RSS copies the feed link and stays on the page"); }
// one Share button (no separate Copy link); without a share sheet it copies the link
{ await page.goto(B + "/p/never-post-twice/"); await page.waitForTimeout(900);
  const n = await page.$$eval("#dock .sp", (b) => b.map((x) => x.id));
  await page.evaluate(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); });
  await page.evaluate(() => document.querySelector("#share").click()); await page.waitForTimeout(400);
  ok(!n.includes("copy-link") && n.includes("share") && /Link copied|Couldn't copy/.test(await page.textContent("#toast")), "one Share button that copies the link without a share sheet " + JSON.stringify(n)); }
// the caret only where you type; the interface can't be selected and shows no I-beam
{ const c = await page.evaluate(() => { const g = (sel, k) => { const e = document.querySelector(sel); return e ? getComputedStyle(e)[k] : null; };
    return { chipCaret: g(".chip", "caretColor"), chipSelect: g(".chip", "userSelect"), navCursor: g("nav.dock", "cursor"), tabCursor: g("nav.dock .tabs:not(.pill-ink) a", "cursor"), searchCaret: g("#q", "caretColor"), proseSelect: g("#prose p", "userSelect") }; });
  ok(/transparent|rgba\(0, 0, 0, 0\)/.test(c.chipCaret) && c.chipSelect === "none" && c.navCursor === "default" && c.tabCursor === "pointer" && !/transparent|rgba\(0, 0, 0, 0\)/.test(c.searchCaret) && c.proseSelect !== "none",
    "the caret only in fields, the interface unselectable, text still selectable " + JSON.stringify(c)); }
// a post's tags open search with that tag already chosen (as a chip); removing it shows everything again
{ await page.goto(B + "/p/never-post-twice/"); await page.waitForTimeout(1200);
  const tag = await page.$(".cats .chip[data-tag]");
  const name = tag && await tag.getAttribute("data-tag");
  await tag.click(); await page.waitForTimeout(700);
  const got = await page.evaluate(() => ({ open: document.querySelector("#sheet").classList.contains("on"), chips: [...document.querySelectorAll("#qtoks .tok")].map((t) => t.textContent.replace("✕", "").trim()),
    res: document.querySelectorAll("#results .res:not(.sug)").length }));
  ok(got.open && got.chips.length === 1 && got.chips[0].includes(name) && got.res >= 1, "a tag opens search filtered by it " + JSON.stringify({ name, ...got }));
  await page.click("#qtoks .tok button"); await page.waitForTimeout(300);
  const all = await page.evaluate(() => ({ chips: document.querySelectorAll("#qtoks .tok").length, latest: document.querySelectorAll("#results .res:not(.sug)").length, topics: document.querySelectorAll("#results [data-topic]").length }));
  ok(all.chips === 0 && all.topics > 0, "removing the tag goes back to everything " + JSON.stringify(all));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300);
  const topic = await page.$(".cats .chip[data-topic]");
  await topic.click(); await page.waitForTimeout(700);
  const t = await page.evaluate(() => ({ open: document.querySelector("#sheet").classList.contains("on"), topic: document.querySelectorAll("#qtoks .tok.topic").length }));
  ok(t.open && t.topic === 1, "the topic tag opens search in that topic " + JSON.stringify(t));
  await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
// phones: nothing runs off the side on any page, and a phone at a small display size (~720 px wide) still gets the
// phone layout (one column of cards); the featured post keeps its own layout (a stray selector once dropped it)
for (const [w, h] of [[360, 780], [390, 844], [720, 1595], [844, 390]]) {
  const ph = await browser.newPage({ viewport: { width: w, height: h } });
  for (const path of ["/", "/p/never-post-twice/", "/c/ai/", "/404.html"]) {
    await ph.goto(B + path, { waitUntil: "networkidle" });
    const over = await ph.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(over <= 0, `no sideways scroll at ${w}×${h} on ${path} (${over} px)`);
  }
  await ph.goto(B + "/", { waitUntil: "networkidle" });
  const lay = await ph.evaluate(() => ({ featured: getComputedStyle(document.querySelector(".featured")).display,
    cols: getComputedStyle(document.querySelector("#list")).gridTemplateColumns.split(" ").length, card: document.querySelector("#list .card").getBoundingClientRect().width / document.querySelector("#list").getBoundingClientRect().width }));
  ok(lay.featured === "grid" && (w > 800 || lay.card > 0.95), `phone layout at ${w}×${h} ` + JSON.stringify(lay));
  await ph.close();
}
// with reduced motion (Android "Remove animations") the dock stays centred and whole, the page's tab inside it: on
// the portfolio a reset of its transform once slid it half off the screen
{ const still = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  for (const path of ["/", "/c/ai/"]) {
    await still.goto(B + path, { waitUntil: "networkidle" }); await still.waitForTimeout(400);
    const d = await still.evaluate(() => { const r = document.querySelector("nav.dock").getBoundingClientRect(), on = document.querySelector("nav.dock .on").getBoundingClientRect();
      return { inside: r.left >= 0 && r.right <= innerWidth, centred: Math.abs(r.left + r.width / 2 - innerWidth / 2) <= 1, onInside: on.left >= r.left && on.right <= r.right }; });
    ok(d.inside && d.centred && d.onInside, `with reduced motion the dock stays centred on ${path} ` + JSON.stringify(d));
  }
  await still.close(); }
// the dock stays while you move between pages: no tab you left keeps a near-white mark (the portfolio once shipped
// each page's "current" markup in its own tab, and it stayed white after leaving), with and without reduced motion
for (const motion of ["no-preference", "reduce"]) {
  const tab = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: motion });
  const walk = ["/", "/c/ai/", "/p/never-post-twice/", "/404.html"];
  for (const [i, path] of walk.entries()) {
    await tab.goto(B + path, { waitUntil: "networkidle" }); await tab.waitForTimeout(500);
    const to = walk[(i + 1) % walk.length] === "/404.html" ? "/" : walk[(i + 1) % walk.length];
    await tab.evaluate((u) => { const a = document.createElement("a"); a.href = u; document.getElementById("main").append(a); a.click(); }, to);
    await tab.waitForFunction((u) => location.pathname === u, to); await tab.waitForTimeout(1600);
    const white = await tab.evaluate(() => [...document.querySelectorAll("nav.dock a")].filter((a) => !a.classList.contains("on"))
      .flatMap((a) => [a, ...a.querySelectorAll("*")]).filter((e) => { const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g) || [0, 0, 0, 0];
        return (m[3] === undefined || +m[3] > 0.5) && (+m[0] + +m[1] + +m[2]) / 3 > 200; }).map((e) => e.closest("a").getAttribute("href")));
    ok(white.length === 0, `${motion}: after ${path} → ${to} no tab you left stays white ${JSON.stringify(white)}`);
  }
  await tab.close(); }
// on a touch screen the small round controls take a 44 px tap: the code's Copy pill (30 px tall) and the byline's avatar (34 px)
if (ENGINE !== "firefox") { const tc = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const tp = await tc.newPage(); await tp.goto(B + "/p/never-post-twice/", { waitUntil: "networkidle" });
  for (const sel of [".prose pre .copy", ".byline a.av"]) {
    const hit = await tp.evaluate((sel) => { const c = document.querySelector(sel); if (!c) return null; c.scrollIntoView({ block: "center", behavior: "instant" });
      const r = c.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, at = (x, y) => c.contains(document.elementFromPoint(x, y));
      return { coarse: matchMedia("(pointer:coarse)").matches, tall: at(cx, cy - 21.5) && at(cx, cy + 21.5), wide: r.width >= 44 || (at(cx - 21.5, cy) && at(cx + 21.5, cy)) }; }, sel);
    ok(hit && (!hit.coarse || (hit.tall && hit.wide)), `${sel} takes a 44 px tap on touch ` + JSON.stringify(hit));
  }
  await tp.tap("#open-search"); await tp.waitForSelector("#sheet.on"); await tp.keyboard.type("post"); await tp.waitForSelector("#sheet.has .x");
  const x = await tp.evaluate(() => { const b = document.querySelector("#q-clear"); return [b.offsetWidth, b.offsetHeight]; });   // its own size, not the sheet's opening scale
  ok(x[0] >= 44 && x[1] >= 44, "the search's clear button is 44 px on touch " + JSON.stringify(x));
  await tc.close(); }
// every picture shows whole once loaded: the covers in view are decoded and fully visible, on their real preview
{ const pic = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await pic.goto(B + "/p/never-post-twice/", { waitUntil: "networkidle" });
  await pic.waitForFunction(() => { const i = document.querySelector(".art-cover img"); return i.classList.contains("in") && getComputedStyle(i).opacity === "1"; }, null, { timeout: 5000 }).catch(() => {});
  const c = await pic.evaluate(() => { const i = document.querySelector(".art-cover img");
    return { in: i.classList.contains("in"), opacity: getComputedStyle(i).opacity, loaded: i.complete && i.naturalWidth > 0, cls: document.documentElement.scrollWidth <= innerWidth,
      lq: /url\("?data:image\/webp/.test(getComputedStyle(i.closest(".cover")).backgroundImage) }; });
  ok(c.in && c.opacity === "1" && c.loaded && c.lq, "the post's cover glides in whole over its real preview " + JSON.stringify(c));
  await pic.close(); }
ok(errors.length === 0, "no JavaScript errors " + JSON.stringify(errors));
// drafts are never published
ok((await page.goto(B + "/p/draft-one/")).status() === 404, "drafts aren't published");
await browser.close();
process.exit(failed ? 1 : 0);
