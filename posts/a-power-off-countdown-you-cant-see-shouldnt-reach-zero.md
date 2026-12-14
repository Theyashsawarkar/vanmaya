+++
title = "A power-off countdown you can't see shouldn't reach zero"
summary = "Vyom 0.13 can hide a panel without closing it. vishram's 5-second power-off countdown kept going in a hidden panel, so now hiding the panel stops it."
date = 2027-01-04
category = "linux"
tool = "vishram"
cover = "a-power-off-countdown-you-cant-see-shouldnt-reach-zero.png"
+++
vishram is my power menu for [Vyom](https://github.com/Theyashsawarkar/vyom). Lock and suspend happen as soon as you press them. Log out, reboot and power off wait 5 seconds first. While they wait, the tile's icon turns into a red ring that fills up, a red notice says "Powering off in 3 s", and any key cancels. That countdown is the menu's safety net: one stray key in a power menu can lose unsaved work.

Vyom 0.13 changed when a panel is on screen, and that left a gap. A panel can now be hidden and still be open. If you hid the power menu in the middle of a countdown, nothing in vishram stopped the timer. The countdown would keep running where you couldn't see it, and at zero it would log you out or power off.

## What changed underneath

Vyom 0.13 (its ADR 17) keeps panels open per workspace and side by side. A panel stays open but hides when you leave its workspace, or when another panel takes the centre. Vyom calls this parking the panel, and it tells the plugin through a new hook, `parked()`.

Before this, a panel had two states that mattered to vishram: on screen, or closed. vishram already handled both. Parking adds a third state, and vishram had nothing for it.

## Why the countdown kept going

The countdown is a GLib timer. Choosing log out, reboot or power off starts it:

```python
self.pending = key   # wants_all_keys(): from now on every key reaches key() first
self.total_ms = self.left_ms = int(float(self.conf.get("countdown", 5)) * 1000)
...
self.timer = GLib.timeout_add(STEP, self.tick)
```

`STEP` is 100 ms. Every tick redraws the ring and the notice. When `left_ms` reaches zero, the action runs:

```python
def tick(self):
    if not self.pending:
        return False
    self.left_ms -= STEP
    if self.left_ms <= 0:
        key = self.pending
        self.timer = None
        self.cancel()
        self.run(key)
        return False
    self.draw_ring()
    ...
    return True
```

None of that checks whether the panel is on screen, and the timer doesn't care. Before this release, only three things stopped the countdown: a key (any key except Enter and the bare modifiers), the Cancel button, or the panel closing:

```python
def closed(self):
    self.cancel()
```

A parked panel isn't closed. So a countdown you couldn't see had no way to stop on its own, and the next thing it would do was run `systemctl poweroff`.

## The fix: parking counts as a cancel

The rule the menu already had was that anything you do during a countdown stops it. Leaving the workspace, or bringing another panel to the centre, is something you do. So `parked()` gets the same treatment as a stray key:

```python
def parked(self):
    """Vyom 0.13 (ADR 17): the panel hid but stays open (you left its
    workspace, or another panel took the centre). A countdown you
    can't see must not log you out: it stops, as any key stops it."""
    self.cancel()
```

`cancel()` was already the one place that undoes a countdown. It removes the GLib source, clears `pending`, puts the tile's normal icon back in place of the red ring, and brings back the quiet note at the bottom:

```python
def cancel(self):
    if self.timer:
        GLib.source_remove(self.timer)
    key, self.timer, self.pending = self.pending, None, None
    if key and hasattr(self, "icons"):
        ...
        self.buttons[key].remove_css_class("counting")
    if hasattr(self, "notice"):
        self.show_idle()
```

Clearing `pending` also turns off `wants_all_keys()`, so keys go back to their usual jobs once the countdown is gone.

The fix itself is one line. Most of the work was seeing that parked is its own state: not open, not closed, and a countdown has to handle it too.

## What it changed

The power menu stays open when it's parked. Come back to the workspace and it's still there, with Lock focused and the idle note telling you that log out, reboot and power off wait 5 s first. The thing that's gone is the countdown. If you still want to power off, press `p` again and you get a fresh 5 seconds, right in front of you.

The countdown doesn't pause and pick up where it stopped. It resets. Starting again from zero costs you one key. A half-finished countdown waiting for you on another workspace could cost you a lot more.

The lesson goes further than this menu. A confirmation step only protects you while it's on screen. When the framework under you adds a new way for things to be hidden, every timer that leads to something you can't undo has to be checked against it.

## Also in this release

- **Spatial look**: big glass buttons with 24 px corners, a light rim on the tile you're on, rounder notices.
- New screenshots in the Spatial look, taken with made-up demo data (WebP, sharp on high-density screens).
- The [website](https://vishram.theyashsawarkar.dev/) gets Vayu's Spatial look: graphite glass, a floating navigation bar, near-white for links and the main button, and the tool's own colour only as its signature. No more all-caps labels.
- The site is also closer to Vayu's own: the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, the page you're on as the white pill, glass "On this page" and footer panels, and releases as cards.
- pranali joins the family list in the site's footer, and the site builder passes ruff.

To install or update, the steps are in the [vishram repo](https://github.com/Theyashsawarkar/vishram).
