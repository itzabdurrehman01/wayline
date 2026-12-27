-- Paying online through a provider, alerts from the browser, and visits by video.

-- One attempt to pay. The bill is credited with the amount kept here, never with one a message claims.
CREATE TABLE checkouts (
  id int PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  bill_id int NOT NULL REFERENCES bills ON DELETE CASCADE,
  amount int NOT NULL CHECK (amount > 0),
  tracker text NOT NULL UNIQUE,
  live boolean NOT NULL,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'paid')),
  started_at timestamptz NOT NULL DEFAULT now(),
  asked_at timestamptz
);
CREATE INDEX checkouts_open ON checkouts (started_at) WHERE status = 'started';
CREATE INDEX checkouts_bill ON checkouts (bill_id);

-- Browsers that asked for alerts. The two keys let only that browser read them.
CREATE TABLE browser_alerts (
  endpoint text PRIMARY KEY,
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX browser_alerts_user ON browser_alerts (user_id);
-- This hospital's own signature on those alerts, made the first time it's needed.
CREATE TABLE alert_keys (only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one), public_key text NOT NULL, private_key text NOT NULL);

ALTER TABLE queues ADD COLUMN video boolean NOT NULL DEFAULT false;
ALTER TABLE appointments ADD COLUMN by_video boolean NOT NULL DEFAULT false;
ALTER TABLE tickets ADD COLUMN by_video boolean NOT NULL DEFAULT false;
