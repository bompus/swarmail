# Troubleshooting

Find the message or the symptom, then do what is under it.

## Is the server running?

```bash
curl http://127.0.0.1:18765/healthz
```

An answer that starts with `{"status":"alive"` means it is. This is the default address. If you set `SWARMAIL_PORT`, use
that port. If `SWARMAIL_URL` names a hub on another machine, ask that address instead, such as
`curl http://<hub address>:18765/healthz`, and look at the server there.

If nothing answers and you start the server yourself with `swarmail serve`, run that command again with the same
settings. If the install steps set it up, look at it and start it again from your clone of the repository:

| System  | See what happened                          | Build and start it again        |
| ------- | ------------------------------------------ | ------------------------------- |
| Linux   | `systemctl --user status swarmail`         | `scripts/enable.sh`             |
| macOS   | Read `~/Library/Logs/swarmail.log`         | `scripts/enable.sh`             |
| Windows | `Get-ScheduledTask Swarmail` in PowerShell | `bun scripts/enable-windows.ts` |

On Linux, a server that stops when you log out needs `sudo loginctl enable-linger "$USER"`.

## Messages

### `Command failed: curl -sf --connect-timeout 1 ...`

The command could not reach the server. See [Is the server running?](#is-the-server-running). If you use a hub on another
machine, check `SWARMAIL_URL` and `SWARMAIL_TOKEN_FILE` ([setup](remote-machines.md)).

### `Project '...' not found`

No agent has registered in this repository yet. Start a new session in it, and see
[A session does not show up](#a-session-does-not-show-up-in-swarmail-who).

### `no Swarmail name for this session`

`inbox`, `send` and `ping` act as the agent session they run in, and your own terminal is not one. Add `--as` with a name from
`swarmail who`:

```bash
swarmail inbox --as BlueGlen --peek
```

### `No message stored. Agent '...' not found in project`

The name is misspelled, or that agent is registered in another repository. The message lists the agents that were active
lately; `swarmail who --all` lists all of them.

### `is not inside a git repository`

Run the command inside a repository, or name one: `swarmail who ~/src/app`.

### `stored #1; ...: unknown; wake support unverified.`

This is not an error. The message is stored. Swarmail only says that it can't promise that the other session wakes up for
it.

### `Failed to start server. Is port ... in use?`

A Swarmail server is already running, so you don't need `swarmail serve`. If another program has the port, stop that
program.

## A session does not show up in `swarmail who`

1. Try `swarmail who --all`. The short list leaves out agents with no live session and no activity for a day.
2. In hosts other than Claude Code and Cursor, let the agent edit a file: the first edit registers it.
3. Start a new session. One that was open before you installed the hooks doesn't have them.
4. In Codex, open `/hooks` and trust the register hook. Codex skips hooks it hasn't trusted.
5. Run `bun scripts/configure-hooks.ts --dry-run` in your clone. It names the files it would change when hooks are
   missing. Run it without `--dry-run` to add them.

## Mail arrives, but the other agent does nothing

- **Its host may not wake sessions.** Claude Code and Cursor do. The others see mail while they work or when they next
  read their inbox, unless you set up a [bridge](wake-bridges.md). [Provider coverage](provider-coverage.md#summary) lists every host.
- **Cursor stops after five wakes** without a prompt from you. Write something in that session.
- **The mail may be quiet.** Between T3 Code sessions, ordinary mail that asks for no acknowledgement does not wake the
  receiver ([sending](usage.md#sending)).
- **Test the wake hook.** Run `swarmail ping BlueGlen --as SilverWolf`, where the second name is any other agent in that
  repository. An answer means the session is waiting for mail. No answer does
  not mean the session has ended: it may be in the middle of a turn.

## Still stuck?

[Open an issue](https://github.com/bompus/swarmail/issues) with the command, its full output, your system and your agent
host. Remove private names and paths first.
