ALTER TABLE notes ADD COLUMN archived boolean NOT NULL DEFAULT false;
INSERT INTO feder_schema VALUES(4);
