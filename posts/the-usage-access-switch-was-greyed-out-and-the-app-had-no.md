+++
title = "The usage access switch was greyed out, and the app had no way to tell"
summary = "Android locks usage access for apps installed outside a store. Sārathi's phone app now notices when the grant didn't take and points to the setting that fixes it."
date = 2027-01-19
category = "mobile"
tool = "sarathi"
cover = "the-usage-access-switch-was-greyed-out-and-the-app-had-no.png"
+++
Sārathi's phone app reads your screen time: time per app, first and last use. To do that it needs Android's usage access. The app sends you to a settings page, and you flip a switch.

Sometimes that switch is greyed out, and back in the app the Screen time row still says off. The grant just won't go through.

## Why the switch is grey

The phone app isn't in a store. You build it and install it yourself, and Android treats usage access differently for apps installed that way. It's a *restricted setting*: the switch stays disabled until you allow restricted settings for that one app. That option is on the app's **App info** page, behind the ⋮ menu at the top right.

So the fix for the user is:

> Open Sārathi's App info, tap ⋮ → Allow restricted settings, and try again.

That line is in the README now. The app says it too, on the Settings screen, once the grant hasn't gone through.

## The app can't see the grey switch

Here's the awkward part. The native module has no call that asks "is the switch on that other screen disabled?" These are what it exposes for usage access, and none of them answers it:

```ts
usageAccess(): boolean;
openUsageAccess(): void;
/** The app's App info page (for "Allow restricted settings"). */
openAppInfo(): void;
```

`usageAccess()` tells you whether access is granted, and that's all. It's false before you've tried, and it's false after you tried and Android refused. Those two cases look the same.

So the app has to tell them apart some other way. What it does know is whether you've already tapped "Grant usage access". If you tapped it, went to the settings page, came back, and access is *still* off, the likely story is the restricted setting. The code says it that way too: "probably".

## The fix: remember the tap, look again on return

Three small pieces in the Settings screen (`apps/mobile/src/app/settings.tsx`).

First, a flag that survives restarts, set the moment you tap the button:

```tsx
// set once "Grant usage access" was tapped: if it is still off afterwards,
// Android probably greyed the switch out (a restricted setting)
const [triedUsage, setTriedUsage] = useState(setting("triedUsage", "") === "1");
const usage = native?.usageAccess() ?? false;
```

It's stored with `setSetting` and read back when the screen loads, so the flag is still there the next time the app opens.

Second, re-read the grants when you come back from a settings page. The screen listens for `AppState` turning `active` and bumps a counter, which re-renders the screen, and `usageAccess()` gets called again:

```tsx
// coming back from a settings page: look again
useEffect(() => {
  const sub = AppState.addEventListener("change", (s) => s === "active" && setTick((n) => n + 1));
  return () => sub.remove();
}, []);
```

Third, when access is off *and* you've already tried, show the explanation and a second button that goes straight to App info:

```tsx
{triedUsage ? (
  <Note
    t={t}
    tone="yellow"
    text={
      "Switch greyed out? Android locks usage access for apps installed outside a store. " +
      "Open App info, tap ⋮ at the top right, then Allow restricted settings, and come back to grant it."
    }
  />
) : null}
<Btn
  t={t}
  text="Grant usage access"
  onPress={() => {
    setSetting("triedUsage", "1");
    setTriedUsage(true);
    native?.openUsageAccess();
  }}
  disabled={!native}
/>
{triedUsage ? (
  <Btn t={t} text="Open App info" small onPress={() => native?.openAppInfo()} />
) : null}
```

On a first visit you see one button, "Grant usage access", and nothing else. The yellow note only shows up once you've tapped it and access is still off, so someone whose grant works never sees a warning about a problem they don't have.

## What changed

This is phone app 0.1.1. If usage access stays off after "Grant usage access", Settings now says why: Android's restricted setting for apps installed outside a store. Then it opens App info, where ⋮ → Allow restricted settings lets you flip the switch. Once access is on, the whole block is replaced by a "Send screen time now" button, so the note goes away by itself.

The README's setup steps say the same thing, so it's written down in both places: in the docs, and in the app at the moment it goes wrong.

## What I'd take from it

If the app can't detect a failure directly, it can still notice the pattern around it. Here that's "you asked for it, you came back, and it's still off". A stored flag and a re-check on resume are enough to turn a silent grey switch into one sentence and one button. And keep the hint behind the failure, so people whose grant works never see it.

## Also in this release

Phone app 0.1.2 is in the changelog too:

- Plain English everywhere: Today, Chat, Evening, Money, tasks, points, streak, levels. The verse of the day shows as its English meaning under "Thought for the day". Widgets and notifications use the same words.
- The talk button in the tab bar is round again. Android drew a sharp white square behind it. The bar is now raised glass with the button set into it, using a ring of the page colour around the button.
- Cards rise from the black page a shade at a time.

Sārathi is at https://sarathi.theyashsawarkar.dev/.
