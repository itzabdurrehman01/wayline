-- Reaching patients in their own language, and by text when they have no app.
ALTER TABLE hospital ADD COLUMN urdu boolean NOT NULL DEFAULT false;

-- Texts are only for people who asked for them.
ALTER TABLE users        ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur')), ADD COLUMN texts boolean NOT NULL DEFAULT false;
ALTER TABLE visits       ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur')), ADD COLUMN texts boolean NOT NULL DEFAULT false;
ALTER TABLE appointments ADD COLUMN language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'ur')), ADD COLUMN texts boolean NOT NULL DEFAULT false;

-- Urdu for the names the hospital makes up itself, such as departments and rooms.
CREATE TABLE wordings (
  english text PRIMARY KEY,
  urdu    text NOT NULL CHECK (urdu <> '')
);

CREATE TABLE texts (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phone   text NOT NULL,
  kind    text NOT NULL,
  body    text NOT NULL,
  -- sending: handed over, no answer yet. sent: the provider took it. demo: never sent.
  status  text NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'demo')),
  problem text NOT NULL DEFAULT '',
  at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX texts_phone_at ON texts (phone, at);
CREATE INDEX texts_at ON texts (at);
