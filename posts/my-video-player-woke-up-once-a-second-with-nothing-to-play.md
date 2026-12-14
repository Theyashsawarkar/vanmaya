+++
title = "My video player woke up once a second with nothing to play"
summary = "drishya sat hidden and empty, yet made about 155 context switches every two minutes. A save timer and mpv's curl thread were why. Now it's zero."
date = 2027-01-16
category = "linux"
tool = "drishya"
cover = "my-video-player-woke-up-once-a-second-with-nothing-to-play.png"
+++
drishya is meant to stay out of the way. It's a keyboard-driven video player for YouTube, your files and any stream, and it can live as one resident process (`drishya daemon`, started with your session as a user service) so the window opens at once when you press the key. Hidden, with nothing loaded, it has nothing to do.

It wasn't sitting still, though. Hidden, with nothing loaded, the player made about 155 context switches every two minutes. With a video loaded but paused and hidden, it made about 160. Nothing was playing and nothing was on screen, so none of that work was needed.

## What kept waking it

Two things were running whether or not there was anything to do.

The first was mine. drishya saves where you are in a video every 5 seconds. That timer ran all the time: playing, paused, hidden, or with nothing loaded at all. Every five seconds it woke the player.

The second was mpv. drishya plays through libmpv, bound with ctypes. mpv's network thread (`curl`) woke the player once a second, all day, even with no file open.

The timer was easy to fix. The curl thread is mpv's, not mine, so the fix there was to not have mpv running when nothing needs it.

## The timer: run only while something plays

The save timer now starts when playback starts and stops itself when it ends. `playing` is one property, and the tick checks it each time:

```python
@property
def playing(self):
    return self.current is not None and not self.paused and not self.idle

def _update_tick(self):
    """The position is saved every 5 s while something plays, and the
    timer stops with it: a paused, hidden or empty player doesn't wake."""
    if self.playing and self._tick_id is None:
        self._tick_id = GLib.timeout_add_seconds(5, self._save_tick)

def _save_tick(self):
    if not self.playing:
        self._tick_id = None
        return False
    if self.duration and not self.current.get("live"):
        self.store.touch(self.current, pos=self.pos, duration=self.duration)
        if time.monotonic() - self._last_save > 29:   # every 6th tick (timers drift a little)
            self._last_save = time.monotonic()
            self.store.flush()
            self.emit("history")
    return True
```

`_update_tick()` is called wherever playback can start: when `pause` changes, when `idle-active` changes, when a file loads, when a seek lands. Returning `False` from the tick removes the GLib timeout, so a paused player has no timer at all.

The in-memory position is updated every 5 s; the history goes to disk every 30 s, as before. That 30 s write sometimes slipped to 35 s. It's now a check against the monotonic clock with a second of slack (`> 29`), so the sixth tick always counts even when the timer drifts a little.

With no timer while paused, your place is saved when you pause, when you stop, close the window or quit, and when a seek lands. That last one had a gap: a seek while paused wasn't saved before. Now mpv's `restart` event, which fires when a seek lands, writes it to disk if you're paused, since no tick will come along to do it:

```python
if self._seeking:          # a seek landed (paused too): its place is saved now
    self._seeking = False
    self.pos = self.player.get("time-pos", self.pos) or self.pos
    if self.paused:
        self._save_position()   # to disk: no tick runs while paused
```

## mpv: start late, stop early

mpv now starts the first time it's needed: when the window shows, or when there's something to play. `ensure_player()` creates it if it isn't there:

```python
def ensure_player(self):
    """mpv, started if it isn't (False: it can't be)."""
    if self.player is None and self.player_error is None:
        try:
            self._start_mpv()
        except mpv.MPVError as e:
            self.player_error = str(e)
            log.error("no player: %s", e)
    return self.player is not None
```

Stopping it took more care. The app listens for player and video events, and once mpv reports it's idle, it schedules a release on the main loop. It never tears mpv down from inside one of mpv's own event callbacks:

```python
def release_soon(self, *_):
    if self._release_id is None and self.core.player is not None and self.core.idle:
        self._release_id = GLib.idle_add(self._release)

def _release(self):
    self._release_id = None
    if not self.quitting and not any(w is not None and w.get_visible() for w in (self.window, self.mini)):
        self.core.release_player()
    return False
```

Then the core checks again. If something is pending, or the loading screen is up, mpv stays:

```python
def release_player(self):
    if self.player is None or not self.idle or self._pending is not None or self.stage is not None:
        return False
    if self.surface is not None:
        self.surface.detach()      # mpv frees its GL objects while the context exists
    self.player.terminate()
    self.player = None
    self.render_ready, self.paused, self._started = False, True, False
    return True
```

The `detach()` comes first for a reason. mpv draws into a GTK `GLArea` through its OpenGL renderer, and it has to free its GL objects while that context still exists. Terminate first and the order is wrong.

One choice here was deliberate: mpv stays while a video is loaded, even paused and hidden, so the video comes back at once when you press the key.

## What it changed

- Idle, hidden, nothing loaded: about **155** context switches per two minutes before, **none** now.
- A video loaded, paused and hidden: about **160** before, **138** now, nearly all of it mpv's own thread. That's the price of keeping the video ready, and it's paid only while you have something loaded.

## Back on the video you were on

A related fix: after a restart, play started the first video in the queue, not the one you were watching. `queue.json` now records which one was current, an autoplay pick too, so play resumes that video where you were. And if you remove that video before you play it, drishya doesn't start the next one on its own.

## Also in this release

- **Spatial look**: the window is graphite glass with a lit top edge and 28 px corners (sway's rule matches), with rounder controls throughout. Where you are is near-white, the theme's accent. Without [varna](https://github.com/Theyashsawarkar/varna), the colours are Vayu's Spatial palette.
- The [website](https://drishya.theyashsawarkar.dev/) has its own address and took the same look: the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, the page you're on as a white pill, glass panels, releases as cards. pranali joins the family list in the footer, and the site builder passes ruff.

The code is on [GitHub](https://github.com/Theyashsawarkar/drishya).

The thing to take from this: if a library you embed keeps a thread running that you can't quiet, create the library when you need it and terminate it when you don't.
