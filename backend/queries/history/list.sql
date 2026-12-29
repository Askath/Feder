SELECT revision,updated_at FROM history WHERE note=$1 ORDER BY revision DESC
