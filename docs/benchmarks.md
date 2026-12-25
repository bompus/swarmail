# Benchmarks

Swarmail compared with five other local agent-mail servers on one machine and
one small workload, measured on 2026-12-22. hyperfine times startup,
[Tinybench](https://github.com/tinylibs/tinybench) times single-client calls and
[oha](https://github.com/hatoo/oha) sends load from eight clients. The driver
measures memory and CPU from `/proc` and checks every server's answers. It is
published in [`bench/comparison`](../bench/comparison/README.md).

The results cover this workload only. They say nothing about durability after a
crash, large archives or production load. Swarmail was measured at
[`98545a7`](https://github.com/bompus/swarmail/tree/98545a75b6bd86d087d40071ab75270f1367e049).
These results were measured on 0.11.1 and have not been remeasured for any
later release.

## Summary

Each cell is the median of three rounds; startup is hyperfine's mean of 20
runs. The multiplier shows how much worse than Swarmail each server did. It is
computed from those medians, and from the hyperfine means for startup. Swarmail
is the first column, and the other servers follow in alphabetical order.

|                                  | **Swarmail** | agentbus           | agent-inbox*       | mcp_agent_mail     | mcp_agent_mail_rust | Project Relay     |
| -------------------------------- | ------------ | ------------------ | ------------------ | ------------------ | ------------------- | ----------------- |
| Startup to healthy (hyperfine) ↓ | 40.2 ms      | 333 ms (8.3×)      | 216 ms (5.4×)      | 760 ms (19×)       | 202 ms (5.0×)       | 111 ms (2.8×)     |
| Ready, timed in-process ↓        | 11.6 ms      | 298 ms (26×)       | 215 ms (19×)       | 750 ms (64×)       | 173 ms (15×)        | 77.8 ms (6.7×)    |
| Idle memory (RSS) ↓              | 30.2 MiB     | 89.1 MiB (3.0×)    | 66.0 MiB (2.2×)    | 165 MiB (5.5×)     | 267 MiB (8.8×)      | 103 MiB (3.4×)    |
| Idle CPU ↓                       | 10 ms/min    | 50 ms/min (5.0×)   | 60 ms/min (6.0×)   | 40 ms/min (4.0×)   | 120 ms/min (12×)    | 30 ms/min (3.0×)  |
| Load 250 seed messages ↓         | 32.3 ms      | 274 ms (8.5×)      | 337 ms (10×)       | 11,299 ms (350×)   | 3,221 ms (100×)     | 380 ms (12×)      |
| Send, p50 ↓                      | 0.052 ms     | 1.04 ms (20×)      | 0.774 ms (15×)     | 52.4 ms (1002×)    | 13.0 ms (248×)      | 1.11 ms (21×)     |
| Fetch inbox, p50 ↓               | 0.080 ms     | 0.817 ms (10×)     | 2.13 ms (26×)      | 15.4 ms (192×)     | 1.93 ms (24×)       | 1.19 ms (15×)     |
| List agents, p50 ↓               | 0.094 ms     | 0.763 ms (8.1×)    | 0.590 ms (6.3×)    | 2.42 ms (26×)      | 1.60 ms (17×)       | 1.17 ms (13×)     |
| Search, p50 ↓                    | 0.183 ms     | no search tool     | 2.41 ms (13×)      | 6.95 ms (38×)      | 24.2 ms (132×)      | no search tool    |
| Send, 8 clients ↑                | 14,084 req/s | 1,444 req/s (9.8×) | 1,959 req/s (7.2×) | 13.0 req/s (1088×) | 275 req/s (51×)     | 1,212 req/s (12×) |
| Fetch inbox, 8 clients ↑         | 18,313 req/s | 1,617 req/s (11×)  | 299 req/s (61×)    | 62.7 req/s (292×)  | 2,791 req/s (6.6×)  | 1,398 req/s (13×) |
| List agents, 8 clients ↑         | 16,066 req/s | 1,725 req/s (9.3×) | 2,503 req/s (6.4×) | 300 req/s (54×)    | 4,376 req/s (3.7×)  | 1,293 req/s (12×) |
| Search, 8 clients ↑              | 6,683 req/s  | no search tool     | 338 req/s (20×)    | 134 req/s (50×)    | 71.2 req/s (94×)    | no search tool    |
| CPU for the timed calls ↓        | 0.420 s      | 2.35 s (5.6×)†     | 8.85 s (21×)       | 133 s (317×)       | 48.3 s (115×)       | 3.35 s (8.0×)†    |
| Peak memory (RSS) ↓              | 66.7 MiB     | 102 MiB (1.5×)     | 121 MiB (1.8×)     | 276 MiB (4.1×)     | 829 MiB (12×)       | 269 MiB (4.0×)    |

\* agent-inbox is only partly comparable. Its inbox pages hold up to 50
messages instead of 20 (it returned 31 in the latency calls), it lists a global
roster that includes its own `admin` and `host` agents, and searches by
substring, so its fetch, list and search do different work.

† The four servers with search make 5,240 timed calls. agentbus and Project
Relay have no search tool and make 3,930, so their CPU multiplier compares
fewer calls with Swarmail's 5,240.

- mcp_agent_mail commits each send to a Git archive before it returns.
  mcp_agent_mail_rust does its archive and index work in the background, after
  the call returns. agentbus, agent-inbox and Project Relay sync every commit to
  disk. Swarmail's default, like mcp_agent_mail's, does not, so its last messages
  can be lost in a power failure. `SWARMAIL_SYNCHRONOUS=full` changes that and
  makes a send take about [three times as long](settings.md). These numbers don't
  compare durability.
- Startup ends at each server's liveness check, which is when it starts
  answering tool calls. mcp_agent_mail_rust passes its separate readiness check
  about 9 s after launch, once a delayed index backfill has run. The driver
  waits for that before it measures anything else, and does not count it as
  startup.
- Idle CPU is counted in 10 ms clock ticks, so its multipliers are coarse.
  Swarmail used 0 to 10 ms in its three idle minutes, and Project Relay 30 ms
  in each.
- mcp_agent_mail_rust searched in 7.22 ms in one round and 24.2 ms in the other
  two. The table shows the median, 24.2 ms. The cause was not investigated.
- Requests per second varied by up to 46% between rounds of the same server
  (mcp_agent_mail_rust search 42.9 to 75.5), so small differences mean little.

## Features

What each local agent-mail server offers, read from its source at the commit
each server name in the first table links to. Swarmail was read on 2026-12-23, for 0.12.0, and the
others on 2026-10-04, so some of those commits are older than the version
benchmarked on this page. agent-inbox was read at `a86647c`;
its repository is no longer public. The benchmark covers all of them except
Agent Wire and Durebak. Each table lists Swarmail first, then the
other servers in alphabetical order.

### Running it

| Server                                                                                                                        | Runtime                       | Agents connect over                                                  | Server process                 | Platforms                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------- |
| **Swarmail** ([`74e06ca`](https://github.com/bompus/swarmail/tree/74e06ca859c5af15c3b29e03bf805203360fdda5))                  | One compiled Bun binary       | MCP over HTTP, or stdio through `swarmail-mcp`                       | Required (user service)        | Linux with systemd, including WSL 2; macOS and Windows previews |
| [agentbus](https://github.com/oznotes/AgentCommBus/tree/225a57c91180421bf2d698328a57f488f18bd820)                             | Python 3.11+                  | MCP over HTTP, a stdio shim, or REST                                 | Required                       | Not stated; no OS-specific code                                 |
| agent-inbox                                                                                                                   | Python 3.14+                  | A stdio MCP client per agent that calls the hub's HTTP API           | Required (hub)                 | Any; declared OS independent                                    |
| [Agent Wire](https://github.com/kevinmanase/agent-wire/tree/ce9f1f282d9cb07fecd5ebe6767ac7f6ba446330)                         | Python 3.11+                  | A stdio MCP server per agent, talking to a broker over a Unix socket | Required (broker)              | Linux; macOS not verified                                       |
| [Durebak](https://github.com/ggujunhi247/durebak/tree/d0f1f520160d551b3ec218056f50355f26abbe24)                               | Node 24+                      | A stdio MCP bridge to a loopback HTTP server                         | Required                       | Linux, macOS                                                    |
| [mcp_agent_mail](https://github.com/Dicklesworthstone/mcp_agent_mail/tree/3fad5ec672869f81d2ca0a4c525dde004ac96f45)           | Python 3.12+, 32 dependencies | MCP over HTTP or stdio                                               | Optional; its hooks expect one | Linux, macOS                                                    |
| [mcp_agent_mail_rust](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/tree/21a25c2bcfd20c9b31bcb109c294d17411eb5ba1) | Rust, prebuilt binaries       | MCP over stdio or HTTP                                               | Optional                       | Linux, macOS, Windows                                           |
| [Project Relay](https://github.com/MuhammadFarhantahirvoltic/project-relay/tree/36d9a0765e4469f667c2e09fafe745166493fa86)     | Node 22.13+                   | MCP over stdio on a shared SQLite file, or HTTP                      | Optional                       | Linux, macOS (CI)                                               |

### Storage and licence

| Server              | Storage                                   | Search                        | Roster                             | Licence                            |
| ------------------- | ----------------------------------------- | ----------------------------- | ---------------------------------- | ---------------------------------- |
| **Swarmail**        | SQLite, FTS5 index                        | Full text (FTS5)              | Per repository; worktrees share it | MIT                                |
| agentbus            | SQLite                                    | None                          | One per server                     | MIT                                |
| agent-inbox         | SQLite                                    | Substring, at most 25 results | One per hub                        | GPL-3.0-or-later                   |
| Agent Wire          | SQLite                                    | None                          | One per OS user                    | AGPL-3.0-only                      |
| Durebak             | SQLite                                    | None                          | Per workspace                      | Apache-2.0                         |
| mcp_agent_mail      | SQLite, FTS5 index, Git archive           | Full text (FTS5)              | Per project path                   | MIT with an OpenAI/Anthropic rider |
| mcp_agent_mail_rust | FrankenSQLite, Tantivy index, Git archive | Full text (Tantivy)           | Per project path                   | MIT with an OpenAI/Anthropic rider |
| Project Relay       | SQLite                                    | None                          | Per project                        | MIT                                |

### Messages

| Server              | Sender identity                                                              | Threads and receipts                                             | Broadcast              |
| ------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------- |
| **Swarmail**        | Agent name in each call, not checked; other machines need a bearer token     | Threads; read, acknowledged and delivery receipts                | No; cc and bcc         |
| agentbus            | A header or argument, not checked                                            | No threads; reading moves a cursor                               | Yes                    |
| agent-inbox         | A header, trusted unless tokens are turned on                                | Threads; read state                                              | To everyone or a group |
| Agent Wire          | A bearer handle per session                                                  | Replies; acknowledged                                            | No                     |
| Durebak             | A bearer token per session                                                   | Replies and request threads; leased receive with acknowledgement | No                     |
| mcp_agent_mail      | Agent name plus that agent's token or a session bound to it                  | Threads; read and acknowledged                                   | Yes                    |
| mcp_agent_mail_rust | Agent name; a token is optional, and unverified sends are allowed by default | Threads; read, acknowledged and delivery receipts                | Rejected               |
| Project Relay       | A bearer token per agent                                                     | Replies; acknowledged per recipient                              | Yes                    |

### Working with it

| Server              | File reservations                                 | Wakes an idle session                                                  | For people         | MCP tools          |
| ------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- | ------------------ | ------------------ |
| **Swarmail**        | Advisory, with a git guard                        | Claude Code and Cursor                                                 | CLI                | 23                 |
| agentbus            | None                                              | No; an agent waits in `recv` for up to 600 s                           | CLI, web dashboard | 5                  |
| agent-inbox         | None                                              | Claude Code (opt-in hook), opencode, omp                               | CLI, web console   | 17                 |
| Agent Wire          | None                                              | Delivers into running Claude Code and Codex sessions                   | CLI                | 7                  |
| Durebak             | None                                              | No                                                                     | CLI                | 39                 |
| mcp_agent_mail      | Advisory, with a git guard that is off by default | No; Claude Code, Codex and Factory hooks check the inbox during a turn | CLI, web UI        | 50 (42 by default) |
| mcp_agent_mail_rust | Advisory, with a git guard                        | No; Claude Code hooks check the inbox during a turn                    | CLI, web UI, TUI   | 45                 |
| Project Relay       | Advisory leases                                   | No; an inbox read waits for up to 25 s                                 | CLI                | 17                 |

Agent Channel is not listed because its server is a hosted service at
channel.amkentech.com. Only its client is published, as
[agent-channel-client](https://github.com/amkentech/agent-channel-client).

## Servers

Each server is the newest stable release on the day of the run. agentbus
publishes no releases, so it is the tip of its main branch. Swarmail is first,
and the other servers follow in alphabetical order.

| Server                                                                                                                        | Version                                                                                                                        | Storage                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| **Swarmail**                                                                                                                  | 0.11.1, [`98545a7`](https://github.com/bompus/swarmail/tree/98545a75b6bd86d087d40071ab75270f1367e049), compiled with Bun 1.5.0 | SQLite with FTS5 search                  |
| [agentbus](https://github.com/oznotes/AgentCommBus/tree/225a57c91180421bf2d698328a57f488f18bd820)                             | `225a57c` (package 0.1.0), Python 3.14.4, MCP over HTTP                                                                        | SQLite                                   |
| [agent-inbox](https://pypi.org/project/agent-inbox/1.8.2/)                                                                    | 1.8.2 from PyPI, Python 3.14.4, direct HTTP interface                                                                          | SQLite                                   |
| [mcp_agent_mail](https://github.com/Dicklesworthstone/mcp_agent_mail/tree/0c5ee1f9832d765cdd3bb38357490d58e8310297)           | 0.3.5 (`0c5ee1f`), locked dependencies, Python 3.14.4                                                                          | SQLite with FTS5, plus a Git archive     |
| [mcp_agent_mail_rust](https://github.com/Dicklesworthstone/mcp_agent_mail_rust/tree/6eca1c4dfeb9b1eedb2ff3ebb06faef23018342c) | 0.3.41 (`6eca1c4`), the published Linux binary                                                                                 | FrankenSQLite, Tantivy and a Git archive |
| [Project Relay](https://github.com/MuhammadFarhantahirvoltic/project-relay/tree/36d9a0765e4469f667c2e09fafe745166493fa86)     | 0.3.1 (`36d9a07`), Node 26.15.1, MCP over HTTP                                                                                 | SQLite                                   |

The Swarmail binary also carried commands for waking sessions, which the
benchmark does not run.

Swarmail ran with `SWARMAIL_RETIRE_DAYS=0`, which turns off a cleanup that has
nothing to remove here, and mcp_agent_mail_rust with `--no-auth`. mcp_agent_mail
and Project Relay check a token on each call.

agentbus and Project Relay needed small adaptations to do the same work as the
others:

- agentbus caps each sender at 60 sends a minute, which would refuse the
  measured sends. Its command line has no option for the cap, so the launcher
  raises the default before starting the server. Its `recv` returns every
  message after a sequence number and stores a read cursor, so its fetch asks
  for the newest 20 and includes a write.
- Project Relay issues one bearer credential per agent when a project is set
  up. The project and its 40 agents are set up before the server starts,
  outside every timed stage. Its MCP endpoint keeps no sessions. Its fetch
  asks for the newest 20 messages with acknowledged ones included, and the
  load clients stay under its limit of 16 requests in flight per credential.

## Workload

One project with 40 agents. Each server starts on empty storage, loads the same
250 seed messages, and must answer with 40 agents listed, 25 search hits and a
20-message inbox page before anything is timed. The timed operations are:

- **Send.** One message to one recipient.
- **Fetch inbox.** One agent's newest 20 messages.
- **List agents.** The project's roster.
- **Search.** A full-text query with 25 hits. agentbus and Project Relay have
  no search tool, so they run the other three.

By the end each store holds 1,560 messages: the 250 seed messages, 310 from
the latency stage and 1,000 from the load stage. The driver counts them after
shutdown.

## Startup: hyperfine

hyperfine 2.0.0, `-N --warmup 3 --runs 20`. Each run starts a server on empty
storage (Project Relay's already holds its project and agents), waits for its
health check, kills it and waits until its port is free. The `wrapper only` row
loads the same wrapper and exits without a server. Every other row also
includes that cost, the client's first request and stopping the server, which
"Ready, timed in-process" in the summary leaves out. Times are in milliseconds.

| Server              | Mean  | Standard deviation | Range          |
| ------------------- | ----- | ------------------ | -------------- |
| wrapper only        | 4.6   | 0.2                | 4.3 to 5.1     |
| **Swarmail**        | 40.2  | 0.6                | 39.1 to 41.8   |
| mcp_agent_mail_rust | 201.7 | 4.2                | 195.5 to 209.9 |
| mcp_agent_mail      | 760.2 | 12.6               | 747.0 to 801.1 |
| agent-inbox         | 216.4 | 3.7                | 209.0 to 223.4 |
| agentbus            | 333.4 | 5.2                | 323.2 to 342.3 |
| Project Relay       | 111.1 | 2.7                | 107.3 to 117.3 |

## Latency: Tinybench

Tinybench 6.2.5 in each server's own measurement process, one sequential
client: ten warmup calls, then exactly 300 calls of each operation. The summary
uses the median of a server's three rounds. These tables show the lowest and
highest round, in milliseconds.

Half of the calls finished within this time (p50):

| Server              | Send           | Fetch inbox    | List agents    | Search         |
| ------------------- | -------------- | -------------- | -------------- | -------------- |
| **Swarmail**        | 0.051 to 0.052 | 0.067 to 0.081 | 0.085 to 0.098 | 0.182 to 0.258 |
| agentbus            | 1.02 to 1.06   | 0.767 to 0.841 | 0.751 to 0.766 | no search tool |
| agent-inbox         | 0.711 to 1.02  | 2.05 to 2.47   | 0.520 to 0.751 | 1.80 to 2.46   |
| mcp_agent_mail      | 51.2 to 54.3   | 15.3 to 16.1   | 2.27 to 2.43   | 6.85 to 7.23   |
| mcp_agent_mail_rust | 11.9 to 20.5   | 1.90 to 2.03   | 1.50 to 1.66   | 7.22 to 24.2   |
| Project Relay       | 1.04 to 1.11   | 1.18 to 1.23   | 1.16 to 1.28   | no search tool |

99 of 100 calls finished within this time (p99):

| Server              | Send          | Fetch inbox    | List agents    | Search         |
| ------------------- | ------------- | -------------- | -------------- | -------------- |
| **Swarmail**        | 0.967 to 1.00 | 0.158 to 0.399 | 0.309 to 0.431 | 0.527 to 0.713 |
| agentbus            | 1.94 to 2.09  | 1.18 to 1.26   | 1.12 to 1.13   | no search tool |
| agent-inbox         | 1.35 to 2.01  | 3.84 to 4.09   | 1.21 to 2.08   | 3.54 to 3.78   |
| mcp_agent_mail      | 73.5 to 75.0  | 32.3 to 33.0   | 3.88 to 4.29   | 8.41 to 9.31   |
| mcp_agent_mail_rust | 17.0 to 26.0  | 3.08 to 3.12   | 2.67 to 2.83   | 10.2 to 27.7   |
| Project Relay       | 2.17 to 2.31  | 1.98 to 2.19   | 1.85 to 2.21   | no search tool |

## Load: oha

oha 1.16.0 sends 1,000 requests of each operation from eight oha processes at
once, each with one connection (125 requests each) and, on servers that issue
MCP sessions, its own session.
mcp_agent_mail serves one request at a time per MCP session and leaves the
rest waiting, so the clients cannot share one session. Requests per second is
1,000 divided by the elapsed time of the slowest process.

That overstates fast servers, because the eight processes do not start at the
same instant. Counted from the first launch to the last exit, which also
includes starting the processes, Swarmail's medians are 11,500 sends, 14,100
fetches, 12,100 lists and 6,110 searches per second. The other servers' fall by
9% or less, and no server changes place.

The driver rejects a run unless every response is a 200, has no error and, for
the three reads, has the same byte count as one verified response. It counts
the stored messages after the sends.

Lowest and highest round, in requests per second:

| Server              | Send             | Fetch inbox      | List agents      | Search         |
| ------------------- | ---------------- | ---------------- | ---------------- | -------------- |
| **Swarmail**        | 13,126 to 14,155 | 18,002 to 19,219 | 15,118 to 16,398 | 6,556 to 7,622 |
| agentbus            | 1,394 to 1,467   | 1,575 to 1,671   | 1,713 to 1,760   | no search tool |
| agent-inbox         | 1,836 to 1,964   | 297 to 301       | 2,443 to 2,517   | 332 to 340     |
| mcp_agent_mail      | 12.9 to 13.1     | 62.7 to 62.7     | 296 to 301       | 133 to 134     |
| mcp_agent_mail_rust | 274 to 279       | 2,690 to 2,876   | 4,332 to 4,424   | 42.9 to 75.5   |
| Project Relay       | 928 to 1,240     | 1,370 to 1,410   | 1,151 to 1,306   | no search tool |

Reads are loaded before sends, so every server's fetch, list and search see the
same store.

## Memory and CPU

The driver reads RSS and CPU ticks for the server's whole process tree from
`/proc`.

- **Idle memory.** RSS ten seconds after the server reports healthy, or ready
  for the two servers with a separate readiness check.
- **Idle CPU.** CPU time over the following minute with no requests.
- **CPU for the timed calls.** The server's CPU time across the latency stage
  (1,240 calls including warmups) and the load stage (4,000 requests); 930 and
  3,000 for the two servers without search.
- **Peak memory.** The RSS high-water mark over the whole run.

## Setup

Linux on an Intel Core Ultra 7 270K Plus (24 CPUs) and Bun 1.5.0. One
server ran at a time, under a 6 GiB memory cap that also covered the driver. The
server and the driver were pinned to the eight fast cores, and the oha processes
to the other sixteen. The six servers alternated across three rounds, with the
order reversed in the second.

Other work ran on the machine, so every round was checked against limits fixed
before the run. A round was thrown away and repeated when other processes used
more than four cores on average, over the whole round or during the calls, or
when they stalled memory or disk. That happened six times.

Swarmail also ran a second time in every round, to show how far two runs of the
same server differ. The medians of the two sets differ by 6% or less for
single-client p50 sends, fetches and lists, and for requests per second. They
differ more for single-client search (0.183 and 0.254 ms) and for loading the
seed messages (32 and 62 ms). Every lead Swarmail has on this page is wider
than that difference, and its slowest round beat every other server's fastest.

[`comparison-rounds.json`](../bench/results/comparison-rounds.json) has every
round's figures, and [the driver's README](../bench/comparison/README.md) says
how to repeat the run.

The figures measured on 2026-10-04 came from another computer, so the two sets
do not show how much any server changed.
