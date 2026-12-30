# Feature comparison

What each local agent-mail server offers, read from its source at the commit
each server name in the first table links to. Swarmail was read on 2026-12-23, for 0.12.0, and the
others on 2026-10-04. agent-inbox was read at `a86647c`;
its repository is no longer public. [Benchmarks](benchmarks.md) measures speed,
startup and memory for all of them except Agent Wire and Durebak. See
[Provider coverage](provider-coverage.md) for what each agent host can do by
itself. Each table lists Swarmail first, then the other servers in alphabetical
order.

## Running it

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

## Storage and licence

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

## Messages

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

## Working with it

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
