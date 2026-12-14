+++
title = "Exit 137 says something killed your container. Docker knows what."
summary = "patra v0.5.0 doesn't just mark a container red. It tells you why in one line, using Docker's own inspect answer, and it spots crash loops that docker ps still calls running."
date = 2026-12-29
category = "devlog"
tool = "patra"
cover = "exit-137-says-something-killed-your-container-docker-knows.png"
+++
Since v0.2.0, patra has put the containers that need you at the top of the list, in red. A container that kept restarting got "restarted 3× in 10 min", because Docker's events said so. A dead one or an unhealthy one got only the red. The panel knew something was wrong but not what, so the next step was always the same: open a terminal and run `docker inspect`, or read the logs, to find out why.

In v0.5.0, each of those rows says why on one line:

```
exit 137 · out of memory (512M) · 6 min ago
crash loop · 5× in 10 min · exit 1
health check failing · 503 ×3
```

This post covers where those lines come from, the container Docker calls running while it's crash-looping, and how the redesign makes room so the problems never scroll off the screen.

## The reason was already in inspect

Docker already has the answer. `GET /containers/ID/json`, the call behind `docker inspect`, returns the last exit code, whether the kernel's OOM killer ended the process, when it finished, the health check's recent output and failing streak, the restart count and the memory limit. patra keeps only the parts it needs (`patra/engine.py`):

```python
def facts(j):
    st = j.get("State") or {}
    h = st.get("Health") or {}
    ...
    return {"exit": st.get("ExitCode"), "oom": bool(st.get("OOMKilled")), "error": st.get("Error") or "",
            "finished": _when(st.get("FinishedAt")), "started": _when(st.get("StartedAt")),
            "restarts": j.get("RestartCount") or 0,
            "health": {"status": h.get("Status") or "", "streak": h.get("FailingStreak") or 0,
                       "outputs": [(e.get("Output") or "").strip() for e in (h.get("Log") or [])[-3:]], ...},
            "mem_limit": (j.get("HostConfig") or {}).get("Memory") or 0, ...}
```

Only the last three health-check outputs are kept, which is enough to find a status code in them.

## Turning it into one line

The line itself comes from `reason()` in `patra/model.py`, which has no GTK and no Docker in it, so the unit tests can run it on its own. Here's the part for a dead container:

```python
if st == "failed":
    code = exit_code(c, f)
    parts = [f"exit {code}" if code is not None else "dead"]
    if f.get("oom"):
        parts.append(f"out of memory ({fmt_mem(f['mem_limit'])})" if f.get("mem_limit") else "out of memory")
    elif code == 137:
        parts.append("killed")
    ...
```

Exit 137 is the case that makes this worth it. All it tells you is that the process got a SIGKILL (128 + 9). `OOMKilled` tells you the memory limit did it, and the limit goes in the line: "out of memory (512M)". Without that flag the line says "killed" and no more, because nothing else is known.

For an unhealthy container, patra looks through the last check outputs for a 4xx or 5xx status and counts the failing streak, which gives "health check failing · 503 ×3". If the output has no status code, it falls back to the last line of the check's output.

Not every exit counts as trouble. An exited container with code 0, 130 or 143 (a clean exit, or ended by SIGINT or SIGTERM) is "stopped" and shows grey. Any other code makes it "failed".

## Running, according to Docker

Docker can call a container running while it's crash-looping. With a restart policy it dies and comes back, and if you list containers between deaths, `docker ps` says it's up. So `state()` also looks at how many times it died in the last ten minutes, which it gets from the events API:

```python
CRASH = 3             # deaths in the window that make a running container a crash loop

if st == "running":
    if restarts >= CRASH:
        return "restarting"          # it keeps dying and coming back: a crash loop
```

If it died three or more times in ten minutes, it's a crash loop, even while it's up. The list shows it as one, between the dead containers and the unhealthy ones (dead, then crash-looping, then unhealthy). Restarting is yellow now instead of red. A crash-looping container's card offers Restart and Stop, not Start, because it's already running.

## Asking only the ones that need it

Calling inspect on every container every 3 s would undo the work v0.4.0 did to get the panel's cost down. That release moved patra from running the `docker` CLI to talking to the Engine API over the socket: the list in about 40 ms instead of `docker ps`'s 0.9 to 1 s, and about 0.1% of a core instead of about 39% with three containers running.

So `needs_facts()` decides when inspect is worth a call: a container that's restarting or dead, one that has died recently, one marked unhealthy, or one that exited with a code other than 0. The answer is cached against `facts_key()`, which is the state, the status text with the changing times removed, and the restart count capped at three. The cache is used until one of those changes. An unhealthy container is the one exception: its checks are read again every 15 s while the panel is open.

## Making room for the problems

The reasons only help if you can see them, so v0.5.0 also changes the layout. A strip of four tiles sits above the list: how many need you and in which stacks, how many run, how many are stopped, and the total CPU and memory against the machine's (read from `/proc/meminfo`).

Stacks with trouble start open, with a dot per container and "2 of 4 OK". Healthy and stopped stacks fold into pills, two to a line. If the open stacks still don't fit, `plan()` folds them too. It works from the list's real height in pixels and the height of each kind of row, and opens a stack only if it fits with the rest folded to pills below it. The result: 40 containers in 9 stacks fit on one screen. `za` opens or folds a stack, `zR` opens them all and `zM` folds them all.

patra also draws its own widgets inside the rows that Vyom's lazy list builds, and reuses them when the list is rebuilt or reopened. With 40 containers, reopening now takes 24 to 36 ms to the first painted frame, down from 44 to 57 ms.

## Also in this release

- A live card on the right: big CPU and memory figures with the limit, an area chart of the last two minutes, the last four log lines in level colours, and the actions with their keys.
- `]t` / `[t` jump to the next or previous problem. `Space o p` opens the container's port in the browser.
- Chart history stays while Vyom runs, two minutes per container, with a mark where the panel was closed. Docker is still read only while the panel is showing.
- Search matches every word, in any order and any case, across the name, the image and the stack.
- The fake Engine API used in the tests now answers inspect, keeps a crash loop's deaths in its events, and has new commands (`oom`, `crash`, `sick`, `heal`). `tests/test_model.py` covers the states, reasons, order, folding and the strip.

When a tool marks something broken, the reason is often one API call away. Ask for it only for the rows that are broken, cache it until their state changes, and show it on the same line as the red.

patra is on [its website](https://patra.theyashsawarkar.dev/) and [GitHub](https://github.com/Theyashsawarkar/patra). It's a panel for [Vyom](https://github.com/Theyashsawarkar/vyom).
