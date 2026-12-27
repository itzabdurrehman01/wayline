-- Between visits: doses to tick off, readings taken at home, earlier appointments, and a record shared by its owner.

-- One tick is one dose taken. The times of day come from the prescription, see src/between.ts.
CREATE TABLE dose_ticks (
  prescription_id int NOT NULL REFERENCES prescriptions ON DELETE CASCADE,
  day             date NOT NULL,
  slot            text NOT NULL CHECK (slot IN ('morning', 'afternoon', 'evening', 'night')),
  at              timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (prescription_id, day, slot)
);
ALTER TABLE patient_files ADD COLUMN dose_alerts boolean NOT NULL DEFAULT false;
-- Who has been reminded, so nobody is told twice.
CREATE TABLE dose_reminders (
  file_id int NOT NULL REFERENCES patient_files ON DELETE CASCADE,
  day     date NOT NULL,
  slot    text NOT NULL,
  PRIMARY KEY (file_id, day, slot)
);

-- Kept apart from readings taken by staff, because nobody checked how these were measured.
CREATE TABLE home_readings (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id    int NOT NULL REFERENCES patient_files ON DELETE CASCADE,
  by_id      int REFERENCES users,
  at         timestamptz NOT NULL DEFAULT now(),
  systolic   int, diastolic int, pulse int,
  sugar      int, -- mg/dL
  fasting    boolean, -- only for sugar: before eating, or after
  weight     numeric(5, 1),
  removed_at timestamptz,
  CHECK ((systolic IS NULL) = (diastolic IS NULL)),
  CHECK (coalesce(systolic, pulse, sugar, weight) IS NOT NULL)
);
CREATE INDEX home_readings_of_file ON home_readings (file_id, at DESC);

ALTER TABLE appointments ADD COLUMN wants_earlier boolean NOT NULL DEFAULT false;
CREATE INDEX appointments_wanting_earlier ON appointments (queue_id) WHERE wants_earlier AND status = 'booked';

-- A private link to one record, made by the patient. Only a hash of the code is kept.
CREATE TABLE shared_records (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id    int NOT NULL REFERENCES patient_files ON DELETE CASCADE,
  by_id      int NOT NULL REFERENCES users,
  shown_to   text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now(),
  code_hash  text NOT NULL UNIQUE,
  open_until timestamptz NOT NULL,
  stopped_at timestamptz,
  opened_at  timestamptz, -- the last time
  opens      int NOT NULL DEFAULT 0
);
CREATE INDEX shared_records_of_file ON shared_records (file_id);
