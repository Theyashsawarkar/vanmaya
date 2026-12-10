+++
title = "Merge to live in 8 minutes, not 40: the test database that kept crashing our CI"
summary = "One line in a Vitest setup made 236 MongoDB databases and crashed our CI. Fixing it, then running tests and the image build side by side, made merge to live 5x faster."
date = 2026-12-10
category = "backend"
cover = "merge-to-live-in-8-minutes-not-40.png"
+++
🐢 For a while, the CI for a video platform's backend was the slowest part of shipping anything. A merge took about 40 minutes to go live: 39 to 42 minutes on development, 41.5 on production. It also failed on its own. Two of the last four development runs went red without a real bug behind them.

On 10 December I measured it again on real merges, on both development and production. Merge to live is now 7.9 minutes on development and 9.2 on production. A run uses 18 to 20 GitHub Actions minutes instead of 40 to 43. And the random failures are gone.

Most of that came from one line in the test setup. Here's how it went.

## The symptom

The Lint & Test job alone took 33 to 81 minutes. When it failed, it failed late, after 60 or 81 minutes, and the log was 5,000 lines of verbose output.

The pattern showed up once I found where a failing run turned. About 12 minutes in, the in-memory mongod the tests ran against hit an internal error and was killed with SIGKILL. After that, every remaining test file failed with `ECONNREFUSED`, and each one first waited out a 180-second hook timeout. In the worst run, 128 files failed and the job took 81 minutes.

So the tests weren't flaky. The database was dying. The question was why.

## The cause: a database per test file

The test setup gave each worker its own database:

```js
// test setup, before
const dbName = `test-worker-${process.env.VITEST_WORKER_ID}`;
```

It looks like one database per worker, but it isn't. Vitest gives every test file a new `VITEST_WORKER_ID`. So a full run of 236 files created about 236 databases. Each one had every model's ~90 collections and their indexes, and none was ever dropped. That's tens of thousands of WiredTiger files on one in-memory mongod. It got slower and slower until it fell over.

There was a second cost on top. After each of the ~4,000 tests, every collection was wiped and ~430 RBAC permissions were inserted again.

## The fix: a database per worker slot

Vitest has a second variable, `VITEST_POOL_ID`. It runs from 1 to the number of workers, and it gets reused: the slot stays the same while files pass through it.

```js
// test setup, after
const dbName = `test-worker-${process.env.VITEST_POOL_ID}`;
```

Now a run uses a handful of databases, `test-worker-1` to `N`, wiped before each file. mongod stays small.

I changed the cleanup too. Each test now wipes only the collections it wrote to, not all ~90 of them, and puts the RBAC data back only when it touched the permissions or roles. Nobody has to keep a list of what a test writes: the MongoDB driver already reports every command it sends, once the connection is opened with `monitorCommands: true`. Trimmed, the setup looks like this:

```js
const WRITES = new Set(["insert", "update", "delete", "findAndModify"]);
const dirty = new Set();

await mongoose.connect(`${base}test-worker-${process.env.VITEST_POOL_ID}`, { monitorCommands: true });

mongoose.connection.getClient().on("commandStarted", (event) => {
  const name = event.commandName;
  if (WRITES.has(name) || name === "drop") dirty.add(event.command[name]);   // the collection it wrote to
  else if (name === "dropDatabase" || name === "bulkWrite") dirty.add("*");  // too wide to track: wipe all
});

afterEach(async () => {
  const all = dirty.has("*");
  for (const c of Object.values(mongoose.connection.collections)) {
    if (all || dirty.has(c.collectionName)) await c.deleteMany({});
  }
  dirty.clear();
});
```

An aggregation that ends in `$out` or `$merge` writes somewhere else, so it marks everything dirty too, rather than guessing its target.

The next run passed all 236 of 236 files. On one runner the test job took 9 minutes, down from 35.

## Where the rest of the time went

With stable tests, a whole run took about 15 minutes: tests 9, image 3.7, deploy 1.3. Two things stood out:

- 🔗 The Docker image was only built after the tests passed, but the two don't depend on each other.
- 🐌 The image was built for arm64 and amd64, and the arm64 build ran on an x86 runner under QEMU emulation, the slowest part of the job. Both servers are AWS Graviton, so nothing used the amd64 image.

## The new pipeline

The tests now run in 2 parallel shards. The image builds at the same time, for arm64 only. Deploy waits for both. Trimmed and made generic, the workflow looks like this:

```yaml
jobs:
  test:
    timeout-minutes: 25
    strategy:
      matrix:
        shard: [1, 2]
    steps:
      # checkout, install...
      - run: pnpm vitest run --shard=${{ matrix.shard }}/2

  image:
    # no "needs: test": builds alongside the tests
    timeout-minutes: 20
    steps:
      # build linux/arm64 only, push as pending-<sha>

  promote:
    needs: [test, image]
    # all tests passed: tag <sha> + <branch>-stable
    # anything failed: delete pending-<sha>

  deploy:
    needs: promote
    timeout-minutes: 20
```

Each shard takes about 6 to 7 minutes. Sharding adds one more setup and install, so it costs a little in billed minutes. A run still uses less than half of what it did before.

## Only tested images ship

Building the image before the tests finish creates a new risk: an image of a commit with failing tests could reach the registry and get deployed. So the build pushes the image to ECR under a tag nobody deploys:

```text
pending-<sha>      pushed while the tests run
<sha>              added only when every test passes
<branch>-stable    added only when every test passes
```

If any test fails, the pending image is deleted. For leftovers (a cancelled run, a crashed job), an ECR lifecycle rule expires anything tagged `pending-` after a day:

```json
{
  "rules": [{
    "rulePriority": 1,
    "description": "expire untested images",
    "selection": {
      "tagStatus": "tagged",
      "tagPrefixList": ["pending-"],
      "countType": "sinceImagePushed",
      "countUnit": "days",
      "countNumber": 1
    },
    "action": { "type": "expire" }
  }]
}
```

To be honest about what's verified: on both environments the deployed build matches its tested `<sha>` image, health checks pass, and no untested images are left. I tested the delete path against ECR by hand. A pending tag is removed, a tag that was never pushed is ignored, and only `pending-` tags can be deleted. A real failing run hasn't come through yet.

## Failing fast

The old pipeline's worst habit was failing slowly. A dead database meant 70 more minutes of failures. Now:

- ⏱️ Every job has a time limit: tests 25 minutes, image 20, deploy 20. Without one, GitHub lets a job run for 6 hours, so a stuck run could burn hours of paid minutes.
- 🛑 If the test database dies, the run stops right away and says why.
- 📌 Failed tests show up as annotations on the GitHub run, and a test report is kept, so nobody has to scroll a 5,000-line log.

```sh
pnpm exec vitest run --shard=1/2 \
  --reporter=default --reporter=github-actions --reporter=junit \
  --outputFile.junit=reports/junit-1.xml
```

The JUnit file is uploaded only when something fails.

Two smaller fixes went in with these. The development deploy now retries for about 10 minutes when AWS has no spare server capacity, where before it just failed. And the actions moved from the deprecated Node 20 to their Node 24 releases.

## What changed

Measured on real merges, 9 December (before) and 10 December (now). Time spent waiting for GitHub to start the run isn't counted.

- 🚀 Merge to live, development: 39–42 min → 7.9 min (5x faster).
- 🚀 Merge to live, production: 41.5 min → 9.2 min (4.5x faster).
- 🧪 Tests: 35 min → about 6, on 2 shards.
- 💸 GitHub Actions minutes per run: 40–43 → 18–20.
- ✅ Runs failing on their own: 2 of the last 4 → 0.

The minutes matter more than they sound. CI here had already been stopped once by a spending limit.

## What I took from it

> When tests fail "randomly", look at what they share.

None of the failing tests had a bug. They all ran against one database that a single environment variable was slowly filling up. Fixing that one line made the tests reliable. Everything after it, like the shards, the parallel build and the pending tags, was easier because I could trust a red run again.
