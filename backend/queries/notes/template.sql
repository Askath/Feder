SELECT markdown FROM notes WHERE template AND NOT archived AND id=$1
  AND ($2::text[] IS NULL OR project=ANY($2))
