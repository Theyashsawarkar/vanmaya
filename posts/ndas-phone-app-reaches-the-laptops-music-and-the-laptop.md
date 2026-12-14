+++
title = "nāda's phone app reaches the laptop's music, and the laptop opens no port"
summary = "How nāda on Android plays, pauses and queues music on the Linux laptop through ekatva's encrypted link, and the two bugs that showed up along the way."
date = 2027-01-12
category = "mobile"
tool = "nada"
cover = "ndas-phone-app-reaches-the-laptops-music-and-the-laptop.png"
+++
nāda has two halves. On the laptop it's a player on top of MPD: your files and YouTube Music, synced lyrics, autoplay. On the phone it's an Expo and React Native app that talks to YouTube Music with no account. Until this change they couldn't see each other. The phone had no idea what the laptop was playing, and a song couldn't move from one to the other.

This post covers how I joined them without nāda opening a single connection of its own, and the two things that broke on the way.

## What a connection of its own would cost

ADR 10 lists what a connection of nāda's own would take:

> Building a connection into nāda would mean its own pairing, its own tunnel to reach the laptop from another network, its own keys and its own permissions: everything ekatva already does, for every Vayu app.

[ekatva](https://github.com/Theyashsawarkar/ekatva) is my tool for an encrypted link between the phone and the laptop, on the same Wi-Fi or from anywhere. So the decision is: nāda talks across ekatva's link and never opens a connection itself. Nothing on the laptop listens on the network for nāda.

## A bridge that drives MPD

On the laptop, `nada bridge` is a user service. It registers with ekatva as the app `nada` and drives MPD directly, so it works with nāda's window closed. It says what it does in a manifest, with a reason for each method:

```python
MANIFEST = {
    "id": "nada",
    "name": "nāda",
    "version": VERSION,
    "methods": [
        {"name": "status", "why": "See what the laptop is playing", "log": False},
        {"name": "queue", "why": "See the laptop's queue", "log": False},
        {"name": "toggle", "why": "Play and pause the laptop's music"},
        ...
        {"name": "add", "why": "Add a song to the laptop's queue", "risk": "medium"},
    ],
    "events": [{"name": "handoff", "why": "Carry on with what the phone was playing"}],
    "rate": 240,
}
```

The `log: False` on `status`, `queue` and `search` is there because the phone polls them. ekatva's action log keeps the controls a person pressed, not the polling.

`add` is the one method marked `medium`, and it refuses anything that isn't a song in MPD's library:

```python
def add(inp, _sender=None):
    inp = inp or {}
    uri = str(inp.get("uri", "")).strip()
    if not uri or uri.startswith("/") or ".." in uri.split("/"):
        raise ValueError("add needs {uri}: a song in the library")
```

The phone can't make MPD play an arbitrary file on the laptop. Who may reach the bridge at all is ekatva's call: the app is allowed once in ekatva on the phone, and the laptop grants each phone `app:nada`.

ekatva's Python client is vendored into nāda as `nada/ekatva_app.py` (by `scripts/vendor-ekatva.sh`), because nāda has to work without ekatva. Without it, the bridge says so once and waits; the player never needs it. Setting it up is two commands from the README:

```sh
ln -s ~/path/to/nada/systemd/nada-bridge.service ~/.config/systemd/user/
systemctl --user enable --now nada-bridge
```

## Moving a song between two libraries

On the phone, a card on Home shows what the laptop plays. **On the laptop** has its controls, its queue, and two buttons that move a song.

**Play here** asks the laptop what it plays, finds that song on YouTube Music on the phone, plays it from the same second and pauses the laptop. **Play on the laptop** sends a `handoff` event with the title, artist and position, and the bridge plays the library's copy there.

Songs move by name, not by file. The two halves have different libraries, so sending a file path across would mean nothing on the other side.

When the laptop can't be reached, the phone says why: ekatva isn't installed or isn't open, nāda isn't allowed in ekatva yet, or the laptop isn't connected.

## The app that stopped answering taps

Once the phone app included ekatva's client, it froze. No tap did anything.

The cause was the bundle. `@ekatva/connect` is linked from the ekatva checkout, outside the app's folder, so Metro resolved its `expo` and `react-native` from that checkout too. That put a second React Native in the app. The fix is a resolver override in `metro.config.js`: a bare import from a package outside the app resolves as if the app had made it.

```js
const root = __dirname + path.sep;
const here = path.join(__dirname, "index.js");
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const outside = !context.originModulePath.startsWith(root);
  const bare = !name.startsWith(".") && !path.isAbsolute(name);
  const ctx = outside && bare ? { ...context, originModulePath: here } : context;
  return (resolve ?? ctx.resolveRequest)(ctx, name, platform);
};
```

Now there's one copy of React Native, and taps work again.

## Songs that stopped after a few hundred KB

Play here depends on the phone playing the song, and songs wouldn't play on the phone at all. The phone was asking for audio links the way YouTube's iPhone app does. Those links now return a 403 after the first few hundred KB.

nāda now asks the way YouTube's Apple Vision Pro app does, which is the client yt-dlp uses too. It gets direct URLs with no signature to decipher and no proof-of-origin token, as long as it sends a visitor id:

```ts
const VISIONOS = {
  clientName: "VISIONOS", clientVersion: "1.02", deviceMake: "Apple", deviceModel: "RealityDevice17,1",
  osName: "visionOS", osVersion: "26.5.23O471", hl: "en", gl: "IN",
};
```

The visitor id comes from YouTube Music's own answer and is kept for the session. If an old one gets `LOGIN_REQUIRED`, nāda fetches a new one and asks once more. Whole songs play again, in the same best quality.

## Testing it against a throwaway MPD

`tests/test_bridge.py` never touches your MPD or your volume. It makes a temporary folder, generates two made-up 30-second songs with ffmpeg, starts its own MPD on a socket with a `null` audio output, and runs the bridge's methods against it: search, add, play, status and the rest.

## What I'd take from it

If you already have something that does pairing, transport and permissions, give it a small adapter instead of building a second network layer into each app. On the laptop, nāda's side of this feature is one Python file built around a manifest, and none of it opens a port.

## Also in this release

- The phone app connects to ekatva as it starts, so the laptop reaches it on any screen, not only Home.
- Search finds what YouTube Music keeps as videos too, so channel uploads like Coke Studio's show up, with tidied titles and more results as you scroll.
- Search results are sorted most viewed first, on the phone and the laptop.
- The phone app is true dark: a pure black page with graphite panels, and a parchment light mode that follows the phone's setting.

nāda is at [nada.theyashsawarkar.dev](https://nada.theyashsawarkar.dev/), and the source is on [GitHub](https://github.com/Theyashsawarkar/nada).
