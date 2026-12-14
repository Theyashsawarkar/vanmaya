+++
title = "A hello the agent can't turn into a job ask"
summary = "vishvakarma's network skill now starts every run with the people who accepted: one short LinkedIn hello each, with the rules checked in code."
date = 2027-01-10
category = "ai"
tool = "vishvakarma"
cover = "a-hello-the-agent-cant-turn-into-a-job-ask.png"
+++
The network skill in vishvakarma sends LinkedIn connection requests from my own browser. Since v0.11.1 that's at most 15 a day and 100 a week. Every request goes into a ledger, `contacted.csv`, as `sent` or `pending`, so no one gets contacted twice. The ledger handled the question it was built for: have I already reached this person? The next question comes after that. Someone accepts, and then what?

In v0.12.0 every run starts with that question, before it looks for anyone new. It finds who accepted, sends each of them one short hello and logs it.

## Finding out who accepted

LinkedIn doesn't tell the ledger when someone accepts. The skill has to go and look. It opens the connections page in the user's Chrome (newest first), collects the `/in/` profile links, writes them as a JSON list to `connections.json` and runs:

```sh
python3 scripts/net.py match connections.json
```

The match is narrow. Only people the ledger has as `sent` or `pending` get flipped:

```python
keys = {key("linkedin", u) for u in urls if isinstance(u, str)} - {""}
now_ = latest(rows)
marked = []
for k in sorted(keys):
    r = now_.get(k)
    if r and r["status"] in ("sent", "pending"):
        r["status"] = "accepted"
        marked.append(f"{k} ({r['name'] or '?'})")
```

A connection the skill never requested doesn't change. Neither does someone it skipped or found already connected. It prints `accepted: N` and the keys it marked, and it only writes the ledger when something changed.

`net.py status` also reports `waiting_to_accept`, the number of LinkedIn requests still `sent` or `pending`. While that's above zero, the skill scrolls the connections page once or twice more before it collects the links.

## A list with today's limit already applied

`net.py status` now returns a `to_greet` list, already cut to what's left of today's limit:

```python
"hello_chars": cfg["hello_chars"], "to_greet": to_greet(rows)[:left["hellos"]],
```

The defaults are `"hellos_per_day": 10, "hello_chars": 500`. Each entry carries the person's profile, name, headline, company and category, plus two fields taken from the first row the ledger has for them. `why` is the reason they were picked. `their_note` is the note sent with the request. The skill can draw the hello's line about them from these two.

## Writing the hello

The skill's rules for the message are short. Open their profile and read the top card and their newest post or two. Say thanks for connecting, by first name, then write one specific, true line about them. Add one line about the user only if it connects to theirs. Keep it to two or three sentences, under `hello_chars`. No links, no emojis, no flattery, no ask, and never the same text twice.

The agent types it into the message box, checks it, sends it, confirms it shows up in the conversation and logs it right away:

```sh
python3 scripts/net.py hello --profile <url> --message "<the text sent>"
```

One case has its own rule. Sometimes there's no message box, only "Connect" or an InMail/Premium prompt. That means they haven't really accepted. The skill runs `net.py mark … --status sent` and moves on. It never pays and never uses InMail.

## The guard lives in `net.py hello`

Some of the rules a hello must never break aren't left to the prompt. They're checks in the script. First, the patterns that count as an ask or a link:

```python
ASKS = re.compile(r"https?://|www\.|\brefer(ral|rals)?\b|\bresume\b|\bc\.?v\.?\b|\bjob openings?\b|"
                  r"\bany openings?\b|\bhop on a call\b|\bquick call\b", re.I)
```

Then the command checks four things in order, and nothing gets logged until all four pass:

```python
if not r:
    sys.exit(f"{k or a.profile} is not in the ledger")
if r["status"] != "accepted":
    sys.exit(f"{k} is {r['status']}: a hello goes only to someone who accepted, once")
if usage(rows, cfg, now)[1]["hellos"] <= 0:
    sys.exit(f"today's hellos are used up ({cfg['hellos_per_day']} a day): the rest wait for tomorrow")
if problem := hello_problem(a.message, cfg["hello_chars"]):
    sys.exit(f"message: {problem}")
```

`hello_problem` rejects an empty message, anything over the character limit, a leftover placeholder (`{`, `}`, `[name]`, `<name>` or `lorem`) and anything `ASKS` matches. When an ask is found, the error says why:

> it asks for something or links out (…): a hello only says thanks and one true line

The "once" part comes from the ledger's own shape. A logged hello adds a row with status `hello`. From then on, that person's latest row isn't `accepted`, so a second `net.py hello` for them fails the status check.

## What the report shows now

Each run's report has a new count in its summary line: `… N hellos to people who accepted …`. It also has a section, **Said hello (they accepted)**, that lists each person with the note that went to them. The user can read what was sent in their name without opening LinkedIn.

## Where it's still thin

The code and the skill leave two gaps.

`net.py hello` checks and logs in one step, and the skill sends first and logs right after. So the rule "if `hello` refuses the text, fix the text before sending; never send what it refuses" depends on the agent following the same rules before it clicks Send. Request notes have `net.py note-check` to try a text without logging it. Hellos don't have that dry run.

The match also only sees what's on the connections page after a scroll or two. Someone who accepted long ago and has dropped far down that list won't be matched on this run.

The thing worth taking from this: when an agent sends messages in your name, put the never-do rules in the command it has to run to record the message. A prompt can drift. A `sys.exit` can't.

## Also since v0.11.1

- **v0.11.3**: in the vayu-tools and post-about-tool skills, Kīrti posts go out on their own. The user holds a veto instead of approving each post, and a change the user asks for goes through `kirti revise` (Kīrti 0.9.0).
- **v0.11.2**: a story from the user's work goes to Kīrti as a brief (`kirti idea "…" --file report.html --image clean.png`). Kīrti writes the blog post first, then the LinkedIn and X posts that link to it. Achievements go to `kirti win`.
- **Tests**: the network ledger's tests now count X's weekly limit too, which v0.11.1 added next to LinkedIn's.

vishvakarma is at https://vishvakarma.theyashsawarkar.dev/.
