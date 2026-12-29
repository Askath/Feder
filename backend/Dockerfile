FROM rust:1.101-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY queries queries
COPY .sqlx .sqlx
COPY src src
ENV SQLX_OFFLINE=true
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --locked --release && cp target/release/feder-api /feder-api

FROM debian:bookworm-slim
COPY --from=build /feder-api /usr/local/bin/
USER 65534:65534
ENTRYPOINT ["feder-api"]
