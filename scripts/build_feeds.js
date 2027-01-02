#!/usr/bin/env node
/* Writes the calendar subscription feeds: site/cal/<day>-<week>-<when>-<time>.ics,
 * one per pickup weekday, Week A/B and reminder choice. They use the same code
 * as the in-browser download (site/calendar.js) and hold no addresses.
 * Usage: node scripts/build_feeds.js   (after scripts/build_site.py writes data.js)
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const C = require("../site/calendar.js");

const site = path.join(__dirname, "..", "site");
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(site, "data.js"), "utf8"), ctx);
const data = ctx.window.BINDAY_DATA;

// Every weekday/week pair that some street actually uses.
const rules = new Map();
data.streets.forEach((s) => s.rules.forEach((r) => rules.set(r.day + r.week, { day: r.day, week: r.week })));

const out = path.join(site, "cal");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
// A fixed stamp keeps rebuilds byte-identical unless the schedule changes.
const now = new Date(data.year + "-01-01T00:00:00Z");
let n = 0;
for (const rule of rules.values()) {
  for (const when of Object.keys(C.TIMES)) {
    for (const time of C.TIMES[when]) {
      const opts = { when, time, now };
      fs.writeFileSync(path.join(out, C.feedName(rule, opts)), C.ics(data, rule, opts));
      n++;
    }
  }
}
console.log("wrote " + n + " feeds to site/cal/");
