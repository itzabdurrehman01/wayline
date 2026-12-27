-- A private link to follow one visit, for family or people without the app.
ALTER TABLE visits ADD COLUMN code text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '');
CREATE UNIQUE INDEX visits_code_key ON visits (code);

CREATE TABLE feedback (
  visit_id   int PRIMARY KEY REFERENCES visits ON DELETE CASCADE,
  rating     int NOT NULL CHECK (rating BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Wait estimates read the latest finished patients, and insights read by day.
CREATE INDEX tickets_finished ON tickets (queue_id, finished_at DESC) WHERE status = 'done';
CREATE INDEX tickets_day ON tickets (day);
