-- X-ray and scans, letters to other hospitals, and wards joined to the laboratory, the pharmacy's stock and the bill.
ALTER TABLE departments DROP CONSTRAINT departments_kind_check;
ALTER TABLE departments ADD CONSTRAINT departments_kind_check CHECK (kind IN ('clinic', 'lab', 'pharmacy', 'imaging'));

-- A test or scan is ordered either in a consultation or during a stay on a ward.
ALTER TABLE lab_orders ALTER COLUMN ticket_id DROP NOT NULL, ADD COLUMN stay_id int REFERENCES stays,
  ADD CONSTRAINT lab_order_from_one_place CHECK ((ticket_id IS NULL) <> (stay_id IS NULL));

CREATE TABLE scan_orders (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id     int NOT NULL REFERENCES visits,
  ticket_id    int REFERENCES tickets,
  stay_id      int REFERENCES stays,
  by_id        int REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now(),
  scan         text NOT NULL, -- a key from src/scans.ts
  question     text NOT NULL, -- what the doctor wants to know
  urgent       boolean NOT NULL DEFAULT false,
  risk_reason  text, -- why X-rays were ordered during a pregnancy
  status       text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'done', 'cancelled')),
  findings     text NOT NULL DEFAULT '',
  conclusion   text NOT NULL DEFAULT '',
  attention    boolean NOT NULL DEFAULT false, -- the doctor should read this one first
  done_by      int REFERENCES users,
  done_at      timestamptz,
  corrected_at timestamptz,
  before       jsonb NOT NULL DEFAULT '[]', -- reports that were corrected, oldest first
  read_by      int REFERENCES users,
  read_at      timestamptz,
  CHECK ((ticket_id IS NULL) <> (stay_id IS NULL))
);
CREATE INDEX scans_of_visit ON scan_orders (visit_id);
CREATE UNIQUE INDEX one_order_per_scan ON scan_orders (visit_id, scan) WHERE status = 'ordered';
CREATE INDEX scans_unread ON scan_orders (by_id, done_at) WHERE status = 'done' AND read_at IS NULL;
CREATE TABLE scan_images (
  id       int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id int NOT NULL REFERENCES scan_orders,
  type     text NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes    bytea NOT NULL CHECK (octet_length(bytes) <= 5242880),
  sample   boolean NOT NULL DEFAULT false, -- a drawing used by the demo, never a real person
  by_id    int REFERENCES users,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX images_of_scan ON scan_images (order_id);

CREATE TABLE referrals (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id     int NOT NULL REFERENCES patient_files,
  visit_id    int NOT NULL REFERENCES visits,
  by_id       int NOT NULL REFERENCES users,
  at          timestamptz NOT NULL DEFAULT now(),
  hospital    text NOT NULL,
  department  text NOT NULL,
  urgency     text NOT NULL CHECK (urgency IN ('now', 'week', 'routine')),
  reason      text NOT NULL,
  summary     jsonb NOT NULL, -- the letter as it was on the day, so later changes don't rewrite it
  code_hash   text NOT NULL UNIQUE, -- the link is shown once more only by making a new one
  open_until  timestamptz NOT NULL,
  opened_at   timestamptz,
  reply       text,
  replied_by  text,
  replied_at  timestamptz,
  stopped_at  timestamptz
);
CREATE INDEX referrals_of_file ON referrals (file_id);

-- Packs the pharmacy sends to a ward for one patient's medicine.
CREATE TABLE ward_supplies (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  medicine_id int NOT NULL REFERENCES ward_medicines,
  asked_by    int REFERENCES users,
  asked_at    timestamptz NOT NULL DEFAULT now(),
  status      text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'sent', 'refused', 'cancelled')),
  packs       int CHECK (packs BETWEEN 1 AND 50),
  note        text NOT NULL DEFAULT '',
  handled_by  int REFERENCES users,
  handled_at  timestamptz
);
CREATE UNIQUE INDEX one_open_supply ON ward_supplies (medicine_id) WHERE status = 'asked';
ALTER TABLE stock_moves ADD COLUMN supply_id int REFERENCES ward_supplies;
