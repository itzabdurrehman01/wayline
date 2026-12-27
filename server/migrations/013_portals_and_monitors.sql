-- Bedside monitors, notices for everyone, and logging in through Clerk.

-- One monitor on one patient. A stay can have several, one after another.
CREATE TABLE monitors (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id      int NOT NULL REFERENCES stays,
  oxygen       boolean NOT NULL DEFAULT false, -- breathing extra oxygen
  scale2       boolean NOT NULL DEFAULT false, -- lives at 88 to 92% oxygen, as some lung patients do
  by_id        int NOT NULL REFERENCES users,
  started_at   timestamptz NOT NULL DEFAULT now(),
  stopped_at   timestamptz,
  plain_alarms int NOT NULL DEFAULT 0          -- how often an ordinary monitor would have rung
);
CREATE UNIQUE INDEX one_monitor_per_stay ON monitors (stay_id) WHERE stopped_at IS NULL;

-- Readings arrive every few seconds. One line a minute is kept.
CREATE TABLE monitor_minutes (
  monitor_id int NOT NULL REFERENCES monitors ON DELETE CASCADE,
  at         timestamptz NOT NULL,
  hr real, spo2 real, rr real, sbp real, dbp real, temp real,
  score      int NOT NULL,
  risk       real,
  PRIMARY KEY (monitor_id, at)
);
CREATE INDEX monitor_minutes_at ON monitor_minutes (at);

CREATE TABLE monitor_alerts (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monitor_id int NOT NULL REFERENCES monitors ON DELETE CASCADE,
  category   text NOT NULL,
  severity   int NOT NULL CHECK (severity BETWEEN 1 AND 3),
  reasons    text[] NOT NULL,
  score      int NOT NULL,
  risk       real,
  began_at   timestamptz NOT NULL,
  raised_at  timestamptz NOT NULL,
  worse_at   timestamptz,
  ended_at   timestamptz,
  seen_by    int REFERENCES users,
  seen_at    timestamptz,
  done       text NOT NULL DEFAULT '', -- what they did about it
  CHECK ((seen_by IS NULL) = (seen_at IS NULL))
);
CREATE UNIQUE INDEX one_open_alert ON monitor_alerts (monitor_id, category) WHERE ended_at IS NULL;
CREATE INDEX monitor_alerts_raised ON monitor_alerts (raised_at);

-- The tape along the top of the site, and the bell inside it.
CREATE TABLE notices (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  text       text NOT NULL CHECK (length(text) BETWEEN 3 AND 200),
  level      text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'important', 'urgent')),
  audience   text NOT NULL DEFAULT 'everyone' CHECK (audience IN ('everyone', 'staff')),
  until      date, -- the last day it shows; empty means until removed
  by_id      int REFERENCES users,
  at         timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);

-- The Clerk account that opens this one, once its verified email has matched.
ALTER TABLE users ADD COLUMN clerk_id text UNIQUE;
