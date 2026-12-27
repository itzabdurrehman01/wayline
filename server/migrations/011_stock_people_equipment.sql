ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('patient', 'reception', 'nurse', 'cashier', 'staff', 'support', 'admin'));

-- ---- Medicine stock, counted in packs ----
CREATE TABLE suppliers (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  phone       text NOT NULL DEFAULT '',
  email       text NOT NULL DEFAULT '',
  archived_at timestamptz
);
CREATE UNIQUE INDEX one_supplier_per_name ON suppliers (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE medicines (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL, -- as doctors write it, with the strength
  supplier_id int REFERENCES suppliers,
  reorder_at  int NOT NULL DEFAULT 10 CHECK (reorder_at >= 0),
  reorder_to  int NOT NULL DEFAULT 40,
  archived_at timestamptz,
  CHECK (reorder_to > reorder_at)
);
CREATE UNIQUE INDEX one_medicine_per_name ON medicines (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE batches (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  medicine_id int NOT NULL REFERENCES medicines,
  number      text NOT NULL,
  expires     date NOT NULL, -- the last day it may be used
  packs       int NOT NULL DEFAULT 0 CHECK (packs >= 0),
  UNIQUE (medicine_id, number, expires)
);
CREATE TABLE purchase_orders (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id int NOT NULL REFERENCES suppliers,
  status      text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'received', 'closed')), -- closed: the rest isn't coming
  by_id       int NOT NULL REFERENCES users,
  at          timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz
);
CREATE TABLE purchase_lines (
  order_id    int NOT NULL REFERENCES purchase_orders,
  medicine_id int NOT NULL REFERENCES medicines,
  packs       int NOT NULL CHECK (packs > 0),
  received    int NOT NULL DEFAULT 0 CHECK (received BETWEEN 0 AND packs),
  PRIMARY KEY (order_id, medicine_id)
);
-- Every change to a batch, only ever added to. Their sum is the batch's packs.
CREATE TABLE stock_moves (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id        int NOT NULL REFERENCES batches,
  change          int NOT NULL CHECK (change <> 0),
  kind            text NOT NULL CHECK (kind IN ('received', 'given', 'counted', 'thrown')),
  note            text NOT NULL DEFAULT '',
  prescription_id int REFERENCES prescriptions,
  order_id        int REFERENCES purchase_orders,
  by_id           int NOT NULL REFERENCES users,
  at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_moves_batch ON stock_moves (batch_id);
ALTER TABLE prescriptions ADD COLUMN packs int NOT NULL DEFAULT 1 CHECK (packs BETWEEN 1 AND 50); -- handed over, once given

-- ---- Rota ----
CREATE TABLE work_shifts (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id   int REFERENCES users, -- empty: someone is needed
  role      text NOT NULL,        -- who can work it
  queue_id  int REFERENCES queues,
  ward_id   int REFERENCES wards,
  starts_at timestamptz NOT NULL,
  ends_at   timestamptz NOT NULL,
  by_id     int NOT NULL REFERENCES users,
  changed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '24 hours'),
  CHECK (queue_id IS NULL OR ward_id IS NULL),
  CONSTRAINT one_shift_at_a_time EXCLUDE USING gist (int4range(user_id, user_id, '[]') WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (user_id IS NOT NULL)
);
CREATE INDEX work_shifts_starts ON work_shifts (starts_at);
CREATE INDEX work_shifts_queue ON work_shifts (queue_id, starts_at);
CREATE TABLE leave_requests (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    int NOT NULL REFERENCES users,
  from_day   date NOT NULL,
  to_day     date NOT NULL,
  reason     text NOT NULL CHECK (reason IN ('holiday', 'sick', 'other')),
  note       text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'approved', 'refused', 'cancelled')),
  asked_at   timestamptz NOT NULL DEFAULT now(),
  decided_by int REFERENCES users,
  decided_at timestamptz,
  CHECK (to_day >= from_day AND to_day <= from_day + 60),
  CONSTRAINT one_leave_at_a_time EXCLUDE USING gist (int4range(user_id, user_id, '[]') WITH =, daterange(from_day, to_day, '[]') WITH &&) WHERE (status IN ('asked', 'approved'))
);
-- A colleague agrees first, then an administrator.
CREATE TABLE shift_swaps (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  shift_id   int NOT NULL REFERENCES work_shifts ON DELETE CASCADE,
  from_id    int NOT NULL REFERENCES users,
  to_id      int NOT NULL REFERENCES users,
  return_id  int REFERENCES work_shifts ON DELETE CASCADE, -- the shift given back, if any
  status     text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'agreed', 'approved', 'refused', 'cancelled')),
  asked_at   timestamptz NOT NULL DEFAULT now(),
  decided_by int REFERENCES users,
  CHECK (from_id <> to_id AND shift_id <> return_id)
);
CREATE UNIQUE INDEX one_swap_per_shift ON shift_swaps (shift_id) WHERE status IN ('asked', 'agreed');

ALTER TABLE queues ADD COLUMN rota boolean NOT NULL DEFAULT false; -- hours come from the rota, not from queue_hours
-- The hours that really apply on a date: a one-off change, then the rota where a queue follows it, then the week.
CREATE OR REPLACE FUNCTION day_hours(q int, d date) RETURNS TABLE (working boolean, opens time, closes time) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN x.queue_id IS NOT NULL THEN x.opens IS NOT NULL
              WHEN r.follows THEN r.opens IS NOT NULL
              ELSE h.opens IS NOT NULL OR NOT EXISTS (SELECT 1 FROM queue_hours w WHERE w.queue_id = q) END,
         CASE WHEN x.queue_id IS NOT NULL THEN x.opens WHEN r.follows THEN r.opens ELSE h.opens END,
         CASE WHEN x.queue_id IS NOT NULL THEN x.closes WHEN r.follows THEN r.closes ELSE h.closes END
  FROM (SELECT coalesce((SELECT rota FROM queues WHERE id = q), false) AS follows,
               min(CASE WHEN s.starts_at <= d::timestamptz THEN time '00:00' ELSE s.starts_at::time END) AS opens,
               max(CASE WHEN s.ends_at >= (d + 1)::timestamptz THEN time '24:00' ELSE s.ends_at::time END) AS closes
        FROM work_shifts s WHERE s.queue_id = q AND s.user_id IS NOT NULL AND s.starts_at < (d + 1)::timestamptz AND s.ends_at > d::timestamptz) r
  LEFT JOIN queue_exceptions x ON x.queue_id = q AND x.day = d
  LEFT JOIN queue_hours h ON h.queue_id = q AND h.weekday = extract(dow FROM d)
$$;
-- Whether an appointment time is really covered. A day with two shifts has a gap that day_hours can't show.
CREATE FUNCTION covered(q int, at timestamptz) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT coalesce((SELECT rota FROM queues WHERE id = q), false)
      OR EXISTS (SELECT 1 FROM queue_exceptions x WHERE x.queue_id = q AND x.day = at::date)
      OR EXISTS (SELECT 1 FROM work_shifts s WHERE s.queue_id = q AND s.user_id IS NOT NULL AND at >= s.starts_at AND at < s.ends_at)
$$;

-- ---- Equipment, repairs and cleaning ----
CREATE TABLE equipment (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name           text NOT NULL,
  place          text NOT NULL,
  working        boolean NOT NULL DEFAULT true,
  problem        text NOT NULL DEFAULT '',
  service_months int CHECK (service_months BETWEEN 1 AND 120), -- how often it needs a service
  service_due    date,
  tests          text[] NOT NULL DEFAULT '{}', -- tests that can't be done without it
  thing_id       int REFERENCES theatre_things, -- the same machine in the theatre plan
  archived_at    timestamptz,
  CHECK ((service_months IS NULL) = (service_due IS NULL))
);
CREATE UNIQUE INDEX one_equipment_per_name ON equipment (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE jobs (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('repair', 'cleaning', 'service')),
  what         text NOT NULL,
  place        text NOT NULL,
  equipment_id int REFERENCES equipment,
  bed_id       int REFERENCES beds,
  urgent       boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'taken', 'done', 'cancelled')),
  by_id        int REFERENCES users, -- empty when a bed asked for itself
  at           timestamptz NOT NULL DEFAULT now(),
  taken_by     int REFERENCES users,
  taken_at     timestamptz,
  done_by      int REFERENCES users,
  done_at      timestamptz,
  note         text NOT NULL DEFAULT ''
);
CREATE INDEX jobs_open ON jobs (at) WHERE status IN ('open', 'taken');
CREATE UNIQUE INDEX one_cleaning_per_bed ON jobs (bed_id) WHERE status IN ('open', 'taken');
-- However a bed comes to need cleaning, the support team hears about it, and never twice.
CREATE FUNCTION bed_cleaning() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.state = 'cleaning' AND NEW.archived_at IS NULL THEN
    INSERT INTO jobs (kind, what, place, bed_id) SELECT 'cleaning', 'Clean ' || NEW.name, w.name, NEW.id FROM wards w WHERE w.id = NEW.ward_id ON CONFLICT DO NOTHING;
  ELSE
    UPDATE jobs SET status = 'done', done_at = now() WHERE bed_id = NEW.id AND status IN ('open', 'taken');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER bed_cleaning AFTER UPDATE OF state, archived_at ON beds FOR EACH ROW EXECUTE FUNCTION bed_cleaning();
INSERT INTO jobs (kind, what, place, bed_id) SELECT 'cleaning', 'Clean ' || b.name, w.name, b.id FROM beds b JOIN wards w ON w.id = b.ward_id WHERE b.state = 'cleaning' AND b.archived_at IS NULL;

-- ---- Blood bank ----
CREATE TABLE blood_requests (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id      int NOT NULL REFERENCES patient_files,
  bags         int NOT NULL CHECK (bags BETWEEN 1 AND 10),
  urgent       boolean NOT NULL DEFAULT false,
  reason       text NOT NULL,
  status       text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'ready', 'given', 'cancelled')),
  tested_group text CHECK (tested_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')), -- empty when there was no time to test
  by_id        int NOT NULL REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now(),
  ready_by     int REFERENCES users,
  ready_at     timestamptz,
  ended_by     int REFERENCES users,
  ended_at     timestamptz
);
CREATE UNIQUE INDEX one_blood_request_per_person ON blood_requests (file_id) WHERE status IN ('asked', 'ready');
CREATE TABLE blood_bags (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number      text NOT NULL UNIQUE,
  blood_group text NOT NULL CHECK (blood_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  expires     date NOT NULL,
  state       text NOT NULL DEFAULT 'free' CHECK (state IN ('free', 'kept', 'given', 'thrown')),
  request_id  int REFERENCES blood_requests, -- one bag, one patient
  by_id       int NOT NULL REFERENCES users,
  at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((state IN ('kept', 'given')) = (request_id IS NOT NULL))
);
CREATE INDEX blood_bags_free ON blood_bags (blood_group, expires) WHERE state = 'free';

-- ---- Ambulances ----
CREATE TABLE ambulances (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  archived_at timestamptz
);
CREATE UNIQUE INDEX one_ambulance_per_name ON ambulances (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE ambulance_calls (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  place        text NOT NULL,
  problem      text NOT NULL,
  phone        text NOT NULL DEFAULT '',
  patient      text NOT NULL DEFAULT '',
  urgent       boolean NOT NULL DEFAULT false,
  status       text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'sent', 'there', 'coming', 'arrived', 'cancelled')),
  ambulance_id int REFERENCES ambulances,
  due_at       timestamptz, -- when they expect to reach the hospital
  condition    text NOT NULL DEFAULT '',
  ticket_id    int REFERENCES tickets,
  by_id        int NOT NULL REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now(),
  CHECK (status IN ('asked', 'cancelled') OR ambulance_id IS NOT NULL)
);
CREATE UNIQUE INDEX one_call_per_ambulance ON ambulance_calls (ambulance_id) WHERE status IN ('sent', 'there', 'coming');
CREATE TABLE ambulance_steps (
  call_id int NOT NULL REFERENCES ambulance_calls,
  status  text NOT NULL,
  by_id   int NOT NULL REFERENCES users,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ambulance_steps_call ON ambulance_steps (call_id);
