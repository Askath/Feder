UPDATE library_reset SET challenge=$1, preview_version=$2, expires=clock_timestamp()+interval '5 minutes'
RETURNING (SELECT count(*) FROM projects) AS "projects!", (SELECT count(*) FROM notes) AS "notes!"
