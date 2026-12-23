-- A donation someone started. `message` and `contact` are emptied once Telegram has them, and
-- the whole row goes after a week if nothing was paid.
CREATE TABLE IF NOT EXISTS donations (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  cents INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  panel TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0
);

-- What was paid for it: one row a payment, so a notice that comes twice counts once.
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  donation TEXT NOT NULL,
  cents INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_donation ON payments (donation);
