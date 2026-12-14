+++
title = "One linked package, two React Natives, and an app that ignored every tap"
summary = "Adding ekatva's client froze Vāgdevī: no tap did anything. The bundle had two React Natives in it. A few lines of Metro config fixed it, and now a laptop can send books to the phone."
date = 2027-01-01
category = "mobile"
tool = "vagdevi"
cover = "one-linked-package-two-react-natives-and-an-app-that.png"
+++
Vāgdevī is my book reader for Android: free books from Standard Ebooks, Project Gutenberg and the Internet Archive, pages that turn like paper, and everything works offline. This release lets your laptop put a book on the phone's shelf. Getting there meant fixing a freeze first. Once the app included ekatva's client, it stopped answering touches. No tap did anything.

## What broke

The new piece is `@ekatva/connect`, the client that lets a phone app talk to ekatva. It isn't installed from a registry. It's linked from the ekatva checkout, which sits outside Vāgdevī's repo. With that package in the bundle, the app froze: no tap did anything.

The cause was in how the bundle got built. A linked package that lives outside the app has its own folder and its own `node_modules`. When Metro resolves a bare import like `react-native` from a file inside that package, it starts looking from where the file is, so it finds the checkout's copy first. That meant `expo` and `react-native` came from the ekatva checkout too, and the bundle ended up with two React Natives. One app, two copies of the runtime it depends on, and touches stopped getting through.

## The fix: resolve outside imports as if the app asked

The fix lives in `apps/mobile/metro.config.js`. Metro lets you wrap its resolver, so I added a check in front of it: if a bare import comes from a file outside this repo, resolve it as if the app's own `index.js` had asked for it.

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

Two conditions, and both matter:

- `outside`: the importing file isn't under the repo root. Everything inside the repo resolves the way it always did.
- `bare`: the import is a package name, not a relative or absolute path. The linked package's own files (`./something`) still resolve inside the package, so it keeps working. Only its dependencies get redirected.

When both are true, the resolver gets a copy of the context with `originModulePath` set to the app's `index.js`. Metro then looks for `react-native` the way it would for the app itself and finds the app's copy. One React Native in the bundle now, and taps work again.

## What the fix made possible

With the freeze gone, the feature it was blocking works. Settings has a new section, *Your laptop*, with one line on top: "Through ekatva, your laptop can put books on this shelf, from any network." Below it is a status row and a **Link with ekatva** button. You tap it, ekatva asks you once (with your fingerprint), you allow it, and the row reads "Linked: your laptop can send you books".

From then on, while Vāgdevī is open (on any screen, because the link starts in the root layout), your laptop or an agent running on it can call three methods. Vāgdevī declares them in a small manifest:

```ts
const MANIFEST = {
  id: "vagdevi",
  name: "Vāgdevī",
  version: "1",
  methods: [
    { name: "addBook", why: "Put a book (PDF, EPUB, Markdown) on your shelf", risk: "low" as const },
    { name: "books", why: "See which books are on your shelf", log: false },
    { name: "reading", why: "See what you're reading, and where", log: false },
  ],
};
```

Sending a book from the laptop is one command:

```
ekatva apps call phone:vagdevi addBook '{"title":"…","author":"…"}' --file book.epub
```

On the phone, `addBook` takes the file that came with the call and hands it to the same `importFile` that books you open on the phone go through. A book from the laptop is kept like any other. The title and author are optional, have to be strings, and are cut to 300 characters. If the file isn't something Vāgdevī opens, the call fails with a message that says so:

```ts
const id = await importFile(book.uri, book.name, book.size, { title: text(about.title), author: text(about.author) });
if (!id) throw new Error(`${book.name} isn't a book Vāgdevī opens (PDF, EPUB, Markdown or an image)`);
```

`books` returns the books that are ready on your shelf, each with its id, title, kind and how much of it you've read as a percentage. `reading` returns the book you opened last, with its page, the total and the same percentage, or `null` if there isn't one.

Vāgdevī never opens a network connection for any of this. ekatva carries the calls over its encrypted link, so they work from any network. And none of it is required: if ekatva isn't there, the call in the root layout is wrapped in a `try`, and Vāgdevī works alone as before. Each status has a plain sentence in Settings, from "Install ekatva to reach your laptop" to "ekatva stopped; it comes back by itself".

## The takeaway

When you link a package into a React Native app from outside its folder, its bare imports resolve from where the package lives, not from your app. If that place has its own `react-native`, you ship two. Point those imports back at your app's entry file and you get one copy again.

## Also in this release

- Every corner is rounded, including the website's callouts.
- A logo and a shloka at the top of the README and the website. Every Vayu tool has them now.

Vāgdevī is at [vagdevi.theyashsawarkar.dev](https://vagdevi.theyashsawarkar.dev/).
