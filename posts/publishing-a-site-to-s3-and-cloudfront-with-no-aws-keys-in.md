+++
title = "My site deploys to S3 and CloudFront from GitHub Actions with no AWS keys in the repo"
summary = "A short GitHub Actions workflow publishes a static site to a shared S3 bucket behind CloudFront. It uses OIDC instead of stored keys and checks the hostname before running sync --delete."
date = 2026-12-18
category = "cloud"
series = "aws"
seo_title = "S3 + CloudFront deploys from GitHub Actions with OIDC"
description = "A GitHub Actions workflow that deploys a static site to S3 + CloudFront via OIDC: no stored AWS keys, and a hostname check before sync --delete."
og_title = "Deploy to S3 and CloudFront from GitHub with no AWS keys"
og = "publishing-a-site-to-s3-and-cloudfront-with-no-aws-keys-in-og.png"
tool = "dvara"
cover = "publishing-a-site-to-s3-and-cloudfront-with-no-aws-keys-in.png"
+++
The repo for dvara's website holds no AWS keys at all. It has 3 Actions variables, none of them secret. Every push to main that touches the site still uploads it to S3 and clears the CloudFront cache. Each run borrows short-lived credentials through GitHub OIDC and lets go of them when it ends.

Here's the whole workflow and the reasons behind each part. You can copy it.

## What's being published

dvara is the app launcher for Vyom, a set of keyboard-driven panels for Wayland. Since v0.1.5, `scripts/build-site.py` has built the website from the README, the changelog and the ADRs. It writes the result to `docs/`, and CI checks that the committed `docs/` is up to date. So the deploy has a simple job: take `docs/` as it is and put it online.

The site lives in a sites bucket that it shares with other sites. Each site sits under its own hostname prefix. `docs/CNAME` names the host, which here is `dvara.theyashsawarkar.dev`.

## The key I didn't want

The usual way to do this is to create an IAM user, generate an access key and paste it into the repo's secrets. That works. But then a long-lived credential sits in the repo's secrets, and it keeps working until somebody remembers to rotate it. The CI job doesn't need to *own* a key. It only needs to reach my AWS account for the length of a run.

GitHub OIDC handles that. The workflow asks GitHub for an OIDC token for this run. `aws-actions/configure-aws-credentials` trades that token for short-lived credentials on an IAM role. The role's trust policy on the AWS side decides who may assume it. GitHub stores no AWS credentials anywhere.

## The workflow

This is the whole file, `.github/workflows/site-aws.yml`:

```yaml
# Publishes docs/ to the sites on AWS (S3 + CloudFront), at the host in docs/CNAME.
# The AWS role, bucket and distribution come from this repo's Actions variables
# AWS_SITES_ROLE, SITES_BUCKET and SITES_DISTRIBUTION (no keys: GitHub OIDC).
name: site
on:
  push:
    branches: [main]
    paths: ["docs/**", ".github/workflows/site-aws.yml"]
  workflow_dispatch:
permissions:
  contents: read
  id-token: write
concurrency:
  group: site-aws
  cancel-in-progress: false
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ vars.AWS_SITES_ROLE }}
          aws-region: ap-south-1
      - name: Upload docs/ and refresh the cache
        env:
          BUCKET: ${{ vars.SITES_BUCKET }}
          DIST: ${{ vars.SITES_DISTRIBUTION }}
        run: |
          host=$(tr -d '[:space:]' < docs/CNAME)
          case "$host" in *.theyashsawarkar.dev) ;; *) echo "docs/CNAME is not a theyashsawarkar.dev host: $host"; exit 1;; esac
          aws s3 sync docs/ "s3://$BUCKET/$host/" --delete --exclude CNAME --exclude .nojekyll
          aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/$host/*" --query Invalidation.Id --output text
```

It's short, but most of its lines are there for a reason.

## Why each part is there

**The trigger.** The workflow runs on a push to main, but only when something under `docs/**` or the workflow file itself has changed. A change to the Rust code doesn't redeploy an unchanged site. `workflow_dispatch` lets me start it by hand when I need to.

**The permissions.** `contents: read` lets the job check out the repo. `id-token: write` lets it ask GitHub for the OIDC token. Without that line the credentials step has nothing to trade. Nothing else is granted.

**Concurrency.** Deploys share the group `site-aws` with `cancel-in-progress: false`. If I push twice in a row, the second run waits for the first instead of cancelling it partway through. I don't want a sync stopped halfway, because that would leave some files new and others old.

**The variables are `vars`, not `secrets`.** The role ARN, the bucket name and the distribution ID are identifiers, not credentials. Knowing them doesn't let anyone in, because the role's trust policy decides who may assume the role. Keeping them in variables also shows them in the logs, which helps when something goes wrong.

## The line that guards the bucket

This is the part I'd point a friend to first.

`aws s3 sync --delete` makes the destination match the source exactly. Anything in the destination that isn't in `docs/` gets deleted. That's what you want when it's aimed at the right prefix. Since the bucket is shared, though, a bad hostname would be a problem. An empty `CNAME`, or a stray value, would aim `--delete` at another site's files or at the bucket root.

So the host gets cleaned and checked before anything calls AWS:

```sh
host=$(tr -d '[:space:]' < docs/CNAME)
case "$host" in *.theyashsawarkar.dev) ;; *) echo "docs/CNAME is not a theyashsawarkar.dev host: $host"; exit 1;; esac
```

`tr -d '[:space:]'` removes all whitespace, including a trailing newline left by an editor. The `case` lets only `*.theyashsawarkar.dev` hosts through. Anything else stops the job before the sync runs. An empty string doesn't match the pattern either, so an empty `CNAME` can't turn into a sync to `s3://$BUCKET//`.

The sync also skips `CNAME` and `.nojekyll`. Those files only matter to GitHub Pages, and they don't belong in the bucket.

## Invalidate only your own path

The last command clears the CloudFront cache for `/$host/*`, not `/*`. Other sites share the same distribution, so a `/*` invalidation would throw away their cached files too. Every deploy of this site would then slow down sites that didn't change. Limiting it to the host's prefix means each site only clears its own cache.

## Setting it up yourself

The AWS side, in short:

- an OIDC identity provider for GitHub in your account
- an IAM role whose trust policy accepts tokens from your repo (and ideally only from `main`)
- a policy on that role that lets it sync into the bucket and create invalidations on the distribution

The GitHub side is the 3 Actions variables: `AWS_SITES_ROLE`, `SITES_BUCKET` and `SITES_DISTRIBUTION`. Then copy the workflow above and change the hostname pattern to your own domain.

## The takeaway

If a CI job only needs to reach your cloud account, give it a role to assume, not a key to hold. And if a job runs `sync --delete` against shared storage, check the path before you let it run.
