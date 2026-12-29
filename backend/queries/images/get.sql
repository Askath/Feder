SELECT mime,encode(bytes,'base64') AS "bytes!" FROM images WHERE note=$1 AND id=$2
