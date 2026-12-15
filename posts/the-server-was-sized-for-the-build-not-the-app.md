+++
title = "The server was sized for the build, not the app"
summary = "A production server cost $96 a month for an app using 400 MB. Every deploy built Docker images on it. Moving the build to CI took the bill to about $22."
date = 2026-12-16
category = "cloud"
series = "aws"
cover = "the-server-was-sized-for-the-build-not-the-app.png"
+++
Our production server cost $65 a month. Two more servers we had forgotten about brought the bill to $96. The app on that main server used about 400 MB of memory, and the machine had 8 GB.

That gap was the first thing that didn't add up. This is how we found what the server was really sized for, and how the bill came down to about $22 a month.

## We were only watching CPU

The server's only graph was CPU. Nobody was watching memory or disk. We found the disk at 96% full by accident, while looking at something else.

So before changing anything, we fixed the blind spot. A small timer on the server now sends memory and disk use to CloudWatch every minute, with alarms and a dashboard on top. It all fits in the free tier.

Measure before you resize. Without those two graphs we would have guessed, and guessed wrong.

## The server was a build machine

With memory and disk on a graph, the cause was plain. Every deploy built the Docker images on the production server itself.

The build pushed CPU to 100%. It set the memory peak for the whole day. Its cache was what filled the disk. The app, running normally, needed a fraction of all that. The server had been sized for the build, not for the app.

There was a second, quieter problem in the same deploys. The app could start before its database was ready, so some deploys went red for no reason in the code.

## Moving the build to where it belongs

The fix was to stop building on the server at all.

Images now build once, in GitHub Actions, and go to ECR tagged with the commit they came from. The server only pulls the new image and restarts. That takes about 30 seconds. Rolling back is a download of an older tag, not a rebuild.

CI signs in to AWS with OIDC, so there are no AWS keys stored in GitHub, and only specific branches are allowed to deploy.

We also pinned versions and set a start order: the API waits for its database. The red deploys stopped.

## The forgotten servers

Two servers had served no traffic for 14 days and were still on the bill. A stopped server keeps paying for its disk and its IP address, so stopping them wasn't enough. They had to go.

## Sizing for the app, not the build

With no builds on it, the server only had to fit the app. That made two changes possible at once.

It could be half the size: 4 GB instead of 8 GB. And it could be ARM. Every part of the stack (Node, nginx, MongoDB, Redis and ffmpeg) already ships ARM images, so the move to a Graviton machine was a matter of building for the right platform.

Building ARM images on Intel CI runners can be slow if everything runs under emulation. What kept it fast was emulating only the last step: the packages are installed natively for the ARM target, then copied into the final image.

## What it changed

The bill went from $96 a month to about $22, and to about $16 with a one-year reservation. Deploys got safer on the way: no build load on production, a start order that holds, and a rollback that takes seconds.

The cheaper ARM instance type helped. Halving the size is where most of the money was, and that was only possible once the build left the server.

If you're about to resize a server, put memory and disk on a graph first. CPU alone told us the wrong story.
