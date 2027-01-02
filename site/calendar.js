/* Calendar reminders: turns an address's pickup schedule into calendar events
 * and an iCalendar (.ics) file. Pure functions, like lookup.js, so the same
 * code can make the in-browser download and (later) the subscription feeds.
 *
 * Options:
 *   when  "before" (the day before pickup) or "of" (pickup day)
 *   time  "HH:MM" (24-hour) or "allday"
 *   from  optional "YYYY-MM-DD": leave out reminders before this day
 *   label optional text for the description, such as the street address
 *   host  domain used in event UIDs and the link in each description
 *   now   optional Date, for a stable DTSTAMP in tests
 */
(function (root, factory) {
  var B = typeof module === "object" && module.exports ? require("./lookup.js") : root.BinDay;
  var api = factory(B);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.BinDayCalendar = api;
})(typeof self !== "undefined" ? self : this, function (B) {
  "use strict";

  var WHEN = [
    { id: "before", label: "Day before" },
    { id: "of", label: "Day of" },
  ];
  var TIMES = {
    before: ["allday", "17:00", "18:00", "19:00", "20:00", "21:00"],
    of: ["allday", "05:00", "05:30", "06:00", "06:30", "07:00"],
  };
  var DEFAULT_TIME = { before: "19:00", of: "06:00" };
  // All-day events still alert: the evening before, or early on pickup day.
  var ALLDAY_ALERT = { before: "18:00", of: "06:00" };
  var DAYS3 = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

  function timeLabel(t) {
    if (t === "allday") return "All day";
    var h = parseInt(t.slice(0, 2), 10), m = t.slice(3);
    return (h % 12 || 12) + ":" + m + " " + (h < 12 ? "AM" : "PM");
  }

  function normalizeOpts(o) {
    var when = o && o.when === "of" ? "of" : "before";
    var time = o && TIMES[when].indexOf(o.time) >= 0 ? o.time : DEFAULT_TIME[when];
    return { when: when, time: time };
  }

  function what(p) { return p.recycling ? "Trash and recycling" : "Trash only"; }

  /* One event per pickup: the date (and time) to remind, and its wording. */
  function reminders(data, rule, opts) {
    var o = normalizeOpts(opts);
    return B.schedule(data, rule).map(function (p) {
      var date = o.when === "before" ? B.addDays(p.date, -1) : p.date;
      var title = what(p) + " on " + B.shortDate(p.date);   // the pickup date, even for day-before reminders
      var notes = [
        B.dayName(p.date) + " " + B.shortDate(p.date) + ": " + (p.recycling ? "trash and recycling (Week " + rule.week + ")" : "trash only") + ".",
      ];
      if (p.holiday) notes.push("Holiday week: " + p.holiday + " moves pickup from " + B.dayName(p.regular) + " to " + B.dayName(p.date) + ".");
      return { date: date, time: o.time === "allday" ? null : o.time, title: title, notes: notes, pickup: p };
    }).filter(function (e) { return !opts || !opts.from || e.date >= opts.from; });
  }

  // ---------------------------------------------------------------- .ics

  function esc(s) { return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n"); }

  // Lines longer than 75 octets are folded onto continuation lines (RFC 5545).
  function fold(line) {
    var out = [], cur = "", bytes = 0;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i], n = unescape(encodeURIComponent(ch)).length;
      if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
      cur += ch; bytes += n;
    }
    out.push(cur);
    return out.join("\r\n ");
  }

  function compact(iso) { return iso.replace(/-/g, ""); }
  function stamp(d) { return d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z"); }
  function addMinutes(t, n) {
    var m = parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3), 10) + n;
    return ("0" + Math.floor(m / 60)).slice(-2) + ("0" + (m % 60)).slice(-2) + "00";
  }

  var VTIMEZONE = [
    "BEGIN:VTIMEZONE", "TZID:America/New_York",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
    "END:VTIMEZONE",
  ];

  function feedName(rule, opts) {
    var o = normalizeOpts(opts);
    return DAYS3[rule.day] + "-" + rule.week.toLowerCase() + "-" + o.when + "-" + (o.time === "allday" ? "allday" : o.time.replace(":", "")) + ".ics";
  }

  function ics(data, rule, opts) {
    var o = normalizeOpts(opts);
    var host = (opts && opts.host) || "swampscottrecyclingschedule.com";
    var now = stamp((opts && opts.now) || new Date());
    var name = "Swampscott trash & recycling";
    var lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//" + host + "//Reminders//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      "X-WR-CALNAME:" + esc(name),
      "X-WR-CALDESC:" + esc("Unofficial reminders for " + B.pluralDay(rule.day) + ", Week " + rule.week + ". Not affiliated with the Town of Swampscott."),
      "X-WR-TIMEZONE:America/New_York", "REFRESH-INTERVAL;VALUE=DURATION:P1D", "X-PUBLISHED-TTL:P1D",
    ].concat(VTIMEZONE);
    reminders(data, rule, opts).forEach(function (e) {
      var desc = (opts && opts.label ? opts.label + ". " : "") + e.notes.join(" ") +
        " Unofficial: check the town's information if anything looks off. https://" + host + "/";
      lines.push("BEGIN:VEVENT",
        "UID:" + compact(e.pickup.date) + "-" + feedName(rule, o).replace(".ics", "") + "@" + host,
        "DTSTAMP:" + now);
      if (e.time) {
        lines.push("DTSTART;TZID=America/New_York:" + compact(e.date) + "T" + addMinutes(e.time, 0),
                   "DTEND;TZID=America/New_York:" + compact(e.date) + "T" + addMinutes(e.time, 15));
      } else {
        lines.push("DTSTART;VALUE=DATE:" + compact(e.date), "DTEND;VALUE=DATE:" + compact(B.addDays(e.date, 1)));
      }
      lines.push("SUMMARY:" + esc(e.title), "DESCRIPTION:" + esc(desc), "TRANSP:TRANSPARENT",
        "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(e.title),
        "TRIGGER;RELATED=START:" + (e.time ? "PT0M" : "PT" + parseInt(ALLDAY_ALERT[o.when], 10) + "H"),
        "END:VALARM", "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("\r\n") + "\r\n";
  }

  return {
    WHEN: WHEN, TIMES: TIMES, DEFAULT_TIME: DEFAULT_TIME, ALLDAY_ALERT: ALLDAY_ALERT,
    timeLabel: timeLabel, normalizeOpts: normalizeOpts, reminders: reminders, feedName: feedName, ics: ics,
  };
});
