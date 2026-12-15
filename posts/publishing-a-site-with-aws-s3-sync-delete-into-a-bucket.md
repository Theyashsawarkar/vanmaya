+++
title = "Publishing a site with aws s3 sync --delete into a bucket other sites share"
summary = "raga's website now publishes to S3 + CloudFront on every push. The upload deletes files, its target comes from a one-line file, and no AWS keys are stored."
date = 2026-12-26
category = "cloud"
series = "aws"
tool = "raga"
cover = "publishing-a-site-with-aws-s3-sync-delete-into-a-bucket.png"
+++
raga's website is a single folder. `scripts/build-site.py` builds `docs/` from the README, the changelog and the architecture decision records, and CI fails if the folder is out of date. Since v0.1.3, GitHub Pages has served it. With the latest commit, the same folder also goes to AWS (S3 + CloudFront) at [raga.theyashsawarkar.dev](https://raga.theyashsawarkar.dev/) whenever `docs/` changes on `main`.

Uploading a folder is easy. The hard part is the destination: the folder goes into a bucket that holds other sites too, and the upload deletes files.

## The site is a prefix in a shared bucket

The workflow's header comment says it plainly: it "publishes docs/ to the sites on AWS (S3 + CloudFront), at the host in docs/CNAME." raga doesn't get a bucket of its own. It gets a prefix named after its host, inside a bucket that holds sites:

```sh
aws s3 sync docs/ "s3://$BUCKET/$host/" --delete --exclude CNAME --exclude .nojekyll
```

`--delete` is what makes the sync correct for a website. S3 ends up matching `docs/` exactly, so a page or image removed from the folder also disappears from the bucket and can't keep getting served after it's gone. The two excludes are files for GitHub Pages: `CNAME` and `.nojekyll` stay in `docs/` for Pages, but they don't belong in the bucket.

The risk is in `$host`. That value doesn't come from the workflow. It comes from `docs/CNAME`, a one-line file in the repository that contains `raga.theyashsawarkar.dev`. Since `--delete` makes the destination match the source, a wrong or empty value would point that mirror at the wrong part of a shared bucket.

## Check the host before the sync runs

The two lines before the sync handle that:

```sh
host=$(tr -d '[:space:]' < docs/CNAME)
case "$host" in *.theyashsawarkar.dev) ;; *) echo "docs/CNAME is not a theyashsawarkar.dev host: $host"; exit 1;; esac
```

`tr -d '[:space:]'` removes the trailing newline (the file has one) and any stray spaces, so the prefix is the bare host name. The `case` then accepts only a name ending in `.theyashsawarkar.dev`. An empty file fails. So does a typo in the domain, or a host from somewhere else. The job exits with the bad value in the log and never reaches the sync.

This check has a limit. It confirms the domain, not that the host is raga's own. If `docs/CNAME` named another tool's subdomain, it would pass. The check stops the destination from being empty or on another domain. It doesn't stop one tool's repo from writing to a sibling site's prefix.

## No AWS keys stored anywhere

The second half of the commit message is "the role comes from GitHub OIDC, so no keys are stored." The job asks for exactly that:

```yaml
permissions:
  contents: read
  id-token: write
```

```yaml
- uses: aws-actions/configure-aws-credentials@v4
  with:
    role-to-assume: ${{ vars.AWS_SITES_ROLE }}
    aws-region: ap-south-1
```

`id-token: write` lets the job request an OIDC token from GitHub. `configure-aws-credentials` trades that token for temporary credentials for the role in `AWS_SITES_ROLE`. No access key ID or secret key lives in the repo or its secrets. The role, the bucket and the CloudFront distribution all come from Actions **variables** (`AWS_SITES_ROLE`, `SITES_BUCKET`, `SITES_DISTRIBUTION`), not secrets. They're names, not credentials. Besides `id-token`, the job only gets `contents: read`.

## Refresh only this site's cache

CloudFront would keep serving the old files until they expire, so the last step invalidates them:

```sh
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/$host/*" --query Invalidation.Id --output text
```

The invalidation is limited to `/$host/*`, which uses the same checked `$host` as the sync. A publish of raga refreshes raga's paths and leaves the other sites' cached files alone. The command prints only the invalidation ID, so the log stays short.

## When it runs

```yaml
on:
  push:
    branches: [main]
    paths: ["docs/**", ".github/workflows/site-aws.yml"]
  workflow_dispatch:
concurrency:
  group: site-aws
  cancel-in-progress: false
```

A push to `main` publishes only if it touches `docs/` or the workflow itself. A code-only commit doesn't upload anything. `workflow_dispatch` adds a manual button. With `cancel-in-progress: false`, two pushes close together queue up, and a sync that's partway through (deleting included) is never cut off by the next one.

## What it changed

The website now has a second home at its own host, [raga.theyashsawarkar.dev](https://raga.theyashsawarkar.dev/), and it updates from the same `docs/` folder CI already checks. Publishing needs no stored AWS credentials. The one value the deploy reads from the repo is checked before anything gets deleted.

If a deploy step mirrors with `--delete`, check the path you built before you pass it to the command, especially when the path comes from a file anyone can edit in a pull request.

## Also in this release

The rest of the unreleased changelog is about how the site looks:

- The website takes on Vayu's Spatial look: graphite glass, a floating navigation bar, near-white for links and the main button, and the tool's own colour used only as its signature. No more all-caps labels.
- Closer to Vayu's own site: the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, the current page shown as a white pill, glass "On this page" and footer panels, and releases shown as cards.
- Rounder tiles.
- New screenshots in the Spatial look, taken with made-up demo data (WebP, sharp on high-density screens).
- pranali joins the family list in the footer, and the site builder passes ruff.

The code is on [GitHub](https://github.com/Theyashsawarkar/raga). raga is a [Vyom](https://github.com/Theyashsawarkar/vyom) tool: search YouTube, then play music in nāda or MPD's queue through rmpc, or a video in mpv.
