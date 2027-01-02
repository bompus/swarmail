# Delivery canary

`swarmail canary` sends one message through the running server and follows it to an acknowledgement, so a timer can
tell you when mail stops arriving before an agent notices. One run:

1. Registers two agents of its own, a sender and a receiver, in a project of its own named `swarmail-canary:<id>`, away
   from any real roster. Each state directory has its own id. Later runs reuse the id and the two names.
2. Has the receiver wait on `/wait` the way a wake hook does, then mails it a message that asks for an acknowledgement.
3. Passes only when the wait returns the public inbox notice, `fetch_inbox` returns that exact message, and the
   delivery receipt shows it read and acknowledged by the receiver.

```
swarmail canary
```

Each run appends one JSON line to `$XDG_STATE_HOME/swarmail-canary/results.jsonl`
(`~/.local/state/swarmail-canary/results.jsonl` by default) and prints it: `ts`, `ok`, `message_id`, `wake_ms` (send
to wake), `total_ms` and, for a miss, `error`. A miss prints the line to standard error and exits 1. The run waits up to
10 seconds for the wake hint. A run that starts while another uses the same state directory waits for it to finish, for up
to two minutes, and then fails without a line in the log.

[`swarmail overdue`](overdue.md) ignores canary mail: a missed message is reported by the run that missed it.

| Variable            | Default                       | Effect                                                          |
| ------------------- | ----------------------------- | --------------------------------------------------------------- |
| `SWARMAIL_URL`      | `http://127.0.0.1:18765/mcp/` | The server that receives the mail                               |
| `SWARMAIL_WAKE_URL` | `http://127.0.0.1:18765`      | Where the receiver waits for its wake hint, as a wake hook does |
| `XDG_STATE_HOME`    | `~/.local/state`              | Where the log and names live                                    |

## Run it hourly with systemd

`~/.config/systemd/user/swarmail-canary.service`:

```ini
[Unit]
Description=Swarmail delivery canary
# OnFailure=my-alert@%n.service

[Service]
Type=oneshot
ExecStart=%h/.local/bin/swarmail canary
```

`~/.config/systemd/user/swarmail-canary.timer`:

```ini
[Unit]
Description=Run the Swarmail delivery canary hourly

[Timer]
OnCalendar=hourly

[Install]
WantedBy=timers.target
```

Then `systemctl --user enable --now swarmail-canary.timer`. Uncomment `OnFailure=` and name a unit of yours to be told when a run exits 1.
