SELECT pg_backend_pid() AS "pid!",set_config('lock_timeout','3s',true) AS lock_wait,
  set_config('statement_timeout','10s',true) AS deadline
