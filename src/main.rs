mod social;
mod search;

use laravel::axum::{
    Json,
    body::Bytes,
    extract::{Path as AxumPath, Query},
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
};
use laravel::{Application, cache, db, http::client, task};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, ChildStdout, Command, ExitCode, Stdio},
    sync::{Mutex, OnceLock},
    time::Duration,
};

#[derive(Deserialize)]
struct Lookup {
    q: String,
}

#[derive(Deserialize)]
struct WikimediaQuery {
    word: String,
    local: String,
}

#[derive(Deserialize)]
struct TtsQuery {
    q: String,
    accent: Option<String>,
    gender: Option<String>,
}

struct TtsWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

static TTS_WORKER: OnceLock<Mutex<Option<TtsWorker>>> = OnceLock::new();

fn tts_python() -> PathBuf {
    if cfg!(windows) {
        PathBuf::from("data/tts/.venv/Scripts/python.exe")
    } else if Path::new("/opt/vigdict-venv/bin/python").is_file() {
        PathBuf::from("/opt/vigdict-venv/bin/python")
    } else {
        PathBuf::from("data/tts/.venv/bin/python")
    }
}

fn tts_available() -> bool {
    tts_python().is_file() && Path::new("scripts/tts_worker.py").is_file()
}

fn normalize_accent(accent: Option<&str>) -> &'static str {
    match accent.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("uk") | Some("gb") => "uk",
        Some("in") | Some("india") => "in",
        Some("au") | Some("australia") | Some("en-au") => "au",
        _ => "us",
    }
}

fn normalize_gender(gender: Option<&str>) -> &'static str {
    match gender.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("m") | Some("male") | Some("nam") => "m",
        _ => "f",
    }
}

fn fnv1a_128_hex(input: &str) -> String {
    let mut hash: u128 = 0x6c62272e07bb014262b821756295c58d;
    for byte in input.as_bytes() {
        hash ^= u128::from(*byte);
        hash = hash.wrapping_mul(0x0000000001000000000000000000013b);
    }
    format!("{hash:032x}")
}

fn tts_cache_path(accent: &str, gender: &str, text: &str) -> PathBuf {
    let key = format!("v4:{accent}:{gender}:{text}");
    Path::new("storage/tts").join(format!("v4-{accent}-{gender}-{}.wav", fnv1a_128_hex(&key)))
}

impl TtsWorker {
    fn spawn() -> Result<Self, String> {
        let mut child = Command::new(tts_python())
            .arg("scripts/tts_worker.py")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|err| format!("failed to launch TTS worker: {err}"))?;
        let stdin = child.stdin.take().ok_or("missing worker stdin")?;
        let stdout = BufReader::new(child.stdout.take().ok_or("missing worker stdout")?);
        let mut worker = Self { child, stdin, stdout };
        let mut ready = String::new();
        worker
            .stdout
            .read_line(&mut ready)
            .map_err(|err| format!("failed waiting for TTS worker: {err}"))?;
        if !ready.contains("\"ready\": true") && !ready.contains("\"ready\":true") {
            let _ = worker.child.kill();
            return Err("TTS worker failed to initialize".into());
        }
        Ok(worker)
    }

    fn synthesize(&mut self, text: &str, accent: &str, gender: &str, out: &Path) -> Result<(), String> {
        let payload = json!({
            "text": text,
            "accent": accent,
            "gender": gender,
            "out": out.to_string_lossy(),
        });
        writeln!(self.stdin, "{payload}").map_err(|err| err.to_string())?;
        self.stdin.flush().map_err(|err| err.to_string())?;
        let mut line = String::new();
        let read = self.stdout.read_line(&mut line).map_err(|err| err.to_string())?;
        if read == 0 {
            return Err("TTS worker closed stdout".into());
        }
        let response: Value = serde_json::from_str(&line).map_err(|err| err.to_string())?;
        if response["ok"].as_bool() == Some(true) {
            Ok(())
        } else {
            Err(response["error"].as_str().unwrap_or("TTS synthesis failed").into())
        }
    }
}

impl Drop for TtsWorker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn synthesize_blocking(
    text: String,
    accent: &'static str,
    gender: &'static str,
    out: PathBuf,
) -> Result<Vec<u8>, String> {
    if out.is_file() {
        return std::fs::read(&out).map_err(|err| err.to_string());
    }
    let slot = TTS_WORKER.get_or_init(|| Mutex::new(None));
    let mut guard = slot.lock().map_err(|_| "TTS worker lock poisoned".to_string())?;
    if out.is_file() {
        return std::fs::read(&out).map_err(|err| err.to_string());
    }
    for attempt in 0..2 {
        if guard.is_none() {
            *guard = Some(TtsWorker::spawn()?);
        }
        if let Some(worker) = guard.as_mut() {
            match worker.synthesize(&text, accent, gender, &out) {
                Ok(()) => return std::fs::read(&out).map_err(|err| err.to_string()),
                Err(err) => {
                    *guard = None;
                    if attempt == 1 {
                        return Err(err);
                    }
                }
            }
        }
    }
    Err("TTS synthesis unavailable".into())
}

fn warm_tts_worker() {
    let slot = TTS_WORKER.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = slot.lock()
        && guard.is_none()
        && let Ok(worker) = TtsWorker::spawn()
    {
        *guard = Some(worker);
    }
}

#[derive(Default, Deserialize)]
struct TtsStatusQuery { q: Option<String> }

fn tts_metadata(path: &Path) -> Value {
    std::fs::read(path.with_extension("json")).ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or(Value::Null)
}

async fn tts_status(Query(query): Query<TtsStatusQuery>) -> Response {
    let offline = Path::new("data/tts/kokoro-v1.0.int8.onnx").is_file()
        && Path::new("data/tts/voices-v1.0.bin").is_file();
    let text = query.q.as_deref().unwrap_or("").trim();
    let mut voices = Vec::new();
    if !text.is_empty() && text.len() <= 600 {
        for accent in ["us", "uk", "in", "au"] {
            for gender in ["m", "f"] {
                let path = tts_cache_path(accent, gender, text);
                voices.push(json!({"accent":accent,"gender":gender,"cached":path.is_file(),
                    "source":tts_metadata(&path), "offline_fallback":offline && matches!(accent,"us"|"uk")}));
            }
        }
    }
    ([(header::CACHE_CONTROL,"no-store")], Json(json!({
        "available": tts_available(),
        "engine": "edge-tts",
        "offline_accents": if offline { vec!["us", "uk"] } else { vec![] },
        "voices": voices,
    }))).into_response()
}

async fn tts(Query(params): Query<TtsQuery>) -> Response {
    let text = params.q.trim();
    if text.is_empty() || text.len() > 600 {
        return (StatusCode::BAD_REQUEST, "Invalid text").into_response();
    }
    if !tts_available() {
        return (StatusCode::SERVICE_UNAVAILABLE, "TTS runtime is not installed").into_response();
    }
    let accent = normalize_accent(params.accent.as_deref());
    let gender = normalize_gender(params.gender.as_deref());
    let out = tts_cache_path(accent, gender, text);
    let metadata_path = out.clone();
    let owned_text = text.to_string();
    match task::spawn_blocking(move || synthesize_blocking(owned_text, accent, gender, out)).await {
        Ok(Ok(bytes)) => {
            let metadata = tts_metadata(&metadata_path);
            (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "audio/wav"),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
                (header::HeaderName::from_static("x-tts-engine"), metadata["engine"].as_str().unwrap_or("unknown")),
                (header::HeaderName::from_static("x-tts-voice"), metadata["voice"].as_str().unwrap_or("unknown")),
            ],
            bytes,
        )
            .into_response()
        },
        _ => (StatusCode::INTERNAL_SERVER_ERROR, "TTS synthesis failed").into_response(),
    }
}

fn is_valid_media_rel(rel: &str) -> bool {
    let Some((dir, filename)) = rel.split_once('/') else {
        return false;
    };
    if dir.len() != 2 || !dir.bytes().all(|b| b.is_ascii_hexdigit()) {
        return false;
    }
    let Some((hash, ext)) = filename.split_once('.') else {
        return false;
    };
    hash.len() == 64
        && hash.starts_with(dir)
        && hash.bytes().all(|b| b.is_ascii_hexdigit())
        && matches!(ext, "mp3" | "ogg" | "oga" | "wav" | "flac")
}

fn audio_content_type(rel: &str) -> &'static str {
    match rel.rsplit_once('.').map(|(_, e)| e) {
        Some("ogg") | Some("oga") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        _ => "audio/mpeg",
    }
}

fn filter_available_audio(mut entries: Vec<Value>, media_dir: &Path) -> Vec<Value> {
    for entry in &mut entries {
        if let Some(sounds) = entry["sounds"].as_array_mut() {
            for sound in sounds {
                if let Some(file) = sound["local"].as_str().map(str::to_string)
                    && !media_dir.join(&file).is_file()
                {
                    let has_wikimedia = sound["url"]
                        .as_str()
                        .is_some_and(|u| u.starts_with("https://upload.wikimedia.org/"));
                    let obj = sound.as_object_mut().unwrap();
                    obj.remove("local");
                    if has_wikimedia {
                        obj.insert("fetch_local".into(), Value::String(file));
                    }
                }
            }
        }
    }
    entries
}

async fn wikimedia_audio(Query(params): Query<WikimediaQuery>) -> laravel::Result<Response> {
    let word = params.word.trim();
    let local = params.local.trim();
    if word.is_empty() || word.len() > 256 || !is_valid_media_rel(local) {
        return Ok((StatusCode::BAD_REQUEST, "Invalid recording reference").into_response());
    }
    let dest = Path::new("public/media").join(local);
    if dest.is_file() {
        let bytes = std::fs::read(&dest)?;
        return Ok((
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, audio_content_type(local)),
                (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            ],
            bytes,
        )
            .into_response());
    }
    let connection = db::connection("postgres")?;
    let rows = db::query!(
        connection,
        "SELECT s->>'url'
         FROM entries
         CROSS JOIN LATERAL jsonb_array_elements(entry->'sounds') s
         WHERE lower(word) = lower({word}) AND s->>'local' = {local}
         LIMIT 1"
    )
    .select()
    .await?;
    let Some(url) = rows
        .first()
        .and_then(|r| r.try_get::<Option<String>>(0).ok().flatten())
        .filter(|u| u.starts_with("https://upload.wikimedia.org/"))
    else {
        return Ok((StatusCode::NOT_FOUND, "Recording not found").into_response());
    };
    let Ok(resp) = client::get(&url)
        .user_agent("vigDict/0.1 (personal offline dictionary)")
        .ensure_successful()
        .await
    else {
        return Ok((StatusCode::BAD_GATEWAY, "Failed to download Wikimedia recording").into_response());
    };
    let bytes = resp.bytes().to_vec();
    if bytes.is_empty() {
        return Ok((StatusCode::BAD_GATEWAY, "Empty Wikimedia recording").into_response());
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = dest.with_extension("download.tmp");
    std::fs::write(&tmp, &bytes)?;
    let _ = std::fs::rename(&tmp, &dest);
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, audio_content_type(local)),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        ],
        bytes,
    )
        .into_response())
}

fn available_audio(entries: Vec<Value>) -> Json<Vec<Value>> {
    Json(filter_available_audio(entries, Path::new("public/media")))
}

async fn lookup(Query(params): Query<Lookup>) -> laravel::Result<Json<Vec<Value>>> {
    Ok(available_audio(lookup_entries(params.q.trim()).await?))
}

async fn lookup_entries(word: &str) -> laravel::Result<Vec<Value>> {
    if word.is_empty() || word.len() > 2048 {
        return Ok(Vec::new());
    }
    // Preserve the query spelling for words whose capitalisation changes the meaning.
    let key = format!("lookup:v2:{word}");
    if let Ok(Some(entries)) = cache::get::<Vec<Value>>(&key).await {
        return Ok(entries);
    }
    let connection = db::connection("postgres")?;
    let rows = db::query!(connection,
        "SELECT entry::text FROM entries WHERE lower(word) = lower({word}) ORDER BY (word = {word}) DESC, id"
    ).select().await?;
    let mut entries = Vec::with_capacity(rows.len());
    for row in rows {
        let mut entry: Value = serde_json::from_str(&row.try_get::<String>(0)?)?;
        attach_translations(&mut entry);
        entries.push(entry);
    }
    if !entries.is_empty() {
        let _ = cache::put(&key, &entries, Duration::from_secs(300)).await;
    }
    Ok(entries)
}

fn translation_key(text: &str) -> String {
    text.to_lowercase().chars().filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

fn attach_translations(entry: &mut Value) {
    let translations = entry["vi"].as_array().cloned().unwrap_or_default();
    let Some(senses) = entry["senses"].as_array_mut() else { return; };
    let keys: Vec<Vec<String>> = senses.iter().map(|sense| sense["glosses"].as_array().into_iter().flatten()
        .filter_map(Value::as_str).map(translation_key).collect()).collect();
    for (index,sense) in senses.iter_mut().enumerate() {
        if sense["vi_source"].as_str() == Some("sense") { continue; }
        let matched: Vec<Value> = translations.iter().filter(|t| {
            let key = translation_key(t["sense"].as_str().unwrap_or(""));
            !key.is_empty() && keys[index].contains(&key) && keys.iter().filter(|k| k.contains(&key)).count()==1
        }).cloned().collect();
        sense["vi"] = json!(matched);
    }
}

fn prefix_upper_bound(prefix: &str) -> Option<String> {
    let mut chars: Vec<char> = prefix.chars().collect();
    while let Some(ch) = chars.pop() {
        let next = match ch as u32 {
            0xD7FF => Some('\u{E000}'),
            0x10FFFF => None,
            code => char::from_u32(code + 1),
        };
        if let Some(next_char) = next {
            chars.push(next_char);
            return Some(chars.into_iter().collect());
        }
    }
    None
}

async fn suggest(Query(params): Query<Lookup>) -> laravel::Result<Json<Vec<String>>> {
    let prefix = params.q.trim();
    if prefix.is_empty() || prefix.len() > 256 {
        return Ok(Json(Vec::new()));
    }
    let lower = prefix.to_lowercase();
    let key = format!("suggest:v1:{lower}");
    if let Ok(Some(words)) = cache::get::<Vec<String>>(&key).await {
        return Ok(Json(words));
    }
    let connection = db::connection("postgres")?;
    let rows = if let Some(upper) = prefix_upper_bound(&lower) {
        db::query!(
            connection,
            r#"SELECT word FROM (
                   SELECT DISTINCT ON (lower(word) COLLATE "C") word
                   FROM entries
                   WHERE lower(word) COLLATE "C" >= {lower} AND lower(word) COLLATE "C" < {upper}
                   ORDER BY lower(word) COLLATE "C", id
                   LIMIT 250
               ) s
               ORDER BY (lower(word) = {lower}) DESC, length(word), lower(word)
               LIMIT 10"#
        )
        .select()
        .await?
    } else {
        db::query!(
            connection,
            r#"SELECT word FROM (
                   SELECT DISTINCT ON (lower(word) COLLATE "C") word
                   FROM entries
                   WHERE lower(word) COLLATE "C" >= {lower}
                   ORDER BY lower(word) COLLATE "C", id
                   LIMIT 250
               ) s
               ORDER BY (lower(word) = {lower}) DESC, length(word), lower(word)
               LIMIT 10"#
        )
        .select()
        .await?
    };
    let mut words = Vec::with_capacity(rows.len());
    for row in rows {
        words.push(row.try_get::<String>(0)?);
    }
    if !words.is_empty() {
        let _ = cache::put(&key, &words, Duration::from_secs(300)).await;
    }
    Ok(Json(words))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct LptdCue {
    start: f64,
    end: f64,
    text: String,
}

#[derive(Deserialize)]
struct SaveLptdUnit {
    book: i16,
    unit_no: i16,
    title: String,
    topic: Option<String>,
    transcript: String,
    cues: Option<Vec<LptdCue>>,
}

static LPTD_INIT: OnceLock<()> = OnceLock::new();

fn parse_timestamp_secs(raw: &str) -> Option<f64> {
    let clean = raw.trim().replace(',', ".");
    let parts: Vec<&str> = clean.split(':').collect();
    match parts.len() {
        2 => {
            let m: f64 = parts[0].parse().ok()?;
            let s: f64 = parts[1].parse().ok()?;
            Some(m * 60.0 + s)
        }
        3 => {
            let h: f64 = parts[0].parse().ok()?;
            let m: f64 = parts[1].parse().ok()?;
            let s: f64 = parts[2].parse().ok()?;
            Some(h * 3600.0 + m * 60.0 + s)
        }
        _ => None,
    }
}

fn parse_cues_from_text(input: &str) -> Option<(String, Vec<LptdCue>)> {
    let normalized = input.replace("\r\n", "\n");
    if normalized.contains("-->") {
        let mut cues = Vec::new();
        for block in normalized.split("\n\n") {
            let lines: Vec<&str> = block.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
            let Some(ts_idx) = lines.iter().position(|l| l.contains("-->")) else {
                continue;
            };
            let mut times = lines[ts_idx].split("-->");
            let Some(start) = times.next().and_then(parse_timestamp_secs) else {
                continue;
            };
            let Some(end) = times.next().and_then(|s| parse_timestamp_secs(s.split_whitespace().next()?)) else {
                continue;
            };
            let text = lines[ts_idx + 1..].join(" ").trim().to_string();
            if !text.is_empty() && end > start {
                cues.push(LptdCue { start, end, text });
            }
        }
        if !cues.is_empty() {
            let transcript = cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ");
            return Some((transcript, cues));
        }
    }
    let mut lrc_points: Vec<(f64, String)> = Vec::new();
    for line in normalized.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix('[')
            && let Some((ts, text)) = rest.split_once(']')
            && let Some(sec) = parse_timestamp_secs(ts)
        {
            let text = text.trim().to_string();
            if !text.is_empty() {
                lrc_points.push((sec, text));
            }
        }
    }
    if lrc_points.len() >= 2 {
        let mut cues = Vec::with_capacity(lrc_points.len());
        for i in 0..lrc_points.len() {
            let start = lrc_points[i].0;
            let end = lrc_points.get(i + 1).map(|p| p.0).unwrap_or(start + 6.0);
            cues.push(LptdCue {
                start,
                end: if end > start { end } else { start + 4.0 },
                text: lrc_points[i].1.clone(),
            });
        }
        let transcript = cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ");
        return Some((transcript, cues));
    }
    None
}

async fn ensure_lptd_schema() -> laravel::Result<()> {
    if LPTD_INIT.get().is_some() {
        return Ok(());
    }
    let connection = db::connection("postgres")?;
    db::query!(
        connection,
        "CREATE TABLE IF NOT EXISTS lptd_units (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            book smallint NOT NULL CHECK (book BETWEEN 1 AND 4),
            unit_no smallint NOT NULL CHECK (unit_no BETWEEN 1 AND 99),
            title text NOT NULL,
            topic text NOT NULL DEFAULT '',
            transcript text NOT NULL,
            audio_path text,
            cues jsonb NOT NULL DEFAULT '[]'::jsonb,
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (book, unit_no)
        )"
    )
    .statement()
    .await?;

    let count_rows = db::query!(connection, "SELECT count(*) FROM lptd_units").select().await?;
    let existing: i64 = count_rows.first().map(|r| r.try_get::<i64>(0)).transpose()?.unwrap_or(0);
    if existing == 0 {
        let starters: &[(i16, i16, &str, &str, &str)] = &[
            (
                1,
                1,
                "Morning Coffee Routine (Mẫu)",
                "Daily Life",
                "Every morning, Emma wakes up at six thirty and opens her kitchen window. She likes to drink a warm cup of coffee before checking her phone. After breakfast, she packs her notebook and walks to the train station. A quiet morning helps her stay focused throughout the whole workday.",
            ),
            (
                1,
                2,
                "At the Local Market (Mẫu)",
                "Shopping",
                "Tom visits the weekend farmers market every Saturday morning. He usually buys fresh tomatoes, green apples, and a loaf of brown bread. The sellers know him well and often let him taste sweet seasonal fruit. Shopping locally takes a little extra time, but the food always tastes much better.",
            ),
            (
                2,
                1,
                "Learning Through Dictation (Mẫu)",
                "Education",
                "Dictation is one of the fastest ways to train your ear for natural English. When you write down every word you hear, you quickly notice small grammar details like articles and endings. Even ten minutes of careful listening each day can build real confidence. Over a few weeks, fast spoken sentences begin to sound much clearer.",
            ),
            (
                2,
                2,
                "A Delayed Flight (Mẫu)",
                "Travel",
                "Heavy rain forced the airport to delay several evening flights by two hours. Passengers gathered near the departure gate to listen for updated boarding announcements. Instead of getting frustrated, David found a quiet seat and finished reading his novel. When the plane finally took off, the storm had already cleared.",
            ),
            (
                3,
                1,
                "Urban Green Spaces (Mẫu)",
                "Environment",
                "Modern cities are increasingly investing in small neighborhood parks and tree-lined streets. Research shows that even brief walks among trees can lower stress levels and improve concentration. Urban shade also cools concrete sidewalks during hot summer afternoons. As populations grow, accessible green spaces become essential for public health.",
            ),
            (
                3,
                2,
                "The Habit of Deep Reading (Mẫu)",
                "Culture",
                "Constant phone notifications have trained many readers to skim articles rather than absorb them carefully. Setting aside thirty uninterrupted minutes for a printed book restores patience and long-term memory. Readers often discover connections between ideas that quick summaries completely miss. Deep reading remains a quiet advantage in an age of distraction.",
            ),
            (
                4,
                1,
                "How Sleep Consolidates Memory (Mẫu)",
                "Science",
                "Neuroscientists have demonstrated that sleep plays an active role in organizing newly acquired vocabulary. During deep rest, the brain replays electrical patterns formed while studying earlier in the day. Students who review key phrases shortly before bedtime tend to recall them more accurately the following morning. Consistent sleep schedules therefore multiply the value of every study session.",
            ),
            (
                4,
                2,
                "Accents in Global English (Mẫu)",
                "Language",
                "English is spoken across dozens of regions, each with distinct vowel sounds and rhythmic patterns. Exposure to British, American, Indian, and Scottish speakers prepares listeners for real international conversations. Rather than memorizing a single narrow pronunciation, effective communicators train themselves to recognize variation. Broad listening flexibility turns unfamiliar accents from obstacles into strengths.",
            ),
        ];
        for (book, unit_no, title, topic, transcript) in starters {
            let book = *book;
            let unit_no = *unit_no;
            let title = *title;
            let topic = *topic;
            let transcript = *transcript;
            db::query!(
                connection,
                "INSERT INTO lptd_units (book, unit_no, title, topic, transcript)
                 VALUES ({book}, {unit_no}, {title}, {topic}, {transcript})
                 ON CONFLICT (book, unit_no) DO NOTHING"
            )
            .insert()
            .await?;
        }
    }
    let _ = LPTD_INIT.set(());
    Ok(())
}

async fn lptd_list_units() -> laravel::Result<Json<Vec<Value>>> {
    ensure_lptd_schema().await?;
    let connection = db::connection("postgres")?;
    let rows = db::query!(
        connection,
        "SELECT id, book, unit_no, title, topic, audio_path, jsonb_array_length(cues), length(transcript)
         FROM lptd_units
         ORDER BY book, unit_no"
    )
    .select()
    .await?;
    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let audio_path: Option<String> = row.try_get(5)?;
        let valid_audio = audio_path.filter(|p| Path::new("public/media").join(p).is_file());
        items.push(json!({
            "id": row.try_get::<i64>(0)?,
            "book": row.try_get::<i16>(1)?,
            "unit_no": row.try_get::<i16>(2)?,
            "title": row.try_get::<String>(3)?,
            "topic": row.try_get::<String>(4)?,
            "audio_path": valid_audio,
            "cue_count": row.try_get::<i32>(6)?,
            "chars": row.try_get::<i32>(7)?,
        }));
    }
    Ok(Json(items))
}

async fn lptd_get_unit(AxumPath(id): AxumPath<i64>) -> laravel::Result<Response> {
    ensure_lptd_schema().await?;
    let connection = db::connection("postgres")?;
    let rows = db::query!(
        connection,
        "SELECT id, book, unit_no, title, topic, transcript, audio_path, cues::text
         FROM lptd_units
         WHERE id = {id}"
    )
    .select()
    .await?;
    let Some(row) = rows.first() else {
        return Ok((StatusCode::NOT_FOUND, "Unit not found").into_response());
    };
    let audio_path: Option<String> = row.try_get(6)?;
    let valid_audio = audio_path.filter(|p| Path::new("public/media").join(p).is_file());
    let cues: Value = serde_json::from_str(&row.try_get::<String>(7)?)?;
    Ok(Json(json!({
        "id": row.try_get::<i64>(0)?,
        "book": row.try_get::<i16>(1)?,
        "unit_no": row.try_get::<i16>(2)?,
        "title": row.try_get::<String>(3)?,
        "topic": row.try_get::<String>(4)?,
        "transcript": row.try_get::<String>(5)?,
        "audio_path": valid_audio,
        "cues": cues,
    }))
    .into_response())
}

#[derive(Deserialize)]
struct AdminLogin {
    password: String,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_admin_cookie(headers: &HeaderMap) -> Option<String> {
    for val in headers.get_all(header::COOKIE) {
        let Ok(raw) = val.to_str() else { continue };
        for pair in raw.split(';') {
            if let Some((k, v)) = pair.trim().split_once('=')
                && k.trim() == "vigdict_admin"
            {
                let token = v.trim();
                if token.len() == 48 && token.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    return Some(token.to_string());
                }
            }
        }
    }
    None
}

async fn is_admin(headers: &HeaderMap) -> bool {
    let Some(token) = extract_admin_cookie(headers) else {
        return false;
    };
    matches!(cache::get::<bool>(&format!("admin:sess:{token}")).await, Ok(Some(true)))
}

async fn admin_me(headers: HeaderMap) -> Json<Value> {
    Json(json!({ "authenticated": is_admin(&headers).await }))
}

async fn admin_login(Json(payload): Json<AdminLogin>) -> Response {
    let expected = std::env::var("ADMIN_PASSWORD").unwrap_or_default();
    if expected.trim().is_empty() {
        return (StatusCode::SERVICE_UNAVAILABLE, "ADMIN_PASSWORD is not configured in .env").into_response();
    }
    let fail_key = "admin:fail_count";
    let fails = cache::get::<u32>(fail_key).await.ok().flatten().unwrap_or(0);
    if fails >= 8 {
        return (StatusCode::TOO_MANY_REQUESTS, "Quá nhiều lần nhập sai. Thử lại sau 5 phút.").into_response();
    }
    if !constant_time_eq(payload.password.trim().as_bytes(), expected.trim().as_bytes()) {
        let _ = cache::put(fail_key, &(fails + 1), Duration::from_secs(300)).await;
        return (StatusCode::UNAUTHORIZED, "Mật khẩu quản trị không đúng.").into_response();
    }
    let _ = cache::forget(fail_key).await;
    let token = laravel::str::random(48);
    let _ = cache::put(&format!("admin:sess:{token}"), &true, Duration::from_secs(604_800)).await;
    let cookie = format!("vigdict_admin={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800");
    (
        StatusCode::OK,
        [(header::SET_COOKIE, cookie)],
        Json(json!({ "authenticated": true })),
    )
        .into_response()
}

async fn admin_logout(headers: HeaderMap) -> Response {
    if let Some(token) = extract_admin_cookie(&headers) {
        let _ = cache::forget(&format!("admin:sess:{token}")).await;
    }
    (
        StatusCode::OK,
        [(
            header::SET_COOKIE,
            "vigdict_admin=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0",
        )],
        Json(json!({ "authenticated": false })),
    )
        .into_response()
}

async fn lptd_save_unit(headers: HeaderMap, Json(payload): Json<SaveLptdUnit>) -> laravel::Result<Response> {
    if !is_admin(&headers).await {
        return Ok((StatusCode::UNAUTHORIZED, "Admin authentication required").into_response());
    }
    ensure_lptd_schema().await?;
    let title = payload.title.trim();
    let raw_transcript = payload.transcript.trim();
    if !(1..=4).contains(&payload.book)
        || !(1..=99).contains(&payload.unit_no)
        || title.is_empty()
        || title.len() > 200
        || raw_transcript.is_empty()
        || raw_transcript.len() > 40_000
    {
        return Ok((StatusCode::BAD_REQUEST, "Invalid LPTD unit data").into_response());
    }
    let (transcript, cues) = if let Some(explicit_cues) = payload.cues {
        (raw_transcript.to_string(), explicit_cues)
    } else if let Some((parsed_text, parsed_cues)) = parse_cues_from_text(raw_transcript) {
        (parsed_text, parsed_cues)
    } else {
        (raw_transcript.to_string(), Vec::new())
    };
    let topic = payload.topic.unwrap_or_default().trim().to_string();
    let cues_json = serde_json::to_string(&cues)?;
    let book = payload.book;
    let unit_no = payload.unit_no;
    let connection = db::connection("postgres")?;
    let rows = db::query!(
        connection,
        "INSERT INTO lptd_units (book, unit_no, title, topic, transcript, cues)
         VALUES ({book}, {unit_no}, {title}, {topic}, {transcript}, {cues_json}::jsonb)
         ON CONFLICT (book, unit_no) DO UPDATE SET
             title = EXCLUDED.title,
             topic = EXCLUDED.topic,
             transcript = EXCLUDED.transcript,
             cues = EXCLUDED.cues
         RETURNING id"
    )
    .select()
    .await?;
    let id: i64 = rows[0].try_get(0)?;
    Ok((StatusCode::OK, Json(json!({ "id": id, "book": book, "unit_no": unit_no }))).into_response())
}

async fn lptd_upload_audio(
    AxumPath(id): AxumPath<i64>,
    headers: HeaderMap,
    body: Bytes,
) -> laravel::Result<Response> {
    if !is_admin(&headers).await {
        return Ok((StatusCode::UNAUTHORIZED, "Admin authentication required").into_response());
    }
    ensure_lptd_schema().await?;
    if body.is_empty() || body.len() > 25 * 1024 * 1024 {
        return Ok((StatusCode::BAD_REQUEST, "Audio file must be between 1 byte and 25 MB").into_response());
    }
    let ext = match headers
        .get("x-audio-ext")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .as_deref()
    {
        Some("mp3") => "mp3",
        Some("wav") => "wav",
        Some("ogg") | Some("oga") => "ogg",
        Some("m4a") => "m4a",
        _ => match headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("") {
            ct if ct.contains("wav") => "wav",
            ct if ct.contains("ogg") => "ogg",
            ct if ct.contains("mp4") || ct.contains("m4a") => "m4a",
            _ => "mp3",
        },
    };
    let connection = db::connection("postgres")?;
    let rows = db::query!(connection, "SELECT book, unit_no FROM lptd_units WHERE id = {id}")
        .select()
        .await?;
    let Some(row) = rows.first() else {
        return Ok((StatusCode::NOT_FOUND, "Unit not found").into_response());
    };
    let book: i16 = row.try_get(0)?;
    let unit_no: i16 = row.try_get(1)?;
    let rel = format!("lptd/book{book}-unit{unit_no:02}.{ext}");
    let dest = Path::new("public/media").join(&rel);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = dest.with_extension(format!("{ext}.tmp"));
    std::fs::write(&tmp, &body)?;
    std::fs::rename(&tmp, &dest)?;
    db::query!(connection, "UPDATE lptd_units SET audio_path = {rel} WHERE id = {id}")
        .update()
        .await?;
    Ok(Json(json!({ "id": id, "audio_path": rel })).into_response())
}

async fn lptd_delete_unit(headers: HeaderMap, AxumPath(id): AxumPath<i64>) -> laravel::Result<Response> {
    if !is_admin(&headers).await {
        return Ok((StatusCode::UNAUTHORIZED, "Admin authentication required").into_response());
    }
    ensure_lptd_schema().await?;
    let connection = db::connection("postgres")?;
    let rows = db::query!(connection, "DELETE FROM lptd_units WHERE id = {id} RETURNING audio_path")
        .select()
        .await?;
    let Some(row) = rows.first() else {
        return Ok((StatusCode::NOT_FOUND, "Unit not found").into_response());
    };
    if let Some(rel) = row.try_get::<Option<String>>(0)? {
        let _ = std::fs::remove_file(Path::new("public/media").join(rel));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

fn main() -> ExitCode {
    if std::env::args().nth(1).as_deref() == Some("serve") && tts_available() {
        std::thread::spawn(warm_tts_worker);
    }
    Application::configure()
        .with_routing(|routing, _| {
            routing.health("/up").routes(|route| {
                route.get("/", social::home);
                route.get("/og.png", social::image);
                route.get("/lptd", social::listening);
                route.get("/grammar", social::grammar);
                route.get("/admin", || async { Html(include_str!("../public/admin.html")) });
                route.get("/api/admin/me", admin_me);
                route.post("/api/admin/login", admin_login);
                route.post("/api/admin/logout", admin_logout);
                route.get("/api/lookup", lookup);
                route.get("/api/suggest", suggest);
                route.get("/api/search-help", search::help);
                route.get("/api/tts/status", tts_status);
                route.get("/api/tts", tts);
                route.get("/api/wikimedia", wikimedia_audio);
                route.get("/api/lptd/units", lptd_list_units);
                route.post("/api/lptd/units", lptd_save_unit);
                route.get("/api/lptd/units/{id}", lptd_get_unit);
                route.delete("/api/lptd/units/{id}", lptd_delete_unit);
                route.post("/api/lptd/units/{id}/audio", lptd_upload_audio);
            });
        })
        .run()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn translations_are_only_attached_to_one_matching_sense() {
        let mut entry = json!({"senses":[{"glosses":["Financial institution."]},{"glosses":["An edge of a river."]}],
            "vi":[{"word":"ngân hàng","sense":"financial institution"},{"word":"bờ sông","sense":"river bank"}, {"word":"chưa phân loại","sense":""}]});
        attach_translations(&mut entry);
        assert_eq!(entry["senses"][0]["vi"][0]["word"],"ngân hàng");
        assert_eq!(entry["senses"][1]["vi"],json!([]));
        assert_eq!(entry["vi"].as_array().unwrap().len(),3);
        entry["senses"][1]["glosses"]=json!(["Financial institution."]);
        attach_translations(&mut entry);
        assert_eq!(entry["senses"][0]["vi"],json!([]));
    }

    #[test]
    fn keeps_only_existing_local_audio_files() {
        let dir = std::env::temp_dir().join(format!("vigdict-test-{}", std::process::id()));
        let sub = dir.join("ab");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("present.mp3"), b"mp3").unwrap();

        let entries = vec![json!({
            "word": "learn",
            "sounds": [
                {"ipa": "/lɜːn/"},
                {"local": "ab/present.mp3", "tags": ["UK"]},
                {"local": "cd/missing.mp3", "tags": ["US"]}
            ]
        })];

        let filtered = filter_available_audio(entries, &dir);
        let sounds = filtered[0]["sounds"].as_array().unwrap();
        assert_eq!(sounds[0]["ipa"], "/lɜːn/");
        assert_eq!(sounds[1]["local"], "ab/present.mp3");
        assert!(sounds[2].get("local").is_none());
        assert_eq!(sounds[2]["tags"], json!(["US"]));

        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn computes_utf8_prefix_upper_bounds() {
        assert_eq!(prefix_upper_bound("dict").as_deref(), Some("dicu"));
        assert_eq!(prefix_upper_bound("café").as_deref(), Some("cafê"));
        assert_eq!(prefix_upper_bound("\u{D7FF}").as_deref(), Some("\u{E000}"));
        assert_eq!(prefix_upper_bound("a\u{10FFFF}").as_deref(), Some("b"));
        assert_eq!(prefix_upper_bound("\u{10FFFF}"), None);
    }

    #[test]
    fn normalizes_tts_accent_gender_and_cache_path() {
        assert_eq!(normalize_accent(Some("UK")), "uk");
        assert_eq!(normalize_accent(Some("gb")), "uk");
        assert_eq!(normalize_accent(Some("in")), "in");
        assert_eq!(normalize_accent(Some("AU")), "au");
        assert_eq!(normalize_accent(Some("australia")), "au");
        assert_eq!(normalize_accent(Some("en-AU")), "au");
        assert_eq!(normalize_accent(Some("sc")), "us");
        assert_eq!(normalize_accent(Some("us")), "us");
        assert_eq!(normalize_accent(None), "us");
        assert_eq!(normalize_gender(Some("m")), "m");
        assert_eq!(normalize_gender(Some("Nam")), "m");
        assert_eq!(normalize_gender(Some("f")), "f");
        assert_eq!(normalize_gender(None), "f");
        assert_ne!(
            tts_cache_path("us", "f", "Serendipity"),
            tts_cache_path("us", "f", "serendipity")
        );
        assert_ne!(
            tts_cache_path("us", "f", "serendipity"),
            tts_cache_path("us", "m", "serendipity")
        );
        assert_ne!(
            tts_cache_path("uk", "f", "serendipity"),
            tts_cache_path("in", "f", "serendipity")
        );
    }

    #[test]
    fn parses_srt_and_lrc_cues() {
        let srt = "1\n00:00:01,500 --> 00:00:04,250\nHello world.\n\n2\n00:00:04,500 --> 00:00:08,000\nSecond line.\n";
        let (text, cues) = parse_cues_from_text(srt).unwrap();
        assert_eq!(text, "Hello world. Second line.");
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].start, 1.5);
        assert_eq!(cues[0].end, 4.25);

        let lrc = "[00:02.00]First sentence.\n[00:05.50]Second sentence.\n";
        let (lrc_text, lrc_cues) = parse_cues_from_text(lrc).unwrap();
        assert_eq!(lrc_text, "First sentence. Second sentence.");
        assert_eq!(lrc_cues.len(), 2);
        assert_eq!(lrc_cues[0].start, 2.0);
        assert_eq!(lrc_cues[0].end, 5.5);

        assert!(parse_cues_from_text("Just plain text without timestamps.").is_none());
    }

    #[test]
    fn validates_media_rel_and_marks_wikimedia_fetchable() {
        let valid = "48/486d57fcade4f2472f86702b9466c478217ece23721cccc9597f8c0355f405b9.mp3";
        assert!(is_valid_media_rel(valid));
        assert!(!is_valid_media_rel("../etc/passwd"));
        assert!(!is_valid_media_rel("48/short.mp3"));

        let dir = std::env::temp_dir().join(format!("vigdict-wm-{}", std::process::id()));
        let entries = vec![json!({
            "word": "fuck",
            "sounds": [{
                "local": valid,
                "url": "https://upload.wikimedia.org/wikipedia/commons/a/b/test.mp3",
                "tags": ["UK"]
            }]
        })];
        let filtered = filter_available_audio(entries, &dir);
        let s = &filtered[0]["sounds"][0];
        assert!(s.get("local").is_none());
        assert_eq!(s["fetch_local"], valid);
    }

    #[test]
    fn verifies_constant_time_eq_and_admin_cookie_parser() {
        assert!(constant_time_eq(b"secret123", b"secret123"));
        assert!(!constant_time_eq(b"secret123", b"secret124"));
        assert!(!constant_time_eq(b"secret", b"secret123"));

        let token = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4";
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            format!("other=1; vigdict_admin={token}; theme=light").parse().unwrap(),
        );
        assert_eq!(extract_admin_cookie(&headers).as_deref(), Some(token));

        let mut bad = HeaderMap::new();
        bad.insert(header::COOKIE, "vigdict_admin=short_or_invalid!".parse().unwrap());
        assert!(extract_admin_cookie(&bad).is_none());
    }
}
