CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY, public_id text UNIQUE NOT NULL, name text NOT NULL,
  sort text NOT NULL DEFAULT 'recent', last_note text
);
CREATE UNIQUE INDEX IF NOT EXISTS project_names ON projects(lower(name));
CREATE TABLE IF NOT EXISTS state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  active text REFERENCES projects(id), version bigint NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS folders (
  project text NOT NULL REFERENCES projects(id), id text NOT NULL, name text NOT NULL, parent text,
  PRIMARY KEY (project,id), FOREIGN KEY(project,parent) REFERENCES folders(project,id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE IF NOT EXISTS notes (
  id text PRIMARY KEY, public_id text UNIQUE NOT NULL, project text NOT NULL REFERENCES projects(id),
  folder text, title text NOT NULL, markdown text NOT NULL, revision integer NOT NULL,
  created_at bigint NOT NULL, updated_at bigint NOT NULL, tags text[] NOT NULL,
  template boolean NOT NULL, body tsvector NOT NULL,
  FOREIGN KEY(project,folder) REFERENCES folders(project,id)
);
CREATE INDEX IF NOT EXISTS by_project ON notes(project,updated_at DESC);
CREATE INDEX IF NOT EXISTS body_search ON notes USING gin(body);
CREATE TABLE IF NOT EXISTS history (
  note text NOT NULL REFERENCES notes(id), revision integer NOT NULL, updated_at bigint NOT NULL,
  markdown text NOT NULL, PRIMARY KEY(note,revision)
);
CREATE TABLE IF NOT EXISTS images (
  id text PRIMARY KEY, note text NOT NULL REFERENCES notes(id), mime text NOT NULL, bytes bytea NOT NULL
);
