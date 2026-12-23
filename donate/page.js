// The Worker's own page: the same form as the panel's, for a link shared outside it and for an
// amount that has to change. Plain HTML, no script.

const TEXT = {
  fa: {
    title: "حمایت از کاریز {v}",
    of: "{raised} از {goal}",
    rule: "نسخه‌ی {v} وقتی منتشر می‌شود که این هدف پر شود.",
    amount: "مبلغ (دلار)",
    least: "حداقل $1، و بیشتر از آن هر چقدر دوست داشتید. ارز را در درگاه انتخاب می‌کنید. با مبلغ کم، بعضی‌ها مثل USDT روی TRC20 جلو نمی‌روند؛ آن وقت ارز دیگری را انتخاب کنید.",
    note: "پیامی هم دارید؟ (اختیاری)",
    kind: "پیام درباره‌ی چیست؟",
    feature: "قابلیت",
    bug: "باگ",
    other: "حرف دیگر",
    message: "متن پیام",
    contact: "راه تماس (اختیاری)",
    promise: "همه‌ی پیام‌ها خوانده می‌شوند، ولی انجامشان قطعی نیست. IP، رمز یا توکن ننویسید.",
    free: "برای گزارش باگ لازم نیست پرداخت کنید:",
    go: "ادامه در درگاه",
    slow: "تلاش‌ها زیاد شد. یک دقیقه‌ی دیگر دوباره امتحان کنید.",
    amountBad: "مبلغ را به دلار و با عدد بنویسید، مثل 5 یا 7.50.",
    gateway: "درگاه پرداخت جواب نداد. کمی بعد دوباره امتحان کنید.",
    leaving: "در حال رفتن به درگاه پرداخت",
    leavingText: "اگر درگاه خودش باز نشد، روی این لینک بزنید:",
    open: "باز کردن درگاه",
    thanks: "ممنون از حمایت شما",
    thanksText: "پرداخت که در شبکه تأیید شود، به هدف اضافه می‌شود. می‌توانید این صفحه را ببندید.",
    closed: "الان هدفی باز نیست",
    closedText: "ممنون که سر زدید. راه‌های دیگر حمایت در سایت کاریز هست.",
  },
  en: {
    title: "Support Kariz {v}",
    of: "{raised} of {goal}",
    rule: "{v} comes out once this goal is reached.",
    amount: "Amount (US dollars)",
    least: "$1 at least; above that, whatever you like. You choose the coin at the gateway; with a small amount some, like USDT on TRC20, do not go on: choose another one then.",
    note: "Anything to say? (optional)",
    kind: "What is it about?",
    feature: "Feature",
    bug: "Bug",
    other: "Something else",
    message: "Your message",
    contact: "How to reach you (optional)",
    promise: "Every message is read, but none is a promise. Leave out IPs, passwords and tokens.",
    free: "Reporting a bug needs no payment:",
    go: "Continue to the gateway",
    slow: "Too many tries. Try again in a minute.",
    amountBad: "Write the amount in dollars, in digits, like 5 or 7.50.",
    gateway: "The payment gateway did not answer. Try again in a little while.",
    leaving: "Going to the payment gateway",
    leavingText: "If it does not open by itself, use this link:",
    open: "Open the gateway",
    thanks: "Thank you",
    thanksText: "Once the network confirms the payment, it is added to the goal. You can close this page.",
    closed: "No goal is open now",
    closedText: "Thanks for coming by. The Kariz site has other ways to help.",
  },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const usd = (n) => `<bdi>$${Number.isInteger(n) ? n : n.toFixed(2)}</bdi>`;

const CSS = `
:root{color-scheme:dark;--bg:#10151e;--card:#181f2b;--field:#111722;--text:#edf1f6;--soft:#b7c2d1;--line:#6b7a92;--accent:#f0b34c;--on:#211502;--water:#3fd3c4;--bed:#0a0d12;--warn:#f79f5b}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#eff3f7;--card:#fff;--field:#fff;--text:#16202c;--soft:#3f4e60;--line:#76869a;--accent:#9a4712;--on:#fff;--water:#08706a;--bed:#d3dde8;--warn:#8a4b00}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;background:var(--bg);color:var(--text);font:16px/1.7 system-ui,"Segoe UI",Tahoma,sans-serif}
main{width:100%;max-width:440px;padding:24px;border-radius:18px;background:var(--card)}
h1{margin:0 0 12px;font-size:1.4rem;line-height:1.3}
p{margin:0 0 12px;color:var(--soft)}
label,legend{display:block;margin:16px 0 6px;font-weight:600}
input[type=text],textarea{width:100%;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--field);color:inherit;font:inherit}
textarea{min-height:96px;resize:vertical}
fieldset{border:0;margin:0;padding:0}
fieldset label{display:inline-flex;gap:6px;align-items:center;margin:0;margin-inline-end:16px;font-weight:400;min-height:44px}
summary{cursor:pointer;padding:12px 0;font-weight:600}
button{width:100%;min-height:48px;margin-top:20px;border:0;border-radius:10px;background:var(--accent);color:var(--on);font:inherit;font-weight:700;cursor:pointer}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
a{color:var(--accent)}
progress{display:block;width:100%;height:10px;margin:0 0 6px;border:0;border-radius:5px;overflow:hidden;background:var(--bed);appearance:none}
progress::-webkit-progress-bar{background:var(--bed)}
progress::-webkit-progress-value{background:var(--water)}
progress::-moz-progress-bar{background:var(--water)}
p.note{color:var(--warn);font-weight:600}
.small{font-size:.875rem}`;

function formView({ goal, form: f, note }, t) {
  const title = t("title", { v: goal.version });
  const kind = f.kind || "feature";
  const radio = (k) => `<label><input type="radio" name="kind" value="${k}"${kind === k ? " checked" : ""}>${t(k)}</label>`;
  return `<h1>${title}</h1>
<progress max="${goal.goal}" value="${Math.min(goal.raised, goal.goal)}" aria-label="${title}"></progress>
<p>${t("of").replace("{raised}", () => usd(goal.raised)).replace("{goal}", () => usd(goal.goal))}</p>
<p>${t("rule", { v: goal.version })}</p>
${note ? `<p class="note" role="alert">${t(note)}</p>` : ""}
<form method="post" action="/">
<input type="hidden" name="lang" value="${f.lang}"><input type="hidden" name="panel" value="${esc(f.panel)}">
<label for="amount">${t("amount")}</label>
<input id="amount" name="amount" type="text" inputmode="decimal" dir="ltr" autocomplete="off" maxlength="20" required value="${esc(f.amount)}">
<p class="small">${t("least")}</p>
<details${f.message ? " open" : ""}><summary>${t("note")}</summary>
<fieldset><legend>${t("kind")}</legend>${radio("feature")}${radio("bug")}${radio("other")}</fieldset>
<label for="message">${t("message")}</label>
<textarea id="message" name="message" maxlength="1000" dir="auto">${esc(f.message)}</textarea>
<label for="contact">${t("contact")}</label>
<input id="contact" name="contact" type="text" maxlength="100" dir="auto" autocomplete="off" value="${esc(f.contact)}">
<p class="small">${t("promise")}</p>
<p class="small">${t("free")} <a href="https://github.com/Erfan-XRay/Kariz/issues" rel="noopener noreferrer">GitHub</a></p>
</details>
<button>${t("go")}</button>
</form>`;
}

export function page(state, status = 200) {
  const lang = state.form.lang;
  const t = (key, vars = {}) => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, () => esc(v)), TEXT[lang][key]);
  const site = `https://erfan-xray.github.io/Kariz/${lang === "fa" ? "fa/" : ""}`;
  const body =
    state.view === "form" ? formView(state, t) : `<h1>${t(state.view)}</h1><p>${t(`${state.view}Text`)}</p><p><a href="${state.next ? esc(state.next) : site}">${state.next ? t("open") : "Kariz"}</a></p>`;
  const html = `<!doctype html><html lang="${lang}" dir="${lang === "fa" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${state.next ? `<meta http-equiv="refresh" content="0;url=${esc(state.next)}">` : ""}<title>Kariz</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}
