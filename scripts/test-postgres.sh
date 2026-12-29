#!/usr/bin/env bash
# Start a loopback-only cluster on an ephemeral GitHub-hosted runner.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GITHUB_ENV:?}"
if [[ $(uname) == Darwin ]]; then
  brew install postgresql@17
  bin="$(brew --prefix postgresql@17)/bin"
else
  bin="$(pg_config --bindir)"
fi
data=$(mktemp -d "$RUNNER_TEMP/feder.XXXXXXXX")
password=$(openssl rand -hex 32)
echo "::add-mask::$password"
"$bin/initdb" -D "$data" -U postgres --auth-local=trust --auth-host=scram-sha-256 --pwfile=<(echo "$password")
"$bin/pg_ctl" -D "$data" -l "$data/server.log" -o "-h 127.0.0.1 -k '' -p 55432" -w start
echo "TEST_DATABASE_URL=postgres://postgres:$password@127.0.0.1:55432/postgres" >> "$GITHUB_ENV"
