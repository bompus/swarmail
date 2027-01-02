# Install in detail

The [README](../README.md#install) has the short version of these steps.

Requires [Bun](https://bun.sh) 1.4.2 or newer on Linux with systemd, on macOS
or on Windows 10 or 11. WSL 2 with systemd enabled counts as Linux, and step 3 can
register Windows-side hosts against the server running in WSL. Run Swarmail
either in WSL or natively on Windows, not both: both servers use port 18765,
which mirrored WSL networking shares with Windows. macOS and native Windows are
previews: [macOS](#macos-preview), [Windows](#native-windows-preview).

1. Clone and install the dev tools:

   ```bash
   git clone https://github.com/bompus/swarmail.git
   cd swarmail
   bun install
   ```

2. Build `~/.local/bin/swarmail` and start its server:

   ```bash
   scripts/enable.sh
   ```

   On Linux the server is the `swarmail.service` user unit. On macOS it is the
   launchd agent `io.github.bompus.swarmail`, which starts at each login and
   stops at logout. Run the script from a terminal on the Mac's own desktop,
   because launchd refuses the agent in an SSH session with nobody logged in
   there. The server's errors go to `~/Library/Logs/swarmail.log`.

   On Windows, build `~\.local\bin\swarmail.exe` and start the server in a
   scheduled task named `Swarmail`, which runs it hidden at each logon and
   needs no administrator:

   ```powershell
   bun scripts/enable-windows.ts
   ```

   Rerun either script after pulling; it stops the running server and starts
   the new build.

   The database is `~/.local/share/swarmail/mail.sqlite3`. The server has no
   authentication. It accepts only local connections and rejects non-local
   `Origin` headers, so never expose the port. That describes the default
   loopback listener; to reach it from another machine, see [Using it from another machine](remote-machines.md).

3. Register the server as `swarmail` in each supported host installed under
   your home directory. A host counts as installed when its config file or
   config directory exists; others are skipped. Add `--dry-run` to preview
   the edits:

   ```bash
   bun scripts/configure-mcp.ts
   ```

   On WSL, `--windows-home[=DIR]` registers the Windows-side hosts against
   the same server.

   An MCP client that installs servers from a registry, or speaks only stdio,
   can run `swarmail-mcp` instead, after `npm install -g swarmail-mcp`. That
   [relay](../packages/mcp-relay/README.md) forwards each request to the server
   from step 2 and installs nothing itself. Gemini CLI can install the
   repository as an extension that adds only that relay as the `swarmail` MCP
   server: `gemini extensions install https://github.com/bompus/swarmail`.
   Swarmail's hooks do not cover Gemini CLI (the `.gemini` folder step 4
   configures belongs to Antigravity), so a Gemini CLI session registers by
   calling `macro_start_session`.

4. Install the hooks: the register hook for every installed host, the wake
   hook for Claude Code and Cursor, and the Swarmail mod for Claude Code. A
   host counts as installed when its config directory exists. Add `--dry-run`
   to preview the edits. With `--no-claude-mod`, new Claude Code sessions don't
   load the mod (one installed before included) and use the wake hook.

   ```bash
   bun scripts/configure-hooks.ts
   ```

   Codex skips a hook it hasn't trusted, so trust the register hook once in
   Codex's `/hooks`.

   On Windows, hosts run each hook through Git Bash, PowerShell or cmd, so
   the hooks name the binary as one unquoted path with forward slashes. If
   your profile path has a space or a non-ASCII letter, the hooks use its 8.3
   short name, and the installer stops with an error on a volume that has
   short names turned off. Cursor passes hook input through Windows
   PowerShell 5.1, which turns non-ASCII characters into `?`, so a repository
   path with such characters reaches the Cursor register hook mangled.

5. Optional: `bun scripts/install-guard.ts [repo...]` refuses a commit or push
   that touches another agent's exclusive reservation. It installs into
   `hooks.d/pre-commit/` and `hooks.d/pre-push/` under the repository's
   hooks directory, so it needs a `pre-commit` and `pre-push` hook that run
   every script in those directories.

Start a new agent session and edit a file in a repository. The register hook
gives the session a name such as `BlueLake`. Run `swarmail who` in that
repository to see it.

## macOS preview

macOS is a preview. No one has yet used Swarmail day to day on a Mac. On each
change, CI runs the test suite on an Apple silicon runner, then
installs the launchd agent and the hooks there. In that install a stand-in
process, not a real agent host, runs the hooks: two sessions register, one
sends the other a message, and the waiting Stop hook ends with the hint that
wakes Claude Code. CI also checks that launchd restarts a server that was
killed.

Not yet verified on a Mac: a real Claude Code, Codex, Cursor or other host
session, one waking on mail included; the agent starting at a real login; an
Intel Mac; and sessions on other machines. macOS can ask for permission when
the server first reads a repository in Documents, Desktop or Downloads; that
prompt was not tested either. The
[automatic T3 bridge](wake-bridges.md#automatic-t3-bridge-startup) runs on
Linux only. If something fails, please open an issue.

## Native Windows preview

Native Windows is a preview. The test suite runs on Windows in CI, and the
hooks have been run through Git Bash, PowerShell 5.1, pwsh 7, cmd and
Cursor's PowerShell form against a real server. On Windows 11, headless
`claude -p` and `cursor-agent -p` sessions have registered through the
hooks and used the MCP tools. An idle interactive Claude Code session on
Windows 11 woke when mail arrived and replied with no prompt, with its hooks
talking to a server that ran in WSL. Not yet verified on Windows: that wake
against a server running natively on Windows, Cursor waking on mail, the logon
task starting a server at a real logon, and the `swarmail` command and hooks
against a server on another machine. If something fails there,
please open an issue.

With a local server, the commit guard and `swarmail who` find a project only
under the spelling it was registered with. The hooks register a checkout as
Windows writes it, such as `C:\work\repo`; use that spelling as `project_key`
too, not `c:/work/repo`.
