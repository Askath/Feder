SELECT json_build_object('id',id,'projectId',project,'notebookId',coalesce(folder,project),
  'title',title,'revision',revision,'updatedAt',updated_at,'tags',tags,'markdown',markdown) AS "note!"
FROM notes WHERE project=$1 AND id=$2 AND revision > $3::bigint
