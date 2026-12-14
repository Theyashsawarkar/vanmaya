+++
title = "I gave my site's accent colour three jobs, then took two back"
summary = "vaikhari's website moved to Vayu's Spatial look twice in one release. The second pass cut the tool's colour from three places to one, and the site now publishes itself to AWS."
date = 2027-01-02
category = "devlog"
tool = "vaikhari"
cover = "i-gave-my-sites-accent-colour-three-jobs-then-took-two-back.png"
+++
The changelog for vaikhari's next release has two lines that disagree. The older one says the website uses the tool's own colour only as its signature: "the logo's glow, the shloka's line, the release dots." The newer one, right above it, says: "No glow behind the logo, no coloured line beside the verse."

Both are unreleased, and both are mine. This post is about the gap between them. It also covers the plumbing that changed at the same time: one site builder shared by a family of tools, and a site that now publishes itself to AWS on every push.

## The first pass: graphite glass

[vaikhari](https://vaikhari.theyashsawarkar.dev/) is a terminal tool. You write a post once and send it to X and LinkedIn, with a live preview of each, drafts and a schedule. It also has an MCP server, so an agent can draft posts for you, and you approve every one. Its website is built from its own README, CHANGELOG and ADRs by `scripts/build-site.py`.

The first pass gave the site Vayu's Spatial look. Vayu is the Wayland desktop these tools belong to. Spatial means graphite glass, a floating nav bar, near-white for links and the main button, and no all-caps labels. The tool's own colour was kept rare: three places, as a signature.

## The second pass: closer to Vayu's own site

The next commit moved the site closer to Vayu's own. The tool's screenshot is blurred behind the page. The hero is centred, with the logo and the verse. The page you're on is a white pill, "On this page" and the footer are glass panels, and releases are cards. That commit also removed two of the three accents.

The design note at the top of the stylesheet now reads:

```css
/* Vayu's Spatial look: graphite glass floating over the tool's own
   screenshot, blurred far out of focus; very round; where you are is a
   near-white pill or brighter glass; no glows; colour only where it means
   something. The tool's own colour (--tool) is only its signature: the
   release dots. */
```

So `--tool` has one job left, the dot beside each release on the timeline:

```css
.release:after{content:"";position:absolute;left:-28px;top:30px;width:11px;height:11px;border-radius:50%;background:var(--tool);box-shadow:0 0 0 4px var(--crust)}
```

The "you are here" marker isn't coloured either. It uses the accent, which is near-white:

```css
--accent:#f4f4f2;
.top nav a.on{background:var(--accent);color:var(--crust);font-weight:600}
```

## The backdrop is the tool itself

The blur behind every page is the tool's own screenshot. The builder takes the first block of screenshots above the README's first section and uses it as the hero picture. The same image, blurred, becomes the backdrop:

```python
    # The first block of screenshots above the first section is the hero's
    # picture (and, blurred, the page's backdrop); the rest stay in the page.
    blocks = re.findall(r'(?s)<p align="center">(?:(?!</p>).)*?assets/screenshots/.*?</p>', readme.split("\n## ")[0])
```

```css
.backdrop:before{content:"";position:absolute;inset:-12%;background:center/cover no-repeat;filter:blur(64px) saturate(1.25) brightness(.62);transform:translateZ(0)}
.backdrop:after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,rgba(14,15,17,.25),rgba(14,15,17,.8) 60%,var(--crust))}
```

With 64px of blur and the brightness at 62%, the screenshot becomes light and colour with no detail. The gradient fades it to graphite further down. The page's tint comes from the tool's own screen, not from a colour someone picked for it.

One detail is worth copying. The image's address isn't in `site.css`. It's written into each page:

```python
    # set here, in the page, so the address is relative to the page (a url() in a custom property resolves against site.css)
    shotvar = f'.backdrop:before{{background-image:url("{up}{shot}")}}' if shot else ""
```

Pages sit at different depths, and `{up}` is the relative prefix back to the root. The comment explains the choice: a `url()` stored in a custom property resolves against the stylesheet, so the path would be wrong. Setting `background-image` on the rule itself, in the page's own `<style>`, keeps the path relative to the page.

If a tool has no screenshot, the backdrop falls back to a soft wash of the tool's colour from the top:

```css
.backdrop.none:before{background:radial-gradient(60% 50% at 50% 0%,color-mix(in srgb,var(--tool) 22%,transparent),transparent 70%);filter:none}
```

## One file in every repo

The builder's docstring sets the rule for it:

> The same file lives in every repository of the family (Vayu's tools): change it in one, copy it to all.

It uses the standard library only. `--check` exits 1 if `docs/` would change, and CI fails when `docs/` is out of date. The footer lists the whole family in one glass panel, and in this round pranali ("one pipe from agents to tools") joined the list. The builder also passes ruff now. Since the same file is copied into every repo, a lint fix made here is a fix for all of them.

## Publishing without stored keys

The last commit publishes `docs/` to S3 and CloudFront on every push to main that touches it:

```yaml
permissions:
  contents: read
  id-token: write
```

```sh
host=$(tr -d '[:space:]' < docs/CNAME)
aws s3 sync docs/ "s3://$BUCKET/$host/" --delete --exclude CNAME --exclude .nojekyll
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/$host/*" --query Invalidation.Id --output text
```

The AWS role comes from GitHub OIDC, so no keys are stored. The role, bucket and distribution are the repo's Actions variables. Each site syncs to its own prefix, named after the host in `docs/CNAME`, and only that prefix is invalidated. The job refuses to run if `docs/CNAME` names a host outside my own domain, so a mistyped CNAME can't overwrite another site's folder.

## Also in this release

- The terminal screen has the Spatial look too: rounder cards and controls, and without [varna](https://github.com/Theyashsawarkar/varna), Vayu's Spatial colours.
- Preview headings are in sentence case, with no all-caps labels.
- The website's nav stays on one line on a phone.

The code is at [github.com/Theyashsawarkar/vaikhari](https://github.com/Theyashsawarkar/vaikhari).

## What the change shows

On a page that's all graphite and near-white, any colour pulls the eye. Spread across a glow, a line and a set of dots, the tool's colour was three things competing. Kept to the release dots alone, it marks one thing: where the tool has shipped. If you build a dark glass UI, pick the one place your colour means something and keep it there.
