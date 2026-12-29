SELECT json_build_object('id',id,'projectId',project,'notebookId',coalesce(folder,project),
  'title',title,'revision',revision,'updatedAt',updated_at,'tags',tags,
  'project',(SELECT name FROM projects WHERE id=notes.project)) AS "summary!"
FROM notes WHERE template AND NOT archived AND ($1::text[] IS NULL OR project=ANY($1))
ORDER BY title
