+++
title = "Node, pnpm, Rust and two systemd sockets, behind one install command"
summary = "kosha v0.5.4 adds sutradhar, browser hands for AI agents. Its whole install recipe fits in eight lines of TOML."
date = 2027-01-15
category = "devlog"
tool = "kosha"
cover = "node-pnpm-rust-and-two-systemd-sockets-behind-one-install.png"
+++
sutradhar (सूत्रधार) lets any AI agent use your real browser (Chrome, Firefox, Zen) the way you do, while payments and passwords stay yours. Before it runs, a machine needs Node, pnpm and Rust. Then a JavaScript build, a native-messaging host compiled with Cargo, and a couple of systemd sockets so agents can reach it.

kosha v0.5.4 has one line in its changelog:

> The registry has **sutradhar** (सूत्रधार), browser hands for AI agents: `kosha install sutradhar`.

That line covers a lot of setup. This post is about how kosha fits all of it into one command, and why it didn't need any new code to do it.

## What sutradhar asks of a machine

Here's the list, written out by hand:

- `node`, `pnpm` and `cargo` on your `PATH` (on Arch: `nodejs`, `pnpm`, `rust`)
- the repository cloned at its newest release, not whatever is on `main`
- `pnpm install --frozen-lockfile` and `pnpm build`
- `bin/sutradhar install`, which writes `sutradhar.socket` and `sutradhar-mcp.socket`
- on every update after that, all of it again, plus a restart of the running service

## The whole recipe is a registry entry

kosha knows every package from one file, `registry.toml`. Adding sutradhar to kosha meant adding a table to it. This is the entry as it is today:

```toml
[packages.sutradhar]
repo = "Theyashsawarkar/sutradhar"
kind = "app"
description = "Let any AI agent use your real browser (Chrome, Firefox, Zen) like you do; payments and passwords stay yours"
commands = ["node", "pnpm", "cargo"]
arch = ["nodejs", "pnpm", "rust"]
requires = ["pranali"]
post = "pnpm install --frozen-lockfile && pnpm build && bin/sutradhar install"
reload = "systemctl --user try-restart sutradhar.service"
```

Each key maps to one item on the list above:

- `commands` and `arch`: if a program is missing, kosha names it, and on Arch it offers to install the package that provides it.
- `requires`: dependencies install first, and kosha refuses to remove one while something still needs it.
- `kind = "app"`: the clone goes to `~/.local/share/sutradhar`.
- `post`: runs in the package's folder after an install and after every update.
- `reload`: runs after `post`.

No Python changed for this release. The machinery was already there, built for tools like dvarapala, which runs its own `install.sh`, and vishvakarma, which syncs on every update. In the registry today, sutradhar's is the only entry that uses every one of those keys together.

## What happens when you run it

kosha clones the repository blobless, checks out the newest release tag and hands the folder to `finish()` in `kosha/core.py`:

```python
def finish(pkg, state, pinned=False, how="install", old=None):
    """Post-install command, reload, and the record of it."""
    run_hook(pkg.post, pkg.path)
    reload_hook(pkg)
    pkg.forget()
    ...
```

`run_hook` runs the `post` line through the shell in the package's folder. If it exits non-zero, kosha raises an error that names the command and its exit code, so a failed `pnpm build` gets reported as a failure and doesn't pass as an install. `reload_hook` works differently on purpose: it runs quietly, with a 20-second timeout, and ignores failure.

```python
def reload_hook(pkg):
    if pkg.reload:
        try:
            subprocess.run(pkg.reload, shell=True, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=20)
        except Exception:
            pass
```

That's why sutradhar's reload uses `systemctl --user try-restart`. On a fresh install nothing is running yet and `try-restart` does nothing. On an update it restarts the service, so the daemon you're talking to is the one you just built. Since a reload that fails is ignored, a failed restart doesn't fail the install.

Updates go through the same path. `update()` fetches tags, checks out the newer release, then runs `post` and `reload` again. So `kosha update` rebuilds sutradhar and rewrites its sockets each time it moves to a new release. Nobody has to remember to.

## Agents reach it through pranali

sutradhar's whole purpose is to be used by an agent. Its `mcp` command gives an MCP client a connection to its daemon, through **pranali** (प्रणाली): one small stdio pipe from any agent to a tool's daemon. That pipe also serves narada and darshan, and it survives the daemon restarting.

The `requires = ["pranali"]` line came after v0.5.4. It's listed under Unreleased in the changelog, together with the socket setup. You don't need a new kosha to get it, though. kosha uses whichever registry is newer, the copy it shipped with or the one `kosha refresh` downloaded from `main`. After a refresh, `kosha install sutradhar` builds pranali with Cargo first, then sutradhar. Whatever kosha version you're on, the registry entry is what decides how sutradhar gets installed.

## What this change shows

sutradhar needs three toolchains, a build and systemd sockets, and adding it took zero lines of installer code. All the work went into the entry. If every tool's install steps are written as data in one file, a package with three toolchains, a build and systemd units costs about as much to add as one with none. And when the steps change (a new dependency, a new socket), the fix goes into that file and reaches anyone who runs `kosha refresh`.

To try it:

```sh
kosha refresh
kosha install sutradhar
```

kosha is at [kosha.theyashsawarkar.dev](https://kosha.theyashsawarkar.dev/), and the code is on [GitHub](https://github.com/Theyashsawarkar/kosha).

## Also in this release

Nothing else. v0.5.4 is the sutradhar entry.
