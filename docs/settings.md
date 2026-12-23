# Settings and retention

The variables the server, the `swarmail` command and the hooks read, and what the
server cleans up on its own.

## Settings

| Variable                    | Default                                | Effect                                                                                                                                                                                                                             |
| --------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SWARMAIL_DB`               | `~/.local/share/swarmail/mail.sqlite3` | Database path                                                                                                                                                                                                                      |
| `SWARMAIL_PORT`             | `18765`                                | Server port                                                                                                                                                                                                                        |
| `SWARMAIL_HOST`             | unset                                  | Also listen on this one non-loopback address, such as a Tailscale IP; needs `SWARMAIL_TOKEN_FILE`                                                                                                                                  |
| `SWARMAIL_TOKEN_FILE`       | unset                                  | A file whose first line is a bearer token of 32 or more characters. The server requires it on `SWARMAIL_HOST`; the command, the register hook and the relay send it                                                                |
| `SWARMAIL_URL`              | `http://127.0.0.1:18765/mcp/`          | MCP endpoint for the command, the register hook and the `swarmail-mcp` relay                                                                                                                                                       |
| `SWARMAIL_WAKE_URL`         | `http://127.0.0.1:18765`               | Server base URL for the wake hook                                                                                                                                                                                                  |
| `SWARMAIL_SYNCHRONOUS`      | `normal`                               | `full` syncs every commit; a send then takes about three times as long (0.27 ms instead of 0.09 ms, Bun 1.5.0). These two were measured together, apart from [the comparison](benchmarks.md), so compare them only with each other |
| `SWARMAIL_ENABLE_MUTATIONS` | `0`                                    | Enable sender withdrawal/priority edits only after all readers are qualified; [rollout and rollback requirements](usage.md#withdrawing-mail-and-editing-priority)                                                                  |
| `SWARMAIL_RETIRE_DAYS`      | `7`                                    | Retire idle agents and drop projects whose checkout is gone; `0` keeps both                                                                                                                                                        |
| `SWARMAIL_GUARD`            | `block`                                | `warn` only reports, `off` skips                                                                                                                                                                                                   |
| `SWARMAIL_AGENT`            | from hook state                        | Name used by `inbox`, `send`, `ping`, `guard` and `who`                                                                                                                                                                            |
| `SWARMAIL_LIVE_ROOM`        | unset                                  | A JSON heartbeat file (`heartbeatAt`, plus `agentName`, `hostSessionId` or `t3Thread`); while its heartbeat is under 5 minutes old, `who` flags the session it names                                                               |
| `SWARMAIL_UPDATE_TARGETS`   | unset                                  | Absolute approved-target manifest; [quiet session checks and loaded-revision confirmations](updates.md)                                                                                                                            |
| `SWARMAIL_UPDATE_HOLD`      | unset                                  | `1` holds update hints and confirmations for a frozen session context                                                                                                                                                              |

`scripts/enable.sh`, `scripts/enable-windows.ts`, the service definitions and
`configure-mcp.ts` use port 18765. Change `SWARMAIL_PORT` and the two URL
variables only when you run `swarmail serve` yourself, and set them for every
host that runs the hooks. On Windows the scheduled task reads them from your
user environment (`setx SWARMAIL_PORT 18865`) at the next logon.

On macOS the server reads its settings from the launchd agent. Add one to the
installed file and rerun `scripts/enable.sh`, which keeps it and restarts the
server:

```bash
plutil -replace EnvironmentVariables.SWARMAIL_RETIRE_DAYS -string 14 \
  ~/Library/LaunchAgents/io.github.bompus.swarmail.plist
scripts/enable.sh
```

To stop the server for good, run
`launchctl bootout gui/$(id -u)/io.github.bompus.swarmail` and delete that file.

To serve sessions on other machines, see [Using it from another machine](remote-machines.md).

On Windows, `Stop-ScheduledTask Swarmail` ends only the task's console
host, and the server keeps running. To stop the server for good, run
`Unregister-ScheduledTask Swarmail` and end `swarmail.exe` in Task Manager.

With `normal`, a power loss can lose the most recent writes. A retired agent
comes back when it registers again or sends, reads mail or reserves files as
itself.

## Maintenance and retention

The server runs cleanup at startup and hourly. With `SWARMAIL_RETIRE_DAYS`
above zero, it retires agents inactive longer than that many days. It also
removes gone projects with no mail, active reservations or agent activity in the last day.
Paths outside the user home are not judged gone.

Setting `SWARMAIL_RETIRE_DAYS=0` preserves those agents and projects; it does
not disable retry-key cleanup. Keys older than seven days are removed at
startup and hourly regardless of this setting. A retry replays until its
key is removed; afterward, it may perform the operation again. These sweeps
do not delete message bodies. Account for expired retry keys before a server
restart; retaining the database file alone does not guarantee every row survives
startup.

Read-only MCP requests do not suspend cleanup. A client that starts a server
instance triggers its startup sweep; an existing server can sweep hourly while
qualification runs. Check expired retry keys before preservation-sensitive
qualification. A row disappearing during a read-only check alone does not
identify which process or sweep removed it.
