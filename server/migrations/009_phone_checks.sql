-- A number gets texts from an account only after someone holding that phone reads back a code.
CREATE TABLE phone_checks (
  user_id    int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  phone      text NOT NULL,
  code_hash  text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts   int NOT NULL DEFAULT 0
);
