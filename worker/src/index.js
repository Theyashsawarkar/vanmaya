// Vāṅmaya's likes: GET /likes?slugs=a,b → {"a": 3, "b": 0}; POST /like {slug, client, on} → {"count": n}.
// No accounts and nothing personal is stored: a browser's random id and its network are kept only as salted hashes.

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLIENT = /^[A-Za-z0-9-]{8,64}$/;
export const LIMITS = { perMinute: 20, perNetworkPerPostPerDay: 5, slugsPerRead: 200 };

async function sha(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function cors(req, env) {
  const origin = req.headers.get("origin") || "";
  const ok = origin === env.SITE || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "access-control-allow-origin": ok ? origin : env.SITE,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

// The posts that exist, from the site's own index.json (cached a few minutes), so nobody can like made-up slugs.
let known = { at: 0, slugs: null };
export function _resetKnown() { known = { at: 0, slugs: null }; }
async function knownSlugs(env, fetcher) {
  if (known.slugs && Date.now() - known.at < 5 * 60_000) return known.slugs;
  try {
    const r = await fetcher(`${env.SITE}/index.json`, { cf: { cacheTtl: 300 } });
    if (r.ok) known = { at: Date.now(), slugs: new Set((await r.json()).map((p) => p.s)) };
  } catch { /* keep the last list */ }
  return known.slugs;
}

async function counts(db, slugs) {
  const out = Object.fromEntries(slugs.map((s) => [s, 0]));
  if (!slugs.length) return out;
  const marks = slugs.map(() => "?").join(",");
  const { results } = await db.prepare(`SELECT slug, COUNT(*) AS n FROM likes WHERE slug IN (${marks}) GROUP BY slug`).bind(...slugs).all();
  for (const r of results) out[r.slug] = r.n;
  return out;
}

export async function handle(req, env, fetcher = fetch) {
  const url = new URL(req.url);
  const h = cors(req, env);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (!env.SALT) return json({ error: "not set up: the SALT secret is missing" }, 500, h);

  if (req.method === "GET" && url.pathname === "/likes") {
    const slugs = [...new Set((url.searchParams.get("slugs") || "").split(",").filter((s) => SLUG.test(s)))].slice(0, LIMITS.slugsPerRead);
    return json(await counts(env.DB, slugs), 200, { ...h, "cache-control": "public, max-age=15" });
  }

  if (req.method === "POST" && url.pathname === "/like") {
    let body;
    try { body = await req.json(); } catch { return json({ error: "send JSON" }, 400, h); }
    const { slug, client, on } = body || {};
    if (typeof slug !== "string" || !SLUG.test(slug) || typeof client !== "string" || !CLIENT.test(client) || typeof on !== "boolean")
      return json({ error: "want {slug, client, on}" }, 400, h);
    const slugs = await knownSlugs(env, fetcher);
    if (!slugs || !slugs.has(slug)) return json({ error: "no such post" }, 404, h);

    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    const now = Date.now(), minute = Math.floor(now / 60_000), day = Math.floor(now / 86_400_000);
    const ipKey = await sha(env.SALT + "|ip|" + ip);
    const hit = await env.DB.prepare(
      "INSERT INTO hits (ipmin, n, at) VALUES (?, 1, ?) ON CONFLICT(ipmin) DO UPDATE SET n = n + 1 RETURNING n",
    ).bind(`${ipKey}:${minute}`, now).first();
    if (hit && hit.n > LIMITS.perMinute) return json({ error: "too many, try again in a minute" }, 429, { ...h, "retry-after": "60" });
    if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM hits WHERE at < ?").bind(now - 3_600_000).run();

    const who = await sha(env.SALT + "|client|" + client);
    if (on) {
      const ipday = await sha(env.SALT + "|day|" + ip + "|" + day);
      const same = await env.DB.prepare("SELECT COUNT(*) AS n FROM likes WHERE slug = ? AND ipday = ? AND client != ?").bind(slug, ipday, who).first();
      if (same && same.n >= LIMITS.perNetworkPerPostPerDay) return json({ error: "too many from this network today" }, 429, h);
      await env.DB.prepare("INSERT OR IGNORE INTO likes (slug, client, ipday, at) VALUES (?, ?, ?, ?)").bind(slug, who, ipday, now).run();
    } else {
      await env.DB.prepare("DELETE FROM likes WHERE slug = ? AND client = ?").bind(slug, who).run();
    }
    const c = await counts(env.DB, [slug]);
    return json({ count: c[slug] }, 200, h);
  }

  return json({ error: "not found" }, 404, h);
}

export default { fetch: (req, env) => handle(req, env) };
