# Comparison driver

The driver behind [docs/benchmarks.md](../../docs/benchmarks.md): six local
agent-mail servers, the same messages, one server at a time.

- `products.ts`: how each server starts, and its send, fetch, list and search
  requests.
- `measure.ts`: runs the arms and the startup stage.
- `startup.ts`: the command hyperfine times.
- `summarize.ts`: turns a run into `bench/results/summary.json`,
  `bench/results/comparison-rounds.json` and the tables in the docs.

## Set up

Linux only, because memory and CPU come from `/proc`. Run `bun install` in the
repository, and install hyperfine 2, [oha](https://github.com/hatoo/oha),
`taskset` and GNU time at `/usr/bin/time`. Install the servers you want to
measure, then say where each one is:

| Name       | Server              | Variables                                            |
| ---------- | ------------------- | ---------------------------------------------------- |
| `swarmail` | Swarmail            | `SWARMAIL_BIN`                                       |
| `agentbus` | agentbus            | `AGENTBUS_PYTHON`, `AGENTBUS_REV`                    |
| `inbox`    | agent-inbox         | `AGENT_INBOX_BIN`                                    |
| `python`   | mcp_agent_mail      | `MCP_AGENT_MAIL_PYTHON`, `MCP_AGENT_MAIL_REV`        |
| `rust`     | mcp_agent_mail_rust | `AM_BIN`                                             |
| `relay`    | Project Relay       | `PROJECT_RELAY_CLI`, `PROJECT_RELAY_REV`, `NODE_BIN` |

The `_PYTHON` variables name the interpreter of the environment the server is
installed in. The `_REV` variables only label the record, for servers with no
version command. `BENCH_LOAD_CPUS=8-15` pins oha to those CPUs, and `OHA_BIN`
names oha when it is not on `PATH`.

## Run

Check first that every server does the same work. This shrinks each stage and
skips the idle waits, so its timings are not results:

```bash
BENCH_PROBE=1 bun bench/comparison/measure.ts /path/to/probe swarmail rust python inbox agentbus relay
```

Then measure on a machine doing nothing else:

```bash
bun bench/comparison/measure.ts /path/to/run swarmail rust python inbox agentbus relay
bun bench/comparison/summarize.ts /path/to/run 0.12.1 2027-01-02
```

The output directory must not exist. `summarize.ts` takes the Swarmail release
and the date measured, and needs all six servers and three rounds. It refuses a
run whose servers changed between stages, or whose Swarmail was not compiled
from that release with the Bun version that ran the driver. The release is the
commit of its tag, or the checked-out commit when it has that version and no tag
yet. An arm stops
with an error when a server returns the wrong agents, search hits or inbox page,
when a response fails or changes size, or when the stored message count is
wrong. `exits.json` lists the exit code of every arm.

## Limits

- `measure.ts` does not check that the machine is idle. `load.jsonl` records the
  load average and free memory every 30 seconds; reject a run where other work
  shows. The published run repeated such rounds, and ran Swarmail a second time in
  every round (`measure.ts --arm swarmail <dir>`) to see how far two runs of one
  server differ.
- One machine and one small workload. Nothing here measures durability after a
  crash or large archives.
- The servers run on port 18767, and each gets an empty `HOME`.
