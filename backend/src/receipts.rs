use crate::{AppError, Value, images::Upload, json, request::Request, storage};
use sha2::{Digest, Sha256};
use sqlx::PgConnection;

fn fingerprint(identity: Value, request: &Request, upload: Option<&Upload>) -> String {
    let mut hash = Sha256::new();
    hash.update(identity.to_string());
    let args = &request.args;
    if let Some(image) = upload {
        hash.update(json!(&args[..2]).to_string());
        hash.update(&image.bytes);
    } else if matches!(request.method.as_str(), "saveNote" | "importNote") {
        // Zod emits these keys in schema order, regardless of the incoming JSON.
        let a = &args[0];
        hash.update(
            json!([{"projectId":a["projectId"],"title":a["title"],"markdown":a["markdown"]}])
                .to_string(),
        );
    } else {
        hash.update(json!(args).to_string());
    }
    format!("{:x}", hash.finalize())
}

pub async fn claim(
    db: &mut PgConnection,
    key: &str,
    token: &str,
    allowed: Option<&[String]>,
    request: &Request,
    upload: Option<&Upload>,
) -> Result<Option<Value>, AppError> {
    let method = request.method.as_str();
    let digest = fingerprint(json!([token, method]), request, upload);
    if sqlx::query_file!("queries/receipts/claim.sql", key, digest)
        .execute(&mut *db)
        .await?
        .rows_affected()
        == 1
    {
        return Ok(None);
    }
    let receipt = sqlx::query_file!("queries/receipts/get.sql", key)
        .fetch_one(&mut *db)
        .await?;
    if receipt.fingerprint != digest {
        if receipt.fingerprint != fingerprint(json!([token, allowed, method]), request, upload) {
            return Err(AppError::Forbidden);
        }
        sqlx::query_file!("queries/receipts/fingerprint.sql", key, digest)
            .execute(&mut *db)
            .await?;
    }
    let id = receipt.resource.ok_or(AppError::Unavailable)?;
    let args = &request.args;
    Ok(Some(match method {
        "addImage" => json!(id),
        "createProject" => json!({"id":id,"name":storage::name(&args[0])?}),
        "createFolder" => json!({"id":id,"name":storage::name(&args[1])?,"parentId":args[2]}),
        _ => {
            let note = storage::note(db, request.project(), &id).await?;
            if note["revision"] != 1 && method != "importNote" {
                return Err(AppError::Changed(id));
            }
            note
        }
    }))
}
