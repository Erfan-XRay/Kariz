import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { goTo, signIn } from "./helpers";
import { readStack } from "./stack";

// The goal comes from GitHub and the form goes to the donation Worker: here both are answered by
// the test. The form's address is on the panel's own origin, which its security policy allows.
const give = () => `${new URL(readStack().base).origin}/give`;

async function withGoal(page: Page, goal: { version: string; goal: number; raised: number } | null, url: string | null = give()) {
  await page.route("**/api/donate", (r) => r.fulfill({ json: { url, goal } }));
}

const GOAL = { version: "99.1", goal: 30, raised: 18.5 };

test("without a place to give, nothing is said about donations", async ({ page }) => {
  await withGoal(page, GOAL, null);
  await signIn(page);
  await expect(page.locator(".rail-flow")).toBeVisible();
  await expect(page.locator(".goal-card")).toHaveCount(0);
  await goTo(page, "settings");
  await expect(page.getByText("Support Kariz")).toHaveCount(0);
});

test("the goal is in the menu, and the form goes out in a tab of its own", async ({ page, context }) => {
  await withGoal(page, GOAL);
  let sent: URLSearchParams | undefined;
  await context.route("**/give/", (r) => {
    sent = new URLSearchParams(r.request().postData() ?? "");
    expect(r.request().headers().referer).toBeUndefined();
    return r.fulfill({ contentType: "text/html", body: "gateway" });
  });
  await signIn(page);
  const card = page.locator(".goal-card");
  await expect(card).toContainText("Goal for 99.1");
  await expect(card).toContainText("$18.50 of $30");
  await card.locator(".goal-open").click();
  const dialog = page.getByRole("dialog");
  const amount = dialog.getByLabel("Amount");

  for (const wrong of ["0.5", "abc", ""]) {
    await amount.fill(wrong);
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(dialog.getByRole("alert")).toContainText("$1 or more");
  }
  expect(sent).toBeUndefined();

  await amount.fill("۷٫۵");
  await dialog.locator(".more summary").click();
  await dialog.getByRole("button", { name: "Bug" }).click();
  await expect(dialog.getByRole("link", { name: "GitHub" })).toBeVisible();
  await dialog.getByLabel("Your message").fill("It drops at night");
  await dialog.getByLabel("How to reach you").fill("@me");
  await page.waitForTimeout(500);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join()}`)).toEqual([]);

  const popup = context.waitForEvent("page");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect((await popup).getByText("gateway")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(Object.fromEntries(sent!)).toMatchObject({ amount: "۷٫۵", kind: "bug", message: "It drops at night", contact: "@me", lang: "en" });
  expect(sent!.get("panel")).toMatch(/^\d+\.\d+\.\d+/);
});

test("the goal stays in the menu, and the settings have a way in too", async ({ page }) => {
  await withGoal(page, GOAL);
  // closed in an older version, which had a button for it
  await page.addInitScript((v) => localStorage.setItem("kariz.goalHidden", v), GOAL.version);
  await signIn(page);
  await expect(page.locator(".goal-card")).toBeVisible();
  await expect(page.locator(".goal-card button")).toHaveCount(1);
  await page.goto(`${readStack().base}#/settings/upd`);
  await page.getByRole("button", { name: "Support", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Support Kariz 99.1");
});

test("the menu keeps its shape on small screens, and a phone has it under More", async ({ page }) => {
  await withGoal(page, { ...GOAL, raised: 31 });
  await signIn(page, { lang: "fa" });
  await expect(page.locator(".goal-card")).toContainText("هدف نسخه‌ی 99.1");
  await expect(page.locator(".goal-card")).toContainText("هدف کامل شد");
  // It is always there, and nothing in the menu has to be scrolled to.
  for (const [width, height] of [
    [1280, 800],
    [1280, 760],
    [1280, 700],
    [1280, 600],
    [1024, 768],
    [800, 700],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".goal-card")).toBeInViewport({ ratio: 1 });
    expect(await page.locator(".rail").evaluate((el) => el.scrollHeight - el.clientHeight), `${width}x${height}`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".goal-card")).toBeHidden();
  await page.locator(".rail-more").click();
  const row = page.locator(".more-row", { hasText: "حمایت از کاریز" });
  await expect(row).toContainText("هدف کامل شد");
  await row.click();
  await expect(page.getByRole("dialog")).toContainText("مبلغ (دلار)");
});
