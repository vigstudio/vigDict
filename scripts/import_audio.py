# /// script
# requires-python = ">=3.11"
# dependencies = ["psycopg[binary]>=3.2,<4", "python-dotenv>=1,<2"]
# ///
"""Install pronunciation files for selected words, or from a Kaikki audio archive."""
import argparse
import os
import shutil
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import unquote, urlsplit

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
MEDIA = ROOT / "public" / "media"


def save(source, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
        name = Path(tmp.name)
        try:
            shutil.copyfileobj(source, tmp)
            if not tmp.tell():
                raise ValueError("Empty audio file")
            tmp.close()
            name.replace(dest)
        finally:
            tmp.close()
            name.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    selection = parser.add_mutually_exclusive_group(required=True)
    selection.add_argument("--words", nargs="+")
    selection.add_argument("--archive", type=Path)
    args = parser.parse_args()
    load_dotenv(ROOT / ".env")
    sql = "SELECT DISTINCT s->>'url', s->>'local' FROM entries CROSS JOIN LATERAL jsonb_array_elements(entry->'sounds') s WHERE s ? 'local'"
    with psycopg.connect(os.environ["DATABASE_URL"]) as db:
        if args.words:
            rows = db.execute(sql + " AND lower(word) = ANY(%s)", ([w.lower() for w in args.words],))
        else:
            rows = db.execute(sql)
        files = {unquote(urlsplit(url).path.rsplit("/", 1)[-1]): (url, MEDIA / path)
                 for url, path in rows if not (MEDIA / path).is_file()}
    count = 0
    if args.archive:
        with tarfile.open(args.archive, "r|*") as archive:
            for member in archive:
                key = unquote(Path(member.name).name)
                if member.isfile() and key in files:
                    with archive.extractfile(member) as source:
                        save(source, files[key][1])
                    del files[key]
                    count += 1
        print(f"Installed {count} files; {len(files)} referenced files absent from archive.")
    else:
        failed = 0
        for index, (url, dest) in enumerate(files.values()):
            if index:
                time.sleep(1.5)
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "vigDict/0.1 (personal offline dictionary)"})
                with urllib.request.urlopen(req, timeout=25) as source:
                    save(source, dest)
                count += 1
            except urllib.error.HTTPError as err:
                print(f"{url}: {err}")
                failed += 1
                if err.code == 429:
                    print("Download limit reached. Use the bulk archive or retry later.")
                    break
            except OSError as err:
                print(f"{url}: {err}")
                failed += 1
        print(f"Installed {count} files; {failed} failed.")
        if failed:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
