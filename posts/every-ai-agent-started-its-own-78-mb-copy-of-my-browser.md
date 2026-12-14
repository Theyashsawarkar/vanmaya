+++
title = "Every AI agent started its own 78 MB copy of my browser tool's server"
summary = "sutradhar's MCP server ran as a Node process per agent. A Rust pipe fixed the memory but brought a new problem. systemd socket activation and pranali fixed both."
date = 2027-01-05
category = "linux"
tool = "sutradhar"
cover = "every-ai-agent-started-its-own-78-mb-copy-of-my-browser.png"
+++
sutradhar gives AI agents a real browser: Claude Code, Codex, opencode, Gemini, or anything that speaks MCP. Each agent starts `sutradhar mcp` on stdio. Up to 0.1.11 that command was the whole MCP server in its own Node process, about 78 MB for each agent. The browsers' native-messaging host was Node as well, about 68 MB for each browser. None of those processes did the work. The daemon does that. They only passed JSON along.

## The daemon already had everything

The daemon is where the pieces come together: connected browsers, agent sessions and the tabs each one owns, the risk gates, notifications, Stop, and the real mouse and keyboard. A per-agent MCP server was a thick client in front of a server that already held the state.

So the first change put the MCP sessions inside the daemon. It listens on `mcp.sock`, next to its main socket (0600), and runs one MCP server per connection. Each session calls the same router, with the same gates and session rules, as a call over the unix socket, so the gates, sessions and names are the same, and page text still reaches the agent inside `<untrusted>`. What the agent starts only needs to join its stdio to that socket.

## First try: a small Rust pipe

That was `crates/sutradhar-mcp`: std-only Rust, about 370 KB on disk and about 2.4 MB resident. It sent a `{"name"}` line first, then copied bytes in both directions.

Then I had to handle daemon restarts. The pipe kept the agent's `initialize` and `initialized` lines and tracked requests the daemon hadn't answered yet. If the socket closed while stdin was still open, those requests got an error and the pipe reconnected, backing off from 100 ms up to 2 s, for at most 60 s. Once back, it replayed the handshake so the agent didn't have to initialize again. And if no daemon came back, the pipe started one.

## Where that went wrong

That last part was the problem. Every pipe could start a daemon, and so could every browser host. With several agents open, a crash didn't bring back one daemon. It could bring back one per open agent. `systemctl --user stop` didn't really stop sutradhar either, because the next connection started it again.

The pipe lasted one day. It was added and removed on the same date, and pranali replaced it.

## systemd holds the sockets

The fix was to give one owner the right to start the daemon. `sutradhar install` now writes two socket units next to the service, and systemd listens on both:

```ini
[Socket]
ListenStream=%t/sutradhar/mcp.sock
SocketMode=0600
DirectoryMode=0700
Service=sutradhar.service
```

The first connection starts the daemon, whether it comes from a browser's host, an agent or `sutradhar call`. Connections made while it restarts wait in the socket's queue instead of failing. No pipe and no host starts a daemon any more, so a crash can no longer multiply it, and stopping the units really stops it.

The daemon takes its listeners from systemd by name:

```ts
const n = Number(env.LISTEN_FDS);
const forUs = Number(env.LISTEN_PID) === pid && n > 0;
const names = (env.LISTEN_FDNAMES ?? '').split(':');
// Children (notify-send, ffmpeg…) must not think they were activated.
delete env.LISTEN_FDS; delete env.LISTEN_PID; delete env.LISTEN_FDNAMES;
```

Two details matter here. First, the sockets are `PartOf=graphical-session.target`, like the service. Without that, a connection made before the session could start the daemon without `DISPLAY` or `WAYLAND_DISPLAY`. Second, a daemon started at login (not by a connection) could come up before its socket units and bind the paths itself. The service now says `Sockets=sutradhar.socket sutradhar-mcp.socket`, so it always takes them from systemd.

Without the units, in a dev checkout, the CLI and the Node MCP server still start a daemon. A lock file, `daemon.lock`, taken before either socket is touched, keeps it to one. The daemon removes a leftover socket only when connecting to it is refused, which means it belonged to a crashed daemon. It never removes a socket systemd passed in.

## pranali instead of a pipe of my own

[pranali](https://github.com/Theyashsawarkar/pranali) is a small shared pipe, about 2 MB. Its protocol starts with a hello that carries the agent's name and directory, then MCP. When pranali is on `PATH`, `sutradhar mcp` execs it:

```sh
exec pranali sutradhar --agent "$name" --fallback "$(command -v node || echo node)" "$bundle" mcp --in-process --name "$name"
```

If no daemon can be reached, `--fallback` runs the old Node server in-process. Without pranali, `sutradhar mcp` is the Node server as before. The tools, names, gates and sessions are the same either way.

Sending the directory in the hello fixed something small: relative paths an agent passes (`screenshot` `save`, `page_pdf`, `record`, `downloads` `read`) now resolve against the agent's own directory. `sutradhar status` also shows the MCP client's name beside each session.

When the daemon restarts, pranali answers the calls that were in flight with:

> restarted while this call was running: it may or may not have happened

Then it reconnects and replays the agent's handshake, so the agent carries on.

## Stopping without losing a call

A restart that systemd controls should also be a clean one. On `SIGTERM` the daemon stops accepting connections and refuses new calls with JSON-RPC error -32002:

```ts
if (draining.on) throw Object.assign(new Error(RESTARTING), { code: -32002 });
```

The message is "sutradhar is restarting; this call was not run, retry it". The difference from pranali's message matters: this call definitely didn't run, so it's safe to retry. Running calls get up to 20 s to finish, and the unit allows 30. Connections are half-open, so when an agent closes its side, the answers it's owed still arrive for up to 10 s.

## The browser host went Rust too

I applied the same idea to the native-messaging host. `crates/sutradhar-host` is std-only, about 400 KB on disk and 2.4 MB resident, against 68 MB for the Node host. It has to relay exactly the bytes the Node host does, including `JSON.stringify(JSON.parse(…))` toward the daemon, with JavaScript's number spelling, escaping and key order. An e2e test compares the bytes from both hosts in both directions.

Both hosts also had a real bug. Big messages to the browser are split into `part` frames to fit the browser's 1 MB limit, but they were split at 512 Ki UTF-16 units. A part of CJK text (3 bytes a character) or of escape-heavy text could reach 1.5 MB or more and be refused. Both hosts now split by encoded UTF-8 size, envelope and escapes included, between characters. The tests cover 3 MB of CJK, emoji and escape-heavy lines.

## What I'd tell someone else

If many small clients can each start your daemon, a crash multiplies it. Give the starting to one owner (on Linux, systemd socket activation) and let clients only connect. The queue on a held socket also lets a restart look like a short wait instead of an error.

## Also in this release

- A Spatial look in the browser panel: graphite, rounder cards, near-white where you act, no all-caps headings.
- The website gets the Spatial look too: graphite glass, a floating navigation bar, no more all-caps labels.
- Without `XDG_RUNTIME_DIR`, the sockets go in `$XDG_STATE_HOME/sutradhar/run` instead of `/tmp`, and a socket directory that isn't yours alone is refused.
- A script that submits releases to addons.mozilla.org.

Everything is on [the sutradhar site](https://sutradhar.theyashsawarkar.dev/) and in [the repo](https://github.com/Theyashsawarkar/sutradhar).
