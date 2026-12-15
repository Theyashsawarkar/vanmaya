+++
title = "Every AI agent ran its own copy of my browser's server. Now systemd starts one"
summary = "How sutradhar swapped a Node MCP server per agent for a tiny pipe (~97% less memory) and let systemd socket activation be the only thing that starts the daemon."
date = 2027-01-05
category = "linux"
seo_title = "systemd socket activation for MCP: sutradhar 0.1.12"
description = "sutradhar 0.1.12 swaps the Node MCP server each agent ran for a tiny pipe (~97% less memory) and lets systemd alone start the daemon."
og_title = "A crash gave every AI agent its own daemon. Now systemd has custody"
og = "every-ai-agent-started-its-own-78-mb-copy-of-my-browser-og.png"
tool = "sutradhar"
cover = "every-ai-agent-started-its-own-78-mb-copy-of-my-browser.png"
+++
> restarted while this call was running: it may or may not have happened

That's what an agent now hears from pranali when the sutradhar daemon goes away in the middle of a call. It's an honest answer. Getting there took two rewrites of the small piece every agent runs, plus a change to who is allowed to start the daemon at all. Each agent's piece now uses ~97% less memory than before, and the browser host uses ~96% less. A crash also no longer brings back one daemon per open agent.

This is for you if you write MCP servers, run user daemons under systemd, or ship a browser extension that talks to a native host. I made the same mistake in all three places: every client was allowed to start the server.

## What was wrong

sutradhar gives AI agents a real browser. It works with Claude Code, Codex, opencode, Gemini and any other MCP client. The daemon is where everything meets: connected browsers, agent sessions and the tabs each one owns, the risk gates, notifications, the action log, Stop, and the real mouse and keyboard.

Each agent reached that daemon by running `sutradhar mcp`, and `sutradhar mcp` was a full Node MCP server. That meant one Node process per agent, each mostly passing messages to a daemon that already held all the state. Open a few agents and you had a few of them sitting in memory. The browser side looked the same, because the native-messaging host was Node too.

The memory was the part I could see. The ownership problem was worse. Pipes and hosts could each start a daemon. When the daemon crashed, every open agent could bring back its own, so you could end up with one daemon per open agent. `systemctl --user stop` also didn't really stop it, because the next client to connect would start a new one.

## The dead end: a smaller pipe that still started daemons

The first fix went after memory. The daemon learned to serve MCP sessions itself, on `mcp.sock` next to its main socket, with mode 0600. It runs one MCP server per connection, with the same tools, names, gates and sessions. Once the daemon does that, the agent side only has to be a pipe.

So I wrote `crates/sutradhar-mcp`, a std-only Rust pipe: about 370 KB on disk and about 2.4 MB resident. It sent a `{"name"}` preamble and started a daemon if none was running. To survive restarts it kept the agent's `initialize`/`initialized` messages and tracked unanswered requests. It reconnected with a backoff starting at 100 ms and doubling up to 2 s, for up to 60 s, and started a daemon if none came back.

It looked right. Memory was fixed and restarts were handled. But I had shrunk the client without changing what it was allowed to do, and starting a daemon was the problem all along. A small pipe that brings back its own daemon after a crash is still one daemon per open agent. sutradhar-mcp was added and removed on the same day, 2026-11-26, and pranali replaced it. For one release the daemon still accepts its `{"name"}` preamble, for sessions that are still running it.

## The cause: too many owners

The real issue was who starts the daemon, not how much memory the pipe used. Now only systemd socket activation starts it, and no pipe or host does. `sutradhar install` adds two socket units (abridged):

```ini
# sutradhar.socket: the main socket
# sutradhar-mcp.socket: MCP sessions
[Socket]
ListenStream=…
SocketMode=0600
DirectoryMode=0700

[Unit]
PartOf=graphical-session.target
```

The sockets belong to the graphical session so that no connection starts the daemon before `DISPLAY` or `WAYLAND_DISPLAY` exists. `sutradhar.service` lists both sockets in `Sockets=`, so a daemon started at login also takes them from systemd instead of binding the paths itself. The service has `TimeoutStopSec=30`.

With this setup the daemon starts on the first connection, and connections made while it restarts wait instead of failing. A restart turns into a short wait.

A few details mattered more than I expected:

- **Don't leak activation to children.** `activatedFds` reads `LISTEN_FDS`, `LISTEN_PID` and `LISTEN_FDNAMES` and then deletes them. Otherwise child processes like `notify-send` and `ffmpeg` would think they were socket-activated.
- **Lock before touching sockets.** `daemon.lock` is taken before either socket is touched, and it keeps a second daemon from starting. A leftover socket is removed only when connecting to it is refused, and never one that systemd passed in.
- **Keep a dev path.** Without the units (a dev checkout), the CLI and the Node MCP server still start a daemon.
- **No /tmp.** Without `XDG_RUNTIME_DIR`, the sockets go in `$XDG_STATE_HOME/sutradhar/run`, and a socket directory that isn't yours alone is refused.

## pranali: a pipe that only connects

When pranali is on `PATH`, `sutradhar mcp` becomes:

```sh
exec pranali sutradhar --agent "$name"
```

Its `--fallback` runs the Node server in-process when no daemon can be reached. pranali's hello carries the agent's name and directory. That means relative paths for `screenshot` save, `page_pdf`, `record` and `downloads` read now resolve against the agent's directory, and `sutradhar status` shows the MCP client's name beside each session.

Restarts are handled on both ends:

1. On SIGTERM the daemon stops accepting connections and refuses new calls with JSON-RPC error -32002: `sutradhar is restarting; this call was not run, retry it`.
2. Running calls get up to 20 s to finish, and the unit allows 30 s.
3. Connections are half-open, so answers still arrive for up to 10 s after an agent closes its side.
4. pranali answers any calls it still had in flight with the "may or may not have happened" message from the top of this post, then reconnects and replays the agent's handshake.

The two messages say different things on purpose. One means the call didn't run, so retry. The other means nobody knows. An agent should get to tell those apart.

## The numbers

Per agent, what `sutradhar mcp` starts went from a Node process of about 78 MB to pranali at about 2 MB. Those are the per-process sizes the README and CHANGELOG give, both marked "about".

The native-messaging host is now `crates/sutradhar-host`, std-only Rust: about 400 KB on disk and 2.4 MB resident, down from 68 MB for the Node host (resident sizes as the CHANGELOG states them). It relays exactly the bytes the Node host does, including `JSON.stringify(JSON.parse(…))` toward the daemon, and an e2e test compares the two.

While I was in there I fixed a bug in how messages are cut into parts. Parts used to be cut at 512 Ki UTF-16 units, so a part of CJK or escape-heavy text could reach 1.5 MB or more and be refused by the browser's 1 MB limit. Both hosts now cut parts at 1 MB of encoded UTF-8 (envelope and escapes included), between characters. The tests cover 3 MB of CJK, emoji and escape-heavy lines.

0.1.12 shipped on 2026-11-27. It also brings a Spatial look to the browser panel and the website, and `scripts/amo-submit.mjs` for submitting releases to addons.mozilla.org.

## What to take away

If you have a daemon that several clients talk to, here's the checklist I wish I'd started with:

- One owner starts the daemon. On Linux that can be systemd socket activation. Clients only connect.
- Put the sockets under `graphical-session.target` if the daemon needs a display.
- List the sockets in the service's `Sockets=` so a login-started daemon doesn't bind them itself.
- Clear `LISTEN_*` before you spawn children.
- Take a lock before touching sockets. Remove a stale socket only when connecting is refused.
- Give clients two different restart errors: "not run, retry" and "may or may not have happened".

The lesson is the one the dead end taught me: shrinking a client doesn't help if it's still allowed to start the server.

If you run a user daemon that several clients share, what starts it on your machine: systemd, the first client, or something else? I'll answer questions about the unit files.
