// node --test worker/test.mjs — the Worker against a real SQLite (node:sqlite) behind a tiny D1 shim.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handle, LIMITS, _resetKnown } from "./src/index.js";

function d1(db) {
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare: (sql) => stmt(sql) };
}
const SITE = "https://blogs.example";
let env, db;
const site = async () => new Response(JSON.stringify([{ s: "hello-world" }, { s: "second" }]));
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  env = { DB: d1(db), SITE, SALT: "test-salt" };
  _resetKnown();
});
const post = (body, ip = "1.2.3.4", origin = SITE) => handle(new Request("https://likes.example/like", {
  method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip, origin }, body: JSON.stringify(body),
}), env, site);
const get = (q) => handle(new Request("https://likes.example/likes?slugs=" + q, { headers: { origin: SITE } }), env, site);

test("like, read, unlike", async () => {
  let r = await post({ slug: "hello-world", client: "browser-aaaa", on: true });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { count: 1 });
  r = await post({ slug: "hello-world", client: "browser-aaaa", on: true });   // twice is still one
  assert.deepEqual(await r.json(), { count: 1 });
  r = await get("hello-world,second,bad slug,UPPER");
  assert.deepEqual(await r.json(), { "hello-world": 1, second: 0 });
  r = await post({ slug: "hello-world", client: "browser-aaaa", on: false });
  assert.deepEqual(await r.json(), { count: 0 });
});

test("nothing personal is stored", async () => {
  await post({ slug: "hello-world", client: "browser-aaaa", on: true }, "9.9.9.9");
  const row = db.prepare("SELECT * FROM likes").get();
  assert.ok(!JSON.stringify(row).includes("browser-aaaa"));
  assert.ok(!JSON.stringify(row).includes("9.9.9.9"));
});

test("made-up posts and bad input are refused", async () => {
  assert.equal((await post({ slug: "not-a-post", client: "browser-aaaa", on: true })).status, 404);
  assert.equal((await post({ slug: "hello-world", client: "x", on: true })).status, 400);
  assert.equal((await post({ slug: "hello-world", client: "browser-aaaa", on: "yes" })).status, 400);
  const r = await handle(new Request("https://likes.example/like", { method: "POST", body: "{nope" }), env, site);
  assert.equal(r.status, 400);
});

test("one network can't pile up likes on a post", async () => {
  for (let i = 0; i < LIMITS.perNetworkPerPostPerDay; i++)
    assert.equal((await post({ slug: "second", client: "browser-" + i + "xxxxx", on: true })).status, 200);
  assert.equal((await post({ slug: "second", client: "browser-zzzzzzzz", on: true })).status, 429);
  assert.equal((await post({ slug: "second", client: "browser-zzzzzzzz", on: true }, "5.6.7.8")).status, 200);
});

test("rate limit per minute", async () => {
  let last;
  for (let i = 0; i <= LIMITS.perMinute; i++) last = await post({ slug: "hello-world", client: "browser-aaaa", on: i % 2 === 0 });
  assert.equal(last.status, 429);
  assert.equal(last.headers.get("retry-after"), "60");
});

test("CORS answers the blog and localhost, nobody else", async () => {
  let r = await post({ slug: "hello-world", client: "browser-aaaa", on: true }, "1.1.1.1", "http://localhost:8000");
  assert.equal(r.headers.get("access-control-allow-origin"), "http://localhost:8000");
  r = await post({ slug: "hello-world", client: "browser-bbbb", on: true }, "1.1.1.1", "https://evil.example");
  assert.equal(r.headers.get("access-control-allow-origin"), SITE);
  r = await handle(new Request("https://likes.example/like", { method: "OPTIONS", headers: { origin: SITE } }), env, site);
  assert.equal(r.status, 204);
});

test("refuses to run without the salt", async () => {
  env.SALT = "";
  assert.equal((await post({ slug: "hello-world", client: "browser-aaaa", on: true })).status, 500);
});
