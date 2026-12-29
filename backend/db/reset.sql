CREATE TABLE IF NOT EXISTS library_reset (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  generation text, challenge text, preview_version text, expires timestamptz
);
INSERT INTO library_reset DEFAULT VALUES ON CONFLICT DO NOTHING;
