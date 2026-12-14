+++
title = "darshan 0.3.0: one MCP server for every AI agent, owned by systemd"
summary = "Every agent used to run its own darshan MCP server. My first fix to share one broke on updates. Now agents share one through pranali, and systemd starts it, stops it and restarts it on an update."
date = 2026-12-19
category = "ai"
tool = "darshan"
cover = "darshan-030-one-mcp-server-for-every-ai-agent-owned-by.png"
+++
🔌 With three AI agents open, I had three darshan MCP servers running, each using 12 to 27 MB. Every agent started its own full copy.

darshan shows PDFs, images and Markdown in your terminal, with vim keys, a search across the whole system and zen mode. It's also an MCP server, so an AI agent can open a file for you. You can then ask about the page you're on with `Space k`, and the answer shows beside the page. You add it to an agent the same way as before:

```sh
claude mcp add darshan -- darshan mcp
```

Version 0.3.0 changes what happens after that line runs.

## My first fix, and how it broke

My first fix stayed inside darshan. `darshan mcp` became a thin pipe (`internal/mcppipe`) to one daemon, `darshan serve`. The pipe started that daemon itself and used a flock so only one ran. To keep the pipe small, it ran from a package `init` before the rest of darshan loaded, which depended on Go running inits in import-path order. A daemon also served only its own build, so a newly installed darshan made the old daemon step down.

That last rule is what broke it. After an update, a pipe from before the update knocked the new daemon down, and its agent failed every call from then on. The pipes were doing two jobs that don't belong to a pipe: starting the server and deciding when it should go away. That pipe never made it into a release. Version 0.3.0 removes it.

## Handing the job to pranali and systemd

Two other programs now do that work, and darshan does neither job by hand.

[pranali](https://github.com/Theyashsawarkar/pranali) is a small pipe that carries an agent's MCP to a shared server. `darshan mcp` simply execs it:

```go
err = syscall.Exec(p, []string{"pranali", "darshan", "--fallback", self, "mcp", "--in-process"}, env)
fmt.Fprintf(os.Stderr, "darshan: can't run pranali (%v): serving in this process\n", err)
```

If pranali isn't on `PATH`, or no server answers, darshan serves in its own process as before and says so in one line on stderr.

systemd owns the server. `darshan service install` writes two user units:

```ini
# darshan-mcp.socket
[Socket]
ListenStream=%t/darshan/mcp.sock
SocketMode=0600
DirectoryMode=0700
Service=darshan.service

# darshan.service
[Service]
Type=simple
ExecStart=/usr/bin/darshan serve
TimeoutStopSec=30
Restart=on-failure
KillMode=process
```

The socket listens, and the first agent that connects starts the service. The server leaves after a minute with no agent, and the socket starts it again for the next one. `KillMode=process` lets the windows and popups darshan opened for agents outlive it. install.sh and `make service` run `darshan service install`, and `make install` puts the units in `$PREFIX/lib/systemd/user`.

darshan reads the socket systemd passes by hand, with no library:

```go
func listenFD(getenv func(string) string, pid int) (int, error) {
	if p, err := strconv.Atoi(getenv("LISTEN_PID")); err != nil || p != pid {
		return -1, nil
	}
	n, err := strconv.Atoi(getenv("LISTEN_FDS"))
	if err != nil || n < 1 {
		return -1, nil
	}
	if n == 1 {
		return 3, nil
	}
	for i, name := range strings.Split(getenv("LISTEN_FDNAMES"), ":") {
		if name == SocketName && i < n {
			return 3 + i, nil
		}
	}
	return -1, fmt.Errorf("systemd passed %d sockets and none is %s", n, SocketName)
}
```

The `LISTEN_*` variables are unset either way, so nothing the server starts inherits them. Without systemd (in dev runs and tests) the server binds the socket itself. It never puts it in `/tmp`: it uses a 0700 folder owned by this user and a 0600 socket. It refuses socket paths over 107 bytes. And it removes a socket only if it bound that socket and it's still its own, so a dead server's socket is replaced and anything else in the way is left alone.

## One server, but each agent keeps its own session

Sharing a server only helps if each agent still gets its own session. pranali's hello carries the agent's folder, its tmux server and pane, its desktop and its `PATH`. So relative paths in `view_open` start in that agent's folder, questions reach its pane, popups open on its tmux, and the server runs that agent's commands (tmux, kitty) from its `PATH`.

The server's own environment goes the other way. Whatever started it may have left variables that no other agent should get:

```go
func CleanEnv() {
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if k == "LD_PRELOAD" || k == "LD_LIBRARY_PATH" || strings.HasPrefix(k, "CLAUDE") || strings.HasPrefix(k, "ANTHROPIC") || strings.HasPrefix(k, "MCP_") {
			_ = os.Unsetenv(k)
		}
	}
}
```

## What an update looks like now

An update restarts the server, which `darshan service install` does. On SIGTERM the server drains. It takes no new connections, so agents that connect meanwhile wait at the socket. Calls in flight get up to 20 seconds to finish. A `view_next_question` that is waiting ends at once. New calls are turned away without being run, and one middleware does the turning away:

```go
const (
	CodeRestarting = -32002
	MsgRestarting  = "darshan is restarting; this call was not run, retry it"
)

func (d *daemon) refuse(next mcp.MethodHandler) mcp.MethodHandler {
	return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
		if method == "tools/call" && d.isDraining() {
			return nil, &jsonrpc.Error{Code: CodeRestarting, Message: MsgRestarting}
		}
		return next(ctx, method, req)
	}
}
```

Error -32002 is part of pranali's spec. pranali passes it on as safe to retry, because the call never ran. pranali then moves each session to the new server without the agent having to reconnect. A call that is cut off partway through is a different case: it comes back as an error saying it may or may not have happened.

> A running server never steps down for a different build.

That is the rule my first attempt broke, and it now holds.

One more fix of the same kind: when an agent stops writing and half-closes its connection, the server still sends the answers it owes.

## Moving over

Install pranali, then run `darshan service install` (install.sh does this for you). For this release the server still accepts the old pipe's hello, so agents started before the update keep working. `darshan doctor` tells you when the agents' socket isn't listening.

The [website](https://darshan.theyashsawarkar.dev/) also got a new look in this release, closer to Vayu's own: the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, glass panels, and releases shown as cards. The code is on [GitHub](https://github.com/Theyashsawarkar/darshan).

## What I'd tell someone else

If many clients share one server, don't let the clients start it or decide when it steps down. I tried that, and an old pipe knocked down the new server. Give that job to something that isn't a client. Here that's systemd, and the server stays up until systemd stops it.
