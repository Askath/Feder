-- Disposable empty-library baseline until Liquibase owns schema setup.
BEGIN;
CREATE TABLE feder_schema(version integer PRIMARY KEY);
\i /schema/001-library.sql
ALTER TABLE folders ADD COLUMN name_key text COLLATE "C";
\i /schema/002-search.sql
INSERT INTO feder_schema VALUES (2);
\i /schema/003-receipts.sql
\i /schema/004-archive.sql

INSERT INTO projects(id, name, public_id) VALUES
  ('default', 'Default project', 'p000000000000'),
  ('alpha', 'Alpha', 'p000000000001');

\getenv reader_password FEDER_DB_PASSWORD
CREATE ROLE feder_reader LOGIN PASSWORD :'reader_password';
GRANT SELECT (id, name) ON projects TO feder_reader;
COMMIT;
