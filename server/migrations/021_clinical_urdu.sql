-- Wards, records and treatment in Urdu. Off until the hospital says a medical translator has checked the words.
ALTER TABLE hospital ADD COLUMN urdu_care boolean NOT NULL DEFAULT false;
