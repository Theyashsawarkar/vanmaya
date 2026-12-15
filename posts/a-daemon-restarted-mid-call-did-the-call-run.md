+++
title = "When a daemon restarts mid-call, two lists tell the agent whether a retry is safe"
summary = "pranali v0.1.0 replaces 4 per-tool MCP pipes with one. When the daemon restarts, it tells the agent which lost calls may have run and which never ran."
date = 2026-12-23
category = "ai"
seo_title = "MCP reconnects: which lost calls are safe to retry"
description = "pranali v0.1.0 replaces 4 per-tool MCP pipes with one. When a daemon restarts mid-call, it tells the agent: may have run (-32001) or never ran (-32002)."
og_title = "Daemon died mid-call. Did it run? pranali keeps the receipts."
og = "a-daemon-restarted-mid-call-did-the-call-run-og.png"
tool = "pranali"
cover = "a-daemon-restarted-mid-call-did-the-call-run.png"
+++
Four tools, four pipes, all doing the same job: carry an AI agent's MCP traffic over stdio to a long-running daemon. narada had one, and so did darshan, sutradhar and ekatva. Each pipe has its own hello and its own reconnect logic, and each has its own idea of what to do when the daemon goes away in the middle of a call. pranali replaces all four with one pipe, one hello and one reconnect state machine. It also gives the agent an answer the old pipes couldn't: when a call is lost, did it run?

That answer comes from keeping two lists instead of one.

## The call nobody can account for

Here's the case that matters. An agent asks the daemon to do something, like send a message. The daemon starts on it, and then it restarts. The socket closes and the call has no answer.

The agent has to choose. If it retries and the first call already ran, the message goes out twice. If it doesn't retry and the call never ran, the work quietly didn't happen. A pipe that just reconnects and says "something failed" leaves the agent guessing, and with side effects, both wrong guesses cost something real.

But the pipe is the one place that knows something the agent doesn't: whether the call ever left its hands.

## What pranali is

pranali is one small stdio pipe between any AI agent's MCP client and a tool's daemon. It works with Claude Code, Codex, Gemini CLI and anything else that speaks MCP over stdio. The agent runs:

```sh
pranali narada
```

and pranali joins the agent's stdin and stdout to narada's daemon at `$XDG_RUNTIME_DIR/narada/mcp.sock`. So agents can use it directly. Put it in the MCP config where the old per-tool pipe used to be.

The socket path is `$PRANALI_SOCKET`, else `$XDG_RUNTIME_DIR/<tool>/mcp.sock`, else a fallback in the state directory. pranali won't use a socket directory that isn't yours alone: it has to be owned by you, mode 0700, and never a shared `/tmp`.

## Two lists: pending and queue

The state in `src/pipe.rs` keeps two collections apart:

- **`pending`**: requests pranali has written to the daemon that haven't been answered yet.
- **`queue`**: lines waiting for a session, written to no daemon at all.

When the daemon goes away, `lose()` walks `pending` and answers every request in it with error **-32001**:

> `<tool> restarted while this call was running: it may or may not have happened. Check (e.g. its log or the sent items) before retrying.`

That's the honest answer. pranali handed the call over and the daemon may have acted on it, so the agent should check before sending it again. -32001 is used only for requests that really were forwarded to a daemon that then went away.

Everything else gets **-32002**, from `round_failed()` and the queue limits:

> `<tool> is unavailable; this call was not run, retry it`

That covers requests queued when a reconnect round fails, requests past the 64-request queue limit, and requests queued at stdin EOF while pranali is still reconnecting. None of them ever reached a daemon, so a retry is safe, and the message says so.

The whole distinction is one bit per request: has it left my hands yet? You get that bit for free if you keep the two lists apart and never merge them.

## Where my first version went wrong

The first commit (1631d43) didn't have -32002 at all, and its backoff had a hole in it.

The backoff starts at 100 ms and doubles up to 2 s, inside rounds of 60 s. In the first commit it reset after any completed reconnect, which seemed obviously right: you got back in, so start fresh next time.

The trouble is a daemon that finishes the handshake and then dies. Every reconnect "succeeds", so every failure resets the delay to 100 ms, and pranali ends up redialling a crashing daemon every 100 ms.

Commit 05d5553 landed later that same day, 2026-11-26. It made the backoff reset only after a reconnected session has stayed up for 10 s (`STABLE` in `src/pipe.rs`). Now a daemon that accepts and closes, or one that crashes right after the handshake, sees the delay keep growing to 2 s instead of resetting. The same commit added -32002 for calls that were only ever queued.

## The rest of the reconnect

Knowing which calls were lost is half of it. The other half is making the reconnect invisible to the agent:

- **systemd owns the socket** (`<tool>-mcp.socket`), so during a restart new connections wait in its backlog instead of failing.
- **The agent never re-initializes.** After reconnecting, pranali sends its hello, replays the agent's `initialize` under the id `pranali-reinit-N`, waits for that answer and swallows it, replays `initialized`, and then sends the queued messages in order.
- **Answers to a dead session's requests are dropped.** If the daemon asked the agent something and then restarted, the agent's reply is not passed on to the new session, which never asked.
- **The hello says who's calling.** It carries tool, agent, pid, cwd and, when they're set, `TMUX`, `TMUX_PANE`, `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY` and `PATH`. That lets the daemon name the agent in its log and open approval popups in the agent's own terminal.
- **A clean end.** At stdin EOF pranali half-closes the socket and keeps delivering the daemon's answers for up to 5 s.
- **A way out.** `--fallback CMD ...` runs in pranali's place, but only when no daemon can be reached at startup.

## How small it is

pranali is Rust and uses only the standard library. One thread owns the state, nothing polls, and while idle every thread is blocked in a read. I measured the release build against the test suite's fake daemon:

- 410 KB stripped binary
- Rss 2.4 MB, mostly shared libc; Pss_Anon 172 KB
- 0 wakeups over 10 s while idle
- 5.0 ms median (of 20 runs) from start to the first `initialize` answer

It sits next to every agent session all day, so most of the time it should be doing nothing at all, and it is.

## Take this with you

If you write a proxy or a reconnecting client that sits between a caller and a server with side effects, keep track of whether each call has left your hands. Two lists are enough:

1. **Sent, unanswered.** On disconnect, say "may have run, check first".
2. **Never sent.** On failure, say "didn't run, retry".

Then don't reset your backoff on a successful connect. Reset it once the connection has stayed up for a while, or a daemon that crashes right after the handshake will have you redialling as fast as your first delay allows.

v0.1.0 is the first release, out on 2026-11-26, with a logo, a shloka (Bhagavad Gītā 2.70), the README and a website. Install it with `kosha install pranali`. The source is at github.com/Theyashsawarkar/pranali and the site is https://pranali.theyashsawarkar.dev/.

If you've built a reconnecting MCP client or proxy: when a call is lost mid-flight, what do you tell the agent? Do you separate "may have run" from "never ran", or do you push that onto the server with idempotency keys?
