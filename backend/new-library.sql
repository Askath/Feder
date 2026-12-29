INSERT INTO projects (id, name, public_id)
SELECT 'default', 'Default project', 'p' || left(replace(gen_random_uuid()::text, '-', ''), 12)
WHERE NOT EXISTS (SELECT 1 FROM projects);
