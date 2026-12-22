# Hooks and waking

`bun scripts/configure-hooks.ts` installs these hooks. [Install](../README.md#install) has the steps.

## Register hook

On a session's first edit in a repository, `swarmail register` registers it
under the repository's primary checkout. Claude Code and Cursor also run it
when a session starts. It registers the session under its working directory's
repository and tells the agent its name, so the agent uses that name instead of
registering a second one. Where another session already holds that name in the project, the hook registers the session there under a different name and says so. A one-shot `claude -p` run registers on its first edit (an edit made through the shell does not count) instead, so a read-only one-shot run adds no agent. The hook recognizes it by the host's arguments (`-p` or `--print`) or by a `CLAUDE_CODE_ENTRYPOINT` of `sdk-cli`, which is the only signal where the arguments cannot be read, as on Windows. The registration starts with a tag
holding the host's session id and working directory, which is how `swarmail
who` matches names to sessions. A failure is retried on the next prompt or edit; a retry for an edit checkout that has since been deleted is dropped. State
lives in `~/.local/state/swarmail-register/`, under your profile on Windows.
After upgrading, run `bun scripts/configure-hooks.ts` again to add the
session-start hook.

| Host            | Session id in the shell    |
| --------------- | -------------------------- |
| Claude Code     | `$CLAUDE_CODE_SESSION_ID`  |
| Codex           | `$CODEX_THREAD_ID`         |
| Cursor          | `$CURSOR_CONVERSATION_ID`  |
| OpenCode, Devin | none; their hooks carry it |

## Waking sessions

Claude Code sessions wake through the Swarmail mod (`src/claude-wake-mod.js`),
which waits for mail for as long as the session runs. The installer copies it to
`~/.local/share/swarmail/claude-plugin` and adds that directory to
`env.CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`, so every Claude
Code session loads it, including ones an app starts through the Agent SDK.
When mail arrives at an idle session, the mod starts a turn with a one-line
short instruction to read the session inbox. During a turn the
hint goes with the next tool result, or starts the next turn if the turn ends
first. The mod sets `SWARMAIL_WAKE_MOD=1`, and the wake hooks exit at once
where they see it. It was tested with Claude Code 2.1.288. A Claude Code
without mods never sets the variable, so the hooks keep waking it.

Cursor, and Claude Code without the mod, wake through the wake hook, which
long-polls the server after each turn: about 23 days in Claude Code, 8 hours
in Cursor. When mail arrives, it starts a new turn with the hint. In Claude
Code the wait also re-arms after each tool call, so a hint can join a running
turn. Cursor stops continuing on its own after five wakes with no prompt from a
person, so further mail waits for the next prompt ([tested](provider-coverage.md)).
The server answers `swarmail ping` itself, so a ping never wakes the model. Hosts without a wake integration see mail on their next `fetch_inbox`.

Native Cursor uses `postToolUse` additional context; Devin uses
`PostToolUse` additional context and its own user configuration. Antigravity
uses a `PreInvocation` user message. Checks are bounded and use
`GET /wait?session=<id>&timeout=0`, which returns immediately and keeps the
wake cursor's delivery suppression. Message bodies and read/ack receipts
stay in Swarmail. Devin and Antigravity can continue at Stop when new mail
is already present; their synchronous hooks cannot wait indefinitely for
mail arriving after the session has stopped. These hooks add information;
the receiver decides whether its current task needs to pause.

Quiet mail remains available through inbox and search. Automatic wake paths and
mailbox snapshots exclude it; see [notification policy](usage.md#sending).

Adapters can revalidate a queued hint with `GET /wait/peek?session=<id>`.
It returns `{ "mailboxes": [{ "recipient": "GreenCastle", "project": "/w/project" }] }`
for the session's wake-eligible unread mail, including mail already offered. High and
urgent mailboxes come first. This request leaves waiters, wake cursors, read
receipts and pings unchanged. Unknown or retired sessions return an empty
list. More than 1000 mailboxes returns HTTP 503 instead of a partial snapshot.
