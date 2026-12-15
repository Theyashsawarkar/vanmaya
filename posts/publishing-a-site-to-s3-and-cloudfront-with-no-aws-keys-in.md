+++
title = "Publishing a site to S3 and CloudFront with no AWS keys in the repo"
summary = "dvara's website now goes to S3 and CloudFront on every push to main. The job gets its AWS role from GitHub OIDC, so the repo stores no keys."
date = 2026-12-18
category = "cloud"
series = "aws"
tool = "dvara"
cover = "publishing-a-site-to-s3-and-cloudfront-with-no-aws-keys-in.png"
+++
dvara's website now gets published to AWS on every push to main. The files go to S3, CloudFront serves them, and the cache refreshes on its own. There are no AWS keys anywhere in the repository, not even as an encrypted Actions secret. This post covers how that works and the two small checks in the shell step that keep it from writing anywhere it shouldn't.

Some background: dvara is the app launcher for [Vyom](https://github.com/Theyashsawarkar/vyom), my set of keyboard-driven panels for Wayland. Its website has been built from the README, the changelog and the ADRs by `scripts/build-site.py` since v0.1.5, and CI fails if the committed `docs/` doesn't match what the builder would produce. So by the time anything lands on main, `docs/` is the finished site, and publishing it only means copying that folder somewhere.

## The usual way to give CI access to AWS

A CI job that writes to an S3 bucket needs AWS credentials. The common approach is to create an access key for an IAM user and paste it into the repo's secrets. That key lives until somebody rotates it, and anything that can read the secret can use it.

This workflow doesn't work that way. It asks GitHub for an OIDC token for the run, and `aws-actions/configure-aws-credentials` exchanges that token for short-lived credentials on a role. The repo only keeps three Actions *variables*, and none of them is secret: the role to assume, the bucket and the CloudFront distribution.

## The workflow

This is the whole thing, `.github/workflows/site-aws.yml`:

```yaml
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
```

A few lines in there do the important work.

`id-token: write` lets the job request an OIDC token. Without it, `configure-aws-credentials` has nothing to exchange. Next to it, `contents: read` keeps the job's GitHub token read-only, because a deploy job has no reason to push.

The `paths` filter means a commit that only touches Python code doesn't redeploy the site. The job runs when `docs/` changes or when the workflow itself changes, and `workflow_dispatch` lets me start it by hand.

`concurrency` with `cancel-in-progress: false` puts deploys in a queue. When two pushes land close together, the second run waits for the first one to finish and doesn't cut it off halfway through a sync.

## Where the files go

The real work happens in one shell step:

```sh
host=$(tr -d '[:space:]' < docs/CNAME)
case "$host" in *.theyashsawarkar.dev) ;; *) echo "docs/CNAME is not a theyashsawarkar.dev host: $host"; exit 1;; esac
aws s3 sync docs/ "s3://$BUCKET/$host/" --delete --exclude CNAME --exclude .nojekyll
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/$host/*" --query Invalidation.Id --output text
```

The bucket is a shared sites bucket, and each site gets its own prefix named after its hostname. The hostname comes from a file that already existed, `docs/CNAME`, which contains one line:

```
dvara.theyashsawarkar.dev
```

That means the site's domain is written in exactly one place. The workflow doesn't hardcode it and doesn't need a variable for it. It reads the file and strips any whitespace so a trailing newline doesn't end up in the S3 key.

`--delete` makes the bucket prefix match `docs/` exactly: a page I remove from the site also disappears from S3. `CNAME` and `.nojekyll` are files only GitHub Pages cares about, so they stay out of the bucket.

## Two guards in four lines

When several sites share a bucket, the scary failure is one site writing over another. Two details in that step prevent it.

The first is the `case` line. If `docs/CNAME` contains anything other than a `*.theyashsawarkar.dev` host, the job prints the bad value and exits before it calls AWS. An empty file, a typo or a pasted URL can't send `sync --delete` to the wrong prefix. An empty host would be the worst case, because the target would become the bucket root.

The second is the invalidation path. It's `/$host/*` and not `/*`, so publishing dvara only refreshes dvara's pages in CloudFront and leaves the cache for every other site in the distribution alone.

## What it changed

The repo's side of the deploy is now everything shown above: one workflow file, three non-secret variables and the existing `docs/CNAME`. Nothing in the repo needs rotating, and none of it gives AWS access if it leaks, because the credentials only exist during a run.

The other half doesn't live in this repo. In AWS, the role's trust policy decides which GitHub repository and branch are allowed to assume it, and the role's permissions decide what it can touch. The workflow can only ask. That's also where to look first if the `configure-aws-credentials` step ever fails.

If a CI job only needs to reach your cloud account, give it a role to assume, not a key to hold.

## Also in this release

- **Spatial look in the launcher**: the dock's apps are now borderless glass tiles with 20 px corners.
- **The website takes Vayu's Spatial look**: graphite glass, a floating navigation bar, near-white for links and the main button, and the tool's own colour kept for its signature. No more all-caps labels.
- **Closer to Vayu's own site**: the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, the current page shown as a white pill, glass "On this page" and footer panels, and releases as cards.
- **New screenshots** in the Spatial look, taken with made-up demo data, saved as WebP so they stay sharp on high-density screens.
- pranali joins the family list in the website footer, and the site builder passes ruff.

dvara is on GitHub at [Theyashsawarkar/dvara](https://github.com/Theyashsawarkar/dvara), and its site is at [dvara.theyashsawarkar.dev](https://dvara.theyashsawarkar.dev/).
