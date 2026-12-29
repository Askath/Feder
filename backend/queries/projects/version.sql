SELECT coalesce(json_agg(json_build_array(id,version) ORDER BY id)::text,'[]') AS "version!"
FROM projects WHERE $1::text[] IS NULL OR id=ANY($1)
