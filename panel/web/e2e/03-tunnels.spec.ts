import AxeBuilder from "@axe-core/playwright";
import net from "node:net";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { goTo, signIn } from "./helpers";
import { freePort, startAgent } from "./stack";
import type { Agent } from "./stack";

// One panel, one real agent joined through the page, and a tunnel between them made with the
// wizard: the browser does what a person does. The tunnel's own status comes over a Unix
// socket, so the tunnel tests run on Linux (the CI); the page part runs anywhere.
test.describe.configure({ mode: "serial" });

let agent: Agent | undefined;
let echo: net.Server;
let echoPort = 0;

test.beforeAll(async () => {
  echo = net.createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo.listen(0, "127.0.0.1", r));
  echoPort = (echo.address() as net.AddressInfo).port;
});

test.afterAll(() => {
  echo.close();
  agent?.stop();
});

/** Sends something through a port and reads it back (or gives up). */
async function echoes(port: number, what: string): Promise<boolean> {
  for (let i = 0; i < 20; i++) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, "127.0.0.1");
      const timer = setTimeout(() => (s.destroy(), resolve(false)), 2000);
      s.once("error", () => (clearTimeout(timer), resolve(false)));
      s.once("data", (d) => (clearTimeout(timer), s.destroy(), resolve(d.toString() === what)));
      s.once("connect", () => s.write(what));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function refuses(port: number): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    const refused = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, "127.0.0.1");
      s.once("error", () => resolve(true));
      s.once("connect", () => (s.destroy(), resolve(false)));
    });
    if (refused) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** The Close button of the wizard's footer or of a dialog (the corner cross has the same name). */
async function closeDialog(page: Page) {
  const footer = page.locator(".wz-foot, .dialog footer").getByRole("button", { name: "Close" });
  await footer.click();
}

async function next(page: Page) {
  await page.locator(".wz-foot .btn-primary").click();
}

/** Opens the wizard and takes this server as the entry and the agent as the exit, under this name. */
async function pickServers(page: Page, name: string) {
  await page.locator(".page-band .btn-primary").click();
  await page.locator(".pick-list").nth(0).locator("button").nth(0).click();
  await page.locator(".pick-list").nth(1).locator("button").nth(1).click();
  await page.locator("#wz-name").fill(name);
}

/** The address and the port are one line until they are to be changed. */
async function openAddress(page: Page) {
  const change = page.locator(".wz-step .given").getByRole("button", { name: "Change" });
  if (await change.count()) await change.click();
}

/** The wizard for a reverse tcpmux tunnel from this server to the agent. */
async function fillWizard(page: Page, opts: { name: string; front: number; dial?: string }) {
  await pickServers(page, opts.name);
  await next(page);
  // listen on `front`, reach the echo server's port
  await page.locator("#wz-ports").fill(`${opts.front}=${echoPort}`);
  await next(page); // the connection: reverse, tcpmux, balanced
  await openAddress(page);
  await page.locator("#wz-port").fill(String(await freePort()));
  if (opts.dial) await page.locator("#wz-dial").fill(opts.dial);
  await next(page); // review
}

test("a server is added with a join code and comes online", async ({ page }) => {
  await signIn(page);
  await goTo(page, "servers");
  await page.locator(".page-band .btn-primary").click();
  await page.locator("#add-name").fill("far-away");
  await page.getByRole("button", { name: /Make a join code/i }).click();
  const shown = await page.locator("pre.code").first().innerText();
  const code = /kz1_[A-Za-z0-9_-]+/.exec(shown)?.[0];
  expect(code, "a join code is shown").toBeTruthy();
  agent = startAgent(code!);
  await expect(page.locator(".waiting.done")).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: /Done/i }).click();
  await expect(page.locator(".srv", { hasText: "far-away" })).toContainText(/online/i);
});

test("the wizard asks for UDP clients per port only when the tunnel forwards UDP", async ({ page }) => {
  await signIn(page);
  await goTo(page, "tunnels");
  await pickServers(page, "udp-check");
  await next(page);
  await page.locator("#wz-ports").fill("4433");
  // TCP: nothing about UDP (its limits are folded under More options)
  await page.locator(".more > summary").click();
  await expect(page.locator("#wz-udpflows")).toHaveCount(0);
  await page.getByRole("button", { name: "TCP+UDP", exact: true }).click();
  const flows = page.locator("#wz-udpflows");
  await expect(flows).toBeVisible();
  await expect(flows).toHaveAttribute("placeholder", "4096 (default)");
  await flows.fill("70000");
  await next(page);
  await expect(page.getByText(/UDP clients per port: a whole number from 1 to 65536/).first()).toBeVisible();
  await flows.fill("8192");
  await page.getByRole("button", { name: "TCP", exact: true }).click();
  await expect(page.locator("#wz-udpflows")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

for (const transport of ["smart", "kcp", "quic"]) test(`a ${transport} tunnel takes several addresses and keeps the order they are put in`, async ({ page }) => {
  await signIn(page);
  await goTo(page, "tunnels");
  await pickServers(page, `${transport}-check`);
  await next(page);
  await page.locator("#wz-ports").fill("4433");
  await next(page);
  await page.getByRole("button", { name: transport, exact: true }).click();
  await openAddress(page);
  await page.getByRole("button", { name: "Add a backup address" }).click();
  const port = String(await freePort());
  await page.locator("#wz-port").fill(port);
  // The addresses only: a smart tunnel's transports are a list of the same kind, under More options.
  const list = page.locator(".paths", { has: page.locator("#wz-path") });
  const rows = () => list.locator(".arr-name > span:first-child").allInnerTexts();
  // Whatever the panel guessed goes: the test puts its own in.
  for (let left = (await rows()).length; left > 0; left--) {
    await list.locator('[data-part="remove"]').first().click();
    await expect.poll(async () => (await rows()).length).toBe(left - 1);
  }
  const add = async (addr: string) => {
    await page.locator("#wz-path").fill(addr);
    await page.locator("#wz-path").press("Enter");
  };
  await next(page);
  await expect(page.locator(".wz-step, .wz-foot").getByText(/Address of/).first()).toBeVisible();
  await add("203.0.113.5");
  await add("203.0.113.5:3080");
  await expect(page.getByText(/Not an IP or a domain/)).toBeVisible();
  await add("[2001:db8::5]");
  await add("example.com");
  await expect.poll(rows).toEqual(["203.0.113.5", "2001:db8::5", "example.com"]);
  // IPv6 first, with its button; the domain goes.
  await page.getByRole("button", { name: "Move 2001:db8::5 up" }).click();
  await page.getByRole("button", { name: "Remove example.com" }).click();
  await expect.poll(rows).toEqual(["2001:db8::5", "203.0.113.5"]);
  await next(page);
  // The review: the listening side takes IPv6 too, the other one has both, in this order.
  const review = page.locator(".review");
  await expect(review).toContainText(`[::]:${port}`);
  await expect(review).toContainText(`[2001:db8::5]:${port} → 203.0.113.5:${port}`);
  await page.keyboard.press("Escape");
});

test("the wizard says what is missing, goes back by its steps, and asks before it is left", async ({ page }) => {
  await signIn(page);
  await goTo(page, "tunnels");
  await pickServers(page, "Not A Name");
  await next(page);
  await expect(page.locator("#wz-err")).toContainText(/small Latin letters/i);
  await page.locator("#wz-name").fill("steps-check");
  await expect(page.locator("#wz-err")).toHaveCount(0);
  // Enter in a field is Next
  await page.locator("#wz-name").press("Enter");
  await next(page);
  await expect(page.locator(".wz-step .err")).toContainText(/at least one port/i);
  await page.locator("#wz-ports").fill("4433");
  await page.locator("#wz-ports").press("Enter");
  await expect(page.locator(".steps li.now")).toContainText("Connection");
  // a step that is done opens again, and what was typed is still there
  await page.locator(".steps .step-btn").nth(0).click();
  await expect(page.locator("#wz-name")).toHaveValue("steps-check");
  await page.locator(".steps .step-btn").nth(2).click();
  await expect(page.locator(".steps li.now")).toContainText("Connection");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep going" }).click();
  await expect(page.locator(".wizard")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.locator(".wizard")).toHaveCount(0);
});

test("every step of the wizard passes axe and fits a phone", async ({ page }) => {
  for (const [width, lang, theme] of [[1280, "en", "dawn"], [375, "fa", "night"]] as const) {
    await page.setViewportSize({ width, height: 812 });
    await signIn(page);
    await page.evaluate(([l, th]) => (localStorage.setItem("kariz.lang", l), localStorage.setItem("kariz.theme", th)), [lang, theme]);
    await page.reload();
    await expect(page.locator("#app .rail")).toBeVisible({ timeout: 30_000 });
    await goTo(page, "tunnels");
    await pickServers(page, "axe-check");
    for (let step = 0; step < 4; step++) {
      if (step === 1) await page.locator("#wz-ports").fill("4433, 8080-8090");
      await page.waitForTimeout(500);
      const { violations } = await new AxeBuilder({ page }).include(".wizard").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(violations.map((v) => `step ${step}: ${v.id} ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
      const wide = await page.evaluate(() => { const b = document.querySelector(".wz-body")!; return b.scrollWidth - b.clientWidth; });
      expect(wide, `step ${step} is wider than ${width}`).toBeLessThanOrEqual(1);
      if (step < 3) await next(page);
    }
  }
});

test.describe("the tunnel", () => {
  test.skip(process.platform === "win32", "the tunnels' status comes over a Unix socket");

  let front = 0;

  test("is made with the wizard, carries traffic, and is edited", async ({ page }) => {
    front = await freePort();
    await signIn(page);
    await goTo(page, "tunnels");
    await fillWizard(page, { name: "demo", front });
    await page.locator(".wz-foot .btn-primary").click(); // Build
    await expect(page.locator(".wz-step p.ok")).toContainText(/Done/i, { timeout: 60_000 });
    for (const li of await page.locator(".checklist li").all()) await expect(li).toHaveClass(/ok/);
    await closeDialog(page);
    expect(await echoes(front, "through the wizard's tunnel")).toBe(true);

    // it shows up as up, and its page opens
    const row = page.locator(".tunnels tr", { hasText: "demo" });
    await expect(row).toContainText(/flowing/i, { timeout: 30_000 });
    // both sides are reported (the entry's name and the agent's), so it can be edited as a pair
    await expect(row).toContainText("far-away", { timeout: 30_000 });
    await row.click();
    await page.getByRole("button", { name: "Edit" }).click();
    // one page, filled in from the servers: the ports field shows what is there now
    await expect(page.locator("#te-ports")).toHaveValue(`${front}=${echoPort}`);
    const newFront = await freePort();
    await page.locator("#te-ports").fill(`${newFront}=${echoPort}`);
    await page.locator(".edit-bar .btn-primary").click(); // Save
    await expect(page.locator(".tunnel-edit p.ok")).toContainText(/Done/i, { timeout: 60_000 });
    await page.locator(".edit-bar").getByRole("button", { name: "Close" }).click();
    expect(await echoes(newFront, "after the edit")).toBe(true);
    expect(await refuses(front), "the old port is closed").toBe(true);
    front = newFront;
  });

  test("shows its usage, and its server's with a quota", async ({ page }) => {
    await signIn(page);
    await goTo(page, "tunnels");
    // Both sides run on this one machine, over the loopback, which no provider counts: the
    // numbers stay near zero here, so this checks the page and the panel's answers.
    await expect(page.locator(".tunnels th", { hasText: "This month" })).toBeVisible();
    await page.locator(".tunnels tr", { hasText: "demo" }).click();
    await page.getByRole("tab", { name: "Usage" }).click();
    const usage = page.locator("#td-panel-usage .usage");
    await expect(usage.locator(".us-amount")).toHaveCount(4);
    await expect(usage.locator(".us-amount").first()).toContainText("Today");
    // days picked on the calendar: today alone
    await usage.getByRole("button", { name: "Pick days…" }).click();
    await page.locator(".dialog .cal-day.today").click();
    await page.locator(".dialog").getByRole("button", { name: "Show" }).click();
    await expect(page.locator(".dialog")).toHaveCount(0);
    await expect(usage.locator(".us-range-head")).toBeVisible();

    // A server's usage: its network card counts (the CI machine's), and a quota is set.
    await goTo(page, "servers");
    await page.locator(".srv").first().getByRole("button", { name: "Usage" }).click();
    const dialog = page.locator(".dialog.wide");
    await expect(dialog.getByRole("button", { name: "Network card" })).toBeVisible();
    await dialog.getByRole("button", { name: "Set a quota" }).click();
    await page.locator("#q-amount").fill("1");
    await page.locator(".dialog:not(.wide)").getByRole("button", { name: "Save" }).click();
    await expect(dialog.locator(".us-quota")).toBeVisible({ timeout: 10_000 });
    await expect(dialog.locator(".us-quota-head")).toContainText(/ 1(.0+)? TB/);
    // and removed again
    await dialog.getByRole("button", { name: "Edit quota" }).click();
    await page.locator(".dialog:not(.wide)").getByRole("button", { name: "Remove quota" }).click();
    await expect(dialog.locator(".us-quota")).toHaveCount(0, { timeout: 10_000 });
  });

  test("is given a name to be shown by, and says how long it has been up", async ({ page }) => {
    await signIn(page);
    await goTo(page, "tunnels");
    const row = page.locator(".tunnels tr", { hasText: "demo" });
    // a connected tunnel says for how long
    await expect(row.locator(".t-up")).toHaveText(/\d+ (min|h|d)/, { timeout: 30_000 });
    await row.click();
    const head = page.locator(".hero-route .head");
    await expect(head.locator(".tag.up-for")).toContainText("Up for");
    await head.getByRole("button", { name: "Rename demo" }).click();
    await page.locator("#rn-label").fill("  Web   Germany ");
    await page.locator(".dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".toast", { hasText: "Now shown as Web Germany." })).toBeVisible();
    // the label is the title; its own name, which its services keep, is under it
    await expect(head.locator(".td-name")).toHaveText("Web Germany", { timeout: 10_000 });
    await expect(head.locator(".td-system")).toHaveText("demo");
    await page.reload();
    await goTo(page, "tunnels");
    await expect(page.locator(".tunnels tr .t-name", { hasText: "Web Germany" })).toBeVisible();
    // and back to its own name
    await page.locator(".tunnels tr", { hasText: "demo" }).click();
    await head.getByRole("button", { name: "Rename Web Germany" }).click();
    await page.locator(".dialog").getByRole("button", { name: "Use its own name" }).click();
    await expect(head.locator(".td-name")).toHaveText("demo", { timeout: 10_000 });
    await expect(head.locator(".td-system")).toHaveCount(0);
  });

  test("makes a direct-download link and checks its path", async ({ page }) => {
    await signIn(page);
    await goTo(page, "tunnels");
    await page.locator(".t-name").first().click();
    await page.locator("#td-tab-direct").click();
    // the inbound here is the test's echo server, which listens on 127.0.0.1 only
    await page.locator("#dd-from").fill("127.0.0.1");
    await page.locator("#dd-up").fill("entry.example.com");
    const links = page.locator("#dd-links");
    await links.fill("vless://7a4f6c1e-2f0b-4b39-9c56-0a1b2c3d4e5f@203.0.113.9:443?type=ws&security=tls");
    await expect(page.locator(".dd .err")).toContainText("does not use XHTTP");
    await links.fill(`vless://7a4f6c1e-2f0b-4b39-9c56-0a1b2c3d4e5f@203.0.113.9:${echoPort}?type=xhttp&security=reality&sni=www.example.com&pbk=KEY&path=%2Fup#user`);
    const made = page.locator(".dd > .field .code");
    await expect(made).toContainText("@entry.example.com:");
    await expect(made).toContainText("downloadSettings");
    await page.getByRole("button", { name: "Check the download path" }).click();
    await expect(page.locator(".dd-check .bad")).toContainText("open only to the server itself");
    await expect(page.locator(".dd-check .ok")).toContainText("reached the download address");
    const { violations } = await new AxeBuilder({ page }).include(".dd").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
  });

  test("is stopped, started again and deleted, from its page", async ({ page }) => {
    await signIn(page);
    await goTo(page, "tunnels");
    // The tunnel's page opens once. After each action its dialog closes and the tunnel's page
    // is there again, showing what the servers say now.
    await page.locator(".tunnels tr", { hasText: "demo" }).click();
    // the actions in the page's head (a stopped tunnel also offers Start in its notice)
    const head = page.locator(".hero-route .head");
    await head.getByRole("button", { name: "Stop", exact: true }).click();
    await page.locator(".dialog .btn-primary").click();
    await expect(page.locator(".dialog p.ok")).toContainText(/Done/i, { timeout: 60_000 });
    await closeDialog(page);
    expect(await refuses(front), "a stopped tunnel listens nowhere").toBe(true);

    await head.getByRole("button", { name: "Start", exact: true }).click();
    await page.locator(".dialog .btn-primary").click();
    await expect(page.locator(".dialog p.ok")).toContainText(/Done/i, { timeout: 60_000 });
    await closeDialog(page);
    expect(await echoes(front, "after starting again")).toBe(true);

    // deleting is in the menu of the less used actions
    await head.getByRole("button", { name: "More actions" }).click();
    await head.getByRole("menuitem", { name: "Delete" }).click();
    // deleting waits for the tunnel's name to be typed
    await expect(page.locator(".dialog .btn-danger")).toBeDisabled();
    await page.locator("#run-confirm").fill("demo");
    await page.locator(".dialog .btn-danger").click();
    await expect(page.locator(".dialog p.ok")).toContainText(/Done/i, { timeout: 60_000 });
    // the dialog of a finished delete closes by itself
    await expect(page.locator(".dialog")).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(".tunnels tr", { hasText: "demo" })).toHaveCount(0, { timeout: 30_000 });
    expect(await refuses(front), "a deleted tunnel listens nowhere").toBe(true);
  });

  test("that cannot connect is undone on both servers and says why", async ({ page }) => {
    const front2 = await freePort();
    await signIn(page);
    await goTo(page, "tunnels");
    // the other side is told an address nothing answers at
    await fillWizard(page, { name: "lost", front: front2, dial: "192.0.2.1" });
    await page.locator(".wz-foot .btn-primary").click();
    await expect(page.locator(".wz-step p.err").first()).toBeVisible({ timeout: 80_000 });
    await expect(page.locator(".wz-step")).toContainText(/removed/i);
    expect(await refuses(front2), "nothing was left listening").toBe(true);
    await closeDialog(page);
    await expect(page.locator(".tunnels tr", { hasText: "lost" })).toHaveCount(0, { timeout: 30_000 });
  });
});
