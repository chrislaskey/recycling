"""Generate the static site from the parsed JSON data.

Usage: python scripts/build_site.py   (reads data/*.json, writes site/*.html)
"""

import datetime as dt
import json
import shutil
from html import escape
from itertools import groupby
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SITE = ROOT / "site"

LANDING_URL = "https://www.swampscottma.gov/1295/Trash-Recycling-Information"

directory = json.loads((DATA / "street-directory.json").read_text())
cal = json.loads((DATA / "calendar-2027.json").read_text())

DIRECTORY_URL = directory["source"]["url"]
CALENDAR_URL = cal["source"]["url"]


MENU_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'
CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
MENU_BUTTON = (
    '<button class="icon-btn" type="button" data-menu-open aria-label="Menu" '
    f'aria-haspopup="dialog" aria-controls="menu" aria-expanded="false">{MENU_ICON}</button>'
)
THEME_SWITCH = (
    '<span class="theme-switch" role="group" aria-label="Theme">'
    '<button type="button" data-set-theme="auto">Auto</button>'
    '<button type="button" data-set-theme="light">Light</button>'
    '<button type="button" data-set-theme="dark">Dark</button></span>'
)


def menu_html(current):
    """The full-screen menu, the same on every page."""
    pages = [
        ("index.html", "Your bin day"),
        ("directory.html", "Street directory"),
        ("calendar.html", f"{cal['year']} calendar"),
    ]
    links = "".join(
        f'<a href="{href}"{" aria-current=\"page\"" if href == current else ""}>{label}</a>'
        for href, label in pages
    )
    return f"""<dialog class="menu" id="menu" aria-label="Menu">
<div class="menu-inner">
  <div class="menu-top"><button class="icon-btn" type="button" data-menu-close aria-label="Close menu">{CLOSE_ICON}</button></div>
  <nav class="menu-links" aria-label="Pages">{links}</nav>
  <section class="menu-section">
    <h2>From the town</h2>
    <ul>
      <li><a href="{DIRECTORY_URL}">Street Directory <span>PDF</span></a></li>
      <li><a href="{CALENDAR_URL}">{cal['year']} Collection Calendar <span>PDF</span></a></li>
      <li><a href="{LANDING_URL}">Trash &amp; Recycling Information</a></li>
      <li><a href="tel:+17812890500">Republic Services <span>781-289-0500</span></a></li>
    </ul>
  </section>
  <section class="menu-section"><h2>Theme</h2>{THEME_SWITCH}</section>
  <p class="menu-fine">Unofficial. Not made by or affiliated with the Town of Swampscott. Always check the town's PDFs if something looks off.</p>
</div>
</dialog>"""


def page(title, body, current):
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#15171c">
<title>{escape(title)} · Swampscott trash &amp; recycling</title>
<link rel="stylesheet" href="theme.css">
<script src="theme.js"></script>
<link rel="stylesheet" href="styles.css">
</head>
<body>
<header class="site-header">
  {MENU_BUTTON}
</header>
<main>
{body}
</main>
<footer class="site-footer">
  <p>Unofficial. Data parsed from the Town of Swampscott's
  <a href="{DIRECTORY_URL}">Street Directory (PDF)</a> and
  <a href="{CALENDAR_URL}">{cal['year']} Collection Calendar (PDF)</a>.
  See the town's <a href="{LANDING_URL}">Trash &amp; Recycling Information</a> page for official details.</p>
</footer>
{menu_html(current)}
<script src="menu.js"></script>
</body>
</html>
"""


def inject_menu(path, current):
    """Write the menu into a hand-written page between its menu markers."""
    html = path.read_text()
    start, end = "<!-- menu:start -->", "<!-- menu:end -->"
    a, b = html.index(start) + len(start), html.index(end)
    path.write_text(html[:a] + "\n" + menu_html(current) + "\n" + html[b:])


def notes_block(notes):
    if not notes:
        return '<aside class="parse-notes"><h2>Parser notes</h2><p>No corrections or inconsistencies were detected.</p></aside>'
    items = "".join(f"<li>{escape(n)}</li>" for n in notes)
    return f'<aside class="parse-notes"><h2>Parser notes</h2><p>Automatic corrections or inconsistencies found while parsing the PDF:</p><ul>{items}</ul></aside>'


# ---------------------------------------------------------------- directory

def week_cell(week):
    return f'<td class="wk wk-{week.lower()}">{week}</td>'


def directory_table(streets):
    rows = []
    for s in streets:
        for i, a in enumerate(s["assignments"]):
            cls = ' class="cont"' if i else ""
            street = escape(s["street"]) if i == 0 else ""
            rows.append(
                f'<tr{cls}><td class="street">{street}</td><td>{escape(a["addresses"])}</td>'
                f'<td>{a["day"]}</td>{week_cell(a["week"])}</tr>'
            )
    return (
        '<table class="dir-table"><thead><tr><th>Street</th><th>Addresses</th><th>Day</th><th>Week</th></tr></thead>'
        f'<tbody>{"".join(rows)}</tbody></table>'
    )


DIRECTORY_INTRO = """<div class="dir-intro">
  <h1>Street Directory: Recycling Day and Week</h1>
  <p>Streets are listed alphabetically. Where a street is split, find your house number in the range shown.
  “odd” / “even” means odd- or even-numbered houses on that street.</p>
</div>"""


def build_directory():
    streets = directory["streets"]
    pages = []
    for page_no, page_streets in groupby(streets, key=lambda s: s["source"]["page"]):
        cols = []
        for i, (_, t_streets) in enumerate(groupby(page_streets, key=lambda s: s["source"]["table"])):
            intro = DIRECTORY_INTRO if page_no == 1 and i == 0 else ""
            cols.append(f'<div class="dir-col">{intro}{directory_table(list(t_streets))}</div>')
        pages.append(
            f'<section class="pdf-page dir-page" aria-label="PDF page {page_no}">'
            f'<div class="page-label">PDF page {page_no}</div>'
            f'<div class="dir-cols">{"".join(cols)}</div></section>'
        )
    n_rows = sum(len(s["assignments"]) for s in streets)
    counts = {w: sum(1 for s in streets for a in s["assignments"] if a["week"] == w) for w in "AB"}
    summary = (
        f'<p class="summary">{len(streets)} streets · {n_rows} rows · '
        f'{counts["A"]} Week A rows · {counts["B"]} Week B rows · '
        f'<a href="{DIRECTORY_URL}">Open the original PDF</a></p>'
    )
    body = (
        '<div class="view-head"><div class="rule"></div><h1>Street directory.</h1>'
        '<p class="view-intro">The town’s Street Directory, parsed and laid out like the PDF so it’s easy to spot-check.</p>'
        f"{summary}</div>"
        + "".join(pages)
        + notes_block(directory.get("parse_notes"))
    )
    return page("Street Directory", body, "directory.html")


# ---------------------------------------------------------------- calendar

TRIANGLE = '<svg class="tri" viewBox="0 0 40 36" aria-hidden="true"><polygon points="20,2 38,34 2,34"/></svg>'


def build_month(m):
    year = cal["year"]
    holidays = set(m["holiday"])
    hazardous = set(m["hazardous_waste"])
    dropoff = set(m["dropoff"])
    body_rows = []
    for row in m["rows"]:
        letter = row["week"]
        cls = f"wk-{letter.lower()}" if letter else "wk-none"
        leaf = '<span class="leaf" role="img" aria-label="Yard waste week" title="Yard waste week">🍁</span>' if row["yard_waste"] else ""
        cells = [f'<th scope="row" class="wkcol">{letter or ""}{leaf}</th>']
        for day in row["days"]:
            if not day:
                cells.append("<td></td>")
                continue
            iso = dt.date(year, m["month"], day).isoformat()
            classes, labels, extra = [], [], ""
            if iso in holidays:
                classes.append("holiday")
                labels.append("Holiday / service delay")
            if iso in dropoff:
                classes.append("dropoff")
                labels.append("Styrofoam, cardboard & metal drop-off")
            if iso in hazardous:
                classes.append("hazardous")
                labels.append("Hazardous waste collection")
                extra = TRIANGLE
            title = f' title="{escape("; ".join(labels))}"' if labels else ""
            cls_attr = f' class="{" ".join(classes)}"' if classes else ""
            cells.append(f'<td{cls_attr}{title}>{extra}<span class="num">{day}</span></td>')
        body_rows.append(f'<tr class="{cls}">{"".join(cells)}</tr>')
    head = "".join(f"<th scope=\"col\">{d}</th>" for d in "SMTWTFS")
    return f"""<section class="month">
<h2>{m['name']}</h2>
<table class="month-table">
<thead><tr><th scope="col" class="wkcol">Wk</th>{head}</tr></thead>
<tbody>{''.join(body_rows)}</tbody>
</table>
</section>"""


def fmt_date(iso):
    d = dt.date.fromisoformat(iso)
    return d.strftime("%a %b ") + str(d.day)


def build_calendar():
    months = "".join(build_month(m) for m in cal["months"])
    legend = f"""<div class="legend">
  <span class="lg"><span class="sw sw-a"></span>Week A recycling</span>
  <span class="lg"><span class="sw sw-b"></span>Week B recycling</span>
  <span class="lg"><span class="leaf" aria-hidden="true">🍁</span>Yard Waste Week</span>
  <span class="lg"><span class="dot"></span>Holiday / Service Delay*</span>
  <span class="lg">{TRIANGLE.replace('class="tri"', 'class="tri tri-legend"')}Hazardous Waste Collection</span>
</div>
<p class="fineprint">*Holiday Delays: {escape(cal['rules']['holiday_delay'])}</p>"""
    d = cal["dropoff"]
    hz = cal["hazardous_waste"]
    info = f"""<div class="cal-info">
  <div>
    <h3><span class="box-icon"></span>{escape(d['title'])}</h3>
    <p>{escape(d['schedule'])}<br>{escape(d['hours'])} | {escape(d['location'])}</p>
    <h3>{TRIANGLE.replace('class="tri"', 'class="tri tri-legend"')}Hazardous Waste Collection</h3>
    <p>{' &amp; '.join(dt.date.fromisoformat(x).strftime('%B ') + str(dt.date.fromisoformat(x).day) for x in hz['dates'])}<br>{escape(hz['note'])}</p>
  </div>
  <div>
    <p><strong>Schedule a Bulk Pickup</strong> {escape(cal['contacts']['bulk_pickup'])}</p>
    <p><strong>Missed Collection</strong> {escape(cal['contacts']['missed_collection'])}</p>
  </div>
</div>"""

    def li(items):
        return "".join(f"<li>{x}</li>" for x in items)

    weeks = cal["weeks"]
    week_list = "".join(
        f'<li class="{"wk-" + w["week"].lower() if w["week"] else "wk-none"}">'
        f'<span class="wk-letter">{w["week"] or "–"}</span> {fmt_date(w["start"])}'
        f'{" 🍁" if w["yard_waste"] else ""}</li>'
        for w in weeks
    )
    extracted = f"""<section class="extracted">
<h2>Extracted data</h2>
<p>The same data as lists, for a quick check of what the parser found.</p>
<div class="extracted-grid">
  <div><h3>Holidays / service delays ({len(cal['holidays'])})</h3><ul>{li(fmt_date(x) for x in cal['holidays'])}</ul></div>
  <div><h3>Yard waste weeks ({len(cal['yard_waste_weeks'])})</h3><ul>{li('Week of ' + fmt_date(x) for x in cal['yard_waste_weeks'])}</ul></div>
  <div><h3>Hazardous waste ({len(hz['dates'])})</h3><ul>{li(fmt_date(x) for x in hz['dates'])}</ul></div>
  <div><h3>Drop-off Saturdays ({len(d['dates'])})</h3><ul>{li(fmt_date(x) for x in d['dates'])}</ul></div>
</div>
<h3>Recycling week by week (week starting Sunday)</h3>
<ol class="week-list">{week_list}</ol>
</section>"""

    body = f"""<div class="view-head">
<div class="rule"></div>
<h1>{cal['year']} calendar.</h1>
<p class="view-intro">The town’s collection calendar, parsed and laid out like the PDF so it’s easy to spot-check.
<a href="{CALENDAR_URL}">Open the original PDF</a></p>
</div>
<section class="pdf-page cal-page">
<div class="cal-title">
  <h1>{cal['year']} collection calendar</h1>
  <p>Trash weekly. Recycling every other week, Week A or Week B.</p>
</div>
<div class="months">{months}</div>
{legend}
{info}
</section>
{extracted}
{notes_block(cal.get('parse_notes'))}"""
    return page(f"{cal['year']} Calendar", body, "calendar.html")


# ---------------------------------------------------------------- lookup data

# The calendar PDF marks holiday dates but doesn't name them.
HOLIDAY_NAMES = {
    "01-01": "New Year's Day",
    "01-18": "MLK Day",
    "02-15": "Presidents Day",
    "04-19": "Patriots' Day",
    "05-31": "Memorial Day",
    "09-06": "Labor Day",
    "10-11": "Columbus Day",
    "11-11": "Veterans Day",
    "11-25": "Thanksgiving",
}
DAY_INDEX = {"Monday": 1, "Tuesday": 2, "Wednesday": 3, "Thursday": 4, "Friday": 5}


def build_data_js():
    """Compact data for the lookup page, as a script so it works from file:// too."""
    streets = []
    for s in directory["streets"]:
        rules = []
        for a in s["assignments"]:
            r = {"label": a["addresses"], "day": DAY_INDEX[a["day"]], "week": a["week"]}
            rule = a["rule"]
            if rule["kind"] == "range":
                r["from"], r["to"] = rule["from"], rule["to"]
                for k in ("parity", "suffix"):
                    if k in rule:
                        r[k] = rule[k]
            rules.append(r)
        streets.append({"name": s["street"], "rules": rules})
    data = {
        "year": cal["year"],
        "coverage": cal["coverage"],
        "timezone": cal["timezone"],
        "weeks": {w["start"]: w["week"] for w in cal["weeks"]},
        "holidays": {d: HOLIDAY_NAMES.get(d[5:], "Holiday") for d in cal["holidays"]},
        "streets": streets,
        "sources": {"directory": DIRECTORY_URL, "calendar": CALENDAR_URL, "landing": LANDING_URL},
    }
    return "// Generated by scripts/build_site.py from data/*.json. Do not edit.\nwindow.BINDAY_DATA = " + json.dumps(data, separators=(",", ":")) + ";\n"


def main():
    SITE.mkdir(exist_ok=True)
    (SITE / "data").mkdir(exist_ok=True)
    for f in ("street-directory.json", "calendar-2027.json"):
        shutil.copy(DATA / f, SITE / "data" / f)
    (SITE / "data.js").write_text(build_data_js())
    (SITE / "directory.html").write_text(build_directory())
    (SITE / "calendar.html").write_text(build_calendar())
    inject_menu(SITE / "index.html", "index.html")
    print("wrote site/data.js, site/directory.html, site/calendar.html, menu in site/index.html")


if __name__ == "__main__":
    main()
