+++
title = "My battery card ran powerprofilesctl three times before it drew anything"
summary = "Why urja's card was slow to open, how reading the power profile from a daemon that was already running fixed it, and why a full, plugged-in laptop showed a blank graph."
date = 2026-12-30
category = "linux"
seo_title = "powerprofilesctl on the main loop: a slow GTK card fixed"
description = "Why urja's battery card ran powerprofilesctl three times before its first frame, what fixed it, and why full laptops drew blank graphs."
og_title = "My battery card asked three times before drawing anything"
og = "my-battery-panel-spent-half-a-second-asking-for-the-power-og.png"
tool = "urja"
cover = "my-battery-panel-spent-half-a-second-asking-for-the-power.png"
+++
You press the key, and the battery card takes a moment to appear. It's not long, but you notice it. It happened every time you opened it, not just the first.

urja is the battery card for Vyom, a set of keyboard-driven panels for Wayland. A panel you open with a key should be on screen as soon as you press it. Mine wasn't. The cause turned out to be three runs of the same command-line tool, one after another, on the main loop, before the card drew a single pixel. Now the card asks a daemon that was already running, and the wait is gone. Fixing that also led me to a second bug: on a full, plugged-in laptop, the charge graph went blank.

## What was wrong

On every opening, the card wanted to know the current power profile (power-saver, balanced, performance) so it could draw the profile control. To find out, it shelled out to `powerprofilesctl`. Three times:

```sh
powerprofilesctl get    # is power-profiles-daemon there at all?
powerprofilesctl list   # which profiles exist?
powerprofilesctl get    # which one is active?
```

Each of those ran on the GTK main loop, so nothing else could happen until all three came back. No frame, no input, just waiting. None of the three calls was wrong on its own. One was an availability check, one listed the profiles, and one read the active one. But a card that opens on a key pays for all of them, every time.

## The hunt

The tempting fix is to cache the answer: run the commands once, keep the result, and skip them next time. That would have helped the second opening, but it's wrong in a quieter way. The profile can change while the card is hidden, from kendra or from a key, and a cached answer would just show the old one. Then I'd have needed something to notice the change, and that something already existed.

power-profiles-daemon announces every profile change on D-Bus. Vyom 0.9 added a live state (`vyom.live`) that listens to those signals and keeps the current values. So the answer was already sitting in a process that was running anyway, and it stayed current because the daemon itself kept it current. urja didn't need to ask anyone. It just needed to read what Vyom already knew.

## The fix

In v0.4.0, with Vyom's live state available, the card reads the power profile from it and runs no commands at all when it opens.

Switching profiles changed too. It's now a D-Bus call that doesn't wait: the control redraws right away, and the daemon's own signal confirms the switch when it comes. Because the card listens to the same signals, a profile switched somewhere else, from kendra or a key, redraws urja's control as well.

The graph's own charge samples changed the same way. They used to be taken every 2 minutes. Now they're taken when UPower says the charge or the state changed, so there are no wakeups while the card is hidden.

If Vyom's live state isn't there, nothing breaks. Samples are still taken every 2 minutes, and the profile still comes from `powerprofilesctl`, as before.

## The numbers

Here's what the changelog for v0.4.0 records for the time to the card's first frame on opening:

- **before:** 0.5-0.9 s (500-900 ms) on every opening, with three `powerprofilesctl` runs on the main loop
- **after:** 25-70 ms, with the profile read from Vyom's live state

Each `powerprofilesctl` run took 170 ms. Three of them come to 3 × 170 ms = 510 ms, which accounts for most of the old wait before the card had even started drawing.

## The blank graph

While I was in this code, v0.5.0 went further. With Vyom 0.10, the charge graph comes from Vyom's battery history: UPower's own record is read once, then every change since is added. There's no fetch on opening and urja takes no samples of its own. The graph is whole on every opening, and also after Vyom restarts.

That's also where my dead end was. Asking UPower for only the time window the graph shows looked like the obvious, efficient thing to do: why fetch more than you'll draw? But UPower's history records only changes, so a quiet battery has very few points. If the charge hadn't moved for 3 hours (plugged in and full), there was no point inside the window, and UPower leaves out the point before the window when you ask for the window only. Nothing in the window meant nothing to draw, so the graph was blank exactly when the battery was at its most boring.

The fix asks UPower for the whole record, which is only a few hundred points, and carries in the charge at the moment the window starts. The graph's bins already carry the last known value forward, so once that starting value is there, a flat line draws as a flat line.

The idea, in a sketch (not urja's exact code):

```python
def since(points, start):
    """Points from start on, led by the value in effect at start."""
    before = [p for p in points if p.time <= start]
    after = [p for p in points if p.time > start]
    if before:
        after.insert(0, Point(start, before[-1].value))
    return after
```

## What I'd take away

Two things, both easy to forget:

- **A panel that opens on a key should only draw when it opens.** Anything it needs to know should already be known. If a daemon is already running and announcing changes, read from it, and let its signals keep you current. Don't spawn processes on the main loop to ask again.
- **When a history records only changes, keep the point before the window.** If you don't, a value that didn't change looks the same as a value that's missing.

v0.4.0 also brought the Spatial look (thicker pill sliders and bars, and a light rim on the profile under the cursor), new screenshots taken with made-up demo data, and a website closer to Vayu's. urja is at https://urja.theyashsawarkar.dev/.

If you've written a panel or widget that shows the power profile: did you listen to power-profiles-daemon on D-Bus yourself, or go through something shared like this? I'd like to hear how you handled the case where the daemon isn't running.
