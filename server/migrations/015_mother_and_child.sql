-- Child vaccinations, pregnancy visits and births.
CREATE TABLE vaccinations (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id    int NOT NULL REFERENCES patient_files,
  dose       text NOT NULL, -- a key from src/vaccines.ts
  given_on   date NOT NULL,
  batch      text NOT NULL DEFAULT '',
  place      text NOT NULL DEFAULT '', -- empty when it was given here
  by_family  boolean NOT NULL DEFAULT false, -- told to us by the family, not seen by staff
  by_id      int REFERENCES users ON DELETE SET NULL,
  at         timestamptz NOT NULL DEFAULT now(),
  removed_by int REFERENCES users ON DELETE SET NULL,
  removed_at timestamptz
);
CREATE UNIQUE INDEX one_of_each_dose ON vaccinations (file_id, dose) WHERE removed_at IS NULL;
-- So a family hears about each visit once.
CREATE TABLE vaccine_reminders (
  file_id int NOT NULL REFERENCES patient_files,
  visit   text NOT NULL,
  at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_id, visit)
);

CREATE TABLE pregnancies (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id     int NOT NULL REFERENCES patient_files,
  last_period date NOT NULL,
  due_on      date NOT NULL, -- 280 days later, or what a scan says
  past_births int NOT NULL DEFAULT 0 CHECK (past_births BETWEEN 0 AND 20),
  watch       text NOT NULL DEFAULT '', -- what every midwife and doctor should know
  status      text NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'born', 'ended')),
  opened_by   int REFERENCES users,
  opened_at   timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  end_note    text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX one_current_pregnancy ON pregnancies (file_id) WHERE status = 'current';
CREATE TABLE pregnancy_visits (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pregnancy_id int NOT NULL REFERENCES pregnancies,
  by_id        int REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now(),
  systolic     int CHECK (systolic BETWEEN 50 AND 280),
  diastolic    int CHECK (diastolic BETWEEN 30 AND 180),
  weight       real CHECK (weight BETWEEN 25 AND 300),
  height       real CHECK (height BETWEEN 5 AND 60), -- of the womb, in cm
  heartbeat    int CHECK (heartbeat BETWEEN 40 AND 240), -- the baby's
  protein      text CHECK (protein IN ('none', 'trace', 'present')),
  note         text NOT NULL DEFAULT ''
);
CREATE INDEX visits_of_pregnancy ON pregnancy_visits (pregnancy_id, at);
CREATE TABLE births (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pregnancy_id int NOT NULL REFERENCES pregnancies,
  born_at      timestamptz NOT NULL,
  way          text NOT NULL CHECK (way IN ('normal', 'assisted', 'caesarean')),
  living       boolean NOT NULL,
  sex          text CHECK (sex IN ('female', 'male', 'other')),
  weight_g     int CHECK (weight_g BETWEEN 300 AND 8000),
  baby_file_id int UNIQUE REFERENCES patient_files,
  note         text NOT NULL DEFAULT '',
  by_id        int REFERENCES users
);
