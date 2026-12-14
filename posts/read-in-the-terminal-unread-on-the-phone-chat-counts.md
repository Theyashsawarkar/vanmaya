+++
title = "Read in the terminal, unread on the phone: Chat counts microseconds"
summary = "narada marked a Google Chat read up to its newest message, and Chat still showed that message unread. The read time was off by less than a millisecond."
date = 2027-01-07
category = "backend"
tool = "narada"
cover = "read-in-the-terminal-unread-on-the-phone-chat-counts.png"
+++
narada marks a Google Chat space read when you look at it. Since v0.15.0 you don't even have to open it: a chat that stays on the screen for a moment (`read_after`, a second by default) counts as seen. It's marked read here, and narada also moves Chat's own read state, so the phone and the web agree. An agent reading a chat through narada's MCP server does the same thing.

Except they didn't agree. A chat seen in narada up to its newest message came out read on every message but that one. On the phone and the web, the newest message stayed unread.

## The read time was a fraction too early

Chat doesn't keep a read flag on each message. It keeps one read time per space (`lastReadTime` on `spaceReadState`), and any message created after that time counts as unread. narada marks a chat read by sending that time, set to the newest message shown.

The catch is precision. narada keeps times as Unix milliseconds. Chat's times have microseconds. Here's an example:

```text
message created (Chat)    10:30:00.123456
narada keeps              10:30:00.123
read time sent            10:30:00.123000   < the message, so it stays unread
```

The read time landed at the start of the right millisecond, and in the example the message came 456 microseconds later in that same millisecond. Chat was right: by the time it had, you hadn't read that message.

That's also why it was the newest message that stayed unread. A message in an earlier millisecond lands before the read time.

## The fix: send the end of the millisecond

If narada only knows the millisecond, the honest read time is the last instant of it. This is the line in `MarkSpaceReadUpTo` now:

```go
// to the end of that millisecond: Chat's times have microseconds, and
// a read time a fraction before the newest message shown would leave
// it unread on the phone and the web
return a.sendReadTime(ctx, account, space,
	t.Truncate(time.Millisecond).Add(time.Millisecond-time.Microsecond))
```

`10:30:00.123` goes out as `10:30:00.123999`. It covers every message in that millisecond and nothing in the next one, so a message that arrives later still stays unread. That matters because v0.15.0 marks only what was drawn on the screen.

Marking a chat unread goes the other way and didn't need this. It moves the read time to one millisecond before the newest message from someone else, which is before it whatever its microseconds are.

## The second gap: a read that never left

There was another way the two sides could drift apart in the same code path. If you marked a chat read or unread while Chat couldn't be reached (the network down, Chat having a bad moment), the change happened only in narada. Then a later sync brought in a new message, read Chat's read time back, and Chat's older time won. The messages you'd read came back as unread.

The fix writes the read time down before sending it. Schema v26 adds one small table:

```sql
CREATE TABLE IF NOT EXISTS chat_read_pending (
  account TEXT NOT NULL, space TEXT NOT NULL,
  read_at INTEGER NOT NULL,          -- Unix nanoseconds
  PRIMARY KEY (account, space))
```

`read_at` is in nanoseconds, not narada's usual milliseconds, so the `.123999` survives the trip through the database. `sendReadTime` notes the time first. It drops the note only when Chat took the time or refused it for good. A transient error or an expired sign-in leaves the note in place:

```go
at := t.UnixNano()
_ = a.Store.SetChatReadPending(account, space, at)
...
err = c.SetReadTime(ctx, space, t)
switch {
case err == nil:
case google.IsTransient(err) || google.IsAuthExpired(err):
	return nil // waits for the next sync
...
}
_ = a.Store.DropChatReadPending(account, space, at)
```

The delete matches on `read_at` too, so if you marked the chat again while the first call was in flight, the newer mark is still waiting afterwards.

Each Chat sync now sends whatever is waiting before it reads any read state back, and it stops at the first one that still can't go. Wherever a sync would copy Chat's read time over narada's, it first checks `ChatReadIsPending`. If something is waiting, what you did here stands.

## Several at once

You can pick several chats with `v` and mark them all read or unread. Now narada tries every one, even when Chat refuses one.

## What changed

What you read in narada (on the screen, with `Space m r`, or through an agent) now shows as read on the phone and the web too, newest message included. A mark made while offline waits in `chat_read_pending` and goes with the next sync instead of being quietly undone by it.

If you have to round someone else's timestamp, round toward what the person meant. "Read up to this message" means the end of its millisecond, not the start.

## Also in this release

v0.15.2 comes right after two other releases:

- **v0.15.1** ships everything in v0.15.0, whose release build stopped on a test file left out of the repository. It also brings `Esc` in the compose screen: `Esc` while typing now makes To, Cc, Bcc and Subject read-only as well as the body, and a mail with only recipients or a subject no longer gets thrown away on one `Esc` (it asks first, and the draft is kept on disk).
- **v0.15.0** brought two big changes. First, mail that keeps coming whatever Gmail says: one "Quota exceeded" used to throw away a whole sync, and mail had stopped for over a week. Now changed threads go into a queue, mail changes are batched and retried, and the pace adapts to Google's rate limits. Second, *what you see is seen*: marking read goes by message id, never the whole thread, so a reply that hasn't arrived yet comes in unread. Also: WhatsApp tags show names instead of hidden ids, untrash puts a thread back in the inbox at Gmail too, and a typo in a duration setting no longer stops narada.

narada is at https://narada.theyashsawarkar.dev/.
