-- Logins last a few minutes and renew themselves. Each device has its own, so one lost phone can be logged out alone.
CREATE TABLE sessions (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users ON DELETE CASCADE,
  version     int NOT NULL, -- the user's token_version at login: a new password ends every session
  hash        text NOT NULL UNIQUE, -- of the renewal code, which is never stored
  before_hash text,                 -- of the code just used, accepted again for a few minutes in case the answer got lost
  rotated_at  timestamptz,
  device      text NOT NULL DEFAULT '',
  started_at  timestamptz NOT NULL DEFAULT now(),
  used_at     timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  ended_at    timestamptz
);
CREATE INDEX sessions_of_user ON sessions (user_id) WHERE ended_at IS NULL;
CREATE INDEX sessions_before ON sessions (before_hash);
CREATE INDEX sessions_expire ON sessions (expires_at);
ALTER TABLE problems DROP CONSTRAINT problems_source_check;
ALTER TABLE problems ADD CONSTRAINT problems_source_check CHECK (source IN ('server', 'background', 'browser', 'phone'));
