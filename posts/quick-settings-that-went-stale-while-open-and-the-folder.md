+++
title = "Quick settings that went stale while open, and the folder watch that fixed it"
summary = "kendra read a tile's state file once, when the panel opened. Set Jyoti from the phone and the pill stayed wrong. v1.6.0 watches the folder instead."
date = 2027-01-11
category = "linux"
tool = "kendra"
cover = "quick-settings-that-went-stale-while-open-and-the-folder.png"
+++
kendra is my quick settings panel for Vyom: a bento of Wi-Fi, Bluetooth, volume, brightness, Jyoti (keep awake), notifications and the rest. Since v1.1.0 your own tiles can say where their state lives instead of running a `status` command on every opening. One of those places is a plain file: `live = "file:<path>"`, a small file whose text is a mode or a level.

That file was read once, when the panel opened. If something else changed it while the panel was on screen (Jyoti set from the phone, a script), the tile kept showing the old state. The new one appeared only the next time you opened quick settings.

v1.6.0 fixes that. The tile now follows the file while the panel is open, and nothing polls.

## Where a tile's state comes from

A tile with a `live` spec gets its text from `kendra/live.py`. For a file it's as plain as it sounds:

```python
elif item.startswith("file:"):
    try:
        with open(system.expand(item[5:])) as f:
            v = f.read(4096).strip()
    except OSError:
        v = ""
```

That text is then matched against the tile's `on_when` and its levels' `when`, so a single file can say whether the tile is on, or which of Jyoti's levels (Akhaṇḍa, Nandādīpa) is current. A config might look like this (the path is an example):

```toml
[plugin.kendra.tile.jyoti]
live = "file:~/.local/state/jyoti/level"
```

The file is read at once, before the panel's first frame. The weak spot was *when* it was read. With the panel open, nothing went back to the file.

## No polling

The changelog says it plainly: no polling. Since v1.1.0 kendra has been removing that sort of wakeup: the traffic chart used to sample every 2 s forever, and now it samples only while the panel shows.

The kernel already knows when a file changes. GIO wraps that in `Gio.FileMonitor`, and kendra gets one from `monitor_directory`.

## Watch the folder, not the file

The changelog says the tile redraws when the file is "written or replaced". A file can be replaced by writing a new file and renaming it over the old one; then the file you were watching is gone and a different one has its name. kendra watches the **folder** that holds each file, with `WATCH_MOVES`, and checks both paths an event carries. This is `watch_state_files` in `kendra/__init__.py`:

```python
paths = set()
for t in [getattr(self.jyoti, "tile", None), getattr(self.notify, "tile", None),
          *[getattr(p, "tile", None) for p in self.parts]]:
    spec = getattr(t, "conf", {}).get("live") if t is not None else None
    for item in [spec] if isinstance(spec, str) else spec or ():
        if isinstance(item, str) and item.startswith("file:"):
            paths.add(system.expand(item[5:]))
folders = {}
for path in paths:
    folders.setdefault(os.path.dirname(path), set()).add(path)
for folder, wanted in folders.items():
    try:
        m = Gio.File.new_for_path(folder).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, None)
    except GLib.Error as e:
        log.debug("kendra: can't watch %s: %s", folder, e.message)
        continue

    def changed(_m, f, other, _ev, wanted=wanted):
        names = {x.get_path() for x in (f, other) if x is not None}
        if names & wanted and self.panel is not None and self.panel.get_visible():
            GLib.idle_add(lambda: (self.refresh_live_tiles(), False)[1])
    m.connect("changed", changed)
    self.file_watches.append(m)
```

A few details in there do the work:

- **One monitor per folder.** Paths are grouped by `os.path.dirname`, so two tiles whose files sit in the same folder share one monitor.
- **`f` and `other`.** With `WATCH_MOVES`, a rename reports both the old and the new path. If either one is a file a tile cares about, that's a change. Anything else in the folder is ignored.
- **Only while visible.** The callback checks that the panel is on screen before doing anything.
- **Redraw on idle.** `refresh_live_tiles()` re-reads every live tile from memory and the files, the same path the first frame uses. The callback schedules it with `GLib.idle_add` instead of running it there.
- **A folder that can't be watched** gets a debug line in the log and is skipped. The tile still reads its file on opening, as it did before.

## When the watching starts and stops

The monitors belong to an open panel. `start_watching()` runs when the panel opens and calls `watch_state_files()` first. `closed()` calls `stop_watching()`, which cancels every monitor:

```python
for m in self.file_watches:
    m.cancel()
self.file_watches = []
```

So a closed panel has no file monitors. That matches the rest of kendra: Bluetooth listening, the traffic chart and the live-state watches all run only while you can see the card.

In v1.5.0, with Vyom 0.13, quick settings can be *parked*: you leave the workspace and the card hides but stays open. Parking stops the buds' Bluetooth listening and the chart's sampling. It doesn't cancel the file monitors, but their callback does nothing while the panel isn't visible. When you come back, `unparked()` calls `refresh_all()`, so the tile is brought up to date anyway. `start_watching()` sees the monitors already exist and returns early.

## What changed

Before v1.6.0, a `file:` tile showed whatever the file said when the panel opened. Now it shows what the file says right now, for as long as the panel is open:

- Jyoti set from the phone or from the bar shows on the pill at once.
- A script that writes a mode into a file shows on its tile at once, whether it writes in place or writes a new file and renames it over the old one.
- There's still no timer. The kernel reports the change and kendra re-reads the file, up to 4096 bytes of it.

Nothing changes in the config. If a tile already uses `live = "file:..."`, it follows the file now.

## The takeaway

Reading state on open is fine until something besides your UI can change that state. Then let the kernel tell you, and watch the folder rather than the file, because a file that gets replaced is a new file with the old name.

## Also in this release

v1.6.0 is only this change. The release before it, v1.5.0, made quick settings work next to other panels with Vyom 0.13. They open beside the launcher or any centred panel and stay on the workspace you opened them on, pausing the buds' Bluetooth listening and the chart's sampling while you're elsewhere. Opening a tile's details or the power menu closes quick settings first.

kendra is at https://kendra.theyashsawarkar.dev/ and the code is at https://github.com/Theyashsawarkar/kendra.
