SELECT project,id FROM notes WHERE public_id=$2
  AND project=(SELECT id FROM projects WHERE public_id=$1)
  AND ($3::text[] IS NULL OR project=ANY($3))
