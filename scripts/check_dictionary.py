# /// script
# requires-python = ">=3.11"
# ///
"""Read-only regression checks against a running dictionary. No review badge or linguistic certification is implied."""
import argparse
import json
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8471")
    args = parser.parse_args()
    cases = json.loads((ROOT / "tests" / "dictionary-cases.json").read_text(encoding="utf-8"))

    def get(route, word):
        req = Request(args.url.rstrip("/") + route + "?" + urlencode({"q": word}), headers={"User-Agent": "vigDict-regression/1.0"})
        with urlopen(req, timeout=30) as response:
            return json.load(response)

    for word in cases["words"]:
        entries = get("/api/lookup", word)
        assert any(e.get("word", "").lower() == word.lower() and e.get("senses") for e in entries), word
        for entry in entries:
            for sense in entry.get("senses", []):
                assert all(isinstance(ex, str) for ex in sense.get("examples", [])), word
                assert all(t.get("word") for t in sense.get("vi", [])), word
    for word, lemma in cases["forms"].items():
        help_data = get("/api/search-help", word)
        assert lemma in [item["word"] for item in help_data["lemmas"]], (word, help_data)
    for word, correction in cases["typos"].items():
        help_data = get("/api/search-help", word)
        suggestions = help_data["corrections"] + [item["word"] for item in help_data["lemmas"]]
        assert correction in suggestions, (word, help_data)
    print(f"Passed {len(cases['words'])} dictionary lookups, {len(cases['forms'])} inflections and {len(cases['typos'])} spelling cases.")


if __name__ == "__main__":
    main()
