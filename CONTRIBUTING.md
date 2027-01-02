# Contributing

Issues and pull requests are welcome: a bug in the server, the `swarmail`
command or a setup script, support for another agent host, or a line in
`docs/usage.md` that agents misread.

## What fits

Swarmail is a local server for one machine by default: no accounts, and
nothing listens beyond the loopback address until the owner sets
`SWARMAIL_HOST` with a bearer token, which adds one listener on the address the
owner names (a private-network address is the intended choice) and nothing wider. Leave out names of private projects or repositories, local paths,
home directories and credentials, including in test fixtures.

Inside T3 Code, Swarmail prefers T3 Code's own thread messaging, delegated tasks
and queue to a feature of its own. It keeps what T3 Code does not provide: mail
that outlives a run and can be searched across sessions and hosts, read and
acknowledgement receipts, file reservations, and sessions outside T3 Code. A gap is not always bridged. Leaving
it open can be the better decision than a Swarmail feature that competes with
T3 Code's cross-thread communication or orchestration. A pull request that adds
or widens a T3 Code integration names the T3 Code feature that does not cover
the need and says why the gap is not left open.

When you change `docs/usage.md` or the tool descriptions, say in the pull
request which agent behavior it changes and how you saw it, such as a quoted
reply from an agent that read the old and the new text.

## Setup

Run `bun run check` and `bun run test`. CI runs them too.
`bun run check` needs Bun 1.4.4 or later for `bun fmt` and `bun check`. It also runs `shellcheck` and `shfmt` on the shell scripts, so
install both first (CI uses shellcheck 0.11.0 and shfmt 3.15.0).
On macOS, run `sudo ifconfig lo0 alias 127.0.0.2` once after each restart: the
remote-listener tests need that second loopback address.

## Pull requests

- Keep a change to one topic. A bug fix has a test that fails before the fix.
- A change that users will notice since the last release gets a line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md),
  or changes the line it belongs to. Before the first release, only a new feature does.
- Never commit credentials, customer data, or the names or paths of private projects.
- If you changed the README or `docs/usage.md`, rerun `evals/docs-check`
  (its README says how) and read the failures.

## Building

`bun scripts/build.ts --if-stale` rebuilds the binary only when a source file,
the dependency manifest or lockfile, the bytecode-order profile, the build
script, or the Bun version changed. Restart the unit
to load a new build.

The build passes `scripts/swarmail.order` to Bun's `--bytecode-order` (Bun 1.4.3 or later; earlier versions ignore it).
After a change to what the server runs at start-up or in its common calls, record the profile again with
`bun scripts/train-bytecode-order.ts` and commit the new file. A profile from older sources still applies, because Bun
matches functions by a hash of their syntax.

Bun's formatter checks authored Markdown, HTML, JSON, JSONC, YAML, TOML and CSS as well
as JavaScript and TypeScript. The generated dependency lockfile stays
excluded. Package fields and dependency maps are sorted; script order is
preserved.

[Archived validator research](https://github.com/bompus/swarmail/blob/d55186b117c66bc522f4d2b4b041cd949eb0dc73/docs/research/validators-2026-10-06.md)
records the generated/runtime comparison, TypeBox compatibility findings and the
limits of the measurements for the tested mail contracts.

## Speed

A pull request that changes `src/` also runs `bun run count` on GitHub. It counts the processor instructions of the
common tool calls, of starting the server and of loading the hooks. It fails when a call needs over 3% more than in the
last release, or a start over 10% more. On Linux with `perf`, you can run it yourself in less than a minute.

It sees only its own cases. When you make something else faster, add a case to `scripts/count-case.ts` and its number of
turns to `scripts/lib/instructions.ts`. Fewer instructions are mostly, but not always, less time, and the count leaves
out what the system does, such as writing to the disk: a claim about speed still needs a measured time
([bench/comparison](bench/comparison/README.md)).

## How changes land

The maintainer lands pull requests, and your commits keep you as their author.
They are rebased onto `main`, which is then fast-forwarded. Contributions are licensed under the MIT licence in
`LICENSE`. When you adapt someone else's work, credit it in
`THIRD_PARTY_NOTICES.md` and beside the adapted text.

## Releasing

The maintainer cuts each release from `main`. Before the version pull request
in step 1 merges, and so before anything is tagged or published, review the
public materials against the version being released. This follows the
house-rules rule "Release batching", which asks for that audit. Land every
correction first, and note the materials checked and the evidence for their
claims in the pull request. A release whose code, build flags, bytecode
order or Bun version differ from the measured ones needs a new benchmark run, in
step 2. Comments do not count, and a change between releases needs no run.

- Whether what Swarmail says it is still matches what it does. Read the
  changelog since the last release and list each change in where Swarmail
  runs, who can reach it or what it stores, then find every public file that
  states the old fact: descriptions, plugin listings, banners and their alt
  text, the social preview, the GitHub repository description and the server
  instructions agents read. `bun run check` and `bun run check:published`
  catch the wording listed in `scripts/lib/brand.ts` (`scripts/check-public.ts`
  reads the files it names); add a phrase there when a
  change makes a new one stale.
- The README, including every sentence that names a version, a count or a
  tested host, and the feature comparison in `docs/benchmarks.md`.
  If this release changed the README or `docs/usage.md`, rerun
  `evals/docs-check` (its README says how) and read the failures.
- `docs/benchmarks.md` and the benchmark numbers and charts in the README,
  including the version they were measured on. `bun run check:docs`
  (included in `bun run check` and CI) verifies the headline and table figures in
  `README.md`, `docs/settings.md` and `docs/benchmarks.md` directly against `bench/results/summary.json`,
  and `bun run check:benchmarked` (run by the Release workflow) also verifies
  that the code and the build are those that were measured. To measure again, follow
  `bench/comparison/README.md`; its `summarize.ts` writes `summary.json`.
- Graphics in `docs/assets/` (banner, GitHub social preview, benchmark
  charts, demo recording) and their alt text. `docs/assets/README.md` says how
  the social preview reaches GitHub.
- `packages/mcp-relay/README.md`, which npm shows, and the descriptions in
  `package.json`, `packages/mcp-relay/package.json`, `server.json` and
  `glama.json`.
- The listing text under "Listings" below.
- The release announcement, which is the `CHANGELOG.md` section that becomes
  the GitHub release notes. It must cover every change in the release.

Then measure the last commit before the version pull request against the last
release, on Linux with `perf` and Node.js. [`bench/metrics.json`](bench/metrics.json) lists
what to compare: the time of the common tool calls, hooks and commands, memory,
sizes, build times and instructions. `bun bench/metric.ts <checkout> <group>` gives the
numbers of one version, once its binary is built with the `build` command of the
list. The runs of both versions go into `bench/results/release-metrics.json`. A
release with a row that got worse needs the maintainer's agreement. A change that
adds something users do adds a row.

1. Open a pull request that sets `version` in `package.json`,
   `packages/mcp-relay/package.json`, `gemini-extension.json` and both version
   fields in `server.json` to the same `X.Y.Z`. Rename the `Unreleased`
   heading in `CHANGELOG.md` to `X.Y.Z - YYYY-MM-DD`. `bun run check` rejects version drift.
2. After it lands, run `bun run check:benchmarked`. If it asks for a new run,
   measure that commit as `bench/comparison/README.md` says, and land the results
   in a pull request of their own.
   Then tag the newest commit on `main` `vX.Y.Z` and push the tag. The
   [Release workflow](.github/workflows/release.yml) takes it from there. It
   stops unless the tag matches the version in `package.json` and its commit is
   on `main`, and runs `bun run check` and `bun test`. It then
   publishes the npm package
   [`swarmail-mcp`](https://www.npmjs.com/package/swarmail-mcp) with
   provenance, publishes the MCP registry metadata, publishes a GitHub release
   marked latest with the `CHANGELOG.md` section as its notes, and runs
   `bun run check:published`. It stores no npm token: npm trusted publishing
   and the MCP registry's GitHub login both use the run's OpenID Connect
   identity.
3. Watch the run. If it stops part way, fix the cause on `main`, then run the
   workflow again for the same tag: on GitHub, Actions, Release, Run workflow,
   branch `main`, tag `vX.Y.Z`. Do not use "Re-run failed jobs": that runs the
   workflow file from the tag's commit, which has none of the fix. The new run
   skips an npm version npm already has and waits about 15 minutes for npm to
   show it before the registry step. The MCP registry and GitHub refuse a
   version they already have, so a run that stopped after one of them
   published finishes the rest by hand: `mcp-publisher login github` then
   `mcp-publisher publish` in the repository root, and `gh release create`.
4. The workflow's last step is `bun run check:published`. It asks GitHub, npm
   and the MCP registry which version each shows as latest and exits 1 unless
   all three show `X.Y.Z`. Until it exits 0 the release is incomplete, whatever
   is already on GitHub: say so, and do not announce it. Run it yourself after
   publishing by hand. The script cannot read Glama or the other listings;
   steps 5 and 6 cover them.
5. Check that Glama's admin Releases page lists `X.Y.Z`. With Auto-Release
   enabled, Glama builds and publishes it after the GitHub release. Its public
   listing and scores can update later. If Auto-Release is off, use the
   [admin page](https://glama.ai/mcp/servers/bompus/swarmail/admin/dockerfile)
   to Sync Server, then Deploy. When the build test passes, click Make Release
   and enter `X.Y.Z`. The saved build spec (build steps
   `["npm install -g bun@1.4.2"]`, CMD `["bun", "scripts/glama.ts"]`) needs a
   change only when the Bun version the server needs (`engines.bun` in `package.json`) or
   `scripts/glama.ts` changes. CI runs a newer Bun for `bun check`, which the server does not need.
6. Check every accepted listing in the next section. Update by hand any that
   still shows an older version or outdated details.

The npm package must list the Release workflow as its trusted publisher, or the
workflow's `npm publish` fails: on npmjs.com, open `swarmail-mcp`, Settings,
Trusted Publisher, GitHub Actions, and enter owner `bompus`, repository
`swarmail`, workflow filename `release.yml` and no environment. Under allowed
actions, enable direct `npm publish`; a new configuration allows only
`npm stage publish` until you do. A new configuration expires unless its first
publish succeeds within two days, so create it just before the first tag, or
delete and recreate it if it expired. This is a one-time setting on the npm
account, so a pull request cannot make it.

## Listings

Swarmail is listed in these places. When you list it somewhere new, add it
here, so a release or a change to its description reaches every listing. Mark
a listing not yet submitted, or pending until it is accepted. `bun run check`
fails until every folder in `packages/` is named in this section.

- [npm `swarmail-mcp`](https://www.npmjs.com/package/swarmail-mcp): details
  come from `packages/mcp-relay/package.json` and its README. The Release
  workflow's `npm publish` updates it (step 2).
- [MCP Registry `io.github.bompus/swarmail`](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.bompus%2Fswarmail/versions/latest):
  details come from `server.json`. The Release workflow's `mcp-publisher publish`
  updates it (step 2).
- [Glama](https://glama.ai/mcp/servers/bompus/swarmail): details come from the
  GitHub repository and `glama.json`. Auto-Release builds each release
  (step 5). Edit the build spec and details on the admin page.
- [MCPRush](https://mcprush.com/bompus/swarmail-mcp): an owner-claimed
  listing of the npm package. It follows the latest npm version, so releases
  need no change. Edit it while signed in as its owner.
- [Awesome MCP Servers](https://github.com/punkpeye/awesome-mcp-servers): one
  line under Communication in that repository's `README.md`, added in
  [#16031](https://github.com/punkpeye/awesome-mcp-servers/pull/16031). It
  shows no version, so releases need no change. To change its description or
  tags, open a pull request there that edits that line.
- [MCP Servers](https://mcpservers.org/servers/bompus/swarmail): submitted
  through the free form at <https://mcpservers.org/submit> with the name,
  description and repository URL from this repository and the MCP Registry name
  above. The page shows the description from the form, the Communication
  category and this repository's README, and no version, so releases need no
  change. To change it, use the page's "Request update" link.
- [Gemini CLI extensions gallery](https://geminicli.com/extensions/): the
  `gemini-extension.json` at the repository root, which adds the `swarmail` MCP
  server through the relay in `packages/mcp-relay`. People install it with `gemini
  extensions install https://github.com/bompus/swarmail`; `docs/install.md` says so.
  Gemini CLI installs the latest GitHub release when a repository has one, so a
  change to the manifest reaches users with the next release. The gallery's
  crawler finds the repository by its `gemini-cli-extension` topic and
  validates the manifest. The manifest's `version` is set in step 1 of
  Releasing; `bun run check` fails until it matches.
- Claude Code plugin marketplace: this repository, through
  `.claude-plugin/marketplace.json` and the plugin in
  `packages/claude-plugin/`. People add it with
  `claude plugin marketplace add bompus/swarmail`. The plugin has no version,
  so Claude Code treats each new commit as an update and releases need no
  change. Its `relay.mjs` is a copy of `packages/mcp-relay/index.mjs`;
  `bun run check` fails until a change to one is copied to the other.
- Anthropic's plugin directory (pending): the same plugin, submitted in the
  developer portal at <https://claude.ai/directory/manage> with plugin path
  `packages/claude-plugin`, following `main`. The directory scans new commits
  on `main`; a version that passes goes live when it is published from the
  plugin's page in the portal, or by itself once auto-publish is on.
  The listing's icon is `packages/claude-plugin/.claude-plugin/icon.png`; the
  directory took it at submission and ignores later changes to it.
- Codex plugin marketplace: this repository, through
  `.agents/plugins/marketplace.json` and the plugin in
  `packages/codex-plugin/`. People add it with
  `codex plugin marketplace add bompus/swarmail`. Its `relay.mjs` is another
  copy of `packages/mcp-relay/index.mjs`, checked the same way.
- OpenAI plugin directory (not yet submitted): the skill-only package in
  `packages/openai-plugin/`, uploaded as a ZIP at
  <https://platform.openai.com/plugins> under a verified developer identity.
  The portal rejected the upload of this package with "We are not accepting
  more skills-only submissions at this time", although OpenAI's submission
  guide still describes skills-only plugins, so the package waits until the
  portal takes it. The upload also asked for a terms of service URL, which the
  package lacks, and for listing text that names no other AI assistant or
  platform, which `plugin.json` does not yet meet. Swarmail cannot take the
  remote-server route, because it is software you run yourself, not a hosted server.
  It does not follow this repository: when the skill, icon or listing text in
  `plugin.json` changes, raise its `version` and upload a new ZIP. Releases need
  no change otherwise. Its privacy policy link points at `PRIVACY.md`.
- Cursor Marketplace (pending): the plugin in `packages/cursor-plugin/`,
  listed by `.cursor-plugin/marketplace.json`, submitted at
  <https://cursor.com/marketplace/publish> while signed in to Cursor. The
  plugin has no version and points at the local server, so releases need no
  change. Cursor reviews each update to the plugin before publishing it.
- [Cursor Directory](https://cursor.directory/plugins/swarmail), which now opens
  as Grok Build Directory: the plugin in `packages/cursor-plugin/`, listed since
  December 2026. It was submitted at <https://cursor.directory/plugins/new> while
  signed in with GitHub: "Scan repo" on this repository, then the name,
  description and MCP component text edited in the form. It shows no version, so
  releases need no change. Its text lives on the site, not in this repository,
  and it is not known how to edit it after publishing.

## Conduct

Participation is covered by the [Code of Conduct](CODE_OF_CONDUCT.md).
