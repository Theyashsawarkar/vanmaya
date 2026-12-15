+++
title = "Node, pnpm, Rust, a build and 2 systemd sockets behind one install command"
summary = "kosha v0.5.4 adds sutradhar, which gives AI agents your real browser. It's the heaviest package yet, it's 8 lines of registry, and no installer code changed."
date = 2027-01-15
category = "devlog"
seo_title = "kosha install sutradhar: browser hands for AI agents"
description = "sutradhar gives AI agents your real browser. It needs Node, pnpm, Rust, a build and 2 systemd sockets, and kosha installs it from 8 lines of registry."
og_title = "Node, pnpm, Rust and 2 sockets walk into 8 lines of registry"
og = "node-pnpm-rust-and-two-systemd-sockets-behind-one-install-og.png"
tool = "kosha"
cover = "node-pnpm-rust-and-two-systemd-sockets-behind-one-install.png"
+++
Adding the most demanding package kosha has ever installed didn't take a single line of installer code. sutradhar needs 3 programs on PATH, a full build, a native-messaging host written in Rust and 2 systemd sockets before it does anything useful. It still installs like this:

```sh
kosha install sutradhar
```

That's the whole of kosha v0.5.4. The only item in its changelog is one registry entry.

If you build CLI tools or installers, you've probably felt the pull toward a special-case script for the "hard" package. This post is about not giving in to it, and what makes that possible.

## What sutradhar is, and why it's awkward to install

sutradhar (सूत्रधार) gives AI agents hands in a browser. Any agent can use your real browser (Chrome, Firefox, Zen) the way you do, while payments and passwords stay yours. Agents reach it over MCP, so if your agent speaks MCP, it can drive your browser.

That makes it awkward to install:

- It needs `node`, `pnpm` and `cargo` on PATH. On Arch those come from the packages `nodejs`, `pnpm` and `rust`.
- It has to be built: install the JavaScript dependencies from a frozen lockfile, then run the build.
- It needs Rust for its native-messaging host, the piece the browser talks to.
- Its own install step writes 2 systemd sockets, `sutradhar.socket` and `sutradhar-mcp.socket`.
- It runs as a user service, so that service has to be restarted when the code changes.

The last point is where the risk is. Every update has to rebuild, rewrite the sockets and restart the service. If any of those gets skipped, the agent ends up talking to a stale daemon running old code, and nothing tells you that's happening.

## The usual answer, and why kosha doesn't need it

The usual way to handle a package like this is to write code for it: an `if name == "sutradhar"` branch, or an installer plugin that knows about Node and systemd. It feels right because the package really is different. But every branch like that is code you'll have to keep updating along with the package, and the next unusual tool needs another one.

kosha doesn't do that. Each package is a recipe in one registry, `registry.toml`, and the installer only knows how to follow a recipe. The keys sutradhar needed (`commands`, `post`, `reload`, `requires`) weren't new. Other packages such as dvarapala and vishvakarma already used them. So v0.5.4 changed the registry and nothing else.

## The entry

At v0.5.4, sutradhar's entry was 8 lines, a header plus 7 keys:

```toml
[packages.sutradhar]
repo = "Theyashsawarkar/sutradhar"
kind = "app"
description = "Let any AI agent use your real browser (Chrome, Firefox, Zen) like you do; payments and passwords stay yours"
commands = ["node", "pnpm", "cargo"]
arch = ["nodejs", "pnpm", "rust"]
post = "pnpm install --frozen-lockfile && pnpm build && bin/sutradhar install"
reload = "systemctl --user try-restart sutradhar.service"
```

Here's what each part does:

- `kind = "app"` means it installs to `~/.local/share/sutradhar`.
- `commands` lists the programs that must be on PATH. If one is missing, kosha names it, and on Arch it offers to install the matching package from `arch`.
- `post` is the whole build: dependencies, build, then sutradhar's own `install`, which writes the 2 sockets.
- `reload` restarts the user service, but only if it's already running (`try-restart`).

## How kosha follows the recipe

The installer code that runs this is short, and it's the same for every package. kosha clones blobless and checks out the newest release tag. Then `finish()` runs the post command and the reload command, in that order:

```python
def finish(pkg, state, pinned=False, how="install", old=None):
    """Post-install command, reload, and the record of it."""
    run_hook(pkg.post, pkg.path)
    reload_hook(pkg)
    ...
```

The two hooks deliberately behave differently:

```python
def run_hook(cmd, cwd):
    if not cmd:
        return
    r = subprocess.run(cmd, shell=True, cwd=cwd)
    if r.returncode != 0:
        raise KoshaError(f"`{cmd}` failed (exit {r.returncode})")


def reload_hook(pkg):
    if pkg.reload:
        try:
            subprocess.run(pkg.reload, shell=True, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=20)
        except Exception:
            pass
```

`post` runs through the shell in the package's folder. If it fails, you get an error that names the exact command and its exit code. A broken build should stop the install loudly. `reload` runs silently with a 20 second timeout and ignores any failure, because a service that isn't running yet shouldn't make an install fail.

That's also how the stale-daemon problem is handled. `update()` checks out the new release and then runs `post` and `reload` again:

```python
checkout(pkg, to)
link_bin(pkg)
run_hook(pkg.post, pkg.path)
reload_hook(pkg)
```

So every update of sutradhar rebuilds it, rewrites the sockets and restarts the service. Nobody has to remember to do it, because it's part of the recipe.

## What changed after v0.5.4

One honest note: the entry didn't stay at 8 lines. After the release, sutradhar gained a `requires = ["pranali"]` line, which is listed under Unreleased in the changelog.

pranali (प्रणाली) is one stdio pipe from any AI agent's MCP client to a tool's daemon (narada, darshan, sutradhar). It survives the daemon's restarts and is built with cargo. sutradhar's `mcp` command now hands agents to pranali. Since a reload restarts the daemon, that matters: the agent's pipe stays up while the service underneath restarts.

That change didn't need new code either. `requires` is a generic key, dependencies install first, and they're protected from removal. And because kosha uses whichever registry is newer, the one it shipped with or the one `kosha refresh` downloaded from main, a registry change can reach people without a kosha release.

## The takeaway

Write install steps as data in one registry. Keep the installer small and generic: check for programs, run a build hook that fails loudly, run a reload hook that doesn't, and run both again on every update. Do that, and adding a complex package costs about the same as adding a simple one. sutradhar has the most moving parts of anything kosha installs, and its entry looks like all the others.

The entry above is the whole recipe, so feel free to copy its shape for your own tools.

I'm curious about one thing: if you maintain an installer, where did you draw the line between a hook in the manifest and code in the installer? Was there a package that pushed you over it?
