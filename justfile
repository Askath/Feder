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
    cargo test --locked --manifest-path backend/Cargo.toml --test library

test-contract:
    node --test backend/contract.test.cjs

test-proxy:
    TEST_PROXY=1 node --test backend/contract.test.cjs
