# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]>=3.2,<4", "python-dotenv>=1,<2"]
# ///
"""Bulk-import local LPTD audio (.mp3/.wav/.ogg/.m4a) and transcripts (.txt/.srt/.lrc) into vigDict."""
import argparse
import json
import os
import re
import shutil
from pathlib import Path

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
MEDIA_LPTD = ROOT / "public" / "media" / "lptd"
AUDIO_EXTS = {".mp3", ".wav", ".ogg", ".oga", ".m4a"}
TEXT_EXTS = {".srt", ".lrc", ".txt"}


def parse_ts(raw: str) -> float | None:
    parts = raw.strip().replace(",", ".").split(":")
    try:
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
    except ValueError:
        return None
    return None


def parse_transcript(text: str) -> tuple[str, list[dict]]:
    norm = text.replace("\r\n", "\n").strip()
    if "-->" in norm:
        cues = []
        for block in norm.split("\n\n"):
            lines = [l.strip() for l in block.splitlines() if l.strip()]
            idx = next((i for i, l in enumerate(lines) if "-->" in l), None)
            if idx is None:
                continue
            left, right = lines[idx].split("-->", 1)
            start = parse_ts(left)
            end = parse_ts(right.split()[0])
            body = " ".join(lines[idx + 1 :]).strip()
            if start is not None and end is not None and end > start and body:
                cues.append({"start": start, "end": end, "text": body})
        if cues:
            return " ".join(c["text"] for c in cues), cues
    lrc = []
    for line in norm.splitlines():
        m = re.match(r"^\[([0-9:.]+)\]\s*(.+)$", line.strip())
        if m:
            sec = parse_ts(m.group(1))
            if sec is not None:
                lrc.append((sec, m.group(2).strip()))
    if len(lrc) >= 2:
        cues = []
        for i, (start, body) in enumerate(lrc):
            end = lrc[i + 1][0] if i + 1 < len(lrc) else start + 6.0
            cues.append({"start": start, "end": end if end > start else start + 4.0, "text": body})
        return " ".join(c["text"] for c in cues), cues
    return norm, []


def extract_unit_number(stem: str) -> int | None:
    m = re.search(r"(?:unit|track|lesson|u|t)?\s*0*(\d{1,2})(?:\b|[^0-9])", stem, re.IGNORECASE)
    if m:
        val = int(m.group(1))
        if 1 <= val <= 99:
            return val
    return None


def clean_title(stem: str, unit_no: int) -> str:
    cleaned = re.sub(r"^(?:lptd\s*\d*\s*[-_.]?\s*)?(?:unit|track|lesson)?\s*0*\d{1,2}\s*[-_.]?\s*", "", stem, flags=re.IGNORECASE)
    cleaned = cleaned.replace("_", " ").strip()
    return cleaned or f"Unit {unit_no:02d}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Folder containing LPTD audio and/or transcript files")
    parser.add_argument("--book", type=int, choices=[1, 2, 3, 4], required=True, help="LPTD Book number (1-4)")
    args = parser.parse_args()
    if not args.folder.is_dir():
        raise SystemExit(f"Folder not found: {args.folder}")

    load_dotenv(ROOT / ".env")
    MEDIA_LPTD.mkdir(parents=True, exist_ok=True)

    by_unit: dict[int, dict] = {}
    for file in sorted(args.folder.rglob("*")):
        if not file.is_file():
            continue
        ext = file.suffix.lower()
        if ext not in AUDIO_EXTS and ext not in TEXT_EXTS:
            continue
        unit_no = extract_unit_number(file.stem)
        if unit_no is None:
            continue
        slot = by_unit.setdefault(unit_no, {"title": clean_title(file.stem, unit_no)})
        if ext in AUDIO_EXTS and "audio" not in slot:
            slot["audio"] = file
        elif ext in TEXT_EXTS:
            # Prefer .srt > .lrc > .txt
            rank = {".srt": 0, ".lrc": 1, ".txt": 2}[ext]
            if "text_rank" not in slot or rank < slot["text_rank"]:
                slot["text"] = file
                slot["text_rank"] = rank
                slot["title"] = clean_title(file.stem, unit_no)

    if not by_unit:
        raise SystemExit("No numbered unit audio or transcript files found.")

    imported = 0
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
        for unit_no, item in sorted(by_unit.items()):
            audio_rel = None
            if "audio" in item:
                src: Path = item["audio"]
                ext = src.suffix.lower().lstrip(".")
                audio_rel = f"lptd/book{args.book}-unit{unit_no:02d}.{ext}"
                shutil.copy2(src, ROOT / "public" / "media" / audio_rel)
            if "text" in item:
                raw_text = item["text"].read_text(encoding="utf-8", errors="replace")
                transcript, cues = parse_transcript(raw_text)
            else:
                transcript, cues = f"(Chưa có transcript cho Book {args.book} Unit {unit_no:02d} — bấm Sửa để dán văn bản.)", []
            db.execute(
                """INSERT INTO lptd_units (book, unit_no, title, transcript, audio_path, cues)
                   VALUES (%s, %s, %s, %s, %s, %s::jsonb)
                   ON CONFLICT (book, unit_no) DO UPDATE SET
                       title = EXCLUDED.title,
                       transcript = EXCLUDED.transcript,
                       audio_path = COALESCE(EXCLUDED.audio_path, lptd_units.audio_path),
                       cues = EXCLUDED.cues""",
                (args.book, unit_no, item["title"], transcript, audio_rel, json.dumps(cues, ensure_ascii=False)),
            )
            imported += 1
    print(f"Imported {imported} LPTD Book {args.book} units.")


if __name__ == "__main__":
    main()
