-- Money is stored in cents (or the currency's hundredths), never as decimals.
ALTER TABLE hospital ADD COLUMN currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$');
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('patient', 'reception', 'nurse', 'cashier', 'staff', 'admin'));

-- The price list. `ref` ties a price to a doctor's queue, a test, or a medicine's name in small letters.
CREATE TABLE services (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('consultation', 'test', 'medicine', 'other')),
  ref         text NOT NULL,
  name        text NOT NULL,
  price       int NOT NULL CHECK (price BETWEEN 0 AND 100000000),
  archived_at timestamptz,
  UNIQUE (kind, ref)
);

CREATE TABLE payers (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  percent     int NOT NULL CHECK (percent BETWEEN 1 AND 100),
  archived_at timestamptz
);

CREATE TABLE bills (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id      int NOT NULL UNIQUE REFERENCES visits,
  created_at    timestamptz NOT NULL DEFAULT now(),
  payer_id      int REFERENCES payers,
  payer_percent int, -- as it was when chosen, so a later change doesn't alter old bills
  policy        text NOT NULL DEFAULT '',
  CHECK ((payer_id IS NULL) = (payer_percent IS NULL))
);

CREATE TABLE charges (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bill_id       int NOT NULL REFERENCES bills,
  kind          text NOT NULL,
  source        text, -- what it is for, such as 'test:12', so nothing is charged twice
  name          text NOT NULL,
  quantity      int NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 1000),
  unit_price    int CHECK (unit_price BETWEEN 0 AND 100000000), -- empty until a cashier sets it
  added_by      int REFERENCES users, -- empty when the visit added it
  added_at      timestamptz NOT NULL DEFAULT now(),
  cancelled_by  int REFERENCES users,
  cancelled_at  timestamptz,
  cancel_reason text,
  UNIQUE (bill_id, source)
);

CREATE TABLE discounts (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bill_id      int NOT NULL REFERENCES bills,
  amount       int NOT NULL CHECK (amount > 0),
  reason       text NOT NULL CHECK (reason <> ''),
  by_id        int NOT NULL REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now(),
  cancelled_by int REFERENCES users,
  cancelled_at timestamptz
);
CREATE INDEX discounts_bill ON discounts (bill_id);

-- One cashier's time at the drawer.
CREATE TABLE shifts (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users,
  opened_at   timestamptz NOT NULL DEFAULT now(),
  start_cash  int NOT NULL CHECK (start_cash >= 0),
  closed_at   timestamptz,
  expected    int,
  counted     int CHECK (counted >= 0),
  note        text NOT NULL DEFAULT '',
  CHECK ((closed_at IS NULL) = (counted IS NULL) AND (closed_at IS NULL) = (expected IS NULL)),
  CHECK (counted = expected OR note <> '') -- a difference is always explained
);
CREATE UNIQUE INDEX one_open_shift ON shifts (user_id) WHERE closed_at IS NULL;

-- Payments and refunds are only ever added. A mistake is put right with a refund.
CREATE TABLE payments (
  id       int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bill_id  int NOT NULL REFERENCES bills,
  kind     text NOT NULL CHECK (kind IN ('payment', 'refund')),
  payer    boolean NOT NULL DEFAULT false, -- paid by the insurer or company
  method   text NOT NULL CHECK (method IN ('cash', 'card', 'online', 'transfer')),
  amount   int NOT NULL CHECK (amount > 0),
  reason   text NOT NULL DEFAULT '',
  by_id    int REFERENCES users,
  shift_id int REFERENCES shifts,
  at       timestamptz NOT NULL DEFAULT now(),
  key      text NOT NULL, -- made by the screen, so pressing twice counts once
  UNIQUE (bill_id, key),
  CHECK (kind = 'payment' OR reason <> ''),
  CHECK ((method = 'cash') = (shift_id IS NOT NULL)),
  CHECK (payer = (method = 'transfer') AND NOT (payer AND kind = 'refund'))
);
CREATE INDEX payments_shift ON payments (shift_id);
CREATE INDEX payments_at ON payments (at);

-- The only place a balance is worked out.
CREATE VIEW bill_totals AS
SELECT s.*, s.total - s.discount - s.payer_share - s.paid AS due, s.payer_share - s.payer_paid AS payer_due
FROM (
  SELECT b.id AS bill_id, b.visit_id, c.unpriced, c.total, d.discount, p.paid, p.payer_paid,
         round((c.total - d.discount) * coalesce(b.payer_percent, 0) / 100.0)::bigint AS payer_share
  FROM bills b
  CROSS JOIN LATERAL (SELECT coalesce(sum(quantity::bigint * unit_price), 0)::bigint AS total, count(*) FILTER (WHERE unit_price IS NULL) AS unpriced
                      FROM charges WHERE bill_id = b.id AND cancelled_at IS NULL) c
  CROSS JOIN LATERAL (SELECT least(coalesce(sum(amount), 0), c.total)::bigint AS discount FROM discounts WHERE bill_id = b.id AND cancelled_at IS NULL) d
  CROSS JOIN LATERAL (SELECT coalesce(sum(CASE kind WHEN 'payment' THEN amount ELSE -amount END) FILTER (WHERE NOT payer), 0)::bigint AS paid,
                             coalesce(sum(amount) FILTER (WHERE payer), 0)::bigint AS payer_paid FROM payments WHERE bill_id = b.id) p
) s;
