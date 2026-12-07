# vanmaya

<!-- identity -->
<p align="center">
  <img alt="vanmaya logo" src="assets/logo.svg" width="120">
</p>

<p align="center">
  <b>अनुद्वेगकरं वाक्यं सत्यं प्रियहितं च यत्।<br>
  स्वाध्यायाभ्यसनं चैव वाङ्मयं तप उच्यते।।</b><br>
  <i>Words that cause no distress, that are true, pleasant and beneficial, and the regular practice of study: this is called the austerity of speech (vāṅmaya tapas).</i><br>
  <sub>Bhagavad Gītā 17.15</sub>
</p>
<!-- /identity -->

**My blog, at [blogs.theyashsawarkar.dev](https://blogs.theyashsawarkar.dev).**
Notes from building my own desktop, tools and agents: the problem, how it was
solved, the code and the numbers. Posts are drafted by
[Kīrti](https://github.com/Theyashsawarkar/kirti) and go out only after I've
read them.

*Vāṅmaya* (वाङ्मय) means "made of words": literature, all that is spoken and
written. The verse above names it.

## What's in it

- **Topics:** Linux desktop, AI agents, Backend & infra, Mobile and Devlog,
  each with its own page; every post is tagged with the tool it's about.
- **Search** (`/` or `Ctrl+K`): any case, words in any order, by topic.
  **Sort** every list: newest, oldest, most liked, title A–Z and Z–A.
- **Likes** with no sign-in: one per browser, counted by a small Cloudflare
  Worker (`worker/`) that keeps no personal data.
- **Picks up where you left off:** going back from another site lands where
  you were, and a half-read post offers to resume.
- RSS (`/feed.xml`), a sitemap, link previews, and pages that work without
  JavaScript.

## How it's built

```
posts/*.md          the posts (Markdown with TOML front matter; drafts = true are never built)
posts/media/        their images
blog.toml           the site: title, topics, links, the likes address, the verse
scripts/build.py    writes docs/ (GitHub Pages); --check says whether docs/ is current
assets/             style.css, app.js, the logo and the fonts (self-hosted)
worker/             the likes Worker and its D1 schema
```

```sh
python3 scripts/build.py                     # build docs/
python3 -m unittest discover -s tests        # the builder's tests
node --test worker/test.mjs                  # the likes Worker's tests
scripts/test-browser.sh                      # walk the site in headless Chromium
```

A post:

```markdown
+++
title = "A bot that must never post twice"
summary = "One line under the title and on its card."
date = 2026-12-07
category = "ai"
tool = "Kīrti"
+++
Text, `## sections` (they make the contents list), code blocks, lists,
> quotes, and callouts:

> [!note]
> Something worth stopping for.
```

## Licence

MIT. The fonts are Instrument Serif, Inter, JetBrains Mono and Tiro Devanagari
Sanskrit, all under the SIL Open Font License.
