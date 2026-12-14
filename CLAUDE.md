# vanmaya -- notes for agents

The blog at https://blogs.theyashsawarkar.dev (GitHub Pages from docs/, a CNAME record `blogs` → theyashsawarkar.github.io). Sanskrit name Vāṅmaya (वाङ्मय), verse Bhagavad Gītā 17.15.

- `scripts/build.py` builds docs/ from blog.toml, posts/*.md and assets/ (standard library; Pygments if present). Commit docs/ with every change: `python3 scripts/build.py --check` must pass.
- Scheduled posts: a post dated ahead is built unlisted at `/p/<slug>/` (noindex) and listed from its day; the AWS deploy builds for today and runs daily (00:05 and 07:00 IST). Kīrti pushes each story's post when the story is scheduled, dated its day, and schedules the X and LinkedIn posts linking it on those sites.
- Posts are written by Kīrti as drafts (`draft = true`) and go out only when the user approves; never publish a post the user hasn't read. Work lessons are anonymised: no company, client, hostname, real people or real numbers. Nothing private in the repo (see the global rule); test and demo posts are in tests/fixtures/posts and are made up.
- Every published post has its real cover (`cover = "<file>"` in posts/media/): the build refuses one without, and there is no blurred or gradient stand-in anywhere (a rule the user set). Kīrti's drafts must come with their cover.
- Every "Yash Sawarkar" links to the portfolio (`author_url`); the nav has no RSS icon (RSS is in the footer).
- Likes: `worker/` (Cloudflare Worker + D1 `vanmaya-likes`, custom domain likes.theyashsawarkar.dev, secret SALT). Deploy with `cd worker && npx wrangler deploy` (wrangler is signed in by OAuth). Keep it storing hashes only.
- Look: Spatial on true black (#000), sentence case, every corner round, colour only for meaning. Test the look headless (`scripts/test-browser.sh`, chromium screenshots), never on the user's screen.
- Tests: `python3 -m unittest discover -s tests`, `node --test worker/test.mjs`, `scripts/test-browser.sh` (`BROWSER=firefox` / `webkit` for the other engines; CI runs all three on Linux, macOS and Windows in `.github/workflows/browsers.yml`), `ruff check .`. The site must look and move the same in every browser and system: build motion with standard JS/CSS that every engine runs, never a feature only one browser has. Every change gets a CHANGELOG.md entry.
