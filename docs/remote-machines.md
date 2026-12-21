# Using it from another machine

By default the server listens on `127.0.0.1` only. To let sessions on another
machine use it, make one machine the hub and give it a second listener on a
private-network address. Create the token, then set the two variables for the
server you already run and restart it:

```bash
umask 077 && head -c 32 /dev/urandom | base64 | tr -d '\n=+/' > ~/.config/swarmail-token
systemctl --user edit swarmail   # under [Service]: Environment=SWARMAIL_HOST=<tailscale ip -4>
                                 #                   Environment=SWARMAIL_TOKEN_FILE=%h/.config/swarmail-token
systemctl --user restart swarmail
```

On Windows set the two variables in your user environment and sign in again.
A second `swarmail serve` started by hand fails while the installed one holds
`127.0.0.1:18765`, so stop the service first if you run it that way.

The loopback listener is unchanged, so local hosts and hooks keep working without
a token, and the command and register hook send the token only to a URL that is
not loopback. The server accepts any one non-loopback address, public ones
included, so name a private-network address; a client with the token can read
the roster, project paths and reservations as well as mail. The extra listener
speaks plain HTTP, so the token and the mail are unencrypted on the wire: use a
network that encrypts and authenticates every peer, such as Tailscale, and never
an ordinary shared or public network. The extra listener answers every route except `/healthz` only with
`Authorization: Bearer <token>`, and the server refuses to start with
`SWARMAIL_HOST` set to a loopback or wildcard address or without a token file.
Copy the token file to the other machine, then point its `swarmail` command,
register hook and relay at the hub:

```bash
SWARMAIL_URL=http://<hub address>:18765/mcp/ SWARMAIL_TOKEN_FILE=~/.config/swarmail-token swarmail who
```

A host that connects to MCP over HTTP itself needs the same `Authorization`
header in its server entry, or `swarmail-mcp` as a relay.

Against a remote server a project is named by the repository, not by a path:
the URL git uses for the clone's `origin` remote, written `git:host/owner/repo` in
lower case whatever the protocol (`https://github.com/bompus/swarmail.git` and
`git@github.com:bompus/swarmail.git` are the same repository). Only the host and
path count: the user, port, `.git` suffix and a leading slash are ignored, and a
`url.<base>.insteadOf` rewrite is applied first. When the hub holds
a clone of that repository, its project is the remote sessions' project too, so
both machines share one roster, mail and set of reservations. If the hub meets
the clone later, its project takes over the one the remote sessions created. A hub
that holds several clones of the repository uses the one registered first, and a
hub clone that registered before it had an `origin` keeps its own project, apart
from the one remote sessions created for the repository. A
clone with no `origin` remote cannot be named to a remote server; the command
says so, and the hook says so when the session starts. A clone whose origin git cannot read
keeps the project it had. The hook does not take a name that another session holds in the project, and the
server refuses to give a retired session's name to a different session; the hook then
takes a fresh name. Two sessions that carry the same name into a repository's project
at the same moment can still collide, because the hook reads the roster before it registers.

Checked so far: on 2026-10-26 a Windows 11 PC reached a Linux hub over Tailscale
and passed ten checks: the token is required, a session registers by repository
name and shares the hub clone's project, mail goes both ways, a reply wakes a
waiting session, and the roster shows it waiting and then ended. That run
called the server's HTTP interface from a script. It did not use the
`swarmail` command, the hooks or a real agent session on Windows.

Against a remote server, the git guard reads the exclusive reservations the hub
holds (`list_file_reservations`) and refuses a commit or push that touches one
held by another session; a hub it cannot reach is reported and the commit goes
ahead. The register hook adds the session's branch and title to its tag, so
`swarmail who` shows them for a remote session. A branch change or a new title
appears after that session's next edit or session start, and a title only once the host has
stored one.

What does not carry over yet:

- `swarmail who` shows a remote
  session as alive ("waiting for mail on the server") only while a wake hook or
  bridge of that session has a wait that began after its last end report, and as
  ended after the session's SessionEnd hook reports it, until the session acts
  again (sends, reserves, reads its inbox, changes its mail) or waits again. A session
  that is mid-turn, or has no wake hook, shows as liveness unknown. The end report
  carries no clock from the session's machine, so one delayed past the same
  session's next activity still marks it ended until it acts or waits again.
  A session registered in several projects reports its end in each, and acting in one
  project does not clear the report in another. Presence is keyed by the provider's
  session ID and the T3 thread, not by project or host: an end report from an earlier registration that shares its session ID with a
  successor in another T3 thread (or its T3 thread with a successor in another
  project) can mark the successor ended, or hide its open wait, until the successor
  acts or waits again. A registration with only a provider session ID, linked to a
  T3 thread by another project's registration, does not see that thread's waits.
  Waits are counted by the server process that holds them, so a second server on
  the same database does not see the first one's waits.
  The server still checks process state only for sessions on its own machine.
- The Claude Code mod that waits for mail cannot send the token, so it does
  nothing when `SWARMAIL_WAKE_URL` names another machine, and a Claude session
  there uses the wake hook instead. Wake hooks and
  bridges send the token to a remote `SWARMAIL_WAKE_URL` or `swarmailUrl`.
- `swarmail overdue` refuses to run against a remote server, because it reads
  this machine's records; run it on the hub.
- A session belongs to the one server it registered with. If its hooks later
  reach a different server, they leave it unregistered there and say to start a
  new session, and `swarmail inbox`, `send` and the git guard do not use its
  name at the other server.
- `swarmail who` shows no unread counts for a remote server, because it counts
  them in this machine's database, and it takes a path inside the checkout, not
  a project name, because it cannot list the server's projects.
- A hub with `SWARMAIL_HOST` never drops projects whose checkout is gone, since
  it cannot tell a deleted checkout from one on another machine.
- A hub started with `SWARMAIL_T3_LIFECYCLE` checks T3 threads against its own
  T3 database, so it hides remote T3 sessions and refuses their mail. Leave it
  unset on a hub that serves remote T3 sessions.
