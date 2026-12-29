use crate::search::clip;
use regex::Regex;
use saphyr_parser::{Event, Parser};
use serde_yaml_ng::Value;
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};
use unicode_normalization::UnicodeNormalization;

static HEADER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?ms)\A\x{FEFF}?---[ \t]*\r?\n(.*?)^---[ \t]*(?:\r?\n|\z)").unwrap()
});

pub fn body(s: &str) -> &str {
    let Some(header) = HEADER.find(s) else {
        return s;
    };
    let rest = &s[header.end()..];
    rest.strip_prefix("\r\n")
        .or_else(|| rest.strip_prefix('\n'))
        .unwrap_or(rest)
}

pub fn excerpt(prefix: &str) -> String {
    static START: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\x{FEFF}?---[ \t]*(?:\r?\n|$)").unwrap());
    static HEADING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^# .+?(?:\r?\n|$)").unwrap());
    static LINK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"!?\[([^\]]*)\]\([^)]+\)").unwrap());
    let text = body(prefix);
    if text == prefix && START.is_match(prefix) {
        return String::new();
    }
    let text = HEADING.replace(text, "");
    let plain = LINK
        .replace_all(&text, "$1")
        .replace(['*', '#', '_', '`', '>'], "");
    clip(
        &plain.split_whitespace().collect::<Vec<_>>().join(" "),
        &[],
        144,
    )
}

fn parse(yaml: &str) -> Option<Value> {
    serde_yaml_ng::from_str(yaml).ok()
}
pub fn template_label(prefix: &str) -> Option<String> {
    if !prefix.contains("show_template_in_explorer") {
        return None;
    }
    let doc = parse(&HEADER.captures(prefix)?[1])?;
    let label = doc["show_template_in_explorer"].as_str()?.trim();
    (!label.is_empty()).then(|| label.to_owned())
}

pub fn metadata(markdown: &str) -> (Vec<String>, bool) {
    let Some(doc) = HEADER.captures(markdown).and_then(|c| parse(&c[1])) else {
        return Default::default();
    };
    let raw = match &doc["tags"] {
        Value::String(s) => s.split(',').collect::<Vec<_>>(),
        Value::Sequence(items) => items.iter().filter_map(Value::as_str).collect(),
        _ => vec![],
    };
    let mut seen = HashSet::new();
    let tags = raw
        .into_iter()
        .map(|s| s.trim().nfc().collect::<String>())
        .filter(|s| !s.is_empty() && seen.insert(s.to_lowercase()))
        .collect();
    (tags, doc["template"].as_str() == Some("yes"))
}

pub fn identity(markdown: &str, project: &str, note: &str) -> String {
    let newline = if markdown.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let (bom, rest) = markdown.split_at(if markdown.starts_with('\u{feff}') {
        3
    } else {
        0
    });
    let generated =
        format!("---{newline}project_id: {project}{newline}note_id: {note}{newline}---{newline}");
    let wrapped = rest.strip_prefix(&generated);
    static BLANK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\A(?:[ \t]*\r?\n)+").unwrap());
    let candidate = BLANK.replace(wrapped.unwrap_or(rest), "");
    if let Some(yaml) = HEADER.captures(&candidate).and_then(|c| c.get(1)) {
        if candidate.len() != rest.len() {
            let doc = parse(yaml.as_str()).unwrap_or_default();
            if wrapped.is_some()
                && (doc["project_id"].as_str() != Some(project)
                    || doc["note_id"].as_str() != Some(note))
            {
                return markdown.to_owned();
            }
            if !doc.as_mapping().is_some_and(|map| !map.is_empty()) {
                return format!("{bom}{generated}{rest}");
            }
        }
        if let Some(updated) = patch(yaml.as_str(), project, note, newline) {
            let mut result = candidate.to_string();
            result.replace_range(yaml.range(), &updated);
            return format!("{bom}{result}");
        }
    }
    if wrapped.is_some() {
        return markdown.to_owned();
    }
    format!("{bom}{generated}{rest}")
}

// Use parser spans to edit only root identity values. Never reserialize user YAML.
fn patch(yaml: &str, project: &str, note: &str, nl: &str) -> Option<String> {
    let doc = parse(yaml)?;
    let fields = [("project_id", project), ("note_id", note)];
    if fields.iter().all(|(k, v)| doc[*k].as_str() == Some(*v)) {
        return Some(yaml.into());
    }
    let mut edits = vec![];
    let mut anchors = HashMap::new();
    let mut depth = 0;
    let mut root = 0;
    let mut key = None;
    let byte = |i: usize| yaml.char_indices().nth(i).map_or(yaml.len(), |(i, _)| i);
    for event in Parser::new_from_str(yaml) {
        let (event, span) = event.ok()?;
        if let Event::Alias(id) = event
            && let Some(old) = anchors.get(&id)
        {
            edits.push((
                byte(span.start.index()),
                byte(span.end.index()),
                String::clone(old),
            ));
        }
        match event {
            Event::MappingStart(..) | Event::SequenceStart(..) => {
                if depth == 0 {
                    root = byte(span.start.index())
                }
                if depth == 1 {
                    key = None
                }
                depth += 1
            }
            Event::MappingEnd | Event::SequenceEnd => depth -= 1,
            Event::Alias(_) if depth == 1 => key = None,
            Event::Scalar(s, _, anchor, tag) if depth == 1 => {
                let Some(k) = key.take() else {
                    key = Some(s);
                    continue;
                };
                let Some((_, id)) = fields.iter().find(|(name, _)| *name == k) else {
                    continue;
                };
                if doc[k.as_ref()].as_str() == Some(*id) {
                    continue;
                }
                let from = byte(span.start.index());
                let to = byte(span.end.index());
                let raw = yaml.get(from..to)?;
                if anchor != 0 {
                    anchors.insert(anchor, serde_json::to_string(&doc[k.as_ref()]).ok()?);
                }
                let mut value = String::new();
                let mut rest = raw;
                for _ in 0..usize::from(anchor != 0) + usize::from(tag.is_some()) {
                    let token = rest.split_whitespace().next()?;
                    value.push_str(if token.starts_with('!') {
                        "!!str"
                    } else {
                        token
                    });
                    let tail = rest.strip_prefix(token)?;
                    rest = tail.trim_start();
                    value.push_str(&tail[..tail.len() - rest.len()]);
                }
                value.push_str(id);
                if raw.ends_with('\n') {
                    value.push_str(nl)
                }
                if raw.is_empty() {
                    value.insert(0, ' ')
                }
                edits.push((from, to, value))
            }
            _ => {}
        }
    }
    let missing = fields
        .iter()
        .filter(|(k, _)| doc.get(*k).is_none())
        .map(|(k, v)| format!("{k}: {v}"))
        .collect::<Vec<_>>();
    if !missing.is_empty() {
        if yaml[root..].starts_with('{') {
            let separator = if doc.as_mapping()?.is_empty() {
                ""
            } else {
                ", "
            };
            edits.push((root + 1, root + 1, missing.join(", ") + separator))
        } else {
            let indent = yaml[..root].rsplit('\n').next()?;
            let separator = format!("{nl}{indent}");
            edits.push((root, root, missing.join(&separator) + &separator))
        }
    }
    let mut out = yaml.to_owned();
    edits.sort_by_key(|e| e.0);
    for (from, to, text) in edits.into_iter().rev() {
        out.replace_range(from..to, &text)
    }
    let result = parse(&out)?;
    fields
        .iter()
        .all(|(k, v)| result[*k].as_str() == Some(*v))
        .then_some(out)
}
