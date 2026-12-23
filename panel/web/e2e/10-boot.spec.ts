import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";
import { readStack } from "./stack";

// The first load: the loading screen is in the page itself (panel/web/boot), so it must stand
// there, in the saved look, before the panel's code and styles have come.

for (const theme of ["night", "dawn"] as const) {
  test(`the first paint has the saved look with nothing else loaded (${theme})`, async ({ browser }) => {
    // The system asks for the other one: what was saved counts.
    const context = await browser.newContext({ ignoreHTTPSErrors: true, colorScheme: theme === "night" ? "light" : "dark" });
    const page = await context.newPage();
    const refused: string[] = [];
    page.on("console", (m) => /Content Security Policy/i.test(m.text()) && refused.push(m.text()));
    await page.addInitScript((t) => {
      localStorage.setItem("kariz.lang", "en");
      localStorage.setItem("kariz.theme", t);
    }, theme);
    await page.route("**/assets/**", () => {}); // never answered
    await page.goto(readStack().base, { waitUntil: "commit" });
    await expect(page.locator("#boot .b-word")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.locator("html")).toHaveCSS("background-color", theme === "night" ? "rgb(16, 21, 30)" : "rgb(239, 243, 247)");
    // it was painted, not held back by the stylesheet
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName("first-contentful-paint").length)).toBe(1);
    expect(refused).toEqual([]);
    await context.close();
  });
}

test("a tab opened with a session goes to the panel with no light over it", async ({ page }) => {
  await signIn(page);
  await page.reload();
  await expect(page.locator("#app .rail")).toBeVisible();
  await expect(page.locator("#app")).not.toHaveClass(/is-rising/);
  await expect(page.locator("#boot")).toHaveCount(0);
});

test("a panel file that does not come is said, with a way to load again", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("kariz.lang", "en"));
  await page.route("**/assets/*.js", (r) => r.abort());
  await page.goto(readStack().base);
  await expect(page.locator("#boot-text")).toContainText("did not load");
  await page.unroute("**/assets/*.js");
  await page.locator("#boot-act").click();
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#boot")).toHaveCount(0);
});

test("a panel that does not answer is asked again, not taken for one without a password", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("kariz.lang", "en"));
  let down = true;
  await page.route("**/api/session", (r) => (down ? r.abort() : r.continue()));
  await page.goto(readStack().base);
  await expect(page.locator("#boot-text")).toContainText("does not answer");
  await expect(page.locator("#login")).toHaveCount(0);
  down = false;
  await expect(page.locator("#login")).toBeVisible();
  await expect(page.locator("#boot")).toHaveCount(0);
});
