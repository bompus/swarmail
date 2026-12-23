import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadExpectedFigures } from "../bench/check-benchmarked.ts";
import { generateBenchmarkAssets } from "../bench/make-assets.ts";
import { CHART_THEMES } from "../bench/make-svg-helpers.ts";
import { generateBanners } from "../scripts/make-banners.mjs";

const rootDir = fileURLToPath(new URL("..", import.meta.url));
const docsDir = join(rootDir, "docs");
const assetsDir = join(docsDir, "assets");
const temps: string[] = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function relativeLuminance(hex: string): number {
  const clean = hex.replace(/^#/, "");
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('every generated SVG chart and banner has role="img", unique title/desc ids, and no NaN', () => {
  const svgFiles = [
    ...readdirSync(docsDir)
      .filter((f) => f.endsWith(".svg"))
      .map((f) => join(docsDir, f)),
    ...readdirSync(assetsDir)
      .filter((f) => f.endsWith(".svg"))
      .map((f) => join(assetsDir, f)),
  ];
  expect(svgFiles.length).toBeGreaterThanOrEqual(5);

  const seenIds = new Set<string>();
  for (const file of svgFiles) {
    const svg = readFileSync(file, "utf8");
    expect(svg, `${file}: missing role="img"`).toMatch(/\brole="img"/);
    const labelledBy = svg.match(/\baria-labelledby="([^"]+)"/);
    expect(labelledBy?.[1], `${file}: missing aria-labelledby`).toBeTruthy();
    const [titleId, descId] = labelledBy![1]!.trim().split(/\s+/);
    expect(titleId && descId, `${file}: aria-labelledby must name title and desc ids`).toBeTruthy();
    expect(seenIds.has(titleId!), `duplicate SVG title id: ${titleId}`).toBe(false);
    expect(seenIds.has(descId!), `duplicate SVG desc id: ${descId}`).toBe(false);
    seenIds.add(titleId!);
    seenIds.add(descId!);

    const titleMatch = svg.match(new RegExp(`<title id="${titleId}">([^<]+)</title>`));
    const descMatch = svg.match(new RegExp(`<desc id="${descId}">([^<]+)</desc>`));
    expect(titleMatch?.[1], `${file}: missing non-empty <title>`).toBeTruthy();
    expect(descMatch?.[1], `${file}: missing non-empty <desc>`).toBeTruthy();
    expect(descMatch![1], `${file}: <desc> contains NaN`).not.toMatch(/\bNaN\b/);
    expect(svg, `${file}: avoid <tspan> overlap in generated SVGs`).not.toContain("<tspan");
  }
});

test("benchmark SVG theme text/background pairs meet WCAG AA (>= 4.5:1) in both themes", () => {
  for (const mode of ["dark", "light"] as const) {
    const t = CHART_THEMES[mode];
    const pairs: [string, string, string][] = [
      ["text on bg", t.text, t.bg],
      ["text on panelBg", t.text, t.panelBg],
      ["text on stripBg", t.text, t.stripBg],
      ["muted on bg", t.muted, t.bg],
      ["muted on panelBg", t.muted, t.panelBg],
      ["oursText on panelBg", t.oursText, t.panelBg],
      ["stripBadgeText on stripBadgeBg", t.stripBadgeText, t.stripBadgeBg],
      ["pillText on pillBg", t.pillText, t.pillBg],
    ];
    for (const [label, fg, bg] of pairs) {
      const ratio = contrastRatio(fg, bg);
      expect(
        ratio,
        `${mode} ${label} (${fg} on ${bg}) = ${ratio.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("committed benchmark SVGs match bench/make-assets.ts output and carry live summary strips", () => {
  const exp = loadExpectedFigures(rootDir);
  const dir = mkdtempSync(join(tmpdir(), "swarmail-bench-svgs-"));
  temps.push(dir);
  const generated = generateBenchmarkAssets({
    summaryPath: join(rootDir, "bench", "results", "summary.json"),
    outDir: dir,
  });
  expect(generated).toEqual(["benchmark-dark.svg", "benchmark-light.svg"]);

  for (const file of generated) {
    const committed = readFileSync(join(docsDir, file), "utf8");
    const fresh = readFileSync(join(dir, file), "utf8");
    expect(committed, `docs/${file} differs from bench/make-assets.ts output`).toBe(fresh);
    expect(committed).toContain(">Summary</text>");
    expect(committed).toContain(`Send: ${exp.lead.sendMs} ms`);
    expect(committed).toContain(`Search: ${exp.lead.searchMs} ms`);
    expect(committed).toContain(`Idle RSS: ${exp.lead.idleMiB} MiB`);
  }
});

test("bench/make-assets.ts scopes strictly to the selected campaign and omits missing metrics without NaN", () => {
  const dir = mkdtempSync(join(tmpdir(), "swarmail-bench-scoped-"));
  temps.push(dir);
  const base = JSON.parse(readFileSync(join(rootDir, "bench", "results", "summary.json"), "utf8"));
  base.comparison.commitShort = "1234567";
  base.comparison.runtime = "Bun 9.9.9";
  base.comparison.servers.swarmail.latencyMs.send = 1.23;
  base.comparison.servers.swarmail.latencyMs.search = null;
  base.comparison.servers.swarmail.idleMemoryMiB = 44.4;
  base.comparison.servers.agentbus.inReadmeCharts = false;
  base.comparison.servers["project-relay"].idleMemoryMiB = 22.2;
  const customSummary = join(dir, "custom-summary.json");
  const outDir = join(dir, "out");
  writeFileSync(customSummary, JSON.stringify(base, null, 2));

  const run = Bun.spawnSync([
    process.execPath,
    join(rootDir, "bench", "make-assets.ts"),
    customSummary,
    outDir,
  ]);
  expect(run.exitCode).toBe(0);

  const dark = readFileSync(join(outDir, "benchmark-dark.svg"), "utf8");
  expect(dark).toContain("Swarmail and three other agent-mail servers");
  expect(dark).toContain("comparing Swarmail with three other agent-mail servers");
  expect(dark).toContain("×N: value relative to Swarmail");
  expect(dark).not.toContain("times slower");
  expect(dark).toContain("Send: 1.2 ms");
  expect(dark).toContain("Idle RSS: 44 MiB");
  expect(dark).toContain("Bun 9.9.9, 1234567");
  expect(dark).not.toContain("Search:");
  expect(dark).toContain("Swarmail (not measured)");
  expect(dark).not.toContain("Swarmail (no search tool)");
  expect(dark).toContain(">not measured</text>");
  expect(dark).toContain("Project Relay (no search tool)");
  expect(dark).toContain(">no search tool</text>");
  expect(dark).not.toMatch(/\bNaN\b/);
});

test("committed SVG banners match scripts/make-banners.mjs output and READMEs reference them", () => {
  const dir = mkdtempSync(join(tmpdir(), "swarmail-banners-"));
  temps.push(dir);
  const generated = generateBanners({ outDir: dir, renderPng: false });
  expect(generated).toEqual(["banner-dark.svg", "banner-light.svg", "social-preview.svg"]);

  for (const file of generated) {
    const committed = readFileSync(join(assetsDir, file), "utf8");
    expect(committed, `docs/assets/${file} differs from scripts/make-banners.mjs output`).toBe(
      readFileSync(join(dir, file), "utf8"),
    );
    if (file.startsWith("banner-")) {
      expect(committed, `docs/assets/${file} should use the shared 84px/800 wordmark`).toContain(
        'font-size="84" font-weight="800"',
      );
    }
  }

  const readme = readFileSync(join(rootDir, "README.md"), "utf8");
  expect(readme).toMatch(
    /srcset="https:\/\/raw\.githubusercontent\.com\/bompus\/swarmail\/HEAD\/docs\/assets\/banner-dark\.svg(?:\?v=\d+)?"/,
  );
  expect(readme).toMatch(/src="docs\/assets\/banner-light\.svg(?:\?v=\d+)?"/);
  expect(readme).toMatch(
    /srcset="https:\/\/raw\.githubusercontent\.com\/bompus\/swarmail\/HEAD\/docs\/benchmark-dark\.svg(?:\?v=\d+)?"/,
  );
  // GitHub drops a <picture> inside a link, so the chart would stay light in dark mode.
  expect(readme).not.toMatch(/<a\b[^>]*>\s*<picture\b/);
  expect(readme).toMatch(/src="docs\/benchmark-light\.svg(?:\?v=\d+)?"/);
  expect(readme).not.toMatch(/docs\/assets\/(?:banner|benchmark)-(?:dark|light)\.png/);

  const npmReadme = readFileSync(join(rootDir, "packages", "mcp-relay", "README.md"), "utf8");
  expect(npmReadme).toMatch(
    /srcset="https:\/\/raw\.githubusercontent\.com\/bompus\/swarmail\/main\/docs\/assets\/banner-dark\.svg(?:\?v=\d+)?"/,
  );
  expect(npmReadme).toMatch(
    /src="https:\/\/raw\.githubusercontent\.com\/bompus\/swarmail\/main\/docs\/assets\/banner-light\.svg(?:\?v=\d+)?"/,
  );
  // Legacy PNG banners stay on main so already-published npm READMEs keep working images.
  expect(existsSync(join(assetsDir, "banner-dark.png"))).toBe(true);
  expect(existsSync(join(assetsDir, "banner-light.png"))).toBe(true);

  const cliOut = mkdtempSync(join(tmpdir(), "swarmail-banners-cli-"));
  temps.push(cliOut);
  const okCli = Bun.spawnSync([
    process.execPath,
    join(rootDir, "scripts", "make-banners.mjs"),
    "--out",
    cliOut,
  ]);
  expect(okCli.exitCode).toBe(0);
  expect(readFileSync(join(cliOut, "banner-dark.svg"), "utf8")).toBe(
    readFileSync(join(assetsDir, "banner-dark.svg"), "utf8"),
  );
  const badCli = Bun.spawnSync([
    process.execPath,
    join(rootDir, "scripts", "make-banners.mjs"),
    "--unknown",
  ]);
  expect(badCli.exitCode).toBe(1);
});

test("local markdown and image links in public docs resolve to existing files", () => {
  const docs = [
    join(rootDir, "README.md"),
    join(rootDir, "SECURITY.md"),
    join(rootDir, "PRIVACY.md"),
    ...["benchmarks", "commands", "hooks", "install", "remote-machines", "settings"].map((name) =>
      join(rootDir, "docs", `${name}.md`),
    ),
    join(rootDir, "docs", "assets", "README.md"),
    join(rootDir, "CONTRIBUTING.md"),
  ];
  const broken: string[] = [];
  for (const file of docs) {
    const text = readFileSync(file, "utf8").replace(/```[\s\S]*?```/g, "");
    const targets = [
      ...Array.from(text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g), (m) => m[1]!),
      ...Array.from(text.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g), (m) => m[1]!),
    ];
    for (const raw of targets) {
      if (
        raw.startsWith("http://") ||
        raw.startsWith("https://") ||
        raw.startsWith("mailto:") ||
        raw.startsWith("#")
      ) {
        continue;
      }
      const cleanPath = raw.split("#")[0]!.split("?")[0]!;
      if (!cleanPath) {
        continue;
      }
      const resolved = resolve(dirname(file), cleanPath);
      if (!existsSync(resolved)) {
        broken.push(`${file}: broken local link "${raw}"`);
      }
    }
  }
  expect(broken).toEqual([]);
});
