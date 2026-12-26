# Agent notes

Swarmail is a Bun and TypeScript MCP server. The README says what it does and
`CONTRIBUTING.md` has the checks and release steps; this file lists only what an agent
working in this repository needs on top of those.

## Checks

```bash
bun install
bun run check   # release, public-text, format, lint, type and shell checks
bun run test    # bun test with 12 parallel workers (BUN_TEST_WORKERS sets another count)
```

`bun run check` also runs `shellcheck` and `shfmt` on the shell scripts, so both
must be installed. `bun test` starts the stdio relay (`packages/mcp-relay`) with
`node`, so Node.js 18 or later must be on the path. Run the checks bare or redirected to a log you read after they
exit. CI runs the same checks on Linux, macOS and Windows; on Windows it runs
`bun test --timeout 60000`, because several tests approach Bun's five-second
default there, so use that command on Windows.

## Landing

The maintainer lands pull requests; contributors' commits keep their author (see CONTRIBUTING.md).

When you land for the maintainer, open a pull request for the record. Once its checks pass and the review of its exact
head is clean, fast-forward `main` to that head and delete the branch, with the maintainer's landing script where there
is one. When that script refuses, fix the cause; do not push around it.

GitHub's merge buttons and any command that merges through GitHub (`gh pr merge`, the merge API) are off limits, because
they write the account's profile name into the public history.

Commits you write on the maintainer's behalf, on any branch, carry `bompus <bompus@users.noreply.github.com>` as author
and committer, because the push keeps them as they are. Set it per commit with
`git -c user.name=bompus -c user.email=bompus@users.noreply.github.com commit`. To land an outside contributor's pull
request, rebase it onto `main` with that committer identity and push the result to its branch. If you cannot push there,
close the pull request with a comment naming the landing commit.

## Releases

`CHANGELOG.md` says what is different for users since the last release. A change they will notice gets an entry under
`Unreleased` in the same commit, or changes the entry it belongs to. Before the first release, the changelog only lists
what the project does, under `### Added`, and a fix or a speed-up gets no entry.

Publishing, tagging and announcing wait for the maintainer's go. The steps are in `CONTRIBUTING.md`.

## Public repository

Write nothing that names a private project, private repository, local path, home directory, customer data or credential. That
includes test fixtures.

## Rules that no lint states

- `scripts/check-public.ts` fails on wording from when Swarmail served one machine
  only. When a change alters where Swarmail runs, who can reach it or what it
  stores, add the phrases it makes stale to `scripts/lib/brand.ts`.
- A change to `docs/usage.md` or a tool description changes what agents do. Say in
  the pull request which behavior changed and how you saw it.
- After a change to the README or `docs/usage.md`, rerun `evals/docs-check` (its
  README says how) and read the failures.
- Run JavaScript and TypeScript with Bun. `scripts/build.ts` builds the server
  binary; restarting a running Swarmail unit to load it is the owner's step.
- Dependency versions are exact. Dependabot opens the updates, and the lockfile
  changes with them.
