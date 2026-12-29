use crate::{AppError, Value};
use AppError::{Forbidden, Invalid};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub method: String,
    pub args: Vec<Value>,
    #[serde(default, deserialize_with = "operation")]
    pub operation_id: Option<String>,
}

// Missing is allowed. Explicit null is a malformed operation ID.
fn operation<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}

fn id(v: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| !s.is_empty() && s.encode_utf16().count() <= 1024)
}
fn revision(v: &Value) -> bool {
    v.as_u64()
        .is_some_and(|n| (1..=9_007_199_254_740_991).contains(&n))
}
impl Request {
    pub fn public_link(&self) -> bool {
        fn public(value: &Value, prefix: char) -> bool {
            value.as_str().is_some_and(|s| {
                s.len() == 13
                    && s.starts_with(prefix)
                    && s[1..]
                        .bytes()
                        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            })
        }
        self.method == "openNote" && public(&self.args[0], 'p') && public(&self.args[1], 'n')
    }

    pub fn project(&self) -> &str {
        self.args
            .first()
            .and_then(|a| a.as_str().or_else(|| a["projectId"].as_str()))
            .unwrap_or_default()
    }

    pub fn validate(&self, allowed: Option<&[String]>) -> Result<(), AppError> {
        if allowed.is_some()
            && matches!(
                self.method.as_str(),
                "previewReset" | "resetLibrary" | "resetStatus"
            )
        {
            return Err(Forbidden);
        }
        let valid = match (self.method.as_str(), self.args.as_slice()) {
            ("previewReset", []) => true,
            ("resetStatus", [key]) => id(key),
            ("resetLibrary", [key, phrase]) => id(key) && phrase == "DELETE LIBRARY",
            ("getProjects" | "publicProjects" | "libraryVersion" | "listTemplates", []) => true,
            ("createProject", [name]) => name.is_string(),
            ("openProject" | "getExplorer" | "publicExplorer" | "readTemplate", [p]) => id(p),
            ("openNote" | "noteHistory", [p, n]) => id(p) && id(n),
            ("readImage", [p, n, i]) => id(p) && id(n) && id(i),
            ("addImage", [p, n, b, ..]) => id(p) && id(n) && b.is_string(),
            ("copyNote", [p, n, t, m]) => id(p) && id(n) && t.is_string() && m.is_string(),
            ("appendImage", [p, n, b, r, a]) => {
                id(p) && id(n) && b.is_string() && revision(r) && id(a)
            }
            ("moveNote", [p, n, f, r, from]) => {
                id(p)
                    && id(n)
                    && (f.is_null() || id(f))
                    && revision(r)
                    && (from.is_null() || id(from))
            }
            ("moveNote", [p, n, f]) => id(p) && id(n) && (f.is_null() || id(f)),
            ("createFolder", [p, name, f]) => id(p) && name.is_string() && (f.is_null() || id(f)),
            ("setExplorerSort", [p, s]) => id(p) && (s == "name" || s == "recent"),
            ("changeNoteArchive", [p, n, r, a]) => {
                id(p)
                    && id(n)
                    && revision(r)
                    && matches!(a.as_str(), Some("archive" | "restore" | "delete"))
            }
            ("changedNote" | "readVersion", [p, n, r]) => {
                id(p) && id(n) && (revision(r) || (self.method == "changedNote" && r == 0))
            }
            ("searchNoteBodies", [a]) => {
                id(&a["projectId"])
                    && a["query"].is_string()
                    && a.as_object().is_some_and(|o| o.len() == 2)
            }
            ("patchNote", [a]) => {
                id(&a["projectId"])
                    && id(&a["noteId"])
                    && revision(&a["expectedRevision"])
                    && a["markdown"].is_string()
                    && a.as_object().is_some_and(|o| o.len() == 4)
            }
            ("saveNote" | "importNote", [a]) => {
                let title = a["title"].is_string();
                let body = a["markdown"].is_string();
                id(&a["projectId"])
                    && a.as_object().is_some_and(|o| match o.len() {
                        3 => title && body,
                        4 => {
                            self.method == "saveNote"
                                && id(&a["noteId"])
                                && revision(&a["expectedRevision"])
                                && (title || body)
                        }
                        _ => false,
                    })
            }
            ("projectExcerpts", [p, Value::Array(words), opts]) => {
                id(p)
                    && words.len() <= 12
                    && words.iter().all(|w| {
                        w.as_str().is_some_and(|s| {
                            !s.is_empty()
                                && s.encode_utf16().count() <= 15000
                                && crate::search::valid_word(s)
                        })
                    })
                    && opts["local"].is_boolean()
                    && (opts["completion"]["noteId"].is_null()
                        || opts["completion"]["noteId"].is_string())
            }
            _ => false,
        };
        if !valid {
            return Err(Invalid);
        }
        if let Some(key) = &self.operation_id {
            let creates = match self.method.as_str() {
                "createFolder" | "createProject" | "copyNote" | "importNote" | "addImage" => true,
                "saveNote" => self.args[0]["noteId"].is_null(),
                _ => false,
            };
            if !creates
                || key.len() != 36
                || uuid::Uuid::try_parse(key).is_err()
                || key != &key.to_ascii_lowercase()
            {
                return Err(Invalid);
            }
        }
        if let Some(scope) = allowed {
            let denied = match self.method.as_str() {
                "getProjects" | "publicProjects" | "libraryVersion" | "listTemplates"
                | "readTemplate" => false,
                "createProject" => true,
                "openNote" if self.public_link() => false, // Link lookup checks the resolved project grant.
                _ => !scope.iter().any(|p| p == self.project()),
            };
            if denied {
                return Err(if self.operation_id.is_some() {
                    Forbidden
                } else {
                    Invalid
                });
            }
        }
        Ok(())
    }
}
