INSERT INTO note_search(note,body) SELECT $1,chunk::tsvector FROM unnest($2::text[]) chunk
