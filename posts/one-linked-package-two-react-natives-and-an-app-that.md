+++
title = "One linked package, two React Natives, and an app that wouldn't answer a tap"
summary = "Linking a package from outside my Expo app put a second React Native in the bundle and froze every tap. Why Metro did that, and the small resolver fix that leaves one."
date = 2027-01-01
category = "mobile"
seo_title = "Metro linked package: two React Natives froze my app"
description = "A package linked from outside my Expo app pulled in a second React Native and froze every tap. Why Metro did it, and the resolver fix that leaves one."
og_title = "The freeze wasn't my code: my app shipped two React Natives"
og = "one-linked-package-two-react-natives-and-an-app-that-og.png"
tool = "vagdevi"
cover = "one-linked-package-two-react-natives-and-an-app-that.png"
+++
I linked ekatva's client into Vāgdevī, my book reader, and the app stopped answering taps. Every tap. The screens drew and the books were there, but nothing I touched did anything.

The cause had nothing to do with the new feature's code. The bundle had two React Natives in it. A few lines in `metro.config.js` took it back to one. This post is about why the second copy got in, because the why is the part that'll catch you in your own monorepo.

## What I was adding

Vāgdevī is a book reader: free books from Standard Ebooks, Project Gutenberg and the Internet Archive, pages that turn like paper, and it works offline. I wanted my laptop to be able to put a book on the phone's shelf, from any network, without Vāgdevī opening a connection of its own. ekatva does that part. It carries calls over its encrypted link, and an app just declares what can be called on it.

The client, `@ekatva/connect`, isn't installed from a registry. It's linked straight from the ekatva checkout that sits next to this repo:

```json
"@ekatva/connect": "link:../../../ekatva/packages/connect"
```

That one line is where the trouble came from.

## Why there were two

The new code is the obvious place to look when an app freezes right after you add a feature. But nothing in it could stop every tap on every screen. What changed was what went into the bundle.

Metro resolves a bare import like `react-native` the way Node does. It starts from the folder of the file that asked and walks up looking for `node_modules`. For files in my app, that walk finds the app's own `react-native`. A linked package keeps its real path, though, and that path is in the ekatva checkout. So when `@ekatva/connect` imported `react-native` or `expo`, Metro walked up from *there* and found the checkout's own copies, which were installed for ekatva's development.

The result was two React Natives in one bundle: the app's, and the one the linked package brought with it. With a second React Native in there, the app stops answering touches. Nothing crashes and nothing prints a red screen. You just tap and nothing happens.

That's the villain: a package linked from outside the app whose bare imports found the checkout's own `react-native`.

## The fix

The fix is a wrapper around Metro's `resolveRequest`. If a bare import (not relative, not absolute) comes from a file outside the repo root, Metro resolves it as if the app's own `index.js` had asked for it. Everything else goes through untouched.

```js
// A package linked from outside this app (@ekatva/connect, from the ekatva
// checkout) takes its dependencies from this app: otherwise `expo` and
// `react-native` would come from that checkout too, a second React Native
// in the bundle, and the app stops answering touches.
const root = path.resolve(__dirname, "../..") + path.sep;
const here = path.join(__dirname, "index.js");
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const outside = !context.originModulePath.startsWith(root);
  const bare = !name.startsWith(".") && !path.isAbsolute(name);
  const ctx = outside && bare ? { ...context, originModulePath: here } : context;
  return (resolve ?? ctx.resolveRequest)(ctx, name, platform);
};
```

Three things I like about doing it this way:

- **It's narrow.** Imports from files inside the repo resolve exactly as before. So do relative and absolute imports inside the linked package, which means its own files still find each other.
- **It's not a list.** I don't name `react-native`, `expo` or anything else. Every bare import from outside gets the app's answer, so the next shared dependency can't sneak in a second copy either.
- **It keeps whatever was there.** If another config already set `resolveRequest`, the wrapper calls it with the adjusted context instead of replacing it.

The bundle went from 2 copies of React Native to 1, and the app answers taps again.

## What it made possible

With one React Native, the feature I was actually building works. Settings has a new section, "Your laptop", with the line *"Through ekatva, your laptop can put books on this shelf, from any network."*, a status row and a **Link with ekatva** button. Nothing happens until you link, and ekatva asks you once, with your fingerprint.

Vāgdevī's manifest declares 3 methods:

- `addBook` takes a sent file and hands it to the same `importFile` the phone uses for its own books. Title and author are kept only if they're strings, cut to 300 characters. It fails with a message if no file was sent, or if the file isn't something Vāgdevī opens (PDF, EPUB, Markdown or an image).
- `books` returns the ready books with id, title, kind and percent read.
- `reading` returns the last-read book with page, total and percent read, or `null`.

From the laptop, sending a book is one command:

```sh
ekatva apps call phone:vagdevi addBook '{"title":"…","author":"…"}' --file book.epub
```

It works while Vāgdevī is open, on any screen, and the caller can be me or an agent running on the laptop. Without ekatva installed, Vāgdevī works alone: the root layout catches the failure and moves on. The status row says what's going on in plain words, like "Install ekatva to reach your laptop", "Linked: your laptop can send you books" or "ekatva stopped; it comes back by itself".

## The one thing to take away

If you link a package into a React Native app from outside the app's folder, send that package's bare imports back to your app's entry file, so you ship one React Native. A linked package keeps its real path, and Metro resolves from the real path. If the place it's linked from has its own `node_modules`, that's where `react-native` comes from, and the app freezes with no error to tell you why.

The snippet above is all of it. Copy it, change `root` to your repo root and `here` to your entry file.

If you've hit this in a monorepo: did you solve it in Metro like this, or by keeping the linked package's `node_modules` free of `react-native` in the first place? I'd like to know which held up better for you.

Vāgdevī lives at [vagdevi.theyashsawarkar.dev](https://vagdevi.theyashsawarkar.dev/).
