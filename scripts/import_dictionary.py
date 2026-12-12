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
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]


def sense_key(text):
    return " ".join(re.sub(r"[^\w\s]", "", text.casefold()).split())


def compact(entry):
    def vietnamese(items):
        return [{"word": t["word"], "sense": t.get("sense", "")} for t in items
                if t.get("code", t.get("lang_code")) == "vi" and t.get("word")]

    translations = list(entry.get("translations", []))
    for sense in entry.get("senses", []):
        translations.extend(sense.get("translations", []))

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
        senses.append({
            "id": sense.get("id"), "glosses": sense["glosses"], "examples": examples,
            "tags": sense.get("tags", []), "form_of": sense.get("form_of", []), "alt_of": sense.get("alt_of", []),
            "example_details": [{k: ex[k] for k in ("text", "translation", "ref", "type") if ex.get(k)}
                                for ex in sense.get("examples", []) if ex.get("text")],
            # Post-processed _dis1 assignments may be ambiguous; keep their context at entry level.
            "vi_source": "sense" if vietnamese([t for t in sense.get("translations", []) if "_dis1" not in t]) else "matched-context",
            "vi": vietnamese([t for t in sense.get("translations", []) if "_dis1" not in t]) or [{"word": t["word"], "sense": t.get("sense", "")} for t in translations
                   if t.get("code", t.get("lang_code")) == "vi" and t.get("word")
                   and t.get("sense") and sense_key(t["sense"]) in {sense_key(g) for g in sense["glosses"]}
                   and sum(any(sense_key(g) == sense_key(t["sense"]) for g in s.get("glosses", []))
                           for s in entry.get("senses", [])) == 1],
        })
    return {
        "word": entry["word"], "pos": entry.get("pos"), "senses": senses, "sounds": sounds,
        "forms": [{"form": f["form"], "tags": f.get("tags", [])} for f in entry.get("forms", []) if f.get("form")],
        "vi": list({(t["word"], t["sense"]): t for t in vietnamese(translations)}.values()),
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
