use crate::{AppError, Value, document, json, request::Request};
use regex::Regex;
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use std::{fmt::Write, sync::LazyLock};
use unicode_normalization::UnicodeNormalization;

pub fn valid_word(s: &str) -> bool {
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\pL\pN]+$").unwrap());
    WORD.is_match(s)
}
static TERMS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\pL\pN][\pL\pM\pN]*").unwrap());

fn normalize(text: &str) -> String {
    static MARKS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\p{Latin})\pM+").unwrap());
    let decomposed = text.nfd().collect::<String>();
    MARKS
        .replace_all(&decomposed, "$1")
        .nfc()
        .collect::<String>()
        .to_lowercase()
}

pub async fn index(
    db: &mut PgConnection,
    id: &str,
    title: &str,
    markdown: &str,
    replace: bool,
) -> Result<(), AppError> {
    // Build each tsvector directly instead of retaining a String for every token.
    let mut count = TERMS.find_iter(&normalize(title)).count() as i32;
    let mut chunks = Vec::new();
    let mut long = Vec::new();
    let mut chunk = String::new();
    let mut position = 0;
    for token in TERMS.find_iter(&normalize(document::body(markdown))) {
        count += 1;
        let word = token.as_str();
        if word.len() > 2046 {
            long.push(word.to_owned());
            continue;
        }
        if position > 0 {
            chunk.push(' ');
        }
        position += 1;
        write!(chunk, "{word}:{position}").unwrap();
        if position == 256 {
            chunks.push(std::mem::take(&mut chunk));
            position = 0;
        }
    }
    if !chunk.is_empty() {
        chunks.push(chunk);
    }
    sqlx::query_file!("queries/search/count.sql", id, count)
        .execute(&mut *db)
        .await?;
    if replace {
        sqlx::query_file!("queries/search/note_search-delete.sql", id)
            .execute(&mut *db)
            .await?;
        sqlx::query_file!("queries/search/long_words-delete.sql", id)
            .execute(&mut *db)
            .await?;
    }
    if !chunks.is_empty() {
        sqlx::query_file!("queries/search/chunks.sql", id, &chunks)
            .execute(&mut *db)
            .await?;
    }
    if !long.is_empty() {
        sqlx::query_file!("queries/search/long.sql", id, &long)
            .execute(db)
            .await?;
    }
    Ok(())
}
fn prefixes(text: &str) -> Vec<String> {
    let mut list = TERMS
        .find_iter(&normalize(text))
        .map(|m| m.as_str().to_owned())
        .collect::<Vec<_>>();
    list.sort_unstable();
    list.dedup();
    list
}
pub async fn bodies(db: &mut PgConnection, p: &str, query: &str) -> Result<Value, AppError> {
    let words = prefixes(query);
    if words.is_empty() {
        return Ok(json!([]));
    }
    let ids = sqlx::query_file_scalar!("queries/search/bodies.sql", p, &words)
        .fetch_all(db)
        .await?;
    Ok(Value::Array(
        ids.into_iter().map(|id| json!({"noteId":id})).collect(),
    ))
}

// If Hyper drops a disconnected request, keep its session checked out until
// cancellation finishes. Otherwise a late cancel could hit the next borrower.
struct Pending<'a> {
    pool: &'a PgPool,
    pid: i32,
    tx: Option<Transaction<'static, Postgres>>,
}
impl Drop for Pending<'_> {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            let pid = self.pid;
            let pool = self.pool.clone();
            tokio::spawn(async move {
                if let Ok(Ok(mut conn)) =
                    tokio::time::timeout(std::time::Duration::from_millis(500), pool.acquire())
                        .await
                {
                    let _ = sqlx::query_file!("queries/search/cancel.sql", pid)
                        .fetch_one(&mut *conn)
                        .await;
                }
                let _ = tx.rollback().await;
            });
        }
    }
}
pub fn clip(s: &str, words: &[String], size: usize) -> String {
    let units = s.encode_utf16().count();
    if units <= size {
        return s.to_owned();
    }
    let lower = s.to_lowercase();
    let start = words
        .iter()
        .find_map(|w| {
            lower.find(w).map(|i| {
                let lead = (size / 3).min(size.saturating_sub(w.encode_utf16().count()));
                lower[..i]
                    .encode_utf16()
                    .count()
                    .saturating_sub(lead)
                    .min(units - size)
            })
        })
        .unwrap_or(0);
    String::from_utf16_lossy(&s.encode_utf16().skip(start).take(size).collect::<Vec<_>>())
}

pub async fn context(pool: &PgPool, r: &Request) -> Result<Value, AppError> {
    let options = &r.args[2];
    let local = options["local"] == true;
    let completion = !options["completion"].is_null() && options["completion"] != false;
    let (count, size, mut remaining) = if completion {
        (3, 800, 1600)
    } else if local {
        (5, 1200, 4000)
    } else {
        (32, 12000, 48000)
    };
    let mut words: Vec<String> =
        serde_json::from_value(r.args[1].clone()).map_err(|_| AppError::Invalid)?;
    words.sort_by_key(|s| std::cmp::Reverse(s.encode_utf16().count()));
    let terms = prefixes(&words.join(" "));
    let mut tx = pool.begin().await?;
    let pid = sqlx::query_file!("queries/search/session.sql")
        .fetch_one(&mut *tx)
        .await?
        .pid;
    let mut pending = Pending {
        pool,
        pid,
        tx: Some(tx),
    };
    let rows = sqlx::query_file!(
        "queries/search/context.sql",
        r.project(),
        &terms,
        &words,
        options["completion"]["noteId"].as_str(),
        completion,
        count,
        size
    )
    .fetch_all(&mut **pending.tx.as_mut().unwrap())
    .await;
    pending.tx.take().unwrap().commit().await?;
    let mut output = vec![];
    for row in rows? {
        if remaining == 0 {
            break;
        }
        let text = clip(&row.text, &words, remaining.min(size as usize));
        remaining -= text.encode_utf16().count();
        output.push(json!({"title":clip(&row.title,&[],if local{80}else{256}),"text":text}));
    }
    Ok(Value::Array(output))
}
