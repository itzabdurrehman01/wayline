-- What a department does decides what its staff may see and write.
ALTER TABLE departments ADD COLUMN kind text NOT NULL DEFAULT 'clinic' CHECK (kind IN ('clinic', 'lab', 'pharmacy'));
UPDATE departments SET kind = 'lab' WHERE NOT self_join AND name ILIKE 'lab%';
UPDATE departments SET kind = 'pharmacy' WHERE NOT self_join AND name ILIKE 'pharmacy%';
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('patient', 'reception', 'nurse', 'staff', 'admin'));

-- One file per person, kept across visits. The hospital number shown to people is made from its id.
CREATE TABLE patient_files (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id    int REFERENCES users,   -- the app account it belongs to, if any
  member_id   int REFERENCES members, -- the person on that account; empty means the owner
  name        text NOT NULL,
  phone       text,
  born        date,
  sex         text CHECK (sex IN ('female', 'male', 'other')),
  blood_group text CHECK (blood_group IN ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_file_per_person ON patient_files (owner_id, coalesce(member_id, 0)) WHERE owner_id IS NOT NULL;
CREATE INDEX patient_files_name ON patient_files (lower(name));

ALTER TABLE visits ADD COLUMN file_id int REFERENCES patient_files;
ALTER TABLE appointments ADD COLUMN file_id int REFERENCES patient_files;
CREATE INDEX visits_file ON visits (file_id);

-- Files for app users' visits so far, and for everyone in the building while this runs.
INSERT INTO patient_files (owner_id, member_id, name, phone)
  SELECT DISTINCT ON (patient_id, coalesce(member_id, 0)) patient_id, member_id, patient_name, phone FROM visits WHERE patient_id IS NOT NULL ORDER BY patient_id, coalesce(member_id, 0), id DESC;
UPDATE visits v SET file_id = f.id FROM patient_files f WHERE f.owner_id = v.patient_id AND f.member_id IS NOT DISTINCT FROM v.member_id;
ALTER TABLE patient_files ADD COLUMN from_visit int;
INSERT INTO patient_files (name, phone, from_visit) SELECT patient_name, phone, id FROM visits WHERE patient_id IS NULL AND day = current_date;
UPDATE visits v SET file_id = f.id FROM patient_files f WHERE f.from_visit = v.id;
ALTER TABLE patient_files DROP COLUMN from_visit;

-- Things that stay true between visits.
CREATE TABLE health_notes (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id    int NOT NULL REFERENCES patient_files,
  kind       text NOT NULL CHECK (kind IN ('allergy', 'condition', 'medicine')),
  name       text NOT NULL,
  detail     text NOT NULL DEFAULT '',
  added_by   int REFERENCES users,
  added_at   timestamptz NOT NULL DEFAULT now(),
  removed_by int REFERENCES users,
  removed_at timestamptz
);
CREATE UNIQUE INDEX one_note_per_name ON health_notes (file_id, kind, lower(name)) WHERE removed_at IS NULL;

-- Everything below belongs to a visit, so correcting whose visit it was moves it all.
CREATE TABLE vitals (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id    int NOT NULL REFERENCES visits,
  by_id       int REFERENCES users,
  at          timestamptz NOT NULL DEFAULT now(),
  temperature numeric(3, 1), systolic int, diastolic int, pulse int, oxygen int, weight numeric(4, 1),
  CHECK (num_nonnulls(temperature, systolic, pulse, oxygen, weight) > 0),
  CHECK ((systolic IS NULL) = (diastolic IS NULL) AND systolic > diastolic)
);
CREATE INDEX vitals_visit ON vitals (visit_id);

CREATE TABLE consultations (
  ticket_id  int PRIMARY KEY REFERENCES tickets,
  visit_id   int NOT NULL REFERENCES visits,
  by_id      int REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT now(),
  complaint  text NOT NULL DEFAULT '',
  notes      text NOT NULL DEFAULT '',
  diagnosis  text NOT NULL DEFAULT ''
);
CREATE INDEX consultations_visit ON consultations (visit_id);

CREATE TABLE prescriptions (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id        int NOT NULL REFERENCES visits,
  ticket_id       int NOT NULL REFERENCES tickets,
  by_id           int REFERENCES users,
  at              timestamptz NOT NULL DEFAULT now(),
  medicine        text NOT NULL,
  dose            text NOT NULL,
  how_often       text NOT NULL,
  days            int CHECK (days > 0),
  note            text NOT NULL DEFAULT '',
  allergy_reason  text, -- why it was prescribed despite an allergy warning
  status          text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'given', 'not_given', 'cancelled')),
  handled_by      int REFERENCES users,
  handled_at      timestamptz,
  handled_note    text NOT NULL DEFAULT ''
);
CREATE INDEX prescriptions_visit ON prescriptions (visit_id);

CREATE TABLE lab_orders (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  visit_id     int NOT NULL REFERENCES visits,
  ticket_id    int NOT NULL REFERENCES tickets,
  by_id        int REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now(),
  test         text NOT NULL,
  status       text NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered', 'done', 'cancelled')),
  results      jsonb, -- each line keeps the unit and range it was judged by
  note         text NOT NULL DEFAULT '',
  done_by      int REFERENCES users,
  done_at      timestamptz,
  corrected_at timestamptz,
  before       jsonb NOT NULL DEFAULT '[]' -- results that were corrected, oldest first
);
CREATE INDEX lab_orders_visit ON lab_orders (visit_id);
CREATE UNIQUE INDEX one_order_per_test ON lab_orders (visit_id, test) WHERE status = 'ordered';

CREATE TABLE file_views (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id int NOT NULL REFERENCES patient_files,
  user_id int NOT NULL REFERENCES users,
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX file_views_file ON file_views (file_id, at DESC);
