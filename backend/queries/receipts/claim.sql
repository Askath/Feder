INSERT INTO creation_receipts(id,fingerprint) VALUES ($1::text::uuid,$2) ON CONFLICT DO NOTHING
