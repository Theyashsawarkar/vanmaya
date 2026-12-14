+++
title = "A like button with no sign-in that never stores who liked"
summary = "My blog counts one like per browser and caps each network, yet its database holds no IP and no browser id. Only salted hashes."
date = 2027-01-23
category = "backend"
tool = "vanmaya"
cover = "a-like-button-with-no-sign-in-that-never-stores-who-liked.png"
+++
A like button without accounts is an open door: anyone can send `POST /like` from a script in a loop. [Vāṅmaya](https://blogs.theyashsawarkar.dev/), the blog this post is on, has one anyway. Likes need no sign-in, each browser gets one per post, a single network can't pile them up, and the database never holds anything that points back to a person.

This shipped in v0.1.0 as a small Cloudflare Worker at likes.theyashsawarkar.dev with a D1 database behind it. Here's how it works and where it stops.

## Two questions, no names

The Worker has to answer two things for every like:

- Has this browser already liked this post?
- How many likes has this network sent to this post today?

Neither answer needs the real browser id or the real IP. It only needs to know when two requests share one. A salted hash gives you that: the same input always gives the same output, and without the salt you can't work back to the input.

## The browser's side

The blog makes up a random id the first time you visit and keeps it in `localStorage`:

```js
const client = store.get("vm-client", null) || (() => {
  const id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
  store.set("vm-client", id);
  return id;
})();
```

That id is the only thing it sends with a like, together with the post's slug and whether you're liking or unliking: `{slug, client, on}`. The heart turns red at once and the count moves locally. The request goes out in the background, and if it fails nothing breaks: the like stays in your browser and the count catches up on your next visit.

## The Worker's side

On the server, the raw id and the IP get hashed before they touch the database:

```js
const ipKey = await sha(env.SALT + "|ip|" + ip);
// ...
const who = await sha(env.SALT + "|client|" + client);
const ipday = await sha(env.SALT + "|day|" + ip + "|" + day);
```

`sha` is SHA-256 through `crypto.subtle`, cut to 32 hex characters. The salt is a Worker secret, and without it the Worker won't run at all. It answers every request with a 500 that says the salt is missing, so it can't fall back to plain, unsalted hashes that anyone could reverse by hashing every IPv4 address.

The `ipday` hash mixes the day number into the IP. That gives each network a new key every day, so the table can enforce a per-day cap but can't link one network's likes across days.

The schema shows what's left after hashing:

```sql
CREATE TABLE IF NOT EXISTS likes (
  slug   TEXT    NOT NULL,
  client TEXT    NOT NULL,   -- sha256(salt + the browser's random id): no personal data
  ipday  TEXT    NOT NULL,   -- sha256(salt + IP + day): caps likes per network per day
  at     INTEGER NOT NULL,
  PRIMARY KEY (slug, client)
);
```

The primary key `(slug, client)` gives one like per browser per post for free: liking is `INSERT OR IGNORE`, and unliking deletes that row. A like count is a `COUNT(*)` grouped by slug.

## Three limits

The numbers are in one object at the top of the Worker:

```js
export const LIMITS = { perMinute: 20, perNetworkPerPostPerDay: 5, slugsPerRead: 200 };
```

**20 requests a minute per network.** A second table, `hits`, counts requests under the key `sha256(salt + IP) + ':' + minute`. One upsert both counts and reads the count back (`ON CONFLICT ... DO UPDATE SET n = n + 1 RETURNING n`). Past 20 the Worker answers 429 with `retry-after: 60`, and the blog shows a toast: "Easy there: try again in a minute". About one request in fifty also deletes `hits` rows older than an hour, so that table never grows.

**5 likes per network per post per day.** This is the limit that matters, because one-per-browser has a hole: clear your storage and you're a new browser with a new random id. So before a like is written, the Worker counts how many other browsers on the same `ipday` have liked that post. At five, it refuses.

**200 slugs per read.** One `GET /likes?slugs=a,b,...` fetches the counts for a whole page of cards, but no more than 200 at a time.

One more check: you can only like posts that exist. The Worker fetches the site's own `index.json`, keeps the list of slugs for five minutes, and answers 404 to anything else. Without that, a script could fill the table with likes for made-up slugs. CORS answers only the blog's own origin and localhost.

## Tests that check the promise

The Worker's tests (`node --test worker/test.mjs`) run it against a local SQLite database. The one I'd point to first is the privacy check: like a post as `browser-aaaa` from `9.9.9.9`, then read the row back and assert that neither string appears in it.

```js
test("nothing personal is stored", async () => {
  await post({ slug: "hello-world", client: "browser-aaaa", on: true }, "9.9.9.9");
  const row = db.prepare("SELECT * FROM likes").get();
  assert.ok(!JSON.stringify(row).includes("browser-aaaa"));
  assert.ok(!JSON.stringify(row).includes("9.9.9.9"));
});
```

The others cover each limit. Five browsers on one network like a post, the sixth gets a 429, and the same browser from another address gets through. Twenty-one requests in a minute end in a 429 with `retry-after: 60`. Made-up slugs and bad bodies get refused, other origins get no CORS, and the Worker refuses to run without a salt.

## Where it stops

This doesn't stop a determined person. Someone with many networks can like a post many times. The caps slow faking likes down; they don't make it impossible. In return there's no login wall and nothing stored that points back to a person.

The pattern carries over to any anonymous counter: work out which questions you need answered ("have I seen this browser?", "how many from this network today?") and store salted hashes that answer only those.

## Also in this release

v0.1.0 is the first release of the blog itself:

- A home page with a big headline, a featured post and a bento grid, a page per topic, and posts with a contents list that shows where you are.
- Spatial on true black: graphite glass that floats, and rim light that follows the pointer. All motion is off under reduced motion.
- Search with `/` or `Ctrl+K`, and sorting on every list.
- Every "Yash Sawarkar" opens the portfolio. When you come back you land where you were, and a half-read post offers to resume.
- A 404 page, RSS, a sitemap and link previews.
