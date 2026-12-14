+++
title = "Every yes crashed my polkit agent before polkit heard it"
summary = "pramana crashed with a SIGSEGV at every approval, so no admin prompt ever went through. The cause was a broken C callback. The fix was to speak polkit's D-Bus interface directly."
date = 2026-12-22
category = "linux"
tool = "pramana"
cover = "every-yes-crashed-my-polkit-agent-before-polkit-heard-it.png"
+++
pramana is a polkit agent for desktops that don't bring one: sway, Hyprland, river. When an app needs admin rights, polkit asks the session's agent for a password. pramana opens a GTK 4 window, shows polkit's message and what's asking, and takes the password. It turned out that no admin prompt had ever gone through. Each time the answer was yes, whether typed into the window or answered on the paired phone through ekatva, pramana crashed with a SIGSEGV before polkit heard the answer. polkit then told the app "Not authorized".

The prompt looked fine and the password was right, but the result was still a refusal.

## Where the crash lived

The agent was built the way libpolkit-agent suggests: a subclass of `PolkitAgent.Listener`. You override its virtual method for starting an authentication, and polkit's library calls you when a request arrives.

That method is async. When it's called, it hands you a C callback to call once you're done, and calling that callback is how the answer gets back to polkit. In Python, PyGObject has to carry that C callback across into Python and back out again. It passed it on broken. When pramana called it to say "yes, granted", the process went down with a segfault, and polkit's request died with it.

So the crash didn't come from the password check, the window or the phone. It came from the one call that delivers the answer, and that's why every yes failed and every no seemed fine.

## Speaking polkit's D-Bus interface instead

The Listener class wraps something simpler. Under it, a polkit agent is a D-Bus object on the system bus with two methods that polkitd calls: `BeginAuthentication` and `CancelAuthentication`. If you implement that interface yourself, the answer isn't a callback any more. It's the reply to the method call.

This is the interface pramana exports now, from `lib/agent.py`:

```python
AGENT_XML = """<node><interface name="org.freedesktop.PolicyKit1.AuthenticationAgent">
  <method name="BeginAuthentication">
    <arg type="s" name="action_id" direction="in"/><arg type="s" name="message" direction="in"/>
    <arg type="s" name="icon_name" direction="in"/><arg type="a{ss}" name="details" direction="in"/>
    <arg type="s" name="cookie" direction="in"/><arg type="a(sa{sv})" name="identities" direction="in"/>
  </method>
  <method name="CancelAuthentication"><arg type="s" name="cookie" direction="in"/></method>
</interface></node>"""
```

The method handler holds on to the `Gio.DBusMethodInvocation` and replies when the user has answered:

```python
def on_call(self, _bus, _sender, _path, _iface, method, params, invocation):
    if method == "BeginAuthentication":
        action_id, message, icon_name, details, cookie, idents = params.unpack()
        identities = [i for i in (identity_of(k, p) for k, p in idents) if i is not None]

        def reply(ok, why=""):
            self.cancels.pop(cookie, None)
            if ok:
                invocation.return_value(None)
            else:
                invocation.return_dbus_error("org.freedesktop.PolicyKit1.Error.Cancelled", why or "Cancelled")
        self.begin(action_id, message, icon_name, details, cookie, identities, reply)
    elif method == "CancelAuthentication":
        (cookie,) = params.unpack()
        cancel = self.cancels.pop(cookie, None)
        if cancel:
            GLib.idle_add(lambda: (cancel(), False)[1])
        invocation.return_value(None)
```

No C callback has to cross into Python and back. Saying yes is `invocation.return_value(None)`. Saying no, or cancelling with Esc, is a D-Bus error. When polkit gives up on its own (the app went away), it calls `CancelAuthentication` with the request's cookie, and pramana closes that window.

The password check stays where it was. `PolkitAgent.Session` still runs polkit's setuid helper, which checks the password with PAM. pramana never stores or logs it. The only thing that changed is how the agent takes requests and returns answers.

## The connection that has to stay open

After the switch, one more part needed care. pramana registers its object on the system bus connection, then registers with polkit's `Authority` as the session's agent. GDBus shares that connection, but GLib only holds it weakly. If you drop the last reference, the connection closes, and polkit forgets the agent: "No authentication agent found".

So the app keeps both for as long as it runs:

```python
self.bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
self.handle = self.agent.export(self.bus)
locale = os.environ.get("LANG") or "C.UTF-8"
self.authority = Polkit.Authority.get_sync(None)
self.authority.register_authentication_agent_sync(session_subject(), locale, OBJECT_PATH, None)
```

It's easy to write `bus = ...` as a local and never notice. That's fine until the garbage collector frees it.

## Two more guards from the same day

The code has two more changes from that day, both about doing work inside polkit's signals. A comment there records that pramana also crashed right after "granted" and before polkit heard the yes. Now the window is destroyed from the main loop with `GLib.idle_add`, not inside polkit's `completed` signal. The `PolkitAgent.Session` isn't released inside its own signal either, because that freed it while polkit was still using it. The order matters too: `finish()` replies to polkit first, so the answer is given whatever happens to the window after.

```python
# polkit first: whatever happens to the window after, the answer is given.
reply(ok, why)
```

## What changed

Admin prompts go through now. Tested end to end: `pkexec true`, approved on the phone. The app hears yes when you say yes. The window, the keys, the phone link and the security model are all the same as before. Only the path the answer takes back to polkit is different.

The phone side got a fix in the same commit. If ekatva restarts while a request is still unanswered, `lib/remote.py` reconnects every 2 seconds and offers the request again, so the phone can still answer it. A request that's already answered or ended is never offered again.

## What I'd tell someone else

If a language binding has to carry a C callback for you and that callback is where you crash, look under the library. polkit's agent is a two-method D-Bus interface. Implementing it directly in Gio took fewer moving parts than the subclass, and it removed the step that was crashing.

## Also in this release

- The password window has a Spatial look: buttons, the mode and badges are pills, and the cards are rounder. Without varna, it uses Vayu's Spatial colours.
- The website moved to Vayu's Spatial look too: graphite glass, a floating navigation bar, the tool's screenshot blurred behind the page, a centred hero with the logo and the verse, and releases as cards. It has no more all-caps labels.
- pranali joins the family list in the website footer, and the site builder passes ruff.
- The site now publishes to S3 and CloudFront on push, with the role from GitHub OIDC, so no keys are stored.

pramana is at https://pramana.theyashsawarkar.dev/ and the source is at https://github.com/Theyashsawarkar/pramana.
