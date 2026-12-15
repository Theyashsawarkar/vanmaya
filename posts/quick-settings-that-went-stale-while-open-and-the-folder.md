+++
title = "My quick settings went stale while open, and the fix was to watch the folder"
summary = "How kendra v1.6.0 keeps file-backed tiles current while the panel is open: a GIO monitor on the folder, not the file, with no polling and no config change."
date = 2027-01-11
category = "linux"
seo_title = "GIO folder monitor keeps GTK quick settings tiles live"
description = "kendra v1.6.0 used to read a tile's state file only when quick settings opened. Now a GIO monitor on the folder redraws it on change, with no polling."
og_title = "My quick settings went stale while open. The fix: watch the folder"
og = "quick-settings-that-went-stale-while-open-and-the-folder-og.png"
tool = "kendra"
cover = "quick-settings-that-went-stale-while-open-and-the-folder.png"
+++
I set Jyoti from my phone, glance at the quick settings panel that's already open, and the pill still shows the old level. It stays wrong until I close the panel and open it again. Nothing was broken, exactly. The panel just never looked again.

In kendra v1.6.0 a tile's state now follows its file while the panel is open. The kernel tells kendra about the change, so there's no polling. And the fix that held up watches the folder, not the file.

## What was wrong

kendra is the quick settings panel for Vyom: a bento of Wi-Fi, Bluetooth, volume, brightness, Jyoti, notifications, power mode and wallpaper. Back in v1.1.0 I let tiles say where their state lives:

```toml
live = "file:/path/to/state"
```

That replaced running a status command every time the panel opened. `on_when` and the levels' `when` get matched against the file's text. Reading it is deliberately boring: up to 4096 bytes, stripped, and an `OSError` gives an empty string.

The catch was *when* it got read: only when the panel opened. That's fine if the panel is the only thing changing the state. It isn't. Jyoti can be set from the phone or from the bar, and any script can write the file. If any of that happened while the panel was up, the tile kept showing whatever was true when you opened it. Jyoti's pill offers Off, Akhaṇḍa and Nandādīpa, so it could sit there showing the wrong one of the three.

## The hunt

The first idea that comes to mind is polling: re-read the file on a timer while the panel is open. I'd already been down that road with this panel. The traffic chart used to sample every 2 s forever, and v1.1.0 cut that back to only while the panel shows. Adding another timer that wakes up just to find nothing changed went against that cleanup. Something else can change the state, so the right thing is to be told when it does.

The next obvious idea is to watch the file itself. It looks right, but it misses a common case. Lots of tools don't write a file in place. They write a temp file and rename it over the old one. After that the path has the old name, but it's a new file. A monitor on the old file is watching something that's no longer at that path.

That's the turn: **watch the folder, not the file.** A folder monitor sees the rename land, whichever way the writer saved the file.

## The fix

`watch_state_files()` finds every tile that already uses `live = "file:..."`. Nobody's config has to change. It groups the wanted paths by `os.path.dirname`, so tiles whose files share a folder share one monitor. Each folder gets a monitor from `Gio.File.monitor_directory` with `Gio.FileMonitorFlags.WATCH_MOVES`. Here's a trimmed sketch of how it fits together:

```python
def watch_state_files(self):
    if self.monitors:          # already watching
        return
    by_folder = group wanted paths by os.path.dirname
    for folder, paths in by_folder:
        try:
            mon = Gio.File.new_for_path(folder).monitor_directory(
                Gio.FileMonitorFlags.WATCH_MOVES, None)
        except ...:
            log.debug("can't watch %s", folder)   # skip it
            continue
        mon.connect("changed", on_changed)
        self.monitors.append(mon)

def on_changed(monitor, f, other, event):
    touched = paths of f and other
    if touched hits a wanted file and the panel is visible:
        GLib.idle_add(self.refresh_live_tiles)
```

A few details in there matter:

- **Both `f` and `other`.** With `WATCH_MOVES`, a rename reports both sides, so the callback collects both paths and reacts if either is a file a tile cares about. That's the part that catches "written to a temp file, renamed into place".
- **Only while visible.** Nothing redraws for a panel nobody can see.
- **`GLib.idle_add`, not a direct call.** The callback schedules `refresh_live_tiles()` on the main loop instead of redrawing from inside the monitor callback.
- **A folder that can't be watched isn't fatal.** It's logged at debug level and skipped, and that tile still reads its file when the panel opens, same as before.

## Fitting it into the panel's life

The monitors follow the panel's life, which v1.5.0 had already made more involved. With Vyom 0.13, quick settings can sit beside the launcher or a centred panel. While parked there, the buds' Bluetooth listening and the chart's sampling stop.

- **Opened:** `start_watching()` runs, and `watch_state_files()` is the first thing it calls.
- **Parked:** the chart and the buds stop as before, but the file monitors stay. They cost nothing until the kernel has something to say.
- **Unparked:** `refresh_all()` then `start_watching()`. `watch_state_files()` returns early because monitors already exist, so nothing gets doubled.
- **Closed:** `stop_watching()` cancels every monitor and empties the list.

That's the whole of v1.6.0. There's nothing else in the release.

## The reveal

I don't have a timing to show you, because the before and after aren't measured in milliseconds. Before, a change made outside the panel showed up the *next time the panel opened*. After, it shows up while the panel is open. In the commit's words, Jyoti set from the phone or the bar now shows at once. And it costs no timer: no extra wakeups, just a kernel notification when the file actually changes.

## What to take away

If you write your own Vyom tiles, you don't need to do anything. A tile that already says `live = "file:..."` gets watched.

If you're building something similar in GTK or PyGObject, here's the checklist I'd hand you:

- When something other than your UI can change the state, let the kernel tell you. Don't poll.
- Watch the **folder**, not the file. A file replaced by a rename is a new file with the old name.
- Use `WATCH_MOVES` and check **both** paths the event gives you.
- Group by folder, so each folder gets one monitor no matter how many files you care about.
- Only redraw what someone can see, and go through `GLib.idle_add`.
- Tie the monitors to the UI's life: start on open, cancel everything on close.

One thing I'm still weighing: if you've watched state files from a GTK app, did you ever find a case where a folder monitor with `WATCH_MOVES` still missed a change? I'd like to know which writer did it.
