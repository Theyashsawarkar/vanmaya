+++
title = "The risky part of an S3 --delete sync is the path, not the upload"
summary = "How raga's site publishes docs/ to S3 + CloudFront from GitHub Actions: a --delete sync into a shared bucket, a guard on docs/CNAME, and no stored AWS keys."
date = 2026-12-26
category = "cloud"
series = "aws"
seo_title = "S3 --delete sync in GitHub Actions: guard the path"
description = "Publish a static site to S3 + CloudFront from GitHub Actions: check the path before a --delete sync into a shared bucket, and keep no AWS keys (OIDC)."
og_title = "A --delete sync is only as safe as the path you give it"
og = "publishing-a-site-with-aws-s3-sync-delete-into-a-bucket-og.png"
tool = "raga"
cover = "publishing-a-site-with-aws-s3-sync-delete-into-a-bucket.png"
+++
The line that publishes raga's website ends in `--delete`. While I was writing it, I realised the upload wasn't the risky part. The risky part was where that line points.

raga is a Vyom tool that searches YouTube and plays music in nāda or MPD's queue via rmpc, or video in mpv. Its website has been on GitHub Pages since v0.1.3. `scripts/build-site.py` builds it from the README, the changelog and the ADRs, and CI runs `scripts/build-site.py --check` to make sure the committed site is up to date. As of commit `d3116fd`, every push also publishes `docs/` to AWS: S3 behind CloudFront, from GitHub Actions.

The bucket isn't raga's alone. It's a shared sites bucket, and each site lives under its own prefix, named after its host. That one decision changes how much a mistake can cost. Below are the steps the workflow takes, in order, and why each one is there.

## Run only when the site changes

The workflow runs on a push to `main` that touches `docs/**` or the workflow file itself. It can also be started by hand with `workflow_dispatch`. Pushes that don't touch the site don't deploy it.

It also sits in a concurrency group:

```yaml
concurrency:
  group: site-aws
  cancel-in-progress: false
```

`cancel-in-progress: false` matters here. If you cancel a `--delete` sync partway through, the prefix can be left half old and half new. With this setting, a second push waits its turn and the first run finishes.

## Store no AWS keys

The repository has no AWS access keys at all. The job asks GitHub for an OIDC token and swaps it for a role:

```yaml
permissions:
  id-token: write
  contents: read
```

Those are the only two permissions the job has. `aws-actions/configure-aws-credentials@v4` takes the role from the Actions variable `AWS_SITES_ROLE`, in `ap-south-1`. The bucket and the distribution also come from variables, `SITES_BUCKET` and `SITES_DISTRIBUTION`. None of them are secrets, and none need to be. A role ARN or a bucket name gives nobody access. The trust that does matter lives in AWS, where the role decides which GitHub tokens it accepts.

There's no key to leak and no key to rotate.

## Read the host from docs/CNAME, then check it

This is the step the post is about. The prefix comes from `docs/CNAME`, the same one-line file GitHub Pages uses. Today it contains `raga.theyashsawarkar.dev` followed by a newline.

Picture the obvious version: read the file, build `s3://$BUCKET/$host/`, run `aws s3 sync --delete`. Now picture the file empty, or with a stray space, or holding a host that belongs to a different site. The sync would mirror `docs/` into the wrong place. Mirroring means deleting whatever doesn't match, so a wrong or empty host could delete files in a part of the bucket other sites depend on.

The file is easy to edit, and nothing about editing it feels dangerous. That's why it gets checked before anything uses it. Here's the shape of the check, trimmed to the part that matters:

```sh
host=$(tr -d '[:space:]' < docs/CNAME)
case "$host" in
  *.theyashsawarkar.dev) ;;
  *) echo "bad host in docs/CNAME: '$host'"; exit 1 ;;
esac
```

`tr -d '[:space:]'` strips the trailing newline and any stray whitespace. If what's left isn't a `theyashsawarkar.dev` subdomain, the job exits 1 and prints the bad value, so the log tells you exactly what it read. An empty file fails too, because an empty string doesn't match the pattern.

## The honest gap in that check

The check is weaker than it looks. It only checks the domain. If someone put a *different* `theyashsawarkar.dev` subdomain in `docs/CNAME`, it would pass, and the sync would mirror raga's site over that other site's prefix.

The check rules out the worst cases: empty, malformed, or a host on some other domain. It does not rule out pointing at a sibling site. Pinning the exact host in the workflow would close that gap, but it would also mean keeping the host in two places. For now I've chosen to name the gap here rather than pretend it isn't there.

## Sync with --delete, into the prefix only

Once the host has passed the check, the sync is one line:

```sh
aws s3 sync docs/ "s3://$BUCKET/$host/" --delete --exclude CNAME --exclude .nojekyll
```

The `--delete` flag is why it's a true mirror: a page removed from `docs/` gets removed from S3 too, so old pages don't hang around. The two `--exclude` flags keep GitHub Pages' own files out of the bucket, since they mean nothing to S3 or CloudFront.

## Invalidate only this site's paths

Last, CloudFront is told to drop its cached copies, only under this site's prefix:

```sh
aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION" \
  --paths "/$host/*" \
  --query Invalidation.Id --output text
```

The distribution is shared like the bucket, so the invalidation is scoped to `/$host/*` and the other sites' caches stay warm. The command prints only the `Invalidation.Id`, which keeps the log short and gives you the one value you'd look up later.

## What shipped on top of it

The first thing to go out this way is the redesign waiting in the changelog's Unreleased section. It's Vayu's Spatial look: graphite glass, a floating navigation bar, near-white links, the tool's colour used only as its signature, and no all-caps labels. There's a blurred screenshot behind the page, a centred hero with the logo and a verse, and releases shown as cards. The screenshots are new WebP images in the same look, taken with made-up demo data. pranali joined the family list in the footer, and the site builder now passes ruff.

The site is live at https://raga.theyashsawarkar.dev/.

## The takeaway

When you hand a path to a `--delete` sync, it gets a delete on everything under that path that isn't in your source. If that path is a prefix in a bucket other things share, check the path before you sync, with a check that fails loudly and prints what it saw. And use OIDC, so the job that can delete things has no long-lived key someone could take.

A question for anyone running several sites out of one bucket: do you limit each site's role to its own prefix in IAM, or do you rely on a check in the workflow like this one? I'll answer every reply about how I'm weighing the two.
