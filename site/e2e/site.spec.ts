import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { FrameLocator, Page } from "@playwright/test";

const B = "/Kariz";
const PAGES = [
  "/",
  "/docs/",
  "/docs/how-it-works/",
  "/docs/transports/",
  "/docs/troubleshooting/",
  "/try/",
  "/fa/",
  "/fa/docs/",
  "/fa/docs/how-it-works/",
  "/fa/docs/getting-started/",
  "/fa/docs/transports/",
  "/docs/tour/",
  "/fa/docs/tour/",
  "/docs/video/",
  "/fa/docs/video/",
  "/fa/docs/using-the-panel/",
];

async function open(page: Page, path: string, theme: "night" | "dawn" = "night") {
  await page.addInitScript((t) => localStorage.setItem("kariz-site-theme", t), theme);
  await page.goto(`${B}${path}`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

for (const theme of ["night", "dawn"] as const) {
  for (const path of PAGES) {
    test(`${path} passes axe (${theme})`, async ({ page }) => {
      await open(page, path, theme);
      // The demo has its own tests.
      const r = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .exclude("iframe")
        .analyze();
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  }
}

test("no page scrolls sideways on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of PAGES) {
    await page.goto(`${B}${path}`);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, `${path} is wider than the phone by ${over}px`).toBeLessThanOrEqual(1);
  }
});

test("the language switch keeps the page and turns it around", async ({ page }) => {
  await open(page, "/docs/transports/");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await page.getByRole("link", { name: "Read this page in Persian" }).click();
  await expect(page).toHaveURL(`${B}/fa/docs/transports/`);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  // Every page is translated: the Persian text, right to left, with no notice.
  await expect(page.locator(".notice")).toHaveCount(0);
  await expect(page.locator("article.prose")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("article.prose h1")).toHaveText("ترنسپورت‌ها");
  await page.getByRole("link", { name: "خواندن این صفحه به انگلیسی" }).click();
  await expect(page).toHaveURL(`${B}/docs/transports/`);
});

test("a translated page is Persian all the way, code stays left to right", async ({ page }) => {
  await open(page, "/fa/docs/getting-started/");
  await expect(page.locator("article.prose")).toHaveAttribute("dir", "rtl");
  await expect(page.locator(".notice")).toHaveCount(0);
  await expect(page.locator(".prose .code").first()).toBeVisible(); // wrapped by the page script
  // A block the page script wrapped: the first <pre> of the page is a mermaid diagram that is
  // replaced by its drawing once it is ready, and an element that went away has no direction.
  const dir = await page.locator("article.prose .code pre").first().evaluate((el) => getComputedStyle(el).direction);
  expect(dir).toBe("ltr");
});

test("search finds a page, from the keyboard", async ({ page }) => {
  await open(page, "/docs/");
  await page.keyboard.press("Control+k");
  await expect(page.locator("dialog.search")).toBeVisible();
  await page.keyboard.type("early data");
  await expect(page.locator("[data-search-results] li").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${B}/docs/[a-z0-9-]+/`));
  await expect(page).not.toHaveURL(`${B}/docs/`);
});

test("search in Persian looks only at the Persian pages", async ({ page }) => {
  await open(page, "/fa/docs/");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("عیب");
  const first = page.locator("[data-search-results] li a").first();
  await expect(first).toBeVisible();
  expect(await first.getAttribute("href")).toContain("/fa/");
});

test("the transport chooser gives one answer at a time", async ({ page }) => {
  await open(page, "/docs/how-it-works/");
  const box = page.locator("[data-chooser]");
  await expect(box.locator(".verdict:visible")).toHaveCount(1);
  await box.getByLabel("Yes").first().check(); // a CDN in between
  await expect(box.locator(".verdict:visible")).toHaveCount(1);
  await expect(box.locator(".verdict:visible code").first()).toHaveText("wss");
  await box.getByLabel("No").first().check(); // no CDN, UDP works, lossy, no games
  await expect(box.locator(".verdict:visible code").first()).toHaveText("kcp");
});

test("the tunnel diagram turns around", async ({ page }) => {
  await open(page, "/docs/how-it-works/");
  const fig = page.locator(".tunnel-dia");
  await expect(fig.locator("svg").getByText("the exit dials the entry")).toBeVisible();
  await fig.getByRole("button", { name: "Direct" }).click();
  await expect(fig.locator("svg").getByText("the entry dials the exit")).toBeVisible();
  await expect(fig.getByRole("button", { name: "Direct" })).toHaveAttribute("aria-pressed", "true");
});

test("a code block copies, and the reader is told", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "/docs/getting-started/");
  const block = page.locator(".prose .code").first();
  await block.hover();
  await block.getByRole("button", { name: "Copy" }).click();
  await expect(block.getByRole("button")).toHaveText("Copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.length).toBeGreaterThan(5);
});

test("the low-power switch stops every animation and is kept", async ({ page }) => {
  await open(page, "/docs/how-it-works/");
  const flow = page.locator(".dia-flow").first();
  expect(await flow.evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");
  await page.getByRole("button", { name: "Low power: stop animation" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-low", "1");
  expect(await flow.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-low", "1");
});

test("the low-power button brings motion back when the system asks for less", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/docs/how-it-works/");
  const flow = page.locator(".dia-flow").first();
  const button = page.getByRole("button", { name: "Low power: stop animation" });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  expect(await flow.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  await button.click();
  await expect(page.locator("html")).toHaveAttribute("data-low", "0");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(await flow.evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-low", "0");
});

test("the video page has a player and chapters that move it", async ({ page }) => {
  await open(page, "/docs/video/");
  const video = page.locator("video[data-video]");
  await expect(video).toHaveAttribute("poster", /poster\.jpg$/);
  await expect(video.locator("source")).toHaveAttribute("src", /kariz-panel-tutorial\.mp4$/);
  await page.locator("[data-seek]").nth(3).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => Math.round(v.currentTime))).toBeGreaterThanOrEqual(30);
});

test("reduced motion holds the hero still and one screen tall", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/");
  const hero = page.locator(".hero");
  await expect(hero).toHaveClass(/ready/);
  const [h, vh] = await hero.evaluate((el) => [el.getBoundingClientRect().height, window.innerHeight]);
  expect(h).toBeLessThanOrEqual(vh + 1);
});

test("scrolling walks through the gallery: the words change at each stop", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator(".hero")).toHaveClass(/ready/);
  const words = page.locator("[data-stop]");
  await expect(words).toHaveCount(4);
  for (const [i, at] of [0, 0.29, 0.53, 0.77].entries()) {
    await page.evaluate((k) => {
      const s = document.querySelector<HTMLElement>(".hero")!;
      window.scrollTo({ top: (s.offsetHeight - window.innerHeight) * k, behavior: "instant" });
    }, at);
    await expect(words.nth(i)).toHaveCSS("opacity", "1");
    // One group at a time can be read or reached with the keyboard.
    await expect(page.locator("[data-stop]:not([inert])")).toHaveCount(1);
  }
});

for (const theme of ["night", "dawn"] as const) {
  test(`the walk ends in the page's own colour, and the bar takes the page's theme (${theme})`, async ({ page }) => {
    await open(page, "/", theme);
    await expect(page.locator(".hero")).toHaveClass(/ready/);
    await expect(page.locator(".top")).toHaveAttribute("data-theme", "night");
    await page.evaluate(() => {
      const s = document.querySelector<HTMLElement>(".hero")!;
      window.scrollTo({ top: s.offsetTop + s.offsetHeight - window.innerHeight, behavior: "instant" });
    });
    await expect(page.locator("[data-gallery]")).toHaveCSS("opacity", "0");
    await page.locator("#s1").scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo({ top: document.querySelector<HTMLElement>(".stratum")!.offsetTop, behavior: "instant" }));
    await expect(page.locator(".top")).not.toHaveAttribute("data-theme");
  });
}

/** Signs in to the demo with its password. */
async function signIn(demo: FrameLocator) {
  await demo.locator("#pw").fill("kariz");
  await demo.locator("form button[type=submit]").click();
  await expect(demo.locator("#app.is-on")).toBeVisible({ timeout: 15_000 });
}

test("without a graphics card the gallery is a still picture, and the walk goes on", async ({ page }) => {
  await page.addInitScript(() => {
    const ask = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name: number) {
      return name === 0x9246 ? "ANGLE (Google, Vulkan (SwiftShader Device), SwiftShader driver)" : ask.call(this, name);
    };
  });
  for (const path of ["/", "/demo/index.html?lang=en"]) {
    await page.goto(`${B}${path}`);
    await expect(page.locator("picture img").first()).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(page.locator(".is-live")).toHaveCount(0);
  }
});

for (const [path, lang, dir, wizard, theme] of [
  ["/try/", "en", "ltr", "New tunnel", "dawn"],
  ["/fa/try/", "fa", "rtl", "تانل تازه", "night"],
] as const) {
  test(`the demo is the panel, in the page's language and theme (${lang}, ${theme})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await open(page, path, theme);
    const demo = page.frameLocator("iframe");
    await expect(demo.locator("html")).toHaveAttribute("dir", dir);
    await expect(demo.locator("html")).toHaveAttribute("lang", lang);
    await expect(demo.locator("html")).toHaveAttribute("data-theme", theme);
    // The frame ends below the fold of this window: down to it, as a reader would go.
    await page.locator("iframe").evaluate((f) => f.scrollIntoView({ block: "end" }));
    // A trial click fails if something lies over the note, which being visible does not.
    await demo.locator(`.demo-note[lang=${lang}]`).click({ trial: true });
    await signIn(demo);
    await expect(demo.locator(".t-row")).toHaveCount(6);
    // A tunnel through the wizard, from its first question to flowing water.
    await demo.locator(".rail-item").nth(2).click();
    await demo.getByRole("button", { name: wizard }).click();
    const steps = demo.locator(".wizard .steps li");
    await expect(steps).toHaveCount(4);
    const picks = demo.locator(".wizard .pick-list");
    await picks.nth(0).getByRole("radio").nth(0).click();
    await picks.nth(1).getByRole("radio").nth(3).click();
    const next = demo.locator(".wz-foot .btn-primary");
    await next.click();
    await demo.locator("#wz-ports").fill("5555");
    await next.click();
    await next.click();
    await next.click();
    await expect(demo.locator(".wizard .steps li.done")).toHaveCount(4, { timeout: 20_000 });
    await next.click();
    await expect(demo.locator("table.tunnels tbody tr")).toHaveCount(7);
    expect(errors).toEqual([]);
  });
}

test("the demo fits a phone, with its bar at the bottom", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${B}/demo/index.html?lang=fa`);
  const demo = page.locator("body");
  await demo.locator("#pw").fill("kariz");
  await demo.locator("form button[type=submit]").click();
  await expect(demo.locator("#app.is-on")).toBeVisible({ timeout: 15_000 });
  for (const at of ["map", "servers", "tunnels", "tunnels/backup", "networks", "logs", "settings/bak"]) {
    await page.goto(`${B}/demo/index.html?lang=fa#/${at}`);
    await expect(demo.locator(".page.is-on")).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over, `${at} is wider than the phone by ${over}px`).toBeLessThanOrEqual(1);
  }
  const bar = await demo.locator(".rail").boundingBox();
  expect(bar!.y).toBeGreaterThan(700);
});

test("a page that is not there says so, with a way out", async ({ page }) => {
  const r = await page.goto(`${B}/docs/no-such-page/`);
  expect(r?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page is not here." })).toBeVisible();
});

for (const [path, next, total] of [
  ["/docs/tour/", "Next", "9 of 9"],
  ["/fa/docs/tour/", "بعدی", "9 از 9"],
] as const) {
  test(`the guided tour signs in and rings something at every step (${path})`, async ({ page }) => {
    await open(page, path);
    const demo = page.frameLocator("iframe");
    await expect(demo.locator("#login.is-on")).toBeVisible({ timeout: 15_000 });
    await expect(demo.locator(".login-field.tour-hi")).toBeVisible();
    // The steps after signing in, by what each one rings.
    for (const ring of [".scene", ".btn-primary", ".btn-primary", ".wz-step", ".diagnosis", ".log-card", "#set-bak", ".search-btn"]) {
      await page.getByRole("button", { name: next }).click();
      await expect(demo.locator(`${ring}.tour-hi`)).toBeVisible({ timeout: 15_000 });
      await expect(demo.locator(".tour-hi")).toHaveCount(1);
    }
    await expect(demo.locator(".wizard")).toHaveCount(0);
    await expect(page.locator("[data-count]")).toContainText(total);
    // Back from the wizard's step to the list: the wizard is gone again.
    await page.locator("[data-step='4'] .tour-head").click();
    await expect(demo.locator(".wizard")).toBeVisible();
    await page.locator("[data-step='3'] .tour-head").click();
    await expect(demo.locator(".page-band .btn-primary.tour-hi")).toBeVisible();
    await expect(demo.locator(".wizard")).toHaveCount(0);
  });
}
