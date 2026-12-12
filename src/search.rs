use crate::{Lookup, lookup_entries};
use laravel::{
    axum::{Json, extract::Query},
    cache, db,
};
use serde_json::{Value, json};
use std::{collections::HashSet, time::Duration};

// Old snapshots did not retain form_of. Only read explicit form-of glosses in those snapshots.
pub fn lemmas(entries: &[Value]) -> Vec<Value> {
    let mut result = Vec::new();
    let mut seen = HashSet::new();
    for entry in entries {
        for sense in entry["senses"].as_array().into_iter().flatten() {
            let tags: Vec<&str> = sense["tags"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            if tags
                .iter()
                .any(|t| matches!(*t, "archaic" | "obsolete" | "rare" | "dated" | "historical"))
            {
                continue;
            }
            let gloss = sense["glosses"][0].as_str().unwrap_or("");
            let explicit: Vec<&str> = sense["form_of"]
                .as_array()
                .into_iter()
                .flatten()
                .chain(sense["alt_of"].as_array().into_iter().flatten())
                .filter_map(|f| f["word"].as_str())
                .collect();
            let legacy =
                if explicit.is_empty() && (tags.contains(&"form-of") || tags.contains(&"alt-of")) {
                    gloss
                        .rsplit_once(" of ")
                        .map(|(_, word)| word.trim_end_matches('.'))
                        .filter(|word| {
                            !word.is_empty()
                                && word.chars().all(|c| {
                                    c.is_alphabetic() || matches!(c, ' ' | '\'' | '’' | '-')
                                })
                        })
                } else {
                    None
                };
            for word in explicit.into_iter().chain(legacy) {
                if word.len() <= 256
                    && word != entry["word"].as_str().unwrap_or("")
                    && seen.insert(word.to_lowercase())
                {
                    result.push(json!({"word":word,"description":gloss,"kind":if tags.contains(&"misspelling") {"spelling"} else {"form"}}));
                }
            }
        }
    }
    result.truncate(6);
    result
}

pub fn spelling_candidates(word: &str) -> Vec<String> {
    let chars: Vec<char> = word.chars().collect();
    if !(3..=32).contains(&chars.len())
        || !word
            .bytes()
            .all(|b| b.is_ascii_lowercase() || matches!(b, b' ' | b'\'' | b'-'))
    {
        return vec![];
    }
    let mut result = Vec::new();
    let mut seen = HashSet::from([word.to_owned()]);
    let mut push = |candidate: Vec<char>| {
        let s: String = candidate.into_iter().collect();
        if seen.insert(s.clone()) {
            result.push(s);
        }
    };
    // Transposition first: recieve -> receive. Every suggestion is verified against the database.
    for i in 0..chars.len() - 1 {
        let mut c = chars.clone();
        c.swap(i, i + 1);
        push(c);
    }
    for i in 0..chars.len() {
        let mut c = chars.clone();
        c.remove(i);
        push(c);
    }
    for i in 0..chars.len() {
        for letter in 'a'..='z' {
            let mut c = chars.clone();
            c[i] = letter;
            push(c);
        }
    }
    for i in 0..=chars.len() {
        for letter in 'a'..='z' {
            let mut c = chars.clone();
            c.insert(i, letter);
            push(c);
        }
    }
    result
}

pub async fn help(Query(params): Query<Lookup>) -> laravel::Result<Json<Value>> {
    let word = params.q.trim();
    if word.is_empty() || word.len() > 256 {
        return Ok(Json(json!({"lemmas":[],"corrections":[]})));
    }
    let key = format!("search-help:v2:{word}");
    if let Ok(Some(value)) = cache::get::<Value>(&key).await {
        return Ok(Json(value));
    }
    let entries = lookup_entries(word).await?;
    let mut related = Vec::new();
    for lemma in lemmas(&entries) {
        if !lookup_entries(lemma["word"].as_str().unwrap_or(""))
            .await?
            .is_empty()
        {
            related.push(lemma);
        }
    }
    let mut corrections = Vec::<String>::new();
    if entries.is_empty() {
        let candidates = serde_json::to_string(&spelling_candidates(&word.to_ascii_lowercase()))?;
        let connection = db::connection("postgres")?;
        let rows=db::query!(connection,
            "SELECT e.word, min(c.rank) AS priority FROM jsonb_array_elements_text({candidates}::jsonb) WITH ORDINALITY AS c(word, rank)
             JOIN entries e ON lower(e.word) = c.word
             GROUP BY e.word ORDER BY priority, length(e.word), e.word LIMIT 6"
        ).select().await?;
        let mut seen = HashSet::new();
        for row in rows {
            let candidate = row.try_get::<String>(0)?;
            if seen.insert(candidate.to_lowercase()) {
                corrections.push(candidate);
            }
        }
    }
    let result = json!({"lemmas":related,"corrections":corrections});
    let _ = cache::put(&key, &result, Duration::from_secs(300)).await;
    Ok(Json(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_forms_are_preserved_and_archaic_forms_excluded() {
        let entries = json!([{"word":"went","senses":[
            {"glosses":["simple past of go"],"tags":["form-of","past"]},
            {"glosses":["simple past of wend"],"tags":["archaic","form-of"]},
            {"form_of":[{"word":"go"}],"glosses":["past of go"]}
        ]}]);
        let result = lemmas(entries.as_array().unwrap());
        assert_eq!(result.len(), 1);
        assert_eq!(result[0]["word"], "go");
    }
    #[test]
    fn typo_candidates_cover_transposition_missing_extra_and_wrong_letters() {
        for (query, target) in [
            ("recieve", "receive"),
            ("enviroment", "environment"),
            ("learnn", "learn"),
            ("dictionery", "dictionary"),
        ] {
            assert!(spelling_candidates(query).contains(&target.to_owned()));
        }
        assert!(spelling_candidates(&"a".repeat(33)).is_empty());
        assert!(spelling_candidates("x' OR 1=1").is_empty());
        assert!(!spelling_candidates("learn").contains(&"learn".to_owned()));
        let entries = json!([{"word":"recieve","senses":[{"glosses":["Misspelling of receive."],"tags":["alt-of","misspelling"]}]}]);
        let related = lemmas(entries.as_array().unwrap());
        assert_eq!(related[0]["word"], "receive");
        assert_eq!(related[0]["kind"], "spelling");
    }
}
