"""Fill in each building's year and size from Western's Facilities Management building list.

    python tools/fm_sync.py --fetch    # re-download the list, then update buildings.json
    python tools/fm_sync.py            # update from the saved snapshot

Source: https://uwo.ca/fm/client_services/building_info.html (Western University
Facilities Management). For each building it gives the original construction year,
later additions, and gross floor area. buildings.json names the matching entry in
"fm_name"; "fm_year_label" picks a specific event when the list has no plain
"Original Construction" (e.g. a building that is listed as an addition).
Buildings with no match keep year_built and size_sqft as null: the game treats those
as unknown and never uses them as an answer.
"""

from __future__ import annotations

import argparse
import html
import json
import re
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
SNAPSHOT = HERE / "fm_snapshot.json"
DATA = HERE.parent / "data" / "buildings.json"
URL = "https://uwo.ca/fm/client_services/building_info.html"

COORDS = re.compile(r"(-?\d{2}\.\d+)\s*,\s*(-?\d{2,3}\.\d+)")
EVENT_START = re.compile(r"(?<!\d)((?:18|19|20)\d{2}) (?=[A-Za-z])")


def fetch() -> str:
    req = urllib.request.Request(URL, headers={"User-Agent": "westerndle-data-script/1.0 (campus game; fact checking)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def parse(page: str) -> list[dict]:
    page = re.sub(r"<script.*?</script>|<style.*?</style>", " ", page, flags=re.S)
    out = []
    for row in re.findall(r"<tr.*?</tr>", page, flags=re.S):
        text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", row))).strip()
        m = re.match(r"(.+?) #([A-Z0-9\-]+) (.*)", text)
        if not m:
            continue
        name, abbr, rest = m.groups()
        coords = COORDS.search(rest)
        tail = rest[coords.end():] if coords else rest
        tail = re.split(r" Gross Floor Area| Building Details", tail)[0]
        starts = list(EVENT_START.finditer(tail))
        events = [
            {"year": int(s.group(1)), "label": tail[s.end(): starts[i + 1].start() if i + 1 < len(starts) else len(tail)].strip()}
            for i, s in enumerate(starts)
        ]
        area = re.search(r"Gross Floor Area: ([\d,]+)\s*sq", rest)
        out.append({
            "name": name.strip(), "abbr": abbr,
            "lat": float(coords.group(1)) if coords else None, "lon": float(coords.group(2)) if coords else None,
            "events": events, "area_sqft": int(area.group(1).replace(",", "")) if area else None,
        })
    return out


def original_year(rec: dict, label: str | None) -> int | None:
    for e in rec["events"]:
        if (label and label.lower() in e["label"].lower()) or (not label and e["label"].lower().startswith("original")):
            return e["year"]
    return None


def apply() -> list[str]:
    by: dict[str, dict] = {}
    for rec in json.loads(SNAPSHOT.read_text()):
        by.setdefault(rec["name"], rec)  # a few buildings are listed twice; the first entry wins
    doc = json.loads(DATA.read_text())
    notes = []
    for b in doc["buildings"]:
        rec = by.get(b.get("fm_name", ""))
        year = original_year(rec, b.get("fm_year_label")) if rec else None
        b["year_built"] = year
        b["size_sqft"] = rec["area_sqft"] if rec else None
        if rec:
            b["sources"] = {"year_size": URL}
        else:
            b.pop("sources", None)
        if year is None or b["size_sqft"] is None:
            notes.append(f"{b['id']}: year={year} size={b['size_sqft']} (not used as an answer)")
    DATA.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n")
    return notes


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fetch", action="store_true")
    args = ap.parse_args()
    if args.fetch:
        SNAPSHOT.write_text(json.dumps(parse(fetch()), indent=1, ensure_ascii=False) + "\n")
    for n in apply():
        print(n)
    print("updated", DATA)
