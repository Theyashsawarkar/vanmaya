+++
title = "When a panel's first frame comes late: keeping the keyboard in vyom"
summary = "vyom v0.13.1 fixes panels that opened lit but sent your keys to the window behind. The timing now starts when the panel's frame is painted, not when vyom asks for the change."
date = 2026-12-08
category = "linux"
tool = "vyom"
cover = "when-a-panels-first-frame-comes-late-keeping-the-keyboard.png"
+++
vyom is the panel runtime behind Vayu's launcher and system panels on Wayland: one resident GTK 4 process that runs small tools (a launcher, a calculator, quick settings, Docker, Wi-Fi and more) as keyboard-driven layer-shell panels. Since v0.13.0, several panels can be open at once and the keyboard behaves like a window's keyboard. v0.13.1 fixes a bug in that keyboard handling. The bug only showed up when a machine was slow, and it was easy to misread.

## 🎹 The symptom

You open a panel. It shows up lit, which is how vyom marks the panel that has the keyboard. But the keys you type go to the window behind it. You press the panel's key again (or click its capsule on the bar, Docker's in this case) to focus it, and it closes instead, because a tool's key toggles its panel.

The same thing happened when you clicked a panel beside another one and its raise came late.

## 🪟 Some background: a keyboard like a window's

v0.13.0 gave panels window-like focus rules:

- 🔑 The panel opened last has the keyboard.
- 🖱️ A click on another panel gives the keyboard to that panel.
- 🪟 A click on a window gives the keyboard to the window, and the panels stay open.

Only the panel with the keyboard takes keys exclusively. The others take none. So how does vyom know you clicked a window? Sway doesn't send a message saying so. When you click a window, sway takes the keyboard away from the exclusive panel and gives it straight back. vyom watches for that blip: if the panel with the keyboard loses it, vyom checks again 40 ms later, and if no other panel has it, a window took the keyboard and the panel lets go.

The trouble is that sway makes the same blip for another reason. It hands an exclusive panel the keyboard when the panel's surface maps (or takes a new keyboard mode or layer), and that handover is also a quick away-and-back. To vyom, it looks exactly like a click on a window.

## ⏱️ Why it broke on a slow frame

vyom already knew about the handover blip. It ignored focus changes for 250 ms after it *asked* for a change: showing a panel, switching its keyboard mode, raising it.

But sway doesn't act when vyom asks. It acts when the surface commits, and that happens with the panel's next frame. Usually the frame comes well within 250 ms. A cold panel or a busy machine is a different story: first frames came 230-380 ms after the request on the desktop the day this was fixed, and once 3 s. By then the 250 ms window had closed, so sway's handover looked like a click on a window, and the panel gave up the keyboard it had just been given.

The timer was right. It just started at the wrong moment.

## 🔧 The fix: settle from the frame, not the request

The new rule is short. Each change vyom makes (a panel shown, a keyboard mode, a raise) counts as settling until the panel has painted the frame that carries it, then for 250 ms more. If the frame never comes, the hold runs out after 2 s.

The logic lives in a small pure class in `vyom/places.py`, so it can be tested without GTK:

```python
class Settle:
    AFTER = 0.25
    HOLD = 2.0

    def __init__(self):
        self.until = 0.0
        self.holds = {}    # panel name -> when its hold runs out without a frame

    def now(self, now, seconds=None):
        """A change takes effect now (nothing left to paint for it)."""
        self.until = max(self.until, now + (self.AFTER if seconds is None else seconds))

    def hold(self, name, now):
        """name's change takes effect with its next frame."""
        self.holds[name] = now + self.HOLD
        self.now(now)

    def painted(self, name, now):
        """name painted that frame: sway has it now, settling from here."""
        if self.holds.pop(name, None) is not None:
            self.now(now)

    def quiet(self, now):
        """No change of Vyom's own is under way: a focus notice now is yours."""
        for n, end in list(self.holds.items()):
            if end <= now:
                del self.holds[n]
        return now >= self.until and not self.holds
```

Each panel gets its own hold, so two panels changing at once don't cut each other short. `quiet()` is true only when no hold is open and the 250 ms after the last frame has passed.

The app connects this to GTK's frame clock. After it shows a panel, and from `Panel.set_keys` and `raise_up`, it calls `settle_after`:

```python
def settle_after(self, panel):
    name = panel.plugin.name
    self.settling.hold(name, time.monotonic())
    clock = panel.get_frame_clock() if panel.get_visible() else None
    if clock is None:
        return   # nothing to paint yet: the hold runs out after Settle.HOLD

    def painted(c, *_):
        c.disconnect(hid)
        self.settling.painted(name, time.monotonic())
    hid = clock.connect("after-paint", painted)
    panel.queue_draw()   # a frame comes even when nothing on it changed
```

The `queue_draw()` matters. A raise or a keyboard-mode change may not change anything on screen, and GTK only paints when something needs drawing. Asking for a frame means `after-paint` fires even then.

The focus checks then ask `Settle.quiet()` before treating a blip as a click on a window:

```python
if self.places.focus != name or panel.is_active() or not self.settling.quiet(time.monotonic()):
    return
GLib.timeout_add(40, self._lost_check, name)
```

Nothing else changed. A click on a window, made while vyom isn't changing anything, still gives the window the keyboard, as it did before.

## 🧪 Tests

`tests/test_places.py` has a new set of Settling tests:

- 🐢 a 270 ms first frame, the case that used to fail
- ⚡ a quick first frame, which should behave as before
- 🕳️ a frame that never comes, where the 2 s hold has to end
- 👥 two panels settling at once

Because `Settle` takes the time as an argument, these tests don't need GTK, a compositor or real waiting.

## 📏 What it changed

The numbers were measured headless, in a nested sway with a real waybar:

- 🐳 A bar click opening patra (the Docker tool) got the keys 6 times in 6. Before: 5 in 6.
- 🧭 The launcher plus quick settings, opened over a window: 7 in 7. Before: 2 in 7.
- 🔁 dvara, patra, kendra, ganit, and dvara with kendra, with and without windows on either workspace, opened by `swaymsg` and by a key binding: 40 in 40 kept the keyboard across a workspace switch and back.
- 🖱️ A click on a window still takes the keyboard, and a click on a panel gives it back.

## 💡 The lesson

> Time things from when they happen, not from when you asked for them.

A fixed delay after a request quietly assumes that the request lands within that delay. On a fast machine that's almost always true, so the bug only shows up when the machine is busy, which is also when it's hardest to work out why. Tying the window to the frame the compositor actually receives removes the guess.

The fix shipped in v0.13.1. vyom and its tools are on GitHub (github.com/Theyashsawarkar/vyom), and the site is at https://vyom.theyashsawarkar.dev/.
