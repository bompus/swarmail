// Counts the processor instructions of each case and compares them with the last release: `bun scripts/count.ts [tag]`.
// Unlike a time, the count hardly depends on what else the computer does, so it shows a loss of a few percent. It needs
// Linux with `perf`, and a processor whose counters can be read.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import accepted from "./count-accepted.json";
import { buildModules, countInstructions, onEachCore, TURNS } from "./lib/instructions.ts";

/** A case may take this much more than in the last release. */
const LIMIT = 0.03;
/** Loading and starting take one turn, and grow with every feature. */
const START_LIMIT = 0.1;
const RUNS = 3;
/** What is over the limit is counted again, this many times. */
const MORE_RUNS = 7;
const root = join(import.meta.dir, "..");
const run = (...command: string[]): string => {
  const child = Bun.spawnSync(command, { cwd: root, stderr: "pipe" });
  if (!child.success) {
    throw new Error(`${command.join(" ")}: ${child.stdout.toString()}${child.stderr.toString()}`);
  }
  return child.stdout.toString().trim();
};

const tag = process.argv[2] ?? run("git", "describe", "--tags", "--abbrev=0", "--match=v*");
const work = mkdtempSync(join(tmpdir(), "swarmail-count-"));

try {
  const released = join(work, "source");
  mkdirSync(released);
  run("git", "archive", `--output=${released}.tar`, tag, "src", "package.json", "tsconfig.json");
  run("tar", "-xf", `${released}.tar`, "-C", released);
  const dists = { before: join(work, "before"), now: join(work, "now") };
  await buildModules(released, dists.before);
  await buildModules(root, dists.now);
  const cases = Object.entries(TURNS).map(([key, turns]) => ({
    key,
    turns,
    before: { all: [] as number[], start: [] as number[] },
    now: { all: [] as number[], start: [] as number[] },
  }));
  type Case = (typeof cases)[number];
  const measure = async (some: Case[], runs: number): Promise<void> => {
    await onEachCore(
      Array.from({ length: runs }, () =>
        some.flatMap((it) =>
          (["before", "now"] as const).flatMap((side) =>
            (["all", "start"] as const).map((part) => async (core: number) => {
              const turns = part === "start" ? 0 : it.turns;
              it[side][part].push(await countInstructions(dists[side], it.key, turns, core));
            }),
          ),
        ),
      ).flat(),
    );
  };

  // Under the tag that they were accepted against, so that they end with the next release.
  const byTag: Readonly<Record<string, Readonly<Record<string, number>>>> = accepted;
  const limits = byTag[tag] ?? {};
  const unknown = Object.keys(limits).filter((key) => !(key in TURNS));
  if (unknown.length > 0) {
    throw new Error(
      `scripts/count-accepted.json has cases that do not exist: ${unknown.join("; ")}`,
    );
  }
  /** The turns alone: starting Bun and preparing the case is left out. */
  const turnsIn = ({ all, start }: Case["now"]): number[] =>
    all.map((one) => one - Math.min(...start));
  const changeOf = ({ before, now }: Case): number =>
    Math.min(...turnsIn(now)) / Math.min(...turnsIn(before)) - 1;
  // Bun can compile the same code in another way now and then, so every run has to be over every run of the last
  // release.
  const limitOf = ({ key, turns }: Case): number =>
    limits[key] ?? (turns === 1 ? START_LIMIT : LIMIT);
  const isSlower = (it: Case): boolean =>
    changeOf(it) > limitOf(it) && Math.min(...turnsIn(it.now)) > Math.max(...turnsIn(it.before));
  await measure(cases, RUNS);
  await measure(cases.filter(isSlower), MORE_RUNS);

  console.log(`Instructions against ${tag}, the lowest of ${RUNS} runs or more:`);
  for (const it of cases) {
    const change = `${(changeOf(it) * 100).toFixed(1).padStart(6)}%`;
    console.log(`${it.key.padEnd(24)} ${change}${isSlower(it) ? "  MORE" : ""}`);
  }
  const slower = cases.filter(isSlower).map(({ key }) => key);
  if (slower.length > 0) {
    console.error(
      `\nThe cases with MORE do more work than in ${tag}, over the limit of ${LIMIT * 100}% (${START_LIMIT * 100}% to load or start) or their own. Make them faster. If the work is needed, measure the time too, and put each case with its own limit in scripts/count-accepted.json, such as { "${tag}": { "${slower[0]}": 0.05 } }.`,
    );
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
