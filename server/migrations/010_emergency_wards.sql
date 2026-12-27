-- ---- Emergency ----
-- An emergency department is a clinic whose line follows how ill people are, not when they came.
ALTER TABLE departments ADD COLUMN emergency boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT emergency_is_a_clinic CHECK (NOT emergency OR (kind = 'clinic' AND NOT self_join));
ALTER TABLE tickets ADD COLUMN level int CHECK (level BETWEEN 1 AND 5); -- 1 is the most urgent; empty until assessed
CREATE TABLE triages (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id int NOT NULL REFERENCES tickets,
  level     int NOT NULL CHECK (level BETWEEN 1 AND 5),
  reason    text NOT NULL,
  by_id     int NOT NULL REFERENCES users,
  at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX triages_ticket ON triages (ticket_id);

-- ---- Wards ----
CREATE TABLE wards (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  location    text NOT NULL,
  visit_from  time NOT NULL DEFAULT '14:00',
  visit_to    time NOT NULL DEFAULT '20:00',
  visitors    int NOT NULL DEFAULT 2 CHECK (visitors BETWEEN 0 AND 10), -- at one time, for each patient
  archived_at timestamptz,
  CHECK (visit_to > visit_from)
);
CREATE UNIQUE INDEX one_ward_per_name ON wards (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE beds (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ward_id     int NOT NULL REFERENCES wards,
  name        text NOT NULL,
  state       text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'cleaning', 'closed')), -- whether someone is in it comes from bed_uses
  changed_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE UNIQUE INDEX one_bed_per_name ON beds (ward_id, lower(name)) WHERE archived_at IS NULL;

-- One stay in the hospital, from the doctor's request to going home.
CREATE TABLE stays (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id     int NOT NULL REFERENCES patient_files,
  visit_id    int NOT NULL REFERENCES visits, -- the visit it began with, whose bill it joins
  ward_id     int NOT NULL REFERENCES wards,  -- the ward the doctor asked for
  doctor_id   int NOT NULL REFERENCES users,  -- who is responsible now
  reason      text NOT NULL,
  status      text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'in', 'left', 'cancelled')),
  asked_at    timestamptz NOT NULL DEFAULT now(),
  admitted_at timestamptz,
  left_at     timestamptz
);
CREATE UNIQUE INDEX one_stay_per_person ON stays (file_id) WHERE status IN ('waiting', 'in');
CREATE INDEX stays_visit ON stays (visit_id);

CREATE TABLE bed_uses (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id int NOT NULL REFERENCES stays,
  bed_id  int NOT NULL REFERENCES beds,
  by_id   int NOT NULL REFERENCES users,
  from_at timestamptz NOT NULL DEFAULT now(),
  to_at   timestamptz
);
CREATE UNIQUE INDEX one_patient_per_bed ON bed_uses (bed_id) WHERE to_at IS NULL;
CREATE UNIQUE INDEX one_bed_per_patient ON bed_uses (stay_id) WHERE to_at IS NULL;

CREATE TABLE ward_medicines (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id        int NOT NULL REFERENCES stays,
  medicine       text NOT NULL,
  dose           text NOT NULL,
  times          time[] NOT NULL DEFAULT '{}', -- times of day; empty means only when needed
  gap_hours      int CHECK (gap_hours BETWEEN 1 AND 72), -- the least time between doses given when needed
  note           text NOT NULL DEFAULT '',
  allergy_reason text,
  by_id          int NOT NULL REFERENCES users,
  started_at     timestamptz NOT NULL DEFAULT now(),
  stopped_by     int REFERENCES users,
  stopped_at     timestamptz,
  CHECK ((cardinality(times) = 0) = (gap_hours IS NOT NULL))
);
CREATE INDEX ward_medicines_stay ON ward_medicines (stay_id);
-- Only what happened is stored. What is due is worked out from the times above.
CREATE TABLE ward_doses (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  medicine_id int NOT NULL REFERENCES ward_medicines,
  due_at      timestamptz, -- empty for one given when needed
  given       boolean NOT NULL,
  note        text NOT NULL DEFAULT '',
  by_id       int NOT NULL REFERENCES users,
  at          timestamptz NOT NULL DEFAULT now(),
  CHECK (given OR note <> ''),
  CONSTRAINT one_record_per_dose UNIQUE (medicine_id, due_at)
);
CREATE TABLE ward_tasks (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id      int NOT NULL REFERENCES stays,
  what         text NOT NULL,
  due_at       timestamptz NOT NULL,
  repeat_hours int CHECK (repeat_hours BETWEEN 1 AND 72),
  by_id        int NOT NULL REFERENCES users,
  done_by      int REFERENCES users,
  done_at      timestamptz,
  removed_at   timestamptz
);
CREATE INDEX ward_tasks_stay ON ward_tasks (stay_id);
CREATE TABLE stay_notes (
  id       int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id  int NOT NULL REFERENCES stays,
  text     text NOT NULL,
  handover boolean NOT NULL DEFAULT false, -- for the next shift
  by_id    int NOT NULL REFERENCES users,
  at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stay_notes_stay ON stay_notes (stay_id);
CREATE TABLE discharge_summaries (
  stay_id      int PRIMARY KEY REFERENCES stays,
  diagnosis    text NOT NULL,
  treatment    text NOT NULL,
  medicines    text NOT NULL DEFAULT '',
  advice       text NOT NULL DEFAULT '',
  usual_doctor text NOT NULL DEFAULT '',
  by_id        int NOT NULL REFERENCES users,
  at           timestamptz NOT NULL DEFAULT now()
);

-- ---- Operating theatres ----
CREATE TABLE theatre_things (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('theatre', 'equipment')),
  name        text NOT NULL,
  archived_at timestamptz
);
CREATE UNIQUE INDEX one_theatre_thing_per_name ON theatre_things (kind, lower(name)) WHERE archived_at IS NULL;
CREATE TABLE operations (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id    int NOT NULL REFERENCES stays,
  what       text NOT NULL,
  theatre_id int NOT NULL REFERENCES theatre_things,
  surgeon_id int NOT NULL REFERENCES users,
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  status     text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'done', 'cancelled')),
  by_id      int NOT NULL REFERENCES users,
  CHECK (ends_at > starts_at)
);
CREATE INDEX operations_day ON operations (starts_at);
CREATE INDEX operations_stay ON operations (stay_id);
-- Everything an operation needs, and when. The database refuses any two that overlap,
-- so a room, a surgeon, a machine or a patient is never in two places at once.
CREATE TABLE theatre_claims (
  operation_id int NOT NULL REFERENCES operations,
  kind         int NOT NULL, -- 1 theatre, 2 equipment, 3 surgeon, 4 patient's stay
  ref          int NOT NULL,
  during       tstzrange NOT NULL,
  CONSTRAINT nothing_in_two_places EXCLUDE USING gist (int4range(kind, kind, '[]') WITH =, int4range(ref, ref, '[]') WITH =, during WITH &&)
);
CREATE INDEX theatre_claims_operation ON theatre_claims (operation_id);

-- ---- Visitors ----
CREATE TABLE visitor_passes (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  stay_id    int NOT NULL REFERENCES stays,
  name       text NOT NULL,
  reason     text NOT NULL DEFAULT '', -- why it was given outside visiting hours
  by_id      int NOT NULL REFERENCES users,
  at         timestamptz NOT NULL DEFAULT now(),
  until      timestamptz NOT NULL,
  back_at    timestamptz
);
CREATE INDEX visitor_passes_stay ON visitor_passes (stay_id) WHERE back_at IS NULL;

ALTER TABLE services DROP CONSTRAINT services_kind_check;
ALTER TABLE services ADD CONSTRAINT services_kind_check CHECK (kind IN ('consultation', 'test', 'medicine', 'bed', 'other'));
