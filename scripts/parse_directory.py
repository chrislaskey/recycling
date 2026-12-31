"""Parse the Swampscott Street Directory PDF into structured JSON.

The PDF has two tables per page (left and right), each with the columns
Street | Addresses | Day | Week. Rows that only contain Addresses/Day/Week
are continuation rows that belong to the street above.

Usage: python scripts/parse_directory.py data/source/street-directory.pdf data/street-directory.json
"""

import json
import re
import sys
from collections import defaultdict

import pdfplumber

COLUMNS = ["street", "addresses", "day", "week"]
HEADER_TEXT = ["Street", "Addresses", "Day", "Week"]
DAYS = {"Monday", "Tuesday", "Wednesday", "Thursday", "Friday"}

# Font colors of the week letter, used as a cross-check against the text.
WEEK_COLORS = {"A": (0.11, 0.361, 0.784), "B": (0.878, 0.471, 0.0)}


NOTES = []


def cell_text(chars):
    """Rebuild text from chars in content-stream order.

    Kerning makes some space characters overlap the next glyph, so sorting by x
    garbles them ("ConnollyA ve"); stream order is reliable. One entry
    ("AtlanticXing") has no space in the PDF at all, so a lowercase→uppercase
    join is split and recorded as a note.
    """
    raw = re.sub(r"\s+", " ", "".join(c["text"] for c in chars)).strip()
    fixed = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", raw)
    if fixed != raw:
        NOTES.append(f"split {raw!r} -> {fixed!r}")
    return fixed


def find_tables(page):
    """Locate each table by its header row; return column x-boundaries."""
    words = page.extract_words(x_tolerance=1.5)
    tables = []
    for w in words:
        if w["text"] != "Street":
            continue
        row = [x for x in words if abs(x["top"] - w["top"]) < 2 and x["x0"] >= w["x0"] - 1]
        row.sort(key=lambda x: x["x0"])
        texts = [x["text"] for x in row[:4]]
        if texts != HEADER_TEXT:
            continue
        starts = [x["x0"] - 3 for x in row[:4]]
        right = row[3]["x1"] + 15
        tables.append({"header_top": w["top"], "header_bottom": w["bottom"], "starts": starts, "right": right})
    return tables


def nearest_week_color(color):
    best, dist = None, 1e9
    for letter, ref in WEEK_COLORS.items():
        d = sum((a - b) ** 2 for a, b in zip(color, ref))
        if d < dist:
            best, dist = letter, d
    return best if dist < 0.05 else None


def parse_range(text):
    """Turn an Addresses cell into a machine-usable rule."""
    if text == "All":
        return {"kind": "all"}
    m = re.fullmatch(r"#(\d+)([A-Z]?)(?:-(\d+))?(?: \((odd|even|rear)\))?", text)
    if not m:
        raise ValueError(f"Unrecognized address range: {text!r}")
    lo, suffix, hi, qual = m.groups()
    rule = {"kind": "range", "from": int(lo), "to": int(hi or lo)}
    if suffix:
        rule["suffix"] = suffix
    if qual in ("odd", "even"):
        rule["parity"] = qual
    if qual == "rear":
        rule["rear"] = True
    return rule


def parse(path):
    entries = []
    warnings = []
    with pdfplumber.open(path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            tables = find_tables(page)
            tables.sort(key=lambda t: t["starts"][0])
            for t_index, t in enumerate(tables):
                left, right = t["starts"][0], t["right"]
                chars = [
                    c for c in page.chars
                    if left <= c["x0"] < right and c["top"] > t["header_bottom"] + 1
                ]
                rows = defaultdict(list)
                for c in chars:
                    rows[round(c["top"])].append(c)
                # merge row keys within 2pt of each other
                merged = []
                for top in sorted(rows):
                    if merged and top - merged[-1][0] <= 2:
                        merged[-1][1].extend(rows[top])
                    else:
                        merged.append([top, list(rows[top])])
                current_street = None
                for top, row_chars in merged:
                    cells = {}
                    for i, col in enumerate(COLUMNS):
                        lo = t["starts"][i]
                        hi = t["starts"][i + 1] if i + 1 < 4 else right
                        cells[col] = [c for c in row_chars if lo <= c["x0"] < hi]
                    text = {k: cell_text(v) for k, v in cells.items()}
                    if not any(text.values()):
                        continue
                    if text["street"]:
                        current_street = text["street"]
                    elif current_street is None:
                        warnings.append(f"p{page_no} row at {top}: continuation with no street")
                    week_color = None
                    wk_chars = [c for c in cells["week"] if c["text"].strip()]
                    if wk_chars:
                        week_color = nearest_week_color(tuple(wk_chars[0]["non_stroking_color"]))
                    if text["day"] not in DAYS:
                        warnings.append(f"p{page_no} {current_street}: bad day {text['day']!r}")
                    if text["week"] not in ("A", "B"):
                        warnings.append(f"p{page_no} {current_street}: bad week {text['week']!r}")
                    if week_color and week_color != text["week"]:
                        warnings.append(
                            f"p{page_no} {current_street}: week text {text['week']} but color says {week_color}"
                        )
                    entries.append({
                        "street": current_street,
                        "addresses": text["addresses"],
                        "rule": parse_range(text["addresses"]),
                        "day": text["day"],
                        "week": text["week"],
                        "continuation": not text["street"],
                        "source": {"page": page_no, "table": t_index + 1},
                    })
    return entries, warnings


def main():
    src, dest = sys.argv[1], sys.argv[2]
    entries, warnings = parse(src)
    streets = []
    for e in entries:
        if not streets or streets[-1]["street"] != e["street"] or not e["continuation"]:
            streets.append({"street": e["street"], "source": e["source"], "assignments": []})
        streets[-1]["assignments"].append({k: e[k] for k in ("addresses", "rule", "day", "week")})
    names = [s["street"] for s in streets]
    if len(set(names)) != len(names):
        warnings.append("duplicate street names: " + ", ".join(n for n in set(names) if names.count(n) > 1))
    out = {
        "source": {
            "title": "Street Directory: Recycling Day and Week",
            "url": "https://www.swampscottma.gov/DocumentCenter/View/8284/Street-Directory",
        },
        "parse_notes": NOTES,
        "streets": streets,
    }
    with open(dest, "w") as f:
        json.dump(out, f, indent=2)
        f.write("\n")
    print(f"{len(streets)} streets, {len(entries)} rows -> {dest}")
    for n in NOTES:
        print("NOTE:", n)
    for w in warnings:
        print("WARNING:", w)
    return 1 if warnings else 0


if __name__ == "__main__":
    sys.exit(main())
