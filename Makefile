PY := .venv/bin/python -I

.PHONY: setup data site serve test all

all: data site

setup:
	python3 -m venv .venv && .venv/bin/pip install -q pdfplumber

data:
	$(PY) scripts/parse_directory.py data/source/street-directory.pdf data/street-directory.json
	$(PY) scripts/parse_calendar.py data/source/2027-collection-calendar.pdf data/calendar-2027.json

site:
	$(PY) scripts/build_site.py
	node scripts/build_feeds.js

serve:
	python3 scripts/serve.py 8000

test:
	node --test tests/*.test.js
