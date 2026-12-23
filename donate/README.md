# The donation goal

**English** · [فارسی](README_FA.md)

For the maintainer: how the goal in the panel's menu is counted, and how to run it. No server is
needed: it is a Cloudflare Worker with a small database, both on the free plan.

1. The panel's form (or the Worker's own page) posts an amount and an optional message here.
2. The Worker looks up the smallest payment NOWPayments takes, makes an invoice for the amount and
   sends the browser to it. The money goes straight to the NOWPayments account.
3. NOWPayments sends a signed notice when the payment is confirmed. It is counted once, and the
   message goes to a private Telegram chat and is then deleted here.
4. Every hour `.github/workflows/goal.yml` copies the sum to `goal.json` on the branch `live-data`.
   Panels read that file, so no server's address reaches the Worker.

## Setting it up

In this folder, with Node.js 22 or newer:

```sh
npx wrangler login
npx wrangler d1 create kariz-donate
```

Put the `database_id` it prints in `wrangler.toml` (it is not a secret), then:

```sh
npx wrangler d1 execute kariz-donate --remote --file schema.sql
npx wrangler deploy
```

`deploy` prints the Worker's address. Each secret is asked for by its own command and is kept by
Cloudflare; never write one in a file here:

```sh
npx wrangler secret put NOWPAYMENTS_API_KEY
npx wrangler secret put NOWPAYMENTS_IPN_SECRET
npx wrangler secret put TELEGRAM_TOKEN
npx wrangler secret put TELEGRAM_CHAT
```

- The API key and the IPN secret come from the NOWPayments dashboard. A payout wallet must be set there.
- The token comes from [@BotFather](https://t.me/BotFather). Use a bot of its own, not a panel's.
- `TELEGRAM_CHAT` is the number of your chat. Send the bot a message first: a bot cannot start a chat.

Open the Worker's address and give a small amount. When it shows in `/goal.json` and in Telegram,
write the address (`https://...`, no slash at the end) in `DONATE_URL` in `panel/src/donate.rs`.
Panels show the goal from the next release on.

## The next goal

Add it at the end of `GOALS` in `wrangler.toml` and run `npx wrangler deploy`. Keep the old ones:
what a goal got over its target goes on to the next. A donation made straight to a wallet is not
seen; add it as `"extra"`, in dollars:

```toml
GOALS = '[{"version":"3.1","usd":30,"extra":5},{"version":"3.2","usd":30}]'
```

A panel hides a goal once that release is installed. `GOALS = '[]'` closes the donations.

## Tests

`node --test` runs them, without a network or an account.
