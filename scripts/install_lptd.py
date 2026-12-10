# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]>=3.2,<4", "python-dotenv>=1,<2", "pypdf>=5,<6"]
# ///
"""Download and install official Compass Publishing LPTD Book 1-4 MP3s and transcripts."""
import os
import re
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / "data" / "lptd"
MEDIA_LPTD = ROOT / "public" / "media" / "lptd"

THEMES = {
    "Nature and the Environment",
    "Science and Technology",
    "Art and Culture",
    "Leisure and Entertainment",
    "School and Family",
    "People and Work",
    "Sports and Health",
    "Travel and Transport",
}
UNIT_RE = re.compile(r"^Unit\s+(\d{1,2})\s+(.+)$")
SPEAKER_RE = re.compile(r"^(?:[WMBG][12]?)\s*:\s+")


def fetch_if_needed(url: str, dest: Path, min_bytes: int):
    if dest.is_file() and dest.stat().st_size >= min_bytes:
        return
    print(f"Downloading {dest.name}...", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "vigDict/0.1"})
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                shutil.copyfileobj(resp, tmp, length=1024 * 1024)
            tmp.close()
            if tmp_path.stat().st_size < min_bytes:
                raise ValueError(f"Incomplete download for {dest.name}")
            tmp_path.replace(dest)
        finally:
            tmp.close()
            tmp_path.unlink(missing_ok=True)


def parse_book_pdf(pdf_path: Path) -> dict[int, dict]:
    reader = PdfReader(str(pdf_path))
    lines: list[str] = []
    for page in reader.pages:
        for raw in page.extract_text().splitlines():
            s = raw.strip()
            if not s or s in ("Tr", "anscripts", "Transcripts") or re.fullmatch(r"\d{1,2}", s):
                continue
            lines.append(s)

    units: dict[int, dict] = {}
    current_topic = ""
    current_no: int | None = None
    current_title = ""
    current_lines: list[str] = []

    def flush():
        if current_no is None:
            return
        turns: list[str] = []
        for l in current_lines:
            if not turns or SPEAKER_RE.match(l):
                turns.append(l)
            else:
                turns[-1] = turns[-1].rstrip() + " " + l
        cleaned_turns = [
            re.sub(r"([a-z])([.!?])([A-Z][a-z])", r"\1\2 \3", re.sub(r"\s+", " ", t)).strip()
            for t in turns
            if t.strip()
        ]
        units[current_no] = {
            "title": current_title,
            "topic": current_topic,
            "transcript": "\n".join(cleaned_turns),
        }

    for line in lines:
        if line in THEMES:
            flush()
            current_no = None
            current_lines = []
            current_topic = line
            continue
        m = UNIT_RE.match(line)
        if m:
            flush()
            current_no = int(m.group(1))
            current_title = m.group(2).strip()
            current_lines = []
            continue
        if current_no is not None:
            current_lines.append(line)
    flush()

    if set(units.keys()) != set(range(1, 41)):
        missing = sorted(set(range(1, 41)) - set(units.keys()))
        raise ValueError(f"{pdf_path.name}: expected 40 units, missing {missing}")
    return units


def extract_book_mp3s(zip_path: Path, book: int) -> dict[int, str]:
    MEDIA_LPTD.mkdir(parents=True, exist_ok=True)
    audio_map: dict[int, str] = {}
    with zipfile.ZipFile(zip_path) as zf:
        mp3_members = [m for m in zf.infolist() if not m.is_dir() and m.filename.lower().endswith(".mp3")]
        matched: dict[int, zipfile.ZipInfo] = {}
        for info in sorted(mp3_members, key=lambda x: x.filename):
            stem = Path(info.filename).stem
            nums = [int(n) for n in re.findall(r"\d+", stem)]
            # Pick the last number in 1..40 (e.g., "LPTD1_Unit01" -> 1, "01 Track 1" -> 1)
            candidates = [n for n in nums if 1 <= n <= 40]
            if candidates:
                unit_no = candidates[-1]
                matched.setdefault(unit_no, info)
        if len(matched) != 40 and len(mp3_members) == 40:
            matched = {idx + 1: info for idx, info in enumerate(sorted(mp3_members, key=lambda x: x.filename))}
        for unit_no, info in sorted(matched.items()):
            rel = f"lptd/book{book}-unit{unit_no:02d}.mp3"
            dest = ROOT / "public" / "media" / rel
            if not dest.is_file() or dest.stat().st_size != info.file_size:
                with zf.open(info) as src, tempfile.NamedTemporaryFile(dir=MEDIA_LPTD, delete=False) as tmp:
                    tmp_path = Path(tmp.name)
                    try:
                        shutil.copyfileobj(src, tmp)
                        tmp.close()
                        tmp_path.replace(dest)
                    finally:
                        tmp.close()
                        tmp_path.unlink(missing_ok=True)
            audio_map[unit_no] = rel
    return audio_map


def main():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    load_dotenv(ROOT / ".env")

    all_rows = []
    for book in range(1, 5):
        pdf_url = f"http://i.wjcompass.com/userfiles/downloads/Listening_Practice_Through_Dictation_{book}_Transcripts.pdf"
        ak_url = f"http://i.wjcompass.com/userfiles/downloads/Listening_Practice_Through_Dictation_{book}_Answer_Key.pdf"
        zip_url = f"http://contents.compasspub.com/mp3/ListeningPracticeThroughDictation_{book}.zip"
        pdf_path = CACHE_DIR / f"book{book}_transcripts.pdf"
        ak_path = CACHE_DIR / f"book{book}_answer_key.pdf"
        zip_path = CACHE_DIR / f"book{book}_mp3.zip"

        fetch_if_needed(pdf_url, pdf_path, 40_000)
        fetch_if_needed(ak_url, ak_path, 30_000)
        fetch_if_needed(zip_url, zip_path, 10_000_000)

        docs_dir = MEDIA_LPTD / "docs"
        docs_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(pdf_path, docs_dir / f"book{book}-transcripts.pdf")
        shutil.copy2(ak_path, docs_dir / f"book{book}-answer-key.pdf")

        units = parse_book_pdf(pdf_path)
        audios = extract_book_mp3s(zip_path, book)
        print(f"Book {book}: parsed {len(units)} transcripts, extracted {len(audios)} MP3 tracks.", flush=True)
        for unit_no in range(1, 41):
            u = units[unit_no]
            all_rows.append((book, unit_no, u["title"], u["topic"], u["transcript"], audios.get(unit_no)))

    with psycopg.connect(os.environ["DATABASE_URL"]) as db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS lptd_units (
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
            )"""
        )
        db.execute("DELETE FROM lptd_units WHERE title LIKE '%(Mẫu)%'")
        for book, unit_no, title, topic, transcript, audio_path in all_rows:
            db.execute(
                """INSERT INTO lptd_units (book, unit_no, title, topic, transcript, audio_path)
                   VALUES (%s, %s, %s, %s, %s, %s)
                   ON CONFLICT (book, unit_no) DO UPDATE SET
                       title = EXCLUDED.title,
                       topic = EXCLUDED.topic,
                       transcript = EXCLUDED.transcript,
                       audio_path = COALESCE(EXCLUDED.audio_path, lptd_units.audio_path)""",
                (book, unit_no, title, topic, transcript, audio_path),
            )
    print(f"Installed {len(all_rows)} official LPTD units across Books 1-4.", flush=True)


if __name__ == "__main__":
    main()
