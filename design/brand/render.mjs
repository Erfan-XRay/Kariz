// Makes every picture of the logo from assets/logo.svg, and the banner and the link preview card
// from banner.html. Run it after changing one of them (it uses panel/web's Playwright):
//
//   cd panel/web && npm ci && cd ../.. && PW_CHANNEL=msedge node design/brand/render.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const brand = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(brand, "../..");
const at = (...p) => path.join(repo, ...p);
const { chromium } = createRequire(at("panel/web/package.json"))("@playwright/test");

const logo = fs.readFileSync(at("assets/logo.svg"), "utf8");
// A phone cuts the corners itself: its icons are square to the edge.
const square = logo.replace('height="256" rx="58"', 'height="256"');
// Android may cut a circle: the mark is smaller, so all of it stays inside.
const maskable = square.replace('<g id="mark">', '<g id="mark" transform="translate(128 134) scale(.78) translate(-128 -134)">');

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const png = async (svg, size) => {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  await page.setContent(`<style>body{margin:0}img{display:block}</style><img src="${src}" width="${size}" height="${size}">`);
  const out = await page.screenshot({ omitBackground: true });
  await page.close();
  return out;
};
/** An .ico with a PNG in it for each size. */
const ico = (pics) => {
  const head = Buffer.alloc(6 + 16 * pics.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pics.length, 4);
  let from = head.length;
  pics.forEach(([size, data], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size, e);
    head.writeUInt8(size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(from, e + 12);
    from += data.length;
  });
  return Buffer.concat([head, ...pics.map(([, data]) => data)]);
};
const save = (data, ...files) => files.forEach((f) => fs.writeFileSync(at(f), data));

save(logo, "panel/web/src/logo.svg", "assets/favicon.svg", "panel/web/public/favicon.svg");
save(ico(await Promise.all([16, 32, 48].map(async (n) => [n, await png(logo, n)]))), "assets/favicon.ico", "panel/web/public/favicon.ico");
save(await png(logo, 32), "assets/favicon-32.png");
save(await png(square, 180), "assets/apple-touch-icon.png", "panel/web/public/apple-touch-icon.png");
save(await png(logo, 192), "panel/web/public/icon-192.png");
save(await png(logo, 512), "panel/web/public/icon-512.png");
save(await png(maskable, 512), "panel/web/public/icon-maskable-512.png");
// For the pictures of channels and accounts.
save(await png(square, 1024), "assets/logo-1024.png");

const banner = pathToFileURL(path.join(brand, "banner.html")).href;
const shoot = async (url, height, scale, options) => {
  const page = await browser.newPage({ viewport: { width: 1280, height }, deviceScaleFactor: scale });
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.screenshot({ omitBackground: true, ...options });
  await page.close();
};
await shoot(banner, 420, 1.5, { path: at("assets/banner.png") });
await shoot(`${banner}?card`, 640, 1, { path: at("assets/social-preview.png") });
await browser.close();
