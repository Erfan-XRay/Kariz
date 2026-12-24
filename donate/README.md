# The donation goal

**English** · [فارسی](README_FA.md)

For the maintainer: how the goal in the panel's menu is counted, and how to run it. No server is
needed: it is a Cloudflare Worker with a small database, both on the free plan.

1. The panel's form (or the Worker's own page) posts an amount and an optional message here.
2. The Worker makes a NOWPayments invoice for the amount and sends the browser to it. The money goes
   straight to the NOWPayments account.
3. NOWPayments sends a signed notice when the payment is confirmed. It is counted once, and the
   message goes to a private Telegram chat and is then deleted here.
4. The Worker then starts `.github/workflows/goal.yml`, which copies the sum to `goal.json` on the
   branch `live-data`. Panels read that file, so no server's address reaches the Worker. Every hour
   the Worker looks whether the file is behind and starts it again; GitHub's own timer runs it too,
   but can skip hours.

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
npx wrangler secret put GITHUB_TOKEN
```

- The API key and the IPN secret come from the NOWPayments dashboard. A payout wallet must be set there.
- The token comes from [@BotFather](https://t.me/BotFather). Use a bot of its own, not a panel's.
- `TELEGRAM_CHAT` is the number of your chat. Send the bot a message first: a bot cannot start a chat.
- `GITHUB_TOKEN` is a [fine-grained token](https://github.com/settings/personal-access-tokens/new) for
  this repository only, with **Actions: Read and write** and nothing else. When it runs out, make a
  new one; until then only GitHub's timer updates the file.

Open the Worker's address and give a small amount. When it shows in `/goal.json` and in Telegram,
write the address (`https://...`, no slash at the end) in `DONATE_URL` in `panel/src/donate.rs`.
Panels show the goal from the next release on.

## The next goal

Add it at the end of `GOALS` in `wrangler.toml` and run `npx wrangler deploy`. Keep the old ones:
what a goal got over its target goes on to the next. A donation made straight to a wallet is not
seen; add it as `"extra"`, in dollars:

```toml
GOALS = '[{"version":"3.1","usd":20,"extra":5},{"version":"3.2","usd":20}]'
```

A panel hides a goal once that release is installed. `GOALS = '[]'` closes the donations.

## Tests

`node --test` runs them, without a network or an account.
