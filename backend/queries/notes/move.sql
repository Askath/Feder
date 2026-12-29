UPDATE notes SET folder=$3 WHERE project=$1 AND id=$2 RETURNING id
