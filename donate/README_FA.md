# هدف دونیت

[English](README.md) · **فارسی**

برای نگه‌دارنده‌ی پروژه: هدفی که در منوی پنل دیده می‌شود چطور شمرده می‌شود و چطور راه می‌افتد. سرور لازم ندارد؛ یک Cloudflare Worker با یک پایگاه داده‌ی کوچک است و هر دو در پلن رایگان جا می‌شوند.

1. فرم پنل (یا صفحه‌ی خود Worker) مبلغ و پیام اختیاری را به اینجا می‌فرستد.
2. ‏Worker کمترین پرداخت ممکن را از NOWPayments می‌پرسد، برای مبلغ فاکتور می‌سازد و مرورگر را به آن می‌فرستد. پول مستقیم به حساب NOWPayments می‌رود.
3. وقتی پرداخت تأیید شد، NOWPayments یک اعلان امضاشده می‌فرستد. پرداخت یک بار شمرده می‌شود و پیام به یک چت خصوصی تلگرام می‌رود و بعد از اینجا پاک می‌شود.
4. هر ساعت `.github/workflows/goal.yml` جمع را در `goal.json` روی شاخه‌ی `live-data` می‌گذارد. پنل‌ها همان فایل را می‌خوانند، پس آدرس سرور کسی به Worker نمی‌رسد.

## راه‌اندازی

در همین پوشه، با Node.js 22 یا تازه‌تر:

```sh
npx wrangler login
npx wrangler d1 create kariz-donate
```

مقدار `database_id` را که چاپ می‌کند در `wrangler.toml` بگذارید (محرمانه نیست)، بعد:

```sh
npx wrangler d1 execute kariz-donate --remote --file schema.sql
npx wrangler deploy
```

دستور `deploy` آدرس Worker را چاپ می‌کند. هر کلید را یک دستور جدا می‌پرسد و Cloudflare نگهش می‌دارد؛ هیچ‌کدام را در فایل‌های اینجا ننویسید:

```sh
npx wrangler secret put NOWPAYMENTS_API_KEY
npx wrangler secret put NOWPAYMENTS_IPN_SECRET
npx wrangler secret put TELEGRAM_TOKEN
npx wrangler secret put TELEGRAM_CHAT
```

- کلید API و IPN secret از داشبورد NOWPayments می‌آیند. کیف پول تسویه هم باید آنجا تنظیم شده باشد.
- توکن را [@BotFather](https://t.me/BotFather) می‌دهد. یک بات جدا بسازید، نه بات یکی از پنل‌ها.
- ‏`TELEGRAM_CHAT` شماره‌ی چت شماست. اول خودتان به بات پیام بدهید، چون بات نمی‌تواند چت را شروع کند.

آدرس Worker را باز کنید و یک مبلغ کم بدهید. وقتی در `/goal.json` و تلگرام دیده شد، آدرس را (`https://...` بدون اسلش آخر) در `DONATE_URL` در فایل `panel/src/donate.rs` بنویسید. پنل‌ها از نسخه‌ی بعد هدف را نشان می‌دهند.

## هدف بعدی

آن را به آخر `GOALS` در `wrangler.toml` اضافه کنید و `npx wrangler deploy` را بزنید. هدف‌های قبلی را نگه دارید، چون مبلغ اضافه‌ی هر هدف به بعدی می‌رود. دونیت مستقیم به کیف پول دیده نمی‌شود؛ آن را به دلار در `"extra"` بنویسید:

```toml
GOALS = '[{"version":"3.1","usd":30,"extra":5},{"version":"3.2","usd":30}]'
```

پنل بعد از نصب هر نسخه، هدف همان نسخه را پنهان می‌کند. با `GOALS = '[]'` دونیت بسته می‌شود.

## تست‌ها

`node --test` همه را بدون شبکه و حساب اجرا می‌کند.
