CREATE TABLE creation_receipts (
  id uuid PRIMARY KEY,
  fingerprint text NOT NULL,
  resource text
);
INSERT INTO feder_schema VALUES(3);
