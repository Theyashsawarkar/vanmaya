+++
title = "Production for ₹1,260 a month, on a server with no open ports"
summary = "A backlink service's API went from Docker on a laptop to AWS in one day: no inbound ports, put-only backups, staging, auto-rollback and 9 alarms."
date = 2027-01-03
category = "cloud"
series = "aws"
cover = "production-for-1260-a-month-on-a-server-with-no-open-ports.png"
+++
Until 10 December, the dashboard and API of a backlink/SEO service ran only in Docker on my laptop. Nothing was backed up anywhere else. Nothing sent alerts.

By the end of that day it ran on AWS with staging, CI/CD, metrics and nine alarms, for about ₹1,260 a month including GST. The server has no inbound ports at all. One of those alarms fired within the first hour.

## Start with what has to survive the server dying

The lead form isn't on the server. It stays on Cloudflare as a Worker with D1, both on the free tier, so a lead is never lost when the server is down.

The Worker pushes each lead to the server, signed with HMAC-SHA256. The server also pulls every 15 minutes. That changes what the server is for. It doesn't hold the front door; it orchestrates: syncs leads, runs jobs, serves the dashboard and API. It can go down and a lead isn't lost.

## One t4g.small with zero inbound ports

Production is one EC2 t4g.small (arm64, Mumbai). Its security group has no inbound rules. Two things make that possible:

- **Cloudflare Tunnel.** `cloudflared` runs as a container and dials out to Cloudflare. Requests come back down that connection, so nothing listens on the public internet.
- **SSM Session Manager** replaces SSH. No port 22.

There are no AWS access keys anywhere. On the box, it's the instance role. In CI, GitHub Actions gets its credentials through OIDC.

Mail goes through Amazon SES with the same instance role, with DKIM, a custom MAIL FROM domain and DMARC. SES production access was granted the same day.

## Backups the server can write but can't read

`pg_dump` runs every 6 hours and the dump is copied to S3. The role that does it is put-only.

The server can add backups. It can't read them or delete them. I verified it: `ListBucket` is denied. A lifecycle rule expires dumps after 35 days, and daily EBS snapshots are kept for 7.

## The tunnel made every visitor the same person

One bug came from the tunnel itself. Behind it, every visitor looked like one IP. The API rate-limits by IP, so the rate limits would have hit everyone.

Cloudflare sends the real client address in `CF-Connecting-IP`. The fix: nginx now trusts that header, but only from Docker's private network.

## Staging, and shipping the images staging ran

Every push to `main` deploys to staging automatically. Staging has its own database, its own Worker and its own D1, on the same box. A version tag like `v1.0.0` promotes to production, and production gets the *same images* staging ran. Nothing is rebuilt for release.

Each deploy is checked from outside. The health endpoint has to report the new version. If it doesn't within a minute, the deploy rolls itself back.

Image builds take 24–59 s on native arm64 runners with layer cache. The server deploy step takes 18–25 s.

Every branch runs the tests: 24 API tests against a real Postgres 17, 17 Worker tests, 9 dashboard tests, and gitleaks over the whole history (13 commits, no leaks).

## Two release bugs, one caught early

The release gate says: only promote a tag if staging runs `main`'s latest commit. That sounds right. It deadlocks after a docs-only commit. CI skips the build because no server code changed, so staging never runs that commit, and the gate never opens.

I found it before it bit. The fix: every `main` commit gets images. If the commit doesn't touch server code, CI re-tags the previous images instead of building.

The second one I didn't catch. The site's deploy role trusted only `main`, not release tags, so the first release's site step failed. The role's trust needed the tag ref too.

I fixed the trust, re-ran the job, and it went green.

## Logs into metrics, metrics into nine alarms

Container logs go to CloudWatch Logs. The API writes one JSON line per request and one per job, and metric filters turn those lines into numbers.

That gives Requests, ServerErrors, ResponseTime (p50/p95) and JobFailures. Nine alarms sit on top, all going SNS → email:

- hardware failure, with auto-recover
- stuck instance, with auto-reboot
- API silent for 15 minutes
- a burst of 5xx
- failed backup or lead sync
- CPU, CPU credits, memory, disk

SES bounces and complaints, the budget and failed deploys also email me.

The first alarm fired within the hour. A brand-new t4g instance starts with 0 CPU credits, and the credits alarm caught it. It proved the whole path works: metric, alarm, SNS, inbox.

## What it costs and what it uses

The instance runs on a 1-year Compute Savings Plan: $0.0081/h instead of $0.0112 on demand, about 28% off. All in, that's about $14.3, or ≈ ₹1,260 a month including 18% GST.

Staging and all monitoring add about ₹0, because they fit in the free tiers: 7 of 10 custom metrics, 9 of 10 alarms, 1 of 3 dashboards.

Memory is where the small box holds up. Production's four containers (Postgres, API, nginx, cloudflared) use about 115 MB. Production and staging together use 512 MB of 1.8 GB.

| | Before | After |
|---|---|---|
| Where it ran | Docker on a laptop | One t4g.small, 0 inbound ports |
| Backups off the machine | None | Every 6 h to put-only S3 + daily snapshots |
| Alerts | None | 9 alarms to email |
| Staging | None | Automatic from `main`, ~₹0 extra |
| Cost | n/a | ≈ ₹1,260/month incl. GST |

v1.0.0 shipped the same day.

## What I'd do differently, and what I'd keep

I'd write the OIDC trust for tags at the same time as the trust for `main`. Every role that deploys on release needs both, and the first release's failed site step is how I found out.

What I'd keep is the split. Work out what must survive the server being down and keep it off the server. With the lead form on Cloudflare, the server only orchestrates, and it runs on one small box with no open ports.
