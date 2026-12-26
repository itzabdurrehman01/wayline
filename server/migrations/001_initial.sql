CREATE TABLE IF NOT EXISTS users (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  phone         text,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('patient', 'reception', 'staff', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departments (
  id       int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name     text NOT NULL UNIQUE,
  location text NOT NULL,
  color    text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  -- Patients may join these queues themselves. Others are reached by referral.
  self_join boolean NOT NULL DEFAULT false
);

-- One queue per doctor in OPD, or one shared queue for a lab or pharmacy.
CREATE TABLE IF NOT EXISTS queues (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  department_id   int NOT NULL REFERENCES departments,
  name            text NOT NULL,
  detail          text NOT NULL DEFAULT '',
  prefix          text NOT NULL UNIQUE CHECK (prefix ~ '^[A-Z]{1,3}$'),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paused', 'closed')),
  daily_limit     int NOT NULL DEFAULT 60 CHECK (daily_limit > 0),
  default_minutes numeric NOT NULL DEFAULT 10 CHECK (default_minutes > 0),
  qr_token        text NOT NULL UNIQUE
);

-- A room or window where patients are served. Several can share one queue.
CREATE TABLE IF NOT EXISTS counters (
  id       int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  queue_id int NOT NULL REFERENCES queues ON DELETE CASCADE,
  name     text NOT NULL,
  UNIQUE (queue_id, name)
);

CREATE TABLE IF NOT EXISTS staff_queues (
  user_id  int REFERENCES users ON DELETE CASCADE,
  queue_id int REFERENCES queues ON DELETE CASCADE,
  PRIMARY KEY (user_id, queue_id)
);

-- A visit is the whole trip. It collects one ticket per department visited.
CREATE TABLE IF NOT EXISTS visits (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_id   int REFERENCES users,
  patient_name text NOT NULL,
  phone        text,
  day          date NOT NULL DEFAULT current_date,
  route        int[] NOT NULL DEFAULT '{}', -- queues still to visit, in order
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visits_patient ON visits (patient_id, day DESC);

CREATE TABLE IF NOT EXISTS queue_days (
  queue_id    int REFERENCES queues ON DELETE CASCADE,
  day         date,
  last_number int NOT NULL,
  PRIMARY KEY (queue_id, day)
);

CREATE TABLE IF NOT EXISTS tickets (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id        int NOT NULL REFERENCES visits,
  patient_id      int REFERENCES users,
  queue_id        int NOT NULL REFERENCES queues,
  counter_id      int REFERENCES counters,
  day             date NOT NULL DEFAULT current_date,
  number          int NOT NULL,
  status          text NOT NULL DEFAULT 'waiting'
                  CHECK (status IN ('waiting', 'called', 'serving', 'skipped', 'done', 'no_show', 'cancelled')),
  priority        boolean NOT NULL DEFAULT false,
  priority_reason text,
  near_notified   boolean NOT NULL DEFAULT false,
  joined_at       timestamptz NOT NULL DEFAULT now(),
  checked_in_at   timestamptz,
  called_at       timestamptz,
  started_at      timestamptz,
  finished_at     timestamptz,
  UNIQUE (queue_id, day, number),
  CHECK (NOT priority OR priority_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS tickets_board ON tickets (queue_id, day, status);

-- The database itself refuses these mistakes, even if two requests race.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_ticket_per_visit ON tickets (visit_id)
  WHERE status IN ('waiting', 'called', 'serving', 'skipped');
CREATE UNIQUE INDEX IF NOT EXISTS one_active_ticket_per_patient ON tickets (patient_id, day)
  WHERE status IN ('waiting', 'called', 'serving', 'skipped');
CREATE UNIQUE INDEX IF NOT EXISTS one_patient_per_counter ON tickets (counter_id, day)
  WHERE status IN ('called', 'serving');

CREATE TABLE IF NOT EXISTS audit_log (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at        timestamptz NOT NULL DEFAULT now(),
  actor_id  int REFERENCES users,
  queue_id  int REFERENCES queues ON DELETE CASCADE,
  ticket_id int REFERENCES tickets,
  action    text NOT NULL,
  detail    text
);

CREATE TABLE IF NOT EXISTS push_tokens (
  token   text PRIMARY KEY,
  user_id int NOT NULL REFERENCES users ON DELETE CASCADE
);
