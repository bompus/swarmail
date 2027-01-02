# Using it from another machine

By default the server listens on `127.0.0.1` only. To let sessions on several of your machines share mail, run the
server on one of them, the hub, and point the others at it. The machines need a private network between them, such as
Tailscale.

**Read this first**

- The connection is plain HTTP, so the token and the mail are not encrypted by Swarmail. Use a network that encrypts and
  authenticates every machine, such as Tailscale. Never use an ordinary shared or public network.
- Whoever has the token can read all mail, the agent names, the project paths and the reservations.
- Swarmail accepts any one address that is not loopback, public ones included. It can't tell whether yours is private.

## Set up the hub

These steps are for Linux. The server must already run on this machine ([install](install.md)).

1. Create a token file that only you can read:

   ```bash
   (umask 077 && head -c 32 /dev/urandom | base64 | tr -d '\n=+/' > ~/.config/swarmail-token)
   ```

2. Find the hub's private address. With Tailscale:

   ```bash
   tailscale ip -4
   ```

3. Run `systemctl --user edit swarmail` and add this, with your address:

   ```ini
   [Service]
   Environment=SWARMAIL_HOST=<hub address>
   Environment=SWARMAIL_TOKEN_FILE=%h/.config/swarmail-token
   ```

4. Restart the server:

   ```bash
   systemctl --user restart swarmail
   ```

On Windows, set the two variables in your user environment and sign in again. On macOS, add them to the launchd agent as
[Settings](settings.md#settings) shows.

Sessions on the hub keep working as before, without a token. The server refuses to start when `SWARMAIL_HOST` is a
loopback or wildcard address, or when there is no token file. A second `swarmail serve` started by hand fails while the
installed one holds the port, so stop the service first if you run it that way.

## Connect another machine

1. Copy the token file to the same place on that machine, readable only by you.

2. Clone Swarmail there and build the command. Don't run `scripts/enable.sh`, which would start a second server:

   ```bash
   git clone https://github.com/bompus/swarmail.git
   cd swarmail
   bun install
   bun scripts/build.ts
   ```

3. Set these for your shell and for the programs that start your agents, for example in `~/.profile`, and sign in again:

   ```bash
   export SWARMAIL_URL=http://<hub address>:18765/mcp/
   export SWARMAIL_WAKE_URL=http://<hub address>:18765
   export SWARMAIL_TOKEN_FILE="$HOME/.config/swarmail-token"
   ```

4. Go back to the clone from step 2 and install the hooks:

   ```bash
   cd swarmail
   bun scripts/configure-hooks.ts
   ```

5. Add the MCP server to each agent host yourself, through the relay in that clone, which sends the token.
   `scripts/configure-mcp.ts` only registers a server on the same machine. In a host that reads JSON, use full paths:

   ```json
   {
     "mcpServers": {
       "swarmail": {
         "command": "node",
         "args": ["/home/you/swarmail/packages/mcp-relay/index.mjs"],
         "env": {
           "SWARMAIL_URL": "http://<hub address>:18765/mcp/",
           "SWARMAIL_TOKEN_FILE": "/home/you/.config/swarmail-token"
         }
       }
     }
   }
   ```

   A host that connects over HTTP itself needs the header `Authorization: Bearer <token>` in its server entry instead.

## Check that it works

From the other machine, in any folder:

```bash
curl http://<hub address>:18765/healthz
```

An answer that starts with `{"status":"alive"` means the hub is reachable. Then start an agent session in a repository
and run `swarmail who` there. It shows the session under a name like `app (git:github.com/you/app)`.

| What you see                                       | What to do                                                                                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `curl` gets no answer                              | Check the address, the private network and that the hub's server was restarted                                                                                                        |
| `curl` works, `swarmail who` says `Command failed` | In the same terminal, run `echo $SWARMAIL_URL $SWARMAIL_TOKEN_FILE`. The address must be the one `curl` reached, ending in `/mcp/`. If it is, the token is wrong: copy the file again |
| `not inside a git clone with an origin remote`     | Add an `origin` remote to that clone. The hub names repositories by it                                                                                                                |
| `Project 'git:...' not found`                      | No session has registered yet. Start one in that repository                                                                                                                           |

## How repositories are matched

A remote session names a project by its repository, not by a path: the URL git uses for the clone's `origin`, written
`git:host/owner/repo` in lower case. `https://github.com/bompus/swarmail.git` and `git@github.com:bompus/swarmail.git`
are the same repository.

- Only the host and path count. The user, port, `.git` suffix and a leading slash are ignored, and a
  `url.<base>.insteadOf` rewrite is applied first.
- When the hub has a clone of that repository, both machines share its project: one roster, mail and set of
  reservations. If the hub meets the clone later, its project takes over the one the remote sessions created.
- When the hub has several clones of it, the one registered first is used.
- A hub clone that registered before it had an `origin` keeps its own project, apart from the remote sessions' one.
- A clone with no `origin` can't be named; the command and the hook say so. A clone whose origin git cannot read keeps
  the project it had.
- The hook does not take a name that another session holds in the project, and the server refuses to give a retired
  session's name to a different session, so the hook then takes a fresh name. Two sessions that bring the same name into
  a project at the same moment can still collide.

## What was tried

Checked so far: on 2026-10-26 a Windows 11 PC reached a Linux hub over Tailscale
and passed ten checks: the token is required, a session registers by repository
name and shares the hub clone's project, mail goes both ways, a reply wakes a
waiting session, and the roster shows it waiting and then ended. That run
called the server's HTTP interface from a script. It did not use the
`swarmail` command, the hooks or a real agent session on Windows.

## What works differently from one machine

- The git guard reads the exclusive reservations the hub holds and refuses a commit or push that touches one held by
  another session. If it cannot reach the hub, it says so and the commit goes ahead.
- `swarmail who` shows a remote session's branch and title. A change appears after that session's next edit or session
  start, and a title only once the host has stored one.
- `swarmail who` can't look at processes on another machine. It shows a remote session as "waiting for mail on the
  server" while its wake hook or bridge waits, as ended once the host reported the end, and as liveness unknown the rest
  of the time, for example in the middle of a turn. [Details](#when-a-remote-session-counts-as-alive) are below.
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

### When a remote session counts as alive

- A wait counts only when it began after the session's last end report. The session counts as ended after that report
  until it acts again (sends, reserves, reads its inbox, changes its mail) or waits again.
- The end report carries no clock from the session's machine. One that arrives late, after the same session acted again,
  still marks it ended until it next acts or waits.
- A session registered in several projects reports its end in each. Acting in one does not clear the report in another.
- Presence goes by the provider's session ID and the T3 thread, not by project or host. An end report from an earlier
  registration that shares one of them with a successor can mark the successor ended, or hide its open wait, until the
  successor acts or waits again. This happens with the same session ID in another T3 thread, or the same T3 thread in
  another project.
- A registration with only a provider session ID, linked to a T3 thread by another project's registration, does not see
  that thread's waits.
- Waits are counted by the server process that holds them. A second server on the same database does not see them.
