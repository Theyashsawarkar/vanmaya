+++
title = "The sudo password from my phone went to whoever asked. Not any more."
summary = "ekatva v1.0.0-nightly.1: three penetration tests found the root password typed on the phone could reach any program. Now it goes only to the real approval window."
date = 2026-12-08
category = "linux"
tool = "ekatva"
cover = "the-sudo-password-from-my-phone-went-to-whoever-asked-not.png"
+++
🔐 ekatva makes your phone and your Linux laptop work as one device. You pair them once with a QR code, and after that each one controls the other, on the same Wi-Fi or from anywhere, end-to-end encrypted. Your AI agents wait for you on the phone. Claude Code (or any MCP client) can also use the phone through `ekatva mcp`.

v1.0.0-nightly.1 is the first nightly of 1.0. It's for real use before 1.0.0 is called stable. First two engineers and a security advisor reviewed it. Then came three penetration tests: one from the network, one as a program on the laptop, and one as a hostile paired phone or Android app. A last critical review came after those. This post is about the worst thing they found, how it was fixed and the two bugs the fix brought with it.

## Root from your pocket

When an agent needs `sudo` (through [dvarapala](https://github.com/Theyashsawarkar/dvarapala)) or an app needs admin rights (through [pramana](https://github.com/Theyashsawarkar/pramana)), the request shows up on the phone at the same time as the approval window on the laptop. It shows exactly what will run. You can answer on either one, and the first answer counts. To approve on the phone, you type the laptop's own password there. It travels end to end into the prompt that asked, and it's never stored or logged.

The window and ekatva talk over a local socket, `ekatva-root.sock`. The socket is `0600` in your runtime folder, so only your own programs can reach it. For a long time that felt like enough.

## The hole

The local pentest showed why it isn't. An agent running as you is one of your own programs.

ekatva handed the password typed on the phone to whatever had sent the root request. An agent could send a harmless one ("run `id`"). You'd approve it, because `id` is harmless. The agent would then keep your sudo password, and that password is good for anything.

Nothing was wrong with the encryption or the pairing. The weak point was the last few centimetres: the step from the daemon to the program that asked.

## The fix: ask who is on the other end

Before the password goes out, the daemon now proves that the peer is a real approval window. If it can't, the request is refused and the phone is told to answer on the laptop. The check lives in `windowPeer.ts` and runs in this order:

```ts
if (d.ptraceScope() < 1)
  return "the kernel lets any of your programs read another's memory";
const pid = await d.peerPid(socket);              // SO_PEERCRED
const unit = d.readProc(pid, "cgroup").trim().split("/").at(-1);
if (!(isDialog || isPramana)) return "it isn't dvarapala's or pramana's window";
const u = await d.unit(unit);                      // systemctl --user show
if (Number(u.MainPID) !== pid) return "it isn't that window's own process";
if (u.DropInPaths || u.EnvironmentFiles || u.Environment)
  return `its unit has settings added (${unit})`;
// …then ExecStart must be exactly how dvarapala or pramana start it,
// and the interpreter and the scripts must be root's alone.
```

In words:

- 🧷 **The kernel names the process.** `SO_PEERCRED` gives the pid on the other end of the socket.
- 🧩 **systemd vouches for it.** That pid has to be the main process of one of the windows' units: dvarapala's per-request unit, or pramana's root-owned unit with no drop-ins and nothing added to its environment. For pramana, systemd's own environment can't hold anything that loads code into a program, such as `LD_PRELOAD`.
- 🔒 **Root owns the code.** The interpreter, the scripts and their folder can't be writable by anyone but root.
- 🛡️ **ptrace protection is on.** Yama's `ptrace_scope` has to be 1 or more. Started by systemd, the window isn't a child of anything that could read its memory.

When in doubt, the answer is no. Any exception counts as "can't tell who asked".

One case is fine on purpose. An agent could start the real window itself with `systemd-run` and attach a request of its own. That's still the real window. It shows and runs only what you approve, and the password stays inside it.

## Two bugs the fix brought

Both are fixed on main and listed under *Unreleased* in the changelog. They aren't in a tagged release yet.

**Non-dumpable windows.** The first version read the window's details from `/proc`. dvarapala's window makes itself non-dumpable, so no program of yours can read the password in its memory. That also hides its files in `/proc`, so approving root on the phone was refused with "answer it on the laptop". Now the check doesn't read the window at all. It asks the kernel who is on the socket and asks systemd what it started.

**A socket Node stopped reading.** Node can't call `SO_PEERCRED` itself, so a tiny Python helper does it. The first version handed the socket itself to that helper, and Node stopped reading it. The window's "done" never arrived, and every request stayed on "Checking…" for good, with each later one waiting behind it. Now the helper gets a copy of the file descriptor:

```ts
const fd = socket._handle?.fd;
spawn("/usr/bin/python3", ["-I", "-c", PEERCRED], {
  stdio: ["ignore", "pipe", "ignore", fd], // fd 3: a copy; Node keeps reading
  timeout: 3000,
});
```

```python
import socket,struct
s=socket.socket(fileno=3)
print(struct.unpack('3i',s.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))[0])
s.detach()
```

A test now runs the real check and makes sure the request still ends.

## The rest of what the pentests found

These are fixed in nightly.1 too:

- 📱 **Pairing asks on the phone too.** If you were tricked into pairing a laptop (through its QR code or a link on the clipboard), it used to get every permission on the phone at once, messages included. Its emoji would match too, by design. Now, after the laptop's yes, the phone shows the laptop's name, its key's fingerprint and what it may do, then asks for your fingerprint. A new laptop starts with low-risk permissions only.
- 🌐 **The link can't be locked up from the network.** 64 stalled connections from one address used to fill every handshake slot. Now each address is limited to 8 at a time and checked for a shut-out the moment it connects. The tunnel has a pool of its own, and the request has to arrive within 5 seconds.
- 🤐 **The hello says nothing.** Anyone who started a handshake used to see the laptop's name and the link's version. Now the name only comes after the phone is known. Pairing codes are compared in constant time.
- 📜 **The action log keeps no clipboard text.** The clipboard's previous text is kept apart now, in memory only. A phone that isn't allowed private files doesn't see their names.
- 💾 **No memory floods.** Partial messages are capped at 32 MB in all, and uploads go to disk, at most 4 at once and 4 GB in all.
- ⏳ **Unlock guesses slow down.** After three wrong unlock passwords from the phone, each new try waits longer: 30 seconds at first, doubling up to 15 minutes.
- 🧪 **Dev builds are their own app.** `build-apk.sh --dev` makes a separate app signed with the debug key, so a debuggable build can't replace the paired release app or pose as it.

## Try it

ekatva is MIT-licensed and in early development: [github.com/Theyashsawarkar/ekatva](https://github.com/Theyashsawarkar/ekatva). The full list of changes is in CHANGELOG.md, and SECURITY.md lists what asks for the fingerprint and what the link's limits are.
