# Assets

All banner artwork is generated from
[`scripts/make-banners.mjs`](../../scripts/make-banners.mjs) using the copy in
[`scripts/lib/brand.ts`](../../scripts/lib/brand.ts):

- `banner-dark.svg` and `banner-light.svg` (1280 × 320 viewBox) are the
  dual-theme SVG banners at the top of the README and `packages/mcp-relay/README.md`.
- `banner-dark.png` and `banner-light.png` are retained at their legacy paths so
  already-published `swarmail-mcp` npm READMEs that link to them on `main` keep
  working images.
- `social-preview.svg` (1280 × 640 viewBox) is the vector source for GitHub's
  social preview image.
- `social-preview.png` (1280 × 640) is the raster export uploaded by hand under
  Settings, General, Social preview (a change here does not reach GitHub by
  itself; remake and upload it whenever the banner changes).

Regenerate the SVG banners (zero external dependencies):

```bash
bun scripts/make-banners.mjs
```

Regenerate the SVG banners, `social-preview.png`, and `source.json` (requires
`rsvg-convert`, `resvg`, or headless Chrome/Chromium via `CHROME_BIN`, `CHROME`,
or `PATH`):

```bash
bun scripts/make-banners.mjs --png
```

`source.json` records the brand text from `scripts/lib/brand.ts` and a SHA-256
digest of each generated asset. `bun run check` fails when the text or any asset
drifts.

The dual-theme benchmark charts (`docs/benchmark-dark.svg` and
`docs/benchmark-light.svg`) are generated from `bench/results/summary.json`:

```bash
bun bench/make-assets.ts
```
