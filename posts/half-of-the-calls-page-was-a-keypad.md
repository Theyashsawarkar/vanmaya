+++
title = "Half of the Calls page was a keypad"
summary = "darpana's Calls page kept a dialer open on half the screen. I gave that half to the person you picked, and moved the keypad behind one key."
date = 2027-01-09
category = "devlog"
tool = "darpana"
cover = "half-of-the-calls-page-was-a-keypad.png"
+++
darpana is the laptop's side of [ekatva](https://github.com/Theyashsawarkar/ekatva): my phone, mirrored in a [Vyom](https://github.com/Theyashsawarkar/vyom) popup. In v0.1.0 its Calls page was split in two. The left half was the call history. The right half was a dialer: a number box, twelve keys, a big green call button. That dialer stayed on screen whether you were dialing or not.

The history already had a green call-back button on every row, so the page offered two ways to place a call. Nothing on it showed one person on their own: every call with them, or how many of their calls were missed.

## The right half goes to the person

In the redesign (C1, commit `da0ad83`), the right side shows the person you picked. Click a row and it shows:

- their name and number, with **Call** and **Message** (Message opens your conversation with them in the Messages place)
- three facts: calls this week (with the time talked), the last call, and how many were missed
- every call with them, newest first

The left side got better at finding a call too. It's grouped by day (Today, Yesterday, then the weekday). It has a search that takes a name or digits, in any order of words, and a sort: newest, oldest, name, longest. The old two chips (Everything, Missed) became four: All, Missed (with its count), Incoming, Outgoing. The green call-back button stays on each row.

Day headers only show when the list is sorted by time. Sorted by name or by length, the list is drawn flat, with no day headers:

```python
for c in rows:
    if self.sort in ("newest", "oldest"):
        d = day_of(c.get("at"))
        if d != day:
            day = d
            self.list.append(day_head(d))
    self.list.append(self.row(c))
```

## One person, two spellings

A "person" page only works if all of a person's calls land on it. Phone numbers don't cooperate. The same contact can show up as `+91 98…` on one call and `098…` on the next. So the rule for "same person" is the last ten digits:

```python
def digits(s):
    return "".join(c for c in (s or "") if c.isdigit())


def same_person(a, b):
    """The same number (the last 10 digits: +91 98… and 098… are one person)."""
    da, db = digits(a)[-10:], digits(b)[-10:]
    return bool(da) and da == db
```

That one function decides which row is highlighted as picked, which calls go into the person's history, the missed count, which Messages conversation "Message" opens, and whether the keypad's suggestions list someone twice. The `bool(da)` matters: two calls with no number at all shouldn't count as the same person.

## The keypad on `i`

The keypad didn't go away. It moved into the person's place, behind a key. Vyom's popups use vim keys, and on Calls `i` opens the keypad with the cursor in the number box:

```python
def insert_target(self):
    """i opens the keypad and types the number (Space s still searches)."""
    self.show_dialer(True)
    return self.entry
```

The person and the keypad are two pages of a `Gtk.Stack` with a crossfade. A "Dial a number" button at the bottom of the person's side does the same thing for the mouse, and Close (or picking a row) brings the person back.

The box does more than take digits. After two characters it looks through the call history for names or numbers that match and lists up to three people, each one a tap away from a call. Type a name and press Enter, and it calls the first person it found. Type digits and Enter calls the number, under the contact's name if `same_person` finds one in the history.

Each read of the history is written to the phone's action log, so it's read from the phone when you come to the page, at most once a minute.

## The button under the scrollbar

The commit before the redesign fixed a bug in the same rows. GTK's overlay scrollbar floats over the right edge of the content and gets wider when you hover it. The last thing on each Calls row is the green call-back button. On hover, the scrollbar sat right on top of it. Log had the same problem with its Undo button.

The fix (commit `b063d01`) went into the one helper every list already uses, so it fixed all of them:

```python
def scroller(child, vexpand=True):
    """A vertical scroll. The scrollbar floats over the content's right edge
    and widens on hover, so the content keeps a gutter for it: a row's last
    button (Call back, Undo) is never under the bar."""
    s = Gtk.ScrolledWindow(vexpand=vexpand, hexpand=True)
    s.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
    child.set_margin_end(max(child.get_margin_end(), 14))
    s.set_child(child)
    return s
```

It's a 14-pixel margin on the content, never less than whatever margin the content already had. It's one line, and it applies to every list because every list goes through `scroller()`.

The same commit fixed Files. Opened straight from `ekatva window files`, or before the popup knew the phone was online, Files stayed on *Loading…*. Now it loads as soon as the phone is there.

## What changed

The Calls page used to show a keypad on half the screen and nothing that gathered one person's calls. Now that half shows the person you picked, and the keypad takes their place when you press `i`. The rule that ties a person's calls together is ten digits long.

The question this change puts to every panel that's always on screen: is it used every time the page opens, or only sometimes? A dialer is used only sometimes. Give it a key and let it borrow the space of something you look at every time.

## Also in this release

- **Apps** (`Space g a`): the Vayu apps that talk through ekatva. You get this laptop's apps and the phone's, with a switch per paired phone for whether it may reach each one. Apps asking to link (Accept or Refuse) and routes (one app or agent wanting to use another) wait at the top. A high-risk route is asked every time.
- **From anywhere**, on Devices: whether phones can reach this laptop from any network through ekatva's tunnel (green Open, yellow Opening, red Off when `cloudflared` isn't installed).
- **Connect a phone** (was Pair a phone, `Space a p`): one QR code pairs a new phone or reconnects a paired one, from any network. It redraws itself when the tunnel's address changes.
- **Jyoti's flame and mandala** on Home: vector drawings shared with ekatva's phone app, in each level's colours.
- The demo service takes Jyoti's level from `DEMO_JYOTI`, for screenshots.

darpana and its changelog: [darpana.theyashsawarkar.dev](https://darpana.theyashsawarkar.dev/), source at [github.com/Theyashsawarkar/darpana](https://github.com/Theyashsawarkar/darpana).
