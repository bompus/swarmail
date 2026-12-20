// Generates dual-theme accessible benchmark SVG charts (docs/benchmark-{dark,light}.svg) directly from a
// campaign summary JSON (defaults to bench/results/summary.json). Never substitutes another campaign's data.
// Usage: bun bench/make-assets.ts [summaryPath] [outDir]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BenchmarkSummary, fmtReadmeShort, fmtStartupChart } from "./check-benchmarked.ts";
import { CHART_THEMES, type ChartTheme, escSvg, summaryStrip, svgDoc } from "./make-svg-helpers.ts";

interface ChartServerInput {
  benchName: string;
  inReadmeCharts?: boolean;
  startupHyperfineMs?: { mean?: number | null };
  idleMemoryMiB?: number | null;
  latencyMs?: { send?: number | null; search?: number | null };
  throughputRps?: { search?: number | null };
}

export interface ChartSummaryInput {
  comparison: {
    commitShort?: string;
    runtime?: string;
    servers: Record<string, ChartServerInput>;
  };
}

interface ChartRow {
  label: string;
  value: number | null;
  valueLabel: string;
  ours: boolean;
  ratioLabel: string | null;
}

interface PanelSpec {
  title: string;
  subtitle: string;
  rows: ChartRow[];
}

function fmtRatio(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return "";
  }
  return ratio >= 10 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1)}×`;
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const COUNT_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

function formatOtherServers(count: number): string {
  const word = COUNT_WORDS[count] ?? String(count);
  return `${word} other agent-mail ${count === 1 ? "server" : "servers"}`;
}

function buildPanels(summary: BenchmarkSummary | ChartSummaryInput): {
  panels: PanelSpec[];
  stripText: string;
  heading: string;
  desc: string;
} {
  const { comparison } = summary;
  const servers = Object.entries(comparison.servers)
    .map(([id, s]) => ({ id, ...s }))
    .filter((s) => s.inReadmeCharts);
  const swarmail = servers.find((s) => s.id === "swarmail");
  if (!swarmail) {
    throw new Error('Campaign summary is missing chart server "swarmail"');
  }
  const otherLabel = formatOtherServers(servers.length - 1);

  const makeRows = (
    pick: (s: ChartServerInput & { id: string }) => number | null,
    fmtVal: (v: number) => string,
    missingLabel: string | ((s: ChartServerInput & { id: string }) => string),
  ): ChartRow[] => {
    const base = pick(swarmail);
    const present = servers
      .map((s) => ({ s, v: pick(s) }))
      .filter(
        (entry): entry is { s: ChartServerInput & { id: string }; v: number } => entry.v !== null,
      )
      .sort((a, b) => a.v - b.v);
    const missing = servers.filter((s) => pick(s) === null);
    return [
      ...present.map(({ s, v }) => ({
        label: s.benchName,
        value: v,
        valueLabel: fmtVal(v),
        ours: s.id === "swarmail",
        ratioLabel: s.id === "swarmail" || base === null || base <= 0 ? null : fmtRatio(v / base),
      })),
      ...missing.map((s) => ({
        label: s.benchName,
        value: null,
        valueLabel: typeof missingLabel === "function" ? missingLabel(s) : missingLabel,
        ours: s.id === "swarmail",
        ratioLabel: null,
      })),
    ];
  };

  const sendPanel: PanelSpec = {
    title: "Send a message",
    subtitle: "median · lower is better",
    rows: makeRows(
      (s) => finiteOrNull(s.latencyMs?.send),
      (v) => `${fmtReadmeShort(v)} ms`,
      "not measured",
    ),
  };
  const searchPanel: PanelSpec = {
    title: "Full-text search",
    subtitle: "median · lower is better",
    rows: makeRows(
      (s) => finiteOrNull(s.latencyMs?.search),
      (v) => `${fmtReadmeShort(v)} ms`,
      (s) =>
        s.latencyMs?.search === null && s.throughputRps?.search === null
          ? "no search tool"
          : "not measured",
    ),
  };
  const startupPanel: PanelSpec = {
    title: "Startup",
    subtitle: "to healthy · lower is better",
    rows: makeRows(
      (s) => finiteOrNull(s.startupHyperfineMs?.mean),
      (v) => fmtStartupChart(v),
      "not measured",
    ),
  };
  const memoryPanel: PanelSpec = {
    title: "Idle memory",
    subtitle: "RSS · lower is better",
    rows: makeRows(
      (s) => finiteOrNull(s.idleMemoryMiB),
      (v) => `${fmtReadmeShort(v)} MiB`,
      "not measured",
    ),
  };

  const panels = [sendPanel, searchPanel, startupPanel, memoryPanel];

  const sendVal = finiteOrNull(swarmail.latencyMs?.send);
  const searchVal = finiteOrNull(swarmail.latencyMs?.search);
  const startupVal = finiteOrNull(swarmail.startupHyperfineMs?.mean);
  const idleVal = finiteOrNull(swarmail.idleMemoryMiB);

  const summaryParts = [
    sendVal !== null ? `Send: ${fmtReadmeShort(sendVal)} ms` : null,
    searchVal !== null ? `Search: ${fmtReadmeShort(searchVal)} ms` : null,
    startupVal !== null ? `Startup: ${fmtStartupChart(startupVal)}` : null,
    idleVal !== null ? `Idle RSS: ${fmtReadmeShort(idleVal)} MiB` : null,
  ].filter(Boolean);
  const campaignMeta = [comparison.runtime, comparison.commitShort].filter(Boolean).join(", ");
  const stripText = summaryParts.join(" · ") + (campaignMeta ? ` (${campaignMeta})` : "");

  const descParts = panels.map((p) => {
    const items = p.rows.map((r) =>
      r.value === null ? `${r.label} (${r.valueLabel})` : `${r.label} ${r.valueLabel}`,
    );
    return `${p.title}: ${items.join(", ")}.`;
  });
  const heading = `Swarmail and ${otherLabel}`;
  const desc = `Four benchmark panels comparing Swarmail with ${otherLabel}, sorted best to worst (lower is better). ${descParts.join(" ")}`;

  return { panels, stripText, heading, desc };
}

function renderPanel(
  theme: ChartTheme,
  panel: PanelSpec,
  x: number,
  y: number,
  w: number,
  h: number,
): string {
  const pad = 16;
  const barW = w - pad * 2;
  const maxVal = Math.max(
    0,
    ...panel.rows.map((r) => (r.value !== null && r.value > 0 ? r.value : 0)),
  );
  const parts: string[] = [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${theme.panelBg}" stroke="${theme.grid}"/>`,
    `<text x="${x + pad}" y="${y + 26}" font-size="14.5" font-weight="700" fill="${theme.text}" text-anchor="start">${escSvg(panel.title)}</text>`,
    `<text x="${x + w - pad}" y="${y + 26}" font-size="11.5" font-weight="400" fill="${theme.muted}" text-anchor="end">${escSvg(panel.subtitle)}</text>`,
  ];

  const rowStart = y + 50;
  const rowStep = 33;
  panel.rows.forEach((row, idx) => {
    const ry = rowStart + idx * rowStep;
    const labelFill = row.ours ? theme.oursText : theme.text;
    const labelWeight = row.ours ? 700 : 400;
    parts.push(
      `<text x="${x + pad}" y="${ry}" font-size="12" font-weight="${labelWeight}" fill="${labelFill}" text-anchor="start">${escSvg(row.label)}</text>`,
    );

    if (row.value === null) {
      parts.push(
        `<text x="${x + w - pad}" y="${ry}" font-size="11.5" font-style="italic" fill="${theme.muted}" text-anchor="end">${escSvg(row.valueLabel)}</text>`,
      );
      parts.push(
        `<rect x="${x + pad}" y="${ry + 7}" width="${barW}" height="7" rx="3.5" fill="${theme.track}"/>`,
      );
      return;
    }

    const pillW = row.ratioLabel ? Math.max(38, row.ratioLabel.length * 7 + 12) : 0;
    const valX = row.ratioLabel ? x + w - pad - pillW - 8 : x + w - pad;
    parts.push(
      `<text x="${valX}" y="${ry}" font-size="12.5" font-weight="${row.ours ? 700 : 600}" fill="${row.ours ? theme.oursText : theme.text}" text-anchor="end">${escSvg(row.valueLabel)}</text>`,
    );

    if (row.ratioLabel) {
      const pillX = x + w - pad - pillW;
      parts.push(
        `<rect x="${pillX}" y="${ry - 12}" width="${pillW}" height="16" rx="8" fill="${theme.pillBg}"/>`,
        `<text x="${pillX + pillW / 2}" y="${ry}" font-size="10.5" font-weight="600" fill="${theme.pillText}" text-anchor="middle">${escSvg(row.ratioLabel)}</text>`,
      );
    }

    const fillW = maxVal > 0 ? Math.max(6, Math.round((row.value / maxVal) * barW)) : 0;
    parts.push(
      `<rect x="${x + pad}" y="${ry + 7}" width="${barW}" height="7" rx="3.5" fill="${theme.track}"/>`,
    );
    if (fillW > 0) {
      parts.push(
        `<rect x="${x + pad}" y="${ry + 7}" width="${fillW}" height="7" rx="3.5" fill="${row.ours ? theme.ours : theme.other}"/>`,
      );
    }
  });

  return parts.join("\n");
}

/** Render the dark and light benchmark SVGs from a summary object. */
export function renderBenchmarkSvg(
  summary: BenchmarkSummary | ChartSummaryInput,
  mode: "dark" | "light",
): string {
  const theme = CHART_THEMES[mode];
  const { panels, stripText, heading, desc } = buildPanels(summary);
  const w = 960;
  const panelW = 452;
  const maxRows = Math.max(1, ...panels.map((p) => p.rows.length));
  const panelH = Math.max(216, 51 + maxRows * 33);
  const gap = 16;
  const topY = 82;

  const body = [
    `<text x="20" y="30" font-size="17" font-weight="700" fill="${theme.text}" text-anchor="start">${escSvg(heading)}</text>`,
    `<text x="${w - 20}" y="30" font-size="11.5" font-weight="400" fill="${theme.muted}" text-anchor="end">×N: value relative to Swarmail</text>`,
    summaryStrip(theme, { x: 20, y: 42, w: w - 40, summary: stripText }),
    renderPanel(theme, panels[0]!, 20, topY, panelW, panelH),
    renderPanel(theme, panels[1]!, 20 + panelW + gap, topY, panelW, panelH),
    renderPanel(theme, panels[2]!, 20, topY + panelH + gap, panelW, panelH),
    renderPanel(theme, panels[3]!, 20 + panelW + gap, topY + panelH + gap, panelW, panelH),
  ].join("\n");

  const h = topY + panelH * 2 + gap + 12;
  return svgDoc(theme, {
    id: `swarmail-benchmark-${mode}`,
    w,
    h,
    title: "Swarmail benchmark comparison across send, search, startup, and idle memory",
    desc,
    body,
    note: "Medians of three rounds, one machine, one small workload. Startup is a mean of 20 runs. Durability is not compared.",
    noteRight: "docs/benchmarks.md",
  });
}

/** Generate docs/benchmark-{dark,light}.svg from summaryPath into outDir. */
export function generateBenchmarkAssets(opts: { summaryPath: string; outDir: string }): string[] {
  const summary = JSON.parse(readFileSync(opts.summaryPath, "utf8")) as BenchmarkSummary;
  mkdirSync(opts.outDir, { recursive: true });
  const files: string[] = [];
  for (const mode of ["dark", "light"] as const) {
    const file = `benchmark-${mode}.svg`;
    writeFileSync(resolve(opts.outDir, file), renderBenchmarkSvg(summary, mode));
    files.push(file);
  }
  return files;
}

function main() {
  const rootDir = fileURLToPath(new URL("..", import.meta.url));
  const summaryPath = resolve(process.argv[2] ?? resolve(rootDir, "bench/results/summary.json"));
  const outDir = resolve(process.argv[3] ?? resolve(rootDir, "docs"));
  const files = generateBenchmarkAssets({ summaryPath, outDir });
  console.log(`wrote ${files.join(", ")} to ${outDir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
