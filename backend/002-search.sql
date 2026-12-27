ALTER TABLE folders ALTER COLUMN name_key SET NOT NULL;
-- Abort the upgrade if legacy paths are ambiguous. Resolve the duplicates
-- in the original database, then rerun the same transactional upgrade.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM folders
    GROUP BY project, parent, name_key
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate sibling folders. Rename conflicting siblings before upgrading.';
  END IF;
END $$;

-- A separate index covers root folders because their parent is NULL.
CREATE UNIQUE INDEX folder_root_names
  ON folders(project, name_key) WHERE parent IS NULL;
CREATE UNIQUE INDEX folder_child_names
  ON folders(project, parent, name_key) WHERE parent IS NOT NULL;

-- Navigation belongs to the desktop profile. A project update only takes a
-- row lock in its own project and does not invalidate unrelated clients.
DROP TABLE state;
ALTER TABLE projects DROP COLUMN last_note, ADD COLUMN version bigint NOT NULL DEFAULT 1;

-- All search data is derived from the original Markdown in the same transaction.
ALTER TABLE notes DROP COLUMN body, ADD COLUMN token_count integer NOT NULL DEFAULT 0;
CREATE TABLE note_search (
  note text NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  body tsvector NOT NULL
);
CREATE INDEX search_by_note ON note_search(note);
CREATE INDEX body_search ON note_search USING gin(body);

-- PostgreSQL limits indexed lexemes to 2046 bytes. Keep rarer longer
-- words intact so a paste of a long identifier cannot prevent a save.
CREATE TABLE long_words (
  note text NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  word text NOT NULL
);
CREATE INDEX long_words_by_note ON long_words(note);
