// Shared SVG accessibility envelope, WCAG AA theme tokens, and compact 1-line summary strip for benchmark charts.

export const escSvg = (s: unknown): string =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const SVG_FONT = `font-family="-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"`;

export interface ChartTheme {
  bg: string;
  panelBg: string;
  stripBg: string;
  stripBadgeBg: string;
  stripBadgeText: string;
  text: string;
  muted: string;
  grid: string;
  track: string;
  ours: string;
  oursText: string;
  other: string;
  pillBg: string;
  pillText: string;
}

export const CHART_THEMES: Record<"dark" | "light", ChartTheme> = {
  dark: {
    bg: "#0d1117",
    panelBg: "#161b22",
    stripBg: "#161b22",
    stripBadgeBg: "#0f2d2c",
    stripBadgeText: "#5eead4",
    text: "#e6edf3",
    muted: "#9198a1",
    grid: "#30363d",
    track: "#21262d",
    ours: "#2dd4bf",
    oursText: "#5eead4",
    other: "#6e7681",
    pillBg: "#3b1630",
    pillText: "#f9a8d4",
  },
  light: {
    bg: "#ffffff",
    panelBg: "#f6f8fa",
    stripBg: "#f6f8fa",
    stripBadgeBg: "#e0f2ef",
    stripBadgeText: "#0d5c56",
    text: "#1f2328",
    muted: "#57606a",
    grid: "#d0d7de",
    track: "#e6ebf1",
    ours: "#0d9488",
    oursText: "#0d5c56",
    other: "#6e7781",
    pillBg: "#fce7f3",
    pillText: "#9d174d",
  },
};

/** Wrap an SVG chart body with role="img", unique title/desc ids, aria-labelledby, and background rect. */
export function svgDoc(
  theme: Pick<ChartTheme, "bg" | "muted">,
  parts: {
    id: string;
    w: number;
    h: number;
    title: string;
    desc: string;
    body: string;
    note?: string;
    noteRight?: string;
  },
): string {
  const titleId = `${parts.id}-title`;
  const descId = `${parts.id}-desc`;
  let out = parts.body;
  let height = parts.h;
  if (parts.note || parts.noteRight) {
    // Both notes share a line only where they cannot meet in the wider fallback fonts.
    const stacked = parts.w < 820 && parts.note && parts.noteRight;
    height += stacked ? 46 : 28;
    const y = height - (stacked ? 29 : 11);
    if (parts.note) {
      out += `\n<text x="20" y="${y}" font-size="11.5" fill="${theme.muted}" text-anchor="start" font-weight="400">${escSvg(parts.note)}</text>`;
    }
    if (parts.noteRight) {
      out += `\n<text x="${parts.w - 20}" y="${height - 11}" font-size="11.5" fill="${theme.muted}" text-anchor="end" font-weight="600">${escSvg(parts.noteRight)}</text>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${parts.w}" height="${height}" viewBox="0 0 ${parts.w} ${height}" role="img" aria-labelledby="${titleId} ${descId}" ${SVG_FONT}>
<title id="${titleId}">${escSvg(parts.title)}</title><desc id="${descId}">${escSvg(parts.desc)}</desc>
<rect width="${parts.w}" height="${height}" rx="10" fill="${theme.bg}"/>
${out}
</svg>
`;
}

/** Render a compact 1-line summary strip band across the top of a chart using explicit <text x> (no <tspan> overlap). */
export function summaryStrip(
  theme: Pick<ChartTheme, "stripBg" | "stripBadgeBg" | "stripBadgeText" | "grid" | "text">,
  opts: { x?: number; y: number; w: number; label?: string; summary: string },
): string {
  const x = opts.x ?? 20;
  const label = opts.label ?? "Summary";
  const h = 26;
  const badgeW = label.length * 7 + 16;
  return [
    `<rect x="${x}" y="${opts.y}" width="${opts.w}" height="${h}" rx="6" fill="${theme.stripBg}" stroke="${theme.grid}"/>`,
    `<rect x="${x + 6}" y="${opts.y + 4}" width="${badgeW}" height="18" rx="4" fill="${theme.stripBadgeBg}"/>`,
    `<text x="${x + 6 + badgeW / 2}" y="${opts.y + 17}" font-size="11" fill="${theme.stripBadgeText}" text-anchor="middle" font-weight="700">${escSvg(label)}</text>`,
    `<text x="${x + badgeW + 16}" y="${opts.y + 17}" font-size="11.5" fill="${theme.text}" text-anchor="start" font-weight="500">${escSvg(opts.summary)}</text>`,
  ].join("\n");
}
