+++
title = "My Wi-Fi panel ran a dozen nmcli commands before it showed anything"
summary = "How tarang stopped measuring when it opens: the network list and speed graph now come from Vyom's live state, and a hidden panel pauses the per-second readings."
date = 2026-12-27
category = "linux"
seo_title = "GTK Wi-Fi panel: live state instead of nmcli runs"
description = "How tarang dropped a dozen nmcli runs on open: its network list and speed graph read Vyom's live state, and a hidden panel pauses per-second readings."
og_title = "My Wi-Fi panel was the wrong place to measure the network"
og = "my-wi-fi-panel-ran-a-dozen-nmcli-commands-before-it-showed-og.png"
tool = "tarang"
cover = "my-wi-fi-panel-ran-a-dozen-nmcli-commands-before-it-showed.png"
+++
A dozen `nmcli` runs. That's what tarang, my Wi-Fi panel, did every time it opened, before it could show you a single network. Over v0.6.0 to v0.9.0 that whole step went away. The list is there when the panel opens, the speed graph opens on the whole last minute, and when the panel is hidden it stops asking for readings at all.

The fix wasn't making the measuring faster. The panel was the wrong place to measure.

## What was wrong

tarang runs inside Vyom, my Wayland shell. You open it, look at your networks, maybe join one, and close it. It's on screen for a few seconds at a time.

In those few seconds it had to find everything out from scratch. Which networks are around, which one is active, its addresses, which networks are saved. Each answer came from shelling out to `nmcli`, and it took about a dozen of those before the list could fill. So every open started with an empty list.

The speed graph had the same problem in a different form. tarang read the card's counters once a second, but only while the panel was open. Open it and the graph started from nothing, then crawled in one point at a time. By the time it had anything worth looking at, you'd usually closed it.

Rescans were a guess. Ask for a rescan and tarang waited a fixed 4 s, then refreshed the list and hoped NetworkManager had finished.

## The hunt, and the parts that looked right

Each of these choices made sense when I made it.

Sampling only while the panel was open looked like the responsible choice. Why read network counters every second for a graph nobody is looking at? It's cheap to skip, and it felt tidy. The cost was that the graph could never show history, because nothing was keeping any.

The 4 s refresh looked right too. NetworkManager takes a few seconds to scan, so waiting a few seconds and then asking again is a reasonable rule. But it's still a guess. It's wrong when the scan is quick, and wrong in the other direction when it's slow.

And running `nmcli` on open is simply the obvious way to ask NetworkManager anything from a script. It works. It's just a separate process for every question, asked over again each time the panel opens.

All three came from the same assumption: the panel is in charge of finding things out. It isn't the right owner for that job. It's open for a few seconds, and something else in the system is running the whole time.

## The cause

Vyom is always running. NetworkManager already sends signals when anything changes. The panel didn't need to ask. It needed to read what something long-lived had already heard.

## The fix

**v0.6.0: the list.** Networks, the active one, its addresses and saved networks now come from Vyom's live state, and NetworkManager's own signals keep that current. When the panel opens, the list is already there. Before this, filling it took those dozen `nmcli` runs, 0.2-0.5 s of an empty list on every open. Now there's nothing to run.

A rescan is now a D-Bus request. The results arrive by themselves while the panel shows, so the refresh 4 s later is gone. It's only kept for the case with no live state:

```python
def rescan(self, refresh=True):
    self.scan_asked = time.time()
    if not (state is not None and getattr(state, "wifi_rescan", None) and state.wifi_rescan()):
        util.spawn(["nmcli", "device", "wifi", "rescan"])
    GLib.idle_add(self.update_scan_chip)
    if refresh and state is None:   # NetworkManager takes a few seconds to scan (the live state hears it)
        GLib.timeout_add_seconds(4, lambda: (self.refresh(), False)[1])
```

With an older Vyom, tarang asks `nmcli` as before.

**v0.7.0: the graph.** With Vyom 0.10, the live state reads the card's counters all the time: every 2 s, and every second while the panel shows. tarang no longer samples them itself. When the panel opens, it loads Vyom's history and the graph opens on the whole last minute:

```python
def sample_traffic(self):
    dev = self.traffic_dev()
    if not dev:
        return False
    if self.net_watch is not None:
        h = state.history("net", dev=dev, step=1, window=live.WINDOW)
        if h is not None:
            self.traffic.load(h, dev)
            self.update_live()
            return True
    # no history from Vyom: take one sample here, as before
    ...
```

**v0.8.0: every connection.** Once the history lived in Vyom, every connection could have it, not only Wi-Fi. Ethernet, a phone over USB, mobile broadband, Bluetooth and VPNs each get a row under Connected, and each one's graph opens full from Vyom's history of that device. The header reads Network once anything but Wi-Fi is up, and Space c d disconnects the selected connection. A machine without a Wi-Fi card now lists its connections instead of only saying "No Wi-Fi card found".

**v0.9.0: say when nobody's looking.** The one thing the old approach did right was not doing work for a panel nobody could see. I wanted that back without losing the history. Vyom 0.13 (ADR 17) hides the panel when you leave its workspace or another panel takes the centre, and shows it again unchanged. tarang now hears both:

```python
def parked(self):
    if state is not None and self.net_watch is not None:
        state.unwatch(self.net_watch)
        self.net_watch = None

def unparked(self):
    if state is not None and hasattr(state, "history") and self.net_watch is None:
        self.net_watch = state.watch("net", self.net_reading, fast=True)
    if self.tick_id is None:
        self.tick_id = GLib.timeout_add_seconds(1, self.tick)
    self.sample_traffic()
    self.update_scan_chip()
```

While the panel is hidden, Vyom's by-the-second speed readings stop, and `tick()` stops itself because the panel isn't visible. When the panel shows again, the graph has the whole last minute at once and the scan chip's clock runs again. With an older Vyom nothing changes, because it never calls these hooks.

## What changed for someone using it

- The network list is there on open: no `nmcli` runs and no empty list.
- A rescan's results show up when NetworkManager has them, not after a fixed wait.
- The speed graph opens on the last minute, for every kind of connection.
- A hidden panel costs nothing extra, and it comes back as you left it.

A few smaller things shipped in the same releases. Joining a network now tries again up to 3 times when a second try can fix the failure, and a wrong password is reported at once. A card stuck "unavailable" shows Reset Wi-Fi, which turns the radio off and on. CI now installs PyGObject and GTK 4 from apt, so the GTK-importing tests run on GitHub, where they had failed with `No module named 'gi'`.

## The takeaway

If you're building a panel, a popover or anything else that lives for a few seconds, don't have it find out the state of the world when it opens. Let something that's always running keep that state, have the panel read it, and let the panel say when nobody's looking so the expensive part can pause.

The pattern is three small pieces: a live state that listens to the system's own signals, a history the panel loads in one call, and a pair of hooks (`parked` / `unparked`) that the host calls when the panel is hidden and shown. Each one falls back cleanly when the host is older.

tarang is at https://tarang.theyashsawarkar.dev/.
