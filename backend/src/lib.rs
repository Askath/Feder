mod document;
mod images;
mod receipts;
mod request;
mod search;
mod storage;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, FromRef, Request, State, rejection::BytesRejection},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
};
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
    bundled: bool,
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
            bundled: false,
        })
    }

    pub fn bundled(mut self) -> Self {
        self.bundled = true;
        self
    }
}

enum AppError {
    Invalid,
    Forbidden,
    TooLarge,
    Conflict,
    Changed(String),
    Unavailable,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            Self::Conflict => StatusCode::CONFLICT,
            Self::Changed(id) => {
                return (StatusCode::CONFLICT, Json(json!({"createdId":id}))).into_response();
            }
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
    // Only the desktop helper follows resets. External grants stay bound to their IDs.
    let scope =
        if state.bundled && matches!(grant.scope.0.as_deref(), Some([id]) if id == "default") {
            let id = sqlx::query_file_scalar!(
                "queries/projects/bundled_default.sql",
                "default",
                "Default project"
            )
            .fetch_optional(&state.pool)
            .await?
            .ok_or(AppError::Forbidden)?;
            Scope(Some([id].into()))
        } else {
            grant.scope.clone()
        };
    req.extensions_mut().insert(scope);
    Ok(next.run(req).await)
}

#[derive(Clone)]
struct Scope(Option<Arc<[String]>>);

impl FromRef<AppState> for PgPool {
    fn from_ref(state: &AppState) -> Self {
        state.pool.clone()
    }
}

async fn library(
    State(pool): State<PgPool>,
    axum::Extension(Scope(projects)): axum::Extension<Scope>,
    headers: axum::http::HeaderMap,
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
    let request: request::Request =
        serde_json::from_slice(&bytes).map_err(|_| AppError::Invalid)?;
    let allowed = projects.as_deref();
    request.validate(allowed)?;
    if request.method == "projectExcerpts" {
        let excerpts = search::context(&pool, &request).await?;
        return Ok(Json(json!({"result":excerpts})));
    }
    let upload = if matches!(request.method.as_str(), "addImage" | "appendImage") {
        Some(
            images::decode(
                request.args[2]
                    .as_str()
                    .ok_or(AppError::Invalid)?
                    .to_owned(),
            )
            .await?,
        )
    } else {
        None
    };
    let mut tx = pool.begin().await?;
    let method = request.method.as_str();
    if matches!(method, "previewReset" | "resetLibrary" | "resetStatus") {
        let result = storage::reset(&mut tx, &request).await?;
        tx.commit().await?;
        return Ok(Json(json!({"result":result})));
    }
    let generation = sqlx::query_file_scalar!("queries/reset/lock.sql")
        .fetch_one(&mut *tx)
        .await?;
    let read = matches!(
        method,
        "getProjects"
            | "publicProjects"
            | "libraryVersion"
            | "listTemplates"
            | "readTemplate"
            | "openProject"
            | "getExplorer"
            | "publicExplorer"
            | "openNote"
            | "changedNote"
            | "noteHistory"
            | "readVersion"
            | "readImage"
            | "searchNoteBodies"
    );
    if !read
        && generation.as_deref()
            != headers
                .get("x-feder-generation")
                .and_then(|v| v.to_str().ok())
    {
        return Err(AppError::Conflict);
    }
    if let Some(key) = &request.operation_id {
        let token = headers[header::AUTHORIZATION]
            .to_str()
            .map_err(|_| AppError::Forbidden)?
            .strip_prefix("Bearer ")
            .ok_or(AppError::Forbidden)?;
        if let Some(result) =
            receipts::claim(&mut tx, key, token, allowed, &request, upload.as_ref()).await?
        {
            tx.commit().await?;
            return Ok(Json(json!({"result":result})));
        }
    }
    let result = storage::perform(&mut tx, &request, allowed, upload).await?;
    if let Some(key) = &request.operation_id {
        let value = result.as_ref().ok_or(AppError::Unavailable)?;
        let resource = value
            .as_str()
            .or_else(|| value["id"].as_str())
            .ok_or(AppError::Unavailable)?;
        sqlx::query_file!("queries/receipts/resource.sql", key, resource)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    if let Some(generation) = generation {
        return Ok(Json(json!({"generation":generation,"result":result})));
    }
    Ok(Json(match result {
        Some(v) => json!({"result":v}),
        None => json!({}),
    }))
}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        match error {
            sqlx::Error::RowNotFound => Self::Invalid,
            sqlx::Error::Database(e) if e.code().is_some_and(|c| c.starts_with("23")) => {
                Self::Invalid
            }
            _ => Self::Unavailable,
        }
    }
}
