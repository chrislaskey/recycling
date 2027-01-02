// Run with: make test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const B = require("../site/lookup.js");
const C = require("../site/calendar.js");

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../site/data.js"), "utf8"), ctx);
const data = ctx.window.BINDAY_DATA;

// A Monday, Week B street: its MLK week pickup moves to Tuesday 1/19.
function mondayRule() {
  const street = data.streets.find((s) => s.rules.length === 1 && s.rules[0].day === 1);
  assert.ok(street, "need a Monday street");
  return street.rules[0];
}

test("day before: one reminder per pickup, the evening before, holiday-aware", () => {
  const rule = mondayRule();
  const all = B.schedule(data, rule);
  const ev = C.reminders(data, rule, { when: "before", time: "19:00" });
  assert.equal(ev.length, all.length);
  ev.forEach((e, i) => assert.equal(e.date, B.addDays(all[i].date, -1)));
  const mlk = ev.find((e) => e.pickup.holiday);
  assert.ok(mlk, "has a holiday week");
  assert.equal(mlk.date, B.addDays(mlk.pickup.date, -1));
  assert.match(mlk.notes.join(" "), /moves pickup from Monday to Tuesday/);
  assert.match(ev.find((e) => e.pickup.recycling).title, /^Trash and recycling on \d+\/\d+$/);
  assert.match(ev.find((e) => !e.pickup.recycling).title, /^Trash only on \d+\/\d+$/);
});

test("options fall back to sensible defaults and from= trims past days", () => {
  assert.deepEqual(C.normalizeOpts({ when: "of", time: "19:00" }), { when: "of", time: "06:00" });
  assert.deepEqual(C.normalizeOpts({}), { when: "before", time: "19:00" });
  const ev = C.reminders(data, mondayRule(), { when: "of", time: "allday", from: "2027-06-01" });
  assert.ok(ev.every((e) => e.date >= "2027-06-01" && e.time === null));
  assert.equal(C.timeLabel("05:30"), "5:30 AM");
  assert.equal(C.timeLabel("21:00"), "9:00 PM");
});

test("ics file is well formed", () => {
  const rule = mondayRule();
  const s = C.ics(data, rule, { when: "before", time: "19:00", label: "12 Example St", now: new Date("2027-01-01T00:00:00Z") });
  const lines = s.split("\r\n");
  assert.equal(lines[0], "BEGIN:VCALENDAR");
  assert.equal(lines.at(-2), "END:VCALENDAR");
  assert.ok(lines.every((l) => Buffer.byteLength(l) <= 75), "folded to 75 octets");
  const n = B.schedule(data, rule).length;
  assert.equal((s.match(/BEGIN:VEVENT/g) || []).length, n);
  assert.equal((s.match(/BEGIN:VALARM/g) || []).length, n);
  assert.match(s, /DTSTART;TZID=America\/New_York:20270118T190000/);  // Mon 1/18, 7 PM: the night before the MLK-week Tuesday pickup
  const allday = C.ics(data, rule, { when: "of", time: "allday" });
  assert.match(allday, /DTSTART;VALUE=DATE:20270119\r\nDTEND;VALUE=DATE:20270120/);
  assert.match(allday, /TRIGGER;RELATED=START:PT6H/);
  assert.equal(C.feedName(rule, { when: "before", time: "19:00" }), "mon-" + rule.week.toLowerCase() + "-before-1900.ics");
});

test("event titles name the pickup date, not the reminder date", () => {
  const ev = C.reminders(data, mondayRule(), { when: "before", time: "19:00" });
  const mlk = ev.find((e) => e.pickup.holiday);
  assert.equal(mlk.title, (mlk.pickup.recycling ? "Trash and recycling" : "Trash only") + " on 1/19");
  assert.equal(mlk.date, "2027-01-18");
});
