# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]>=3.2,<4", "python-dotenv>=1,<2"]
# ///
"""Extract source metadata for regression words, or apply it to matching existing entries with a backup."""
import argparse
import gzip
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import psycopg
from psycopg.types.json import Jsonb
from dotenv import load_dotenv
from import_dictionary import compact

ROOT = Path(__file__).resolve().parents[1]


def signature(entry):
    return entry.get("pos"), tuple(tuple(s.get("glosses", [])) for s in entry.get("senses", []))


def extract(snapshot, output, cases):
    wanted = set(cases["words"]) | set(cases["forms"]) | set(cases["forms"].values())
    found = set()
    count = 0
    with gzip.open(snapshot, "rb") as source, gzip.open(output, "wt", encoding="utf-8") as dest:
        for line in source:
            entry = json.loads(line)
            if entry.get("lang_code") != "en" or entry.get("word") not in wanted:
                continue
            payload = compact(entry)
            payload.pop("sounds", None)
            dest.write(json.dumps(payload, ensure_ascii=False) + "\n")
            found.add(entry["word"])
            count += 1
    missing = wanted - found
    if missing:
        raise ValueError(f"Source is missing regression words: {sorted(missing)}")
    print(f"Extracted {count} entries for {len(found)} words to {output}.", flush=True)


def apply(path):
    load_dotenv(ROOT / ".env")
    backup_dir = ROOT / "storage" / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    backup = backup_dir / f"dictionary-quality-{datetime.now(timezone.utc):%Y%m%dT%H%M%S%fZ}.jsonl.gz"
    updated = 0
    with psycopg.connect(os.environ["DATABASE_URL"]) as db, gzip.open(path, "rt", encoding="utf-8") as source, gzip.open(backup, "wt", encoding="utf-8") as old:
        db.execute("SELECT pg_advisory_xact_lock(793062101)")
        for line in source:
            incoming = json.loads(line)
            rows = db.execute("SELECT id, entry FROM entries WHERE lower(word)=lower(%s)", (incoming["word"],)).fetchall()
            for row_id, entry in rows:
                if entry.get("word") != incoming["word"] or signature(entry) != signature(incoming):
                    continue
                old.write(json.dumps({"id": row_id, "entry": entry}, ensure_ascii=False) + "\n")
                for key in ("senses", "forms", "vi"):
                    entry[key] = incoming[key]
                db.execute("UPDATE entries SET entry=%s WHERE lower(word)=lower(%s) AND id=%s", (Jsonb(entry), entry["word"], row_id))
                updated += 1
        if not updated:
            raise ValueError("No matching source entries; database unchanged.")
        # Closing the backup before commit ensures all previous payloads have been saved.
        old.close()
    print(f"Enriched {updated} entries. Previous payloads saved at {backup}.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--snapshot", type=Path)
    group.add_argument("--apply", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "data" / "quality-enrichment.jsonl.gz")
    args = parser.parse_args()
    if args.snapshot:
        cases = json.loads((ROOT / "tests" / "dictionary-cases.json").read_text(encoding="utf-8"))
        extract(args.snapshot, args.output, cases)
    else:
        apply(args.apply)


if __name__ == "__main__":
    main()
