// The donation goal of the next Kariz release, on Cloudflare Workers. It makes a NOWPayments
// invoice for the amount someone typed, counts it when NOWPayments says it was paid, and hands
// the note that came with it to a private Telegram chat. The money never passes through here.

import { page } from "./page.js";

const API = "https://api.nowpayments.io/v1";
const WEEK = 7 * 24 * 3600;
const MAX_MESSAGE = 1000;
const MAX_CONTACT = 100;
/** Above this it is a typing slip, not a donation. */
const MAX_USD = 1_000_000;
const KINDS = ["feature", "bug", "other"];

/** The coins whose smallest payment is looked up before someone is sent to pay. */
const COINS = { usdttrc20: "USDT (TRC20)", usdtbsc: "USDT (BSC)", trx: "TRX", ton: "TON", ltc: "LTC", btc: "BTC" };

const now = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- goals

function goalsOf(env) {
  const list = JSON.parse(env.GOALS || "[]");
  for (const g of list) {
    if (!/^\d+\.\d+$/.test(g.version) || !(g.usd > 0)) throw new Error("GOALS: a version like 3.1 and usd over 0");
  }
  return list;
}

/** The last goal and what it has, with what the goals before it got over their targets. */
export function currentGoal(goals, centsByVersion) {
  let over = 0;
  let last = null;
  for (const g of goals) {
    const got = over + (centsByVersion[g.version] ?? 0) + Math.round((g.extra ?? 0) * 100);
    over = Math.max(0, got - Math.round(g.usd * 100));
    last = { version: g.version, goal: g.usd, raised: got / 100 };
  }
  return last;
}

async function goalNow(env) {
  // A donation counts for at most what its invoice was for: when someone pays in two parts,
  // NOWPayments may give both parts the price of the whole.
  const { results } = await env.DB.prepare(
    `SELECT version, sum(got) AS cents FROM (
       SELECT d.version AS version, min(d.cents, sum(p.cents)) AS got
       FROM donations d JOIN payments p ON p.donation = d.id GROUP BY d.id
     ) GROUP BY version`,
  ).all();
  return currentGoal(goalsOf(env), Object.fromEntries(results.map((r) => [r.version, r.cents])));
}

// ---------------------------------------------------------------- the form

const latin = (s) =>
  s.replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

/** Dollars as cents; null if it is not an amount. */
export function centsOf(text) {
  const s = latin(String(text ?? "")).replace(/٫/g, ".").replace(/[\s$,٬]/g, "");
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

const clip = (v, max) => [...String(v ?? "").replace(/\r\n?/g, "\n").trim()].slice(0, max).join("");

function readForm(data) {
  const message = clip(data.get("message"), MAX_MESSAGE);
  const kind = String(data.get("kind") ?? "");
  const panel = String(data.get("panel") ?? "");
  return {
    lang: data.get("lang") === "en" ? "en" : "fa",
    amount: clip(data.get("amount"), 20),
    cents: centsOf(data.get("amount")),
    kind: message ? (KINDS.includes(kind) ? kind : "other") : "",
    message,
    contact: message ? clip(data.get("contact"), MAX_CONTACT) : "",
    panel: /^[\w.-]{1,30}$/.test(panel) ? panel : "",
    /** The amount (in cents) the reader was already told does not work with every coin. */
    seen: String(data.get("seen") ?? ""),
  };
}

async function nowpayments(env, path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { "x-api-key": env.NOWPAYMENTS_API_KEY, "content-type": "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`NOWPayments answered ${res.status}`);
  return res.json();
}

let mins = { at: 0, list: [] };

/** For the tests. */
export function forgetMinimums() {
  mins = { at: 0, list: [] };
}

/** The smallest payment of each coin right now, in dollars. Coins that did not answer are left out. */
async function minimums(env) {
  if (now() - mins.at < 600) return mins.list;
  const answers = await Promise.allSettled(
    Object.keys(COINS).map(async (coin) => {
      const r = await nowpayments(env, `/min-amount?currency_from=${coin}&fiat_equivalent=usd`);
      const usd = Number(r.fiat_equivalent);
      if (!(usd > 0)) throw new Error("no minimum");
      return { coin: COINS[coin], usd };
    }),
  );
  const list = answers.filter((a) => a.status === "fulfilled").map((a) => a.value);
  if (list.length) mins = { at: now(), list };
  return list;
}

async function donate(request, env, origin) {
  if (Number(request.headers.get("content-length") ?? 0) > 64 * 1024) return new Response("too large", { status: 413 });
  let form;
  try {
    form = readForm(await request.formData());
  } catch {
    return new Response("bad form", { status: 400 });
  }
  const goal = await goalNow(env);
  if (!goal) return page({ view: "closed", form }, 404);
  const again = (note, status = 400, seen = "") => page({ view: "form", goal, form, note, seen }, status);
  if (env.LIMIT && !(await env.LIMIT.limit({ key: request.headers.get("cf-connecting-ip") ?? "?" })).success) {
    return again({ key: "slow" }, 429);
  }
  if (form.cents === null || form.cents > MAX_USD * 100) return again({ key: "amountBad" });
  if (form.cents < 100) return again({ key: "least" });

  const list = await minimums(env);
  const fits = list.filter((m) => m.usd * 100 <= form.cents);
  if (list.length && !fits.length) {
    const least = list.reduce((a, b) => (b.usd < a.usd ? b : a));
    return again({ key: "tooSmall", usd: (Math.ceil(least.usd * 100) / 100).toFixed(2), coins: least.coin });
  }
  if (fits.length < list.length && form.seen !== String(form.cents)) {
    const coins = fits.map((m) => m.coin).join(form.lang === "fa" ? "، " : ", ");
    return again({ key: "someCoins", coins }, 200, String(form.cents));
  }

  const id = `goal-${goal.version}-${crypto.randomUUID().replaceAll("-", "")}`;
  let url;
  try {
    const invoice = await nowpayments(env, "/invoice", {
      method: "POST",
      body: JSON.stringify({
        price_amount: form.cents / 100,
        price_currency: "usd",
        order_id: id,
        order_description: `Kariz ${goal.version}`,
        ipn_callback_url: `${origin}/ipn`,
        success_url: `${origin}/thanks?lang=${form.lang}`,
        cancel_url: `${origin}/?lang=${form.lang}`,
      }),
    });
    url = new URL(invoice.invoice_url);
    if (url.protocol !== "https:" || !/(^|\.)nowpayments\.io$/.test(url.hostname)) throw new Error("not an invoice address");
  } catch (e) {
    console.error(`invoice: ${e.message}`);
    return again({ key: "gateway" }, 502);
  }
  await env.DB.prepare("INSERT INTO donations (id, version, cents, kind, message, contact, panel, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, goal.version, form.cents, form.kind, form.message, form.contact, form.panel, now())
    .run();
  return new Response(null, { status: 303, headers: { location: url.href, "referrer-policy": "no-referrer" } });
}

// ---------------------------------------------------------------- what was paid

const sorted = (v) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, sorted(v[k])]),
      )
    : v;

/** NOWPayments signs the notice with its keys sorted: HMAC-SHA512, in hex. */
async function signedBy(secret, body, signature) {
  if (!secret || !/^[0-9a-f]{128}$/i.test(signature ?? "")) return false;
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/../g), (h) => parseInt(h, 16));
  return crypto.subtle.verify("HMAC", key, bytes, text.encode(JSON.stringify(sorted(body))));
}

/** What a notice is worth in cents; null for a payment that is still on its way (or never came). */
export function worth(p) {
  if (p.price_currency !== "usd") return null;
  if (p.payment_status === "refunded") return 0;
  const price = Math.round(Number(p.price_amount) * 100) || 0;
  if (p.payment_status === "finished") return price;
  if (p.payment_status === "partially_paid" && Number(p.pay_amount) > 0) {
    return Math.round(price * Math.min(1, Number(p.actually_paid) / Number(p.pay_amount))) || 0;
  }
  return null;
}

async function paid(request, env) {
  let body;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return new Response("bad json", { status: 400 });
  }
  if (!(await signedBy(env.NOWPAYMENTS_IPN_SECRET, body, request.headers.get("x-nowpayments-sig")))) {
    return new Response("bad signature", { status: 401 });
  }
  const order = /^goal-(\d+\.\d+)-[0-9a-f]{32}$/.exec(body.order_id ?? "");
  const cents = worth(body);
  // Another product of the same account, or a step on the way: heard, nothing to do.
  if (!order || cents === null || !body.payment_id) return new Response("ok");
  await env.DB.batch([
    // Paid after its week: the donation is written down again, without the note.
    env.DB.prepare("INSERT INTO donations (id, version, cents, created) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING").bind(
      body.order_id,
      order[1],
      Math.round(Number(body.price_amount) * 100),
      now(),
    ),
    // Notices can come out of order: a part never replaces the whole, only a refund lowers it.
    env.DB.prepare(
      `INSERT INTO payments (id, donation, cents) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET cents = CASE WHEN excluded.cents = 0 THEN 0 ELSE max(cents, excluded.cents) END`,
    ).bind(String(body.payment_id), body.order_id, cents),
  ]);
  if (cents > 0) await notify(env, body.order_id);
  return new Response("ok");
}

const dollars = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const KIND_FA = { feature: "قابلیت", bug: "باگ", other: "پیام" };

/** Tells the Telegram chat about a donation, once. If Telegram does not take it, the hourly run tries again. */
async function notify(env, id) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT) return;
  const d = await env.DB.prepare("UPDATE donations SET notified = 1 WHERE id = ? AND notified = 0 RETURNING *").bind(id).first();
  if (!d) return;
  try {
    const { got } = await env.DB.prepare("SELECT sum(cents) AS got FROM payments WHERE donation = ?").bind(id).first();
    const goal = await goalNow(env);
    const text = [
      `💧 ${dollars(Math.min(got, d.cents) / 100)} برای نسخه‌ی ${d.version}` + (goal ? ` (هدف ${goal.version}: ${dollars(goal.raised)} از ${dollars(goal.goal)})` : ""),
      d.message && `${KIND_FA[d.kind] ?? KIND_FA.other}: ${d.message}`,
      d.contact && `تماس: ${d.contact}`,
      d.panel && `پنل ${d.panel}`,
    ];
    const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Plain text: nothing in a note is read as markup.
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT, text: text.filter(Boolean).join("\n\n"), link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Telegram answered ${res.status}`);
    await env.DB.prepare("UPDATE donations SET message = '', contact = '' WHERE id = ?").bind(id).run();
  } catch (e) {
    // The bot's token is part of the address, so an error of fetch itself is not written out.
    console.error(`telegram: ${String(e.message).startsWith("Telegram answered") ? e.message : e.name}`);
    await env.DB.prepare("UPDATE donations SET notified = 0 WHERE id = ?").bind(id).run();
  }
}

async function hourly(env) {
  await env.DB.prepare("DELETE FROM donations WHERE created < ? AND id NOT IN (SELECT donation FROM payments)")
    .bind(now() - WEEK)
    .run();
  const { results } = await env.DB.prepare(
    "SELECT id FROM donations WHERE notified = 0 AND id IN (SELECT donation FROM payments WHERE cents > 0) LIMIT 20",
  ).all();
  for (const { id } of results) await notify(env, id);
}

// ---------------------------------------------------------------- the addresses

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const lang = url.searchParams.get("lang") === "en" ? "en" : "fa";
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /goal.json") {
      return Response.json(await goalNow(env), { headers: { "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" } });
    }
    if (route === "GET /") {
      const goal = await goalNow(env);
      const form = readForm(new URLSearchParams({ lang, amount: "5" }));
      return goal ? page({ view: "form", goal, form }) : page({ view: "closed", form }, 404);
    }
    if (route === "GET /thanks") return page({ view: "thanks", form: { lang } });
    if (route === "POST /") return donate(request, env, url.origin);
    if (route === "POST /ipn") return paid(request, env);
    return new Response("not found", { status: 404 });
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(hourly(env));
  },
};
