SELECT id, name
FROM projects
WHERE $1::text[] IS NULL OR id = ANY($1)
ORDER BY name, id
