/* Bin Day lookup logic: address parsing, street matching, and pickup dates.
 * Pure functions with no DOM access, so they run in the browser (window.BinDay)
 * and in Node tests (module.exports). Dates are "YYYY-MM-DD" strings, and
 * all date math is done in UTC so there are no DST or time-zone surprises.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BinDay = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------ streets

  // Every word maps to one canonical spelling. Directory names and user
  // input go through the same function, so "Humphrey Street" == "Humphrey St".
  var WORDS = {
    street: "st", str: "st", st: "st",
    avenue: "ave", av: "ave", ave: "ave",
    road: "rd", rd: "rd",
    lane: "ln", ln: "ln",
    terrace: "ter", terr: "ter", ter: "ter",
    circle: "cir", cir: "cir",
    court: "ct", ct: "ct",
    drive: "dr", dr: "dr",
    place: "pl", pl: "pl",
    point: "pt", pt: "pt",
    square: "sq", sq: "sq",
    crossing: "xing", xing: "xing",
    extension: "ext", ext: "ext",
  };
  var TYPES = { st: 1, ave: 1, rd: 1, ln: 1, ter: 1, cir: 1, ct: 1, dr: 1, pl: 1, pt: 1, sq: 1, xing: 1, ext: 1, way: 1, park: 1 };

  function normalize(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/['’.]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean)
      .map(function (w) { return WORDS[w] || w; })
      .join(" ");
  }

  // Name without a trailing street type: "humphrey st" -> "humphrey".
  function baseName(norm) {
    var parts = norm.split(" ");
    return parts.length > 1 && TYPES[parts[parts.length - 1]] ? parts.slice(0, -1).join(" ") : norm;
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  var indexCache = typeof WeakMap === "function" ? new WeakMap() : null;
  function streetIndex(data) {
    var idx = indexCache && indexCache.get(data);
    if (idx) return idx;
    idx = data.streets.map(function (s) {
      var norm = normalize(s.name);
      return { street: s, norm: norm, base: baseName(norm) };
    });
    if (indexCache) indexCache.set(data, idx);
    return idx;
  }

  /* Match free text to a directory street.
   * Returns {kind: "match", street, corrected?} | {kind: "ambiguous", options}
   *       | {kind: "none", options} | {kind: "empty"} */
  function matchStreet(data, query) {
    var q = normalize(query);
    if (!q) return { kind: "empty" };
    var idx = streetIndex(data);
    var i;
    for (i = 0; i < idx.length; i++) if (idx[i].norm === q) return { kind: "match", street: idx[i].street };

    // Street type left off or different: "humphrey" -> Humphrey St / Humphrey Ter.
    var qBase = baseName(q);
    var byBase = idx.filter(function (e) { return e.base === qBase; });
    if (byBase.length === 1) return { kind: "match", street: byBase[0].street, corrected: true };
    if (byBase.length > 1) return { kind: "ambiguous", options: byBase.map(function (e) { return e.street; }) };

    // Typos: closest name by edit distance. If a street type was typed, compare
    // full names (so "Humphry St" prefers Humphrey St over Humphrey Ter);
    // otherwise compare names without their type.
    var hasType = qBase !== q;
    var scored = idx.map(function (e) {
      return { e: e, d: hasType ? levenshtein(q, e.norm) : levenshtein(qBase, e.base) };
    }).sort(function (a, b) { return a.d - b.d || a.e.norm.localeCompare(b.e.norm); });
    var best = scored[0].d;
    var allowed = qBase.length <= 4 ? 1 : 2;
    var top = scored.filter(function (s) { return s.d === best; });
    if (best <= allowed && top.length === 1) return { kind: "match", street: top[0].e.street, corrected: true };
    if (best <= allowed) return { kind: "ambiguous", options: top.slice(0, 4).map(function (s) { return s.e.street; }) };
    return {
      kind: "none",
      options: scored.filter(function (s) { return s.d <= allowed + 2; }).slice(0, 3).map(function (s) { return s.e.street; }),
    };
  }

  /* Street-name suggestions while typing (the street part only). */
  function suggest(data, input, limit) {
    var parsed = parseAddress(input);
    var q = normalize(parsed.street);
    if (q.length < 2) return [];
    var idx = streetIndex(data);
    var starts = [], contains = [];
    idx.forEach(function (e) {
      if (e.norm.indexOf(q) === 0) starts.push(e.street);
      else if (e.norm.indexOf(" " + q) > 0) contains.push(e.street);
    });
    return starts.concat(contains).slice(0, limit || 5);
  }

  // ------------------------------------------------------------ addresses

  /* "42 Humphrey St" -> {number: 42, suffix: "", street: "Humphrey St"}
   * "267R Humphrey St" -> suffix "R". Without a number, number is null. */
  function parseAddress(input) {
    var s = String(input || "").trim();
    var m = /^#?\s*(\d+)([a-z])?(?:\s+|\s*,\s*|$)(.*)$/i.exec(s);
    if (!m) return { number: null, suffix: "", street: s };
    return { number: parseInt(m[1], 10), suffix: (m[2] || "").toUpperCase(), street: m[3].trim() };
  }

  function inRange(rule, n) {
    if (rule.from === undefined) return true;
    if (n < rule.from || n > rule.to) return false;
    if (rule.parity === "odd" && n % 2 === 0) return false;
    if (rule.parity === "even" && n % 2 === 1) return false;
    return true;
  }

  /* The directory rule that covers a house number, or null. */
  function findRule(street, number, suffix) {
    var i, r;
    if (suffix) {
      for (i = 0; i < street.rules.length; i++) {
        r = street.rules[i];
        if (r.suffix && r.suffix === suffix && inRange(r, number)) return r;
      }
    }
    for (i = 0; i < street.rules.length; i++) {
      r = street.rules[i];
      if (!r.suffix && inRange(r, number)) return r;
    }
    return null;
  }

  function formatAddress(number, suffix, street) {
    return (number !== null ? number + (suffix || "") + " " : "") + street.name;
  }

  /* Resolve free text to a directory rule.
   * status: ok | empty | street-not-found | ambiguous | need-number | not-listed */
  function lookup(data, input) {
    var p = parseAddress(input);
    if (!p.street && p.number === null) return { status: "empty" };
    if (!p.street) return { status: "need-street", number: p.number };
    var m = matchStreet(data, p.street);
    if (m.kind === "empty") return { status: "need-street", number: p.number };
    if (m.kind === "none") return { status: "street-not-found", query: p.street, number: p.number, suffix: p.suffix, options: m.options };
    if (m.kind === "ambiguous") return { status: "ambiguous", query: p.street, number: p.number, suffix: p.suffix, options: m.options };
    var street = m.street;
    if (p.number === null) {
      if (street.rules.length === 1 && street.rules[0].from === undefined) {
        return { status: "ok", street: street, number: null, suffix: "", rule: street.rules[0], address: street.name, corrected: !!m.corrected };
      }
      return { status: "need-number", street: street };
    }
    var rule = findRule(street, p.number, p.suffix);
    var address = formatAddress(p.number, p.suffix, street);
    if (!rule) {
      var parity = p.number % 2 ? "odd" : "even";
      var listed = street.rules.filter(function (r) { return !r.parity || r.parity === parity; });
      return { status: "not-listed", street: street, number: p.number, suffix: p.suffix, address: address, listed: listed, parity: parity };
    }
    return { status: "ok", street: street, number: p.number, suffix: p.suffix, rule: rule, address: address, corrected: !!m.corrected };
  }

  // ------------------------------------------------------------ dates

  function toDate(iso) { return new Date(iso + "T00:00:00Z"); }
  function toISO(d) { return d.toISOString().slice(0, 10); }
  function addDays(iso, n) { var d = toDate(iso); d.setUTCDate(d.getUTCDate() + n); return toISO(d); }
  function dayOfWeek(iso) { return toDate(iso).getUTCDay(); }
  function weekStart(iso) { return addDays(iso, -dayOfWeek(iso)); }

  /* Today's date in the given IANA time zone, e.g. "2027-01-18". */
  function todayIn(timeZone, now) {
    var parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(now || new Date());
    var get = function (t) { return parts.filter(function (p) { return p.type === t; })[0].value; };
    return get("year") + "-" + get("month") + "-" + get("day");
  }

  /* The pickup in the week starting Sunday `w` for a directory rule.
   * Holiday rule: each marked holiday on or before the regular pickup day in
   * the same week moves collection one day later. Weekend holidays are never
   * marked, so they never shift anything. Returns null for an unlettered week. */
  function pickupInWeek(data, rule, w) {
    var letter = data.weeks[w];
    if (!letter) return null;
    var regular = addDays(w, rule.day);
    var shift = 0, holiday = null;
    for (var d = addDays(w, 1); d <= regular; d = addDays(d, 1)) {
      if (data.holidays[d]) { shift++; holiday = data.holidays[d]; }
    }
    return {
      date: addDays(regular, shift),
      regular: regular,
      recycling: letter === rule.week,
      weekLetter: letter,
      holiday: holiday,
    };
  }

  /* Next pickup on or after `today` for a directory rule.
   * Returns {status: "ok", date, recycling, isToday, holiday, beforeSeason}
   *       | {status: "after-season"} */
  function nextPickup(data, rule, today) {
    var cov = data.coverage;
    if (today > cov.end) return { status: "after-season" };
    var w = weekStart(today);
    if (w < cov.start) w = cov.start;
    for (; w <= cov.end; w = addDays(w, 7)) {
      var p = pickupInWeek(data, rule, w);
      if (p && p.date >= today) {
        p.status = "ok";
        p.isToday = p.date === today;
        p.beforeSeason = today < cov.start;
        return p;
      }
    }
    return { status: "after-season" };
  }

  /* Every pickup in the calendar for a directory rule, in date order. */
  function schedule(data, rule) {
    var out = [];
    for (var w = data.coverage.start; w <= data.coverage.end; w = addDays(w, 7)) {
      var p = pickupInWeek(data, rule, w);
      if (p) out.push(p);
    }
    return out;
  }

  // ------------------------------------------------------------ wording

  var DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  function dayName(iso) { return DAY_NAMES[dayOfWeek(iso)]; }
  var MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function monthName(iso) { return MONTH_NAMES[toDate(iso).getUTCMonth()]; }
  function shortDate(iso) { var d = toDate(iso); return (d.getUTCMonth() + 1) + "/" + d.getUTCDate(); }
  function pluralDay(dayIndex) { return DAY_NAMES[dayIndex] + "s"; }

  return {
    normalize: normalize,
    matchStreet: matchStreet,
    suggest: suggest,
    parseAddress: parseAddress,
    findRule: findRule,
    lookup: lookup,
    todayIn: todayIn,
    addDays: addDays,
    weekStart: weekStart,
    nextPickup: nextPickup,
    schedule: schedule,
    dayName: dayName,
    shortDate: shortDate,
    monthName: monthName,
    pluralDay: pluralDay,
  };
});
