+++
title = "A bot that must never post twice"
summary = "What happens when the browser dies after the Post click, and why \"unsure\" is a state of its own."
date = 2026-12-07
category = "ai"
cover = "never-post-twice.png"
tool = "Kīrti"
tags = ["social", "reliability"]
+++
Kīrti posts my work to LinkedIn on its own, at the best slot, through my own browser. That makes one bug worse than every other: posting the same thing twice.

## The click you can't take back

Everything before the Post button is safe to retry. Everything **after** it is not, so a run that fails after the click marks the post `unsure`.

```python
if clicked and not confirmed:
    store.mark(post, "unsure")   # never retried by itself
    notify("Kīrti may have posted #%d: check your profile" % post.id)
```

> [!note]
> An unsure post waits for a person: **It went out** or **Post again**.

## One run per post

Timers fire while you click. A post is claimed in one SQL statement, and only the run that changed the row goes on.

> A missed post costs a day. A double post costs trust.

## What the tests fake

- a browser that can die at any step
- a fake clock and fake timers
- 264 tests in under 30 seconds, see [the repo](https://github.com/Theyashsawarkar/kirti)
