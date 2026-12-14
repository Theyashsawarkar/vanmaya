+++
title = "Switching Claude accounts kept refreshing another module on my bar"
summary = "vesha sent SIGRTMIN+12 to waybar on every account switch, and on Vayu's bar 12 is jyoti's signal. v0.7.0 tells only its own process."
date = 2027-01-18
category = "linux"
tool = "vesha"
cover = "switching-claude-accounts-kept-refreshing-another-module-on.png"
+++
vesha switches Claude Code accounts, and its waybar module shows which one is active and how much of its 5-hour window is used. Up to v0.6.0, every switch ended in `core.signal_bar()`, which sent `SIGRTMIN+12` to waybar so the module would redraw right away.

On Vayu's bar that had a side effect: jyoti's capsule refreshed on every switch too. A vesha switch was poking it.

## One bar, one set of signal numbers

waybar lets a custom module ask to be refreshed by a real-time signal. A module with `"signal": N` re-runs when waybar receives `SIGRTMIN+N`. There's one waybar process and one set of numbers, so 12 means whatever module on that bar claimed 12. On Vayu's bar, jyoti's capsule uses 12.

So when vesha sent `SIGRTMIN+12` to waybar, waybar did what it was told and refreshed the module that owns 12. vesha had no say over which module that was. That depends on the bar's config, not on vesha.

The running stream, `vesha waybar`, never needed waybar's help. It handles the signal itself and redraws when it arrives:

```python
once = "--once" in ctx.flags
ev = threading.Event()
if not once:
    signal.signal(signal.SIGRTMIN + 12, lambda *_: ev.set())
```

Signalling waybar only mattered for a bar that runs `vesha waybar --once`, which prints one line and exits. There's no vesha process left to tell, so the bar itself had to be poked. That's the case that needed another answer.

## The fix: signal the process you own

In v0.7.0, `signal_bar()` doesn't touch waybar. It walks `/proc` and signals only processes whose command line ends in `vesha waybar`:

```python
def signal_bar():
    """Tells any running `vesha waybar` stream to redraw now (SIGRTMIN+12).
    Only processes whose command is exactly `… vesha waybar` get it: the
    signal's default action would end anything else. waybar itself is not
    signalled: SIGRTMIN+12 may be another module's signal there (Vayu's jyoti
    capsule uses 12), and a bar running `vesha waybar --once` watches the
    files `vesha waybar --sources` names instead."""
    import signal
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                cmd = [c.decode(errors="ignore") for c in f.read().split(b"\0") if c]
        except OSError:
            continue
        mine = len(cmd) >= 2 and cmd[-1] == "waybar" and os.path.basename(cmd[-2]) == "vesha"
        if mine:
            try:
                os.kill(int(pid), signal.SIGRTMIN + 12)
            except OSError:
                pass
```

The match is strict on purpose. A real-time signal that a process doesn't handle ends it, so a loose match like "anything with waybar in its command line" could kill the wrong thing. The last argument has to be `waybar` and the one before it has to be `vesha`. `vesha waybar --once` doesn't match, and it doesn't need to: it prints one line and exits.

That's called from the three places a switch can come from: the CLI, the switcher, and the watcher that switches by itself at the limit.

## A bar that already watches files

That left `--once` bars without a way to hear about a switch. For them, the bar can watch the same files vesha writes. `vesha waybar --sources` prints them, one per line:

- the accounts (a switch rewrites them)
- the usage cache (the watcher, the status line and the switcher write it)
- the config (where `warn_at` and `switch_at` live)

The code is three paths and a return:

```python
if "--sources" in ctx.flags:
    for path in (core.STATE, os.path.join(core.CACHE, "usage.json"), core.CONFIG):
        print(path)
    return 0
```

A bar host that already watches files, like Vayu's bar-events, can run `vesha waybar --once` when one of them changes and gets the same line the stream would print. On a desktop that only wants the line on a change, that's about 18 MB less than keeping a `vesha waybar` interpreter alive.

One file is missing from the list on purpose. The status line's `live.json` is rewritten on every Claude reply. Watching it would mean a redraw per reply, and the usage cache already follows it whenever the numbers change.

There's a cost, and the README says so. The stream also redraws every minute, so a usage window that resets shows up within a minute. A file-watching bar sees that reset only at the usage cache's next write, which the watcher does every few minutes.

## Making `--once` cheap enough to run on every change

If a bar is going to start `vesha waybar --once` on every change, startup cost matters. An answer can come straight from the usage cache, with no network at all. Even so, the module imported `urllib.request` and `concurrent.futures` at the top, so every run paid for them.

Now they load only on the paths that fetch:

```python
import urllib.error   # here, not at the top: `vesha waybar --once` and the wrapper never need it
import urllib.request
```

```python
import concurrent.futures   # only when something is asked: a cached answer stays cheap
```

An answer from the cache now takes about 70 ms of CPU instead of 170. The `claude` wrapper, which asks vesha which account applies in the current folder before starting Claude Code, goes through the same code and gets the same saving.

## What changed

- An account switch no longer refreshes any waybar module other than vesha's own stream.
- A bar can drop the running `vesha waybar` process and redraw from file changes instead, about 18 MB lighter.
- A cached `--once` (and the wrapper) costs about 70 ms of CPU, down from 170.

The lesson is about who owns a signal number. `SIGRTMIN+12` sent to waybar belongs to the bar's config, not to the program sending it. If you want to wake your own process, find it and signal it. If you can't, hand the host something it can watch.

## Also in this release

The website at [vesha.theyashsawarkar.dev](https://vesha.theyashsawarkar.dev/) now has Vayu's Spatial look: graphite glass, a floating navigation bar, near-white links and main button, and no more all-caps labels. The tool's screenshot sits blurred behind the page, the hero is centred with the logo and the verse, the page you're on shows as a white pill, the "On this page" and footer panels are glass, and releases are cards. The navigation also stays on one line on a phone.
