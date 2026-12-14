+++
title = "Bots on a real phone found players drawn at the wrong height in my arcade"
summary = "All 40 planned mini-games are in a Flutter app's arcade, each with tests. Then adb-driven bots played them on an Android phone and found a resize bug and a timing bug."
date = 2027-01-14
category = "mobile"
cover = "bots-on-a-real-phone-found-players-drawn-at-the-wrong.png"
+++
The last seven games in the arcade were sports games. With them in, the in-app arcade of a Flutter app I work on has all 40 mini-games we planned. Every one has unit and widget tests. Before I merged that last batch, I had bots play four of the games on a real Android phone over adb. On the phone, players showed up at the wrong height after the board resized, and in Boxing the dodge faded while the opponent was still winding up. Both bugs were fixed before merge.

This post covers how the games are tested, what the phone found, and why I'd keep doing both.

## Three pull requests to get to 40

The final seven sports games came in three pieces of work. One mobile pull request added the games, a second mobile pull request carried the fixes, and a backend pull request added the scoring.

## What the tests check

The rules are pure functions with no rendering involved. Two of them are `kabaddiTackled` and `boxingSlipFades`. Because they're plain functions, a unit test can call them directly and check the answer.

This is the shape of such a test. It's an example I wrote for this post, not the real code, and the parameters are made up:

```dart
// Example only: real signatures differ.
test('raider is tackled when caught before reaching the line', () {
  final state = exampleRaidState(raiderAtLine: false, defendersTouching: 2);
  expect(kabaddiTackled(state), isTrue);
});
```

Each game also has widget tests, and one of them plays a whole Kabaddi raid from start to finish inside the Flutter test harness.

That's good coverage for the logic. But a widget test runs on a test surface the test sets up, not on a real screen in a real person's hand.

## Putting bots on a real phone

Then came a real Android phone, with bots driven over adb. The bots played four of the new games: Javelin, Long Jump, Gully Catch and Kabaddi.

Here's the kind of command an adb bot can send. It's an example, not the real script, and the coordinates are made up:

```sh
# Example of adb-driven input, not the real bot
adb shell input tap 540 1600            # start / throw
adb shell input swipe 200 1500 900 1500 120   # a run-up or a drag
adb exec-out screencap -p > frame.png    # grab the screen to check state
```

For Javelin, Long Jump and Gully Catch, the bots went through the whole loop: they played, they got a score, and the score saved. That last part matters because the scoring lives on the backend, in its own pull request.

## Bug one: players at the wrong height after a resize

The first bug was visual. After the game board resized, players were drawn at the wrong height. It showed up in three games: Badminton, Gully Catch and Kabaddi.

My notes record the symptom and the games it hit, not a line-by-line diff, so I won't pretend to quote the fix here. Once the board's size changed, wherever those games placed a player no longer matched the board.

It showed up in three separate games. It was fixed before merge.

## Bug two: Boxing's dodge faded too early

The second bug was about timing. In Boxing, the player's dodge was fading during the opponent's wind-up.

This one sits next to a rule function, `boxingSlipFades`. It was fixed before merge too.

## Kabaddi: 33 out of 100

Kabaddi got a difficulty rebalance. After it, the Kabaddi bot scored 33 out of 100 on the phone.

That's the one number I have for it, and I'm reporting it as it is. The bot got about a third of the way.

## What the phone adds that the tests don't

The tests and the phone checked different things. Unit tests check that a rule gives the right answer. The widget test checks that a full Kabaddi raid hangs together. The phone showed where players are drawn once the board resizes, and when Boxing's dodge fades against the wind-up.

Both bugs the phone testing found were of that kind, one about size and one about time.

## What's next

All 40 games are in, so the next change is visual. The arcade screen moves from its pixel, retro style to a modern one. Four options have been shown to the team.
