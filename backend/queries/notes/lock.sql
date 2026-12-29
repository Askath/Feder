SELECT public_id,title,markdown,revision,updated_at,archived,folder
FROM notes WHERE project=$1 AND id=$2 FOR UPDATE
