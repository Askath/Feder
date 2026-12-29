WITH prefixes AS (
     SELECT term, CASE WHEN octet_length(term)<=2046 THEN (term || ':*')::tsquery END AS q
     FROM unnest($2::text[]) term
   ), hits AS (
     SELECT n.id,p.term, round(ts_rank_cd(c.body,p.q)*10) AS occurrences
     FROM prefixes p JOIN note_search c ON c.body @@ p.q
     JOIN notes n ON n.id=c.note WHERE n.project=$1 AND NOT n.archived
     UNION ALL
     SELECT n.id,p.term,1
     FROM prefixes p JOIN long_words w ON starts_with(w.word,p.term)
     JOIN notes n ON n.id=w.note WHERE n.project=$1 AND NOT n.archived
   ), matches AS (
  SELECT id, count(DISTINCT term) AS score FROM hits GROUP BY id
), scored AS (
  SELECT n.id, n.title, n.updated_at, coalesce(m.score,0) +
    3 * (SELECT count(*) FROM unnest($3::text[]) word WHERE strpos(lower(n.title),word)>0) AS score
  FROM notes n LEFT JOIN matches m USING(id)
  WHERE n.project=$1 AND NOT n.archived AND n.id IS DISTINCT FROM $4
), chosen AS (
  SELECT * FROM scored WHERE NOT $5 OR score>0
  ORDER BY score DESC,updated_at DESC,title,id LIMIT $6
)
SELECT c.title AS "title!", substring(n.markdown FROM
  greatest(1,least(length(n.markdown)-$7+1,coalesce(hit.position,1)-
    least($7/3,greatest(0,$7-hit.width))))
  FOR $7) AS "text!"
FROM chosen c JOIN notes n ON n.id=c.id AND n.project=$1
LEFT JOIN LATERAL (
  SELECT strpos(lower(n.markdown),word) AS position, length(word) AS width
  FROM unnest($3::text[]) WITH ORDINALITY AS words(word,ord)
  WHERE strpos(lower(n.markdown),word)>0 ORDER BY ord LIMIT 1
) hit ON true
ORDER BY c.score DESC,c.updated_at DESC,c.title,c.id
