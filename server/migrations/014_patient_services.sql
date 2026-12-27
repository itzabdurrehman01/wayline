-- What patients can ask for between visits, and test results a doctor has read.

-- A question, a complaint or thanks. Reception answers.
CREATE TABLE questions (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users ON DELETE CASCADE,
  member_id   int REFERENCES members, -- who it's about; empty means the account's owner
  topic       text NOT NULL CHECK (topic IN ('visit', 'bill', 'results', 'complaint', 'thanks', 'other')),
  text        text NOT NULL CHECK (length(text) BETWEEN 5 AND 600),
  at          timestamptz NOT NULL DEFAULT now(),
  answer      text,
  answered_by int REFERENCES users,
  answered_at timestamptz,
  CHECK (num_nonnulls(answer, answered_by, answered_at) IN (0, 3))
);
CREATE INDEX questions_open ON questions (at) WHERE answered_at IS NULL;
CREATE INDEX questions_user ON questions (user_id);

-- Asking for a medicine again without a visit. The clinic that prescribed it decides.
CREATE TABLE repeat_requests (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  prescription_id int NOT NULL REFERENCES prescriptions,
  queue_id        int NOT NULL REFERENCES queues, -- whose doctors decide
  user_id         int NOT NULL REFERENCES users,
  note            text NOT NULL DEFAULT '',
  at              timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'approved', 'refused', 'cancelled', 'collected')),
  decided_by      int REFERENCES users,
  decided_at      timestamptz,
  reply           text NOT NULL DEFAULT '',
  made_id         int UNIQUE REFERENCES prescriptions, -- the new prescription, once they go to the pharmacy
  CHECK ((decided_by IS NULL) = (decided_at IS NULL)),
  CHECK (status NOT IN ('approved', 'refused', 'collected') OR decided_by IS NOT NULL),
  CHECK (status <> 'refused' OR reply <> ''),
  CHECK ((status = 'collected') = (made_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_open_repeat ON repeat_requests (prescription_id) WHERE status IN ('asked', 'approved');
CREATE INDEX repeat_requests_queue ON repeat_requests (queue_id) WHERE status = 'asked';

-- The doctor who ordered a test marks its result as read. A correction makes it unread again.
ALTER TABLE lab_orders ADD COLUMN read_by int REFERENCES users, ADD COLUMN read_at timestamptz, ADD CHECK ((read_by IS NULL) = (read_at IS NULL));
CREATE INDEX lab_orders_unread ON lab_orders (by_id, done_at) WHERE status = 'done' AND read_at IS NULL;

-- Finding every step of one visit. Without this, each look reads the whole table.
CREATE INDEX tickets_of_visit ON tickets (visit_id);
