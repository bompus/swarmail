// Generates dual-theme README banners (1280x320 SVG) and the GitHub social preview
// (1280x640 SVG, plus social-preview.png with --png and optional source.json manifest)
// into docs/assets/. Zero external runtime dependencies for SVG; --png uses rsvg-convert, resvg,
// or headless Chrome/Chromium (never ImageMagick's built-in MVG parser).
//
// Usage: bun scripts/make-banners.mjs [--png] [--out <dir>]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CHIPS, FACTS, NAME, TAGLINE } from "./lib/brand.ts";

export const FONT = "system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";

export const CANVAS = {
  banner: { width: 1280, height: 320 },
  socialPreview: { width: 1280, height: 640 },
  gridSize: 40,
};

export const THEMES = {
  dark: {
    bgStart: "#070b18",
    bgMid: "#0a1024",
    bgEnd: "#081220",
    grid: "#94a3b8",
    gridOpacity: "0.06",
    glowPrimary: "#5eead4",
    glowPrimaryOpacity: "0.14",
    glowSecondary: "#8b5cf6",
    glowSecondaryOpacity: "0.18",
    brandStart: "#5eead4",
    brandMid: "#7dd3fc",
    brandEnd: "#a78bfa",
    tagline: "#cbd5e1",
    pillBg: "#11182c",
    pillStroke: "#64748b",
    pillStrokeOpacity: "0.65",
    pillText: "#e2e8f0",
    facts: "#94a3b8",
    repoUrl: "#e2e8f0",
  },
  light: {
    bgStart: "#f8fafc",
    bgMid: "#f4f7fb",
    bgEnd: "#eef6f8",
    grid: "#334155",
    gridOpacity: "0.055",
    glowPrimary: "#14b8a6",
    glowPrimaryOpacity: "0.10",
    glowSecondary: "#8b5cf6",
    glowSecondaryOpacity: "0.09",
    brandStart: "#0f766e",
    brandMid: "#1d4ed8",
    brandEnd: "#5b21b6",
    tagline: "#334155",
    pillBg: "#ffffff",
    pillStroke: "#64748b",
    pillStrokeOpacity: "0.65",
    pillText: "#0f172a",
    facts: "#475569",
    repoUrl: "#0f172a",
  },
};

/** @typedef {typeof THEMES.dark} BannerTheme */
/** @typedef {{ brandMid?: string, brandEnd?: string, glowSecondary?: string }} AccentOverride */
/**
 * `name` is the product name as people read it.
 * @typedef {{
 *   name: string,
 *   tagline: string,
 *   chips: string[],
 *   facts: string,
 *   repoUrl?: string,
 *   accent?: { dark?: AccentOverride, light?: AccentOverride },
 *   sourceJson?: boolean,
 *   renderMark?: (opts: { markId: string, theme: BannerTheme, size: number }) => string,
 * }} BrandConfig
 */

/** @type {BrandConfig} */
export const DEFAULT_CONFIG = {
  name: NAME,
  tagline: TAGLINE,
  chips: CHIPS,
  facts: FACTS,
  repoUrl: "github.com/bompus/swarmail",
  accent: {
    dark: { brandMid: "#81e6d9", brandEnd: "#a78bfa", glowSecondary: "#8b5cf6" },
    light: { brandMid: "#4338ca", brandEnd: "#6d28d9", glowSecondary: "#8b5cf6" },
  },
  sourceJson: true,
};

/** Generated asset filenames relative to docs/assets/. */
export const GENERATED_IMAGES = [
  "banner-dark.svg",
  "banner-light.svg",
  "social-preview.svg",
  "social-preview.png",
];

/** @param {string} s */
const esc = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * Per-codepoint conservative width estimator for sans-serif text at `fontSize` and `fontWeight`.
 * Accounts for wide uppercase letters, bold weight expansion, and full-width/CJK glyphs so
 * rendered SVGs never silently clip past the canvas edge.
 * @param {string} text
 * @param {number} fontSize
 * @param {number} [fontWeight]
 */
export function estimateTextWidth(text, fontSize, fontWeight = 400) {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      code >= 0x1f300
    ) {
      units += 1.08;
    } else if (ch === "M" || ch === "W" || ch === "m" || ch === "w") {
      units += 0.84;
    } else if (code >= 0x41 && code <= 0x5a) {
      units += 0.72;
    } else if (
      ch === " " ||
      ch === "i" ||
      ch === "l" ||
      ch === "I" ||
      ch === "j" ||
      ch === "t" ||
      ch === "f" ||
      ch === "r" ||
      ch === "." ||
      ch === "," ||
      ch === ":" ||
      ch === ";" ||
      ch === "!" ||
      ch === "|" ||
      ch === "'"
    ) {
      units += 0.36;
    } else if (code >= 0x30 && code <= 0x39) {
      units += 0.62;
    } else {
      units += 0.6;
    }
  }
  const weightScale = fontWeight >= 700 ? 1.06 : fontWeight >= 600 ? 1.03 : 1;
  return Math.ceil(units * fontSize * weightScale);
}

/** @param {string} label @param {number} fontSize */
const estimateChipWidth = (label, fontSize) =>
  Math.round(estimateTextWidth(label, fontSize, 600) + fontSize * 2.1);

/**
 * Largest chip font size, up to `baseSize`, whose whole row fits `maxWidth`.
 * @param {string[]} labels @param {number} baseSize @param {number} gap @param {number} maxWidth
 */
function fitChipFontSize(labels, baseSize, gap, maxWidth) {
  let size = baseSize;
  const rowWidth = () =>
    labels.reduce((sum, label) => sum + estimateChipWidth(label, size) + gap, -gap);
  while (size > 15 && rowWidth() > maxWidth) {
    size--;
  }
  return size;
}

/**
 * Shrink `fontSize` proportionally when `text` exceeds `maxWidth`, keeping `baseSize` whenever it
 * already fits. Throws a RangeError if even `minSize` would clip past `maxWidth`.
 * @param {string} text
 * @param {number} baseSize
 * @param {number} maxWidth
 * @param {number} [fontWeight]
 * @param {number} [minSize]
 */
export function fitFontSize(text, baseSize, maxWidth, fontWeight = 400, minSize = 12) {
  for (let size = baseSize; size >= minSize; size--) {
    if (estimateTextWidth(text, size, fontWeight) <= maxWidth) {
      return size;
    }
  }
  throw new RangeError(
    `text "${text}" (${estimateTextWidth(text, minSize, fontWeight)}px at ${minSize}px) exceeds available width (${maxWidth}px)`,
  );
}

/**
 * Merge a product's accent overrides onto a shared dark or light theme while keeping the
 * unifying teal left anchor (`brandStart`).
 * @param {"dark" | "light"} mode
 * @param {BrandConfig["accent"]} [accent]
 * @returns {BannerTheme}
 */
export function resolveTheme(mode, accent) {
  const base = THEMES[mode];
  const override = accent?.[mode];
  if (!override) {
    return base;
  }
  return {
    ...base,
    ...(override.brandMid ? { brandMid: override.brandMid } : {}),
    ...(override.brandEnd ? { brandEnd: override.brandEnd } : {}),
    ...(override.glowSecondary ? { glowSecondary: override.glowSecondary } : {}),
  };
}

/**
 * Envelope with a notification dot.
 * @param {{ markId: string, theme: BannerTheme, size: number }} opts
 */
function renderMark({ markId, theme, size }) {
  return `    <g aria-hidden="true" transform="scale(${(size / 58).toFixed(4)})">
      <rect x="3" y="10" width="52" height="36" rx="7" fill="none" stroke="url(#${markId})" stroke-width="4.5"/>
      <path d="M6 14 L29 31 L52 14" fill="none" stroke="url(#${markId})" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="51" cy="10" r="7" fill="${theme.brandStart}"/>
    </g>`;
}

/**
 * Shared SVG definitions for the background gradient, dual corner glows, 40px grid,
 * and brand/mark gradients.
 * @param {string} id
 * @param {BannerTheme} theme
 */
function sharedDefs(id, theme) {
  return `  <defs>
    <linearGradient id="${id}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${theme.bgStart}"/>
      <stop offset="55%" stop-color="${theme.bgMid}"/>
      <stop offset="100%" stop-color="${theme.bgEnd}"/>
    </linearGradient>
    <radialGradient id="${id}-glow-a" cx="86%" cy="14%" r="50%">
      <stop offset="0%" stop-color="${theme.glowPrimary}" stop-opacity="${theme.glowPrimaryOpacity}"/>
      <stop offset="100%" stop-color="${theme.glowPrimary}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-glow-b" cx="10%" cy="92%" r="52%">
      <stop offset="0%" stop-color="${theme.glowSecondary}" stop-opacity="${theme.glowSecondaryOpacity}"/>
      <stop offset="100%" stop-color="${theme.glowSecondary}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="${id}-grid" width="${CANVAS.gridSize}" height="${CANVAS.gridSize}" patternUnits="userSpaceOnUse">
      <path d="M ${CANVAS.gridSize} 0 L 0 0 0 ${CANVAS.gridSize}" fill="none" stroke="${theme.grid}" stroke-opacity="${theme.gridOpacity}" stroke-width="1"/>
    </pattern>
    <linearGradient id="${id}-brand" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${theme.brandStart}"/>
      <stop offset="50%" stop-color="${theme.brandMid}"/>
      <stop offset="100%" stop-color="${theme.brandEnd}"/>
    </linearGradient>
    <linearGradient id="${id}-mark" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${theme.brandStart}"/>
      <stop offset="55%" stop-color="${theme.brandMid}"/>
      <stop offset="100%" stop-color="${theme.brandEnd}"/>
    </linearGradient>
  </defs>`;
}

/**
 * Render pill chips using explicit <text x> (no <tspan> overlap) and enforce `maxRowWidth`.
 * @param {string[]} chips
 * @param {BannerTheme} theme
 * @param {{ height: number, fontSize: number, gap: number, maxRowWidth: number, layoutName: string, indent: string }} layout
 */
function renderChips(chips, theme, { height, fontSize, gap, maxRowWidth, layoutName, indent }) {
  let cursor = 0;
  const rx = height / 2;
  const textY = Math.round(height * 0.65);
  const rendered = chips.map((label) => {
    const baseWidth = estimateChipWidth(label, fontSize);
    const x = cursor;
    cursor += baseWidth + gap;
    return [
      `${indent}<rect x="${x}" y="0" width="${baseWidth}" height="${height}" rx="${rx}" fill="${theme.pillBg}" stroke="${theme.pillStroke}" stroke-opacity="${theme.pillStrokeOpacity}" stroke-width="1.4"/>`,
      `${indent}<text x="${x + baseWidth / 2}" y="${textY}" font-size="${fontSize}" font-weight="600" fill="${theme.pillText}" text-anchor="middle">${esc(label)}</text>`,
    ].join("\n");
  });
  const totalWidth = chips.length > 0 ? cursor - gap : 0;
  if (totalWidth > maxRowWidth) {
    throw new RangeError(
      `${layoutName} chips row (${totalWidth}px) exceeds available width (${maxRowWidth}px); shorten chip labels or reduce chip count`,
    );
  }
  return rendered.join("\n");
}

/**
 * Split a string into breakable tokens: whitespace-delimited words for Latin text, and
 * individual characters for CJK/full-width scripts so non-space-delimited text wraps cleanly.
 * @param {string} text
 * @returns {Array<{ text: string, joinWithSpace: boolean }>}
 */
function tokenizeForWrap(text) {
  /** @type {Array<{ text: string, joinWithSpace: boolean }>} */
  const tokens = [];
  const isWideChar = (/** @type {string} */ ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return (
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xff60)
    );
  };
  for (const word of text.split(" ")) {
    let latin = "";
    let needSpace = tokens.length > 0;
    for (const ch of word) {
      if (isWideChar(ch)) {
        if (latin) {
          tokens.push({ text: latin, joinWithSpace: needSpace });
          latin = "";
          needSpace = false;
        }
        tokens.push({ text: ch, joinWithSpace: needSpace });
        needSpace = false;
      } else {
        latin += ch;
      }
    }
    if (latin) {
      tokens.push({ text: latin, joinWithSpace: needSpace });
    }
  }
  return tokens;
}

/**
 * Join wrap tokens back into a line string.
 * @param {Array<{ text: string, joinWithSpace: boolean }>} tokens
 */
function joinTokens(tokens) {
  return tokens.map((t, i) => (i > 0 && t.joinWithSpace ? ` ${t.text}` : t.text)).join("");
}

/**
 * Wrap a tagline into at most `maxLines` lines that each fit within `maxWidth` px.
 * Prefers a single line when it fits, then a comma/punctuation break when both halves fit,
 * then a balanced wrap. Throws an explicit error when the text cannot fit without clipping.
 * @param {string} tagline
 * @param {{ fontSize: number, maxWidth: number, maxLines: number, layoutName: string }} opts
 * @returns {string[]}
 */
export function layoutTagline(tagline, { fontSize, maxWidth, maxLines, layoutName }) {
  const clean = tagline.trim().replace(/\s+/g, " ");
  if (estimateTextWidth(clean, fontSize) <= maxWidth) {
    return [clean];
  }
  if (maxLines < 2) {
    throw new RangeError(
      `${layoutName} tagline (${clean.length} chars) exceeds available width (${maxWidth}px at ${fontSize}px); shorten the tagline`,
    );
  }
  for (const sep of [", ", "，"]) {
    const idx = clean.indexOf(sep);
    if (idx !== -1) {
      const left = clean.slice(0, idx + 1);
      const right = clean.slice(idx + sep.length).trim();
      if (
        right.length > 0 &&
        // A comma near one end leaves a lopsided pair, so let the balanced wrap below handle it.
        Math.min(left.length, right.length) >= Math.max(left.length, right.length) * 0.6 &&
        estimateTextWidth(left, fontSize) <= maxWidth &&
        estimateTextWidth(right, fontSize) <= maxWidth
      ) {
        return [left, right];
      }
    }
  }
  const tokens = tokenizeForWrap(clean);
  /** @type {string[]} */
  const lines = [];
  /** @type {Array<{ text: string, joinWithSpace: boolean }>} */
  let current = [];
  for (const token of tokens) {
    if (estimateTextWidth(token.text, fontSize) > maxWidth) {
      throw new RangeError(
        `${layoutName} tagline word "${token.text}" exceeds available width (${maxWidth}px at ${fontSize}px)`,
      );
    }
    const candidate = joinTokens([...current, token]);
    if (estimateTextWidth(candidate, fontSize) <= maxWidth) {
      current.push(token);
    } else {
      lines.push(joinTokens(current));
      current = [token];
    }
  }
  if (current.length > 0) {
    lines.push(joinTokens(current));
  }
  if (lines.length === 2) {
    let bestSplit = -1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 1; i < tokens.length; i++) {
      const a = joinTokens(tokens.slice(0, i));
      const b = joinTokens(tokens.slice(i));
      const wa = estimateTextWidth(a, fontSize);
      const wb = estimateTextWidth(b, fontSize);
      if (wa <= maxWidth && wb <= maxWidth) {
        const diff = Math.abs(wa - wb);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestSplit = i;
        }
      }
    }
    if (bestSplit !== -1) {
      return [joinTokens(tokens.slice(0, bestSplit)), joinTokens(tokens.slice(bestSplit))];
    }
  }
  if (lines.length > maxLines) {
    throw new RangeError(
      `${layoutName} tagline (${clean.length} chars) wraps to ${lines.length} lines (max ${maxLines}) at ${fontSize}px within ${maxWidth}px; shorten the tagline`,
    );
  }
  return lines;
}

/**
 * Normalize the repo label displayed in the social preview footer.
 * @param {BrandConfig} config
 */
function repoUrlFor(config) {
  return config.repoUrl ?? `github.com/bompus/${config.name.toLowerCase()}`;
}

/** @param {string} tagline @param {number} fontSize @param {number} maxWidth */
function wrapsInTwoLines(tagline, fontSize, maxWidth) {
  try {
    layoutTagline(tagline, { fontSize, maxWidth, maxLines: 2, layoutName: "" });
    return true;
  } catch (error) {
    if (error instanceof RangeError) {
      return false;
    }
    throw error;
  }
}

/**
 * Largest tagline size that fits the banner: one line at 30px or more, otherwise two lines.
 * @param {string} tagline @param {number} maxWidth
 */
function bannerTaglineSize(tagline, maxWidth) {
  for (let size = 34; size >= 30; size--) {
    if (estimateTextWidth(tagline, size) <= maxWidth) {
      return size;
    }
  }
  return [32, 26].find((size) => wrapsInTwoLines(tagline, size, maxWidth)) ?? 21;
}

/**
 * Render a 1280x320 README banner SVG.
 * @param {{ id: string, theme: BannerTheme, config?: BrandConfig, title?: string, desc?: string }} opts
 */
export function renderBannerSvg({ id, theme, config = DEFAULT_CONFIG, title, desc }) {
  const { width, height } = CANVAS.banner;
  const wordmark = config.name;
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const resolvedTitle = title ?? `${wordmark}: ${config.tagline}`;
  const resolvedDesc =
    desc ?? `${wordmark} banner: ${config.tagline} — ${config.chips.join(", ")}.`;
  const markFn = config.renderMark ?? renderMark;
  const markSize = 128;
  const markSvg = markFn({ markId: `${id}-mark`, theme, size: markSize });
  // The mark and the text share the top row; the chips span the full width below both, where the
  // longest row still fits at 20px. Text starts at x = 64 + 164 = 228, with 64px side margins.
  const wordmarkFontSize = fitFontSize(wordmark, 84, width - 228 - 64, 800, 14);
  const wordmarkTracking = Number(((-2 * wordmarkFontSize) / 74).toFixed(2));
  const bannerMaxTextWidth = width - 230 - 64;
  // GitHub shows the banner about 360px wide on a phone, so the tagline is set as large as it fits.
  const taglineFontSize = bannerTaglineSize(config.tagline.trim(), bannerMaxTextWidth);
  const taglineLeading = Math.round(taglineFontSize * 1.22);
  const taglineLines = layoutTagline(config.tagline, {
    fontSize: taglineFontSize,
    maxWidth: bannerMaxTextWidth,
    maxLines: 2,
    layoutName: "banner",
  });
  const taglineSvg = taglineLines
    .map(
      (line, index) =>
        `      <text x="2" y="${10 + taglineLeading * (index + 1)}" font-size="${taglineFontSize}" font-weight="400" fill="${theme.tagline}">${esc(line)}</text>`,
    )
    .join("\n");
  const chipHeight = 44;
  const chipFontSize = fitChipFontSize(config.chips, 20, 12, width - 128);
  // Text block: cap height (0.72em) above the wordmark baseline, to the last tagline baseline.
  const capHeight = Math.round(wordmarkFontSize * 0.72);
  const textHeight = capHeight + 10 + taglineLeading * taglineLines.length;
  const topRowHeight = Math.max(textHeight, markSize);
  const top = Math.round((height - topRowHeight - 32 - chipHeight) / 2);
  const wordmarkY = top + Math.round((topRowHeight - textHeight) / 2) + capHeight;
  const chipEls = renderChips(config.chips, theme, {
    height: chipHeight,
    fontSize: chipFontSize,
    gap: 12,
    maxRowWidth: width - 128,
    layoutName: "banner",
    indent: "    ",
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${titleId} ${descId}" font-family="${FONT}">
  <title id="${titleId}">${esc(resolvedTitle)}</title>
  <desc id="${descId}">${esc(resolvedDesc)}</desc>
${sharedDefs(id, theme)}
  <rect width="${width}" height="${height}" fill="url(#${id}-bg)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-grid)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-a)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-b)"/>
  <g transform="translate(64, ${top + Math.round((topRowHeight - markSize) / 2)})">
${markSvg}
  </g>
  <g transform="translate(228, ${wordmarkY})">
      <text x="0" y="0" font-size="${wordmarkFontSize}" font-weight="800" letter-spacing="${wordmarkTracking}" fill="url(#${id}-brand)">${esc(wordmark)}</text>
${taglineSvg}
  </g>
  <g transform="translate(64, ${top + topRowHeight + 32})">
${chipEls}
  </g>
</svg>
`;
}

/**
 * Largest social preview tagline size that wraps to at most two lines.
 * @param {string} tagline @param {number} maxWidth
 */
function socialTaglineSize(tagline, maxWidth) {
  return [50, 44, 38].find((size) => wrapsInTwoLines(tagline, size, maxWidth)) ?? 34;
}

/**
 * Render the 1280x640 GitHub social preview SVG with facts and repo URL footer.
 * @param {{ id: string, theme: BannerTheme, config?: BrandConfig, title?: string, desc?: string }} opts
 */
export function renderSocialPreviewSvg({ id, theme, config = DEFAULT_CONFIG, title, desc }) {
  const { width, height } = CANVAS.socialPreview;
  const wordmark = config.name;
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const resolvedTitle = title ?? `${wordmark}: ${config.tagline}`;
  const trimmedFacts = config.facts.trim();
  const resolvedDesc =
    desc ??
    `${wordmark} social preview: ${config.tagline} — ${config.chips.join(", ")}.${trimmedFacts ? ` ${trimmedFacts}.` : ""}`;
  const markFn = config.renderMark ?? renderMark;
  const markSvg = markFn({ markId: `${id}-mark`, theme, size: 136 });
  // Link cards show this image at 500px or less, so everything is set large. 80px side margins.
  const wordmarkFontSize = fitFontSize(wordmark, 128, width - 80 - 172 - 80, 800, 16);
  const wordmarkTracking = Number(((-2.5 * wordmarkFontSize) / 104).toFixed(2));
  const socialMaxTextWidth = width - 82 - 80;
  const taglineFontSize = socialTaglineSize(config.tagline, socialMaxTextWidth);
  const taglineLeading = Math.round(taglineFontSize * 1.2);
  const taglineLines = layoutTagline(config.tagline, {
    fontSize: taglineFontSize,
    maxWidth: socialMaxTextWidth,
    maxLines: 2,
    layoutName: "social-preview",
  });
  const taglineSvg = taglineLines
    .map(
      (line, index) =>
        `    <text x="2" y="${226 + index * taglineLeading}" font-size="${taglineFontSize}" font-weight="400" fill="${theme.tagline}">${esc(line)}</text>`,
    )
    .join("\n");
  const chipY = 226 + taglineLeading * (taglineLines.length - 1) + 40;
  // Two rows of chips, so the labels stay readable in a small link card.
  const half = Math.ceil(config.chips.length / 2);
  const chipRows = [config.chips.slice(0, half), config.chips.slice(half)].filter(
    (row) => row.length,
  );
  const chipFontSize = Math.min(
    ...chipRows.map((row) => fitChipFontSize(row, 30, 14, width - 160)),
  );
  const chipEls = chipRows
    .map((row, index) => {
      const els = renderChips(row, theme, {
        height: 60,
        fontSize: chipFontSize,
        gap: 14,
        maxRowWidth: width - 160,
        layoutName: "social-preview",
        indent: "        ",
      });
      return `      <g transform="translate(0, ${index * 74})">\n${els}\n      </g>`;
    })
    .join("\n");
  // Center the block between the top edge and the footer.
  const top = Math.round((556 - (chipY + 60 + 74 * (chipRows.length - 1))) / 2);
  const repoUrl = repoUrlFor(config);
  const footerMaxWidth = 1200 - 80;
  const footerGap = 32;
  let footerFontSize = 22;
  if (trimmedFacts.length === 0) {
    footerFontSize = fitFontSize(repoUrl, 22, footerMaxWidth, 700, 10);
  } else {
    const factsWidth = estimateTextWidth(config.facts, footerFontSize, 400);
    const urlWidth = estimateTextWidth(repoUrl, footerFontSize, 700);
    if (factsWidth + footerGap + urlWidth > footerMaxWidth) {
      throw new RangeError(
        `social-preview footer (${factsWidth + footerGap + urlWidth}px with ${footerGap}px gap) exceeds available width (${footerMaxWidth}px); shorten facts or repoUrl`,
      );
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${titleId} ${descId}" font-family="${FONT}">
  <title id="${titleId}">${esc(resolvedTitle)}</title>
  <desc id="${descId}">${esc(resolvedDesc)}</desc>
${sharedDefs(id, theme)}
  <rect width="${width}" height="${height}" fill="url(#${id}-bg)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-grid)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-a)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-b)"/>
  <g transform="translate(80, ${top})">
${markSvg}
    <text x="172" y="${68 + Math.round(wordmarkFontSize * 0.36)}" font-size="${wordmarkFontSize}" font-weight="800" letter-spacing="${wordmarkTracking}" fill="url(#${id}-brand)">${esc(wordmark)}</text>
${taglineSvg}
    <g transform="translate(0, ${chipY})">
${chipEls}
    </g>
  </g>
  <text x="80" y="588" font-size="${footerFontSize}" font-weight="400" fill="${theme.facts}">${esc(config.facts)}</text>
  <text x="1200" y="588" font-size="${footerFontSize}" font-weight="700" fill="${theme.repoUrl}" text-anchor="end">${esc(repoUrl)}</text>
</svg>
`;
}

/**
 * Render an SVG file to a fixed-size PNG using rsvg-convert, resvg, or headless Chrome/Chromium.
 * Never uses ImageMagick's built-in MVG parser.
 * @param {string} svgPath
 * @param {string} pngPath
 * @param {number} width
 * @param {number} height
 */
function renderSvgToPng(svgPath, pngPath, width, height) {
  /** @param {string} cmd */
  const has = (cmd) => {
    if (typeof Bun !== "undefined" && typeof Bun.which === "function") {
      return Bun.which(cmd) !== null;
    }
    try {
      execFileSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  if (has("rsvg-convert")) {
    execFileSync(
      "rsvg-convert",
      ["-w", String(width), "-h", String(height), "-o", pngPath, svgPath],
      { stdio: "inherit" },
    );
    return;
  }
  if (has("resvg")) {
    execFileSync("resvg", ["-w", String(width), "-h", String(height), svgPath, pngPath], {
      stdio: "inherit",
    });
    return;
  }
  const envChrome = process.env.CHROME_BIN || process.env.CHROME;
  const chromeCandidates = [
    ...(envChrome ? [envChrome] : []),
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
  ];
  const chrome = chromeCandidates.find((c) => c === envChrome || has(c));
  if (chrome) {
    const tmp = mkdtempSync(join(tmpdir(), "brand-banner-"));
    try {
      const htmlPath = join(tmp, "render.html");
      writeFileSync(
        htmlPath,
        `<!doctype html><html><body style="margin:0;overflow:hidden;width:${width}px;height:${height}px"><img src="${pathToFileURL(svgPath).href}" width="${width}" height="${height}" style="display:block"></body></html>`,
      );
      execFileSync(
        chrome,
        [
          "--headless=new",
          "--disable-gpu",
          "--hide-scrollbars",
          `--user-data-dir=${join(tmp, "profile")}`,
          "--force-device-scale-factor=1",
          `--window-size=${width},${height}`,
          `--screenshot=${pngPath}`,
          pathToFileURL(htmlPath).href,
        ],
        { stdio: "pipe" },
      );
      return;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  throw new Error(
    "PNG rendering requires rsvg-convert, resvg, or headless Chrome/Chromium (set CHROME_BIN or install rsvg-convert).",
  );
}

/**
 * Write a docs/assets/source.json manifest containing the brand text and SHA-256 digests
 * of the generated assets.
 * @param {{ outDir: string, config?: BrandConfig, files?: string[] }} opts
 */
export function writeSourceManifest({ outDir, config = DEFAULT_CONFIG, files = GENERATED_IMAGES }) {
  const images = Object.fromEntries(
    files.map((file) => [
      file,
      createHash("sha256")
        .update(readFileSync(join(outDir, file)))
        .digest("hex"),
    ]),
  );
  const payload = {
    name: config.name,
    tagline: config.tagline,
    chips: config.chips,
    facts: config.facts,
    repoUrl: repoUrlFor(config),
    images,
  };
  writeFileSync(join(outDir, "source.json"), `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

/**
 * Whether the committed social-preview.png still shows this run's social preview: source.json records
 * that exact PNG, and the SVG it was made from has not changed.
 * @param {string} outDir
 * @param {Array<{ file: string, svg: string }>} outputs
 */
function socialPngIsCurrent(outDir, outputs) {
  /** @param {string} file */
  const path = (file) => join(outDir, file);
  if (
    !["source.json", "social-preview.svg", "social-preview.png"].every((f) => existsSync(path(f)))
  ) {
    return false;
  }
  const recorded = JSON.parse(readFileSync(path("source.json"), "utf8")).images;
  const hash = createHash("sha256")
    .update(readFileSync(path("social-preview.png")))
    .digest("hex");
  const social = outputs.find((o) => o.file === "social-preview.svg");
  return (
    recorded?.["social-preview.png"] === hash &&
    readFileSync(path("social-preview.svg"), "utf8") === social?.svg
  );
}

/**
 * Generate banner-dark.svg, banner-light.svg, and social-preview.svg (and optionally
 * social-preview.png and source.json). Renders into a staging directory first so a
 * rasterizer or layout failure leaves existing files in `outDir` untouched, and keeps
 * `source.json` consistent with the assets written by this run.
 * @param {{
 *   outDir: string,
 *   renderPng?: boolean,
 *   config?: BrandConfig,
 *   renderPngFn?: (svgPath: string, pngPath: string, width: number, height: number) => void,
 * }} opts
 */
export function generateBanners({
  outDir,
  renderPng = false,
  config = DEFAULT_CONFIG,
  renderPngFn = renderSvgToPng,
}) {
  const rawSlug = config.name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = /^[a-z]/.test(rawSlug) ? rawSlug : `brand-${rawSlug || "asset"}`;
  const darkTheme = resolveTheme("dark", config.accent);
  const lightTheme = resolveTheme("light", config.accent);

  const outputs = [
    {
      file: "banner-dark.svg",
      svg: renderBannerSvg({ id: `${slug}-banner-dark`, theme: darkTheme, config }),
    },
    {
      file: "banner-light.svg",
      svg: renderBannerSvg({ id: `${slug}-banner-light`, theme: lightTheme, config }),
    },
    {
      file: "social-preview.svg",
      svg: renderSocialPreviewSvg({ id: `${slug}-social-preview`, theme: darkTheme, config }),
    },
  ];

  const stageDir = mkdtempSync(join(tmpdir(), "brand-stage-"));
  try {
    for (const { file, svg } of outputs) {
      writeFileSync(join(stageDir, file), svg);
    }
    const writtenFiles = outputs.map((o) => o.file);

    if (renderPng) {
      renderPngFn(
        join(stageDir, "social-preview.svg"),
        join(stageDir, "social-preview.png"),
        CANVAS.socialPreview.width,
        CANVAS.socialPreview.height,
      );
      writtenFiles.push("social-preview.png");
    }

    if (!renderPng && config.sourceJson && socialPngIsCurrent(outDir, outputs)) {
      copyFileSync(join(outDir, "social-preview.png"), join(stageDir, "social-preview.png"));
      writtenFiles.push("social-preview.png");
    }

    if (config.sourceJson) {
      writeSourceManifest({ outDir: stageDir, config, files: writtenFiles });
      writtenFiles.push("source.json");
    }

    mkdirSync(outDir, { recursive: true });
    for (const file of writtenFiles) {
      writeFileSync(join(outDir, file), readFileSync(join(stageDir, file)));
    }
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }

  return outputs.map((o) => o.file);
}

/**
 * Parse CLI flags for make-banners.mjs. Rejects missing or flag-shaped `--out` values
 * (pass `./--name` when a directory literally begins with `-`).
 * @param {string[]} argv
 * @param {string} defaultOutDir
 */
export function parseBannerCliArgs(argv, defaultOutDir) {
  let renderPng = false;
  let outDir = defaultOutDir;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--png") {
      renderPng = true;
    } else if (arg === "--out") {
      const next = argv[++i];
      if (!next || next.startsWith("-")) {
        throw new Error("--out requires a directory path (prefix with ./ if it starts with -)");
      }
      outDir = resolve(next);
    } else {
      throw new Error(
        `unknown argument: ${arg}. Usage: bun scripts/make-banners.mjs [--png] [--out <dir>]`,
      );
    }
  }
  return { renderPng, outDir };
}

function main() {
  const defaultOutDir = fileURLToPath(new URL("../docs/assets", import.meta.url));
  let parsed;
  try {
    parsed = parseBannerCliArgs(process.argv.slice(2), defaultOutDir);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const files = generateBanners({ outDir: parsed.outDir, renderPng: parsed.renderPng });
  const extras = [
    ...(parsed.renderPng ? ["social-preview.png"] : []),
    ...(DEFAULT_CONFIG.sourceJson ? ["source.json"] : []),
  ];
  console.log(`wrote ${[...files, ...extras].join(", ")} to ${parsed.outDir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
