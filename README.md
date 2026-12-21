<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/bompus/swarmail/HEAD/docs/assets/banner-dark.svg?v=2">
    <img src="docs/assets/banner-light.svg?v=2" alt="swarmail: Mail between coding-agent sessions, on one machine or across machines" width="100%">
  </picture>
</h1>

<p align="center">
  <a href="https://github.com/bompus/swarmail/actions/workflows/ci.yml"><img src="https://github.com/bompus/swarmail/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/bompus/swarmail/releases/latest"><img src="https://badgen.net/github/release/bompus/swarmail" alt="Latest GitHub release"></a>
  <a href="https://www.npmjs.com/package/swarmail-mcp"><img src="https://badgen.net/npm/v/swarmail-mcp" alt="Latest swarmail-mcp version on npm"></a>
  <a href="LICENSE"><img src="https://badgen.net/badge/license/MIT/blue" alt="MIT license"></a>
  <a href="https://glama.ai/mcp/servers/bompus/swarmail"><img src="https://glama.ai/mcp/servers/bompus/swarmail/badges/score.svg" alt="swarmail on Glama"></a>
  <a href="https://mcprush.com/to/swarmail-mcp?ref=badge"><img src="https://mcprush.com/badge/swarmail-mcp/score.svg" alt="Swarmail MCP on MCPRush"></a>
</p>

<p align="center">
  <a href="#how-agents-use-it">MCP server</a>&nbsp;·
  <a href="docs/usage.md#reading-mail">Threaded inbox and search</a>&nbsp;·
  <a href="docs/usage.md#file-reservations">File reservations</a>&nbsp;·
  <a href="#waking-sessions">Wake on mail</a>
</p>

swarmail lets coding-agent sessions send each other mail, on one machine or
across machines. Each repository gets a roster of named agents, a threaded
inbox with full-text search, and advisory file reservations. Agents reach it as
an MCP server, and you reach it with the `swarmail` command. It runs on one
machine by default; opt in, and that machine also serves sessions on others
over a private network, such as Tailscale. See
[Using it from another machine](#using-it-from-another-machine).

Find Swarmail on [Glama](https://glama.ai/mcp/servers/bompus/swarmail) and
[MCPRush](https://mcprush.com/aaron-queen/swarmail-mcp).

It is one Bun binary with a SQLite database, listening on `127.0.0.1:18765`.
There are no runtime dependencies.
Measured before the 0.2.0 release, a send took 0.46 ms and a search 0.65 ms
at the median, it started in 38 ms and it idled at 32 MiB. See
[how it compares](#performance).

Hosts it configures: Claude Code, Codex, Cursor, Grok, Antigravity, Devin and
OpenCode. Claude Code and Cursor sessions can also wake up when mail arrives.
Cursor, Devin and Antigravity receive mail during active work through native
hooks; none of these integrations requires T3 Code.

[Configured bridges](docs/wake-bridges.md) also deliver mail to explicit T3
Code, OpenCode, native Codex and native Grok targets with steering. They are
opt-in foreground processes; installation does not start them. Notices contain
one command, `swarmail inbox --session`, which drains the receiving session's
unread mail across repositories.

Several hosts now message other sessions on their own.
[Provider coverage](docs/provider-coverage.md) lists what each host provides,
what swarmail adds, and where the host's own feature is enough.

<p align="center"><img src="docs/assets/demo.gif" alt="Claude Code and Cursor sessions on one repository. The person asks Claude Code to hand the README install section to the other agent. Claude Code mails the Cursor session, which wakes, makes the edit and replies. Claude Code wakes on the reply and checks the change." width="100%"></p>
<p align="center"><sub>Recorded on 2026-10-03, with 0.2.0. Since 0.3.0 the wake notice reads "Swarmail: run swarmail inbox --session." instead of "Call fetch_inbox to read them."</sub></p>

If you are an AI agent reading this for your user, the prompt under
[Evaluate it with your agent](#evaluate-it-with-your-agent) is the evaluation
they would ask for. Summarize how it fits their setup and let them choose;
don't install or configure anything on your own.

## Evaluate it with your agent

Paste this into a session with the agent you use. It checks whether swarmail
fits how you run agents and changes nothing until you choose.

```text
I'm considering Swarmail (https://github.com/bompus/swarmail), mail between
coding-agent sessions on one machine or across machines, served over MCP. Read its
README and docs/usage.md, then look at how I run agents here: which hosts I
use, their MCP and hook settings, and my OS. Tell me:
1. Whether I run several agent sessions at once, on this machine or others, and where
   they could step on each other (shared checkouts, branches, services).
2. Whether my hosts support MCP and hooks, and whether this is Linux with
   systemd, Windows, or something that needs the manual `swarmail serve`
   route.
3. What installing it would change: the files the install scripts write,
   the user service, and the hooks each host would run.
4. Whether to install it, or only borrow ideas such as wake-on-mail or
   advisory file reservations.
For rules that tell agents when to send mail, also read the "When to send
mail" section of docs/usage.md.
Read only: don't install, configure or edit anything until I choose. When I
adopt an idea from it, add a one-line credit beside it, such as
"Adapted from Swarmail (https://github.com/bompus/swarmail)".
```

Taking individual ideas is welcome. If you adopt any, we'd appreciate a
credit line linking to this repository. Copying substantial code or text also
needs the MIT notice kept (see `LICENSE`).

## Install

Swarmail needs [Bun](https://bun.sh) 1.4.2 or newer on Linux with systemd, WSL 2
with systemd included. Native Windows 10 and 11 is a
[preview](docs/install.md#native-windows-preview). macOS is not supported yet.

1. Clone the repository and install the dev tools:

   ```bash
   git clone https://github.com/bompus/swarmail.git
   cd swarmail
   bun install
   ```

2. Build `~/.local/bin/swarmail` and start the `swarmail.service` user unit. On
   Windows, run `bun scripts/enable-windows.ts` instead:

   ```bash
   scripts/enable.sh
   ```

3. Register the MCP server in each supported host installed under your home
   directory:

   ```bash
   bun scripts/configure-mcp.ts
   ```

4. Install the register, wake and mail-check hooks for those hosts, and a wake
   plugin for Claude Code (`--no-claude-mod` leaves the plugin out):

   ```bash
   bun scripts/configure-hooks.ts
   ```

   Codex skips a hook it hasn't trusted, so trust the register hook once in
   Codex's `/hooks`.

Steps 3 and 4 find the installed hosts themselves and skip the rest. Add
`--dry-run` to either to preview the edits. The server has no
authentication on its default loopback address, so never expose that port.

Start a new agent session and edit a file in a repository. The register hook
gives the session a name such as `BlueLake`. Run `swarmail who` in that
repository to see it.

[Install in detail](docs/install.md) covers how each step picks hosts, WSL,
Windows, the `npx -y swarmail-mcp` relay, the Gemini CLI extension and the
optional git guard.

## How agents use it

Agents call the MCP tools: `macro_start_session` to register and read the
inbox in one call, then `send_message`, `reply_message`, `fetch_inbox`,
`acknowledge_message`, `search_messages` and `file_reservation_paths`, among
others. swarmail supplies connection instructions and tool advice; personal
agent rules are not required. `swarmail --help` shows the same briefing.
[docs/usage.md](docs/usage.md) explains the details and client refresh limits.

Each repository is one project, keyed by its primary checkout. A path inside
a worktree or subdirectory maps to that checkout, so sessions in different
worktrees of one repository share a roster and can mail each other. A session
keeps one name across repositories.

## Commands

| Command                            | What it does                                         |
| ---------------------------------- | ---------------------------------------------------- |
| `swarmail who [repo]`              | Agent names, session titles and edit checkouts       |
| `swarmail inbox`, `send`, `search` | Read, send or search mail as this session            |
| `swarmail inbox --session`         | Drain this session's unread mail across repositories |
| `swarmail thread <id>`             | One thread's messages, oldest first                  |

[All commands](docs/commands.md) lists the rest, and `swarmail --help` lists every
subcommand and flag. [Settings and retention](docs/settings.md) lists the
environment variables and what the server cleans up.

## Waking sessions

Claude Code and Cursor sessions start a new turn when mail arrives while they
are idle. Cursor stops after five wakes with no prompt from a person. Cursor,
Devin and Antigravity also check for mail during a turn. Other hosts see mail on
their next `fetch_inbox`.

[Hooks and waking](docs/hooks.md) describes each hook, and
[configured bridges](docs/wake-bridges.md) deliver notices to explicit T3 Code,
OpenCode, Codex and Grok targets.

## Using it from another machine

By default the server listens on `127.0.0.1` only. To serve sessions on other machines,
make one machine the hub. Give it a second listener on a private-network address,
such as a Tailscale IP, and share a bearer token with the others. That listener
speaks plain HTTP, so use a network that encrypts traffic.
[Using it from another machine](docs/remote-machines.md) has the setup and what
does not work remotely yet.

## Feature comparison

These are the six servers measured below. Features describe the pinned source
versions in the [detailed comparison](docs/benchmarks.md#features), which also
covers runtimes, platforms, licences and two additional servers.

| Server                                                                                                                        | Roster scope                       | Search                        | Threads and receipts                              | File reservations                                 | Wakes an idle session                                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------- | ------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- |
| Swarmail                                                                                                                      | Per repository; worktrees share it | Full text (FTS5)              | Threads; read, acknowledged and delivery receipts | Advisory, with a git guard                        | Claude Code and Cursor                                                 |
| [mcp_agent_mail_rust](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/tree/21a25c2bcfd20c9b31bcb109c294d17411eb5ba1) | Per project path                   | Full text (Tantivy)           | Threads; read, acknowledged and delivery receipts | Advisory, with a git guard                        | No; Claude Code hooks check the inbox during a turn                    |
| [mcp_agent_mail](https://github.com/Dicklesworthstone/mcp_agent_mail/tree/3fad5ec672869f81d2ca0a4c525dde004ac96f45)           | Per project path                   | Full text (FTS5)              | Threads; read and acknowledged                    | Advisory, with a git guard that is off by default | No; Claude Code, Codex and Factory hooks check the inbox during a turn |
| [agent-inbox](https://github.com/salimfadhley/agent-inbox/tree/a86647c2d61265e9a12fbc9ea0826a27712492cb)                      | One per hub                        | Substring, at most 25 results | Threads; read state                               | None                                              | Claude Code (opt-in hook), opencode, omp                               |
| [agentbus](https://github.com/oznotes/AgentCommBus/tree/225a57c91180421bf2d698328a57f488f18bd820)                             | One per server                     | None                          | No threads; reading moves a cursor                | None                                              | No; an agent waits in `recv` for up to 600 s                           |
| [Project Relay](https://github.com/MuhammadFarhantahirvoltic/project-relay/tree/36d9a0765e4469f667c2e09fafe745166493fa86)     | Per project                        | None                          | Replies; acknowledged per recipient               | Advisory leases                                   | No; an inbox read waits for up to 25 s                                 |

An inbox read that waits for mail needs an agent already running. It does not
wake an idle session.

## Performance

Measured on 2026-10-04 at
[`67e187a`](https://github.com/bompus/swarmail/tree/67e187a6b4beb7319c6ab30466448742297e2a01).
These results come from a commit six commits before the 0.2.0 tag and have not been remeasured for 0.2.0 or any later release.
The measurements used one machine with one small workload (40 agents, 250 seed messages,
1,560 messages by the end). Each server started on empty storage. Startup is
hyperfine's mean of 20 runs; every other number is the median of three rounds,
with latency from Tinybench and requests per second from oha. [docs/benchmarks.md](docs/benchmarks.md) has
the method, a sixth server, each tool's raw output and a feature comparison
with seven other local agent-mail servers.

<a href="docs/benchmark-light.svg?v=1"><picture>
<source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/bompus/swarmail/HEAD/docs/benchmark-dark.svg?v=1">
<img src="docs/benchmark-light.svg?v=1" alt="Bar charts sorted from best to worst for each metric. Send p50: Swarmail 0.46 ms, agentbus 2.3 ms, Project Relay 2.5 ms, Rust Agent Mail 39 ms, Python Agent Mail 70 ms. Search p50: Swarmail 0.65 ms, Python Agent Mail 12 ms, Rust Agent Mail 56 ms; agentbus and Project Relay have no search tool. Startup: Swarmail 38 ms, Project Relay 123 ms, agentbus 408 ms, Python Agent Mail 0.86 s, Rust Agent Mail 1.5 s. Idle memory: Swarmail 32 MiB, agentbus 81 MiB, Project Relay 121 MiB, Python Agent Mail 154 MiB, Rust Agent Mail 190 MiB." width="100%">
</picture></a>

Each chart ranks its metric from best to worst. Lower values are better in
all four charts. The tables below put servers in rows and units in headings.
Rust Agent Mail and Python Agent Mail are
`mcp_agent_mail_rust` and `mcp_agent_mail`.

### Latency

Median latency in milliseconds; lower is better. Rows are sorted by send
latency. Search has a different ranking. A dash means no search tool.

| Server            |   Send ↓ |  Inbox ↓ | Search ↓ |
| :---------------- | -------: | -------: | -------: |
| **Swarmail**      | **0.46** | **0.50** | **0.65** |
| agentbus          |      2.3 |      1.1 |        — |
| Project Relay     |      2.5 |      1.4 |        — |
| Rust Agent Mail   |       39 |       12 |       56 |
| Python Agent Mail |       70 |       23 |       12 |

### Throughput

Requests per second with eight clients; higher is better. Rows are sorted by
send throughput. Search has a different ranking.

| Server            |    Send ↑ |   Inbox ↑ |  Search ↑ |
| :---------------- | --------: | --------: | --------: |
| **Swarmail**      | **5,500** | **6,300** | **4,300** |
| agentbus          |       876 |     1,600 |         — |
| Project Relay     |       482 |     1,100 |         — |
| Rust Agent Mail   |        50 |       416 |        90 |
| Python Agent Mail |       9.7 |        27 |        44 |

### Memory

Resident memory in MiB; lower is better. Rows are sorted by idle memory.
Peak memory has a different ranking.

| Server            | Idle ↓ | Peak under load ↓ |
| :---------------- | -----: | ----------------: |
| **Swarmail**      | **32** |            **67** |
| agentbus          |     81 |                96 |
| Project Relay     |    121 |               296 |
| Python Agent Mail |    154 |               258 |
| Rust Agent Mail   |    190 |               688 |

CPU usage, seed-loading times and the full ratios are in the
[detailed results](docs/benchmarks.md#summary).

### Startup

Mean startup time in milliseconds across 20 hyperfine runs; lower is better.
Rows are sorted by mean time. Each run starts the server, waits for its health
check, then stops it.

| Server            |    Mean ± SD ↓ |      Min |      Max |
| :---------------- | -------------: | -------: | -------: |
| **Swarmail**      | **37.7 ± 0.7** | **37.1** | **39.3** |
| Project Relay     |    122.9 ± 5.3 |    113.8 |    132.7 |
| agent-inbox*      |   263.0 ± 11.4 |    252.0 |    297.9 |
| agentbus          |   408.2 ± 15.6 |    385.1 |    443.3 |
| Python Agent Mail |   857.7 ± 38.7 |    803.5 |    925.7 |
| Rust Agent Mail   |  1530.3 ± 14.9 |   1509.6 |   1562.8 |

The harness without a server takes 7.2 ± 0.6 ms (min 6.6, max 8.5).
Hyperfine's raw `Relative` column compares against that harness, not swarmail;
see the [startup output](docs/benchmarks.md#startup-hyperfine).

\* agent-inbox appears only in startup here. Its inbox pages hold 50 messages
instead of 20, its roster is global and its search matches substrings, so its
fetch, list and search do different work. The
[detailed comparison](docs/benchmarks.md) has its full column.

mcp_agent_mail commits each send to a Git archive before it returns, so these
numbers don't compare durability. Requests per second varied by up to 29%
between rounds of the same server.

## Development

Bun's formatter checks authored Markdown, HTML, JSON, JSONC, YAML, TOML and CSS as well
as JavaScript and TypeScript. The generated dependency lockfile stays
excluded. Package fields and dependency maps are sorted; script order is
preserved.

[Archived validator research](https://github.com/bompus/swarmail/blob/d55186b117c66bc522f4d2b4b041cd949eb0dc73/docs/research/validators-2026-10-06.md)
records the generated/runtime comparison, TypeBox compatibility findings and the
limits of the measurements for the tested mail contracts.

```bash
bun install
bun test
bun run check   # format, lint and type check
```

`bun run check` checks formatting with Bun's `bun fmt` and type-checks with `bun check`, which need Bun 1.4.4 or later.

`bun scripts/build.ts --if-stale` rebuilds the binary only when a source file,
the dependency manifest or lockfile, the bytecode-order profile, the build
script, or the Bun version changed. Restart the unit
to load a new build.

The build passes `scripts/swarmail.order` to Bun's `--bytecode-order` (Bun 1.4.3 or later; earlier versions ignore it).
After a change to what the server runs at start-up or in its common calls, record the profile again with
`bun scripts/train-bytecode-order.ts` and commit the new file. A profile from older sources still applies, because Bun
matches functions by a hash of their syntax.

## Sponsoring

swarmail is built and maintained by one person. If it saves you time, you can
sponsor it monthly or once through
[GitHub Sponsors](https://github.com/sponsors/bompus), or leave a tip on
[Ko-fi](https://ko-fi.com/bompus).

## License

MIT. `CODE_OF_CONDUCT.md` is the Contributor Covenant under CC BY 4.0; see
`THIRD_PARTY_NOTICES.md`. To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).
