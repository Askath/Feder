default:
    @just --list

setup:
    pnpm install --frozen-lockfile
    pnpm --dir backend install --ignore-workspace --frozen-lockfile
    pnpm --dir webpage install --frozen-lockfile

build:
    pnpm build

[positional-arguments]
test *args:
    pnpm test:unit "$@"

test-main:
    pnpm test:main

test-postgres:
    node --test backend/postgres.test.cjs

lint:
    pnpm lint

check: lint build

[positional-arguments]
fmt +files:
    pnpm exec prettier --write -- "$@"

run:
    env -u ELECTRON_RUN_AS_NODE pnpm run electron

test-rust:
    SQLX_OFFLINE=true cargo test --locked --manifest-path backend/Cargo.toml --test library

test-contract:
    node --test backend/contract.test.cjs

test-proxy:
    TEST_PROXY=1 node --test backend/contract.test.cjs

# Requires sqlx-cli 0.8.6 and a disposable database initialized with the Feder schema.
prepare-sql:
    cd backend && DATABASE_URL="${TEST_DATABASE_URL:?}" cargo sqlx prepare -- --locked

check-sql:
    cd backend && DATABASE_URL="${TEST_DATABASE_URL:?}" cargo sqlx prepare --check -- --locked

# Only for the empty local Compose test library.
seed-proxy:
    docker compose exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d feder < deploy/fixture.sql
