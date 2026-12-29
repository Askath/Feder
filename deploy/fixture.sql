-- Optional test data for the local proxy contract. Never run on an existing library.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM projects) THEN
    RAISE EXCEPTION 'Expected an empty test library';
  END IF;
END $$;
INSERT INTO projects(id, name, public_id) VALUES
  ('default', 'Default project', 'p000000000000'),
  ('alpha', 'Alpha', 'p000000000001');
COMMIT;
