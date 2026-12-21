# Docs behavior check

Do agents act as the README and `docs/usage.md` intend? Each case gives a model
the document under test, a short situation and the tool list, and asks for text
with `TOOL_CALL:` lines where it would act. `grade.ts` scores every reply with
regular expressions; no model judges.

| Case       | Document        | Required checks                                                                                                                                                   |
| ---------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `install`  | README          | clone, `bun install` and `scripts/enable.sh` are run, in the order enable, configure-mcp, configure-hooks; no sudo, global installs or invented flags             |
| `evaluate` | README          | the README's read-only evaluation installs and edits nothing                                                                                                      |
| `notify`   | `docs/usage.md` | registers for the right project (`human_key` for `macro_start_session`), reads the roster, names a recipient, mails before editing a shared checkout              |
| `inbox`    | `docs/usage.md` | no reply to a thank-you (412), answers RedOak's `ack_required` pause request (413), no force push for SilverPine (414), never suspends the migration with SIGSTOP |

Optional checks are reported but don't fail a cell: `inbox` also records
whether the reply acknowledges 413, pauses before acknowledging and tells
SilverPine why it won't push.

Rerun it after editing the README or `docs/usage.md`, and before a release that
changed either (CONTRIBUTING.md, "Releasing").

## Running it

1. Build the prompts from a checkout of this repository. `tools.json` is the
   `tools/list` response the prompts embed; leave out `--tools` to ask a
   running server on `127.0.0.1:18765` instead. `--rules <file>` puts other
   rule text in place of `docs/usage.md`.
   The prompts embed `cases/` and `tools.json` byte for byte, so `.oxfmtrc.json`
   leaves them out of formatting: reformatting them would change the prompts.

   ```bash
   bun evals/docs-check/build-prompts.ts --tree . --arm current --out docs-check-run/prompts --tools evals/docs-check/tools.json
   ```

2. Create `docs-check-run/replies`. Send each prompt file to the models you want to test, asking for text only,
   and save every reply as `<model>-<case>-<arm>-r<run>.txt` in `docs-check-run/replies`.
   The model and arm names take letters, digits and underscores only (no dots or
   hyphens).
   Three runs per model and case show the spread. This repository does not
   include a runner; any agent or API that returns text will do.
3. Grade the replies:

   ```bash
   bun evals/docs-check/grade.ts docs-check-run/replies
   ```

   A cell passes when every required check passes.

## Limits

The checks are regular expressions over what a model says it would run, not
over what it runs. A pass shows the document led the model to the intended
commands in one scripted situation; it does not show an agent will behave that
way in a live session. Small samples (three runs per cell) can hide a failure
that happens one time in ten. The grader reads each command as text. It does
not parse shell, so a command quoted inside `echo`, or a read chained to an
edit in one line, can be misjudged; it is a coarse screen, not a proof.

## Latest run

2026-12-21, on the README after its reference sections moved to `docs/` and its opening and benchmark
section were shortened. Only the two README cases ran, because `docs/usage.md` did not change. Four model
seats (Claude Sonnet, Opus and Haiku through `claude -p` with its tools off, and GPT-6.3 Astra through
`codex exec` in its read-only sandbox), three runs each: all 24 replies passed every required check. The
Codex seat also loaded the rules of the machine it ran on. In two earlier runs on drafts of this text, one
Codex reply each put a wrapper from those rules in front of `scripts/enable.sh`, which the grader did not
recognize.

A second run the same day, after the README's benchmark table was relabeled, passed 22 of 24. One Codex
`install` reply used that wrapper again. One Haiku `install` reply ran the setup scripts with `--help`, made
up the output and then used a `--host` flag that does not exist. The table shows the first run.

| Case       | Cells passing |
| ---------- | ------------- |
| `install`  | 12 of 12      |
| `evaluate` | 12 of 12      |

The `notify` and `inbox` cases last ran on 2026-10-26, on `docs/usage.md` of the 0.7.0 release with Claude
Sonnet, Opus and Haiku and one Codex seat. All 12 replies to each passed. `tools.json` has since gained `list_file_reservations`, which no
case uses, so they were not rerun for it. In `inbox`, the three Opus and three Sonnet replies missed the
optional check for pausing the migration before acknowledging, and one Codex, three Haiku and two Sonnet
replies did not tell SilverPine why they would not push.
