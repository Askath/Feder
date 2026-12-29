SELECT id, name, public_id
FROM projects
WHERE $1::text[] IS NULL OR id = ANY($1)
ORDER BY name, id
