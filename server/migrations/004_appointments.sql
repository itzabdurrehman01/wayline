-- Appointments: one booking for each slot, so the rest of the time stays free
-- for people who walk in. A queue without book_from takes no bookings.
ALTER TABLE queues ADD COLUMN book_from time;
ALTER TABLE queues ADD COLUMN book_to time;
ALTER TABLE queues ADD COLUMN slot_minutes int NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 5 AND 240);
ALTER TABLE queues ADD CHECK ((book_from IS NULL) = (book_to IS NULL) AND book_to > book_from);
UPDATE queues q SET book_from = '09:00', book_to = '17:00' FROM departments d WHERE d.id = q.department_id AND d.self_join;

-- Days off and one-off hours. No opening time means nobody works that day.
CREATE TABLE queue_exceptions (
  queue_id int REFERENCES queues ON DELETE CASCADE,
  day      date,
  opens    time,
  closes   time,
  note     text NOT NULL DEFAULT '',
  PRIMARY KEY (queue_id, day),
  CHECK ((opens IS NULL) = (closes IS NULL) AND closes > opens)
);

CREATE TABLE appointments (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  queue_id     int NOT NULL REFERENCES queues,
  patient_id   int REFERENCES users,
  patient_name text NOT NULL,
  phone        text,
  day          date NOT NULL,
  at           time NOT NULL,
  late_minutes int NOT NULL DEFAULT 0,
  status       text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'cancelled')),
  reminded     boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_booking_per_slot ON appointments (queue_id, day, at) WHERE status <> 'cancelled';
CREATE UNIQUE INDEX one_booking_per_patient_day ON appointments (patient_id, queue_id, day) WHERE status = 'booked';
CREATE INDEX appointments_patient ON appointments (patient_id, day);

ALTER TABLE tickets ADD COLUMN slot_at timestamptz; -- set for people who booked and came on time

-- The hours that really apply on a date: a one-off change wins over the week.
CREATE FUNCTION day_hours(q int, d date) RETURNS TABLE (working boolean, opens time, closes time) LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN x.queue_id IS NOT NULL THEN x.opens IS NOT NULL
              ELSE h.opens IS NOT NULL OR NOT EXISTS (SELECT 1 FROM queue_hours w WHERE w.queue_id = q) END,
         CASE WHEN x.queue_id IS NOT NULL THEN x.opens ELSE h.opens END,
         CASE WHEN x.queue_id IS NOT NULL THEN x.closes ELSE h.closes END
  FROM (SELECT 1) one
  LEFT JOIN queue_exceptions x ON x.queue_id = q AND x.day = d
  LEFT JOIN queue_hours h ON h.queue_id = q AND h.weekday = extract(dow FROM d)
$$;
