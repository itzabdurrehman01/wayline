-- Asking for an ambulance from the website. Off until the hospital says somebody watches the list day and night.
ALTER TABLE hospital ADD COLUMN ambulance_page boolean NOT NULL DEFAULT false;
ALTER TABLE ambulance_calls ALTER COLUMN by_id DROP NOT NULL; -- empty: asked from the website
ALTER TABLE ambulance_steps ALTER COLUMN by_id DROP NOT NULL;
ALTER TABLE ambulance_calls ADD COLUMN code_hash text UNIQUE, ADD COLUMN latitude numeric(8,5), ADD COLUMN longitude numeric(8,5);
ALTER TABLE ambulance_calls ADD CHECK (by_id IS NOT NULL OR code_hash IS NOT NULL), ADD CHECK ((latitude IS NULL) = (longitude IS NULL));

-- Orders emailed to the supplier, who answers through a private link.
ALTER TABLE purchase_orders ADD COLUMN sent_at timestamptz, ADD COLUMN sent_to text, ADD COLUMN sent_by int REFERENCES users,
  ADD COLUMN code_hash text UNIQUE, ADD COLUMN answered_at timestamptz, ADD COLUMN expected_on date, ADD COLUMN answer text NOT NULL DEFAULT '';
