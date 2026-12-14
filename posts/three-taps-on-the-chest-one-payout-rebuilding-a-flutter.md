+++
title = "Three taps on the chest, one payout: rebuilding a Flutter arcade in a day"
summary = "A retro arcade became a modern one in a day, with code-drawn art for 40 games and a daily chest the server pays once, however many times you tap it."
date = 2026-12-28
category = "mobile"
cover = "three-taps-on-the-chest-one-payout-rebuilding-a-flutter.png"
+++
Tap a reward chest three times at the same instant and three claim requests leave the phone. If any of them can pay, you get paid three times. The daily chest I built this week pays 50 once, because the phone has no say in it. The server does. That rule was one part of a single day's rebuild of a mobile game app's arcade. Phone testing also caught a second bug, where the celebration you earn by opening the chest didn't play at all.

## Four mockups, one pick

The request was a modern arcade with no pixel art left in it. Before any Flutter code, I built four animated HTML mockups of the arcade screen, each in a different style. The client picked the one called Playful Pop.

Then I did the same for daily quest progress: five designs, and the client picked a sticker card. Each finished quest gets a sticker, and when all four are done, a chest opens.

The choice was made on screens that moved, so the build had a clear target from the first line of code.

## Forty games, no illustration files

I built it in Flutter in one day. The arcade has 40 games, and every one got vector art drawn and animated in code. There are no illustration files. On top of that came 3D buttons, count-ups on the numbers, and both a true-dark and a light mode.

With two themes and a lot of card colours, contrast fails quietly. So I set a hard rule: white text at 4.5:1 or better on every card colour. That's the WCAG AA ratio for normal text, and it holds on every card, not only the ones that looked fine on my screen.

Drawing art in code means each game's tile is a painter driven by an animation value. Here's the shape of it, as an example and not the production code:

```dart
// Example of the pattern: art drawn from code, driven by an animation
class TilePainter extends CustomPainter {
  TilePainter(this.t) : super(repaint: t);
  final Animation<double> t;

  @override
  void paint(Canvas canvas, Size size) {
    final r = size.shortestSide * (0.30 + 0.05 * t.value);
    canvas.drawCircle(size.center(Offset.zero), r, Paint()..color = const Color(0xFFFFC93C));
  }

  @override
  bool shouldRepaint(TilePainter old) => false;
}
```

Multiply that by 40 games, each with its own shapes and motion, and you have the whole arcade.

## The chest is decided on the server

The sticker card tracks four daily quests. Finishing all four opens a chest worth 50 of the app's currency. That's money in the app's economy, so the phone never decides whether it pays.

The server keeps a new per-day record for each player. A claim goes through two guards:

- **A conditional claim.** The write that marks the chest as claimed only succeeds if the record still says it's unclaimed. It's one atomic operation, so when several requests race, exactly one of them matches.
- **An idempotency key.** Each claim carries a key. If the same request arrives again, the server returns the result it already gave instead of treating it as a new claim.

The naive version reads the record, sees "unclaimed", and then writes. Two requests that arrive together both read "unclaimed" before either writes, and both pay. Folding the check into the write closes that gap.

Here's the pattern as a sketch, not the production code:

```text
# sketch of the pattern
claimChest(player, day, key):
  rec = dailyRecord(player, day)
  if not rec.allQuestsDone:
      return "not finished"

  matched = updateOne(
      where: { player, day, chestClaimed: false },
      set:   { chestClaimed: true, claimKey: key })

  if matched == 0:
      if dailyRecord(player, day).claimKey == key:
          return previous result     # same request, same answer
      return "already claimed"

  credit(player, 50)
```

The result: three simultaneous taps pay once.

## The celebration that didn't fire

On a real phone, finishing the last quest should have played the sticker and chest celebration. Sometimes it skipped.

The cause was widget keys that changed. In Flutter, a key tells the framework which element belongs to which widget across rebuilds. If a widget's key changes, Flutter treats it as a new widget. It throws away the old State and builds a fresh one. Any animation that depends on seeing a change, like "this quest just went from not done to done", lives in that State. With a fresh State, the screen sees a quest that's already done and there's no transition left to celebrate.

As an example of the failure (not the app's code):

```dart
// Example: a key built from changing data recreates the State on every update
QuestSticker(
  key: ValueKey('${quest.id}-${quest.progress}'), // new key each time progress changes
  quest: quest,
)
```

I fixed the bug and wrote a regression test for it. Before the fix, the test failed. After the fix, it passes. The bug never showed up on the desktop build. It showed up on the phone, which is why the phone pass caught it.

A widget test for this kind of bug drives the state change and checks that the celebration appears, roughly like this (an example, not the real test):

```dart
// Example shape of a regression test for a skipped celebration
testWidgets('finishing the last quest plays the celebration', (tester) async {
  await tester.pumpWidget(appWithQuests(done: 3));
  await completeLastQuest(tester);
  await tester.pump();
  expect(find.byKey(const Key('chest-celebration')), findsOneWidget);
});
```

## Where it landed

- 131 app tests pass.
- 17 backend arcade tests pass.
- Backend CI is green, and the build is deployed to dev.

I also shipped an interactive web demo of the new screen, so the client can click through it without installing a build.

## What I'd take from it

Two things from this day are worth reusing.

First, anything that pays out should be claimed with one conditional write on the server, plus an idempotency key. A check in the UI can't stop three taps that arrive together. A write that only matches while the record is unclaimed can.

Second, in Flutter, if an animation depends on noticing a change, the widget's key has to stay the same while that change happens. When it doesn't, the State resets and the moment you wanted to show is gone. Write the test that drives the transition, and watch it fail before you fix the bug.
