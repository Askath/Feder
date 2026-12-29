SELECT json_build_object('id',id,'projectId',project,'notebookId',coalesce(folder,project),
  'title',title,'revision',revision,'updatedAt',updated_at,'tags',tags,'isTemplate',template) AS "summary!",
  public_id,archived,left(markdown,512) AS "excerpt!"
FROM notes WHERE project=$1 ORDER BY updated_at DESC,title,id
