+++
title = "A phone stuck on \"connecting\" for 2 hours, and React Native's 5-socket limit"
summary = "Every reconnect reached the laptop and then went silent. The cause was a shared OkHttp dispatcher, no pings, and a close() that does nothing before open."
date = 2027-01-06
category = "mobile"
cover = "a-phone-stuck-on-connecting-for-2-hours-and-react-natives-5.png"
+++
On 11 December the phone dropped its link to the laptop at 16:54 and didn't get it back until 18:45. The network was fine. The phone was on mobile data, on a good network, and the app kept saying it was "connecting" the whole time. By 14 December the laptop logs showed 753 more of those stalled tries.

The setup is simple. A React Native app on an Android phone keeps a WebSocket open to a laptop, through a Cloudflare tunnel. When the link drops, the app retries. In the foreground that means a 10 s open timeout, then a 5 s wait, then the next try. So a new try every 15 seconds or so, for almost two hours.

## The laptop saw every single try

The laptop logs from 8 to 14 December showed whether the tries were getting anywhere at all. They were. Every one of them reached the laptop, and every one looked the same (a summary, not the raw log lines):

```text
upgrade request   584 bytes in    (the WebSocket upgrade)
response          129 bytes out   (101 Switching Protocols)
then              nothing
```

No frames after the 101. Not even a close. The laptop timed each socket out after 15 s, and tries kept arriving about every 15 s, each doing the same thing.

That's an odd shape for a network problem. If the phone couldn't reach the laptop, the logs would show nothing. If the laptop was rejecting it, they'd show an error. Here the handshake finished on the server side and the client never said another word.

## It wasn't the tunnel

The tunnel between the phone and the laptop was healthy:

- `/alive` answered in 0.4 s.
- WebSocket upgrades completed in under 1 s.
- The 4 Cloudflare edge connections sat at about 6 ms RTT.
- Nothing was queued.

So the bytes were moving fine in both directions. The 101 left the laptop quickly. Whatever was going wrong was happening on the phone.

## Five places, and all of them taken

The cause turned out to be in how React Native (0.88 here) runs WebSockets on Android.

All of RN's WebSockets go through one shared OkHttp client. OkHttp's dispatcher runs at most 5 calls per host at a time. A WebSocket holds its call for its whole life. So 5 live WebSockets to the same host is the ceiling, and a 6th one waits in the dispatcher's queue until one of the first five goes away.

That alone wouldn't hurt if old sockets went away when they should. Two more things made sure they didn't.

## Why the places never came back

**RN sends no pings.** When the phone's mobile network or NAT address changed, the existing socket was dead, but nothing on the phone noticed. No ping, no missed pong, no error. A socket like that stays "open" until Android's TCP keepalive gives up on it, which takes about 2 hours. That matches the outage on 11 December.

**RN's `close()` does nothing before a socket opens.** When the phone gave up on a try that hadn't opened yet, closing it did nothing. The try carried on in the background, opened later, and then sat there unused, holding one of the 5 places.

Put those together and you get this loop:

1. Dead sockets from the old network hold places for up to 2 hours.
2. Abandoned tries that opened late hold places too.
3. Every new try queues behind them in the dispatcher.
4. When a place frees up, the queued try finally goes out, reaches the laptop, and gets its 101.
5. By then the phone stopped waiting for it, so nobody reads the 101 or sends anything. The laptop times it out after 15 s.

A conveyor of abandoned handshakes. That explains the logs: every try did reach the laptop, 584 bytes in and 129 bytes out, and then nothing, because the code that wanted that socket had already moved on.

## The fix

Three changes, all aimed at the three causes.

**Its own dispatcher, with room.** React Native lets you swap the OkHttp client builder its WebSocket module uses, through `WebSocketModule.setCustomClientBuilder`. I called it from the app's Expo module so the link's sockets get their own dispatcher with 32 calls per host instead of sharing 5. An example of what that looks like (not the app's code):

```kotlin
import com.facebook.react.modules.websocket.WebSocketModule
import okhttp3.Dispatcher
import java.util.concurrent.TimeUnit

val linkDispatcher = Dispatcher().apply {
  maxRequestsPerHost = 32
}

WebSocketModule.setCustomClientBuilder { builder ->
  builder
    .dispatcher(linkDispatcher)
    .pingInterval(30, TimeUnit.SECONDS)
}
```

**A 30 s ping.** The same builder sets a 30 s ping interval. A socket that died with the old mobile network gets noticed instead of living until Android's ~2 h TCP keepalive, and its place in the dispatcher is freed.

**Close late opens.** Since `close()` before open is a no-op, the app has to deal with the socket when it does open. A try that opens after the phone gave up on it is closed at once. An example of the idea (not the app's code):

```ts
function tryConnect(url: string, timeoutMs = 10_000) {
  const ws = new WebSocket(url);
  let abandoned = false;

  const timer = setTimeout(() => {
    abandoned = true;
    ws.close(); // ignored by RN if the socket isn't open yet
    scheduleRetry(); // next try after 5 s
  }, timeoutMs);

  ws.onopen = () => {
    if (abandoned) {
      ws.close(); // opened after we gave up: free the place now
      return;
    }
    clearTimeout(timer);
    useSocket(ws);
  };
}
```

## What the fix changes

Each change targets one part of the loop. With 32 places per host, a few dead or late sockets don't fill the dispatcher, so new tries don't queue behind them. With 30 s pings, a socket that died on a network change is noticed instead of holding a place until TCP keepalive, about 2 hours. And a try the phone gave up on gets closed the moment it opens, so it doesn't sit there holding a place either.

The tunnel was never the problem.

## What I'd tell someone else

The server side looked perfect. Every handshake completed, every 101 went out on time, and the tunnel numbers were good. The problem was a queue inside the phone.

If a React Native app on Android keeps more than one WebSocket to the same host, or reconnects often, remember that they share one OkHttp dispatcher with 5 places per host, that nothing pings them unless you set it, and that `close()` before open does nothing. Give the sockets their own dispatcher, set a ping interval, and close anything that opens after you've stopped waiting for it.
