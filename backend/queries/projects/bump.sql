UPDATE projects SET version=version+1 WHERE id=$1 RETURNING public_id
