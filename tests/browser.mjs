// A walk through the built site in headless Chromium: going back from the portfolio, resuming, likes, search, sort.
// Needs playwright-core in PW_DIR (default ~/.cache/vanmaya: npm i --prefix ~/.cache/vanmaya playwright-core) and a site served at BASE (default http://127.0.0.1:8765)
// with tests/fixtures/posts, and any page at AWAY standing in for the portfolio. scripts/test-browser.sh does all that.
import { createRequire } from "node:module";
import os from "node:os";

const { chromium } = createRequire((process.env.PW_DIR || os.homedir() + "/.cache/vanmaya") + "/")("playwright-core");

const B = process.env.BASE || "http://127.0.0.1:8765";
const AWAY = process.env.AWAY || "http://127.0.0.1:8766/";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium", args: ["--disable-gpu"] });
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
const hrefs = await page.$$eval("a", (as) => as.filter((a) => /Yash Sawarkar/.test(a.textContent)).map((a) => a.href));
ok(hrefs.length >= 3 && hrefs.every((h) => h === "https://theyashsawarkar.dev/"), `the name links to the portfolio (${hrefs.length} links)`);

// a later visit offers to resume
await page.evaluate(() => scrollTo(0, document.body.scrollHeight * 0.4));
await page.waitForTimeout(1200);
await page.evaluate(() => scrollBy(0, 5));
await page.waitForTimeout(900);
await page.goto(B + "/");
await page.waitForTimeout(500);
ok(await page.isVisible("#resume .resume"), "home shows Continue reading");
await page.goto(B + "/p/never-post-twice/");
await page.waitForTimeout(1500);
ok(/Pick up where you left off/.test(await page.textContent("#toast")), "the post offers Resume");
await page.click("#toast button.primary");
await page.waitForTimeout(1200);
ok(await page.evaluate(() => scrollY) > 300, "Resume scrolls to where you were");

// the contents marker and back to the top follow the reading
ok(await page.evaluate(() => document.querySelector(".toc-mark")?.classList.contains("on")), "the contents marker sits on the section you're in");
ok(await page.evaluate(() => document.querySelector("#to-top").classList.contains("show")), "back to the top shows once you've scrolled");
ok(await page.evaluate(() => [...document.querySelectorAll(".toc a")].every((a) => !/^\p{Extended_Pictographic}/u.test(a.textContent))), "the contents list has no emoji");
// back to the top, and stay there (a smooth scroll still under way could pull the page down again)
await page.waitForFunction(() => { scrollTo({ top: 0, behavior: "instant" }); return scrollY === 0 && parseFloat(document.querySelector("#progress b").style.width || "0") === 0; }, null, { timeout: 4000, polling: 200 }).catch(() => {});
await page.waitForTimeout(400);
ok(await page.evaluate(() => !document.querySelector("#to-top").classList.contains("show")), "back to the top hides at the top");
const atTop = await page.evaluate(() => [scrollY, document.querySelector("#progress b").style.width, document.documentElement.scrollHeight, innerHeight, document.activeElement?.id || document.activeElement?.tagName]);
ok(parseFloat(atTop[1] || "0") === 0, "the bar is empty at the top " + JSON.stringify(atTop));
// the bar and the scroll stay in step: at every point down the page the bar shows exactly how far you've
// scrolled (like the scrollbar), within 1%, also after the window changes size
async function barMatchesScroll(label) {
  const off = [];
  for (const f of [0, 0.25, 0.5, 0.75, 1]) {
    await page.evaluate((f) => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * f), f);
    // give the frame a moment (up to 2 s on a slow machine), then compare
    await page.waitForFunction(() => Math.abs(parseFloat(document.querySelector("#progress b").style.width || "0") -
      scrollY / (document.documentElement.scrollHeight - innerHeight) * 100) <= 1, null, { timeout: 2000 }).catch(() => {});
    const [bar, real] = await page.evaluate(() => [parseFloat(document.querySelector("#progress b").style.width || "0"),
      scrollY / (document.documentElement.scrollHeight - innerHeight) * 100]);
    if (Math.abs(bar - real) > 1) off.push(`${Math.round(f * 100)}%: bar ${bar.toFixed(1)} vs scroll ${real.toFixed(1)}`);
  }
  ok(off.length === 0, `the bar matches the scroll at 0/25/50/75/100% (${label}) ${off.join("; ")}`);
}
await barMatchesScroll("desktop");
const size = page.viewportSize();
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForTimeout(300);
await barMatchesScroll("after resizing to a phone");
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
await page.keyboard.press("l");
ok((await page.getAttribute("#like", "aria-pressed")) === "false", "l turns it off");

// search
await page.goto(B + "/");
await page.keyboard.press("/");
await page.waitForTimeout(400);
await page.keyboard.type("browser SAFELY");
await page.waitForTimeout(200);
ok((await page.$$(".res")).length === 1, "search: any case, words in any order");
await page.keyboard.type(" zzz");
await page.waitForTimeout(100);
ok(/Nothing matches/.test(await page.textContent("#results")), "search: the empty state names the search");
await page.keyboard.press("Escape");
await page.waitForTimeout(100);
ok(!(await page.isVisible("#sheet.on")), "Esc closes search");

// sort
await page.click(".sortbtn > button");
await page.click(".menu button[data-k=az]");
await page.waitForTimeout(700);
const titles = await page.$$eval("#list .card", (cs) => cs.map((c) => c.dataset.title));
ok(JSON.stringify(titles) === JSON.stringify([...titles].sort((a, b) => a.localeCompare(b))), "sort A–Z");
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
for (const [url, sel] of [[B + "/p/never-post-twice/", "#share"], [B + "/p/never-post-twice/", "#copy-link"]]) {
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
  return { dw: Math.round(Math.abs(l.width - i.width)), dy: Math.round(Math.abs(l.top - i.top)), lc: getComputedStyle(document.querySelector("#dock .glide-lens")).getPropertyValue("--lc"), iconRight: ic.left >= t.right - 1, square: [...document.querySelectorAll("#dock, nav.top")].some((e) => getComputedStyle(e, "::after").content !== "none" && getComputedStyle(e, "::after").borderRadius === "0px") }; });
ok(fit.dw <= 1 && fit.dy <= 1, "the lens fits the button it's on " + JSON.stringify(fit));
ok(/147, 196, 255|93c4ff/i.test(fit.lc) || /oklch/.test(fit.lc), "the lens takes the button's colour " + fit.lc);
ok(fit.iconRight, "the icon stays on the right and the name opens to its left");
ok(!fit.square, "no square rim is drawn around the buttons");
// the nav has the same lens: it glides to the tab you point at and fits it
await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" })); await page.waitForTimeout(600);
const tab = (await page.$$("nav.top .tabs a")).at(-1); await tab.hover();
await page.waitForFunction(() => { const l = document.querySelector("nav.top .glide-lens"), a = [...document.querySelectorAll("nav.top .tabs a")].at(-1);
  return l && Math.abs(l.getBoundingClientRect().left - a.getBoundingClientRect().left) < 1 && Math.abs(l.getBoundingClientRect().width - a.getBoundingClientRect().width) < 1; }, null, { timeout: 4000 }).catch(() => {});
const navFit = await page.evaluate(() => { const l = document.querySelector("nav.top .glide-lens")?.getBoundingClientRect(), a = [...document.querySelectorAll("nav.top .tabs a")].at(-1).getBoundingClientRect();
  return l ? { dx: Math.round(Math.abs(l.left - a.left)), dw: Math.round(Math.abs(l.width - a.width)), dy: Math.round(Math.abs(l.top - a.top)) } : null; });
ok(navFit && navFit.dx <= 1 && navFit.dw <= 1 && navFit.dy <= 1, "the nav's lens fits the tab you point at " + JSON.stringify(navFit));
await page.mouse.move(5, 500);
const curves = await page.evaluate(() => [...new Set([...document.querySelectorAll("a,button,.sp .in,.lb,.fl,.card,.menu,.sheet,.toast")]
  .flatMap((el) => getComputedStyle(el).transitionTimingFunction.match(/cubic-bezier\([^)]+\)/g) || []))]);
ok(curves.length === 1, "one easing curve for every transition " + JSON.stringify(curves));

ok(errors.length === 0, "no JavaScript errors " + JSON.stringify(errors));
// drafts are never published
ok((await page.goto(B + "/p/draft-one/")).status() === 404, "drafts aren't published");
await browser.close();
process.exit(failed ? 1 : 0);
