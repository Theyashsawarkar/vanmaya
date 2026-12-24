"""The builder: Markdown, posts, drafts, pages and --check."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build

FIX = os.path.join(ROOT, "tests", "fixtures", "posts")
with open(os.path.join(ROOT, "blog.toml"), "rb") as f:
    CATS = tomllib.load(f)["categories"]


def post(text, name="a-post.md"):
    d = tempfile.mkdtemp()
    path = os.path.join(d, name)
    with open(path, "w") as f:
        f.write(text)
    return path


class Markdown(unittest.TestCase):
    def test_blocks(self):
        out, heads = build.markdown("Intro.\n\n## First part\n\n- a\n- b\n\n1. x\n2. y\n\n> quoted\n\n---\n\n### Small\n")
        self.assertIn("<p>Intro.</p>", out)
        self.assertIn('<h2 id="first-part">First part</h2>', out)
        self.assertIn("<ul><li>a</li><li>b</li></ul>", out)
        self.assertIn("<ol><li>x</li><li>y</li></ol>", out)
        self.assertIn("<blockquote><p>quoted</p></blockquote>", out)
        self.assertIn("<hr>", out)
        self.assertEqual(heads, [("first-part", "First part")])

    def test_inline(self):
        self.assertEqual(build.inline("**b** *i* `x<y` [l](https://e.com)"),
                         '<strong>b</strong> <em>i</em> <code>x&lt;y</code> <a href="https://e.com" rel="noopener">l</a>')

    def test_html_is_escaped_and_bad_links_dropped(self):
        out, _ = build.markdown('<script>alert(1)</script> [x](javascript:alert(1))')
        self.assertNotIn("<script>", out)
        self.assertIn('href="#"', out)

    def test_code_block_and_callout(self):
        out, _ = build.markdown("```python\nif a < b:\n    pass\n```\n\n> [!warning]\n> Careful **now**.")
        self.assertIn('<span class="lang">python</span>', out)
        self.assertIn("&lt;", out)
        self.assertIn('class="callout glass warning"', out)
        self.assertIn("<strong>now</strong>", out)

    def test_same_heading_twice_gets_its_own_id(self):
        _, heads = build.markdown("## Notes\n\n## Notes")
        self.assertEqual([h for h, _ in heads], ["notes", "notes-2"])


class Posts(unittest.TestCase):
    def test_reads_front_matter(self):
        p = build.parse_post(os.path.join(FIX, "never-post-twice.md"), CATS)
        self.assertEqual(p["category"], "ai")
        self.assertEqual(p["tool"], "Kīrti")
        self.assertEqual(len(p["heads"]), 3)

    def test_refuses_bad_posts(self):
        good = '+++\ntitle = "T"\nsummary = "S"\ndate = 2026-12-07\ncategory = "ai"\n+++\nBody\n'
        build.parse_post(post(good), CATS)
        for bad, why in [(good.replace('category = "ai"', 'category = "cooking"'), "unknown category"),
                         (good.replace('summary = "S"\n', ""), "missing summary"),
                         (good.replace("2026-12-07", '"yesterday"'), "date must be"),
                         ("no front matter", "front matter")]:
            with self.assertRaisesRegex(build.PostError, why):
                build.parse_post(post(bad), CATS)
        with self.assertRaisesRegex(build.PostError, "slug"):
            build.parse_post(post(good, "Bad Name.md"), CATS)
        with self.assertRaisesRegex(build.PostError, "unknown series"):
            build.parse_post(post(good.replace('category = "ai"', 'category = "ai"\nseries = "nope"')), CATS, {"aws": {}})

    def test_a_published_post_needs_its_real_cover(self):
        good = '+++\ntitle = "T"\nsummary = "S"\ndate = 2026-12-07\ncategory = "ai"\n+++\nBody\n'
        folder = os.path.dirname(post(good))                     # no cover at all
        with self.assertRaisesRegex(build.PostError, "needs a cover"):
            build.load_posts(folder, CATS)
        folder = os.path.dirname(post(good.replace('category = "ai"', 'category = "ai"\ncover = "gone.png"')))
        with self.assertRaisesRegex(build.PostError, "missing"):   # named, but not there
            build.load_posts(folder, CATS)
        folder = os.path.dirname(post(good.replace('category = "ai"', 'category = "ai"\ndraft = true')))
        self.assertEqual(build.load_posts(folder, CATS), [])     # a draft may wait for its cover

    def test_drafts_are_left_out_and_newest_is_first(self):
        posts = build.load_posts(FIX, CATS)
        slugs = [p["slug"] for p in posts]
        self.assertNotIn("draft-one", slugs)
        self.assertEqual([p["date"] for p in posts], sorted((p["date"] for p in posts), reverse=True))


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class Site(unittest.TestCase):
    def test_builds_every_page(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "docs")
            build.build(out, FIX)
            for rel in ("index.html", "404.html", "feed.xml", "sitemap.xml", "index.json", "CNAME",
                        "c/ai/index.html", "p/never-post-twice/index.html", "assets/style.css", "assets/fonts/inter.woff2"):
                self.assertTrue(os.path.exists(os.path.join(out, rel)), rel)
            self.assertFalse(os.path.exists(os.path.join(out, "p/draft-one")))
            with open(os.path.join(out, "p/never-post-twice/index.html")) as f:
                page = f.read()
            self.assertIn('href="https://theyashsawarkar.dev/"', page)       # the name opens the portfolio
            self.assertIn('id="like"', page)
            # the real cover, never a blurred stand-in
            self.assertRegex(page, r'<div class="art-cover cover" style="view-transition-name:c-never-post-twice[^"]*">'
                                   r'<picture>.*?<img class="sm" src="/media/never-post-twice.png" alt="[^"]+" '
                                   r'width="\d+" height="\d+" loading="eager" fetchpriority="high"')
            home = read(os.path.join(out, "index.html"))
            self.assertEqual(home.count('fetchpriority="high"'), 1, "only the cover above the fold is fetched first")
            self.assertIn('loading="lazy"', home)
            for rel in ("index.html", "p/never-post-twice/index.html", "assets/style.css", "assets/app.js"):
                with open(os.path.join(out, rel)) as f:
                    self.assertNotRegex(f.read(), r"art-(linux|ai|backend|mobile|devlog)|has-img|--art", rel)
            self.assertIn("स्वाध्यायाभ्यसनं", page)                             # the verse in the footer
            self.assertNotIn("feed.xml\" title=\"RSS", page.split("<nav")[1].split("</nav>")[0])  # no RSS in the nav
            # the nav is Alaṅkāra's dock: its pinned copy ships, its stylesheet before ours, its script before app.js
            for rel in ("assets/alankara/dock.css", "assets/alankara/dock.js", "assets/alankara/alankara.json"):
                self.assertTrue(os.path.exists(os.path.join(out, rel)), rel)
            self.assertLess(page.index("/assets/alankara/dock.css"), page.index("/assets/style.css"))
            self.assertLess(page.index("/assets/alankara/dock.js"), page.index("/assets/app.js"))
            self.assertIn('<a href="/c/ai/" class=on aria-current=page><svg class="ic"', page)   # its topic is current
            # the post's tags are buttons that open search: topic, tool, then its own tags (no repeats)
            self.assertIn('data-topic="ai"', page)
            for tag in ("Kīrti", "social", "reliability"):
                self.assertIn(f'data-tag="{tag}"', page)
            with open(os.path.join(out, "index.json")) as f:
                post = next(p for p in json.load(f) if p["s"] == "never-post-twice")
            self.assertEqual(post["g"], ["social", "reliability"])
            self.assertNotIn("/", post["t"], "t is the title")                 # search's small cover is th, not t
            self.assertTrue(post["th"].startswith("/media/"), post["th"])

    def test_index_json_covers_resolve_on_the_blog(self):
        # index.json is read by other sites (the portfolio's Blog page): each cover `i` is a path on the blog,
        # and resolved against the blog's own address it must be a file this build wrote.
        from urllib.parse import urljoin, urlsplit
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "docs")
            build.build(out, FIX)
            with open(os.path.join(ROOT, "blog.toml"), "rb") as f:
                base = "https://" + tomllib.load(f)["domain"] + "/"
            with open(os.path.join(out, "index.json")) as f:
                posts = json.load(f)
            self.assertTrue(posts)
            for p in posts:
                self.assertIn("i", p, p["s"])
                url = urlsplit(urljoin(base, p["i"]))
                self.assertEqual(url.netloc, urlsplit(base).netloc, p["i"])
                self.assertTrue(url.path.startswith("/media/"), p["i"])
                self.assertTrue(os.path.isfile(os.path.join(out, url.path.lstrip("/"))), f"{p['i']} is not in the build")

    def test_a_post_dated_ahead_has_its_page_but_is_listed_from_its_day(self):
        with tempfile.TemporaryDirectory() as tmp:
            posts = os.path.join(tmp, "posts")
            os.makedirs(os.path.join(posts, "media"))
            for slug, day in (("made-up-old", "2026-12-01"), ("made-up-ahead", "2026-12-20")):
                with open(os.path.join(posts, "media", slug + ".png"), "wb") as f:
                    f.write(b"\x89PNG made up")
                with open(os.path.join(posts, slug + ".md"), "w") as f:
                    f.write(f'+++\ntitle = "{slug}"\nsummary = "A made-up post."\ndate = {day}\ncategory = "backend"\n'
                            f'cover = "{slug}.png"\n+++\nBody.\n')
            out = os.path.join(tmp, "docs")
            old = os.environ.get("VANMAYA_TODAY")
            try:
                os.environ["VANMAYA_TODAY"] = "2026-12-14"
                build.build(out, posts)
                page = read(os.path.join(out, "p/made-up-ahead/index.html"))
                self.assertIn('<meta name="robots" content="noindex">', page, "its link works, search engines wait")
                for rel in ("index.html", "feed.xml", "sitemap.xml", "index.json", "c/backend/index.html",
                            "p/made-up-old/index.html"):
                    self.assertNotIn("made-up-ahead", read(os.path.join(out, rel)), rel)
                os.environ["VANMAYA_TODAY"] = "2026-12-20"   # its day: listed everywhere, indexable
                build.build(out, posts)
                self.assertIn("made-up-ahead", read(os.path.join(out, "index.html")))
                self.assertIn("made-up-ahead", read(os.path.join(out, "feed.xml")))
                self.assertNotIn("noindex", read(os.path.join(out, "p/made-up-ahead/index.html")))
            finally:
                if old is None:
                    os.environ.pop("VANMAYA_TODAY", None)
                else:
                    os.environ["VANMAYA_TODAY"] = old

    def test_a_series_links_its_parts_and_names_the_coming_ones(self):
        with tempfile.TemporaryDirectory() as tmp:
            posts = os.path.join(tmp, "posts")
            os.makedirs(os.path.join(posts, "media"))
            for slug, day in (("made-up-one", "2026-12-01"), ("made-up-two", "2026-12-10"), ("made-up-three", "2026-12-20")):
                with open(os.path.join(posts, "media", slug + ".png"), "wb") as f:
                    f.write(b"\x89PNG made up")
                with open(os.path.join(posts, slug + ".md"), "w") as f:
                    f.write(f'+++\ntitle = "Title {slug}"\nsummary = "A made-up post."\ndate = {day}\ncategory = "cloud"\n'
                            f'series = "aws"\ncover = "{slug}.png"\n+++\nBody.\n')
            out = os.path.join(tmp, "docs")
            old = os.environ.get("VANMAYA_TODAY")
            try:
                os.environ["VANMAYA_TODAY"] = "2026-12-14"
                build.build(out, posts)
                two = read(os.path.join(out, "p/made-up-two/index.html"))
                self.assertIn("Series · part 2 of 3", two)
                self.assertIn('href="/p/made-up-one/"', two)                  # an earlier part, linked
                self.assertIn("Title made-up-three", two)                     # the coming part is named...
                self.assertNotIn("made-up-three/", two)                       # ...but its page isn't linked yet
                self.assertIn('href="/s/aws/"', two)
                page = read(os.path.join(out, "s/aws/index.html"))
                self.assertIn("2 of 3 parts out", page)
                self.assertNotIn("made-up-three/", page)
                self.assertIn("/s/aws/", read(os.path.join(out, "sitemap.xml")))
                self.assertIn("Shipping on AWS 1/3", read(os.path.join(out, "c/cloud/index.html")))
            finally:
                if old is None:
                    os.environ.pop("VANMAYA_TODAY", None)
                else:
                    os.environ["VANMAYA_TODAY"] = old

    def test_a_post_has_its_own_search_title_and_link_preview(self):
        with tempfile.TemporaryDirectory() as tmp:
            posts = os.path.join(tmp, "posts")
            os.makedirs(os.path.join(posts, "media"))
            for f in ("made-up.png", "made-up-og.png"):
                with open(os.path.join(posts, "media", f), "wb") as fh:
                    fh.write(b"\x89PNG made up")
            with open(os.path.join(posts, "made-up.md"), "w") as f:
                f.write('+++\ntitle = "The hook"\nsummary = "A made-up post."\ndate = 2026-12-01\ncategory = "ai"\n'
                        'cover = "made-up.png"\nog = "made-up-og.png"\nseo_title = "Keyword first: the plain title"\n'
                        'description = "What the reader gets."\nog_title = "The social hook"\n+++\nBody.\n')
            out = os.path.join(tmp, "docs")
            build.build(out, posts)
            page = read(os.path.join(out, "p/made-up/index.html"))
            self.assertIn("<title>Keyword first: the plain title</title>", page)
            self.assertIn('<meta name="description" content="What the reader gets.">', page)
            self.assertIn('<meta property="og:title" content="The social hook">', page)
            self.assertIn('content="https://blogs.theyashsawarkar.dev/media/made-up-og.png"', page)
            self.assertIn("<h1>The hook</h1>", page)                       # the page itself keeps its title
            os.remove(os.path.join(posts, "media", "made-up-og.png"))
            with self.assertRaisesRegex(build.PostError, "link-preview image"):
                build.build(out, posts)

    def test_empty_blog_has_an_empty_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            build.build(os.path.join(tmp, "docs"), os.path.join(tmp, "none"))
            with open(os.path.join(tmp, "docs", "index.html")) as f:
                self.assertIn("The first posts land this week", f.read())

    def test_check_sees_a_stale_docs(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "docs")
            self.assertEqual(build.main(["--posts", FIX, "--out", out]), 0)
            self.assertEqual(build.main(["--check", "--posts", FIX, "--out", out]), 0)
            with open(os.path.join(out, "index.html"), "a") as f:
                f.write("x")
            self.assertEqual(build.main(["--check", "--posts", FIX, "--out", out]), 1)


@unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
class SmoothImages(unittest.TestCase):
    def test_sized_copies_follow_the_cover_and_a_replaced_one_drops_the_old(self):
        with tempfile.TemporaryDirectory() as media:
            src = os.path.join(media, "made-up.png")
            def paint(colour):
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color={colour}:s=640x360",
                                "-frames:v", "1", src], check=True, timeout=60)
            paint("red")
            self.assertEqual(build.png_size(src), (640, 360))
            sets = build.variants(media, "made-up.png")
            self.assertRegex(sets["webp"], r"^/media/sized/made-up-[0-9a-f]{8}-400\.webp 400w, /media/sized/made-up-[0-9a-f]{8}-600\.webp 600w$")
            self.assertIn("avif", sets)                                        # never wider than the picture itself
            first = sorted(os.listdir(os.path.join(media, "sized")))
            self.assertEqual(len(first), 4)
            paint("blue")                                                      # the same name, a new picture
            build.variants(media, "made-up.png")
            second = sorted(os.listdir(os.path.join(media, "sized")))
            self.assertEqual(len(second), 4)
            self.assertFalse(set(first) & set(second), "the old copies are gone")

    def test_a_file_that_isnt_a_png_gets_no_size_and_no_copies(self):
        with tempfile.TemporaryDirectory() as media:
            with open(os.path.join(media, "x.png"), "wb") as f:
                f.write(b"\x89PNG made up")
            self.assertIsNone(build.png_size(os.path.join(media, "x.png")))
            self.assertEqual(build.variants(media, "x.png"), {})


if __name__ == "__main__":
    unittest.main()
