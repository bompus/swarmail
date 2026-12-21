// Generates the dual-theme README banners (SVG) and GitHub social preview (SVG, plus PNG with --png)
// into docs/assets/. Zero external runtime dependencies for SVG; --png uses rsvg-convert, resvg, or
// headless Chrome/Chromium (never ImageMagick's built-in MVG parser).
// Usage: bun scripts/make-banners.mjs [--png] [--out <dir>]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CHIPS, FACTS, IMAGES, NAME, TAGLINE, assetText } from "./lib/brand.ts";

const FONT = `system-ui, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif`;

const THEMES = {
  dark: {
    bgStart: "#070b18",
    bgMid: "#0a1024",
    bgEnd: "#081220",
    glowTeal: "#5eead4",
    glowTealOpacity: "0.18",
    glowViolet: "#8b5cf6",
    glowVioletOpacity: "0.22",
    grid: "#ffffff",
    gridOpacity: "0.04",
    brandStart: "#5eead4",
    brandEnd: "#a78bfa",
    tagline: "#c0c9e0",
    pillBg: "rgba(255, 255, 255, 0.05)",
    pillStroke: "#94a3b8",
    pillStrokeOpacity: "0.45",
    pillText: "#e2e8f0",
    facts: "#94a3b8",
    repoUrl: "#d8e0f5",
  },
  light: {
    bgStart: "#f8fafc",
    bgMid: "#f4f7fb",
    bgEnd: "#eef6f8",
    glowTeal: "#14b8a6",
    glowTealOpacity: "0.14",
    glowViolet: "#8b5cf6",
    glowVioletOpacity: "0.12",
    grid: "#0f172a",
    gridOpacity: "0.05",
    brandStart: "#0d9488",
    brandEnd: "#7c3aed",
    tagline: "#334155",
    pillBg: "rgba(255, 255, 255, 0.85)",
    pillStroke: "#475569",
    pillStrokeOpacity: "0.42",
    pillText: "#0f172a",
    facts: "#475569",
    repoUrl: "#0f172a",
  },
};

/** @typedef {typeof THEMES.dark} BannerTheme */

/** @param {string} s */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** @param {string} label @param {number} fontSize */
const chipWidth = (label, fontSize) => Math.round(label.length * fontSize * 0.56 + fontSize * 2.2);

/**
 * Envelope mark with notification dot matching Swarmail's brand identity.
 * @param {string} markId
 * @param {string} dotFill
 * @param {number} size
 * @param {number} x
 * @param {number} y
 */
function envelopeMark(markId, dotFill, size, x, y) {
  const scale = (size / 64).toFixed(4);
  return `  <g aria-hidden="true" transform="translate(${x}, ${y}) scale(${scale})">
    <rect x="6" y="14" width="52" height="36" rx="7" fill="none" stroke="url(#${markId})" stroke-width="4.5"/>
    <path d="M9 18 L32 35 L55 18" fill="none" stroke="url(#${markId})" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="54" cy="14" r="7" fill="${dotFill}"/>
  </g>`;
}

/**
 * Shared SVG definitions for background gradient, glows, grid pattern, and brand gradient.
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
    <radialGradient id="${id}-glow-a" cx="88%" cy="8%" r="52%">
      <stop offset="0%" stop-color="${theme.glowTeal}" stop-opacity="${theme.glowTealOpacity}"/>
      <stop offset="100%" stop-color="${theme.glowTeal}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-glow-b" cx="4%" cy="96%" r="54%">
      <stop offset="0%" stop-color="${theme.glowViolet}" stop-opacity="${theme.glowVioletOpacity}"/>
      <stop offset="100%" stop-color="${theme.glowViolet}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="${id}-grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="${theme.grid}" stroke-opacity="${theme.gridOpacity}" stroke-width="1"/>
    </pattern>
    <linearGradient id="${id}-brand" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${theme.brandStart}"/>
      <stop offset="100%" stop-color="${theme.brandEnd}"/>
    </linearGradient>
    <linearGradient id="${id}-mark" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${theme.brandStart}"/>
      <stop offset="100%" stop-color="${theme.brandEnd}"/>
    </linearGradient>
  </defs>`;
}

/**
 * Render pill chips using explicit <text x> (no <tspan> overlap).
 * @param {BannerTheme} theme
 * @param {{ x: number, y: number, fontSize: number, height: number, gap: number }} layout
 */
function renderChips(theme, { x, y, fontSize, height, gap }) {
  let cursor = x;
  const rx = Math.round(height / 2);
  const textY = y + Math.round(height * 0.66);
  return CHIPS.map((label) => {
    const w = chipWidth(label, fontSize);
    const cx = cursor + w / 2;
    const el = [
      `  <rect x="${cursor}" y="${y}" width="${w}" height="${height}" rx="${rx}" fill="${theme.pillBg}" stroke="${theme.pillStroke}" stroke-opacity="${theme.pillStrokeOpacity}" stroke-width="1.3"/>`,
      `  <text x="${cx}" y="${textY}" font-size="${fontSize}" font-weight="600" fill="${theme.pillText}" text-anchor="middle">${esc(label)}</text>`,
    ].join("\n");
    cursor += w + gap;
    return el;
  }).join("\n");
}

/**
 * Render a 1280x320 README banner SVG.
 * @param {{ id: string, theme: BannerTheme, title: string, desc: string }} opts
 */
export function renderBannerSvg({ id, theme, title, desc }) {
  const width = 1280;
  const height = 320;
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const chipEls = renderChips(theme, { x: 264, y: 204, fontSize: 16, height: 36, gap: 12 });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${titleId} ${descId}" font-family="${FONT}">
  <title id="${titleId}">${esc(title)}</title>
  <desc id="${descId}">${esc(desc)}</desc>
${sharedDefs(id, theme)}
  <rect width="${width}" height="${height}" fill="url(#${id}-bg)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-grid)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-a)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-b)"/>
${envelopeMark(`${id}-mark`, theme.brandStart, 148, 72, 86)}
  <text x="262" y="136" font-size="74" font-weight="800" letter-spacing="-1.5" fill="url(#${id}-brand)">${esc(NAME)}</text>
  <text x="264" y="178" font-size="26" font-weight="400" fill="${theme.tagline}">${esc(TAGLINE)}</text>
${chipEls}
</svg>
`;
}

/**
 * Split the tagline into two balanced lines for the 1280x640 social preview.
 * @param {string} tagline
 * @returns {[string, string]}
 */
function splitTagline(tagline) {
  const comma = tagline.indexOf(", ");
  if (comma !== -1) {
    return [tagline.slice(0, comma + 1), tagline.slice(comma + 2)];
  }
  const mid = Math.floor(tagline.length / 2);
  const space = tagline.indexOf(" ", mid);
  return space === -1 ? [tagline, ""] : [tagline.slice(0, space), tagline.slice(space + 1)];
}

/**
 * Render the 1280x640 GitHub social preview SVG.
 * @param {{ id: string, theme: BannerTheme, title: string, desc: string }} opts
 */
export function renderSocialPreviewSvg({ id, theme, title, desc }) {
  const width = 1280;
  const height = 640;
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  const [line1, line2] = splitTagline(TAGLINE);
  const chipEls = renderChips(theme, { x: 96, y: 452, fontSize: 21, height: 46, gap: 14 });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="${titleId} ${descId}" font-family="${FONT}">
  <title id="${titleId}">${esc(title)}</title>
  <desc id="${descId}">${esc(desc)}</desc>
${sharedDefs(id, theme)}
  <rect width="${width}" height="${height}" fill="url(#${id}-bg)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-grid)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-a)"/>
  <rect width="${width}" height="${height}" fill="url(#${id}-glow-b)"/>
${envelopeMark(`${id}-mark`, theme.brandStart, 118, 96, 62)}
  <text x="94" y="294" font-size="110" font-weight="900" letter-spacing="-2.2" fill="url(#${id}-brand)">${esc(NAME)}</text>
  <text x="96" y="356" font-size="38" font-weight="400" fill="${theme.tagline}">${esc(line1)}</text>
${line2 ? `  <text x="96" y="404" font-size="38" font-weight="400" fill="${theme.tagline}">${esc(line2)}</text>` : ""}
${chipEls}
  <text x="96" y="576" font-size="22" font-weight="400" fill="${theme.facts}">${esc(FACTS)}</text>
  <text x="1184" y="576" font-size="22" font-weight="700" fill="${theme.repoUrl}" text-anchor="end">github.com/bompus/${esc(NAME)}</text>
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
    envChrome,
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
  ].filter(Boolean);
  const chrome = chromeCandidates.find((c) => c === envChrome || has(/** @type {string} */ (c)));
  if (chrome) {
    const tmp = mkdtempSync(join(tmpdir(), "swarmail-banner-"));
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
 * Generate all banner SVGs (and optionally social-preview.png + source.json).
 * @param {{ outDir: string, renderPng?: boolean }} opts
 */
export function generateBanners({ outDir, renderPng = false }) {
  mkdirSync(outDir, { recursive: true });
  const title = `${NAME}: ${TAGLINE}`;
  const desc = `${NAME} banner: ${TAGLINE} — ${CHIPS.join(", ")}.`;

  const outputs = [
    {
      file: "banner-dark.svg",
      svg: renderBannerSvg({ id: "swarmail-banner-dark", theme: THEMES.dark, title, desc }),
    },
    {
      file: "banner-light.svg",
      svg: renderBannerSvg({ id: "swarmail-banner-light", theme: THEMES.light, title, desc }),
    },
    {
      file: "social-preview.svg",
      svg: renderSocialPreviewSvg({
        id: "swarmail-social-preview",
        theme: THEMES.dark,
        title,
        desc: `${desc} ${FACTS}.`,
      }),
    },
  ];

  for (const { file, svg } of outputs) {
    writeFileSync(join(outDir, file), svg);
  }

  if (renderPng) {
    renderSvgToPng(
      join(outDir, "social-preview.svg"),
      join(outDir, "social-preview.png"),
      1280,
      640,
    );
    const images = Object.fromEntries(
      IMAGES.map((file) => [
        file,
        createHash("sha256")
          .update(readFileSync(join(outDir, file)))
          .digest("hex"),
      ]),
    );
    writeFileSync(
      join(outDir, "source.json"),
      JSON.stringify({ ...assetText(), images }, null, 2) + "\n",
    );
  }

  return outputs.map((o) => o.file);
}

function main() {
  const argv = process.argv.slice(2);
  let renderPng = false;
  let outDir = fileURLToPath(new URL("../docs/assets", import.meta.url));
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--png") {
      renderPng = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outDir = resolve(/** @type {string} */ (argv[++i]));
    } else {
      console.error(
        `unknown argument: ${arg}. Usage: bun scripts/make-banners.mjs [--png] [--out <dir>]`,
      );
      process.exit(1);
    }
  }
  const files = generateBanners({ outDir, renderPng });
  console.log(
    `wrote ${files.join(", ")}${renderPng ? ", social-preview.png, source.json" : ""} to ${outDir}`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
