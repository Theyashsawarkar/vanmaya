+++
title = "My battery panel spent half a second asking for the power profile"
summary = "urja ran powerprofilesctl three times on the main loop at every opening. Moving that state into Vyom's daemon took the first frame from 0.5-0.9 s to 25-70 ms."
date = 2026-12-30
category = "linux"
tool = "urja"
cover = "my-battery-panel-spent-half-a-second-asking-for-the-power.png"
+++
urja is the battery card for [Vyom](https://github.com/Theyashsawarkar/vyom), my keyboard-driven panels for Wayland. You press a key and it shows a charge ring, the time left, the power draw, a 3-hour charge graph, the battery's health and the power profile. Press the key again and it's gone. A panel like that is only worth having if it's there the moment you ask, and urja's first frame took 0.5 to 0.9 seconds to show up. That happened on every opening, not only the first.

## Where the half second went

The card asked about the power profile while it was being built. The old path is still in the code for anyone on an older Vyom, so here are the three calls as they run there (the lines are from `urja/__init__.py`, the comments are mine):

```python
# is there a power-profiles-daemon at all?
util.have("powerprofilesctl") and util.run("powerprofilesctl get")[0] == 0
# which profiles does it offer?
avail = util.run("powerprofilesctl list")[1]
# which one is on?
self.show_profile(util.run("powerprofilesctl get")[1])
```

Each `powerprofilesctl` run took about 170 ms, and all three ran on the main loop. Nothing got drawn until the last one came back. Three times 170 ms is 510 ms, which is the bottom of that 0.5-0.9 s range before the card has drawn a single widget.

The card also had a second, quieter cost. It took its own charge samples for the graph on a 2-minute timer, so the plugin woke up every 2 minutes even while it was hidden.

## The daemon already had the answer

Vyom runs a daemon all the time anyway. Vyom 0.9 gave it a live state module, `vyom.live`, which watches UPower and power-profiles-daemon and keeps a snapshot current from their own D-Bus signals. That meant the information urja kept asking for was already sitting in a process that was running.

urja picks it up when it's there and falls back when it isn't:

```python
try:            # Vyom 0.9's live state: UPower and power-profiles-daemon, kept current by their signals
    from vyom import live as state
except ImportError:
    state = None
```

Reading the profile is now a dictionary lookup:

```python
def live_profiles(self):
    """(offered, active) from Vyom's live state, or None (an older Vyom,
    no power-profiles-daemon): then powerprofilesctl, as before."""
    snap = state.get("power_profiles") if state is not None else None
    return (snap["profiles"], snap["active"]) if snap and snap.get("profiles") else None
```

Switching doesn't wait either. The control redraws right away and the daemon's signal confirms the switch:

```python
def set_profile(self, key):
    if self.live_profiles():
        self.show_profile(key)      # at once; the daemon's signal confirms it
        state.set_power_profile(key)
        return
    util.run(["powerprofilesctl", "set", key])
    self.show_profile(util.run("powerprofilesctl get")[1])
```

urja also watches `power_profiles`, so a switch made somewhere else (from kendra, the quick settings card, or from a key) redraws the control if the card is showing one.

The 2-minute timer went away too. With the live state, a sample is taken only when UPower says the charge or the state changed:

```python
elif state is not None:
    # A sample when UPower says the charge or state changed, no
    # wakeups in between.
    self.sample()
    state.watch("battery", lambda _s: self.sample())
```

That was v0.4.0. The first frame came in at 25-70 ms, down from 0.5-0.9 s.

## The graph went the same way

One part of the card still fetched data when it opened: the charge graph. It read UPower's history over D-Bus in the background and filled the gaps with urja's own samples. Those samples live in the plugin's memory, so a Vyom restart threw them away.

Vyom 0.10's live state keeps the battery's history as well: it reads UPower's own record once and adds every change after that. In v0.5.0, urja reads the graph straight from it:

```python
if self.live_history:
    h = state.history("battery", seconds=battery.HISTORY)
    if h is not None:
        return h
return sorted(getattr(self, "hist", []) + list(self.samples))
```

When that's available, `fetch_history` returns at once and urja takes no samples of its own. Because the record is in the daemon, the graph is whole on every opening and also after Vyom restarts.

## Why a full battery drew an empty graph

While I was moving the graph, a bug came up. If the laptop had been plugged in and full for 3 hours, the graph was blank. That's the most ordinary state a laptop on a desk is in.

UPower's history only records changes. urja used to ask `GetHistory` for the last 3 hours. If the charge hadn't moved in that time, the window held no points at all, and UPower leaves out the point just before the window when you ask for the window only. So the charge was known (100%, unchanged), but the answer came back empty.

The fix in `urja/battery.py` asks for the whole record, which is a few hundred points, and cuts the window itself:

```python
# all of it (a few hundred points): asked for the window only,
# UPower leaves out the point before it, so a charge that hasn't
# moved for 3 hours (plugged in, full) came back as nothing
rows = call(path, "org.freedesktop.UPower.Device", "GetHistory",
            GLib.Variant("(suu)", ("charge", 0, 100000)), "(a(udu))")[0]
return since(sorted((t, v, st == 1) for t, v, st in rows), seconds)
```

`since` keeps the points inside the window plus the one before it, which is the charge at the moment the window starts:

```python
def since(points, seconds, now=None):
    """The points in the last `seconds`, and the one before them (the
    charge when the window starts: UPower writes only changes)."""
    cut = (now or time.time()) - seconds
    i = next((k for k, p in enumerate(points) if p[0] >= cut), len(points))
    return points[max(0, i - 1):]
```

The graph's binning already carries the last known value forward, so a single point from four hours ago is enough to draw a flat line at 100% across the whole window.

## What changed

- First frame: 25-70 ms, down from 0.5-0.9 s on every opening.
- No wakeups while the card is hidden. Samples follow UPower's change signals, or Vyom keeps the history and urja takes none.
- The charge graph is whole on opening and after a Vyom restart, and a battery that's sat unchanged for 3 hours no longer draws a blank one.
- An older Vyom still works. Without the live state, the profile comes from `powerprofilesctl` and samples run on the 2-minute timer, as before.

## Also in this release

v0.4.0 also brought the Spatial look: thicker pill sliders and bars, and a light rim on the profile under the cursor. There are new screenshots, taken with made-up demo data. The [website](https://urja.theyashsawarkar.dev/) moved closer to Vayu's own: graphite glass, a floating navigation bar, and releases shown as cards.

## What I'd take from it

A panel that opens on a key should only draw when it opens. Anything it has to ask the system belongs in something that's already running, kept current from the system's own signals. And when a history only records changes, keep the point before the window. Without it, a quiet stretch looks exactly like having no data.

The code is in [urja](https://github.com/Theyashsawarkar/urja) and the live state is in [Vyom](https://github.com/Theyashsawarkar/vyom).
