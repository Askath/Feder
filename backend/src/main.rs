use feder_api::{AppState, build_app};
use sqlx::PgPool;
use std::env;
use tokio::{net::TcpListener, signal};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let grants = match env::var("FEDER_GRANTS") {
        Ok(value) => serde_json::from_str(&value).map_err(|_| "Invalid FEDER_GRANTS")?,
        Err(env::VarError::NotPresent) => Default::default(),
        Err(e) => return Err(e.into()),
    };
    let pool = PgPool::connect(&env::var("DATABASE_URL")?)
        .await
        .map_err(|_| "Database connection failed")?;
    let state = AppState::new(pool.clone(), env::var("FEDER_TOKEN")?, grants)?;
    let listener =
        TcpListener::bind(env::var("FEDER_BIND").unwrap_or_else(|_| "127.0.0.1:3131".into()))
            .await?;
    axum::serve(listener, build_app(state))
        .with_graceful_shutdown(shutdown())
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
