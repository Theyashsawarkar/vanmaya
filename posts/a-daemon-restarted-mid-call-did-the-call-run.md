+++
title = "A daemon restarted mid-call. Did the call run?"
summary = "pranali v0.1.0 is one stdio pipe from any AI agent to a tool's daemon. Its main job is telling the agent which lost calls are safe to retry."
date = 2026-12-23
category = "ai"
tool = "pranali"
cover = "a-daemon-restarted-mid-call-did-the-call-run.png"
+++
An agent has sent a call to one of my tools over MCP and is waiting for the answer. Then the tool's daemon restarts. The socket closes and no answer comes back. The agent now has to decide whether to send the call again, and it can't make that decision unless something tells it what happened to the call.

That is the part of [pranali](https://pranali.theyashsawarkar.dev/) that took the most care. pranali v0.1.0 is one small stdio pipe. An agent (Claude Code, Codex, Gemini CLI, anything that speaks MCP over stdio) runs `pranali narada`, and pranali connects the agent's stdin and stdout to narada's daemon at `$XDG_RUNTIME_DIR/narada/mcp.sock`. Four of my tools had their own pipes for this job: narada, darshan, sutradhar and ekatva. pranali replaces all four with one implementation, one hello and one reconnect state machine.

## Two ways to lose a call

When the daemon goes away, a call the agent sent is in one of two places.

It may already have been written to the daemon. In that case the daemon could have run it, half run it, or not started it, and pranali can't tell which. If the call sent a message, sending it again sends a second message.

Or it may have arrived while pranali was reconnecting. pranali keeps those calls in a queue (up to 64) and sends them once a new session is up. If the reconnect round fails, the queue overflows, or the agent closes stdin while pranali is still reconnecting, those calls never reached any daemon. They did not run, and sending them again is safe.

The first commit already gave lost calls an error. A second commit the same day split the two cases, so the agent gets two different answers:

```
{"jsonrpc":"2.0","id":<same>,"error":{"code":-32001,
 "message":"<tool> restarted while this call was running: it may or may not have happened. Check (e.g. its log or the sent items) before retrying."}}
```

```
{"jsonrpc":"2.0","id":<same>,"error":{"code":-32002,
 "message":"<tool> is unavailable; this call was not run, retry it"}}
```

`-32001` is used only for requests that were forwarded to a daemon that then went away. Everything else gets `-32002`. The error messages are written for the model to read, so they say what to do next: check before retrying, or retry.

## Two lists in the code

This is cheap because pranali already has to track the information. In `src/pipe.rs` the state holds two separate collections: `pending`, for requests the daemon has and hasn't answered yet, and `queue`, for lines waiting for a session. When a live session ends, everything in `pending` gets the "may or may not" error:

```rust
fn lose(&mut self) {
    self.close();
    if self.live_since.elapsed() >= STABLE {
        self.delay = FIRST_DELAY;
    }
    for id in std::mem::take(&mut self.pending) {
        self.error(&id);
    }
    // ...
}
```

When a full 60 s round passes without a daemon, the queue is drained with the other error:

```rust
fn round_failed(&mut self) {
    self.close();
    for (_, id) in std::mem::take(&mut self.queue) {
        if let Some(id) = id {
            self.not_run(&id);
        }
    }
    // ...
    self.phase = Phase::Idle;
}
```

Which list a call is in decides which error it gets. There's no guessing.

## The backoff that could still spin

The second commit fixed something else too. pranali reconnects with a backoff that starts at 100 ms and doubles up to 2 s, inside rounds of 60 s. In the first commit, the backoff reset after a completed reconnect. That handled a daemon that accepts a connection and closes it straight away, because the reconnect never completes and the delay keeps growing.

It didn't handle a daemon that completes the handshake and dies right after. Each of those counts as a completed reconnect, so the delay goes back to 100 ms every time, and pranali would redial every 100 ms for as long as the daemon kept doing it.

The fix is a single constant plus the check in `lose()` shown above:

```rust
/// A reconnected session must stay up this long before the backoff resets,
/// so a daemon that answers the handshake and then dies can't make pranali spin.
const STABLE: Duration = Duration::from_secs(10);
```

Now a session has to stay up for 10 s before the backoff goes back to 100 ms. A daemon that keeps crashing just after the handshake sees the delay grow to 2 s and stay there.

## The agent never re-initializes

The errors only cover what was lost. The rest of the reconnect is there so the agent doesn't notice anything else. pranali keeps the agent's original `initialize` line. After reconnecting, it sends the hello, then replays `initialize` under its own id (`pranali-reinit-N`). It waits for that answer and swallows it, replays `initialized`, and only then sends what queued up, in order. The agent's MCP session continues as if nothing happened, except for the calls that got one of the two errors.

If the daemon's own requests to the agent (approval prompts, for example) were left unanswered by the dead session, the agent's answers to them are dropped. They never reach the new session, which didn't ask for them.

Most restarts never need any of this. systemd owns the socket (`<tool>-mcp.socket`), so during a normal restart new connections wait in its backlog. The state machine is for the cases that get past that.

## What it costs

It's Rust with the standard library only. I measured these on the release build against the test suite's fake daemon:

| | |
|---|---|
| binary | 410 KB, stripped, std only |
| idle memory | Rss 2.4 MB (mostly shared libc), Pss_Anon 172 KB |
| idle wakeups | 0 over 10 s (every thread blocked in a read) |
| start to first `initialize` answer | 5.0 ms median of 20 |

While idle, it does no polling. One thread owns all the state and reacts to events from two readers, and when nothing happens every thread is blocked.

## Also in this release

- A hello in both directions before MCP starts: pranali sends the tool, the agent's name, pid, cwd, and the agent's `TMUX`, `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY` and `PATH` when they're set. The daemon can then name the agent in its log and open approval popups in the agent's terminal.
- Socket path rules: `$PRANALI_SOCKET`, then `$XDG_RUNTIME_DIR/<tool>/mcp.sock`, then a state-dir fallback. pranali refuses any directory that isn't yours alone (owned by you, mode 0700, never a shared `/tmp`).
- `--fallback CMD ...` runs in pranali's place when no daemon can be reached at startup, and only then.
- At stdin EOF it half-closes the socket and keeps delivering the daemon's answers for up to 5 s.
- A logo, a shloka (Bhagavad Gītā 2.70), the README and the website.

It installs with `kosha install pranali` from [kosha](https://github.com/Theyashsawarkar/kosha), and the source is on [GitHub](https://github.com/Theyashsawarkar/pranali).

If you write anything that reconnects on behalf of a client, keep track of whether each call has left your hands. It costs you two lists. It's also the only way the client can know whether retrying is safe.
