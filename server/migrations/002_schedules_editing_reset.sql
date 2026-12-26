-- Accounts: removing a staff member keeps their history but ends their access.
-- Raising token_version signs a user out everywhere.
ALTER TABLE users ADD COLUMN active boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN token_version int NOT NULL DEFAULT 0;

CREATE TABLE password_resets (
  user_id    int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  code_hash  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts   int NOT NULL DEFAULT 0
);

-- Removed departments, queues and rooms are archived, because past visits
-- still refer to them. Their names and letters can be used again.
ALTER TABLE departments ADD COLUMN archived_at timestamptz;
ALTER TABLE queues ADD COLUMN archived_at timestamptz;
ALTER TABLE counters ADD COLUMN archived_at timestamptz;
ALTER TABLE departments DROP CONSTRAINT departments_name_key;
ALTER TABLE queues DROP CONSTRAINT queues_prefix_key;
ALTER TABLE counters DROP CONSTRAINT counters_queue_id_name_key;
CREATE UNIQUE INDEX departments_name_key ON departments (name) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX queues_prefix_key ON queues (prefix) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX counters_queue_id_name_key ON counters (queue_id, name) WHERE archived_at IS NULL;

-- Weekly hours. 0 is Sunday. A queue with no rows has no set hours.
CREATE TABLE queue_hours (
  queue_id int REFERENCES queues ON DELETE CASCADE,
  weekday  int CHECK (weekday BETWEEN 0 AND 6),
  opens    time NOT NULL,
  closes   time NOT NULL,
  PRIMARY KEY (queue_id, weekday),
  CHECK (closes > opens)
);

-- Dated, so yesterday's arrival or delay never carries over to today.
ALTER TABLE queues ADD COLUMN arrived_on date;
ALTER TABLE queues ADD COLUMN late_on date;
ALTER TABLE queues ADD COLUMN late_minutes int NOT NULL DEFAULT 0;
