"""Rebuild the bundled learning subset from the pinned, MIT-licensed ECDICT CSV.
Usage: python extension/scripts/build-learning-dictionary.py path/to/ecdict.csv
Downloads are deliberately outside normal installation/builds.
"""
import csv
import hashlib
import json
import pathlib
import re
import sys

source = pathlib.Path(sys.argv[1])
assert hashlib.sha256(source.read_bytes()).hexdigest() == "d1ecbdf9ee2b920afb6f430ca6b6bb9f559588cf0dff86e04bd255f9390843cc", "Unexpected source dictionary"
parts = {"n": "noun", "v": "verb", "vt": "verb", "vi": "verb", "a": "adjective", "adj": "adjective", "ad": "adverb", "adv": "adverb"}
entries = []
with source.open(encoding="utf-8") as stream:
    for row in csv.DictReader(stream):
        word = row["word"]
        if not re.fullmatch(r"[a-z]{4,22}", word):
            continue
        ranks = [int(row[k]) for k in ("bnc", "frq") if row[k].isdigit() and int(row[k]) > 0]
        rank = min(ranks) if ranks else 50000
        if not 800 <= rank <= 30000:
            continue
        lines = row["translation"].split(r"\n")
        pos = re.match(r"^(n|v|vt|vi|a|adj|ad|adv)\.", lines[0])
        if not pos or ("0:" in row["exchange"] and pos.group(1) not in ("n", "a", "adj")):
            continue
        meanings = []
        # Preserve short primary senses (e.g. soup = 汤); do not replace them
        # with obscure senses from a different part of speech.
        for line in lines[:1]:
            if not re.match(r"^(n|v|vt|vi|a|adj|ad|adv)\.", line):
                continue
            line = re.sub(r"^(?:(?:n|v|vt|vi|a|adj|ad|adv)\.)+\s*", "", line)
            for item in re.split(r"[,，;；、]", line):
                item = item.strip()
                if re.fullmatch(r"[\u3400-\u9fff]{1,12}", item) and item not in meanings:
                    meanings.append(item)
        if not meanings:
            continue
        forms = []
        for exchange in row["exchange"].split("/"):
            if ":" not in exchange:
                continue
            kind, form = exchange.split(":", 1)
            if kind in ("p", "d", "i", "s", "3") and form != word and re.fullmatch(r"[a-z]{4,25}", form) and form not in forms:
                forms.append(form)
        entries.append((word, [meanings[:8], parts[pos.group(1)], rank, forms]))

# Keep a bounded, general-purpose vocabulary instead of bundling the 66 MB CSV.
selected = dict(sorted(sorted(entries, key=lambda e: (e[1][2], e[0]))[:12000]))
target = pathlib.Path(__file__).resolve().parents[1] / "data" / "learning-words.json"
target.parent.mkdir(exist_ok=True)
target.write_text(json.dumps(selected, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
print(f"Bundled {len(selected)} entries, {target.stat().st_size} bytes")
