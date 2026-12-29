SELECT id FROM images WHERE note=$1 AND id=ANY($2::text[])
