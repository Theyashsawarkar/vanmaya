+++
title = "A like button with no sign-in that never stores who liked"
summary = "How a small Cloudflare Worker allows one like per browser and caps each network while its database holds only salted hashes, never an IP or a browser id."
date = 2027-01-23
category = "backend"
seo_title = "Like button without sign-in on Cloudflare Workers and D1"
description = "One like per browser and a cap per network, from a Cloudflare Worker whose D1 table holds only salted hashes: no IP, no browser id. Tests included."
og_title = "One like per browser, and the database never learns who liked"
og = "a-like-button-with-no-sign-in-that-never-stores-who-liked-og.png"
tool = "vanmaya"
cover = "a-like-button-with-no-sign-in-that-never-stores-who-liked.png"
+++
Can you put a like button on a static blog, with no sign-in, that a script can't pump up, and still not keep anyone's IP? Yes. The database behind mine holds no IP address and no browser id, only salted hashes. It still allows one like per browser, caps how many likes a single network can give a post in a day, and throttles anything that hammers it.

This is how it works, from the problem to the tests that keep it honest.

## The problem with an anonymous POST

Vāṅmaya is a static site: HTML, a bit of JavaScript, a JSON index of posts. When I added likes I didn't want accounts, cookie banners or a third-party widget. So the button talks to a small Cloudflare Worker at `likes.theyashsawarkar.dev`, which keeps the counts in a D1 database.

That means anyone can call `POST /like`, and nothing stops them doing it in a loop. Without limits, a script could inflate any post's count, or fill the table with likes for slugs that don't exist. The obvious fix is to store the IP and check it, but then I'm keeping personal data for a like button. I didn't want to do either.

## What the browser sends

The browser makes a random id the first time it's needed, with `crypto.randomUUID`, or with `Math.random` and `Date.now` if that's missing. It keeps the id in `localStorage` under `vm-client`. A like request sends this and nothing more:

```json
{"slug": "...", "client": "...", "on": true}
```

The button updates straight away. If the request fails, the like stays in the browser and the count catches up on the next visit. If the Worker says slow down (a 429), the blog shows a toast: *Easy there: try again in a minute*.

## The dead end: trusting the browser id

My first idea was that the random id was enough. One row per post and browser, and the database refuses duplicates. That part works, and it's still there:

```sql
PRIMARY KEY (slug, client)
```

A like is `INSERT OR IGNORE`, an unlike is `DELETE`, so liking twice can't count twice.

It looked right until I thought about who controls that id. The browser does. Clear storage and you get a new random id, and with it a fresh like. A script doesn't even need to clear anything; it just makes up a new id for each request. On its own, the per-browser rule only stops honest double clicks.

So something had to limit the network the requests come from, without the database ever holding that network's address.

## The cause, and the turn: store answers, not identities

It helped to write down the questions the Worker actually needs answered:

- Has *this browser* already liked *this post*?
- How many different browsers on *this network* liked *this post* *today*?
- How many requests has *this network* made *this minute*?

None of them needs the real IP or the real browser id. Each one only needs a value that's the same for the same input and means nothing to anyone reading the table. So the Worker stores the browser id, the IP, and the IP plus the day only as salted SHA-256 hashes, cut to 32 hex characters.

The salt is a Worker secret, `SALT`. Without it the hashes would be easy to reverse for IPs, so the Worker won't run without it: every request gets a 500 that says the salt is missing.

The IP-plus-day hash (`ipday`) is the part I like most. Because the day number is mixed into the hash, the table can cap a network per day, but it can't link one network's likes from one day to the next. The value changes at midnight and the old one doesn't connect to it.

## The fix: three limits in one place

All the limits sit in one object at the top of the Worker:

```js
const LIMITS = { perMinute: 20, perNetworkPerPostPerDay: 5, slugsPerRead: 200 };
```

**Per minute.** Requests are counted in a `hits` table under the key `sha256(salt+IP) + ':' + minute`, with an upsert that returns the new count `n`. Past 20, the Worker answers 429 with `retry-after: 60`. To keep that table small, about 2% of requests (`Math.random() < 0.02`) delete `hits` rows older than an hour. No cron job needed.

**Per network, per post, per day.** Before a like is written, the Worker counts other browsers with the same `ipday` hash that liked that post, and refuses at 5. This is what covers the cleared-storage case: a new random id gets you past the primary key, but not past the network cap.

**Only real posts.** Only slugs in the site's own `index.json` can be liked. The Worker caches that list for 5 minutes and answers any other slug with a 404, so nobody can fill the table with made-up posts. A single `GET /likes?slugs=...` returns counts for at most 200 slugs.

CORS allows only the blog's own origin and `localhost` or `127.0.0.1`, for working on it locally.

None of this is unbreakable. Someone with many networks can still do more than someone with one. But for a personal blog it turns "any script, forever" into "a few likes a day per network", and the cost of that is a few hashes instead of a log of addresses.

## The tests that keep it honest

The Worker's tests run with `node --test worker/test.mjs` against an in-memory SQLite database behind a small D1 shim, so there's no deploy and no account needed to run them. There are 7:

- like, read and unlike
- nothing personal is stored
- made-up posts and bad input are refused
- the per-network cap: the sixth browser gets a 429, and another address gets through
- the per-minute limit: 429 with `retry-after: 60`
- CORS answers the blog and localhost, nobody else
- it refuses to run without the salt

The one I'd copy into any project is *nothing personal is stored*. It likes a post as `browser-aaaa` from `9.9.9.9`, then reads the stored row and checks that neither string appears in it. It's a short test, and it turns "we don't store IPs" from a promise into something that fails the build if it stops being true.

## What to take away

Before storing an identifier, write down the questions you need it to answer. Then store a salted hash that answers only those. If you need a daily cap, put the day inside the hash, so the data can't do more than you meant it to. And write a test that looks for the raw value in what you saved.

The Worker, its D1 schema and the tests shipped with Vāṅmaya v0.1.0, along with the rest of the blog: topic pages, search with `/` and Ctrl+K, RSS, a sitemap and link previews. You're welcome to take the likes part for your own static site.

One question I'd like to hear about: if you've rate-limited an anonymous endpoint, did you cap by network the way I did, or did you find something that copes better with many people sharing one address, like an office or a phone carrier? I'll answer every reply.
