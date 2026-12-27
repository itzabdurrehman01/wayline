-- Wards, medicine shelves and cash drawers belong to a branch, as departments already do. Patients' files, staff and prices stay shared.
ALTER TABLE wards ADD COLUMN branch_id int NOT NULL DEFAULT first_branch() REFERENCES branches;
DROP INDEX one_ward_per_name;
CREATE UNIQUE INDEX one_ward_per_name ON wards (branch_id, lower(name)) WHERE archived_at IS NULL;

ALTER TABLE batches ADD COLUMN branch_id int NOT NULL DEFAULT first_branch() REFERENCES branches;
ALTER TABLE batches DROP CONSTRAINT batches_medicine_id_number_expires_key;
ALTER TABLE batches ADD CONSTRAINT one_batch_per_branch UNIQUE (medicine_id, branch_id, number, expires);
ALTER TABLE purchase_orders ADD COLUMN branch_id int NOT NULL DEFAULT first_branch() REFERENCES branches; -- where it's delivered
ALTER TABLE stock_moves DROP CONSTRAINT stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check CHECK (kind IN ('received', 'given', 'counted', 'thrown', 'moved'));
ALTER TABLE shifts ADD COLUMN branch_id int NOT NULL DEFAULT first_branch() REFERENCES branches;

-- Where a visit began, and which branch's shelf its medicines come from: the pharmacy the patient was sent to.
CREATE FUNCTION visit_branch(v int) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT d.branch_id FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.visit_id = v ORDER BY t.id LIMIT 1), first_branch()) $$;
CREATE FUNCTION shelf_branch(v int) RETURNS int LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT d.branch_id FROM tickets t JOIN queues q ON q.id = t.queue_id JOIN departments d ON d.id = q.department_id WHERE t.visit_id = v AND d.kind = 'pharmacy' ORDER BY t.id DESC LIMIT 1), visit_branch(v)) $$;
