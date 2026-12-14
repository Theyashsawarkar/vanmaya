+++
title = "My launcher was on every workspace at once, so I made it a window"
summary = "I moved a sway desktop shell's panels from wlr-layer-shell to floating GTK 4 windows. They stay on their workspace now, and the launcher's first frame went from 16-23 to 29-58 ms."
date = 2026-12-20
category = "linux"
cover = "my-launcher-was-on-every-workspace-at-once-so-i-made-it-a.png"
+++
Open the launcher on workspace 1, switch to workspace 3, and the launcher is there too. Every panel in the desktop shell I work on did this: the launcher, the calculator, quick settings. They showed up on every workspace at once, and none of them could be moved. You couldn't drag one aside or send it to another workspace. It sat where the shell put it.

In 0.15 I fixed that by turning every panel into an ordinary window. This post covers why the old design behaved that way, what the switch involved, the three sway behaviours that caught me out, and the cost, which shows up in the first frame.

## Layer surfaces belong to the screen

Every panel used to be a wlr-layer-shell surface. Layer shell is the Wayland protocol bars, docks and wallpapers use. A layer surface is attached to an output (a screen), not to a workspace. To the compositor it's part of the screen, the same way a status bar is, so it's visible whatever workspace you're on.

That's fine for a bar. It's wrong for a launcher you opened on one workspace for one task.

The shell worked around it. It listened for workspace events and hid and re-showed panels as you switched, so a panel looked as if it stayed on its workspace. Building that took a lot of code: a state machine with slots, covers, keyboard handling and a settle step, plus about 30 tests to keep it honest. Even with all that, a panel still couldn't be moved, because layer surfaces are anchored to the edges of the output. Moving and focusing are things the compositor does for windows, and these weren't windows.

## Each panel is now an undecorated GTK 4 window

The fix was to stop faking window behaviour and use a window. Each panel is now a GTK 4 toplevel with no decorations and a fixed size. Sway floats a window like that by itself, without any rule from me. Once it's a floating window, sway handles everything I used to fake:

- it stays on the workspace it was opened on
- you can move it with the mouse or the keyboard
- you can send it to another workspace
- it takes focus like any other window

Here's a sketch of the idea in PyGObject terms. It shows the shape of the change and isn't copied from the shell:

```python
# a sketch: an undecorated, fixed-size toplevel
win = Gtk.Window()
win.set_decorated(False)
win.set_resizable(False)
win.set_default_size(width, height)
win.present()
```

That let me delete the whole hide-and-reshow layer. The workspace logic is sway's job now.

## Placing a panel once, as it maps

A plain window gives up one thing: the shell no longer decides where it appears. A layer surface is anchored wherever you ask. A toplevel lands wherever the compositor puts it.

So the shell follows sway's window events over IPC and filters them by its own pid, which means it only reacts to its own windows. When one of its panels maps, it gets placed by kind:

- most panels are centred
- one panel goes in its own corner
- a panel that belongs next to an anchored panel goes beside it

The rule that matters most is that placement happens once, as the window maps. After that the shell never moves an open panel again. If you drag a panel somewhere, it stays there. The old design couldn't offer that, and it's the main reason I made the change.

## Three things sway taught me

None of these were hard once I saw them, but each one cost me some time.

**A runtime `for_window` needs its commands quoted.** In sway's command language a comma separates commands. If you add a `for_window` rule over IPC with several commands in it, sway splits the line at the comma. The first command becomes part of the rule and the rest run right away, on whatever window has focus. Here's an example of the shape (not the shell's real rule):

```
# example: the comma ends the rule here
for_window [app_id="panel"] floating enable, border none

# example: quoted, the whole list belongs to the rule
for_window [app_id="panel"] "floating enable, border none"
```

**Sway sends `new` before it knows the title.** When a window maps, sway's `new` window event arrives before the title is set. If placement depends on which panel it is, the `new` event doesn't tell you enough. Placement now waits for the `title` event that arrives in the same commit, and places the window then.

**A window can't be drawn off screen.** The shell warms panels up so the first real open is quick. With layer surfaces I could draw a panel somewhere invisible. A toplevel has no such place: if it maps, it's on a workspace. The warm-up now lends the panel's widget tree to a hidden layer surface for one frame, then takes it back. The detail that makes this work is that GTK 4.24's GPU caches are per display, not per surface. One frame on the hidden layer surface warms the caches the real window will use later.

## What it cost: the first frame

I measured the time from key press to first frame, headless, before and after:

| Panel | Layer shell | Window |
|---|---|---|
| launcher | 16-23 ms | 29-58 ms |
| emoji | 20 ms | 66 ms |
| clipboard | 7 ms | 29 ms |

Every panel got slower to show its first frame. The extra time is the configure round trip every window pays. A toplevel has to ask the compositor for its size and state and wait for the answer before it can draw. A layer surface skips most of that negotiation.

I'm not going to call this free. The launcher's worst case more than doubled. What I got for it is a panel that behaves like every other window on the desktop: it stays on its workspace, it moves, and it stays where you put it. The warm-up through the hidden layer surface is what keeps the cost to one round trip and stops it growing on top of that.

## What I'd tell someone building panels on sway

Layer shell is for things that belong to the screen: bars, docks, overlays. If a panel is something you open for a task on one workspace, it's a window. Make it one and let the compositor handle workspaces, focus and moving, rather than rebuilding those with show and hide events. Expect to pay for the configure round trip, and measure it so you know what you paid.

## Also in this release

- Removed the slot/cover/keyboard/settle state machine that faked per-workspace panels, along with its 30-odd tests.
- 82 tests pass.
- Placement listens to sway's window events over IPC, filtered to the shell's own pid, and never moves an open panel.
- Warm-up lends each panel's widget tree to a hidden layer surface for one frame.
