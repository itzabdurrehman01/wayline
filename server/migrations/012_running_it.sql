-- ---- Branches ----
-- Departments belong to one branch. Everything else in the hospital is shared.
CREATE TABLE branches (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  address     text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  archived_at timestamptz
);
CREATE UNIQUE INDEX one_branch_per_name ON branches (lower(name)) WHERE archived_at IS NULL;
INSERT INTO branches (name) VALUES ('Main hospital');
ALTER TABLE departments ADD COLUMN branch_id int REFERENCES branches;
UPDATE departments SET branch_id = (SELECT min(id) FROM branches);
CREATE FUNCTION first_branch() RETURNS int LANGUAGE sql STABLE AS 'SELECT min(id) FROM branches WHERE archived_at IS NULL';
ALTER TABLE departments ALTER COLUMN branch_id SET DEFAULT first_branch(), ALTER COLUMN branch_id SET NOT NULL;
-- Added after a department's name, so two pharmacies can be told apart. Empty for the first branch.
CREATE FUNCTION branch_tail(b int) RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN b = first_branch() THEN '' ELSE ', ' || (SELECT name FROM branches WHERE id = b) END $$;
-- Two branches can each have a pharmacy.
ALTER TABLE departments DROP CONSTRAINT IF EXISTS departments_name_key;
DROP INDEX IF EXISTS departments_name_key;
CREATE UNIQUE INDEX departments_name_key ON departments (branch_id, name) WHERE archived_at IS NULL;

-- ---- Two-step login ----
ALTER TABLE users
  ADD COLUMN totp_secret text,                      -- encrypted; set before it's confirmed
  ADD COLUMN totp_on_at  timestamptz,               -- empty until the first code is right
  ADD COLUMN totp_step   bigint NOT NULL DEFAULT 0, -- the last code used, so none works twice
  ADD COLUMN closed_at   timestamptz;               -- the patient closed the account
CREATE TABLE recovery_codes (
  user_id   int NOT NULL REFERENCES users ON DELETE CASCADE,
  code_hash text NOT NULL,
  PRIMARY KEY (user_id, code_hash)
);
CREATE TABLE code_tries (
  user_id int PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  wrong   int NOT NULL,
  since   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE hospital
  ADD COLUMN two_step   boolean NOT NULL DEFAULT false, -- every member of staff must use it
  ADD COLUMN keep_years int CHECK (keep_years BETWEEN 1 AND 50); -- empty: records are kept until this is decided

-- ---- Finer permissions: only the differences from what the role allows ----
CREATE TABLE permissions (
  user_id    int NOT NULL REFERENCES users ON DELETE CASCADE,
  permission text NOT NULL,
  allowed    boolean NOT NULL,
  PRIMARY KEY (user_id, permission)
);

-- ---- Patients' rights over their data ----
CREATE TABLE consents (
  id      int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id int REFERENCES users ON DELETE CASCADE,
  file_id int REFERENCES patient_files,
  kind    text NOT NULL CHECK (kind IN ('texts', 'sharing')),
  given   boolean NOT NULL,
  at      timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(user_id, file_id) = 1)
);
CREATE INDEX consents_user ON consents (user_id);
CREATE INDEX consents_file ON consents (file_id);
ALTER TABLE patient_files
  ADD COLUMN sharing   boolean NOT NULL DEFAULT false, -- other health systems may read this file
  ADD COLUMN erased_at timestamptz;
CREATE FUNCTION note_consent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'users' THEN
    INSERT INTO consents (user_id, kind, given) VALUES (NEW.id, 'texts', NEW.texts);
  ELSE
    INSERT INTO consents (file_id, kind, given) VALUES (NEW.id, 'sharing', NEW.sharing);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER texts_consent AFTER UPDATE OF texts ON users FOR EACH ROW WHEN (OLD.texts IS DISTINCT FROM NEW.texts) EXECUTE FUNCTION note_consent();
CREATE TRIGGER sharing_consent AFTER UPDATE OF sharing ON patient_files FOR EACH ROW WHEN (OLD.sharing IS DISTINCT FROM NEW.sharing) EXECUTE FUNCTION note_consent();
CREATE TABLE erasures (
  id    int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at    timestamptz NOT NULL DEFAULT now(),
  files int NOT NULL
);

-- ---- Other health systems (HL7 FHIR) ----
CREATE TABLE connections (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  key_hash   text NOT NULL UNIQUE,
  ending     text NOT NULL, -- the key's last characters, to tell keys apart
  by_id      int NOT NULL REFERENCES users,
  made_at    timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz,
  stopped_at timestamptz
);
CREATE TABLE connection_reads (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  connection_id int NOT NULL REFERENCES connections,
  file_id       int NOT NULL REFERENCES patient_files,
  what          text NOT NULL,
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX connection_reads_file ON connection_reads (file_id, at DESC);

-- ---- Problems and backups ----
CREATE TABLE problems (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  mark      text NOT NULL UNIQUE, -- the same for every repeat of one problem
  source    text NOT NULL CHECK (source IN ('server', 'background', 'browser')),
  message   text NOT NULL,        -- names, numbers and quoted values are taken out first
  place     text NOT NULL DEFAULT '',
  times     int NOT NULL DEFAULT 1,
  first_at  timestamptz NOT NULL DEFAULT now(),
  last_at   timestamptz NOT NULL DEFAULT now(),
  told_at   timestamptz,          -- when the last email about it was sent
  solved_at timestamptz
);
CREATE TABLE backups (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  file       text NOT NULL,
  bytes      bigint,
  rows       int,
  problem    text NOT NULL DEFAULT '',
  checked_at timestamptz, -- when it was restored into a spare place and every table matched
  seconds    int
);
