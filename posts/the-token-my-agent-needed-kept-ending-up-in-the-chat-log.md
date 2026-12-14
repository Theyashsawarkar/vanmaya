+++
title = "The token my agent needed kept ending up in the chat log"
summary = "Agents need API tokens, and every way to give them one leaked it or failed. dvarapala 1.8.0 lets you type it into the approval window, and the agent never sees it."
date = 2027-01-08
category = "ai"
tool = "dvarapala"
cover = "the-token-my-agent-needed-kept-ending-up-in-the-chat-log.png"
+++
[dvarapala](https://dvarapala.theyashsawarkar.dev/) is the window I use when an AI agent needs commands it can't run itself, as root or as me. It shows each command with its reason. I tick the ones I want, and the agent gets the results back as JSON. It's also an MCP server, so Claude Code or any other MCP client can call it as a tool.

But agents need things that aren't commands too: an API token to set up a service, a password for a tool's config.

## Two bad places to put a token

The ways open to an agent were bad. The first was to have the token pasted into the chat. That works, but now the token sits in the conversation's log, and in the model provider's.

The second was for the agent to ask me to run something like this in a terminal:

```sh
read -s t && printf … > file
```

That needs a terminal with a keyboard. An agent's `! command` doesn't have one, so it saved nothing. The token went into the chat anyway.

## A secret is one more thing to approve

The approval window already handled the hard part. It runs as a separate process the agent didn't start (a transient systemd user service with a clean environment), and nothing can inspect it (`PR_SET_DUMPABLE=0`). It's also where I type my sudo password. A token is the same kind of thing as that password: only I should type it, and it should go into something the agent can't read.

So in 1.8.0 a request can carry `"secrets"` next to its commands (ADR 11). Here's the README's example, with `PATH` standing for a file inside your home and the card's text shortened:

```json
{
  "requester": "Claude Code",
  "reason": "Point the tools' sites at your domain.",
  "secrets": [
    {"path": "PATH", "what": "DNS token",
     "why": "Edit DNS for your domain"}
  ],
  "commands": [
    {"cmd": "test -s PATH", "why": "Check it's there", "as": "user"}
  ]
}
```

Each secret gets a SECRET card in the window, in the theme's warning colour. The card has a hidden field, shows the file the secret will be saved to, and says the agent never sees it. The button says what will happen: "Save 1 secret", or "Save 1 secret and run 2 selected". A request can be secrets alone. From a shell, the one-off form is:

```sh
dvarapala --secret PATH --what … --why …
```

## Where a secret is allowed to land

The agent picks the path, so `lib/secretfile.py` checks it. It refuses a path outside my home (it reads the home from the passwd database, not the environment). It also refuses a path through a symbolic link, a path to something that exists and isn't a regular file of mine, and anything inside a git working tree. That last rule keeps a token from being committed by accident.

The git check doesn't run git:

```python
def _git_tree(path):
    """Whether `path` is inside a git working tree: a `.git` (a folder, or the
    file a worktree has) in its folder or any folder above. Git itself isn't
    run: in a folder the agent picked, its config could run code."""
    probe = os.path.dirname(path)
    while True:
        if os.path.lexists(os.path.join(probe, ".git")):
            return True
        up = os.path.dirname(probe)
        if up == probe:
            return False
        probe = up
```

The agent chose that folder, and a repository's config can run code. Walking up the folders and looking for `.git` runs nothing.

## Writing it without leaving it lying around

This is the save, after the path check:

```python
    for d in reversed(made):
        os.mkdir(d, 0o700)
    fd, tmp = tempfile.mkstemp(prefix=".dvarapala-", dir=folder)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(value)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, norm)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
```

Any folders it creates are 0700. The file is set to 0600 before a single byte goes in, then flushed and renamed over the old one, so the file is always replaced whole. If anything fails, the temporary file is removed. Before that, the value loses the newline a paste brings along. An empty field counts as declined, and anything over 64 KB is refused.

Order matters as well. The window saves the secrets as me, before any command runs. If one can't be saved, no command runs, because the commands may need it.

## What the agent gets back

The field is cleared once it's read. For each secret, the agent's result has its index, its path, what it is, and a state: `saved`, `declined`, `failed` (with the error) or `not_run`. It never contains the value. My request log keeps the path and the state, and no log has the value. The agent's commands read the secret from the file.

Agents also have to know to ask this way. The MCP tool's description and `dvarapala --help` both tell them never to ask for a secret in the chat.

## The limits

Until it's written, the value sits in the window's memory. That process is already protected against being read (`PR_SET_DUMPABLE=0`). A program that is already running as me and actively malicious could draw a fake window and collect what I type. That's true of every password prompt on a Linux desktop, and dvarapala doesn't claim otherwise.

In 1.8.0 a request with secrets can only be answered on the laptop. The secret is typed into this window, so the request isn't offered to the phone through [ekatva](https://github.com/Theyashsawarkar/ekatva). The changelog's unreleased section already changes that: the phone gets a request for a secret too (what it is, why, where it goes, never a value). ekatva sends what you type there back to this window only, and it's saved exactly as if you'd typed it here.

## What I'd tell someone building agent tools

If an agent needs a secret, it needs to know where the file is. It doesn't need the value. Let the human type the secret somewhere the agent can't read, and send the agent a word about how it went.

The code is on [GitHub](https://github.com/Theyashsawarkar/dvarapala), and the decision is written up as ADR 11.

## Also in this release

- The Run button says what it will do: "Save 1 secret", "Save 1 secret and run 2 selected".
- The website moved to [dvarapala.theyashsawarkar.dev](https://dvarapala.theyashsawarkar.dev/). Every Vayu tool's site has its own address now, and the old github.io links redirect. The site builder is one copy again for every tool, after drifting into five.
- Darpaṇa joins the family list on the website.
