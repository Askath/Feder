INSERT INTO images(id,note,mime,bytes)
SELECT $1,$2,mime,bytes FROM images WHERE id=$3 AND note=$4 RETURNING id
