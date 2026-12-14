+++
title = "A full-screen list with room for 11 people showed 6"
summary = "Kīrti's lists now hold as many cards as the panel has room for, measured from where the cards really landed. The pager I added with it lasted one release."
date = 2026-12-21
category = "devlog"
tool = "kirti"
cover = "a-full-screen-list-with-room-for-11-people-showed-6.png"
+++
Kīrti's window has three long lists: Posts, Network and Ideas. Open the Network board on a full-screen panel and a column showed 6 people. The column had room for 11. The rest of the screen was empty glass under the last card, and to see person 7 you moved the cursor down and waited for the list to build again.

That's the bug 0.12.0 fixes, and 0.12.1 (the same day) undoes half of what 0.12.0 added. This post covers both.

## How the lists worked before

The lists were built for speed on a year of data. The demo set has 5000 people, 5000 ideas and 3000 stories, and the window has to stay fast on it. So a list never built every card. It built a window of cards around the cursor, with **Show earlier** and **Show more** at the edges, and G, gg, Ctrl+d and Ctrl+u jumped by rebuilding that window somewhere else.

That kept the cursor fast. It didn't size the list to the panel, though. Small panel or full screen, a Network column showed 6 people.

## Measure the page after layout

The fix in 0.12.0: a list shows one page of cards at a time, and a page holds as many cards as the panel has room for. Show more and Show earlier are gone.

You can't know how many cards fit before they're laid out. A card's height includes its frame and margins, and the gap between rows depends on the page's CSS. So I didn't hard-code a card height. Kīrti lays out the page, then reads where the cards really are:

```python
room = sc.get_height()
mine = [w for key, w in self._cards.items() if tab != "Network" or (isinstance(key, tuple) and key[0] == self.ncol)]
tops = []
for c in mine:
    ok, b = c.compute_bounds(sc)
    if ok:
        tops.append((round(b.get_y()), b.get_height()))
```

`room` is the scroller's height. `tops` is each card's y position and height inside it. On the Network board only the current column's cards count, since every column pages the same.

From those positions comes the row pitch, the distance from one row's top to the next:

```python
rows_at = sorted({y for y, _h in tops})
first = rows_at[0]
# a row's pitch from where the rows really are (a card's frame and margins included), else its height
pitch = (rows_at[-1] - first) / (len(rows_at) - 1) if len(rows_at) > 1 else max(h for _y, h in tops) + gap
card = pitch - gap
def fit(space):
    return max(1, int((space - first - card) // pitch) + 1)
rows = fit(room)
per = rows * cols
```

The arithmetic is short. Row n starts at `first + n * pitch` and ends `card` pixels later, so the last row that fits is the largest n with `first + n * pitch + card <= space`, and the count is that n plus one. Multiply by the number of columns (Posts and Ideas lay cards out in a grid) and that's a page.

The pitch comes from the screen when there are at least two rows. With one row there's nothing to measure between, so it falls back to the tallest card plus the page's gap.

If nothing is laid out yet (the scroller has no height, or no card has bounds), `_fit` returns True and runs again soon, up to 20 tries. If the page size didn't change, nothing is rebuilt.

## Full screen and back

A page that fits a small panel is wrong on a full-screen one. So the window watches its own surface's height:

```python
surf.connect("notify::height", lambda *_a: GLib.timeout_add(120, self._refit))
```

When the panel goes full screen or back, Kīrti waits 120 ms for the new layout and measures again. On a full-screen panel a Network column now holds 11 people, not 6.

## Turning the page with the keys

With pages, you need a way to turn them. Ctrl+F and Ctrl+B do it (PgDn and PgUp too), and the cursor keeps its place on the page:

```python
per = max(1, self.per[self.tab])
i = self.cur[self.tab]
d = max(1, n or 1) * (1 if arg.startswith("+") else -1)
last_page = (len(items) - 1) // per
page = max(0, min(last_page, i // per + d))
if page == i // per:
    return
self.cur[self.tab] = min(len(items) - 1, page * per + i % per)
```

`i % per` is the cursor's slot on its page. Turning the page keeps that slot, so if you're on the third card and press Ctrl+F, you land on the third card of the next page. On the last page there may be fewer cards, so the cursor is clamped to the last item. A count works too, as in Vim: 3 Ctrl+F turns three pages.

j and k past a page's end still go on to the next page, and G and gg still jump to the end and the start.

## The pager lasted one release

0.12.0 also put a pager under the cards. It said where you were, like this:

> Page 2 of 337 · 6–10 of 1681

with ‹ and › to turn the page.

0.12.1 came out the same day and removed it. A list is only its cards now. The pager's room goes to one more row of cards, and `_fit` counts that row too, since it measures whatever space the scroller has. Ctrl+F and Ctrl+B (PgDn and PgUp) still turn the page, and j and k past the last card still go on to the next.

The README's key table now says it in one line:

> `Ctrl+F` / `Ctrl+B`: Show the next / previous page of a list (Posts, Network, Ideas; also `PgDn` / `PgUp`). A page holds as many cards as the panel has room for

## What I'd take from it

When a list's size depends on the window, measure it after layout, from where the cards really landed, and measure again when the window changes size. A hard-coded card height is wrong as soon as a margin changes. And anything you put under a list, even a small pager, comes out of the list's own room.

## Also in this release

The sixteen releases up to 0.12.1 also brought:

- **Esc goes back a step** (0.11.4). What Enter opened from Home, Esc leaves, landing on the same tile. With nowhere left to go back to, Esc closes the panel; q always closes it.
- **Home's keys go where you look** (0.11.3). h j k l move to the nearest thing that way on screen, so j and k walk a card's own rows and h and l cross to the card beside it.
- **Calmer post cards** (0.11.2). The picture sits whole in a 2:1 frame with nothing on top of it, then a quiet line, the title and a soft pill per version.
- **Dates said plainly** (0.11.1), like "tomorrow · Fri 11 Dec" or "in 5 days, next week · Tue 15 Dec".
- **Tab for pages, H and L for each page's sections** (0.11.0).
- **Every question before an action is Vyom's dialog** (0.10.3), with the post named and the button saying what it does.
- **A hello to everyone who accepts** (0.10.0). The daily outreach sends each new connection a short, personal message, checked before it's logged, once per person, at most `hellos_per_day` a day.
- **`kirti revise ID "what to change"`** (0.9.0). The writer changes only what you ask, and every text goes through the same checks as a new story.
- **Stories from your own work** (0.8.0). `kirti idea --file` takes a brief that never names the employer or client, and `kirti wins` keeps each story's achievements private.
- Fixes: a post's picture shows whole on its card, the Posts page no longer goes blank while a post is publishing, a shell comment in a blog post's code block is no longer read as a title, and Best posts' pictures are small thumbnails, not stretched strips.

Kīrti is at [kirti.theyashsawarkar.dev](https://kirti.theyashsawarkar.dev/), and the code is on [GitHub](https://github.com/Theyashsawarkar/kirti).
