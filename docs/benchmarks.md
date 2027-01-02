# Benchmarks

Swarmail compared with five other local agent-mail servers on one machine and
one small workload, measured on 2027-01-02. hyperfine times startup,
[Tinybench](https://github.com/tinylibs/tinybench) times single-client calls and
[oha](https://github.com/hatoo/oha) sends load from eight clients. The driver
measures memory and CPU from `/proc` and checks every server's answers. It is
published in [`bench/comparison`](../bench/comparison/README.md).

The results cover this workload only. They say nothing about durability after a
crash, large archives or production load. Swarmail was measured at
[`80d6229`](https://github.com/bompus/swarmail/tree/80d6229e65de6a76db732d587eeb87a71a88d08e).
These results were measured on 0.12.1.

## Summary

Each cell is the median of three rounds; startup is hyperfine's mean of 20
runs. The multiplier shows how much worse than Swarmail each server did. It is
computed from those medians, and from the hyperfine means for startup. Swarmail
is the first column, and the other servers follow in alphabetical order.

|                                  | **Swarmail** | agentbus           | agent-inbox*       | mcp_agent_mail     | mcp_agent_mail_rust | Project Relay     |
| -------------------------------- | ------------ | ------------------ | ------------------ | ------------------ | ------------------- | ----------------- |
| Startup to healthy (hyperfine) ↓ | 28.3 ms      | 318 ms (11×)       | 205 ms (7.2×)      | 755 ms (27×)       | 187 ms (6.6×)       | 99.7 ms (3.5×)    |
| Ready, timed in-process ↓        | 11.2 ms      | 304 ms (27×)       | 186 ms (17×)       | 739 ms (66×)       | 446 ms (40×)        | 77.8 ms (6.9×)    |
| Idle memory (RSS) ↓              | 29.5 MiB     | 86.1 MiB (2.9×)    | 63.8 MiB (2.2×)    | 165 MiB (5.6×)     | 182 MiB (6.2×)      | 103 MiB (3.5×)    |
| Idle CPU ↓                       | 10 ms/min    | 50 ms/min (5.0×)   | 50 ms/min (5.0×)   | 50 ms/min (5.0×)   | 120 ms/min (12×)    | 30 ms/min (3.0×)  |
| Load 250 seed messages ↓         | 34.9 ms      | 277 ms (7.9×)      | 265 ms (7.6×)      | 11,727 ms (336×)   | 3,432 ms (98×)      | 373 ms (11×)      |
| Send, p50 ↓                      | 0.058 ms     | 1.02 ms (18×)      | 0.687 ms (12×)     | 55.5 ms (958×)     | 13.9 ms (239×)      | 1.10 ms (19×)     |
| Fetch inbox, p50 ↓               | 0.070 ms     | 0.797 ms (11×)     | 2.13 ms (31×)      | 16.0 ms (229×)     | 1.87 ms (27×)       | 1.20 ms (17×)     |
| List agents, p50 ↓               | 0.090 ms     | 0.680 ms (7.5×)    | 0.498 ms (5.5×)    | 2.45 ms (27×)      | 1.38 ms (15×)       | 1.21 ms (13×)     |
| Search, p50 ↓                    | 0.206 ms     | no search tool     | 2.02 ms (9.8×)     | 7.19 ms (35×)      | 6.86 ms (33×)       | no search tool    |
| Send, 8 clients ↑                | 13,310 req/s | 1,457 req/s (9.1×) | 1,926 req/s (6.9×) | 12.9 req/s (1036×) | 258 req/s (52×)     | 1,189 req/s (11×) |
| Fetch inbox, 8 clients ↑         | 20,260 req/s | 1,704 req/s (12×)  | 297 req/s (68×)    | 61.7 req/s (328×)  | 2,463 req/s (8.2×)  | 1,377 req/s (15×) |
| List agents, 8 clients ↑         | 15,401 req/s | 1,689 req/s (9.1×) | 2,504 req/s (6.1×) | 294 req/s (52×)    | 4,196 req/s (3.7×)  | 1,277 req/s (12×) |
| Search, 8 clients ↑              | 6,672 req/s  | no search tool     | 333 req/s (20×)    | 132 req/s (51×)    | 68.0 req/s (98×)    | no search tool    |
| CPU for the timed calls ↓        | 0.440 s      | 2.35 s (5.3×)†     | 8.91 s (20×)       | 136 s (308×)       | 47.9 s (109×)       | 3.40 s (7.7×)†    |
| Peak memory (RSS) ↓              | 63.7 MiB     | 99.2 MiB (1.6×)    | 118 MiB (1.9×)     | 279 MiB (4.4×)     | 682 MiB (11×)       | 270 MiB (4.2×)    |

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
  Swarmail used 10 to 20 ms in its three idle minutes, and Project Relay 30 to
  40 ms.
- mcp_agent_mail_rust searched in 24.7 ms in one round and in 6.65 and 6.86 ms in
  the other two, and it was ready in 180 to 682 ms. The table shows the medians.
  The cause was not investigated.
- Requests per second varied by up to 43% between rounds of the same server
  (mcp_agent_mail_rust search 40.4 to 69.6), so small differences mean little.

## Features

The four feature tables covering eight local agent-mail servers moved to [Feature comparison](comparison.md). See
[Provider coverage](provider-coverage.md) for what each agent host can do by itself.

## Servers

Each server is the newest stable release on the day of the run. agentbus
publishes no releases, so it is the tip of its main branch. Swarmail is first,
and the other servers follow in alphabetical order.

| Server                                                                                                                        | Version                                                                                                                        | Storage                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| **Swarmail**                                                                                                                  | 0.12.1, [`80d6229`](https://github.com/bompus/swarmail/tree/80d6229e65de6a76db732d587eeb87a71a88d08e), compiled with Bun 1.5.0 | SQLite with FTS5 search                  |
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
| wrapper only        | 5.0   | 0.2                | 4.7 to 5.5     |
| **Swarmail**        | 28.3  | 0.5                | 27.2 to 29.2   |
| mcp_agent_mail_rust | 186.6 | 7.3                | 176.5 to 212.4 |
| mcp_agent_mail      | 754.6 | 11.6               | 736.5 to 783.9 |
| agent-inbox         | 204.6 | 2.5                | 201.7 to 210.9 |
| agentbus            | 318.0 | 3.1                | 310.7 to 323.2 |
| Project Relay       | 99.7  | 2.2                | 97.3 to 105.7  |

## Latency: Tinybench

Tinybench 6.2.6 in each server's own measurement process, one sequential
client: ten warmup calls, then exactly 300 calls of each operation. The summary
uses the median of a server's three rounds. These tables show the lowest and
highest round, in milliseconds.

Half of the calls finished within this time (p50):

| Server              | Send           | Fetch inbox    | List agents    | Search         |
| ------------------- | -------------- | -------------- | -------------- | -------------- |
| **Swarmail**        | 0.054 to 0.060 | 0.068 to 0.070 | 0.090 to 0.104 | 0.181 to 0.224 |
| agentbus            | 0.889 to 1.05  | 0.671 to 0.831 | 0.616 to 0.711 | no search tool |
| agent-inbox         | 0.679 to 0.775 | 2.00 to 2.13   | 0.477 to 0.662 | 1.96 to 2.14   |
| mcp_agent_mail      | 55.0 to 59.9   | 15.1 to 16.4   | 2.37 to 2.45   | 7.18 to 7.32   |
| mcp_agent_mail_rust | 12.8 to 21.3   | 1.86 to 1.88   | 1.33 to 1.44   | 6.65 to 24.7   |
| Project Relay       | 1.08 to 1.15   | 1.19 to 1.27   | 1.17 to 1.31   | no search tool |

99 of 100 calls finished within this time (p99):

| Server              | Send         | Fetch inbox    | List agents    | Search         |
| ------------------- | ------------ | -------------- | -------------- | -------------- |
| **Swarmail**        | 1.06 to 1.17 | 0.180 to 0.558 | 0.379 to 0.500 | 0.523 to 0.735 |
| agentbus            | 1.92 to 1.93 | 1.17 to 1.30   | 1.07 to 1.23   | no search tool |
| agent-inbox         | 1.10 to 1.54 | 3.63 to 3.99   | 1.49 to 1.95   | 3.49 to 3.79   |
| mcp_agent_mail      | 79.1 to 84.0 | 32.8 to 36.9   | 3.70 to 4.70   | 9.42 to 9.94   |
| mcp_agent_mail_rust | 18.4 to 26.6 | 2.99 to 3.46   | 2.34 to 2.82   | 8.92 to 28.0   |
| Project Relay       | 2.20 to 2.42 | 2.13 to 2.17   | 2.09 to 2.15   | no search tool |

## Load: oha

oha 1.17.0 sends 1,000 requests of each operation from eight oha processes at
once, each with one connection (125 requests each) and, on servers that issue
MCP sessions, its own session.
mcp_agent_mail serves one request at a time per MCP session and leaves the
rest waiting, so the clients cannot share one session. Requests per second is
1,000 divided by the elapsed time of the slowest process.

That overstates fast servers, because the eight processes do not start at the
same instant. Counted from the first launch to the last exit, which also
includes starting the processes, Swarmail's medians are 11,300 sends, 14,400
fetches, 12,600 lists and 5,950 searches per second. The other servers' fall by
6% or less, and no server changes place.

The driver rejects a run unless every response is a 200, has no error and, for
the three reads, has the same byte count as one verified response. It counts
the stored messages after the sends.

Lowest and highest round, in requests per second:

| Server              | Send             | Fetch inbox      | List agents      | Search         |
| ------------------- | ---------------- | ---------------- | ---------------- | -------------- |
| **Swarmail**        | 13,221 to 16,040 | 17,012 to 22,612 | 14,575 to 18,596 | 6,457 to 7,170 |
| agentbus            | 1,372 to 1,507   | 1,640 to 1,761   | 1,652 to 1,700   | no search tool |
| agent-inbox         | 1,879 to 1,939   | 295 to 298       | 2,421 to 2,553   | 332 to 338     |
| mcp_agent_mail      | 12.6 to 13.0     | 61.7 to 63.3     | 276 to 300       | 122 to 135     |
| mcp_agent_mail_rust | 239 to 272       | 2,427 to 2,602   | 3,758 to 4,228   | 40.4 to 69.6   |
| Project Relay       | 1,179 to 1,201   | 1,371 to 1,385   | 1,231 to 1,292   | no search tool |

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

Linux on an Intel Core Ultra 7 270K Plus (24 CPUs) and Bun 1.5.0. Its memory runs
at 5600 MT/s. One server ran at a time, under a 6 GiB memory cap that also
covered the driver. The server and the driver were pinned to the eight fast
cores, and the oha processes to the other sixteen. The six servers alternated
across three rounds, with the order reversed in the second.

Other work ran on the machine, so every round was checked against limits fixed
before the run. A round was thrown away and repeated when other processes used
more than four cores on average, over the whole round or during the calls, or
when they stalled memory or disk. That happened 17 times.

Swarmail also ran a second time in every round, to show how far two runs of the
same server differ. Most medians of the two sets differ by 10% or less. Fetches
differ most: 0.070 and 0.084 ms for a single client, and 20,300 and 15,000
requests per second for eight. Swarmail's lead is wider than that, and its
slowest round beat every other server's fastest, in every measurement but one:
the p99 of sends, where its slowest round (1.17 ms) was behind agent-inbox's
fastest (1.10 ms).

[`comparison-rounds.json`](../bench/results/comparison-rounds.json) has every
round's figures, and [the driver's README](../bench/comparison/README.md) says
how to repeat the run.
