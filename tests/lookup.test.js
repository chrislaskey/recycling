// Run with: make test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const B = require("../site/lookup.js");

function loadData() {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../site/data.js"), "utf8"), ctx);
  return ctx.window.BINDAY_DATA;
}
const data = loadData();

function pickup(address, today) {
  const r = B.lookup(data, address);
  assert.equal(r.status, "ok", `${address}: ${r.status}`);
  return { r, p: B.nextPickup(data, r.rule, today) };
}

// ---------------------------------------------------------------- parsing

test("parseAddress", () => {
  assert.deepEqual(B.parseAddress("42 Humphrey St"), { number: 42, suffix: "", street: "Humphrey St" });
  assert.deepEqual(B.parseAddress(" 267R humphrey street "), { number: 267, suffix: "R", street: "humphrey street" });
  assert.deepEqual(B.parseAddress("#9, Pine St"), { number: 9, suffix: "", street: "Pine St" });
  assert.deepEqual(B.parseAddress("Humphrey St"), { number: null, suffix: "", street: "Humphrey St" });
});

test("normalize treats suffix spellings alike", () => {
  assert.equal(B.normalize("Humphrey Street"), B.normalize("humphrey st."));
  assert.equal(B.normalize("Sampson Avenue Extension"), B.normalize("Sampson Avenue Ext"));
  assert.equal(B.normalize("Littles Point Road"), B.normalize("Littles Point Rd"));
});

// ---------------------------------------------------------------- street matching

test("matchStreet: exact, suffix-less, typo, ambiguous, none", () => {
  assert.equal(B.matchStreet(data, "walker road").street.name, "Walker Rd");
  assert.equal(B.matchStreet(data, "Puritan").kind, "ambiguous"); // Ave, Ln, Park, Rd
  assert.equal(B.matchStreet(data, "Humphrey").kind, "ambiguous"); // St, Ter
  const typo = B.matchStreet(data, "Humphry St");
  assert.equal(typo.kind, "match");
  assert.equal(typo.street.name, "Humphrey St");
  assert.equal(B.matchStreet(data, "Monument Avenue").street.name, "Monument Ave");
  assert.equal(B.matchStreet(data, "Main St").kind, "none");
});

test("every directory street matches itself", () => {
  for (const s of data.streets) {
    const m = B.matchStreet(data, s.name);
    assert.equal(m.kind, "match", s.name);
    assert.equal(m.street.name, s.name);
  }
});

test("suggest", () => {
  assert.deepEqual(B.suggest(data, "42 hum").map((s) => s.name), ["Humphrey St", "Humphrey Ter"]);
  assert.deepEqual(B.suggest(data, "4"), []);
});

// ---------------------------------------------------------------- rules

test("lookup finds ranged, odd/even and rear rules", () => {
  const r1 = B.lookup(data, "42 Humphrey St");
  assert.equal(r1.rule.label, "#2-84 (even)");
  assert.equal(r1.rule.week, "B");
  assert.equal(B.lookup(data, "267 Humphrey St").rule.label, "#193-267 (odd)");
  assert.equal(B.lookup(data, "267R Humphrey St").rule.label, "#267R (rear)");
  assert.equal(B.lookup(data, "120 Walker Rd").rule.label, "#100-166 (even)");
  assert.equal(B.lookup(data, "8 Puritan Rd").rule.label, "All");
});

test("lookup: not listed shows same-parity ranges", () => {
  const r = B.lookup(data, "301 Humphrey St");
  assert.equal(r.status, "not-listed");
  assert.ok(r.listed.every((x) => x.parity !== "even"));
  assert.equal(B.lookup(data, "15 Walker Rd").status, "not-listed");
});

test("lookup: missing number", () => {
  assert.equal(B.lookup(data, "Humphrey St").status, "need-number");
  assert.equal(B.lookup(data, "Puritan Rd").status, "ok"); // "All" street: number not needed
  assert.equal(B.lookup(data, "").status, "empty");
  assert.equal(B.lookup(data, "42").status, "need-street");
});

// ---------------------------------------------------------------- dates

test("todayIn uses the given time zone", () => {
  // 2027-01-19 03:00 UTC is still Jan 18 in New York.
  assert.equal(B.todayIn("America/New_York", new Date("2027-01-19T03:00:00Z")), "2027-01-18");
  assert.equal(B.todayIn("America/New_York", new Date("2027-01-19T06:00:00Z")), "2027-01-19");
});

test("MLK Day week: Tuesday B moves to Wednesday, trash only", () => {
  const { p } = pickup("42 Humphrey St", "2027-01-18");
  assert.equal(p.date, "2027-01-20");
  assert.equal(p.recycling, false);
  assert.equal(p.holiday, "MLK Day");
  assert.equal(p.isToday, false);
});

test("MLK Day week: Wednesday A moves to Thursday with recycling", () => {
  const { p } = pickup("120 Walker Rd", "2027-01-18");
  assert.equal(p.date, "2027-01-21");
  assert.equal(p.recycling, true);
});

test("pickup day shows today all day", () => {
  const { p } = pickup("42 Humphrey St", "2027-01-26");
  assert.equal(p.date, "2027-01-26");
  assert.equal(p.isToday, true);
  assert.equal(p.recycling, true);
  assert.equal(p.holiday, null);
});

test("day after pickup rolls to next week", () => {
  const { p } = pickup("42 Humphrey St", "2027-01-27");
  assert.equal(p.date, "2027-02-02");
  assert.equal(p.recycling, false);
});

test("holiday after your day does not delay you", () => {
  // Thanksgiving Thu Nov 25: Tuesday pickup unaffected, Friday moves to Saturday.
  assert.equal(pickup("42 Humphrey St", "2027-11-22").p.date, "2027-11-23");
  const fri = pickup("1 Young Ave", "2027-11-22").p; // Friday A
  assert.equal(fri.date, "2027-11-27");
  assert.equal(fri.holiday, "Thanksgiving");
});

test("weekend holidays are not marked, so no delay (July 4, 2027 is a Sunday)", () => {
  const { p } = pickup("8 Puritan Rd", "2027-07-04"); // Thursday B; week of Jul 4 is A
  assert.equal(p.date, "2027-07-08");
  assert.equal(p.holiday, null);
});

test("before the 2027 schedule: first pickup in January", () => {
  const { p } = pickup("42 Humphrey St", "2026-12-30");
  assert.equal(p.date, "2027-01-05");
  assert.equal(p.recycling, false);
  assert.equal(p.beforeSeason, true);
  assert.equal(pickup("42 Humphrey St", "2027-01-06").p.date, "2027-01-12");
});

test("after the 2027 schedule", () => {
  assert.equal(pickup("42 Humphrey St", "2028-01-02").p.status, "after-season");
  // Last covered week (Dec 26, Week B): Tuesday Dec 28 still answers.
  const { p } = pickup("42 Humphrey St", "2027-12-27");
  assert.equal(p.date, "2027-12-28");
  assert.equal(p.recycling, true);
});

test("every street rule yields a pickup every week of the year", () => {
  for (const s of data.streets) {
    for (const rule of s.rules) {
      let today = "2027-01-03";
      let recycling = 0;
      let count = 0;
      while (today <= "2027-12-31") {
        const p = B.nextPickup(data, rule, today);
        if (p.status !== "ok") break;
        assert.ok(p.date >= today);
        count++;
        if (p.recycling) recycling++;
        today = B.addDays(p.date, 1);
      }
      assert.equal(count, 52, `${s.name} ${rule.label}`);
      assert.equal(recycling, 26, `${s.name} ${rule.label}`);
    }
  }
});

test("schedule lists every pickup of the year", () => {
  const { r } = pickup("42 Humphrey St", "2027-01-18");
  const list = B.schedule(data, r.rule);
  assert.equal(list.length, 52);
  assert.equal(list.filter((p) => p.recycling).length, 26);
  assert.equal(list[0].date, "2027-01-05");
  const mlk = list.find((p) => p.holiday === "MLK Day");
  assert.equal(mlk.date, "2027-01-20");
  assert.equal(mlk.regular, "2027-01-19");
  // Matches nextPickup week by week.
  for (const p of list) assert.equal(B.nextPickup(data, r.rule, p.date).date, p.date);
  assert.ok(list.every((p, i) => i === 0 || p.date > list[i - 1].date));
});

test("wording helpers", () => {
  assert.equal(B.dayName("2027-01-20"), "Wednesday");
  assert.equal(B.shortDate("2027-09-12"), "9/12");
  assert.equal(B.pluralDay(2), "Tuesdays");
  assert.equal(B.monthName("2027-09-12"), "September");
});
