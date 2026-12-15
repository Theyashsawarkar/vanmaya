+++
title = "Every yes crashed my polkit agent before polkit heard it"
summary = "My polkit agent drew the prompt, took the password and crashed on every approval. The cause was a broken C callback in PyGObject. The fix was to speak polkit's D-Bus interface directly."
date = 2026-12-22
category = "linux"
seo_title = "polkit agent SIGSEGV in PyGObject: fixed with D-Bus"
description = "A PolkitAgent.Listener subclass crashed on every approval in PyGObject. Why it happened, and how speaking polkit's D-Bus agent interface fixed it."
og_title = "Every yes crashed my polkit agent before polkit heard it"
og = "every-yes-crashed-my-polkit-agent-before-polkit-heard-it-og.png"
tool = "pramana"
cover = "every-yes-crashed-my-polkit-agent-before-polkit-heard-it.png"
+++
Not one admin prompt went through. Mounting a disk, changing a system setting, `pkexec`: each time I'd type my password or approve on my phone, pramana would crash with a SIGSEGV, and the app on the other end got told "Not authorized". The fix in the end was to stop using the class everyone uses for this.

I should say up front that this was my bug, in my tool. pramana is a small polkit agent, a GTK 4 window that asks for your password when an app wants admin rights, for desktops that don't ship one: sway, Hyprland, river. Without an agent those requests just fail quietly. With mine, they failed loudly, which isn't much better.

## What it looked like

The annoying part was how *normal* everything looked. The window came up. It showed the action and the command. I typed the right password and polkit's helper accepted it. The log even said `granted`. Then the process was gone, and the app said no.

It didn't matter where the yes came from. Typed into the window or answered from the phone, it ended the same way: the crash landed after the password was verified but before polkit heard the answer. So the prompt worked, the password worked, and the single call that carries the yes back is the one that blew up.

## The wrong suspect

Since the crash came right after `granted`, I looked at what my code did right after `granted`. When the session reported success, the old code tore things down right there: it destroyed the window and dropped the `PolkitAgent.Session`, all inside the session's own `completed` signal. Freeing an object while you're still inside its signal handler is a classic way to get a segfault in GObject code, so this looked like the cause.

I changed it so the window gets destroyed from the main loop, and the session is only let go after that:

```python
def finish(ok, why=""):
    if state["done"]:
        return
    state["done"] = True
    # polkit first: whatever happens to the window after, the answer is given.
    reply(ok, why)
    win = state["win"]
    if win is not None:
        win.done("completed" if ok else "denied")
        win.on_cancel = None

        def tidy():
            win.destroy()
            state["session"] = None
            return False
        GLib.idle_add(tidy)
```

That change is still in the code and I think it's right. Reply to polkit first, tidy up later. But it was treating a symptom. What actually crashed was further down.

## The cause: a C callback crossing into Python

The agent was a subclass of `PolkitAgent.Listener`, which is what every Python polkit agent example tells you to write. You override `initiate_authentication`, an *async* virtual method. polkit's C code calls it and passes a `GAsyncReadyCallback`, and you call that callback when you're done so the C side can collect the result.

That callback is a C function pointer that has to be handed to Python and then back to C again. PyGObject passed it on broken. Every time I finished a request and the callback ran, it jumped into garbage. So the moment of saying yes was exactly the moment it crashed, every single time.

I couldn't patch my way around it from Python. As long as I subclassed `Listener`, that callback had to make the round trip.

## The fix: skip the Listener, speak the D-Bus interface

The `Listener` class is a convenience wrapper. Underneath, polkit talks to its agents over a small D-Bus interface, `org.freedesktop.PolicyKit1.AuthenticationAgent`, which has two methods. pramana now exports that interface itself on the system bus:

```xml
<interface name="org.freedesktop.PolicyKit1.AuthenticationAgent">
  <method name="BeginAuthentication">
    <arg type="s" name="action_id" direction="in"/>
    <arg type="s" name="message" direction="in"/>
    <arg type="s" name="icon_name" direction="in"/>
    <arg type="a{ss}" name="details" direction="in"/>
    <arg type="s" name="cookie" direction="in"/>
    <arg type="a(sa{sv})" name="identities" direction="in"/>
  </method>
  <method name="CancelAuthentication">
    <arg type="s" name="cookie" direction="in"/>
  </method>
</interface>
```

The nice part is that with D-Bus, the answer is just the reply to the method call. There's no callback to pass around. Saying yes is `invocation.return_value(None)`. Saying no, or cancelling, is a D-Bus error:

```python
def reply(ok, why=""):
    self.cancels.pop(cookie, None)
    if ok:
        invocation.return_value(None)
    else:
        invocation.return_dbus_error(
            "org.freedesktop.PolicyKit1.Error.Cancelled", why or "Cancelled")
```

If polkit gives up on a request, for example because the app that asked went away, it calls `CancelAuthentication` with that request's cookie. pramana looks up the cookie and cancels that request from the main loop.

The password check itself is unchanged. `PolkitAgent.Session` still sends the password to polkit's setuid helper, which checks it with PAM. pramana never stores it, logs it or passes it anywhere else. I only replaced the part that delivers the answer.

## The trap right after the fix

The rewrite had one surprise of its own. I exported the object and registered with polkit's Authority, and some time later polkit said "No authentication agent found".

The reason: GLib holds the shared system bus connection *weakly*. If you call `Gio.bus_get_sync`, register your object and let the local variable go out of scope, the last strong reference disappears, the connection closes, and polkit forgets your agent. The `Listener` used to hold onto that connection for me without my knowing. Now the app keeps the bus and the registration handle on `self` for as long as it runs:

```python
self.bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
self.handle = self.agent.export(self.bus)
```

## Did it work

I don't have a benchmark for this one. It was broken and now it isn't. I tested it end to end with `pkexec true`, approved from the phone, and the yes reached polkit and the command ran. Before the fix, that exact test ended in a SIGSEGV and "Not authorized".

I fixed the phone path in the same release. If ekatva (the thing the phone talks through) restarts while a request is still waiting, `lib/remote.py` reconnects every 2 seconds and offers the request again, so the phone can still answer it. Once a request is settled, it's never offered again.

## What I'd tell someone writing an agent in Python

If you're writing a polkit agent in Python, you don't need `PolkitAgent.Listener`. Exporting the D-Bus interface yourself is two methods and about forty lines. You keep `PolkitAgent.Session` for the password, and you're never handed a C callback. Copy the XML above, keep a strong reference to your bus connection, and reply to polkit before you do anything to the window.

More generally: if a binding crashes while passing a C callback, look at what that wrapper sits on. When it's a D-Bus interface, implementing it directly can be less code than working around the binding, and the interface is the actual contract anyway.

pramana is at [pramana.theyashsawarkar.dev](https://pramana.theyashsawarkar.dev/) if you run sway, Hyprland or river and your admin prompts fail quietly.
