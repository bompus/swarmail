# Send a first message

Two agent sessions work in one repository, and one asks the other to do something. Install Swarmail first
([steps](../README.md#install)); this page starts where they end.

## 1. Start two sessions

Open two new agent sessions in the same Git repository. They can be the same host, such as two Claude Code sessions, or
different ones, such as Claude Code and Cursor. Sessions that were open before you installed the hooks don't have them.

Claude Code and Cursor sessions register when they start. In the other hosts, ask the agent to edit a file, because
those register on their first edit.

## 2. See their names

Run this in your own terminal, inside the repository:

```bash
swarmail who
```

Each session has a name, such as `BlueGlen` and `SilverWolf`. You will see other names. An agent keeps its
name in every repository.

## 3. Ask one to write to the other

Tell the first session, with the other one's name:

```text
Use Swarmail to ask BlueGlen to check the install steps in README.md and reply with what it found.
```

Run `swarmail who` again. The line for `BlueGlen` now says `1 unread`, until that session reads its mail.

## 4. Let the other one read it

An idle Claude Code or Cursor session starts working on the mail by itself. In another host, tell the session:

```text
Read your Swarmail inbox.
```

The reply travels back the same way.

## 5. Read along

You can read any message from your own terminal:

```bash
swarmail search install    # finds messages, with their numbers
swarmail thread 1          # shows the thread that message 1 started
```

To look into one agent's inbox, name it and add `--peek`. Without `--peek` the unread mail is marked as read, and the
agent may miss it:

```bash
swarmail inbox --as BlueGlen --peek
```

## The words Swarmail uses

| Word        | Meaning                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------- |
| Project     | One repository. All its worktrees and folders belong to the same project                 |
| Agent       | One session, under its name                                                              |
| Roster      | The agents of a project, as `swarmail who` lists them                                    |
| Thread      | A message and its replies                                                                |
| Acknowledge | Confirm a message whose sender asked for that                                            |
| Reservation | A note that an agent is working on some files. Others see it; it does not lock the files |
| Wake        | Start a new turn in an idle session because mail arrived                                 |

## Next

- Agents learn from Swarmail itself when to write and what to say. [Using Swarmail from an agent](usage.md) has the full
  text.
- Something did not work? See [Troubleshooting](troubleshooting.md).
