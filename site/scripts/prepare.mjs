// Copies what the site shares with the rest of the repository into places Astro can serve:
// the panel's tokens and fonts, and the interactive prototype (the live demo). Nothing here
// is committed; the repository has one copy of each.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(site, "..");
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const cp = (a, b) => fs.cpSync(a, b, { recursive: true });

// Tokens and fonts for the site's own styles.
const panel = path.join(site, "src/styles/panel");
rm(panel);
fs.mkdirSync(panel, { recursive: true });
cp(path.join(repo, "panel/web/src/tokens.css"), path.join(panel, "tokens.css"));
cp(path.join(repo, "panel/web/src/fonts"), path.join(panel, "fonts"));

// The panel's drawing helpers, which the hero scene shares with the panel's own scenes.
const scripts = path.join(site, "src/scripts/panel");
rm(scripts);
fs.mkdirSync(scripts, { recursive: true });
cp(path.join(repo, "panel/web/src/draw.ts"), path.join(scripts, "draw.ts"));

// The live demo: the prototype with the same tokens, fonts and logo, served as is.
const demo = path.join(site, "public/demo");
rm(demo);
cp(path.join(repo, "design/prototype"), demo);
cp(path.join(repo, "panel/web/src/tokens.css"), path.join(demo, "tokens.css"));
cp(path.join(repo, "panel/web/src/fonts"), path.join(demo, "fonts"));
cp(path.join(repo, "assets/logo.svg"), path.join(demo, "logo.svg"));
const index = path.join(demo, "index.html");
fs.writeFileSync(
  index,
  fs
    .readFileSync(index, "utf8")
    .replaceAll('"../tokens.css"', '"tokens.css"')
    .replaceAll('"../../assets/logo.svg"', '"logo.svg"'),
);
// The prototype opens in Persian and Night; the site passes ?lang=en and ?theme=dawn along.
const app = path.join(demo, "app.js");
const src = fs.readFileSync(app, "utf8");
const from = /^(\s*)lang: "fa",\r?\n\s*theme: "night",/m;
if (!from.test(src)) throw new Error("design/prototype/app.js changed: update the start-up patch in site/scripts/prepare.mjs");
const query = 'new URLSearchParams(location.search)';
fs.writeFileSync(
  app,
  src.replace(
    from,
    (_, ind) =>
      `${ind}lang: ${query}.get("lang") === "en" ? "en" : "fa",\n${ind}theme: ${query}.get("theme") === "dawn" ? "dawn" : "night",`,
  ),
);
cp(path.join(repo, "assets/logo.svg"), path.join(site, "public/logo.svg"));
// The tab icon: a simpler drawing of the logo that stays readable at 16 pixels.
for (const icon of ["favicon.svg", "favicon.ico", "favicon-32.png", "apple-touch-icon.png"]) {
  cp(path.join(repo, "assets", icon), path.join(site, "public", icon));
}
// The pictures the docs show (the donation QR codes): the docs link to docs/images/, the site serves a copy.
const images = path.join(site, "public/docs-images");
rm(images);
cp(path.join(repo, "docs/images"), images);
// The card that link previews show (the repository's social image).
cp(path.join(repo, "assets/social-preview.png"), path.join(site, "public/social-preview.png"));

// How many times the release archives were downloaded, all releases together. Only the
// `.tar.gz` files count: the install script fetches each archive's .sha256 and .sig too, which
// would count every install three times. The total goes to the home page (through
// .downloads.json, read by astro.config.mjs) and to public/downloads.json, a shields.io
// endpoint for the README badge. Without the network (or with GitHub refusing), the site is
// built without the number and the badge keeps its last published value.
const API = "https://api.github.com/repos/Erfan-XRay/Kariz/releases?per_page=100&page=";
async function countDownloads() {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "kariz-site-build" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  let total = 0;
  for (let page = 1; page <= 20; page++) {
    const res = await fetch(API + page, { headers, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const releases = await res.json();
    for (const r of releases) {
      for (const a of r.assets ?? []) if (a.name.endsWith(".tar.gz")) total += a.download_count;
    }
    if (releases.length < 100) return total;
  }
  return total;
}
/** 14803 -> "14.8k", 1234567 -> "1.2M": what the badge shows. */
const compact = (n) =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n);
const cache = path.join(site, ".downloads.json");
const badge = path.join(site, "public/downloads.json");
try {
  const total = await countDownloads();
  fs.writeFileSync(cache, `${JSON.stringify({ total, at: new Date().toISOString() })}\n`);
  fs.writeFileSync(
    badge,
    `${JSON.stringify({ schemaVersion: 1, label: "downloads", message: compact(total), color: "34d0c3", cacheSeconds: 3600 })}\n`,
  );
  console.log(`downloads: ${total}`);
} catch (e) {
  rm(cache);
  rm(badge);
  console.warn(`downloads: not counted (${e.message}); the site is built without the number`);
}

console.log("site assets ready");
