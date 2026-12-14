+++
title = "The background reload that held up my panel's first frame"
summary = "mudra re-read every keybinding on each open, behind the panel. Parsing that answer slowed reopening to 50-180 ms. Reading at most every 2 minutes brought it to 15-25 ms."
date = 2026-12-24
category = "linux"
tool = "mudra"
cover = "the-background-reload-that-held-up-my-panels-first-frame.png"
+++
Reopening mudra took 50 to 180 ms. mudra is my keybinding search for Vyom: you open the panel, type what a key does ("kill window", "volume") and get the binding as real key caps, from sway, tmux, kitty, zed, rmpc and the Vyom tools themselves. It's a panel you open, glance at and close. At those numbers, reopening it was noticeably slower than it should be.

The odd part was where the time went. The slow work was already off the main path, on a background thread. It still held up the first frame.

## How mudra gets its keybindings

mudra doesn't parse configs itself. It runs a command that prints every binding as JSON (in Vayu that's `keybind-search.py --json`) and falls back to sway's own config without one. That read is expensive: about 2 s of CPU, because it goes through every config and starts a throwaway tmux server to ask tmux for its keys.

The panel has a history with this read. In v0.4.0 it ran on every open, before anything showed, so you got a blank panel for several seconds. The fix then was to read ahead when Vyom starts, open on what it already knows and catch up behind the panel. In v0.6.1 I took the full read out of Vyom's startup, because it cost 1.6 s of CPU right in the login rush. The last read is now kept on disk and loaded at once, and the full read follows a minute later.

One thing stayed the same through both releases: every time you opened the panel, it re-read everything in the background.

## Background work isn't free

The re-read ran in a thread, so it looked harmless. But the thread lives inside Vyom, the process that draws the panel. The command runs as its own process, and its answer comes back to Vyom to be parsed. That parse, of every binding from every app, happened while the panel was trying to draw its first frame, and it held that frame up. That's where the 50-180 ms came from.

So the work wasn't slow because it was in the wrong place. It was slow because it ran every time, and every time it ran it shared the process with the one thing that had to be fast.

And re-reading on every open bought almost nothing. Keybindings change when you edit a config. They don't change between the moment you close the panel and the moment you open it again ten seconds later.

## The fix: a timestamp and a one-second delay

The panel now remembers when it last read the bindings. A cached read loaded at startup counts as a read:

```python
self.read_at = time.monotonic()   # when the bindings were last read (the cache counts: read at start)
```

When the panel opens, it checks how old that read is. Only past `reload_after` seconds (default 120) does it mark the bindings as stale:

```python
def opened(self, args):
    super().opened(args)
    ...
    after = self.conf.get("reload_after", 120)
    if not isinstance(after, (int, float)) or isinstance(after, bool):
        after = 120
    if time.monotonic() - self.read_at >= after:
        self.loaded = False
```

The `isinstance(after, bool)` check is there because in Python `True` is an `int`, so `reload_after = true` in the TOML would otherwise mean one second.

The read itself starts from the search path, and it now waits a second after the panel shows before it starts:

```python
elif not self.loaded:
    self.loaded = True
    self.read_at = time.monotonic()
    GLib.timeout_add(1000, lambda: (threading.Thread(target=self.reload_in_background,
                                                     daemon=True).start(), False)[1])
```

By then the first frame is on screen. When the read comes back with something new, the panel rebuilds its tabs and refreshes. If the read fails, the panel keeps what it has:

```python
def reload_in_background(self):
    entries = self.read_entries()
    if entries and entries != self.entries:
        self.set_entries(entries)
        GLib.idle_add(self.build_tabs)
        GLib.idle_add(self.refresh)
```

The setting goes in `~/.config/vyom/config.toml`:

```toml
[plugin.mudra]
reload_after = 120
```

If you edited a config a moment ago and want the new keys right away, `Space r` reads every keybinding again.

## What changed

Reopening went from 50-180 ms to 15-25 ms. That second number is with Vyom 0.11's kept rows, so part of it comes from Vyom. On mudra's side, the change is that the 2 s read and its parse no longer run on every open. They run at most once every two minutes, and never before the first frame.

This is the third release in a row about the same read: first it blocked the panel, then it slowed down login, now it slowed down reopening. Each time, moving the read somewhere else was part of the fix. This time the bigger part was running it less often.

## The takeaway

Work in a background thread still shares the process with your UI, and it can still hold up a frame. Before you move expensive work off the main path, ask how often it needs to run at all. A timestamp and a threshold can save more than another thread.

## Also in this release

- **Spatial look**: app chips are pills, the preview's key caps are glass, and the leader key is filled near-white.
- New screenshots in the Spatial look, taken with made-up demo data (WebP, sharp on high-density screens).
- The [website](https://mudra.theyashsawarkar.dev/) now has Vayu's Spatial look: graphite glass, a floating nav bar, near-white for links and the main button, and the tool's own colour only as its signature. It's also closer to Vayu's own site: the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, and releases as cards.
- pranali joins the family list in the site's footer, and the site builder passes ruff.

mudra is on GitHub at [Theyashsawarkar/mudra](https://github.com/Theyashsawarkar/mudra), and it needs [Vyom](https://github.com/Theyashsawarkar/vyom).
