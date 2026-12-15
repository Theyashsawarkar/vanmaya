+++
title = "Read in the terminal, still unread on the phone: Chat counts microseconds"
summary = "Why a Google Chat space read to the end in narada left its newest message unread on the phone and the web, the one-line fix, and how a read made offline now survives the next sync."
date = 2027-01-07
category = "backend"
seo_title = "Google Chat API read state: milliseconds vs microseconds"
description = "Why a Google Chat space read to the end in narada stayed unread on the phone, the one-line Go fix, and how offline reads now survive the next sync."
og_title = "Your phone swears you never read it. Chat counts microseconds."
og = "read-in-the-terminal-unread-on-the-phone-chat-counts-og.png"
tool = "narada"
cover = "read-in-the-terminal-unread-on-the-phone-chat-counts.png"
+++
One millisecond was enough to hide a message. If you read a Google Chat space to its newest message in narada, either on the screen or through an agent, that newest message still showed as unread on the phone and the web. Chat wasn't wrong. narada was telling it the read time a little too early, and the fix is one line.

The same release fixes a second problem with read state: a chat marked read while Chat couldn't be reached could be marked unread again by the next sync.

## What was wrong

Since v0.15.0, a chat that stays on the screen for `read_after` (a second by default) is marked read, and Chat's read time goes only up to the newest message shown. Agents read chats through narada's MCP server, and when an agent reads a chat, that marks it read in Chat too. So everything you or an agent read in narada should also show as read everywhere else.

Mostly it did. Older messages turned read on the phone and the web, but the newest one in the space didn't. It's the worst message to get wrong, because it's the one the badge is about.

## The hunt

Chat keeps one read time per space: `lastReadTime` on `spaceReadState`. Every message older than that time counts as read, and anything newer doesn't. narada sets it with a PATCH:

```go
func (c *Client) SetReadTime(ctx context.Context, space string, t time.Time) error {
	body := map[string]string{"lastReadTime": t.UTC().Format(time.RFC3339Nano)}
	return c.do(ctx, "PATCH", c.chat+"/users/me/"+space+"/spaceReadState?updateMask=lastReadTime", body, nil)
}
```

This code is the dead end, because it looks correct. It formats the time as RFC 3339 with nanosecond precision, so the request has room for any precision Chat might want. If the problem were lost precision, you'd expect to find it in the format string, and the format string is fine.

The precision was already gone before the time reached this function.

## The cause

narada stores a space's local read time in Unix milliseconds:

```go
if err := a.Store.SetSpaceRead(account, space, t.UnixMilli()); err != nil {
	return err
}
```

Chat's read state uses microseconds. When narada said "read up to this message", it sent the time of the start of that message's millisecond. The message itself was a few microseconds later. Formatting with nanoseconds only added zeros to a time that was already rounded down.

Chat did exactly what it was told. It compared the read time with the newest message's time, found the message was later, and left it unread.

## The fix

If narada says a space is read up to a message, it means up to the end of that message's millisecond. So that's the time it sends now:

```go
// to the end of that millisecond: Chat's times have microseconds, and
// a read time a fraction before the newest message shown would leave
// it unread on the phone and the web
return a.sendReadTime(ctx, account, space,
	t.Truncate(time.Millisecond).Add(time.Millisecond-time.Microsecond))
```

A millisecond time like 10:30:00.123 now goes out as 10:30:00.123999. That's an example of the rounding, not a measurement. The phone and the web both show Chat's read state, so in v0.15.2 a chat you read in narada shows as read there too, newest message included.

Marking a chat unread didn't need this change. Chat's own "mark as unread" works by moving the read time back, and narada moves it to 1 ms before the newest message from someone else. That's already well before the message, so rounding can't push it past.

## The other half: a read made offline

While I was in this code I fixed the second problem. In v0.15.1 and earlier, if you marked a chat read or unread while Chat couldn't be reached (network down, or Chat having a bad moment), the change only happened in narada. Then a later sync that brought in a new message also copied Chat's older read time over the local one, and the old messages came back as unread.

Schema v26 adds a table for read times Chat hasn't accepted yet:

```sql
chat_read_pending(account, space, read_at, PRIMARY KEY(account, space))
```

`read_at` is in Unix nanoseconds, because Chat's times are finer than narada's. I'd just learned not to lose that precision again.

`sendReadTime` writes the pending row before it calls Chat. If the call fails with a transient or auth-expired error, the row stays. Once Chat accepts the time, or refuses it for good, the row is dropped. If the account's client can't be reached at all, it returns without an error and the read time goes out at the next sync.

Dropping the row has one detail worth copying:

```go
// only that one, so a newer mark made meanwhile still goes.
DELETE FROM chat_read_pending WHERE account=? AND space=? AND read_at=?
```

The delete matches on `read_at`, not just the space. If you mark the chat again while the first call is still in flight, the newer row has a different time and stays queued.

Each Chat sync starts by sending pending read times (`flushChatReads`) and stops at the first one that still can't go. Wherever a sync would copy Chat's read time over narada's, it first checks `ChatReadIsPending`. If something is pending, the local read state stays as it is, because it's newer than what Chat has.

One smaller change: if you select several chats with `v` and mark them with `Space m r`, v0.15.2 tries every one, even when Chat refuses one of them.

## What to take away

If you sync state with someone else's API, write down the precision on each side. Here it was milliseconds on mine and microseconds on theirs. Whenever a value crosses from the coarser side to the finer one, you have to choose which way to round. Round toward what the person meant. "Read up to this message" means the end of its millisecond, not the start.

The same applies to anything you queue for later: keep it at the finer precision, and only delete what you actually sent.

narada is at https://narada.theyashsawarkar.dev/.
