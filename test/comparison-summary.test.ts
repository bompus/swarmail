import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const SERVERS = ["swarmail", "agentbus", "inbox", "python", "rust", "relay"];
const PUBLISHED = ["summary.json", "comparison-rounds.json"].map((name) =>
  join(ROOT, "bench/results", name),
);

test("summarize refuses a run whose server changed between rounds, before it writes the published files", () => {
  const run = mkdtempSync(join(tmpdir(), "comparison-"));
  const before = PUBLISHED.map((path) => readFileSync(path, "utf8"));
  try {
    const build = { identity: "v1", binary_sha256: "aaaa" };
    for (const round of [1, 2, 3]) {
      for (const product of SERVERS) {
        mkdirSync(join(run, `${round}-${product}`));
        writeFileSync(
          join(run, `${round}-${product}`, "result.json"),
          JSON.stringify({
            product,
            ...build,
            ...(product === "swarmail" && round === 2 ? { binary_sha256: "bbbb" } : {}),
            metrics: {},
            bun: "1.5.0",
            corpus: { agents: 40, seed_messages: 250 },
            signatures: { stored_messages: 1560 },
            latency: { calls: 300 },
          }),
        );
      }
    }
    mkdirSync(join(run, "startup"));
    writeFileSync(
      join(run, "startup", "builds.json"),
      JSON.stringify(Object.fromEntries(SERVERS.map((name) => [name, build]))),
    );
    const result = Bun.spawnSync(
      [process.execPath, "bench/comparison/summarize.ts", run, "0.11.1", "2026-12-22"],
      { cwd: ROOT },
    );
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr.toString()).toContain(
      "swarmail: rounds 1 to 3 and startup ran different builds",
    );
    expect(PUBLISHED.map((path) => readFileSync(path, "utf8"))).toEqual(before);
  } finally {
    rmSync(run, { recursive: true, force: true });
  }
});
