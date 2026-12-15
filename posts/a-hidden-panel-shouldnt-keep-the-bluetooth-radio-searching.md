+++
title = "A hidden panel shouldn't keep the Bluetooth radio searching"
summary = "Vyom 0.13 hides panels instead of closing them. setu stopped its Bluetooth scans only in closed(), so a hidden panel kept scanning. Here's how parked() and unparked() fixed it."
date = 2027-01-17
category = "linux"
seo_title = "setu v0.7.0: stop Bluetooth scans when a panel is hidden"
description = "Vyom 0.13 hides panels instead of closing them, and setu stopped its BlueZ scans only in closed(). Here's how parked() and unparked() fix that."
og_title = "Our panel was hidden, not closed. The radio kept searching."
og = "a-hidden-panel-shouldnt-keep-the-bluetooth-radio-searching-og.png"
tool = "setu"
cover = "a-hidden-panel-shouldnt-keep-the-bluetooth-radio-searching.png"
+++
You open setu's panel, look at the Nearby list, then switch workspace. The panel is gone from the screen. Under Vyom 0.13, though, it hasn't closed. It's only hidden. And setu kept asking the Bluetooth radio to search for devices to fill a list nobody could see.

That one's on me. Every scan setu started was stopped in a single place, `closed()`, and a hidden panel never gets there.

## What changed under me

Vyom 0.13 (ADR 17) keeps panels open per workspace. When you leave a panel's workspace, or another panel takes the centre, Vyom hides it. It doesn't close it. That's a good change for the user: you come back and the panel is as you left it.

For setu it quietly changed a word. I'd written "while the panel is open" all over the code, and what I meant was "while it's on screen". Those used to be the same thing. Now they aren't.

## What setu leaves running

While the panel is showing, setu runs two kinds of search at once (and yes, that's the count I'm allowed to say: both of them).

For the Nearby list, setu runs `bluetoothctl` as a subprocess:

```sh
bluetoothctl --timeout 60 scan on
```

Next to that, setu runs its own LE discovery through BlueZ's D-Bus API, with the discovery filter `Transport` set to `le` and `DuplicateData` set to true. That's how it reads Google Fast Pair earbuds: they announce left, right and case batteries in their Bluetooth LE advertisements, while BlueZ itself keeps a single battery level. I want all three, so I listen to the adverts myself.

The detail that matters: BlueZ keeps one discovery per D-Bus client. setu's LE scan adds to `bluetoothctl`'s `scan on` instead of replacing it, and setu's own `stop()` ends only its own scan. So stopping cleanly means stopping each of them on its own terms.

Before v0.7.0, all of that lived in `closed()`. It ended the LE scan, terminated the `bluetoothctl` process and ran `bluetoothctl scan off`. Correct, as long as the panel closes. Under Vyom 0.13, hiding it doesn't count as closing. The `bluetoothctl` scan has its timeout, but the LE scan has no timeout of its own. It would go on until you came back and actually closed the panel.

## The answer that looked right and wasn't

The obvious move is "hidden is close enough to closed, call the same code". It looks right because the scan-stopping part is exactly what I wanted.

But `closed()` does more than stop scans. It unwatches Vyom's live BlueZ state, sets `is_open` to false, and cancels a pairing session. That last part is the problem. During pairing setu shows the 6-digit code big, and Enter confirms that it matches. If you switch workspace in the middle of that, say to check something, and come back, the pairing should still be there. Reusing `closed()` would have killed it the moment the panel was hidden.

So hiding needed its own hook, one that stops the searching and nothing else.

## The fix: parked() and unparked()

setu v0.7.0 (released 2026-11-28, commit 3668db4, "Stop scanning while parked, scan again when shown (Vyom 0.13)") adds both.

`parked()` stops the LE scan and the `bluetoothctl` scan. It skips the adapter-wide `bluetoothctl scan off` while a pairing session is running, because pairing still needs the adapter, and its docstring says so plainly: a pairing already under way goes on while the panel is hidden.

What `parked()` doesn't do matters just as much. It doesn't unwatch Vyom's BlueZ state, doesn't touch `is_open`, doesn't cancel pairing. The panel is still open. It's just not on screen.

`unparked()` is the other half. It calls `start_scan()` and starts the LE scan in the background, stopping it again if the panel is no longer open by the time the start finishes. When the panel shows again, it's as you left it, and it searches again.

In short:

- `closed()`: stop the scans, unwatch BlueZ state, `is_open` to false, cancel pairing.
- `parked()`: stop the scans; leave the adapter alone if pairing is running; touch nothing else.
- `unparked()`: start the scans again, with a check in case the panel closed meanwhile.

## The gap I already know about

This isn't the first time a scan outlived its panel. v0.6.0 fixed the buds' scan running on after the panel closed while BlueZ was still starting it, which kept the Bluetooth radio busy. The fix was a check in `opened()`, with this comment:

```python
# closed while BlueZ started the scan: its stop found nothing yet
```

The LE scanner's `start()` returns early when it's already on, and it sets `on` to true only after `StartDiscovery` returns. So a `stop()` that arrives during the start finds nothing to stop, and the scan turns on after you've left.

`unparked()` has the same kind of guard, but it checks only `is_open`. Parking doesn't change `is_open`. So if you show the panel and hide it again before the LE scan finishes starting, that guard won't catch it. Nobody has reported this; I found it by reading the code. It's the next thing to fix, and it's the same lesson again.

## Also in v0.7.0

CI now installs PyGObject with GTK 4, cairo and gtk4-layer-shell from apt (`python3-gi`, `python3-gi-cairo` and the GTK 4 and layer-shell typelibs) and runs the system Python. The tests that import GTK had been failing on GitHub with `No module named 'gi'` ever since they were added. All tests passed in an `ubuntu:latest` (26.04) container. The website footer also lists pranali in the family list now.

## The takeaway

When a host splits "open" from "on screen", check which of the two each thing you start depends on. A scan, a timer, an animation, a poll: most of them only matter while someone can see the result. Something like a pairing session belongs to "open". If all your cleanup lives in a single teardown hook, the split will find you.

setu is at https://setu.theyashsawarkar.dev/.

If you write plugins for a host that hides instead of closing, how do you handle work that's started but not finished, like a scan still starting, when the plugin is hidden and shown again quickly?
