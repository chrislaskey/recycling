"""Parse the Swampscott Trash & Recycling Collection Calendar PDF into JSON.

Each month is a text layer (month name, Wk letters, day numbers) on top of a
raster image that carries the colored week bands and the markers:
  - blue band / peach band  -> Week A / Week B recycling row
  - red maple leaf          -> Yard Waste week (marked in the Wk column)
  - filled navy circle      -> Holiday / Service Delay date
  - purple triangle         -> Hazardous Waste Collection date
  - navy outlined square    -> Styrofoam, Cardboard & Metal drop-off date

Parsing cross-checks everything it can:
  - day numbers in the text layer must match the real Gregorian grid
  - Wk letters in the text layer must match the band color
  - marker dates are compared with the legend text where it lists them

Usage: python scripts/parse_calendar.py data/source/2027-collection-calendar.pdf data/calendar-2027.json
"""

import calendar
import datetime as dt
import json
import sys
from collections import deque

import pdfplumber
from PIL import Image

YEAR = 2027
MONTHS = list(calendar.month_name)[1:]
calendar.setfirstweekday(calendar.SUNDAY)

# Reference colors sampled from the embedded images (RGB 0-255).
BAND_COLORS = {"A": (220, 230, 247), "B": (253, 229, 204), None: (255, 255, 255)}


def classify_marker(rgb):
    r, g, b = rgb
    if r < 70 and g < 90 and 70 < b < 130:
        return "navy"
    if r > 150 and g < 60 and b < 70:
        return "red"
    if 90 < r < 150 and g < 80 and b > 120:
        return "purple"
    return None


def nearest_band(rgb):
    best, dist = None, 1e9
    for k, ref in BAND_COLORS.items():
        d = sum((a - b) ** 2 for a, b in zip(rgb, ref))
        if d < dist:
            best, dist = k, d
    return best if dist < 400 else "?"


def load_image(img):
    w, h = img["srcsize"]
    return Image.frombytes("RGB", (w, h), img["stream"].get_data())


def content_bbox(im):
    """Bounding box of non-black pixels (the transparent margin decodes as black)."""
    w, h = im.size
    px = im.load()
    xs = [x for x in range(w) if sum(px[x, h // 2]) > 60]
    ys = [y for y in range(h) if sum(px[w // 2, y]) > 60]
    return xs[0], ys[0], xs[-1], ys[-1]


def find_bands(im, box):
    """Scan down a column near the left edge and split into colored bands."""
    px = im.load()
    x = box[0] + 6
    bands = []
    for y in range(box[1], box[3] + 1):
        kind = nearest_band(px[x, y])
        if kind == "?":
            continue
        if bands and bands[-1]["kind"] == kind and y - bands[-1]["y1"] <= 2:
            bands[-1]["y1"] = y
        else:
            bands.append({"kind": kind, "y0": y, "y1": y})
    return [b for b in bands if b["y1"] - b["y0"] > 10]


def find_blobs(im, box):
    """Connected components of marker-colored pixels."""
    w, h = im.size
    px = im.load()
    seen = set()
    blobs = []
    for y in range(box[1], box[3] + 1):
        for x in range(box[0], box[2] + 1):
            if (x, y) in seen:
                continue
            kind = classify_marker(px[x, y])
            if not kind:
                continue
            q = deque([(x, y)])
            seen.add((x, y))
            pts = []
            while q:
                cx, cy = q.popleft()
                pts.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in seen and classify_marker(px[nx, ny]) == kind:
                        seen.add((nx, ny))
                        q.append((nx, ny))
            if len(pts) < 40:
                continue
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            bw, bh = max(xs) - min(xs) + 1, max(ys) - min(ys) + 1
            blobs.append({
                "color": kind,
                "cx": (min(xs) + max(xs)) / 2,
                "cy": (min(ys) + max(ys)) / 2,
                "fill": len(pts) / (bw * bh),
                "w": bw,
                "h": bh,
            })
    for b in blobs:
        if b["color"] == "navy":
            b["kind"] = "holiday" if b["fill"] > 0.5 else "dropoff"
        else:
            b["kind"] = {"red": "yard_waste", "purple": "hazardous_waste"}[b["color"]]
    return blobs


def parse(path):
    warnings = []
    months_out = []
    with pdfplumber.open(path) as pdf:
        page = pdf.pages[0]
        words = page.extract_words(x_tolerance=1.5, keep_blank_chars=False)
        images = page.images
        for m_index, m_name in enumerate(MONTHS, start=1):
            title = next(w for w in words if w["text"] == m_name)
            # header row: "Wk S M T W T F S" just below the title
            wk = min(
                (w for w in words if w["text"] == "Wk" and w["top"] > title["bottom"]
                 and abs(w["x0"] - title["x0"]) < 160),
                key=lambda w: (w["top"] - title["bottom"]) + abs(w["x0"] - (title["x0"] - 60)) * 0.1,
            )
            hdr = sorted(
                (w for w in words if abs(w["top"] - wk["top"]) < 2 and w["x0"] > wk["x1"]
                 and w["x0"] < wk["x0"] + 165 and w["text"] in "SMTWF"),
                key=lambda w: w["x0"],
            )[:7]
            if [w["text"] for w in hdr] != list("SMTWTFS"):
                warnings.append(f"{m_name}: header not found ({[w['text'] for w in hdr]})")
                continue
            col_x = [(w["x0"] + w["x1"]) / 2 for w in hdr]
            col_w = (col_x[-1] - col_x[0]) / 6

            # grid image: the image whose box starts right under the header
            grid = min(
                (i for i in images if i["top"] >= wk["top"] - 6 and i["x0"] <= col_x[0] and i["x1"] >= col_x[-1]
                 and i["bottom"] - i["top"] > 40),
                key=lambda i: i["top"] - wk["top"],
            )
            im = load_image(grid)
            sx = (grid["x1"] - grid["x0"]) / im.size[0]
            sy = (grid["bottom"] - grid["top"]) / im.size[1]
            to_pdf = lambda x, y: (grid["x0"] + x * sx, grid["top"] + y * sy)
            box = content_bbox(im)
            bands = find_bands(im, box)
            # convert band extents to pdf coordinates; skip the header band (white, above first number row)
            for b in bands:
                b["top"] = to_pdf(0, b["y0"])[1]
                b["bottom"] = to_pdf(0, b["y1"] + 1)[1]
            bands = [b for b in bands if b["bottom"] > wk["bottom"] + 3]

            expected = calendar.monthcalendar(YEAR, m_index)
            if len(bands) != len(expected):
                warnings.append(f"{m_name}: {len(bands)} bands but {len(expected)} calendar rows")
                continue

            def row_of(y):
                for r, b in enumerate(bands):
                    if b["top"] - 1 <= y <= b["bottom"] + 1:
                        return r
                return None

            def col_of(x):
                c = round((x - col_x[0]) / col_w)
                return c if 0 <= c <= 6 and abs(x - col_x[c]) < col_w * 0.6 else None

            grid_words = [w for w in words if bands[0]["top"] - 2 < (w["top"] + w["bottom"]) / 2 < bands[-1]["bottom"] + 2
                          and wk["x0"] - 8 < w["x0"] < col_x[-1] + col_w]
            letters = {}
            seen_numbers = {}
            for w in grid_words:
                cy = (w["top"] + w["bottom"]) / 2
                cx = (w["x0"] + w["x1"]) / 2
                r = row_of(cy)
                if w["text"] in ("A", "B") and cx < col_x[0] - col_w * 0.5:
                    letters[r] = w["text"]
                elif w["text"].isdigit():
                    c = col_of(cx)
                    if r is None or c is None:
                        warnings.append(f"{m_name}: number {w['text']} off-grid at ({cx:.0f},{cy:.0f})")
                        continue
                    seen_numbers[(r, c)] = int(w["text"])
                else:
                    warnings.append(f"{m_name}: unexpected word {w['text']!r}")

            for r, week in enumerate(expected):
                for c, day in enumerate(week):
                    got = seen_numbers.get((r, c))
                    if day and got != day:
                        warnings.append(f"{m_name}: row {r + 1} col {c + 1} expected {day}, text says {got}")
                    if not day and got:
                        warnings.append(f"{m_name}: row {r + 1} col {c + 1} unexpected number {got}")

            rows = []
            for r, (week, band) in enumerate(zip(expected, bands)):
                letter = letters.get(r)
                if letter != band["kind"]:
                    warnings.append(f"{m_name}: row {r + 1} letter {letter} but band color {band['kind']}")
                rows.append({
                    "week": letter,
                    "days": week,
                    "yard_waste": False,
                })

            markers = {"holiday": [], "hazardous_waste": [], "dropoff": []}
            for blob in find_blobs(im, box):
                x, y = to_pdf(blob["cx"], blob["cy"])
                r = row_of(y)
                if blob["kind"] == "yard_waste":
                    if r is None:
                        warnings.append(f"{m_name}: leaf off-grid")
                        continue
                    rows[r]["yard_waste"] = True
                    continue
                c = col_of(x)
                if r is None or c is None or not expected[r][c]:
                    warnings.append(f"{m_name}: {blob['kind']} marker at ({x:.0f},{y:.0f}) not on a date")
                    continue
                markers[blob["kind"]].append(dt.date(YEAR, m_index, expected[r][c]).isoformat())

            months_out.append({
                "month": m_index,
                "name": m_name,
                "rows": rows,
                **{k: sorted(v) for k, v in markers.items()},
            })
    return months_out, warnings


def main():
    src, dest = sys.argv[1], sys.argv[2]
    months, warnings = parse(src)
    notes = []

    def collect(key):
        return sorted(d for m in months for d in m[key])

    # Week letter for every Sunday that starts a row (rows shared across months must agree).
    weeks = {}
    for m in months:
        for row in m["rows"]:
            first = next(d for d in row["days"] if d)
            start = dt.date(YEAR, m["month"], first)
            start -= dt.timedelta(days=(start.weekday() + 1) % 7)  # back to Sunday
            key = start.isoformat()
            entry = {"week": row["week"], "yard_waste": row["yard_waste"]}
            if key in weeks:
                if weeks[key]["week"] != entry["week"]:
                    warnings.append(f"week of {key}: months disagree on letter {weeks[key]} vs {entry}")
                if weeks[key]["yard_waste"] != entry["yard_waste"]:
                    notes.append(f"week of {key}: yard waste leaf shown in only one of the two months; treating as yard waste week")
                    weeks[key]["yard_waste"] = True
            else:
                weeks[key] = entry

    # The schedule starts with the first lettered week (week of Jan 3); the
    # partial week of Dec 27 printed at the top of January has no letter and
    # is not part of the 2027 schedule.
    first = min(k for k, v in weeks.items() if v["week"])
    for k in [k for k in weeks if k < first]:
        notes.append(f"week of {k} has no A/B letter; schedule starts week of {first}")
        del weeks[k]
    last = max(weeks)
    coverage = {
        "start": first,
        "end": (dt.date.fromisoformat(last) + dt.timedelta(days=6)).isoformat(),
    }

    # Weeks should alternate A/B.
    prev = None
    for key in sorted(weeks):
        w = weeks[key]["week"]
        if prev and w and prev == w:
            warnings.append(f"week of {key}: {w} follows {prev} (no alternation)")
        prev = w or prev

    hazardous = collect("hazardous_waste")
    legend_hazardous = [f"{YEAR}-04-29", f"{YEAR}-09-16"]  # "April 29 & September 16" in the legend
    if hazardous != legend_hazardous:
        warnings.append(f"hazardous markers {hazardous} differ from legend {legend_hazardous}")

    out = {
        "source": {
            "title": f"{YEAR} Trash & Recycling Collection Calendar",
            "url": "https://www.swampscottma.gov/DocumentCenter/View/8288/2027-Trash-and-Recycling--Collection-Calendar",
        },
        "year": YEAR,
        "coverage": coverage,
        "timezone": "America/New_York",
        "rules": {
            "trash": "Weekly",
            "recycling": "Every other week (Week A / Week B)",
            "holiday_delay": "Collection moves one day later for the remainder of the affected week.",
            "weekend_holidays": "Holidays that fall on a weekend cause no delay; only marked weekday holidays shift collection.",
        },
        "weeks": [{"start": k, **v} for k, v in sorted(weeks.items())],
        "holidays": collect("holiday"),
        "yard_waste_weeks": [k for k, v in sorted(weeks.items()) if v["yard_waste"]],
        "hazardous_waste": {
            "dates": hazardous,
            "note": "Visit the Town's website for registration details and fees.",
        },
        "dropoff": {
            "title": "Styrofoam, Cardboard & Metal Recycling Collection",
            "dates": collect("dropoff"),
            "schedule": "Last Saturday of each month (Dec. 26 exception)",
            "hours": "8:00 a.m.–12:00 p.m.",
            "location": "DPW Yard, 200 Paradise Road",
        },
        "contacts": {
            "bulk_pickup": "To schedule a pickup, contact Republic Services Customer Service at 781-289-0500.",
            "missed_collection": "Residents should contact Republic Services directly at 781-289-0500 to report missed trash or recycling collection.",
        },
        "parse_notes": notes,
        "months": months,
    }
    with open(dest, "w") as f:
        json.dump(out, f, indent=2)
        f.write("\n")
    print(f"{len(months)} months, {len(weeks)} weeks -> {dest}")
    print("holidays:", out["holidays"])
    print("yard waste weeks:", out["yard_waste_weeks"])
    print("hazardous:", hazardous)
    print("dropoff:", out["dropoff"]["dates"])
    for n in notes:
        print("NOTE:", n)
    for w in warnings:
        print("WARNING:", w)
    return 1 if warnings else 0


if __name__ == "__main__":
    sys.exit(main())
