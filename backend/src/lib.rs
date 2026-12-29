use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRef, Request, State, rejection::BytesRejection},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{collections::HashMap, sync::Arc};
use subtle::ConstantTimeEq;

struct Grant {
    authorization: String,
    scope: Scope,
}

#[derive(Clone)]
pub struct AppState {
    pool: PgPool,
    grants: Arc<[Grant]>,
}

impl AppState {
    pub fn new(
        pool: PgPool,
        owner: String,
        scoped: HashMap<String, Vec<String>>,
    ) -> Result<Self, &'static str> {
        if owner.len() < 32 || scoped.keys().any(|key| key.len() < 32 || key == &owner) {
            return Err("Invalid owner token or project grant");
        }
        let mut grants = vec![Grant {
            authorization: format!("Bearer {owner}"),
            scope: Scope(None),
        }];
        grants.extend(scoped.into_iter().map(|(key, projects)| Grant {
            authorization: format!("Bearer {key}"),
            scope: Scope(Some(projects.into())),
        }));
        Ok(Self {
            pool,
            grants: grants.into(),
        })
    }
}

enum AppError {
    Invalid,
    Forbidden,
    TooLarge,
    Unavailable,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            Self::Invalid => StatusCode::BAD_REQUEST,
            Self::Forbidden => StatusCode::FORBIDDEN,
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
        .into_response()
    }
}

pub fn build_app(state: AppState) -> Router {
    Router::new()
        .route("/library", post(library))
        .method_not_allowed_fallback(|| async { AppError::Forbidden })
        .fallback(|| async { AppError::Forbidden })
        .layer(DefaultBodyLimit::max(30 * 1024 * 1024))
        .route_layer(middleware::from_fn_with_state(state.clone(), authorize))
        .layer(middleware::map_response(
            |mut response: Response| async move {
                response
                    .headers_mut()
                    .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
                response
            },
        ))
        .with_state(state)
}

async fn authorize(
    State(state): State<AppState>,
    mut req: Request,
    next: Next,
) -> Result<Response, AppError> {
    if req.uri().query().is_some() {
        return Err(AppError::Forbidden);
    }
    let credential = req
        .headers()
        .get(header::AUTHORIZATION)
        .ok_or(AppError::Forbidden)?;
    let grant = state
        .grants
        .iter()
        .find(|g| bool::from(g.authorization.as_bytes().ct_eq(credential.as_bytes())))
        .ok_or(AppError::Forbidden)?;
    req.extensions_mut().insert(grant.scope.clone());
    Ok(next.run(req).await)
}

#[derive(Clone)]
struct Scope(Option<Arc<[String]>>);

impl FromRef<AppState> for PgPool {
    fn from_ref(state: &AppState) -> Self {
        state.pool.clone()
    }
}

#[derive(Serialize)]
struct Project {
    id: String,
    name: String,
}

async fn library(
    State(pool): State<PgPool>,
    axum::Extension(Scope(projects)): axum::Extension<Scope>,
    body: Result<Bytes, BytesRejection>,
) -> Result<Json<Value>, AppError> {
    let bytes = body.map_err(|e| {
        if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
            AppError::TooLarge
        } else {
            AppError::Invalid
        }
    })?;
    // The existing client contract also accepts JSON without a Content-Type header.
    let request: Value = serde_json::from_slice(&bytes).map_err(|_| AppError::Invalid)?;
    if request["method"] != "getProjects"
        || request["args"] != json!([])
        || request.get("operationId").is_some()
    {
        return Err(AppError::Invalid);
    }
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT id,name FROM projects WHERE $1::text[] IS NULL OR id=ANY($1) ORDER BY name,id",
    )
    .bind(projects.as_deref())
    .fetch_all(&pool)
    .await
    .map_err(|_| {
        eprintln!("getProjects query failed");
        AppError::Unavailable
    })?;
    let projects: Vec<_> = rows
        .into_iter()
        .map(|(id, name)| Project { id, name })
        .collect();
    let last = projects
        .iter()
        .find(|p| p.id == "default")
        .or_else(|| projects.first())
        .ok_or(AppError::Invalid)?;
    Ok(Json(
        json!({"result":{"projects":projects,"lastProjectId":last.id,"lastNoteId":null}}),
    ))
}
