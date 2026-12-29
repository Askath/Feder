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
   ), frequencies AS (
     SELECT id,term,sum(occurrences) AS freq, count(*) OVER(PARTITION BY term) AS documents
     FROM hits GROUP BY id,term
   ), corpus AS (
     SELECT count(*) AS size, avg(token_count)::float8 AS average FROM notes WHERE project=$1 AND NOT archived
   )
   SELECT f.id AS "id!"
   FROM frequencies f JOIN notes n ON n.id=f.id CROSS JOIN corpus
   GROUP BY f.id
   HAVING count(*)=cardinality($2::text[])
   ORDER BY sum(
     greatest(0.000001, ln((size-documents+0.5)/(documents+0.5))) *
     (2.2*freq)/(freq+1.2*(0.25+0.75*n.token_count/average))
   ) DESC, f.id
