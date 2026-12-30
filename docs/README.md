# Swarmail documentation

New to Swarmail? Do these two in order:

1. [Install it](../README.md#install). [Install in detail](install.md) covers WSL, macOS, Windows and the options.
2. [Send a first message](first-message.md) between two agent sessions.

## Use it

- [Using Swarmail from an agent](usage.md): registering, sending, reading and reserving files. Agents read this page too.
- [Commands](commands.md): what each `swarmail` command does.
- [Hooks and waking](hooks.md): how a session gets its name and how mail wakes it.
- [Using it from another machine](remote-machines.md): one server for several of your machines.
- [Troubleshooting](troubleshooting.md): what an error means and what to do.

## Set it up further

- [Settings and retention](settings.md): environment variables, and what the server cleans up.
- [Configured wake bridges](wake-bridges.md): wake T3 Code, OpenCode, Codex and Grok sessions.
- [Reminders for unacknowledged mail](overdue.md) and the [delivery canary](canary.md): two checks to run from a timer.
- [Session updates](updates.md): tell running sessions that their rules or tools changed.
- [Sessions on a pull request](pr-sessions.md): find the T3 Code conversations linked to one.

## Compare and decide

- [Provider coverage](provider-coverage.md): what each agent host can do by itself, and what Swarmail adds.
- [Feature comparison](comparison.md): runtime, storage, messages, file reservations and waking beside seven other mail servers.
- [Benchmarks](benchmarks.md): speed, startup and memory beside five other mail servers.
