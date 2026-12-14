+++
title = "A hidden panel shouldn't keep the Bluetooth radio searching"
summary = "Vyom 0.13 hides panels instead of closing them. setu only stopped its Bluetooth scans on close, so v0.7.0 adds parked() and unparked()."
date = 2027-01-17
category = "linux"
tool = "setu"
cover = "a-hidden-panel-shouldnt-keep-the-bluetooth-radio-searching.png"
+++
Vyom 0.13 (ADR 17) now keeps panels open per workspace: leave the workspace, or open another panel in the centre, and the first one hides. It isn't closed. Come back and it's there as you left it.

For [setu](https://setu.theyashsawarkar.dev/), the Bluetooth panel, it broke an assumption. Every scan setu starts was stopped in one place, `closed()`, and a hidden panel never reaches `closed()`.

## Two scans, one place that stopped them

While it's open, setu runs two searches.

The first is ordinary discovery for the Nearby list, the devices around you sorted closest first:

```python
self.scan = subprocess.Popen(["bluetoothctl", "--timeout", "60", "scan", "on"],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
```

The second is setu's own LE scan for earbud batteries. BlueZ only knows one battery level for earbuds, but Google Fast Pair buds put left, right and case in their Bluetooth LE advertisements. To read them, setu asks BlueZ for every advertisement, duplicates included:

```python
self._call(path, "org.bluez.Adapter1", "SetDiscoveryFilter",
           GLib.Variant("(a{sv})", ({"Transport": GLib.Variant("s", "le"),
                                     "DuplicateData": GLib.Variant("b", True)},)))
self._call(path, "org.bluez.Adapter1", "StartDiscovery")
```

BlueZ keeps one discovery per D-Bus client, so this one runs alongside bluetoothctl's and doesn't replace it. Its `stop()` ends only setu's own discovery.

Both were stopped in `closed()`:

```python
def closed(self):
    ...
    self.is_open = False
    self.background(self.fp.stop)       # our LE scan ends with the panel
    ...
    if self.scan and self.scan.poll() is None:
        self.scan.terminate()
    self.scan = None
    if bluez.have():
        util.spawn(["bluetoothctl", "scan", "off"])
```

Under Vyom 0.13 that wasn't enough. Switch workspace and the panel hides, but `closed()` doesn't run, so the radio would go on searching for a list nobody can see. The LE scan has no timeout of its own and would run until the panel finally closed.

## The fix: parked() and unparked()

Vyom 0.13 gives a tool two new hooks: `parked()` when its panel hides and stays open, and `unparked()` when it shows again. setu v0.7.0 implements both.

```python
def parked(self):
    """Vyom 0.13 (ADR 17): the panel hid but stays open (you left its
    workspace, or another panel took the centre). The scans stop (a
    radio searching for a list nobody sees); a pairing under way goes on."""
    self.background(self.fp.stop)
    if self.scan and self.scan.poll() is None:
        self.scan.terminate()
    self.scan = None
    if bluez.have() and self.session is None:
        util.spawn(["bluetoothctl", "scan", "off"])

def unparked(self):
    """It shows again as you left it, and searches again."""
    self.start_scan()
    fp = self.fp

    def start():
        fp.start()
        if not self.is_open:
            fp.stop()
    self.background(start)
```

`parked()` looks a lot like `closed()`. The difference is in what it leaves alone. It doesn't unwatch Vyom's live BlueZ state, doesn't set `is_open` to false, and doesn't cancel a pairing. The panel is still open. It just isn't searching.

## Don't break a pairing on the way out

The line that matters here is the condition on `scan off`:

```python
if bluez.have() and self.session is None:
    util.spawn(["bluetoothctl", "scan", "off"])
```

`self.session` is a pairing in progress: setu shows the 6-digit code big and waits for you to press Enter if it matches the one on the device. In `closed()`, a running session gets cancelled, because the panel's going away. In `parked()` it doesn't. Switch workspace while a device is pairing and the pairing goes on, still there when you come back. So the adapter-wide `scan off` is skipped while a session runs. Only setu's own scans end: the bluetoothctl process and the LE discovery.

## A race I'd fixed once already

The `if not self.is_open` check in `unparked()` is the same one `opened()` has, and it comes from v0.6.0. `StartDiscovery` is a D-Bus call that runs in the background. If you closed the panel while BlueZ was still starting the scan, `closed()` called `stop()` first. It found nothing running yet, and the scan that came up a moment later ran on with no panel and kept the radio busy. The fix: once the background start finishes, check whether the panel is still open, and stop the scan if it isn't.

`unparked()` starts the same scan the same way, so it gets the same guard.

## What the guard doesn't cover

The guard in `unparked()` checks whether the panel closed while the scan was starting. It doesn't check whether the panel was parked again in that window. Flip to the workspace and straight back off it, and `parked()` can call `stop()` before `start()` has set `on`, the same shape as the v0.6.0 bug.

The bigger lesson is in the diff. Every "while the panel is open" in the code really meant "while it's on screen". When a host splits those two states, look for each place that starts something and check which of the two it depends on.

## Also in this release

- CI now installs PyGObject with GTK 4, cairo and gtk4-layer-shell from apt (`python3-gi`, `python3-gi-cairo`, `gir1.2-gtk-4.0`, `gir1.2-gtk4layershell-1.0`) and runs the system Python. The tests that import GTK had been failing on GitHub with `No module named 'gi'` ever since they were added, because setup-python's interpreter doesn't have it. Checked in an ubuntu:latest (26.04) container: all tests pass.
- The website's footer lists pranali in the Vyom family, and the site builder passes ruff.

setu is on GitHub at [Theyashsawarkar/setu](https://github.com/Theyashsawarkar/setu) and needs [Vyom](https://github.com/Theyashsawarkar/vyom); the parked behaviour needs Vyom 0.13.
