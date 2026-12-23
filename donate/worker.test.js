import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, test } from "node:test";
import worker, { centsOf, currentGoal, forgetMinimums, worth } from "./worker.js";

/** Cloudflare's D1, over a SQLite in memory. */
function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const prepare = (sql) => {
    let args = [];
    const q = {
      bind: (...a) => ((args = a), q),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async () => db.prepare(sql).get(...args) ?? null,
      run: async () => db.prepare(sql).run(...args),
    };
    return q;
  };
  return { raw: db, prepare, batch: (list) => Promise.all(list.map((q) => q.run())) };
}

const ORIGIN = "https://donate.test";
let env, calls, mins, telegram;

beforeEach(() => {
  forgetMinimums();
  calls = [];
  mins = () => 0.5;
  telegram = 200;
  env = {
    DB: d1(),
    GOALS: '[{"version":"3.1","usd":30}]',
    NOWPAYMENTS_API_KEY: "k",
    NOWPAYMENTS_IPN_SECRET: "s",
    TELEGRAM_TOKEN: "t",
    TELEGRAM_CHAT: "1",
  };
  globalThis.fetch = async (url, init) => {
    url = String(url);
    calls.push({ url, body: init?.body && JSON.parse(init.body) });
    if (url.includes("/min-amount")) return Response.json({ fiat_equivalent: mins(new URL(url).searchParams.get("currency_from")) });
    if (url.endsWith("/invoice")) return Response.json({ id: "1", invoice_url: "https://nowpayments.io/payment/?iid=1" });
    if (url.includes("api.telegram.org")) return new Response("{}", { status: telegram });
    throw new Error(`unexpected ${url}`);
  };
});

const post = (fields) => worker.fetch(new Request(`${ORIGIN}/`, { method: "POST", body: new URLSearchParams(fields) }), env);
const get = (path) => worker.fetch(new Request(ORIGIN + path), env);
const goal = async () => (await get("/goal.json")).json();
const sortKeys = (o) =>
  o && typeof o === "object" ? Object.keys(o).sort().reduce((r, k) => ({ ...r, [k]: sortKeys(o[k]) }), {}) : o;
const ipn = (body, secret = "s") =>
  worker.fetch(
    new Request(`${ORIGIN}/ipn`, {
      method: "POST",
      headers: { "x-nowpayments-sig": createHmac("sha512", secret).update(JSON.stringify(sortKeys(body))).digest("hex") },
      body: JSON.stringify(body),
    }),
    env,
  );
const invoice = () => calls.find((c) => c.url.endsWith("/invoice")).body;
const notice = (more = {}) => ({
  payment_id: 7,
  payment_status: "finished",
  price_amount: 10,
  price_currency: "usd",
  pay_amount: 10,
  actually_paid: 10,
  order_id: invoice().order_id,
  fee: { serviceFee: 0, currency: "trx" },
  ...more,
});
const sent = () => calls.filter((c) => c.url.includes("telegram")).map((c) => c.body.text);

test("an amount is read as people type it", () => {
  assert.equal(centsOf("5"), 500);
  assert.equal(centsOf("۷٫۵"), 750);
  assert.equal(centsOf("$1,000.25"), 100025);
  for (const bad of ["", "abc", "-5", "1e3", "1.234", null]) assert.equal(centsOf(bad), null, String(bad));
});

test("what a goal got over its target goes to the next", () => {
  const goals = [
    { version: "3.1", usd: 30 },
    { version: "3.2", usd: 20, extra: 2 },
  ];
  assert.deepEqual(currentGoal(goals, { 3.1: 3500, 3.2: 100 }), { version: "3.2", goal: 20, raised: 8 });
  assert.equal(currentGoal(goals, { 3.1: 1000 }).raised, 2, "a goal that fell short takes nothing from the next");
  assert.equal(currentGoal([], {}), null);
});

test("a donation: to the gateway, counted once, told once, the note forgotten", async () => {
  const res = await post({ amount: "10", kind: "feature", message: "<b>dark</b> mode", contact: "@me", panel: "3.0.0" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "https://nowpayments.io/payment/?iid=1");
  assert.equal(invoice().price_amount, 10);
  assert.ok(!JSON.stringify(invoice()).includes("dark"), "the note does not go to the gateway");
  assert.equal((await goal()).raised, 0);

  assert.equal((await ipn(notice({ payment_status: "waiting" }))).status, 200);
  assert.equal((await goal()).raised, 0);
  await ipn(notice());
  await ipn(notice());
  await ipn(notice({ payment_status: "partially_paid", actually_paid: 5 }));
  assert.deepEqual(await goal(), { version: "3.1", goal: 30, raised: 10 });
  assert.equal(sent().length, 1);
  assert.match(sent()[0], /\$10 .*3\.1[\s\S]*قابلیت: <b>dark<\/b> mode[\s\S]*@me[\s\S]*3\.0\.0/);
  assert.equal(env.DB.raw.prepare("SELECT message || contact AS m FROM donations").get().m, "");

  await ipn(notice({ payment_status: "refunded" }));
  assert.equal((await goal()).raised, 0);
});

test("a forged notice counts for nothing", async () => {
  await post({ amount: "10" });
  assert.equal((await ipn(notice(), "wrong")).status, 401);
  assert.equal((await worker.fetch(new Request(`${ORIGIN}/ipn`, { method: "POST", body: "{}" }), env)).status, 401);
  assert.equal((await goal()).raised, 0);
});

test("a notice of something else of the account is ignored", async () => {
  await post({ amount: "10" });
  assert.equal((await ipn(notice({ order_id: "shop-1" }))).status, 200);
  assert.equal((await ipn(notice({ order_id: null }))).status, 200);
  assert.equal((await goal()).raised, 0);
});

test("two parts of one invoice are not worth more than the invoice", async () => {
  await post({ amount: "10" });
  await ipn(notice({ payment_status: "partially_paid", actually_paid: 4 }));
  assert.equal((await goal()).raised, 4);
  await ipn(notice({ payment_id: 8, parent_payment_id: 7 }));
  assert.equal((await goal()).raised, 10);
  assert.equal(worth({ payment_status: "finished", price_currency: "eur", price_amount: 5 }), null);
});

test("what cannot be paid is said before the gateway", async () => {
  for (const amount of ["0.5", "x", "99999999"]) assert.equal((await post({ amount })).status, 400, amount);
  mins = () => 4;
  let res = await post({ amount: "1", lang: "en", message: 'a "quote" <script>' });
  let html = await res.text();
  assert.equal(res.status, 400);
  assert.match(html, /\$4\.00 \(with/);
  assert.ok(html.includes("&#60;script&#62;") && !html.includes("<script"));

  forgetMinimums();
  mins = (coin) => (coin === "btc" ? 9 : 0.4);
  res = await post({ amount: "5", lang: "en" });
  html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /only with: USDT \(TRC20\), /);
  assert.match(html, /name="seen" value="500"/);
  assert.ok(!calls.some((c) => c.url.endsWith("/invoice")));
  assert.equal((await post({ amount: "5", seen: "500" })).status, 303);
});

test("no minimums is no reason to stop someone", async () => {
  mins = () => {
    throw new Error("down");
  };
  assert.equal((await post({ amount: "5" })).status, 303);
});

test("one address cannot make invoices without end", async () => {
  env.LIMIT = { limit: async () => ({ success: false }) };
  assert.equal((await post({ amount: "5" })).status, 429);
  assert.equal(calls.length, 0);
});

test("a note Telegram refused is sent by the hourly run, and unpaid donations are forgotten", async () => {
  await post({ amount: "10", message: "hello" });
  telegram = 500;
  await ipn(notice());
  assert.equal(env.DB.raw.prepare("SELECT message FROM donations").get().message, "hello");
  env.DB.raw.prepare("INSERT INTO donations (id, version, cents, message, created) VALUES ('old', '3.1', 100, 'x', 1)").run();
  telegram = 200;
  let work;
  await worker.scheduled({}, env, { waitUntil: (p) => (work = p) });
  await work;
  assert.equal(sent().length, 2);
  assert.deepEqual(
    env.DB.raw.prepare("SELECT message FROM donations").all().map((r) => r.message),
    [""],
  );
  assert.equal((await goal()).raised, 10);
});

test("the pages, and no goal", async () => {
  for (const lang of ["fa", "en"]) {
    for (const path of ["/", "/thanks"]) {
      const res = await get(`${path}?lang=${lang}`);
      const html = await res.text();
      assert.equal(res.status, 200);
      assert.ok(html.includes(`lang="${lang}"`) && !/undefined|\{\w+\}<|NaN/.test(html), path);
    }
  }
  env.GOALS = "[]";
  assert.equal(await goal(), null);
  assert.equal((await get("/")).status, 404);
});
