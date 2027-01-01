SELECT id FROM projects
WHERE CASE WHEN (SELECT generation FROM library_reset) IS NULL
           THEN id = $1
           ELSE name = $2
      END
