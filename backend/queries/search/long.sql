INSERT INTO long_words(note,word) SELECT $1,word FROM unnest($2::text[]) word
