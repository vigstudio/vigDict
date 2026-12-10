# /// script
# requires-python = ">=3.11"
# dependencies = ["hf-xet>=1.5,<2"]
# ///
"""Install the English-only Wikimedia pronunciation collection for offline playback."""
import hashlib
import json
import re
import tempfile
import urllib.request
from pathlib import Path
from urllib.parse import unquote, urlsplit

from hf_xet import XetConfig, XetFileInfo, XetSession

ROOT = Path(__file__).resolve().parents[1]
REPO = "Reza2kn/wiktionary-ipa-audio-en"
REVISION = "6fddef704d13100a74e908872e339ea22a8aaaa6"
API = f"https://huggingface.co/api/datasets/{REPO}"
MEDIA = ROOT / "public" / "media"


def catalog():
    url = f"https://huggingface.co/datasets/{REPO}/resolve/{REVISION}/metadata.jsonl"
    destinations = {}
    with urllib.request.urlopen(url, timeout=90) as manifest:
        for line in manifest:
            row = json.loads(line)
            name = unquote(urlsplit(row["audio_url"]).path.rsplit("/", 1)[-1])
            digest = hashlib.sha256(name.encode()).hexdigest()
            destinations[row["file_name"]] = MEDIA / digest[:2] / (digest + ".mp3")
    url = f"{API}/tree/{REVISION}?recursive=true&limit=1000"
    while url:
        with urllib.request.urlopen(url, timeout=90) as response:
            for item in json.load(response):
                dest = destinations.get(item["path"])
                if dest and (not dest.exists() or dest.stat().st_size != item["size"]):
                    yield dest, item
            link = re.search(r'<([^>]+)>; rel="next"', response.headers.get("link", ""))
            url = link.group(1) if link else None


def download(session, batch, scratch):
    token_url = f"{API}/xet-read-token/{REVISION}"
    with urllib.request.urlopen(token_url, timeout=45) as response:
        auth = json.load(response)
    group = session.new_file_download_group(
        endpoint=auth["casUrl"], token=auth["accessToken"], token_expiry_unix_secs=auth["exp"],
        token_refresh_url=token_url,
    )
    for dest, item in batch:
        group.start_download_file(XetFileInfo(item["xetHash"], item["size"]), str(scratch / dest.name))
    group.wait_to_finish()
    for dest, item in batch:
        tmp = scratch / dest.name
        if tmp.stat().st_size != item["size"]:
            raise ValueError(f"Incomplete recording {item['path']}")
        dest.parent.mkdir(exist_ok=True)
        tmp.replace(dest)


def main():
    pending = list(catalog())
    total = len(pending)
    print(f"{total:,} recordings to install.", flush=True)
    MEDIA.mkdir(parents=True, exist_ok=True)
    session = XetSession(XetConfig().with_config("data.max_concurrent_file_downloads", 48))
    # Keep staging on the destination volume so each rename is atomic.
    staging = ROOT / "data"
    staging.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=staging) as tmp:
        for start in range(0, total, 1024):
            batch = pending[start:start+1024]
            download(session, batch, Path(tmp))
            print(f"{start + len(batch):,} / {total:,}", flush=True)


if __name__ == "__main__":
    main()
