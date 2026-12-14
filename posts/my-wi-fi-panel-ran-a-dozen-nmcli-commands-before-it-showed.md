+++
title = "My Wi-Fi panel ran a dozen nmcli commands before it showed a network"
summary = "tarang used to ask nmcli for everything when it opened, and its speed graph started empty. Now it reads what Vyom has been watching all along, and pauses when it's hidden."
date = 2026-12-27
category = "linux"
tool = "tarang"
cover = "my-wi-fi-panel-ran-a-dozen-nmcli-commands-before-it-showed.png"
+++
Open [tarang](https://tarang.theyashsawarkar.dev/), the Wi-Fi panel I build for [Vyom](https://github.com/Theyashsawarkar/vyom), and up to v0.5 this is what happened: the panel appeared, the list was empty, and then it filled. In between, tarang ran about a dozen `nmcli` commands to get the networks, the one you're on, its addresses and the saved ones. That took 0.2 to 0.5 s, every time it opened.

The speed graph on the right had the same problem in another shape. tarang read the card's byte counters once a second, but only while the panel was open, so every time you opened it the graph started from nothing and filled in over the next minute.

Both problems had one cause: the panel did its own measuring, and it could only measure while it was open. Over the last four releases I moved that work out of the panel. v0.9.0 is the last piece.

## Asking at open time is always late

A panel like this is open for a few seconds at a time. Anything it has to go and ask for when it opens shows up late. And the slow part was the asking: separate `nmcli` processes, one after another.

Rescans had their own guess built in. After `nmcli device wifi rescan`, tarang waited a fixed 4 s and refreshed, because NetworkManager takes a few seconds to scan. If the scan finished sooner, you waited anyway. If it took longer, the refresh came too early.

## Letting Vyom keep the state

Vyom 0.9 added a live state: it follows NetworkManager over D-Bus, and NetworkManager's own signals keep it up to date. In v0.6.0 tarang's `collect()` reads networks, the active connection, addresses and saved networks from there instead of running `nmcli`. The list is there when the panel opens.

Rescanning became a D-Bus request, and the fixed 4 s wait only applies when there's no live state:

```python
def rescan(self, refresh=True):
    self.scan_asked = time.time()
    if not (state is not None and getattr(state, "wifi_rescan", None) and state.wifi_rescan()):
        util.spawn(["nmcli", "device", "wifi", "rescan"])
    GLib.idle_add(self.update_scan_chip)
    if refresh and state is None:   # NetworkManager takes a few seconds to scan (the live state hears it)
        GLib.timeout_add_seconds(4, lambda: (self.refresh(), False)[1])
```

With the live state, scan results come in as changes while the panel shows (at most one refresh a second), so the 4 s timer is gone. With an older Vyom it asks `nmcli` as before.

## A graph that opens full

The graph needed the same treatment. With Vyom 0.10, the live state reads the card's counters all along: every 2 s in the background, every second while this panel shows. tarang doesn't sample them itself anymore. When it opens, it asks for the last minute of history for the device it's showing:

```python
def sample_traffic(self):
    """The speeds: from Vyom's net history while it keeps one (the whole
    minute, at once), else one sample here. True when they were shown."""
    dev = self.traffic_dev()
    if not dev:
        return False
    if self.net_watch is not None:
        h = state.history("net", dev=dev, step=1, window=live.WINDOW)
        if h is not None:
            self.traffic.load(h, dev)
            self.update_live()
            return True
    a = self.snap.get("active") or {}
    wifi = dev == self.snap.get("dev")
    self.traffic.sample(dev, fallback_signal=(a.get("signal") or None) if wifi else None)
    self.update_live()
    return True
```

`net_watch` is a fast watch on Vyom's `net` readings, set up in `opened()`. It's what tells Vyom to read every second rather than every 2 s while the panel is visible. Without it (an older Vyom), the last branch takes one sample at a time, as tarang always did.

In v0.8.0 this also started paying off for things that aren't Wi-Fi. Ethernet, a phone over USB, mobile broadband, Bluetooth and VPNs each get a row under **Connected**, and the graph for any of them opens full too, from Vyom's history for that device.

## Hidden is different from closed

Vyom 0.13 changed how panels go away (its ADR 17). If you leave a panel open and switch workspace, or another panel takes the centre, Vyom now hides it and shows it again later, unchanged. It doesn't close it.

That created a gap. A hidden tarang still had its fast watch, so Vyom went on reading counters every second for a panel nobody could see. tarang's own one-second tick had the opposite problem. It stops itself as soon as the panel isn't visible:

```python
def tick(self):
    if not (self.panel and self.panel.get_visible()):
        self.tick_id = None
        return False
    ...
```

So the background work kept running when it wasn't needed, and the scan chip's clock ("Scanned 8 s ago") stopped and didn't start again when the panel came back.

Vyom 0.13 calls two hooks for this, and v0.9.0 implements them:

```python
def parked(self):
    """Vyom 0.13 (ADR 17): the panel hid but stays open (you left its
    workspace, or a panel took its place). Vyom's by-the-second
    readings stop with it; everything you see stays as it is."""
    if state is not None and self.net_watch is not None:
        state.unwatch(self.net_watch)
        self.net_watch = None

def unparked(self):
    """It shows again as you left it: the graph's last minute at once,
    its readings by the second, the scan chip's clock."""
    if state is not None and hasattr(state, "history") and self.net_watch is None:
        self.net_watch = state.watch("net", self.net_reading, fast=True)
    if self.tick_id is None:
        self.tick_id = GLib.timeout_add_seconds(1, self.tick)
    self.sample_traffic()
    self.update_scan_chip()
```

`parked()` drops the fast watch, and that's what stops the by-the-second readings. Nothing on screen gets torn down. `unparked()` sets the watch up again, restarts the tick, and calls `sample_traffic()` once. Because Vyom has kept reading in the background all along, that single call loads the whole last minute into the graph. You come back and the graph is full, not 40 seconds behind.

An older Vyom never calls these hooks, so nothing changes there.

## What it changed

- Opening the panel: before, about a dozen `nmcli` runs (0.2 to 0.5 s) before the list filled. After, the list is there when it opens.
- Rescan: before, a fixed 4 s wait and a refresh. After, results arrive as NetworkManager reports them.
- The graph: before, empty on open, filling over a minute. After, the whole last minute on open, and again when a hidden panel comes back.
- Hidden panel: the per-second readings stop while it's out of sight, and the scan chip's clock runs again when it returns.

Every step keeps a fallback. Without Vyom's live state, tarang uses `nmcli` and samples on its own, the way it did before.

## What I'd take from it

A panel you open for a few seconds is the wrong place to measure anything. Let something that's always running keep the state, and have the panel read it. Then give the panel a way to say "nobody's looking" so the expensive part can stop.

## Also in these releases

- v0.8.0: every connection gets Wi-Fi's view (Ethernet with link speed and duplex, a modem's operator and APN, a VPN's server and what it rides on). The header reads **Network** once anything but Wi-Fi is up, and `Space c d` disconnects the selected connection. A machine without a Wi-Fi card lists its connections instead of only saying "No Wi-Fi card found". CI now installs PyGObject and GTK 4 from apt, so the GTK-importing tests run on GitHub. Before, they failed there with `No module named 'gi'`.
- v0.6.0: joining a network tries again, up to three times, when a second try can fix the failure: a timeout, a card that isn't ready, DHCP, or a link that drops half-way. A wrong password is reported at once. A card stuck "unavailable" after sleep shows **Reset Wi-Fi**, which turns the radio off and on. A calmer panel in the Spatial look, and new screenshots made with demo data.
- v0.6.0: the website moves to Vayu's Spatial look.
