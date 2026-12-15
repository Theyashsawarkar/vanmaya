+++
title = "The token my agent needed kept ending up in the chat log"
summary = "dvarapala 1.8.0 lets an agent ask for a secret. You type it into the approval window, it's saved to a 0600 file, and the agent only hears 'saved'."
date = 2027-01-08
category = "ai"
seo_title = "dvarapala 1.8.0: secrets for AI agents, kept out of chat"
description = "Type an API token into dvarapala's approval window. It's saved to a 0600 file in your home, and the agent only hears 'saved', never the value."
og_title = "My agent's API token kept ending up in the chat log"
og = "the-token-my-agent-needed-kept-ending-up-in-the-chat-log-og.png"
tool = "dvarapala"
cover = "the-token-my-agent-needed-kept-ending-up-in-the-chat-log.png"
+++
I had a careful plan for giving my agent an API token. It would ask me to run `read -s t && printf … > file` myself, so the token would go from my keyboard into a file and never into the chat. The agent ran it as a `! command`, and nothing was saved. That command has no terminal and no keyboard, so `read -s` had nothing to read. So I pasted the token into the chat after all.

That's where this release started. If you run AI agents on your own machine, you've probably done the same thing at least once.

## Where a pasted token ends up

Agents need secrets. One needs an API token to set up a service, another needs a password for a tool's config. The easy way is to paste it into the conversation, and it works. It also means the token is now in the conversation's log and in the model provider's log. You can't take it back out of either.

The real culprit is the chat log. Everything you hand the agent goes there, and that includes secrets.

## The dead end

The `read -s` trick looked right. The value goes straight from the keyboard into a file and the agent never sees it. On paper it's the textbook way to take a secret in a shell.

But it needs a terminal with a keyboard on the other end, and an agent's `! command` doesn't have one. The command ran, read nothing, wrote nothing, and I was back to pasting. Any fix that depends on the user having a real terminal at that moment fails in exactly the situation it was built for.

## The turn: a secret is one more thing to approve

dvarapala already had a window for this kind of job. It's the window an agent uses to ask for commands it can't run itself, as root or as the user. Each command is shown with its reason, you tick the ones you want, and the agent gets the results back as JSON. It's also an MCP server (`dvarapala --mcp`), so Claude Code or any other MCP client can call it as a tool.

That window is a separate process the agent didn't start: a transient systemd user service with a clean environment. It's already where the sudo password gets typed, and it can't be inspected (`PR_SET_DUMPABLE=0`). So it was already the place where secrets get typed safely. The token just needed to go there too.

In 1.8.0 a request can carry `secrets`. For each one, the agent gives the file to save it to, what it is and why it's needed. The window shows a SECRET card for each secret, in the theme's warning colour, with a hidden field, the file it will be saved to, and a note that the agent never sees it. The button says what will happen, for example "Save 1 secret" or "Save 1 secret and run 2 selected".

A request can also be secrets alone. The one-off form looks like this:

```sh
dvarapala --secret ~/.config/dns/token \
  --what "DNS API token" \
  --why "to edit DNS for your domain"
```

The README's example asks for a DNS token to edit DNS for your domain, plus a `test -s` command to check that the file is there:

```sh
test -s ~/.config/dns/token
```

After that, the agent's commands read the secret from the file. The agent knows the path and nothing else.

## What happens to the value

This is the part I was most careful about, because a secret file is easy to get wrong.

- **Saved before anything runs, as you.** The window saves each secret before any command runs. New folders are created 0700 and the file is 0600.
- **Written so it can't half-exist.** The secret goes into a temporary file that's set to 0600 *before* anything is written. It's flushed and fsynced, then renamed over the old file. If anything fails, the temporary file is removed.
- **Only where it belongs.** A secret can only be saved inside your home. It can't go inside a git working tree, through a symbolic link, or over anything that isn't a regular file you own. The home directory comes from the passwd database, not the environment.
- **No git, on purpose.** The git-tree check looks for a `.git` in the file's folder or any folder above it. It doesn't run git, because in a folder the agent picked, git's config could run code.
- **Tidy values.** A pasted value loses its trailing newline and surrounding spaces. An empty secret counts as declined, and a value over 64 KB is refused.
- **All or nothing.** If a secret can't be saved, no command runs, because those commands might need it.
- **Gone from the window.** The field is cleared once it's read. Until the value is written it stays in the window's memory, and that memory is already protected from being read.

For each secret, the agent's result says only `saved`, `declined`, `failed` (with the reason) or `not_run`. It never contains the value. `requests.jsonl` keeps the path and the state, and no log has the value.

Agents are also told, in the MCP tool and in `--help`, never to ask for a secret in the chat. The safe path only helps if the agent knows it's there.

## What it doesn't solve

A malicious program already running as you could draw a lookalike window. That's true of every password prompt on a Linux desktop, and this one is no exception. dvarapala keeps secrets out of the chat and out of the agent's hands. It doesn't protect you from malware that's already on your machine.

In 1.8.0, requests with secrets are answered on the laptop only and aren't sent to the phone, because the secret is typed into this window. Since then, in the unreleased changes, secrets can be answered from the phone with ekatva. The phone is shown what the secret is, why it's needed and where it goes, never a value. The value you type there comes back to this window only and is saved as if you'd typed it here.

## Smaller things

The website moved to [dvarapala.theyashsawarkar.dev](https://dvarapala.theyashsawarkar.dev/), and old github.io links redirect. The site builder had drifted into five copies and is now one copy again for every tool. Darpaṇa has also joined the family list on the site.

## The takeaway

An agent needs to know where the secret file is, not what's in it. Once you see it that way, the design follows: the user types the value somewhere the agent can't reach, it goes straight to a locked-down file, and the agent gets back one word.

If your agents need tokens today, how do you get the tokens to them? I'd really like to know whether anyone has found a way that doesn't go through the chat.
