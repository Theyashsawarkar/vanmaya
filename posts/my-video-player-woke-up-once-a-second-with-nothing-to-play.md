+++
title = "My video player woke up once a second with nothing to play"
summary = "A resident GTK + libmpv player was busy all day while idle. Why it happened, how starting and stopping mpv on demand fixed it, and a checklist for any library that runs its own threads."
date = 2027-01-16
category = "linux"
seo_title = "libmpv idle wake-ups: start mpv only when needed"
description = "A resident GTK + libmpv player woke once a second while idle. Starting mpv on demand took idle context switches to zero. How, plus a checklist."
og_title = "My idle video player woke once a second. Now it sleeps."
og = "my-video-player-woke-up-once-a-second-with-nothing-to-play-og.png"
tool = "drishya"
cover = "my-video-player-woke-up-once-a-second-with-nothing-to-play.png"
+++
The window was closed. Nothing was queued and nothing was loaded, and drishya was still waking up all day with nothing to play. drishya is my keyboard-driven video player for YouTube, your files and any stream. In v0.5.0 every one of those idle wake-ups is gone. Two things caused them, and neither ever stopped: a timer of mine and a thread inside a library I embed. Most of the fix was to stop running mpv when nothing needs it.

## Why idle cost matters here

drishya isn't a program you open and close. It runs as one resident process, `drishya daemon`, and you can start it with your session as a systemd user service so the window opens at once. The player is libmpv bound with ctypes, drawing into a GTK GLArea through mpv's OpenGL renderer.

So the daemon is always there. Whatever it does while you're not watching anything, it does all day. A player that is hidden and empty should do nothing, and mine wasn't doing nothing.

## What was waking it

There were two culprits.

The first one was mine. drishya saves your position every 5 s so it can resume where you left off. That save ran all the time: while playing, but also while paused, hidden, or with nothing loaded at all. A timer that saves the position of nothing is still a timer, and every tick wakes the process.

The second one wasn't mine. mpv's network thread (curl) woke the player once a second, all day.

## The obvious suspect, and why it wasn't enough

The timer looks like the whole story, and part of the fix is exactly what you'd expect: in v0.5.0 the 5 s save runs only while something plays, and the timer stops itself when playback stops.

But that alone doesn't get an idle player to quiet. As long as mpv is running, its own thread keeps going, and I can't make it stop from the outside. The paused case shows this clearly. With a video loaded, paused and hidden, mpv has to stay alive, and the player went from about 160 context switches per two minutes to 138. That's better, but nearly all of what's left is mpv's own thread. Fixing my timer fixed my share of the problem, and mpv's share was still there.

If a library keeps a thread you can't quiet, the only way to stop it is to not have the library running.

## The fix: mpv only when it's needed

In v0.5.0, mpv starts the first time it's needed, which means when the window opens or when there's something to play. It stops again when nothing is loaded and no window is on screen. In the code that's `ensure_player` and `release_player` in `core.py`, and `release_soon` / `_release` in `app.py`.

Tearing down an embedded player that draws through OpenGL is where it gets fiddly. Three rules kept it safe:

- **Never release from inside mpv's callbacks.** The release is scheduled on the GLib main loop and never runs inside one of mpv's own event callbacks. Terminating mpv from code that mpv itself is calling into is asking for trouble.
- **Detach the render surface first.** The render surface is detached before mpv is terminated, so mpv frees its GL objects while the GL context still exists. Do it in the other order and mpv tries to free GL objects with no context to free them in.
- **Don't release mid-load.** mpv isn't released while a video is pending or the loading stage is up.

I made one deliberate trade. While a video is loaded, even paused and hidden, mpv keeps running, so the video comes back at once when you return to it. That's why the paused case still has mpv's thread in it, and I'd rather keep that than make you wait for a paused video.

## The numbers

I counted the player's context switches over two minutes in two states, before and after v0.5.0:

| State | Before | After |
|---|---|---|
| Idle, hidden, nothing loaded | about 155 | 0 |
| Video loaded, paused and hidden | about 160 | 138 |

The first row is the one that matters for a resident daemon. With nothing loaded, the player went from about 155 wake-ups per two minutes to none. The second row is the trade above: mpv stays up for a fast return, and what's left is nearly all mpv's own thread.

## Saving your place without the ticking

Once the save timer stopped running all the time, I had to make sure you never lose your place. v0.5.0 saves it when you pause, when a seek lands, when you stop, when you close the window and when you quit. Before v0.5.0, a seek while paused wasn't saved. That was a real bug, and this work turned it up.

History is still written to disk every 30 s, as before. That write sometimes slipped to 35 s. Now it's a monotonic-clock check of more than 29 s, so it doesn't drift.

Two smaller fixes came along in the same release:

- `queue.json` now records which video was current, including an autoplay pick. After a restart, play resumes that video where you were, not the first one in the queue.
- If you remove the current video before you play it, drishya no longer starts the next one on its own.

## What to take away

If you embed libmpv, or any library that brings its own threads, into a long-running app, here's the checklist I ended up with:

1. **Find out who's waking you.** Count context switches while the app is idle, in each state that matters to you (empty, paused, hidden), over a fixed window.
2. **Fix your own timers first.** Run them only while there's work for them to do, and have them stop themselves when the work stops.
3. **For threads you can't quiet, own the lifetime.** Create the library when it's first needed and terminate it when nothing needs it.
4. **Tear down from the main loop**, never from inside the library's own callbacks.
5. **Free GPU resources while the context exists.** Detach the render surface before you terminate.
6. **Don't tear down mid-operation.** Skip the release while something is pending or loading.
7. **Save state on events, not only on a clock.** Pause, seek, stop, close and quit are the moments that matter.

The lesson is simple: if a library you embed keeps a thread running that you can't quiet, create it when you need it and terminate it when you don't.

v0.5.0 came out on 2026-11-28. drishya is at https://drishya.theyashsawarkar.dev/.
