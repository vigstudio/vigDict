# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]>=3.2,<4", "python-dotenv>=1,<2"]
# ///
"""Load an English Wiktextract JSONL snapshot into PostgreSQL atomically."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import unquote, urlsplit

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]


def compact(entry):
    sounds = []
    for sound in entry.get("sounds", []):
        item = {k: sound[k] for k in ("ipa", "tags", "note", "audio") if sound.get(k)}
        url = sound.get("mp3_url") or sound.get("ogg_url")
        if url and urlsplit(url).hostname == "upload.wikimedia.org":
            filename = unquote(urlsplit(url).path.rsplit("/", 1)[-1])
            ext = Path(filename).suffix.lower()
            if ext in (".ogg", ".oga", ".mp3", ".wav", ".flac"):
                digest = hashlib.sha256(filename.encode()).hexdigest()
                item.update(url=url, local=f"{digest[:2]}/{digest}{ext}")
        if "ipa" in item or "local" in item:
            sounds.append(item)
    senses = []
    for sense in entry.get("senses", []):
        if not sense.get("glosses"):
            continue
        examples = [example["text"] for example in sense.get("examples", []) if example.get("text")]
        senses.append({"glosses": sense["glosses"], "examples": examples, "tags": sense.get("tags", [])})
    return {
        "word": entry["word"], "pos": entry.get("pos"), "senses": senses, "sounds": sounds,
        "vi": [{"word": t["word"], "sense": t.get("sense", "")} for t in entry.get("translations", [])
               if t.get("code", t.get("lang_code")) == "vi" and t.get("word")],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    load_dotenv(ROOT / ".env")
    opener = gzip.open if args.snapshot.suffix == ".gz" else open
    with psycopg.connect(os.environ["DATABASE_URL"]) as db, opener(args.snapshot, "rb") as source:
        db.execute("SELECT pg_advisory_xact_lock(793062101)")
        db.execute("CREATE TABLE incoming_entries (id bigint GENERATED ALWAYS AS IDENTITY, word text NOT NULL, entry jsonb NOT NULL)")
        count = 0
        with db.cursor().copy("COPY incoming_entries (word, entry) FROM STDIN") as writer:
            for line in source:
                entry = json.loads(line)
                if entry.get("lang_code") != "en":
                    continue
                payload = compact(entry)
                writer.write_row((payload["word"], json.dumps(payload, ensure_ascii=False)))
                count += 1
        if not count:
            raise ValueError("Snapshot contains no English entries.")
        db.execute("CREATE INDEX ON incoming_entries USING hash (lower(word))")
        db.execute('CREATE INDEX ON incoming_entries (lower(word) COLLATE "C", id) INCLUDE (word)')
        db.execute("ANALYZE incoming_entries")
        db.execute("DROP TABLE IF EXISTS entries")
        db.execute("ALTER TABLE incoming_entries RENAME TO entries")
    print(f"Imported {count:,} English entries.")


if __name__ == "__main__":
    main()
