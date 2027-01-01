use axum::{
    extract::Path,
    routing::{get, post},
};
use feder_api::{AppState, build_app};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgSslMode},
};
use std::{env, net::IpAddr};
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, signal};
use url::Url;

fn bundled_options(mode: &str, value: &str) -> Result<PgConnectOptions, &'static str> {
    const INVALID: &str = "Invalid database configuration";
    let url = Url::parse(value).map_err(|_| INVALID)?;
    if !matches!(url.scheme(), "postgres" | "postgresql")
        || url.fragment().is_some()
        || !matches!(url.query(), None | Some("sslmode=verify-full"))
    {
        return Err(INVALID);
    }
    let host = url.host_str().ok_or(INVALID)?;
    let options = value.parse::<PgConnectOptions>().map_err(|_| INVALID)?;
    if options.get_socket().is_some() || host.contains('%') {
        return Err(INVALID);
    }
    match mode {
        "local" => {
            let ip = match host {
                "localhost" => IpAddr::from([127, 0, 0, 1]),
                _ => host
                    .trim_matches(['[', ']'])
                    .parse::<IpAddr>()
                    .map_err(|_| INVALID)?,
            };
            if !ip.is_loopback() {
                return Err(INVALID);
            }
            Ok(options.host(&ip.to_string()))
        }
        "supabase" => Ok(options.ssl_mode(PgSslMode::VerifyFull)),
        _ => Err(INVALID),
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if env::args_os().nth(1).is_some_and(|arg| arg == "--version") {
        println!("feder-api {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    let grants = match env::var("FEDER_GRANTS") {
        Ok(value) => serde_json::from_str(&value).map_err(|_| "Invalid FEDER_GRANTS")?,
        Err(env::VarError::NotPresent) => Default::default(),
        Err(e) => return Err(e.into()),
    };
    let url = env::var("DATABASE_URL")?;
    let (options, bind) = match env::var("FEDER_DATABASE_MODE") {
        Ok(mode) => {
            let mut options = bundled_options(&mode, &url)?;
            if mode == "supabase"
                && let Some(ca) = env::var_os("FEDER_DATABASE_CA")
            {
                options = options.ssl_root_cert(std::path::PathBuf::from(ca));
            }
            let port = env::var("FEDER_API_PORT")
                .unwrap_or_else(|_| "3132".into())
                .parse::<u16>()?;
            (options, format!("127.0.0.1:{port}"))
        }
        Err(env::VarError::NotPresent) => (
            url.parse().map_err(|_| "Invalid database configuration")?,
            env::var("FEDER_BIND").unwrap_or_else(|_| "127.0.0.1:3131".into()),
        ),
        Err(_) => return Err("Invalid database mode".into()),
    };
    let pool = PgPool::connect_with(options)
        .await
        .map_err(|_| "Database connection failed")?;
    let state = AppState::new(pool.clone(), env::var("FEDER_TOKEN")?, grants)?;
    let listener = TcpListener::bind(bind).await?;
    let bundled = env::var_os("FEDER_DATABASE_MODE").is_some();
    let mut app = build_app(if bundled { state.bundled() } else { state });
    let stop = std::sync::Arc::new(tokio::sync::Notify::new());
    if bundled {
        let control = env::var("FEDER_API_CONTROL")?;
        if control.len() < 32 {
            return Err("Invalid API control key".into());
        }
        let key = Hmac::<Sha256>::new_from_slice(control.as_bytes())?;
        let signal = stop.clone();
        let connections = pool.clone();
        app = app
            .route(
                "/instance/{nonce}",
                get(move |Path(nonce): Path<String>| async move {
                    let mut proof = key;
                    proof.update(nonce.as_bytes());
                    format!("{:x}", proof.finalize().into_bytes())
                }),
            )
            .route(
                "/stop",
                post(move |body: String| async move {
                    if bool::from(body.as_bytes().ct_eq(control.as_bytes())) {
                        connections.close().await;
                        signal.notify_one();
                        axum::http::StatusCode::ACCEPTED
                    } else {
                        axum::http::StatusCode::FORBIDDEN
                    }
                }),
            );
    }
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            tokio::select! {
                _ = shutdown() => (),
                _ = stop.notified() => (),
            }
        })
        .await?;
    pool.close().await;
    Ok(())
}

async fn shutdown() {
    #[cfg(unix)]
    {
        let mut terminate =
            signal::unix::signal(signal::unix::SignalKind::terminate()).expect("register SIGTERM");
        tokio::select! {
            _ = terminate.recv() => {},
            _ = signal::ctrl_c() => {},
        }
    }
    #[cfg(not(unix))]
    signal::ctrl_c().await.expect("register Ctrl-C");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_never_resolves_a_remote_host() {
        for host in ["127.0.0.1", "localhost", "[::1]"] {
            let url = format!("postgres://user:pass@{host}:5432/postgres");
            let options = bundled_options("local", &url).unwrap();
            assert!(
                options
                    .get_host()
                    .parse::<std::net::IpAddr>()
                    .unwrap()
                    .is_loopback()
            );
        }
        for url in [
            "postgres://user@db.example.org/db",
            "postgres://user@127.0.0.1/db?host=remote.example.org",
            "postgres:///db",
        ] {
            assert!(bundled_options("local", url).is_err());
        }
    }

    #[tokio::test]
    #[ignore = "requires disposable PostgreSQL with a private CA and localhost-only certificate"]
    async fn tls_identity() {
        let url = env::var("TEST_DATABASE_URL").unwrap();
        let ca = env::var("FEDER_DATABASE_CA").unwrap();
        let local = bundled_options("local", &url).unwrap();
        PgPool::connect_with(local).await.unwrap().close().await;
        let remote = bundled_options("supabase", &url).unwrap().host("localhost");
        assert!(PgPool::connect_with(remote.clone()).await.is_err());
        let trusted = remote.ssl_root_cert(ca);
        PgPool::connect_with(trusted.clone())
            .await
            .unwrap()
            .close()
            .await;
        assert!(
            PgPool::connect_with(trusted.host("127.0.0.1"))
                .await
                .is_err()
        );
    }

    #[test]
    fn remote_requires_verified_tls() {
        let url = "postgres://user:secret@db.example.org/postgres";
        for suffix in ["", "?sslmode=verify-full"] {
            let options = bundled_options("supabase", &format!("{url}{suffix}")).unwrap();
            assert!(matches!(options.get_ssl_mode(), PgSslMode::VerifyFull));
        }
        for suffix in [
            "?sslmode=disable",
            "?sslmode=require",
            "?sslmode=verify-full&sslmode=allow",
        ] {
            assert!(bundled_options("supabase", &format!("{url}{suffix}")).is_err());
        }
        assert!(bundled_options("unknown", url).is_err());
    }
}
