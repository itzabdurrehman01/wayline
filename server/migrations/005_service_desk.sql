-- One row: what the hospital tells everyone, and the secret in its kiosk's address.
CREATE TABLE hospital (
  id           int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name         text NOT NULL DEFAULT '',
  address      text NOT NULL DEFAULT '',
  phone        text NOT NULL DEFAULT '',
  emergency    text NOT NULL DEFAULT '',
  notice       text NOT NULL DEFAULT '',
  notice_until date, -- the last day it shows; empty means until removed
  kiosk_code   text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '')
);
INSERT INTO hospital DEFAULT VALUES;

-- People someone looks after with their own account, such as a child or parent.
CREATE TABLE members (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id    int NOT NULL REFERENCES users ON DELETE CASCADE,
  name        text NOT NULL,
  archived_at timestamptz
);
CREATE INDEX members_owner ON members (owner_id);
ALTER TABLE visits ADD COLUMN member_id int REFERENCES members;
ALTER TABLE tickets ADD COLUMN member_id int REFERENCES members;
ALTER TABLE appointments ADD COLUMN member_id int REFERENCES members;

-- One place in line for each person, not for each account.
DROP INDEX one_active_ticket_per_patient;
CREATE UNIQUE INDEX one_active_ticket_per_patient ON tickets (patient_id, coalesce(member_id, 0), day)
  WHERE status IN ('waiting', 'called', 'serving', 'skipped');
DROP INDEX one_booking_per_patient_day;
CREATE UNIQUE INDEX one_booking_per_patient_day ON appointments (patient_id, coalesce(member_id, 0), queue_id, day) WHERE status = 'booked';

ALTER TABLE tickets ADD COLUMN advice text; -- what the staff want the patient to remember
