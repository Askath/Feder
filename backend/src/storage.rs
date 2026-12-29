use crate::{
    AppError, Value, document,
    images::{self, Upload},
    json,
    request::Request,
    search,
};
use AppError::{Conflict, Invalid};
use sqlx::PgConnection;
use std::time::{SystemTime, UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

fn uuid() -> String {
    Uuid::new_v4().to_string()
}
fn public_id(prefix: char) -> String {
    format!("{prefix}{}", &Uuid::new_v4().simple().to_string()[..12])
}
fn text(v: &Value) -> Result<&str, AppError> {
    v.as_str().ok_or(Invalid)
}
pub fn name(v: &Value) -> Result<String, AppError> {
    let s = text(v)?.trim();
    if s.is_empty() {
        return Err(Invalid);
    }
    Ok(s.nfc().collect())
}
pub async fn note(db: &mut PgConnection, p: &str, id: &str) -> Result<Value, AppError> {
    Ok(
        sqlx::query_file_scalar!("queries/notes/get.sql", p, id, 0_i64)
            .fetch_one(db)
            .await?,
    )
}

fn template_label(mut summary: Value, prefix: &str) -> Value {
    if let Some(label) = document::template_label(prefix) {
        summary["templateType"] = json!(label);
    }
    summary
}

pub async fn perform(
    db: &mut PgConnection,
    r: &Request,
    allowed: Option<&[String]>,
    upload: Option<Upload>,
) -> Result<Option<Value>, AppError> {
    let p = r.project();
    let method = r.method.as_str();
    let args = &r.args;
    let result = match method {
        "getProjects" | "publicProjects" => {
            let rows = sqlx::query_file!("queries/projects/list.sql", allowed)
                .fetch_all(db)
                .await?;
            if method == "publicProjects" {
                return Ok(Some(Value::Array(
                    rows.into_iter()
                        .map(|p| json!({"id":p.id,"name":p.name,"publicId":p.public_id}))
                        .collect(),
                )));
            }
            let last = rows
                .iter()
                .find(|p| p.id == "default")
                .or_else(|| rows.first())
                .ok_or(Invalid)?;
            let projects = rows
                .iter()
                .map(|p| json!({"id":p.id,"name":p.name}))
                .collect::<Vec<_>>();
            json!({"projects":projects,"lastProjectId":last.id,"lastNoteId":null})
        }
        "libraryVersion" => json!(
            sqlx::query_file_scalar!("queries/projects/version.sql", allowed)
                .fetch_one(db)
                .await?
        ),
        "listTemplates" => Value::Array(
            sqlx::query_file!("queries/notes/templates.sql", allowed)
                .fetch_all(db)
                .await?
                .into_iter()
                .map(|row| template_label(row.summary, &row.excerpt))
                .collect(),
        ),
        "readTemplate" => {
            let markdown = sqlx::query_file_scalar!("queries/notes/template.sql", p, allowed)
                .fetch_one(db)
                .await?;
            json!(document::body(&markdown))
        }
        "createProject" => {
            let id = uuid();
            let label = name(&args[0])?;
            let public = public_id('p');
            sqlx::query_file!("queries/projects/create.sql", id, label, public)
                .execute(db)
                .await?;
            json!({"id":id,"name":label})
        }
        "openProject" | "getExplorer" | "publicExplorer" => {
            let sort = sqlx::query_file_scalar!("queries/projects/get.sql", p)
                .fetch_one(&mut *db)
                .await?;
            let rows = sqlx::query_file!("queries/notes/list.sql", p)
                .fetch_all(&mut *db)
                .await?;
            let notes: Vec<_> = rows
                .into_iter()
                .map(|row| {
                    let mut summary = template_label(row.summary, &row.excerpt);
                    if method == "publicExplorer" {
                        summary["publicId"] = json!(row.public_id);
                    }
                    if row.archived {
                        summary["archived"] = json!(true)
                    }
                    summary["excerpt"] = json!(document::excerpt(&row.excerpt));
                    summary
                })
                .collect();
            let folders = sqlx::query_file!("queries/projects/folders.sql", p)
                .fetch_all(db)
                .await?
                .into_iter()
                .map(|f| json!({"id":f.id,"name":f.name,"parentId":f.parent}))
                .collect::<Vec<_>>();
            json!({"notes":notes,"folders":folders,"sort":sort})
        }
        "searchNoteBodies" => {
            sqlx::query_file!("queries/projects/get.sql", p)
                .fetch_one(&mut *db)
                .await?;
            search::bodies(db, p, text(&args[0]["query"])?).await?
        }
        "openNote" if r.public_link() => {
            let link = sqlx::query_file!("queries/notes/link.sql", p, text(&args[1])?, allowed)
                .fetch_one(&mut *db)
                .await?;
            note(db, &link.project, &link.id).await?
        }
        "openNote" => note(db, p, text(&args[1])?).await?,
        "changedNote" => {
            sqlx::query_file!("queries/projects/get.sql", p)
                .fetch_one(&mut *db)
                .await?;
            sqlx::query_file_scalar!(
                "queries/notes/get.sql",
                p,
                text(&args[1])?,
                args[2].as_i64().ok_or(Invalid)?
            )
            .fetch_optional(db)
            .await?
            .unwrap_or(Value::Null)
        }
        "noteHistory" | "readVersion" | "readImage" => {
            let id = text(&args[1])?;
            sqlx::query_file!("queries/notes/exists.sql", p, id)
                .fetch_one(&mut *db)
                .await?;
            match method {
                "noteHistory" => Value::Array(
                    sqlx::query_file!("queries/history/list.sql", id)
                        .fetch_all(db)
                        .await?
                        .into_iter()
                        .map(|h| json!({"revision":h.revision,"updatedAt":h.updated_at}))
                        .collect(),
                ),
                "readVersion" => json!(
                    sqlx::query_file_scalar!(
                        "queries/history/read.sql",
                        id,
                        i32::try_from(args[2].as_i64().ok_or(Invalid)?).map_err(|_| Invalid)?
                    )
                    .fetch_one(db)
                    .await?
                ),
                _ => sqlx::query_file!("queries/images/get.sql", id, text(&args[2])?)
                    .fetch_optional(db)
                    .await?
                    .map_or(
                        Value::Null,
                        |img| json!({"mime":img.mime,"bytes":img.bytes}),
                    ),
            }
        }
        _ => {
            // Serialize project mutations with the same version lock as the Node writer.
            let owner = sqlx::query_file_scalar!("queries/projects/bump.sql", p)
                .fetch_one(&mut *db)
                .await?;
            return write(db, r, &owner, upload).await;
        }
    };
    Ok(Some(result))
}

async fn write(
    db: &mut PgConnection,
    r: &Request,
    owner: &str,
    upload: Option<Upload>,
) -> Result<Option<Value>, AppError> {
    let p = r.project();
    let args = &r.args;
    let result = match r.method.as_str() {
        "setExplorerSort" => {
            sqlx::query_file!("queries/projects/sort.sql", p, text(&args[1])?)
                .execute(db)
                .await?;
            return Ok(None);
        }
        "createFolder" => {
            let id = uuid();
            let label = name(&args[1])?;
            let parent = args[2].as_str();
            let key = label.to_lowercase();
            sqlx::query_file!("queries/projects/folder.sql", p, id, label, parent, key)
                .execute(db)
                .await?;
            json!({"id":id,"name":label,"parentId":parent})
        }
        "moveNote" => {
            let id = text(&args[1])?;
            if args.len() == 5 {
                let current = sqlx::query_file!("queries/notes/lock.sql", p, id)
                    .fetch_one(&mut *db)
                    .await?;
                if current.archived
                    || args[3] != current.revision
                    || args[4].as_str() != current.folder.as_deref()
                {
                    return Err(Conflict);
                }
            }
            sqlx::query_file!(
                "queries/notes/move.sql",
                p,
                text(&args[1])?,
                args[2].as_str()
            )
            .fetch_one(&mut *db)
            .await?;
            if args.len() == 5 {
                return note(db, p, id).await.map(Some);
            }
            return Ok(None);
        }
        "changeNoteArchive" => {
            let id = text(&args[1])?;
            let current = sqlx::query_file!("queries/notes/lock.sql", p, id)
                .fetch_one(&mut *db)
                .await?;
            let archive = args[3] == "archive";
            if args[2] != current.revision || current.archived == archive {
                return Err(Conflict);
            }
            if args[3] == "delete" {
                sqlx::query_file!("queries/history/delete.sql", id)
                    .execute(&mut *db)
                    .await?;
                sqlx::query_file!("queries/images/delete.sql", id)
                    .execute(&mut *db)
                    .await?;
                sqlx::query_file!("queries/notes/delete.sql", p, id)
                    .execute(db)
                    .await?;
            } else {
                sqlx::query_file!("queries/notes/archive.sql", p, id, archive)
                    .execute(db)
                    .await?;
            }
            json!(true)
        }
        "addImage" | "appendImage" => {
            let note = text(&args[1])?;
            sqlx::query_file!("queries/notes/exists.sql", p, note)
                .fetch_one(&mut *db)
                .await?;
            let id = uuid();
            let image = upload.ok_or(Invalid)?;
            sqlx::query_file!("queries/images/add.sql", id, note, image.mime, &image.bytes)
                .execute(&mut *db)
                .await?;
            if r.method == "appendImage" {
                let current = sqlx::query_file!("queries/notes/lock.sql", p, note)
                    .fetch_one(&mut *db)
                    .await?;
                if current.archived || args[3] != current.revision {
                    return Err(Conflict);
                }
                let markdown = format!(
                    "{}\n\n![{}](attachment/{id})",
                    current.markdown,
                    text(&args[4])?
                );
                let edit = Request {
                    method: "saveNote".into(),
                    args: vec![
                        json!({"projectId":p,"noteId":note,"expectedRevision":current.revision,"markdown":markdown}),
                    ],
                    operation_id: None,
                };
                return save(db, &edit, owner).await.map(Some);
            }
            json!(id)
        }
        "patchNote" | "saveNote" | "copyNote" | "importNote" => save(db, r, owner).await?,
        _ => return Err(Invalid),
    };
    Ok(Some(result))
}

async fn save(db: &mut PgConnection, r: &Request, owner: &str) -> Result<Value, AppError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| AppError::Unavailable)?
        .as_millis() as i64;
    let p = r.project();
    let args = &r.args;
    let a = &args[0];
    if let Some(id) = a["noteId"].as_str() {
        let old = sqlx::query_file!("queries/notes/lock.sql", p, id)
            .fetch_one(&mut *db)
            .await?;
        if a["expectedRevision"] != old.revision {
            return Err(Conflict);
        }
        let title = a["title"].as_str().map(str::trim).unwrap_or(&old.title);
        if title.is_empty() {
            return Err(Invalid);
        }
        let markdown = a["markdown"]
            .as_str()
            .map(|s| document::identity(s, owner, &old.public_id));
        let body = markdown.as_deref().unwrap_or(&old.markdown);
        if r.method == "patchNote" && a["markdown"] != body {
            return Err(Invalid);
        }
        if body != old.markdown {
            sqlx::query_file!(
                "queries/history/add.sql",
                id,
                old.revision,
                old.updated_at,
                old.markdown
            )
            .execute(&mut *db)
            .await?;
        }
        let changed = body != old.markdown || title != old.title;
        let time = if changed {
            now.max(old.updated_at.saturating_add(1))
        } else {
            old.updated_at
        };
        let (tags, template) = document::metadata(body);
        sqlx::query_file!(
            "queries/notes/update.sql",
            p,
            id,
            title,
            body,
            time,
            &tags,
            template
        )
        .execute(&mut *db)
        .await?;
        if changed {
            search::index(db, id, title, body, true).await?
        }
        return note(db, p, id).await;
    }
    let copy = r.method == "copyNote";
    let title = text(if copy { &args[2] } else { &a["title"] })?.trim();
    if title.is_empty() {
        return Err(Invalid);
    }
    let mut markdown = text(if copy { &args[3] } else { &a["markdown"] })?.to_owned();
    let mut images = vec![];
    if copy {
        let source = text(&args[1])?;
        sqlx::query_file!("queries/notes/exists.sql", p, source)
            .fetch_one(&mut *db)
            .await?;
        images = images::rewrite(db, source, &mut markdown).await?;
    }
    let id = uuid();
    let public = public_id('n');
    let body = document::identity(&markdown, owner, &public);
    let (tags, template) = document::metadata(&body);
    sqlx::query_file!(
        "queries/notes/create.sql",
        id,
        public,
        p,
        title,
        body,
        now,
        &tags,
        template
    )
    .execute(&mut *db)
    .await?;
    search::index(db, &id, title, &body, false).await?;
    for (old, new) in images {
        sqlx::query_file!("queries/images/copy.sql", new, id, old, text(&args[1])?)
            .fetch_one(&mut *db)
            .await?;
    }
    note(db, p, &id).await
}

// An exclusive generation lock waits for writers and protects the preview-to-commit check.
pub async fn reset(db: &mut PgConnection, r: &Request) -> Result<Value, AppError> {
    let generation = sqlx::query_file_scalar!("queries/reset/exclusive.sql")
        .fetch_one(&mut *db)
        .await?;
    if r.method == "resetStatus" {
        return Ok(json!(generation.as_deref() == r.args[0].as_str()));
    }
    let version = sqlx::query_file_scalar!("queries/projects/version.sql", None::<&[String]>)
        .fetch_one(&mut *db)
        .await?;
    if r.method == "previewReset" {
        let id = uuid();
        let counts = sqlx::query_file!("queries/reset/preview.sql", id, version)
            .fetch_one(&mut *db)
            .await?;
        return Ok(json!({"id":id,"projects":counts.projects,"notes":counts.notes}));
    }
    let id = text(&r.args[0])?;
    if sqlx::query_file!("queries/reset/confirm.sql", id, version)
        .execute(&mut *db)
        .await?
        .rows_affected()
        != 1
    {
        return Err(Conflict);
    }
    sqlx::query_file!("queries/reset/history.sql")
        .execute(&mut *db)
        .await?;
    sqlx::query_file!("queries/reset/images.sql")
        .execute(&mut *db)
        .await?;
    sqlx::query_file!("queries/reset/notes.sql")
        .execute(&mut *db)
        .await?;
    sqlx::query_file!("queries/reset/folders.sql")
        .execute(&mut *db)
        .await?;
    sqlx::query_file!("queries/reset/creation_receipts.sql")
        .execute(&mut *db)
        .await?;
    sqlx::query_file!("queries/reset/projects.sql")
        .execute(&mut *db)
        .await?;
    let project = uuid();
    let public = public_id('p');
    sqlx::query_file!(
        "queries/projects/create.sql",
        project,
        "Default project",
        public
    )
    .execute(&mut *db)
    .await?;
    let starters: Vec<Value> =
        serde_json::from_str(include_str!("starters.json")).map_err(|_| AppError::Unavailable)?;
    for mut item in starters {
        item["projectId"] = json!(project);
        save(
            db,
            &Request {
                method: "saveNote".into(),
                args: vec![item],
                operation_id: None,
            },
            &public,
        )
        .await?;
    }
    Ok(json!(true))
}
