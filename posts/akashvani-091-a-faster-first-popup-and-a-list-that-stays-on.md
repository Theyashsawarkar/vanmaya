+++
title = "akashvani 0.9.1: a faster first popup, and a list that stays on its workspace"
summary = "The first popup of a session took 48 to 68 ms while the rest took 13 to 25. Making its windows while Vyom warms up brought it to ~26 ms, and popups now wait only while you read the list."
date = 2026-12-17
category = "linux"
tool = "akashvani"
cover = "akashvani-091-a-faster-first-popup-and-a-list-that-stays-on.png"
+++
📣 The first notification of a session was always the slow one. From key press to card on screen, it took 48 to 68 ms. Every one after it took 13 to 25. Same kind of card, same code, and only the first one was slow.

akashvani is the notification server for Vyom desktops on Wayland. Apps send it notifications over the standard freedesktop D-Bus interface. It draws them as glass cards in your theme, keeps a history with times, holds them during do not disturb, and gives you one keyboard-driven panel for all of it. It replaces mako or dunst, and it runs inside the Vyom daemon that's already running, so it adds no process of its own.

## Where the time went

Every popup sits in a layer-shell window. akashvani has two of these windows, called lanes: one for normal notifications and one for sliders (volume and brightness), so sliders can sit somewhere else with `osd_position`.

```python
def lanes(self):
    return (self.main, self.osd)
```

A lane makes its window the first time it needs one. That's lazy and cheap, but it meant the first notification of a session paid for making the window and realizing it (its surface and its renderer). Every notification after it found the window already there, which is why only the first one was slow.

## Doing the work before anyone is waiting

The fix is to do that work before anyone is waiting. Vyom is idle for a moment while it warms up after starting, and it calls a `prewarm()` hook on the tool once during that time. akashvani's version makes and realizes both lanes' windows:

```python
def prewarm(self):
    """Vyom calls this once while idle after it starts: the popups'
    windows are made and realized now (their surface and renderer), so
    the first notification of a session doesn't pay for it."""
    toast = getattr(self.server, "toast", None)
    for lane in (toast.lanes() if toast is not None else ()):
        w = lane.window()
        if w is not None and not w.get_realized():
            w.realize()
```

`lane.window()` returns `None` when the compositor has no layer-shell, so the hook does nothing there. Realizing a window doesn't show it. It stays hidden until a card arrives.

## What it changed

The first notification now shows in about 26 ms, and the later ones still take 13 to 25 ms.

> The first notification of a session shows as quickly as the rest.

## When popups should wait

The other half of getting popups right is knowing when not to show them. While the akashvani list is open, popups wait. You're already reading your notifications, so a card sliding in would only get in the way. The panel turns that on and off when it opens and closes:

```python
def opened(self, args):
    ...
    if self.server is not None and self.server.toast is not None:
        self.server.toast.suspend(True)

def closed(self):
    if self.server is not None and self.server.toast is not None:
        self.server.toast.suspend(False)
    super().closed()
```

Vyom 0.13 changed what "open" means (its ADR 17). Panels now stay open per workspace. When you leave the list's workspace, or another panel takes the centre, Vyom hides the list without closing it. With only those two hooks, a list hidden that way would still count as open, and popups would keep waiting for a reader who isn't there.

So Vyom 0.13 gives a tool two more hooks, `parked()` and `unparked()`, and akashvani uses them:

```python
def parked(self):
    # the list hid but stays open: popups show again
    if self.server is not None and self.server.toast is not None:
        self.server.toast.suspend(False)

def unparked(self):
    # it shows again as you left it, with what came meanwhile
    if self.server is not None and self.server.toast is not None:
        self.server.toast.suspend(True)
    if self.panel is not None:
        self.panel.refresh_now(keep_selection=True)
```

When the list is parked, popups show again. When it comes back, they wait again, and the list refreshes with whatever arrived in the meantime. The selection stays on the same notification you had picked. The rule is now simply this: popups wait only while you're reading the list.

## Cards that look like they belong

Volume and brightness keys don't make a pile of cards. They show one slider card that moves in place and stays out of the history.

v0.7.0 gave that card a proper look. Its icon sits in a small rounded square, the bar is thicker and filled in the slider's colour, and the value reads "65%" (or "Muted"). The colour comes from the notification's standard icon name (`audio-volume-*`, `display-brightness`…). The microphone is peach, anything else uses the accent, and a muted slider is grey.

Two fixes came with it. A slider's icon could stay grey when the icon theme ships its own fixed-colour "-symbolic" icons, so sliders now try Adwaita's recolourable icons first. And `vyom reload` now moves the popups. A changed `position`, `osd_position` or margin used to take effect only after Vyom restarted: the reload handed over the new settings, but nothing moved the windows.

v0.9.1 changes two colours. Volume was blue and brightness yellow. Now volume is lavender and brightness is sky, the same colours the bar uses for its icons, so a slider matches the bar icon it came from. Muted stays grey. It's four lines of CSS:

```css
.akv-osd.osd-volume .akv-osd-icon { background: alpha(@lavender, 0.16); color: @lavender; }
.akv-osd.osd-volume progressbar.akv-osd-bar progress { background: @lavender; }
.akv-osd.osd-brightness .akv-osd-icon { background: alpha(@sky, 0.16); color: @sky; }
.akv-osd.osd-brightness progressbar.akv-osd-bar progress { background: @sky; }
```

These are theme colour names, not hex values, so changing the theme recolours the sliders too.

In between, v0.8.0 gave the popups the Spatial look. Popups are graphite glass with a lit top edge and 22 px corners. Actions, tags and counts are pills: the first action is filled near-white (red on an urgent card), and app icons are round. An urgent card is framed and washed in red, instead of having a red bar on its left, and the volume and brightness bar is a pill with a round icon.

The website got the same look. It has the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, glass panels, and releases shown as cards. Its screenshots are new too, taken with made-up demo data.

## What I'd tell someone else

If something is built lazily, the first person to use it pays for it. When your program has an idle moment before anyone is waiting, that's the place to pay.

## Try it

akashvani is a tool for Vyom, my keyboard-driven panels for Wayland. It works on any compositor with layer-shell (sway, Hyprland, river, niri, Wayfire, labwc…).

```sh
git clone https://github.com/Theyashsawarkar/akashvani ~/.local/share/vyom/plugins/akashvani
vyom reload
akashvani doctor
```

Only one program can be the notification server, so stop mako or dunst first. `akashvani doctor` tells you whether it's serving. Everything else is on the site: https://akashvani.theyashsawarkar.dev/ and the code is at https://github.com/Theyashsawarkar/akashvani.
