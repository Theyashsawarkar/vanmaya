+++
title = "A PR title could repaint the popup that asks you to approve a merge"
summary = "sangam's approval popup shows text anyone can write. Escapes in it could redraw the screen, so now every gh answer is cleaned of control characters and bidi overrides on its way in."
date = 2026-12-25
category = "devlog"
tool = "sangam"
cover = "a-pr-title-could-repaint-the-popup-that-asks-you-to-approve.png"
+++
sangam has an approval popup. When an AI agent asks it to merge a pull request, post a comment or submit a review, nothing reaches GitHub until you press `y` in a tmux popup. The popup says who wants what ("Claude Code wants to squash and merge into main") and shows the PR's title, its branches and the exact text of the comment. That popup is why it's safe to let an agent near your PRs at all.

Apart from sangam's own labels, every word on it comes from GitHub. Anyone who can open a PR writes the title, the body, the comments and the branch name. And a terminal doesn't only print text. It obeys some of it.

## What a PR title can carry

A terminal reads escape sequences out of the stream it draws: an ESC byte (0x1b) followed by a few characters that move the cursor, clear the screen, set the window title or write to the clipboard. If those bytes reach the terminal inside a PR's title, the terminal acts on them.

For example, a title could end in the escape for "clear the screen", followed by text laid out to look like a different PR. The popup would draw it, and what you're saying yes to would no longer be what's on screen. The changelog says it in one line: a PR's text could carry terminal escapes that redraw the popup to show another PR.

The second trick needs no escapes at all. Unicode has bidirectional overrides, such as U+202E RIGHT-TO-LEFT OVERRIDE, that reverse how the text after them reads. A branch name or a comment can look like one thing and be another.

The commit that fixed this is tagged *pentest*. The README already calls the popup "a consent step, not a sandbox". But if the person asking for consent can repaint the consent step, it doesn't do its job.

## One door in

Everything sangam shows comes from `gh`. Each section's list is one GraphQL search (`gh api graphql`), a PR's details come from `gh pr view`, and diffs, checks and comments are `gh` calls too. So I didn't escape text at every `printf` that draws something. I cleaned it where it comes in. sangam is one Bash script, and a shell function named `gh` takes priority over the binary:

```bash
gh() { command gh "$@" | gh_clean; return "${PIPESTATUS[0]}"; }
```

`command gh` calls the real binary, so the function doesn't call itself. A pipe's exit status is normally the last command's (here `tr`), which would hide a failed `gh`. `${PIPESTATUS[0]}` returns gh's own status instead. The call sites stay the same.

## The same byte, written two ways

`gh` mostly answers in JSON. JSON doesn't allow a raw ESC inside a string, so a title holding one arrives as six plain ASCII characters: `\u001b`. A filter that only strips raw control bytes lets that through. Then `jq -r` decodes the string and turns those six characters back into a real ESC just before it's printed.

So the filter handles both forms:

```bash
gh_clean() {
  LC_ALL=C sed -E 's/\\u00(0[0-8bcdefBCDEF]|1[0-9a-fA-F]|7[fF]|[89][0-9a-fA-F])//g; s/\\u(202[a-eA-E]|206[6-9])//g' |
    LC_ALL=C sed -E $'s/\xc2[\x80-\x9f]//g; s/\xe2\x80[\xaa-\xae]//g; s/\xe2\x81[\xa6-\xa9]//g' |
    LC_ALL=C tr -d '\000-\010\013\014\016-\037\177'
}
```

Line by line:

- The first `sed` works on the JSON-escaped form. It removes `\u0000` to `\u0008`, `\u000b` to `\u001f`, `\u007f` (DEL) and `\u0080` to `\u009f` (the C1 controls). It also removes the bidi overrides and isolates, `\u202a` to `\u202e` and `\u2066` to `\u2069`. Tab (`\u0009`) and new line (`\u000a`) aren't in those ranges, so they stay.
- The second `sed` works on raw UTF-8. C1 controls are `0xc2 0x80` to `0x9f`, the overrides are `0xe2 0x80 0xaa` to `0xae`, and the isolates are `0xe2 0x81 0xa6` to `0xa9`.
- `tr` deletes the raw C0 controls and DEL, including ESC. It leaves tab, new line and carriage return alone.

`LC_ALL=C` makes `sed` and `tr` work on bytes, not characters, so the multi-byte patterns match exactly what they say in any locale.

## What it changes

Everything sangam reads from `gh` goes through `gh_clean` before anything else touches it: the list, the overview, comments, checks, diffs and what the approval popup shows. Ordinary text looks the same. Tabs and new lines are kept, so bodies and diffs keep their shape.

This sits next to something sangam already did for agents. Since 2.1.0, titles, descriptions, comments and diffs reach the agent inside `<untrusted>` blocks, and the MCP server tells it to treat them as data. That protects one reader. The terminal is the other reader, and it needed its own guard.

The code also shows what the filter doesn't do. It removes the overrides and isolates, not every invisible character: marks like U+200F aren't on its list. And the popup still isn't a sandbox. An agent that can run `gh` itself still can.

## The thing to take from it

Text other people write is input to your terminal, not just to your parser. Clean it once, where it enters, and clean every form it can arrive in. JSON's `\u001b` turns into a real ESC as soon as `jq -r` decodes it.

## Also in this release

- **Merges, comments and reviews on your phone.** With [ekatva](https://github.com/Theyashsawarkar/ekatva) running (optional), `pr_merge`, `pr_comment` and `pr_review` also go to the phone through `ekatva sangam-ask`. The phone can choose Squash merge instead of the method the agent asked for, and text edited on the phone is what gets posted.
- **The first answer wins.** If the popup and the phone answered at the same moment, the two answers could mix, for example the phone's merge method with the popup's yes. Now the popup, the phone, the notification's buttons and the timeout each try `mkdir claimed`, and only one of them can succeed:

  ```bash
  claim() { mkdir "$1/claimed" 2>/dev/null; }
  ```

  A later answer changes nothing, and the popup says where the request was answered.
- The popup closes when the phone answers, even if its diff or editor is open or it hadn't drawn yet. Without tmux, the Approve / Decline notification now closes too; before, it stayed for 10 minutes.
- With ekatva installed but its service down, sangam answers at once (no way to ask) instead of waiting the full 10 minutes. Without tmux and with an older ekatva that has no `sangam-ask`, it no longer waits 10 minutes either.
- The approval tests wait for the popup to draw instead of pausing for a fixed time. Before, they failed now and then on a busy machine.
- The [website](https://sangam.theyashsawarkar.dev/) now has Vayu's Spatial look.
