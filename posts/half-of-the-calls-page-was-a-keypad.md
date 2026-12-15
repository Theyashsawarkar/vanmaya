+++
title = "Half of darpana's Calls page was a keypad. Now it shows the person you picked"
summary = "Why I took the always-on dialer off darpana's Calls page, gave that half to one person's calls, and put the keypad behind a single key."
date = 2027-01-09
category = "devlog"
seo_title = "GTK Calls page redesign: the keypad moves behind one key"
description = "Why darpana's Calls page dropped its always-on dialer: the person you picked takes that half, and the keypad opens in their place when you press i."
og_title = "darpana's keypad took half the page. Now it waits behind i"
og = "half-of-the-calls-page-was-a-keypad-og.png"
tool = "darpana"
cover = "half-of-the-calls-page-was-a-keypad.png"
+++
A keypad that's always on screen takes up space every time you open the page, and you only use it some of the time. On darpana's Calls page it took half the screen. In the redesign, that half shows the person you picked, and the keypad appears in their place when you press `i`.

## What the page used to be

darpana is the laptop's side of ekatva, shown as a Vyom popup. In v0.1.0 the Calls page had two parts: the call history on one side and a dialer that was always open on the other. Every call row had a green call badge, and clicking anywhere on a row called that number back. You could search Messages and Calls by name or by any part of a number.

That worked for placing calls. But look at what the screen was actually spent on. Half the page went to a keypad that was used only sometimes, and nothing on the page brought one person's calls together. If I wanted to know how often someone had called this week, or whether I'd missed them, I had to scan the history and work it out myself.

The row behaviour made this worse. When a click anywhere on a row calls back, a row can't do anything else. There was no way to pick someone without ringing them.

## The decision

At first I treated the dialer as fixed and asked how to fit a person view next to it. That was the wrong question. The keypad didn't need the space. The person you picked did, and the keypad could borrow that space whenever it was needed, with one key.

So the right side became the person. The person and the keypad are two pages of a `Gtk.Stack`, and they switch with a crossfade. Only one is on screen at a time, and they share the same space.

## The left side: history you can work through

The history now groups calls by day: Today, Yesterday, then the weekday. Above it there's:

- a search that takes a name or digits, with the words in any order
- four sorts: newest, oldest, name A–Z, or longest
- four filter chips: All, Missed (with its count), Incoming and Outgoing

Two details I had to settle. Day headers only appear when the list is sorted newest or oldest. Under name A–Z or longest, a "Yesterday" header would split the list in a way that means nothing. And Missed counts declined calls as well as missed ones, because either way you didn't talk.

Rows changed too. Clicking a row now picks that person. The green button on the row still calls back, so calling back is still one click. It's just on the button now instead of the whole row.

## The right side: one person

When you pick someone, the right side shows their number, Call and Message buttons, this week's calls, the last call, how many were missed, and every call with them. Message opens your conversation with them in Messages. If there isn't one yet, it says so instead of opening an empty thread.

That's the view the old layout never had: everything between you and one person, in one place.

## The keypad, borrowed

Press `i` and the keypad crossfades into the person's place, with the cursor already in the number box. Vyom's vim keys work in darpana, so `i` for insert felt natural. `Space s` still searches. If you'd rather click, there's a "Dial a number" button. To go back, either press the keypad's Close button or pick a row, which brings the person back.

The keypad is also smarter than the old one. After you've typed 2 characters, it lists up to 3 people from your call history whose name or number matches, and tapping one calls them. If you type a name and press Enter, it calls the first person found. If you type digits, it calls that number and labels it with the contact's name when it finds a match in the history.

That matching uses one small rule, `same_person`: two numbers belong to the same person when their last 10 digits match, and an empty number never matches anything. Comparing the last 10 digits means a number saved with a country code and the same number typed without one still count as the same person. The empty-number check stops calls with no number from all merging into one "person".

## A cost I kept in mind

Every read of the call history is logged on the phone. So the history isn't fetched constantly. It loads when you open Calls, at most once every 60 seconds. A richer page didn't need more reads, just better use of the ones it already makes.

## Two fixes that came with it

Testing the new rows showed an old bug. When you hovered over a list, its scrollbar covered the last button on each row: the call-back button in Calls and Undo in Log. Now every list keeps a gutter of at least 14 pixels, set in one place, `scroller()`, so every list gets it.

Files also had a bug. It stayed on Loading… if you opened it straight from `ekatva window files`, or before darpana knew the phone was online. Now it loads as soon as the phone is there.

The same release also adds Apps (`Space g a`), From anywhere on Devices, Connect a phone (which used to be Pair a phone, `Space a p`), Jyoti's flame and mandala on Home, and `DEMO_JYOTI` for the demo service.

## What I'd take from it

Here's the check I now run on any panel that's always on screen:

1. Is it used every time someone opens this page?
2. If not, what would someone want to see in that space instead?
3. Can the panel open in that space on one key, and close with one key or one click?
4. Does the click that used to do the panel's job still do it, just in a clearer place?

If the answer to the first question is no, put the panel behind a key. The space it gives back is usually worth more than having it always open.

The source is at [github.com/Theyashsawarkar/darpana](https://github.com/Theyashsawarkar/darpana), and the site is at [darpana.theyashsawarkar.dev](https://darpana.theyashsawarkar.dev/).
