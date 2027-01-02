# Changelog

Notable changes to Swarmail. Versions follow [semantic versioning](https://semver.org).

## Unreleased

### Changed

- One reservation request takes at most 500 paths, its reason at most 4000 characters, one message at most 100 recipients and one search at most 200 words. A request over a limit is refused with the field and the limit.
- A recipient named twice in one list is stored once, and a reservation conflict names up to 10 holders.
- Comparing reserved paths is faster, most of all for paths without wildcards.
- A woken session always gets the same one-line notice, also from an older server.
- The Gemini CLI extension starts the relay that comes with it, and `docs/remote-machines.md` uses the relay of the clone, so neither downloads one with `npx`.

### Fixed

- `./src/a.ts`, `src//a.ts` and `src/a.ts` are the same reservation. Two sessions could each reserve one of them, and the commit guard missed the first two.
- A reservation of `.` or `./` covers the whole repository. `.` used to cover nothing.
- A Windows share is one project, also when it was first registered as `//server/share/repo` and is now named `\\server\share\repo`. Projects that are already split are not joined.
- A wake bridge that cannot lock its saved state says why, such as a damaged file. It used to report a second bridge for every failure.

## 0.12.1 - 2027-01-02

### Added

- The documentation has an overview (`docs/README.md`), a first-message walk-through, a troubleshooting page and a feature comparison (`docs/comparison.md`).
- The documentation is also a website: [docs.bompus.com/swarmail](https://docs.bompus.com/swarmail/).

### Changed

- `docs/remote-machines.md` sets up the hub and each other machine in numbered steps, and says how to check that it works.
- `swarmail overdue` refuses a deadline or window that is not a plain number, or a window no longer than the deadline, and exits 2. Such a setting used to switch the check off without a message.

### Fixed

- `swarmail overdue` stops a `SWARMAIL_NOTIFY` command that is still running after 30 seconds and sends the report again on the next run. Such a command used to block every later check.
- Automatic reminders wake recipients in T3 threads, skip closed T3 threads and no longer count as the original sender's activity.
- An interrupted `swarmail overdue` run no longer loses its record of what it sent, and its reports quote project paths that contain spaces.
- `swarmail canary` runs in different state directories no longer share a wake session, and overlapping runs take turns. Either could make a run fail while mail was arriving.
- Canary agents no longer join the roster of a Git checkout that holds the state directory, and `swarmail overdue` ignores canary mail. The first run after the update registers two new agents.

## 0.12.0 - 2026-12-23

Swarmail now runs on macOS, as a preview. On Linux and Windows the server and the `swarmail` command work as in 0.11.1.

### Added

- macOS preview: `scripts/enable.sh` runs the server as a launchd agent, and the setup scripts, the command and the hooks work there. `docs/install.md` says what was tried and what was not.

### Changed

- The README keeps the short install and usage steps; full install, command, settings, hook and remote-machine reference moved to `docs/`.
- The README opens with who Swarmail suits and shows one benchmark chart and one table; the feature comparison and full results are in `docs/benchmarks.md`.
- Comparison tables list Swarmail first and the other servers in a stated order, under one name each.
- The banners, social preview and documentation write the name as Swarmail. The `swarmail` command, package names and URLs are unchanged.
- The benchmarks were measured again on 2026-12-22 with Swarmail 0.11.1 and the newest stable release of each other server, on a different computer. The driver is in `bench/comparison/`.
- The README banner, social preview and benchmark chart use larger text that is easier to read on a phone, with clearer banner labels.

## 0.11.1 - 2026-12-13

### Added

- `swarmail send` accepts `--idempotency-key KEY` for text messages. While the server retains the key (7 days), repeating a send as the same agent returns the original result, and mismatched reuse as that agent fails.

### Changed

- The register hook no longer treats `--no-session-persistence` as a one-shot run indicator, keeping `-p` and `--print` only (reverts that part of 0.9.1).

## 0.11.0 - 2026-11-11

### Added

- Gemini CLI extension manifest (`gemini extensions install https://github.com/bompus/swarmail`) wiring `npx -y swarmail-mcp` without hooks against a running server.

## 0.10.0 - 2026-11-06

### Changed

- **Breaking:** Project keys differing only by punctuation (such as `/work/my_app` and `/work/my-app`) are now separate projects, and project lookups by slug are removed. Existing databases are not migrated, so re-register and send from the second checkout after upgrading.
- `file_reservation_paths` rejects empty paths and paths longer than 1,024 characters with `INVALID_ARGUMENT`.
- Overlapping reserved globs (such as `src/*.ts` and `src/a*`) now conflict across both MCP tools and the git guard.
- In file reservations, `**/` matches zero or more directories and an unclosed `[` is matched literally.
- `since_ts` and other timestamp arguments reject loose strings such as `"1"` instead of parsing them as years.

## 0.9.1 - 2026-11-03

### Fixed

- One-shot `claude -p` runs launched by T3 Code register on first file edit on Linux by inspecting host arguments. Native Windows still checks `CLAUDE_CODE_ENTRYPOINT=sdk-cli` only, and shell edits do not register.

## 0.9.0 - 2026-11-02

### Changed

- `swarmail wake-auto-t3` holds bridges while its T3 backend is unavailable or unverified instead of quarantining them during restarts.
- `swarmail wake-auto-t3` waits up to 2 minutes when a listener's identity is temporarily unverifiable during T3 updates. Verified mismatches still exit immediately, while an absent listener keeps waiting.
- `wakeCredentials` in `src/wake-credentials.ts` returns exit status `75` instead of `1` for transient unverifiable listener states.

### Fixed

- Delayed or replayed `swarmail wake-auto-t3` steering notices now recheck thread state before dispatch, and stopping bridges no longer send an extra T3 request.

## 0.8.1 - 2026-11-01

### Fixed

- `swarmail wake-auto-t3` retries non-401 HTTP session-check errors and transient credential-renewal transport errors for up to 2 minutes during T3 restarts. Absent listeners keep waiting, while 401 rejections and newly issued credential checks still fail immediately.

## 0.8.0 - 2026-10-30

### Added

- Tag-triggered GitHub Actions release workflow publishing `swarmail-mcp` to npm with provenance and updating the MCP registry via OIDC.
- `scripts/configure-mcp.ts` `--client NAME` option (and `configureSwarmailMcp` `clients` list), including `codex-hub` for `.codex_hub/config.toml`.
- Compact MCPRush badge beside Glama in the main and npm READMEs, plus updated T3 Code linked-machine comparison notes.

### Changed

- `scripts/configure-mcp.ts` preserves custom headers, timeouts, and nested settings in existing `swarmail` entries instead of overwriting them.
- Reduced idle server CPU by reading only the two needed T3 thread fields and skipping unchanged T3 database reads on Linux.

### Fixed

- The git guard scopes a session's own-name exemption to projects where that session registered.

## 0.7.2 - 2026-10-28

### Changed

- Updated `packages/mcp-relay/README.md` with Swarmail's banner, badges, remote setup link, and dated memory figures, enforced by the public-materials check.
- Updated developer and benchmark notes for `bun fmt` and the tested benchmark revision.

## 0.7.1 - 2026-10-27

### Fixed

- Restored `bunfig.toml` `minimumReleaseAge` to numeric seconds so Bun 1.4.2 and Glama container builds can run `bun install`, enforced by `bun run check`.

## 0.7.0 - 2026-10-26

### Added

- Opt-in remote server listener via `SWARMAIL_HOST` and `SWARMAIL_TOKEN_FILE` with a bearer token of at least 32 characters over private encrypted networks. The mailbox schema moves from version 7 to 9, and older builds refuse version 9.
- Remote project matching by normalized `origin` URL (`git:host/owner/repo`), sharing one hub roster and mailbox across machines.
- `list_agents` `waiting_for_mail` and `session_ended_at` fields, `release_file_reservations` `session_ended` and `session_id` inputs, and remote `swarmail who` presence support.
- `list_file_reservations` MCP tool for remote git guard checks, plus `branch:`, `title:` (120-character cap), and `worktree:` metadata in session tags.
- `watchingSince` field on `swarmail pr-sessions` pull-request links.

### Changed

- Updated public docs, banners, social preview, and `scripts/check-public.ts` to reflect single-machine and cross-machine use.
- Switched format checks in `bun run check` to `bun fmt` (contributors need Bun 1.4.4 or later).
- `swarmail wake-auto-t3` logs `SIGTERM`/`SIGINT` stops and waits through ordinary backend outages while keeping quarantines and pending command IDs.
- T3 sessions are instructed not to self-retire on closeout; refreshed `docs/provider-coverage.md`, `docs/wake-bridges.md`, and `docs/pr-sessions.md`.

### Fixed

- Resolved `T3CODE_HOME` (including leading `~`) across hooks, `who`, and `pr-sessions` instead of always reading `~/.t3` (`--t3-home` still wins).
- Standalone wake bridges exit on revoked or expired HTTP 401 tokens instead of retrying forever.
- Local T3 lifecycle reconciliation handles deleted superseded events instead of sticking unavailable.
- Compiled `swarmail` binaries no longer load `.env` or `bunfig.toml` from the current working directory (rebuild with `bun scripts/build.ts --if-stale`).

### Removed

- **Breaking:** Removed the `t3-v1-steer` wake target and legacy T3 V1 database support. Switch bridge configs to `t3-v2-queue` and remove the old bridge journal after reconciling pending deliveries; T3 tools now read only `statev2.sqlite`.

## 0.6.0 - 2026-10-16

### Added

- `swarmail wake-auto-t3 <config.json> [--check | --retry-thread <id>]` experimental Linux supervisor for automatic T3 Codex and Cursor V2 wake bridges.
- `swarmail pr-sessions <PR URL> --project <checkout>` command reporting local T3 V2 threads and Swarmail agents linked to a pull request.
- `swarmail canary` end-to-end wake/ack check command and `swarmail overdue [--dry-run]` unacknowledged-mail reminder command (`SWARMAIL_NOTIFY` optional).
- T3 thread link fields (`t3_thread`, `sender_t3_thread`) in MCP responses and `[t3-thread://v1/<id>]` sender output in `swarmail inbox`.

### Changed

- Cursor wake and context hooks stand down immediately when a session belongs to a `wake-auto-t3` bridge.
- Refreshed `docs/provider-coverage.md`, `CONTRIBUTING.md`, `docs/usage.md`, and MCP connection instructions for T3 Code 0.1.0 and plain offer wording.

## 0.5.3 - 2026-10-11

### Added

- `docs/provider-coverage.md` comparing native cross-session features and tested wake behavior across eight agent hosts.
- Profile-guided bytecode ordering (`scripts/swarmail.order`, Bun 1.4.3+ `--bytecode-order`) reducing idle server and hook peak memory.

### Changed

- Renamed update "attestation" prose to "confirmation" across help and docs (JSON `attested` status value unchanged).
- Trimmed MCP connection instructions below Claude Code's 4,096-character display limit, enforced by tests.

### Fixed

- `swarmail inbox --session` and default quiet delivery now recognize `%`-encoded T3 child-task thread IDs.

## 0.5.2 - 2026-10-09

### Added

- Release check requiring every package under `packages/` to appear in `CONTRIBUTING.md` Listings, plus launch memory figures in `packages/mcp-relay/README.md`.

### Changed

- Required closeout retirement guidance in agent instructions and skipped reading message bodies in `fetch_inbox` and `fetch_session_inbox` when `include_bodies` is off.
- Deduplicated git lookups per directory in `swarmail who` (cutting an 800-thread roster check from 1.6 s to 0.3 s).

### Fixed

- Pending hook registrations for deleted worktrees are dropped instead of warning on every prompt.

## 0.5.1 - 2026-10-09

### Changed

- `claude -p` runs with `CLAUDE_CODE_ENTRYPOINT=sdk-cli` register on first file edit instead of session start.
- Shortened non-interactive Claude Code wake mod polling from 25 s to 3 s when no human is at the prompt.

### Fixed

- The register hook picks an alternate name when a session's usual name is taken in a project and quotes the server's rejection reason on failures.
- Windows process checks no longer report an exited host session as alive while a parent still holds a handle to it.

## 0.5.0 - 2026-10-09

### Added

- Claude Code, Codex, Cursor, and OpenAI plugin packages under `packages/` plus `PRIVACY.md`.
- `pause(ms, signal)` helper in `wake-loop.ts` for abortable delivery backoff.

### Changed

- Reduced idle `/lifecycle/reconcile` database reads by ~10x by skipping unchanged waiter rechecks.
- Enabled Oxfmt formatting for docs, configs, and sorted package manifests, and added concise coordination-message guidance.

## 0.4.0 - 2026-10-07

### Added

- Quiet `notification_policy` for normal/low informational mail (default when all recipients have valid registered T3 thread IDs).
- Opt-in `swarmail updates --session`, `/versions`, structured resource-release notices, closed MCP output schemas, and optional T3 credential/polling modules.
- Built-in MCP and CLI agent briefing so personal agent rules are no longer required.

### Changed

- Replies now default to `ack_required: false` (pass `ack_required: true` to request acknowledgement).
- Replaced runtime schema validation packages with direct checks, labelled readable mail with session titles or repo names, and aligned `swarmail-mcp` protocol forwarding and version checks.

### Fixed

- Hook installers skip rewriting config files when only JSON key order or whitespace differs.

### Removed

- Removed unused installer fields and the unused generic V2 command builder; process readers explicitly support Linux and Windows only.

## 0.3.0 - 2026-10-06

### Added

- `swarmail wake-bridge` for T3 Code, OpenCode, and native Unix Codex/Grok targets with persistent delivery journals.
- `swarmail inbox --session` and `fetch_session_inbox` for draining unread mail across repositories, paired with shorter inbox notices.
- Opt-in sender withdrawal and priority edits (`SWARMAIL_ENABLE_MUTATIONS`, off by default) with revision checks and retry keys.
- Local T3 V2 lifecycle reconciliation hiding settled/archived threads and pre-admission checks with durable admission observations.

### Changed

- Generic inbox notices are suppressed until unread mail is drained, session drains stop after an underfull page, and absent roster rows report unknown status.

### Fixed

- Multi-session name discovery requires an explicit provider session ID instead of claiming a sibling session's name.

## 0.2.5 - 2026-10-05

### Added

- `GET /wait/peek` endpoint for wake adapters to inspect unread mailboxes without advancing cursors or receipts.
- `swarmail register --host <host>` flag and native Cursor, Devin, and Antigravity context hooks (including Devin hook setup on Linux and Windows).

### Changed

- Expanded tool help and `docs/usage.md` for inbox paging, metadata previews, search filters, retry keys, and reservations.

## 0.2.4 - 2026-10-04

### Added

- Native CLI roster title fallbacks for Codex, Grok, OpenCode, Devin, and Antigravity when no T3 title is present.
- README feature comparison table and ranked benchmark charts and tables.

## 0.2.3 - 2026-10-04

### Added

- Roster edit location metadata (repository, worktree, branch, and T3 title), retained as sender snapshots on new messages.

### Changed

- Clarified acknowledgement timestamp behavior, reservation release filters, and Glama Auto-Release steps.

## 0.2.2 - 2026-10-04

### Added

- `swarmail-mcp` stdio relay (`packages/mcp-relay/`, Node 18+, zero dependencies), `server.json` for the MCP registry, and `scripts/glama.ts`.
- MCP tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and parameter descriptions across all tools.

### Fixed

- Set SQLite's 5-second busy timeout before the first statement to avoid `database is locked` errors on startup.
- Cross-project `NOT_FOUND` errors now list matching projects in `registered_in` instead of suggesting a typo.

## 0.2.1 - 2026-10-04

### Changed

- Claude Code and Cursor sessions register at session start (rerun `bun scripts/configure-hooks.ts` to add the hook) and use `"registered by hook"` as the placeholder task.
- Updated `LICENSE` copyright holder to Aaron Queen (license terms unchanged).

## 0.2.0 - 2026-10-03

### Added

- Native Windows 10 and 11 preview (`scripts/enable-windows.ts` scheduled task, Windows hook/MCP installers, `swarmail hook rearm`, and Windows CI).
- `host`, `session_id`, `t3_thread`, and `cwd` fields in `list_agents`, backed by indexed `agents` columns (`PRAGMA user_version` 1, cutting send CPU by ~40% with 100 waiters).

### Changed

- Re-ran benchmarks with hyperfine, Tinybench, and oha (`docs/benchmarks.md`, adding agent-inbox) and documented WSL 2 support and macOS status.

### Fixed

- Fixed native Windows Cursor CLI liveness detection (#27), exact session/thread matching on waits, T3 thread name reuse, Windows stdin streaming, and backslashes in Windows wake hints.

### Removed

- Removed automatic startup rewriting of pre-0.1.0 idempotency records.

## 0.1.4 - 2026-10-03

### Added

- Exported `main(args, extra)` from `src/cli.ts` and `src/main.ts` build override support in `scripts/build.ts`.

### Removed

- Removed `src/cli-extra.ts` and `src/who-extra.ts`; `swarmail who` reads `SWARMAIL_LIVE_ROOM` directly.

## 0.1.3 - 2026-10-03

### Added

- Claude Code Swarmail wake mod plugin (`--no-claude-mod` opts out), eliminating per-session wake hook processes.

### Changed

- Raised the idle Claude Code wake hook window from 8 hours to about 23 days (rerun `bun scripts/configure-hooks.ts` to update the timeout).

### Fixed

- Made multi-step tool calls atomic on partial failure, validated TTL and day limits strictly with `INVALID_ARGUMENT`, and made register-hook state writes atomic via rename.

## 0.1.2 - 2026-10-03

### Added

- `swarmail register --tag <host>` reads the host's session-ID environment variable automatically when none is supplied.

### Fixed

- Kept one roster name per live session across registrations and new provider sessions inside a T3 Code thread.

## 0.1.1 - 2026-10-02

### Added

- `--help` output and exit code `64` on unknown flags for `configure-hooks.ts` and `configure-mcp.ts`.
- T3 Code `statev2.sqlite` discovery in the register hook and `swarmail who`, plus expanded `docs/usage.md` guidance.

### Fixed

- Made `scripts/enable.sh` executable and skipped writing hook or MCP config files for hosts that are not installed.

## 0.1.0 - 2026-10-02

First public release.

### Added

- MCP mail server on `127.0.0.1:18765` with per-repository rosters, threaded inboxes, FTS5 search, acknowledgements, and advisory file reservations in SQLite.
- `swarmail` CLI for sending, reading, searching, and inspecting active sessions.
- Setup scripts and register hooks for Claude Code, Codex, Cursor, Grok, Antigravity, Devin, and OpenCode, wake hooks for Claude Code and Cursor, and an optional git reservation guard.
