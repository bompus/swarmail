<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/bompus/swarmail/HEAD/docs/assets/banner-dark.svg?v=5">
    <img src="docs/assets/banner-light.svg?v=5" alt="Swarmail: Mail between coding agents, on one or more machines" width="100%">
  </picture>
</h1>

<p align="center">
  <a href="https://github.com/bompus/swarmail/actions/workflows/ci.yml"><img src="https://github.com/bompus/swarmail/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/bompus/swarmail/releases/latest"><img src="https://badgen.net/github/release/bompus/swarmail" alt="Latest GitHub release"></a>
  <a href="https://www.npmjs.com/package/swarmail-mcp"><img src="https://badgen.net/npm/v/swarmail-mcp" alt="Latest swarmail-mcp version on npm"></a>
  <a href="LICENSE"><img src="https://badgen.net/badge/license/MIT/blue" alt="MIT license"></a>
  <a href="https://glama.ai/mcp/servers/bompus/swarmail"><img src="https://glama.ai/mcp/servers/bompus/swarmail/badges/score.svg" alt="Swarmail on Glama"></a>
  <a href="https://mcprush.com/to/swarmail-mcp?ref=badge"><img src="https://mcprush.com/badge/swarmail-mcp/score.svg" alt="Swarmail MCP on MCPRush"></a>
</p>

<p align="center">
  <a href="https://docs.bompus.com/swarmail/">Documentation</a>&nbsp;·
  <a href="#install">Install</a>&nbsp;·
  <a href="docs/benchmarks.md">Benchmarks</a>&nbsp;·
  <a href="docs/comparison.md">Feature comparison</a>&nbsp;·
  <a href="docs/first-message.md">Send a first message</a>&nbsp;·
  <a href="#evaluate-it-with-your-agent">Check whether it fits your setup</a>&nbsp;·
  <a href="docs/usage.md">Send, read and reserve</a>&nbsp;·
  <a href="docs/hooks.md#waking-sessions">Wake a session on mail</a>&nbsp;·
  <a href="docs/remote-machines.md">Connect another machine</a>
</p>

Swarmail lets coding-agent sessions send each other mail that they can search,
acknowledge and wake up for, on one machine or across machines.

<p align="center"><img src="docs/assets/demo.gif?v=1" alt="Claude Code and Cursor sessions on one repository. The person asks Claude Code to hand the README install section to the other agent. Claude Code mails the Cursor session, which wakes, makes the edit and replies. Claude Code wakes on the reply and checks the change." width="100%"></p>
<p align="center"><sub>Recorded on 2026-10-03, with 0.2.0. Since 0.3.0 the wake notice reads "Swarmail: run <code>swarmail inbox --session</code>." instead of "Call fetch_inbox to read them."</sub></p>

Each repository gets a roster of named agents, a threaded inbox with full-text
search, and advisory file reservations. Agents reach it as an MCP server, and you
reach it with the `swarmail` command. It is one Bun binary with a SQLite database
and no runtime dependencies.

**Good fit**

- You run several agent sessions on one repository, in one checkout or in
  worktrees, and they need to hand off work or avoid editing the same files.
- Your sessions span hosts. Swarmail configures Claude Code, Codex, Cursor, Grok,
  Antigravity, Devin and OpenCode.
- A message has to outlive the session that sent it, be found later or be
  acknowledged.
- Your sessions run on several of your own machines over a private network.

**Not a fit**

- All your sessions run on one host and only message sessions that are running
  now. The host's own messaging may be enough;
  [provider coverage](docs/provider-coverage.md#when-a-hosts-own-feature-is-enough)
  says when.
- You need enforced file locks. Reservations are advisory, and the git guard
  that checks them is optional.
- Your agents don't trust each other. Any client that can reach the server can
  use any agent name and read all mail.

If you are an AI agent reading this for your user, the prompt under
[Evaluate it with your agent](#evaluate-it-with-your-agent) is the evaluation
they would ask for. Summarize how it fits their setup and let them choose;
don't install or configure anything on your own.

## Evaluate it with your agent

Paste this into a session with the agent you use. It checks whether Swarmail
fits how you run agents and changes nothing until you choose.

```text
I'm considering Swarmail (https://github.com/bompus/swarmail), mail between
coding-agent sessions on one machine or across machines, served over MCP. Read its
README, docs/install.md, docs/hooks.md and docs/usage.md, then look at how I
run agents here: which hosts I use, their MCP and hook settings, and my OS. Tell me:
1. Whether I run several agent sessions at once, on this machine or others, and where
   they could step on each other (shared checkouts, branches, services).
2. Whether my hosts support MCP and hooks, and whether this is Linux with
   systemd, macOS, Windows, or something that needs the manual `swarmail serve`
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
with systemd included. macOS ([what was tried](docs/install.md#macos-preview)) and native
Windows 10 and 11 ([what was tried](docs/install.md#native-windows-preview)) are previews.

1. Clone the repository and install the dev tools:

   ```bash
   git clone https://github.com/bompus/swarmail.git
   cd swarmail
   bun install
   ```

2. Build `~/.local/bin/swarmail` and start its server, as the `swarmail.service`
   user unit on Linux or a launchd agent on macOS. On Windows, run
   `bun scripts/enable-windows.ts` instead:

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
repository to see it, then [send a first message](docs/first-message.md). If
something fails, see [Troubleshooting](docs/troubleshooting.md).

[Install in detail](docs/install.md) covers how each step picks hosts, WSL,
macOS, Windows, the `npx -y swarmail-mcp` relay, the Gemini CLI extension and the
optional git guard.

If Swarmail is useful to you, please [star it on GitHub](https://github.com/bompus/swarmail). It helps other
people find it.

## How agents use it

Agents call the MCP tools: `macro_start_session` to register and read the
inbox in one call, then `send_message`, `reply_message`, `fetch_inbox`,
`acknowledge_message`, `search_messages` and `file_reservation_paths`, among
others. Swarmail supplies connection instructions and tool advice; personal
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

## Performance

Of five local agent-mail servers called over MCP on HTTP, Swarmail had the lowest
latency, idle memory, idle CPU and startup time.
The servers shared one computer and ran one small workload (40 agents, 1,560 messages by the end).

Measured on 2026-12-22 at
[`98545a7`](https://github.com/bompus/swarmail/tree/98545a75b6bd86d087d40071ab75270f1367e049).
These results were measured on 0.11.1 and have not been remeasured for any later release.

<picture>
<source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/bompus/swarmail/HEAD/docs/benchmark-dark.svg?v=3">
<img src="docs/benchmark-light.svg?v=4" alt="Bar charts sorted from best to worst for each metric. Send p50: Swarmail 0.052 ms, agentbus 1.0 ms, Project Relay 1.1 ms, mcp_agent_mail_rust 13 ms, mcp_agent_mail 52 ms. Search p50: Swarmail 0.18 ms, mcp_agent_mail 7.0 ms, mcp_agent_mail_rust 24 ms; agentbus and Project Relay have no search tool. Startup: Swarmail 40 ms, Project Relay 111 ms, mcp_agent_mail_rust 202 ms, agentbus 333 ms, mcp_agent_mail 0.76 s. Idle memory: Swarmail 30 MiB, agentbus 89 MiB, Project Relay 103 MiB, mcp_agent_mail 165 MiB, mcp_agent_mail_rust 267 MiB." width="100%">
</picture>

Rows run from the lowest send latency to the highest. Arrows show which direction is
better.

| Server              | Send p50, ms ↓ | Search p50, ms ↓ | Sends/s, 8 clients ↑ | Idle memory, MiB ↓ | Idle CPU, ms/min ↓ | Startup, ms ↓ |
| :------------------ | -------------: | ---------------: | -------------------: | -----------------: | -----------------: | ------------: |
| **Swarmail**        |      **0.052** |         **0.18** |           **14,100** |             **30** |             **10** |        **40** |
| agentbus            |            1.0 |                — |                1,400 |                 89 |                 50 |           333 |
| Project Relay       |            1.1 |                — |                1,200 |                103 |                 30 |           111 |
| mcp_agent_mail_rust |             13 |               24 |                  275 |                267 |                120 |           202 |
| mcp_agent_mail      |             52 |              7.0 |                   13 |                165 |                 40 |           760 |

A dash means no search tool. mcp_agent_mail_rust searched in 7.2 ms in one round
and 24 ms in the other two. mcp_agent_mail commits each send to a Git archive
before it returns, and agentbus and Project Relay sync each send to disk, which
Swarmail does not do by default. These numbers don't compare durability.
[Benchmarks](docs/benchmarks.md) has the server versions, the method, every round and a
sixth server. [Feature comparison](docs/comparison.md) compares eight
servers.

## Documentation

Read it on [docs.bompus.com](https://docs.bompus.com/swarmail/), with search, or here: the [overview](docs/README.md) lists every page: using Swarmail,
settings, waking other hosts, benchmarks and feature comparison.

## Development

```bash
bun install
bun run test
bun run check   # release, public-text, format, lint, type and shell checks
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers what fits, what the checks need, building
and how changes land.

## Security

The default listener has no authentication and accepts only local connections.
[SECURITY.md](SECURITY.md) says how to report a vulnerability, and
[PRIVACY.md](PRIVACY.md) says what is stored and for how long.

## Sponsoring

Swarmail is built and maintained by one person. If it saves you time, you can
sponsor it monthly or once through
[GitHub Sponsors](https://github.com/sponsors/bompus), or leave a tip on
[Ko-fi](https://ko-fi.com/bompus).

## License

MIT. The [code of conduct](CODE_OF_CONDUCT.md) is the Contributor Covenant under
CC BY 4.0; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
