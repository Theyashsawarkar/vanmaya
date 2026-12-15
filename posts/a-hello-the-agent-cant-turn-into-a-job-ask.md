+++
title = "The no-ask rule for my agent's LinkedIn hellos lives in a sys.exit, not the prompt"
summary = "vishvakarma v0.12.0 sends a short hello to people who accepted. net.py won't log a hello that has a link, a job ask or a leftover placeholder, or that goes to the wrong person."
date = 2027-01-10
category = "ai"
seo_title = "LinkedIn hello agent: no-ask rules enforced in code"
description = "vishvakarma v0.12.0 greets people who accepted on LinkedIn. net.py refuses to log a hello with a link, a job ask, a placeholder or past 10 a day."
og_title = "My agent says thanks on LinkedIn. Asking for a referral? sys.exit."
og = "a-hello-the-agent-cant-turn-into-a-job-ask-og.png"
tool = "vishvakarma"
cover = "a-hello-the-agent-cant-turn-into-a-job-ask.png"
+++
If an agent sends messages under your name, the rule that it must never ask for anything shouldn't live in the prompt. In vishvakarma v0.12.0 that rule is a `sys.exit` in the command the agent has to run to record a message. If the command refuses, nothing is logged, and the run report won't show a hello that didn't pass.

Here's what changed and why I built it that way.

## The gap after someone accepts

The network skill (now called mitralabha) already sent LinkedIn connection requests with short notes and tracked them in a ledger. When someone accepted, though, it did nothing. They said yes, and then they never heard from me.

So in v0.12.0, every network run says hello to the people who accepted before it looks for anyone new.

That's also where the risk is. Every hello goes out on LinkedIn under my own name. An agent writing a thank-you is a short step from an agent slipping a referral request or a link into it, which is exactly what makes a cold contact regret accepting. A model that has been told "never ask for anything" will usually follow it. I wanted "never" to mean never.

## Why a prompt rule wasn't enough

The skill's instructions do spell out the hello rules. Thank them by first name. Add one specific true line about them, and a line about me only if it connects. Keep it to two or three sentences. No links, no emojis, no flattery, no ask, and never the same text twice.

Those rules shape a good message. But a prompt rule is a request, and the agent can't prove it kept it. So the parts that must never break also live in code, at the point where the agent records what it sent.

## How a run goes now

**Find who accepted.** The skill opens the connections page in my own Chrome, newest first, collects the `/in/` profile links into `connections.json` and runs:

```
net.py match connections.json
```

`match` marks a person as accepted only if their latest ledger row is `sent` or `pending`. It prints `accepted: N` with the marked keys and saves the ledger only if something changed. A connection the skill never requested isn't touched, and neither is someone it skipped or found already connected.

`net.py status` reports `waiting_to_accept`, the number of requests still sent or pending. While that's above 0, the skill scrolls the connections page once or twice to catch more.

**Get the list to greet.** `status` also returns `to_greet`, already cut to the hellos left today. Each entry carries the profile, name, headline, company and category, plus `why` and `their_note` from the person's first ledger row. That gives the agent something true and specific to say, which is the reason they were contacted in the first place.

**Send, then log.** The agent types the hello, checks it, sends it, confirms it shows up in the conversation, and then logs it:

```
net.py hello --profile <url> --message "<the text sent>"
```

If there's no message box, only Connect, or InMail/Premium, the person hasn't really accepted. The skill marks them back to sent and moves on. It never pays and never uses InMail.

## The guard is in the command that logs

`net.py hello` refuses four things, in this order: a profile that isn't in the ledger, a person whose status isn't accepted, a hello past today's limit, and a message with a problem. Nothing is logged unless all four checks pass.

```python
if not r:
    sys.exit(f"{k or a.profile} is not in the ledger")
if r["status"] != "accepted":
    sys.exit(f"{k} is {r['status']}: a hello goes only to someone who accepted, once")
# ... today's limit ...
if problem := hello_problem(a.message, cfg["hello_chars"]):
    sys.exit(f"message: {problem}")
```

`hello_problem` rejects an empty message, a message over the character limit, leftover placeholders (`{`, `}`, `[name]`, `<name>`, `lorem`) and anything the `ASKS` pattern matches. `ASKS` catches `http(s)` links, `www.`, refer/referral(s), resume, CV, job opening(s), any opening(s), "hop on a call" and "quick call".

The defaults are `hellos_per_day` 10 and `hello_chars` 500. The LinkedIn request limits from v0.11.1 stay as they were: 15 a day and 100 a week.

The "once" in that error message is enforced by the ledger. A logged hello adds a row with status `hello`, so the person's latest row is no longer `accepted`, and a second `net.py hello` for them fails. Nobody gets thanked twice because a run was repeated.

The run report shows a count of hellos to people who accepted, plus a "Said hello (they accepted)" section listing each person with the note that was sent. I read exactly what went out under my name.

## What it doesn't do (yet)

Two honest gaps.

First, there's no dry run for hellos. Request notes can be checked ahead of time with `net.py note-check`. `net.py hello` checks and logs in one step, after the skill has already sent. So the code guards the record and the report. The skill's own check before sending is what guards the message itself. I'd rather say that plainly than claim the gate stops a send it never sees.

Second, `match` only sees the connections visible after a scroll or two. Someone who accepted long ago and has dropped far down the list won't be matched on that run.

## The takeaway

When an agent sends messages in your name, put the never-do rules in the command it has to run to record them. Keep the prompt for what makes a message good. Put what must never happen somewhere the agent can't talk its way past: a refusal with a clear reason, and no ledger row or report line without it.

The pattern is small enough to copy. Before your agent records an outgoing message, check that the recipient is the right one, check the state, check the quota, check the text against a pattern of asks, and exit if any check fails.

vishvakarma is at https://vishvakarma.theyashsawarkar.dev/, and the network skill with `net.py` ships in v0.12.0.
