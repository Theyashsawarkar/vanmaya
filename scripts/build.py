#!/usr/bin/env python3
"""Builds the blog (docs/, served by GitHub Pages at blogs.theyashsawarkar.dev)
from blog.toml, posts/*.md and assets/.

    python3 scripts/build.py                  # write docs/
    python3 scripts/build.py --check          # exit 1 if docs/ would change
    python3 scripts/build.py --posts DIR --out DIR   # another set of posts (demo, tests)

A post is Markdown with TOML front matter between +++ lines:

    +++
    title = "A bot that must never post twice"
    summary = "One line under the title and on its card."
    date = 2026-12-07
    category = "ai"            # a key of [categories] in blog.toml
    tool = "Kīrti"             # optional: the tool it's about, or "From work"
    draft = true               # optional: drafts are never built
    +++

Images live in posts/media/ and are linked as media/<file>. Standard library
only; code is highlighted with Pygments when it's installed.
"""
import argparse
import datetime as dt
import filecmp
import hashlib
import html
import json
import math
import os
import re
import shutil
import sys
import tempfile
import tomllib
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
esc = html.escape


# ── Markdown ────────────────────────────────────────────────────────────────

def _highlight(code, lang):
    try:
        from pygments import highlight
        from pygments.formatters import HtmlFormatter
        from pygments.lexers import get_lexer_by_name
        from pygments.util import ClassNotFound
    except ImportError:
        return esc(code)
    try:
        lexer = get_lexer_by_name(lang) if lang else None
    except ClassNotFound:
        lexer = None
    if lexer is None:
        return esc(code)
    return highlight(code, lexer, HtmlFormatter(nowrap=True)).rstrip("\n")


def inline(text):
    """Inline Markdown: `code`, ![img](src), [link](href), **bold**, *em* / _em_."""
    out, keep = [], []

    def stash(s):
        keep.append(s)
        return f"\x00{len(keep) - 1}\x00"

    text = re.sub(r"`([^`]+)`", lambda m: stash(f"<code>{esc(m.group(1))}</code>"), text)
    text = re.sub(r"!\[([^\]]*)\]\(([^)\s]+)\)",
                  lambda m: stash(f'<img src="{esc(_url(m.group(2)))}" alt="{esc(m.group(1))}" loading="lazy">'), text)

    def link(m):
        href = _url(m.group(2))
        ext = href.startswith(("http://", "https://"))
        attrs = ' rel="noopener"' if ext else ""
        return stash(f'<a href="{esc(href)}"{attrs}>') + m.group(1) + stash("</a>")

    text = re.sub(r"\[([^\]]+)\]\(([^)\s]+)\)", link, text)
    text = esc(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    text = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<em>\1</em>", text)
    text = re.sub(r"(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])", r"<em>\1</em>", text)
    text = re.sub(r"  \n", "<br>\n", text)
    out.append(text)
    s = "".join(out)
    while "\x00" in s:
        s = re.sub(r"\x00(\d+)\x00", lambda m: keep[int(m.group(1))], s)
    return s


def _url(u):
    """Only http(s), mailto, site-relative and fragment links; anything else becomes '#'."""
    if re.match(r"^(https?://|mailto:|/|#|media/)", u) or re.match(r"^[\w./-]+$", u):
        return u
    return "#"


def slugify(text):
    s = re.sub(r"[^\w\s-]", "", text.lower(), flags=re.UNICODE)
    return re.sub(r"[\s_-]+", "-", s).strip("-") or "section"


FOOT_ICONS = {   # the footer's links: line icons like the rest of the site
    "rss": '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14"/><circle cx="6" cy="18" r="1.4" fill="currentColor"/></svg>',
    "gh": '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21"/></svg>',
    "li": '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M8 10.5V16M8 7.5v.01M12 16v-3.2a2.3 2.3 0 0 1 4.6 0V16M12 10.5V16"/></svg>',
    "x": '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.4l-5.8-7.58-6.64 7.58H.47l8.6-9.83L0 1.15h7.6l5.24 6.93Zm-1.29 19.5h2.04L6.49 3.24H4.3Z"/></svg>',
}


def plain(title):
    """A heading for the contents list: without the emoji it starts with (they stay in the post)."""
    t = title.strip()
    while t and (unicodedata.category(t[0]) in ("So", "Sk", "Cf", "Mn", "Me") or t[0] in "\ufe0f\u200d\u20e3" or t[0].isspace()):
        t = t[1:]
    return t or title


def markdown(src):
    """Returns (html, headings) for a post body. headings: [(id, text)] of its ## sections."""
    lines = src.replace("\r\n", "\n").split("\n")
    out, heads, used = [], [], set()
    i = 0

    def para(buf):
        text = "\n".join(buf).strip()
        if not text:
            return
        m = re.fullmatch(r"!\[([^\]]*)\]\(([^)\s]+)\)", text)
        if m:
            cap = f"<figcaption>{inline(m.group(1))}</figcaption>" if m.group(1) else ""
            out.append(f'<figure><img src="{esc(_url(m.group(2)))}" alt="{esc(m.group(1))}" loading="lazy">{cap}</figure>')
        else:
            out.append(f"<p>{inline(text)}</p>")

    buf = []
    while i < len(lines):
        line = lines[i]
        fence = re.match(r"^```\s*([\w+-]*)\s*$", line)
        if fence:
            para(buf)
            buf = []
            lang, code = fence.group(1), []
            i += 1
            while i < len(lines) and not re.match(r"^```\s*$", lines[i]):
                code.append(lines[i])
                i += 1
            i += 1
            label = f'<span class="lang">{esc(lang)}</span>' if lang else ""
            out.append(f'<pre class="glass">{label}<button class="copy" type="button">Copy</button>'
                       f'<code>{_highlight(chr(10).join(code), lang)}</code></pre>')
            continue
        h = re.match(r"^(#{2,4})\s+(.+?)\s*#*$", line)
        if h:
            para(buf)
            buf = []
            level, text = len(h.group(1)), h.group(2)
            hid = slugify(re.sub(r"[`*_]", "", text))
            n, base = 2, hid
            while hid in used:
                hid, n = f"{base}-{n}", n + 1
            used.add(hid)
            if level == 2:
                heads.append((hid, re.sub(r"[`*_]", "", text)))
            out.append(f'<h{level} id="{hid}">{inline(text)}</h{level}>')
            i += 1
            continue
        if re.match(r"^(---|\*\*\*)\s*$", line):
            para(buf)
            buf = []
            out.append("<hr>")
            i += 1
            continue
        if line.startswith(">"):
            para(buf)
            buf = []
            quote = []
            while i < len(lines) and lines[i].startswith(">"):
                quote.append(lines[i][1:].lstrip(" ") if lines[i] != ">" else "")
                i += 1
            first = quote[0].strip() if quote else ""
            call = re.fullmatch(r"\[!(note|tip|warning)\]", first, re.IGNORECASE)
            if call:
                kind = call.group(1).lower()
                body = " ".join(q.strip() for q in quote[1:] if q.strip())
                mark = {"note": "i", "tip": "✓", "warning": "!"}[kind]
                out.append(f'<div class="callout glass {kind}"><span class="ic" aria-hidden="true">{mark}</span>'
                           f"<p>{inline(body)}</p></div>")
            else:
                inner, _ = markdown("\n".join(quote))
                out.append(f"<blockquote>{inner}</blockquote>")
            continue
        lst = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)$", line)
        if lst:
            para(buf)
            buf = []
            ordered = lst.group(2)[0].isdigit()
            items = []
            while i < len(lines):
                m = re.match(r"^\s*([-*]|\d+\.)\s+(.*)$", lines[i])
                if m and (m.group(1)[0].isdigit()) == ordered:
                    items.append(m.group(2))
                elif lines[i].startswith("  ") and items and lines[i].strip():
                    items[-1] += " " + lines[i].strip()
                else:
                    break
                i += 1
            tag = "ol" if ordered else "ul"
            out.append(f"<{tag}>" + "".join(f"<li>{inline(t)}</li>" for t in items) + f"</{tag}>")
            continue
        if not line.strip():
            para(buf)
            buf = []
        else:
            buf.append(line)
        i += 1
    para(buf)
    return "\n".join(out), heads


# ── Posts ───────────────────────────────────────────────────────────────────

class PostError(ValueError):
    pass


def parse_post(path, cats, series=None):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    m = re.match(r"^\+\+\+\n(.*?)\n\+\+\+\n(.*)$", text, re.DOTALL)
    if not m:
        raise PostError(f"{path}: no +++ front matter")
    try:
        meta = tomllib.loads(m.group(1))
    except tomllib.TOMLDecodeError as e:
        raise PostError(f"{path}: front matter: {e}") from e
    slug = os.path.splitext(os.path.basename(path))[0]
    if not SLUG.match(slug):
        raise PostError(f"{path}: the file name must be a slug (a-z, 0-9, dashes)")
    for key in ("title", "summary", "date", "category"):
        if key not in meta:
            raise PostError(f"{path}: missing {key}")
    if meta["category"] not in cats:
        raise PostError(f"{path}: unknown category {meta['category']!r} (blog.toml has {', '.join(cats)})")
    ser = str(meta.get("series", ""))
    if ser and ser not in (series or {}):
        raise PostError(f"{path}: unknown series {ser!r} (blog.toml has {', '.join(series or {}) or 'none'})")
    date = meta["date"]
    if isinstance(date, dt.datetime):
        date = date.date()
    if not isinstance(date, dt.date):
        raise PostError(f"{path}: date must be a TOML date like 2026-12-07")
    body, heads = markdown(m.group(2))
    words = len(re.findall(r"\w+", re.sub(r"<[^>]+>", " ", body)))
    return {
        "slug": slug, "title": str(meta["title"]), "summary": str(meta["summary"]), "date": date,
        "category": meta["category"], "tool": str(meta.get("tool", "")), "draft": bool(meta.get("draft", False)),
        "tags": [str(t).strip() for t in meta.get("tags", []) if str(t).strip()],
        "cover": str(meta.get("cover", "")), "body": body, "heads": heads, "series": ser,
        "seo_title": str(meta.get("seo_title", "")), "description": str(meta.get("description", "")),
        "og_title": str(meta.get("og_title", "")), "og": str(meta.get("og", "")),
        "minutes": max(1, math.ceil(words / 230)), "words": words,
    }


def today(cfg):
    """The blog's today, in its time zone (blog.toml `timezone`, default Asia/Kolkata): a post dated after it
    is built at its own address but listed nowhere yet. VANMAYA_TODAY=YYYY-MM-DD fixes it (tests)."""
    fixed = os.environ.get("VANMAYA_TODAY")
    if fixed:
        return dt.date.fromisoformat(fixed)
    from zoneinfo import ZoneInfo
    return dt.datetime.now(ZoneInfo(cfg.get("timezone", "Asia/Kolkata"))).date()


def load_posts(folder, cats, series=None):
    posts = []
    if os.path.isdir(folder):
        for name in sorted(os.listdir(folder)):
            if name.endswith(".md"):
                p = parse_post(os.path.join(folder, name), cats, series)
                if not p["draft"]:
                    # every published post shows its real cover: never a blurred stand-in
                    if not p["cover"]:
                        raise PostError(f"{name}: a published post needs a cover (cover = \"<file>\" in posts/media/)")
                    if not os.path.isfile(os.path.join(folder, "media", p["cover"])):
                        raise PostError(f"{name}: its cover media/{p['cover']} is missing")
                    if p["og"] and not os.path.isfile(os.path.join(folder, "media", p["og"])):
                        raise PostError(f"{name}: its link-preview image media/{p['og']} is missing")
                    posts.append(p)
    posts.sort(key=lambda p: (p["date"], p["slug"]), reverse=True)
    return posts


# ── Pages ───────────────────────────────────────────────────────────────────

ICONS = {
    "linux": '<path d="M4 6h16v10H4zM9 20h6M12 16v4"/>',
    "ai": '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><rect x="7" y="7" width="10" height="10" rx="3"/><path d="M10 12h4"/>',
    "backend": '<rect x="4" y="4" width="16" height="6" rx="2.5"/><rect x="4" y="14" width="16" height="6" rx="2.5"/><path d="M8 7h.01M8 17h.01"/>',
    "mobile": '<rect x="7" y="2.5" width="10" height="19" rx="3"/><path d="M11 18h2"/>',
    "devlog": '<path d="M5 4h10l4 4v12H5z"/><path d="M9 12h6M9 16h4"/>',
    "cloud": '<path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.1 4.5 4.5 0 0 0 7 18Z"/>',
    "default": '<path d="M6 4h12v16H6z"/><path d="M9 9h6M9 13h6"/>',
}
SEARCH = ('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" '
          'stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>')
HEART = ('<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-10.2'
         'A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20Z"/></svg>')


def icon(cat, size=24, cls=""):
    cls = f' class="{cls}"' if cls else ""
    return (f'<svg{cls} width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" '
            f'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{ICONS.get(cat, ICONS["default"])}</svg>')


def fmt_date(d, year=False):
    s = f"{d.day} {d.strftime('%b')}"
    return f"{s} {d.year}" if year else s


class Site:
    def __init__(self, cfg, posts, asset_hash, every=None):
        self.cfg, self.posts, self.v = cfg, posts, asset_hash
        self.cats = cfg["categories"]
        self.series = cfg.get("series", {})
        self.every = every if every is not None else posts     # listed and upcoming: a series names its coming parts
        self.base = f"https://{cfg['domain']}"

    # pieces
    def cover(self, p, cls="cover"):
        """The post's own cover image (load_posts makes sure there is one)."""
        style = f"background-image:url(/media/{esc(p['cover'])});view-transition-name:c-{p['slug']}"
        return f'<div class="{cls}" style="{style}" role="img" aria-label="{esc(p["title"])}"></div>'

    def parts(self, key):
        """A series' posts, oldest first (listed and coming)."""
        return sorted((q for q in self.every if q["series"] == key), key=lambda q: (q["date"], q["slug"]))

    def part_label(self, p):
        if not p["series"]:
            return ""
        ps = self.parts(p["series"])
        return f' · {esc(self.series[p["series"]]["title"])} {ps.index(p) + 1}/{len(ps)}' if p in ps else ""

    def series_box(self, p):
        """On a post in a series: every part, the ones out linked, the coming ones with their day (their pages
        aren't linked before then)."""
        key = p["series"]
        if not key:
            return ""
        s, ps, listed = self.series[key], self.parts(key), {q["slug"] for q in self.posts}
        rows = []
        for i, q in enumerate(ps, 1):
            if q["slug"] == p["slug"]:
                rows.append(f'<li class="here" aria-current="page"><b>{i}</b><span>{esc(q["title"])}</span><small>you are here</small></li>')
            elif q["slug"] in listed:
                rows.append(f'<li><b>{i}</b><a href="/p/{q["slug"]}/">{esc(q["title"])}</a><small>{fmt_date(q["date"])}</small></li>')
            else:
                rows.append(f'<li class="soon"><b>{i}</b><span>{esc(q["title"])}</span><small>{fmt_date(q["date"])}</small></li>')
        return (f'<nav class="series glass" aria-label="{esc(s["title"])}, a series"><div class="series-head">'
                f'<span class="eyebrow">Series · part {ps.index(p) + 1} of {len(ps)}</span>'
                f'<a class="series-name" href="/s/{key}/">{esc(s["title"])}</a></div><ol>{"".join(rows)}</ol></nav>')

    def series_page(self, key):
        s = self.series[key]
        listed = [q for q in self.parts(key) if q in self.posts]
        n, total = len(listed), len(self.parts(key))
        head = f'''<section class="cat-head">
  <span class="eyebrow">Series · {n} of {total} {"part" if total == 1 else "parts"} out</span>
  <h1><span class="line"><span>{esc(s["title"])}</span></span></h1>
  <div class="row hero-foot"><p>{esc(s["blurb"])}</p><div class="ic glass">{icon(s.get("category", ""), 34)}</div></div>
</section>'''
        if listed:
            body = head + self.sec("Parts", n) + f'<div class="grid" id="list">{"".join(self.card(q) for q in listed)}</div>'
        else:
            body = head + '<div class="empty glass on"><h2>Part one is on its way</h2><p>The first part of this series comes out soon.</p></div>'
        return self.page(f"/s/{key}/", s["title"], s["blurb"], body, current=s.get("category", ""), page_class="topic")

    def meta_row(self, p, long=False):
        mins = f'{p["minutes"]} min read' if long else f'{p["minutes"]} min'
        return (f'<div class="meta"><time datetime="{p["date"]}">{fmt_date(p["date"])}</time><span class="dot"></span>'
                f'<span>{mins}</span><span class="likes" data-likes="{p["slug"]}" hidden>{HEART}<b></b></span></div>')

    def card(self, p):
        return (f'<a class="card glass lit reveal" href="/p/{p["slug"]}/" data-slug="{p["slug"]}" data-date="{p["date"]}" '
                f'data-title="{esc(p["title"])}">{self.cover(p)}<div class="body"><span class="cat">{esc(self.cats[p["category"]]["title"])}{self.part_label(p)}</span>'
                f'<h3>{esc(p["title"])}</h3><p>{esc(p["summary"])}</p>{self.meta_row(p)}</div></a>')

    def nav(self, current):
        # the dock: Alaṅkāra's (assets/alankara, a pinned copy: `alankara sync . --to assets/alankara`), the portfolio's
        # pattern; each topic is an icon whose name opens beside it, the page you're on in the near-white capsule; no
        # browser tooltips, the names say it. The search button rides at its end.
        links = "".join(
            f'<a href="/c/{k}/"{" class=on aria-current=page" if k == current else ""}>{icon(k, 18, "ic")}'
            f'<span class="lb">{esc(c["title"].replace(" & infra", ""))}</span></a>'
            for k, c in self.cats.items())
        home = ' class="home on" aria-current="page"' if current == "home" else ' class="home"'
        return f'''<nav class="dock" id="nav" aria-label="Site">
  <a{home} href="/" aria-label="Blog home, all posts"><img src="/assets/logo.svg?v={self.v}" width="34" height="34" alt=""></a>
  <div class="tabs">{links}</div>
  <span class="sep"></span>
  <button class="icon-btn" type="button" id="open-search" aria-label="Search (/)">{SEARCH}</button>
</nav>'''

    def footer(self):
        a = self.cfg
        verse = esc(a["shloka"]).replace("\n", "<br>")
        year = max((p["date"].year for p in self.posts), default=a.get("since", 2026))
        links = "".join(
            f'<a class="fl {cls}" href="{esc(url)}"{rel} aria-label="{name}"><span class="ic">{FOOT_ICONS[cls]}</span>'
            f'<span class="lb" aria-hidden="true"><span class="t">{name}</span></span></a>'
            for cls, name, url, rel in (("rss", "RSS", "/feed.xml", ""), ("gh", "GitHub", a["github"], ' rel="me noopener"'),
                                        ("li", "LinkedIn", a["linkedin"], ' rel="me noopener"'), ("x", "X", a["x"], ' rel="me noopener"')))
        return f'''<footer class="signoff">
  <p class="sig">— {esc(a.get("signature", a["author"].split()[0]))}</p>
  <p class="note">{esc(a.get("signoff", ""))}</p>
  <blockquote class="verse"><p lang="sa">{verse}</p><p class="en">{esc(a["shloka_meaning"])}</p><cite>{esc(a["shloka_source"])}</cite></blockquote>
  <div class="row"><span class="small">© {year} · <a class="me" href="{esc(a["author_url"])}">{esc(a["author"])}</a> · written with <a href="https://kirti.theyashsawarkar.dev/">Kīrti</a></span><nav class="links" aria-label="Elsewhere">{links}</nav></div>
</footer>'''

    def page(self, path, title, desc, body, current="", kind="website", extra_head="", page_class="", share=None):
        """share: a post's own {"seo_title", "description", "og_title", "og_image"} for search and link previews."""
        a = self.cfg
        share = share or {}
        full = title if title == a["title"] else f"{title} · {a['author']}"
        if share.get("seo_title"):
            full = share["seo_title"]                   # search: the keyword first, its own length
        desc = share.get("description") or desc
        og_title = share.get("og_title") or title
        og_image = share.get("og_image") or f"{self.base}/assets/og.png"
        url = self.base + path
        likes = os.environ.get("VANMAYA_LIKES_API", a.get("likes_api", ""))   # tests: "" (no real Worker)
        cats = [[k, c["title"].replace(" & infra", ""), icon(k, 16)] for k, c in self.cats.items()]   # every topic, for search
        cfg = json.dumps({"likes": likes, "author": a["author_url"], "cats": cats}, ensure_ascii=False).replace("</", "<\\/")
        return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{esc(full)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">
<meta name="theme-color" content="#000000">
<meta name="color-scheme" content="dark">
<meta property="og:type" content="{kind}">
<meta property="og:title" content="{esc(og_title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:site_name" content="{esc(a["title"])}">
<meta property="og:image" content="{esc(og_image)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{esc(og_image)}">
<link rel="icon" href="/assets/logo.svg?v={self.v}" type="image/svg+xml">
<link rel="alternate" type="application/rss+xml" title="{esc(a["title"])}" href="/feed.xml">
<link rel="preload" href="/assets/fonts/instrument-serif.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/alankara/dock.css?v={self.v}">
<link rel="stylesheet" href="/assets/style.css?v={self.v}">
<script>document.documentElement.classList.add("js");window.VM={cfg}</script>
<script src="/assets/alankara/dock.js?v={self.v}" defer></script>
<script src="/assets/app.js?v={self.v}" defer></script>
{extra_head}</head>
<body class="{page_class}">
<a class="skip" href="#main">Skip to the content</a>
<div class="ambient" aria-hidden="true"><i></i><i></i></div>
<div class="grain" aria-hidden="true"></div>
{self.nav(current)}
<main class="wrap" id="main" tabindex="-1">
{body}
</main>
{self.footer()}
<div class="toast glass" id="toast" role="status" aria-live="polite"></div>
<div class="scrim" id="scrim"></div>
<div class="sheet glass" id="sheet" role="dialog" aria-modal="true" aria-label="Search posts">
  <div class="s-main">
    <label class="field" id="qfield">{SEARCH}<span class="toks" id="qtoks"></span><input id="q" type="search" placeholder="Search posts · # for tags · in: for topics" autocomplete="off" spellcheck="false" aria-label="Search posts, tags and topics" aria-controls="results"><button class="x" type="button" id="q-clear" aria-label="Clear the search">✕</button></label>
    <div class="results" id="results" role="listbox" aria-label="Results"></div>
    <div class="hint" id="qhint"></div>
  </div>
  <aside class="s-prev" id="qprev" aria-hidden="true"></aside>
</div>
</body>
</html>
'''

    def sec(self, title, n):
        return f'''<div class="sec reveal"><h2>{esc(title)}<sup>{n}</sup></h2>
  <div class="sortbtn"><button class="glass" type="button" aria-haspopup="menu" aria-expanded="false">Sort <b>Newest</b><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
  <div class="menu glass" role="menu"></div></div></div>'''

    def home(self):
        a, ps = self.cfg, self.posts
        hero = f'''<section class="hero">
  <span class="eyebrow">{esc(a["sanskrit"])} · a new post most days</span>
  <h1><span class="line"><span>Things I built,</span></span><span class="line"><span><em>and what broke.</em></span></span></h1>
  <div class="hero-foot">
    <p>{esc(a["description"])}</p>
    <div class="stats"><div class="stat glass"><b>{len(ps)}</b><span>{"post" if len(ps) == 1 else "posts"}</span></div><div class="stat glass"><b>{len({p["category"] for p in ps}) or len(self.cats)}</b><span>topics</span></div><div class="stat glass" id="stat-likes" hidden><b></b><span>likes</span></div></div>
  </div>
</section>'''
        if not ps:
            body = hero + '''<div class="empty glass reveal on"><h2>The first posts land this week</h2>
<p>Things I built and what broke: my own desktop, tools and agents. Follow along with <a href="/feed.xml">RSS</a>.</p></div>'''
            return self.page("/", a["title"], a["description"], body, current="home", page_class="home")
        f = ps[0]
        featured = f'''<a class="featured glass lit reveal" href="/p/{f["slug"]}/" data-slug="{f["slug"]}">{self.cover(f)}
  <div class="body"><span class="cat">Latest · {esc(self.cats[f["category"]]["title"])}</span><h2>{esc(f["title"])}</h2><p>{esc(f["summary"])}</p>
  <div class="read">{self.meta_row(f, long=True)}<span class="go">Read<i aria-hidden="true">→</i></span></div></div></a>'''
        rest = ps[1:]
        grid = (self.sec("All posts", len(rest)) + f'<div class="grid" id="list">{"".join(self.card(p) for p in rest)}</div>') if rest else ""
        ld = {"@context": "https://schema.org", "@type": "Blog", "name": a["title"], "url": self.base + "/",
              "author": {"@type": "Person", "name": a["author"], "url": a["author_url"]}}
        return self.page("/", a["title"], a["description"], hero + featured + grid, current="home", page_class="home",
                         extra_head=f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>\n')

    def category(self, key):
        c, ps = self.cats[key], [p for p in self.posts if p["category"] == key]
        n = len(ps)
        head = f'''<section class="cat-head">
  <span class="eyebrow">Topic · {n} {"post" if n == 1 else "posts"}</span>
  <h1><span class="line"><span>{esc(c["title"])}</span></span></h1>
  <div class="row hero-foot"><p>{esc(c["blurb"])}</p><div class="ic glass">{icon(key, 34)}</div></div>
</section>'''
        if ps:
            body = head + self.sec("Posts", n) + f'<div class="grid" id="list">{"".join(self.card(p) for p in ps)}</div>'
        else:
            body = head + '<div class="empty glass on"><h2>Nothing here yet</h2><p>The first post in this topic is on its way.</p></div>'
        return self.page(f"/c/{key}/", c["title"], c["blurb"], body, current=key, page_class="topic")

    def article(self, p, upcoming=False):
        a = self.cfg
        cat = self.cats[p["category"]]
        toc = ""
        if len(p["heads"]) >= 2:
            toc = ('<aside class="toc" aria-label="On this page"><b>On this page</b><div class="toc-list">'
                   '<span class="toc-line" aria-hidden="true"></span><span class="toc-mark" aria-hidden="true"></span>'
                   + "".join(f'<a href="#{h}" data-h="{h}">{esc(plain(t))}</a>' for h, t in p["heads"]) + "</div></aside>")
        others = [q for q in self.posts if q["slug"] != p["slug"]]
        others.sort(key=lambda q: (q["category"] == p["category"], q["date"]), reverse=True)
        nxt = others[:3]
        more = (f'<section class="next"><div class="sec"><h2>Read next</h2></div><div class="grid three">'
                f'{"".join(self.card(q) for q in nxt)}</div></section>') if nxt else ""
        # the post's tags: its topic, its tool and any tags it declares; each opens search filtered by it
        tags = [p["tool"], *p["tags"]] if p["tool"] else list(p["tags"])
        seen, chips = set(), []
        for t in tags:
            if t.lower() in seen:
                continue
            seen.add(t.lower())
            chips.append(f'<button class="chip" type="button" data-tag="{esc(t)}" aria-label="Search posts tagged {esc(t)}">{esc(t)}</button>')
        topic = (f'<button class="chip" type="button" data-topic="{p["category"]}" aria-label="Search posts in {esc(cat["title"])}">'
                 f'{esc(cat["title"])}</button>')
        body = f'''<article class="post" data-slug="{p["slug"]}" data-title="{esc(p["title"])}">
<header class="art-head">
  <div class="cats">{topic}{"".join(chips)}</div>
  <h1>{esc(p["title"])}</h1>
  <p class="sub">{esc(p["summary"])}</p>
  <div class="byline glass"><a class="av" href="{esc(a["author_url"])}" aria-hidden="true" tabindex="-1">YS</a><span><a class="me" href="{esc(a["author_url"])}">{esc(a["author"])}</a> · <time datetime="{p["date"]}">{fmt_date(p["date"], year=True)}</time> · {p["minutes"]} min read</span></div>
</header>
{self.cover(p, "art-cover cover")}
{self.series_box(p)}
<div class="art{" no-toc" if not toc else ""}">
  {toc or "<div></div>"}
  <div class="prose" id="prose">{p["body"]}</div>
  <div></div>
</div>
</article>
{more}
<div class="fab" id="dock">
  <button class="sp top" type="button" id="to-top" aria-label="Back to the top"><span class="in"><span class="ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></span><span class="lb" aria-hidden="true"><span class="t">Back to the top</span></span></span></button>
  <button class="sp like" type="button" id="like" aria-pressed="false" data-slug="{p["slug"]}"><span class="in"><span class="ic">
    <span class="heart" aria-hidden="true"><svg class="line" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20Z"/></svg><svg class="fill" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20Z"/></svg></span>
    <small class="num" hidden><span id="likes-num"></span></small></span><span class="lb" aria-hidden="true"><span class="t label">Like</span></span></span></button>
  <button class="sp share" type="button" id="share" aria-label="Share"><span class="in"><span class="ic"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg></span><span class="lb" aria-hidden="true"><span class="t">Share</span></span></span></button>
</div>'''
        ld = {"@context": "https://schema.org", "@type": "BlogPosting", "headline": p["title"], "description": p["summary"],
              "datePublished": str(p["date"]), "url": f"{self.base}/p/{p['slug']}/", "wordCount": p["words"],
              "author": {"@type": "Person", "name": a["author"], "url": a["author_url"]}}
        head = ('<meta name="robots" content="noindex">\n' if upcoming else "") + (
                f'<meta property="article:published_time" content="{p["date"]}">\n'
                f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>\n')
        og = p["og"] or p["cover"]
        share = {"seo_title": p["seo_title"], "description": p["description"], "og_title": p["og_title"],
                 "og_image": f"{self.base}/media/{og}" if og else ""}
        return self.page(f"/p/{p['slug']}/", p["title"], p["summary"], body, current=p["category"], kind="article",
                         extra_head=head, page_class="reading", share=share)

    def not_found(self):
        body = '''<section class="cat-head"><span class="eyebrow">404</span>
<h1><span class="line"><span>Nothing here.</span></span></h1>
<div class="row hero-foot"><p>This page moved or never was. Search for it, or start from <a href="/">all posts</a>.</p></div></section>'''
        return self.page("/404.html", "Page not found", "This page doesn't exist.", body)

    def index_json(self):
        return json.dumps([{"s": p["slug"], "t": p["title"], "d": p["summary"], "c": p["category"],
                            "ct": self.cats[p["category"]]["title"], "o": p["tool"], "g": p["tags"], "date": str(p["date"]),
                            "m": p["minutes"], "i": f"/media/{p['cover']}"}
                           for p in self.posts], ensure_ascii=False, separators=(",", ":"))

    def feed(self):
        a = self.cfg
        items = "".join(f'''
  <item><title>{esc(p["title"])}</title><link>{self.base}/p/{p["slug"]}/</link><guid>{self.base}/p/{p["slug"]}/</guid>
    <pubDate>{dt.datetime.combine(p["date"], dt.time(9, 0), dt.timezone(dt.timedelta(hours=5, minutes=30))).strftime("%a, %d %b %Y %H:%M:%S %z")}</pubDate>
    <category>{esc(self.cats[p["category"]]["title"])}</category><description>{esc(p["summary"])}</description>
    <content:encoded><![CDATA[{p["body"].replace("]]>", "]]]]><![CDATA[>")}]]></content:encoded></item>''' for p in self.posts[:30])
        return f'''<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom">
<channel><title>{esc(a["title"])}</title><link>{self.base}/</link><description>{esc(a["description"])}</description>
<language>en</language><atom:link href="{self.base}/feed.xml" rel="self" type="application/rss+xml"/>{items}
</channel></rss>
'''

    def sitemap(self):
        urls = (["/"] + [f"/c/{k}/" for k in self.cats] + [f"/s/{k}/" for k in self.series]
                + [f"/p/{p['slug']}/" for p in self.posts])
        last = {f"/p/{p['slug']}/": str(p["date"]) for p in self.posts}
        body = "".join(f"<url><loc>{self.base}{u}</loc>{f'<lastmod>{last[u]}</lastmod>' if u in last else ''}</url>" for u in urls)
        return f'<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{body}</urlset>\n'


def asset_hash():
    h = hashlib.sha256()
    for name in ("style.css", "app.js", "logo.svg", "alankara/dock.css", "alankara/dock.js"):
        with open(os.path.join(ROOT, "assets", name), "rb") as f:
            h.update(f.read())
    return h.hexdigest()[:10]


CONFIG = os.path.join(ROOT, "blog.toml")


def build(out, posts_dir, cfg_path=CONFIG):
    with open(cfg_path, "rb") as f:
        cfg = tomllib.load(f)
    every = load_posts(posts_dir, cfg["categories"], cfg.get("series", {}))
    day = today(cfg)
    posts = [p for p in every if p["date"] <= day]          # listed: home, categories, search, feed, sitemap
    upcoming = [p for p in every if p["date"] > day]        # their pages are up (posts scheduled to link them
    site = Site(cfg, posts, asset_hash(), every)            # work), listed from their day, unindexed till then
    files = {
        "index.html": site.home(), "404.html": site.not_found(), "feed.xml": site.feed(),
        "sitemap.xml": site.sitemap(), "index.json": site.index_json(), "CNAME": cfg["domain"] + "\n",
        "robots.txt": f"User-agent: *\nAllow: /\nSitemap: https://{cfg['domain']}/sitemap.xml\n",
        ".nojekyll": "",
    }
    for k in cfg["categories"]:
        files[f"c/{k}/index.html"] = site.category(k)
    for k in cfg.get("series", {}):
        files[f"s/{k}/index.html"] = site.series_page(k)
    for p in posts:
        files[f"p/{p['slug']}/index.html"] = site.article(p)
    for p in upcoming:
        files[f"p/{p['slug']}/index.html"] = site.article(p, upcoming=True)
    if os.path.isdir(out):
        shutil.rmtree(out)
    for rel, text in files.items():
        path = os.path.join(out, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    shutil.copytree(os.path.join(ROOT, "assets"), os.path.join(out, "assets"))
    media = os.path.join(posts_dir, "media")
    if os.path.isdir(media):
        shutil.copytree(media, os.path.join(out, "media"))
    return posts


def same_tree(a, b):
    cmp = filecmp.dircmp(a, b)
    if cmp.left_only or cmp.right_only or cmp.funny_files:
        return False
    _, mismatch, errors = filecmp.cmpfiles(a, b, cmp.common_files, shallow=False)
    return not mismatch and not errors and all(same_tree(os.path.join(a, d), os.path.join(b, d)) for d in cmp.common_dirs)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build the blog into docs/.")
    ap.add_argument("--check", action="store_true", help="exit 1 if docs/ is out of date")
    ap.add_argument("--posts", default=os.path.join(ROOT, "posts"), help="the posts folder (default: posts/)")
    ap.add_argument("--out", default=os.path.join(ROOT, "docs"), help="where to write (default: docs/)")
    args = ap.parse_args(argv)
    try:
        if args.check:
            with tempfile.TemporaryDirectory() as tmp:
                build(os.path.join(tmp, "docs"), args.posts)
                if not os.path.isdir(args.out) or not same_tree(os.path.join(tmp, "docs"), args.out):
                    print("docs/ is out of date: run python3 scripts/build.py", file=sys.stderr)
                    return 1
            print("docs/ is up to date")
            return 0
        posts = build(args.out, args.posts)
    except PostError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    print(f"{os.path.relpath(args.out)}/: {len(posts)} post{'s' if len(posts) != 1 else ''}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
