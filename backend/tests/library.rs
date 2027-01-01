use axum::{
    Router,
    body::{Body, Bytes, to_bytes},
    http::{Request, StatusCode, header},
};
use feder_api::{AppState, build_app};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use tower::ServiceExt;

const OWNER: &str = "0123456789abcdef0123456789abcdef";
const SCOPED: &str = "abcdef0123456789abcdef0123456789";
const EMPTY: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const UNKNOWN: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const LIST: &str = r#"{"method":"getProjects","args":[]}"#;

async fn fixture_pool() -> sqlx::PgPool {
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(&std::env::var("TEST_DATABASE_URL").expect("use a disposable PostgreSQL database"))
        .await
        .unwrap();
    sqlx::query("CREATE TEMP TABLE projects (id text, name text, public_id text)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO projects VALUES ('default','Default project','p000000000001'),('alpha','Alpha','p000000000002')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::raw_sql(
        "CREATE TEMP TABLE library_reset(generation text); INSERT INTO library_reset VALUES(NULL)",
    )
    .execute(&pool)
    .await
    .unwrap();
    pool
}

async fn fixture() -> Router {
    let pool = fixture_pool().await;
    let grants = [
        (SCOPED.into(), vec!["alpha".into()]),
        (EMPTY.into(), vec![]),
        (UNKNOWN.into(), vec!["alpha') OR true --".into()]),
    ]
    .into();
    build_app(AppState::new(pool, OWNER.into(), grants).unwrap())
}

async fn check(
    app: &Router,
    method: &str,
    path: &str,
    token: &str,
    body: Body,
    expected: StatusCode,
) {
    let req = Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .body(body)
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), expected);
    assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
    if expected.is_success() {
        assert_eq!(res.headers()[header::CONTENT_TYPE], "application/json");
    }
    let bytes = to_bytes(res.into_body(), 4096).await.unwrap();
    if expected.is_success() {
        let mut projects = vec![json!({"id":"alpha","name":"Alpha"})];
        if token == OWNER {
            projects.push(json!({"id":"default","name":"Default project"}));
        }
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&bytes).unwrap(),
            json!({"result":{"projects":projects,"lastProjectId":if token==OWNER {"default"} else {"alpha"},"lastNoteId":null}})
        );
    } else {
        assert!(bytes.is_empty());
    }
}

#[tokio::test]
async fn visibility_and_rejections() {
    let app = fixture().await;
    check(
        &app,
        "POST",
        "/library",
        SCOPED,
        r#"{"method":"previewReset","args":[]}"#.into(),
        StatusCode::FORBIDDEN,
    )
    .await;
    for token in [OWNER, SCOPED] {
        check(&app, "POST", "/library", token, LIST.into(), StatusCode::OK).await;
    }
    for (method, path, token) in [
        ("GET", "/library", OWNER),
        ("POST", "/library?x", OWNER),
        ("POST", "/other", OWNER),
        ("POST", "/library", "invalid"),
    ] {
        check(&app, method, path, token, "{".into(), StatusCode::FORBIDDEN).await;
    }
    for body in [
        "{",
        r#"{"method":"getProjects","args":[1]}"#,
        r#"{"method":"other","args":[]}"#,
        r#"{"method":"getProjects","args":[],"operationId":null}"#,
    ] {
        check(
            &app,
            "POST",
            "/library",
            OWNER,
            body.into(),
            StatusCode::BAD_REQUEST,
        )
        .await;
    }
    for token in [EMPTY, UNKNOWN] {
        check(
            &app,
            "POST",
            "/library",
            token,
            LIST.into(),
            StatusCode::BAD_REQUEST,
        )
        .await;
    }
}

#[tokio::test]
async fn enforces_limit_even_without_content_length() {
    let app = fixture().await;
    for extra in [0, 1] {
        let mut data = LIST.as_bytes().to_vec();
        data.resize(30 * 1024 * 1024 + extra, b' ');
        let bytes = Bytes::from(data);
        let status = if extra == 0 {
            StatusCode::OK
        } else {
            StatusCode::PAYLOAD_TOO_LARGE
        };
        let chunks = [
            Ok::<_, std::io::Error>(bytes.slice(..50)),
            Ok(bytes.slice(50..)),
        ];
        check(&app, "POST", "/library", OWNER, bytes.into(), status).await;
        check(
            &app,
            "POST",
            "/library",
            OWNER,
            Body::from_stream(futures_util::stream::iter(chunks)),
            status,
        )
        .await;
    }
}

#[tokio::test]
async fn rejects_bad_configuration_and_hides_database_errors() {
    let pool = PgPoolOptions::new()
        .connect_lazy("postgres://localhost")
        .unwrap();
    assert!(AppState::new(pool.clone(), "short".into(), Default::default()).is_err());
    assert!(AppState::new(pool.clone(), OWNER.into(), [(OWNER.into(), vec![])].into()).is_err());
    pool.close().await;
    let app = build_app(AppState::new(pool, OWNER.into(), Default::default()).unwrap());
    check(
        &app,
        "POST",
        "/library",
        OWNER,
        LIST.into(),
        StatusCode::SERVICE_UNAVAILABLE,
    )
    .await;
}

#[tokio::test]
async fn only_bundled_default_grants_follow_resets() {
    let pool = fixture_pool().await;
    let state = AppState::new(
        pool.clone(),
        OWNER.into(),
        [(SCOPED.into(), vec!["default".into()])].into(),
    )
    .unwrap();
    let external = build_app(state.clone());
    let bundled = build_app(state.bundled());
    sqlx::raw_sql(
        "UPDATE library_reset SET generation='reset';
         UPDATE projects SET id='replacement' WHERE id='default'",
    )
    .execute(&pool)
    .await
    .unwrap();
    check(
        &external,
        "POST",
        "/library",
        SCOPED,
        LIST.into(),
        StatusCode::BAD_REQUEST,
    )
    .await;
    let response = bundled
        .oneshot(
            Request::post("/library")
                .header(header::AUTHORIZATION, format!("Bearer {SCOPED}"))
                .body(Body::from(LIST))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
    let data: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        data["result"]["projects"],
        json!([{"id":"replacement","name":"Default project"}])
    );
}
