use crate::lookup_entries;
use ab_glyph::{Font, FontRef, PxScale, ScaleFont, point};
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use laravel::axum::{
    extract::Query,
    http::{StatusCode, header},
    response::{Html, IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::Value;
use std::io::Cursor;

const SCALE: u32 = 2;
const WIDTH: u32 = 1200 * SCALE;
const HEIGHT: u32 = 630 * SCALE;
const WHITE: [u8; 3] = [255, 255, 255];

#[derive(Default, Deserialize)]
pub struct ShareQuery {
    q: Option<String>,
    page: Option<String>,
}

#[derive(Clone, Copy)]
enum PreviewKind {
    Home,
    Grammar,
    Listening,
    Word,
}

struct Preview {
    kind: PreviewKind,
    part_of_speech: String,
    title: String,
    heading: String,
    description: String,
    ipa: String,
    category: String,
    canonical: String,
    image: String,
}

fn origin() -> String {
    std::env::var("APP_URL")
        .unwrap_or_else(|_| "https://vigdict.com".into())
        .trim_end_matches('/')
        .to_owned()
}

fn query_string(key: &str, value: &str) -> String {
    url::form_urlencoded::Serializer::new(String::new())
        .append_pair(key, value)
        .finish()
}

fn excerpt(text: &str, limit: usize) -> String {
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= limit {
        clean
    } else {
        clean
            .chars()
            .take(limit.saturating_sub(1))
            .chain(['…'])
            .collect()
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn page_preview(page: &str) -> Preview {
    let (kind, path, heading, description, category) = match page {
        "grammar" => (
            PreviewKind::Grammar,
            "/grammar",
            "Học ngữ pháp tiếng Anh",
            "16 bài ngữ pháp với giải thích tiếng Việt, ví dụ có dịch nghĩa và 48 câu luyện tập kèm giải thích đáp án.",
            "NGỮ PHÁP",
        ),
        "lptd" => (
            PreviewKind::Listening,
            "/lptd",
            "Luyện nghe từng câu",
            "160 bài Listening Practice Through Dictation. Nghe bản thu gốc, chép chính tả, xem bài đọc và tra từ ngay trong bài.",
            "LUYỆN NGHE",
        ),
        _ => (
            PreviewKind::Home,
            "/",
            "Học tiếng Anh cùng vigDict",
            "Tra từ và phát âm, luyện nghe với 160 bài LPTD, học 16 chủ điểm ngữ pháp có bài tập. Lưu từ và theo dõi tiến độ của bạn.",
            "TỪ ĐIỂN · LUYỆN NGHE · NGỮ PHÁP",
        ),
    };
    Preview {
        kind,
        part_of_speech: String::new(),
        title: format!("{heading} · vigDict"),
        heading: heading.into(),
        description: description.into(),
        ipa: String::new(),
        category: category.into(),
        canonical: format!("{}{path}", origin()),
        image: format!("{}/og.png?v=3&{}", origin(), query_string("page", page)),
    }
}

fn word_preview(word: &str, entries: &[Value]) -> Preview {
    let entry = entries.iter().find(|entry| {
        entry["senses"]
            .as_array()
            .is_some_and(|senses| !senses.is_empty())
    });
    let definition = entry
        .and_then(|entry| entry["senses"][0]["vi"].as_array())
        .and_then(|translations| translations.first())
        .and_then(|translation| translation["word"].as_str())
        .or_else(|| entry.and_then(|entry| entry["senses"][0]["glosses"][0].as_str()));
    let description = definition
        .map(|definition| excerpt(definition, 230))
        .unwrap_or_else(|| "Tra nghĩa, phiên âm và cách dùng của từ này trên vigDict.".into());
    let ipa = entry
        .and_then(|entry| entry["sounds"].as_array())
        .and_then(|sounds| sounds.iter().find_map(|sound| sound["ipa"].as_str()))
        .map(|ipa| excerpt(ipa, 100))
        .unwrap_or_default();
    let query = query_string("q", word);
    let part_of_speech = match entry.and_then(|entry| entry["pos"].as_str()) {
        Some("noun") => "Danh từ",
        Some("verb") => "Động từ",
        Some("adj") => "Tính từ",
        Some("adv") => "Trạng từ",
        Some("name") => "Tên riêng",
        Some("phrase") => "Cụm từ",
        Some("prep") => "Giới từ",
        Some("pron") => "Đại từ",
        Some(other) => other,
        None => "",
    };
    Preview {
        kind: PreviewKind::Word,
        part_of_speech: part_of_speech.to_owned(),
        title: format!("{} · Nghĩa và phát âm · vigDict", excerpt(word, 100)),
        heading: excerpt(word, 140),
        description,
        ipa,
        category: "TỪ ĐIỂN TIẾNG ANH".into(),
        canonical: format!("{}/?{query}", origin()),
        image: format!("{}/og.png?v=3&{query}", origin()),
    }
}

fn html_page(template: &str, preview: &Preview) -> Response {
    let title = escape(&preview.title);
    let description = escape(&preview.description);
    let canonical = escape(&preview.canonical);
    let image = escape(&preview.image);
    let tags = format!(
        r#"<meta name="description" content="{description}">
<link rel="canonical" href="{canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="vigDict">
<meta property="og:locale" content="vi_VN">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{description}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{image}">
<meta property="og:image:secure_url" content="{image}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="2400">
<meta property="og:image:height" content="1260">
<meta property="og:image:alt" content="{title}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{description}">
<meta name="twitter:image" content="{image}">"#
    );
    let mut html = template.replace("<!-- SOCIAL_META -->", &tags);
    if let (Some(start), Some(end)) = (html.find("<title>"), html.find("</title>")) {
        html.replace_range(start + 7..end, &title);
    }
    (
        [(header::CACHE_CONTROL, "public, max-age=0, must-revalidate")],
        Html(html),
    )
        .into_response()
}

pub async fn home(Query(query): Query<ShareQuery>) -> laravel::Result<Response> {
    let word = query.q.as_deref().unwrap_or("").trim();
    if word.len() > 2048 {
        return Ok((StatusCode::BAD_REQUEST, "Word is too long").into_response());
    }
    let preview = if word.is_empty() {
        page_preview("home")
    } else {
        word_preview(word, &lookup_entries(word).await?)
    };
    Ok(html_page(include_str!("../public/index.html"), &preview))
}

pub async fn grammar() -> Response {
    html_page(
        include_str!("../public/grammar.html"),
        &page_preview("grammar"),
    )
}

pub async fn listening() -> Response {
    html_page(include_str!("../public/lptd.html"), &page_preview("lptd"))
}

fn text_width(font: &FontRef<'_>, text: &str, size: f32) -> f32 {
    let scaled = font.as_scaled(size);
    let mut width = 0.0;
    let mut previous = None;
    for character in text.chars() {
        let id = scaled.glyph_id(character);
        if let Some(previous) = previous {
            width += scaled.kern(previous, id);
        }
        width += scaled.h_advance(id);
        previous = Some(id);
    }
    width
}

fn text_lines(font: &FontRef<'_>, text: &str, size: f32, width: f32, count: usize) -> Vec<String> {
    let mut lines = vec![String::new()];
    let mut truncated = false;
    for word in text.split_whitespace() {
        let last = lines.last_mut().unwrap();
        let proposed = if last.is_empty() {
            word.into()
        } else {
            format!("{last} {word}")
        };
        if text_width(font, &proposed, size) <= width {
            *last = proposed;
            continue;
        }
        if !last.is_empty() {
            if lines.len() == count {
                truncated = true;
                break;
            }
            lines.push(String::new());
        }
        for character in word.chars() {
            let last = lines.last_mut().unwrap();
            let proposed = format!("{last}{character}");
            if text_width(font, &proposed, size) > width {
                if lines.len() == count {
                    truncated = true;
                    break;
                }
                lines.push(String::new());
            }
            lines.last_mut().unwrap().push(character);
        }
        if truncated {
            break;
        }
    }
    if truncated {
        let last = lines.last_mut().unwrap();
        while text_width(font, &format!("{last}…"), size) > width && !last.is_empty() {
            last.pop();
        }
        last.push('…');
    }
    lines
}

fn draw_text(
    canvas: &mut RgbImage,
    font: &FontRef<'_>,
    text: &str,
    size: f32,
    x: f32,
    y: f32,
    color: [u8; 3],
) {
    let size = size * SCALE as f32;
    let x = x * SCALE as f32;
    let y = y * SCALE as f32;
    let scaled = font.as_scaled(PxScale::from(size));
    let mut pen = x;
    let mut previous = None;
    for character in text.chars() {
        let id = scaled.glyph_id(character);
        if let Some(previous) = previous {
            pen += scaled.kern(previous, id);
        }
        let glyph = id.with_scale_and_position(size, point(pen, y + scaled.ascent()));
        if let Some(outlined) = font.outline_glyph(glyph) {
            let bounds = outlined.px_bounds();
            outlined.draw(|gx, gy, coverage| {
                let px = bounds.min.x as i32 + gx as i32;
                let py = bounds.min.y as i32 + gy as i32;
                if px >= 0 && py >= 0 && px < canvas.width() as i32 && py < canvas.height() as i32 {
                    let pixel = canvas.get_pixel_mut(px as u32, py as u32);
                    for (channel, component) in color.iter().enumerate() {
                        pixel[channel] = (pixel[channel] as f32 * (1.0 - coverage)
                            + *component as f32 * coverage)
                            as u8;
                    }
                }
            });
        }
        pen += scaled.h_advance(id);
        previous = Some(id);
    }
}

fn rounded_rect(canvas: &mut RgbImage, rect: (u32, u32, u32, u32), radius: u32, color: [u8; 3]) {
    let (x, y, width, height) = rect;
    let (x, y, width, height, radius) = (
        x * SCALE,
        y * SCALE,
        width * SCALE,
        height * SCALE,
        radius * SCALE,
    );
    for py in y..(y + height).min(canvas.height()) {
        for px in x..(x + width).min(canvas.width()) {
            let dx = (x + radius)
                .saturating_sub(px)
                .max(px.saturating_sub(x + width - radius - 1));
            let dy = (y + radius)
                .saturating_sub(py)
                .max(py.saturating_sub(y + height - radius - 1));
            if dx * dx + dy * dy <= radius * radius {
                canvas.put_pixel(px, py, Rgb(color));
            }
        }
    }
}

fn render_brand(
    preview: &Preview,
    regular: &FontRef<'_>,
    bold: &FontRef<'_>,
) -> image::ImageResult<RgbImage> {
    let artwork = image::load_from_memory(include_bytes!("../public/og/brand-art-v3.png"))?;
    let mut canvas = artwork
        .resize_exact(WIDTH, HEIGHT, image::imageops::FilterType::Lanczos3)
        .to_rgb8();
    let mint = [111, 234, 210];
    let soft_white = [200, 218, 225];
    draw_text(&mut canvas, bold, "vigDict", 44.0, 64.0, 44.0, WHITE);
    draw_text(
        &mut canvas,
        regular,
        &preview.category,
        16.0,
        66.0,
        123.0,
        mint,
    );
    let heading_size = match preview.kind {
        PreviewKind::Home => 64.0,
        _ => 58.0,
    };
    let heading_lines = match preview.kind {
        PreviewKind::Home => vec!["Học tiếng Anh".to_owned(), "cùng vigDict.".to_owned()],
        _ => text_lines(bold, &preview.heading, heading_size, 540.0, 2),
    };
    for (index, line) in heading_lines.iter().enumerate() {
        draw_text(
            &mut canvas,
            bold,
            line,
            heading_size,
            60.0,
            195.0 + index as f32 * 79.0,
            WHITE,
        );
    }
    let description = match preview.kind {
        PreviewKind::Grammar => [
            "Giải thích tiếng Việt, ví dụ song ngữ.",
            "Luyện tập với đáp án chi tiết.",
        ],
        PreviewKind::Listening => [
            "Nghe từng câu, luyện chép chính tả.",
            "Tra từ ngay trong bài đọc.",
        ],
        _ => [
            "Tra nghĩa và nghe phát âm.",
            "Luyện nghe, học ngữ pháp mỗi ngày.",
        ],
    };
    for (index, line) in description.iter().enumerate() {
        draw_text(
            &mut canvas,
            regular,
            line,
            23.0,
            64.0,
            385.0 + index as f32 * 36.0,
            soft_white,
        );
    }
    rounded_rect(&mut canvas, (64, 514, 46, 3), 1, mint);
    draw_text(&mut canvas, bold, "vigdict.com", 23.0, 64.0, 548.0, WHITE);
    Ok(canvas)
}

fn render_word(preview: &Preview, regular: &FontRef<'_>, bold: &FontRef<'_>) -> RgbImage {
    let serif = FontRef::try_from_slice(include_bytes!("../public/fonts/NotoSerif-Regular.ttf"))
        .expect("bundled Noto Serif font");
    let palettes = [
        ([16, 66, 74], [13, 104, 107], [215, 238, 234]),
        ([31, 48, 83], [36, 82, 155], [221, 230, 247]),
        ([68, 44, 76], [123, 66, 119], [239, 222, 239]),
        ([69, 58, 37], [116, 88, 31], [238, 232, 212]),
    ];
    let index = preview.heading.bytes().fold(0_u32, |hash, byte| {
        hash.wrapping_mul(31).wrapping_add(byte as u32)
    }) as usize
        % palettes.len();
    let (background, accent, tint) = palettes[index];
    let ink = [27, 39, 50];
    let muted = [84, 99, 110];
    let mut canvas = RgbImage::from_pixel(WIDTH, HEIGHT, Rgb(background));
    draw_text(&mut canvas, bold, "vigDict", 39.0, 54.0, 38.0, WHITE);
    draw_text(
        &mut canvas,
        regular,
        "TỪ ĐIỂN TIẾNG ANH",
        18.0,
        912.0,
        55.0,
        tint,
    );
    rounded_rect(&mut canvas, (40, 130, 1120, 448), 18, [254, 253, 249]);
    draw_text(
        &mut canvas,
        bold,
        &preview.part_of_speech,
        17.0,
        78.0,
        153.0,
        accent,
    );
    let length = preview.heading.chars().count();
    let mut size = if length <= 12 {
        112.0
    } else if length <= 24 {
        82.0
    } else {
        62.0
    };
    let minimum_size = if preview.heading.split_whitespace().count() == 1 {
        36.0
    } else {
        62.0
    };
    while text_width(&serif, &preview.heading, size) > 1040.0 && size > minimum_size {
        size -= 2.0;
    }
    let lines = text_lines(&serif, &preview.heading, size, 1040.0, 2);
    for (index, line) in lines.iter().enumerate() {
        draw_text(
            &mut canvas,
            &serif,
            line,
            size,
            74.0,
            183.0 + index as f32 * (size + 8.0),
            ink,
        );
    }
    let mut top = 190.0 + lines.len() as f32 * (size + 8.0);
    if !preview.ipa.is_empty() {
        let ipa = text_lines(regular, &preview.ipa, 29.0, 1038.0, 1);
        draw_text(&mut canvas, regular, &ipa[0], 29.0, 80.0, top, accent);
        top += 49.0;
    }
    rounded_rect(&mut canvas, (80, (top + 4.0) as u32, 68, 3), 1, accent);
    top += 26.0;
    for (index, line) in text_lines(regular, &preview.description, 29.0, 1038.0, 3)
        .iter()
        .enumerate()
    {
        draw_text(
            &mut canvas,
            regular,
            line,
            29.0,
            80.0,
            top + index as f32 * 39.0,
            muted,
        );
    }
    draw_text(
        &mut canvas,
        regular,
        "Nguồn Wiktionary · CC BY-SA 4.0",
        14.0,
        54.0,
        600.0,
        tint,
    );
    draw_text(&mut canvas, bold, "vigdict.com", 19.0, 1020.0, 594.0, WHITE);
    canvas
}

fn render_image(preview: &Preview) -> image::ImageResult<Vec<u8>> {
    let regular = FontRef::try_from_slice(include_bytes!("../public/fonts/NotoSans-Regular.ttf"))
        .expect("bundled Noto Sans font");
    let bold = FontRef::try_from_slice(include_bytes!("../public/fonts/NotoSans-Bold.ttf"))
        .expect("bundled Noto Sans Bold font");
    let canvas = match preview.kind {
        PreviewKind::Word => render_word(preview, &regular, &bold),
        _ => render_brand(preview, &regular, &bold)?,
    };
    let mut output = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(canvas).write_to(&mut output, ImageFormat::Png)?;
    Ok(output.into_inner())
}

pub async fn image(Query(query): Query<ShareQuery>) -> laravel::Result<Response> {
    let word = query.q.as_deref().unwrap_or("").trim();
    if word.len() > 2048 {
        return Ok((StatusCode::BAD_REQUEST, "Word is too long").into_response());
    }
    let key = format!(
        "social-image:v3:{}:{}",
        query.page.as_deref().unwrap_or("home"),
        word
    );
    if let Ok(Some(bytes)) = laravel::cache::get::<Vec<u8>>(&key).await {
        return Ok(image_response(bytes));
    }
    let preview = if word.is_empty() {
        page_preview(query.page.as_deref().unwrap_or("home"))
    } else {
        word_preview(word, &lookup_entries(word).await?)
    };
    let bytes = laravel::task::spawn_blocking(move || render_image(&preview)).await??;
    let _ = laravel::cache::put(&key, &bytes, std::time::Duration::from_secs(3600)).await;
    Ok(image_response(bytes))
}

fn image_response(bytes: Vec<u8>) -> Response {
    (
        [
            (header::CONTENT_TYPE, "image/png"),
            (header::CACHE_CONTROL, "public, max-age=3600"),
        ],
        bytes,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn word_meta_is_escaped_and_preserves_case_and_query_characters() {
        let word = "A&B \"word\" <test>";
        let preview = word_preview(
            word,
            &[json!({
                "senses":[{"glosses":["a <definition> & text"]}],
                "sounds":[{"ipa":"/tɛst/"}]
            })],
        );
        assert!(preview.canonical.contains("q=A%26B"));
        assert_eq!(preview.ipa, "/tɛst/");
        assert!(escape(&preview.title).contains("&lt;test&gt;"));
        assert_eq!(preview.description, "a <definition> & text");
        assert!(!escape(&preview.description).contains("<definition>"));
    }

    #[test]
    fn image_handles_vietnamese_ipa_and_long_unbroken_words() {
        let entries = [json!({
            "senses":[{"glosses":["definition"],"vi":[{"word":"lời giải thích tiếng Việt"}]}], "sounds":[{"ipa":"/ˌɪntəˈnæʃənəl/"}]})];
        let preview = word_preview(&"a".repeat(180), &entries);
        let png = render_image(&preview).unwrap();
        let image = image::load_from_memory(&png).unwrap();
        assert_eq!((image.width(), image.height()), (2400, 1260));
        assert!(preview.description.contains("tiếng Việt"));
    }
}
