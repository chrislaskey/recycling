/* Lookup UI. Screens:
 *   ask      – "I live at ___" form (+ saved addresses when there are any)
 *   answers  – one full-height page per saved address, swiped sideways
 *   miss     – the street exists but the house number isn't listed
 *   install  – how to add the site to a phone's home screen (#install)
 *   about    – who made this and why (#about)
 *   reminders – add pickup reminders to your own calendar (#reminders)
 * Overlays: the menu, and the schedule (every pickup of the year for one
 * address, at #schedule so the back button closes it).
 * Saved addresses live in localStorage on this device only.
 * Testing: add ?date=YYYY-MM-DD to pretend it's another day.
 */
(function () {
  "use strict";

  var D = window.BINDAY_DATA;
  var B = window.BinDay;
  var app = document.getElementById("app");
  var KEY = "binday.addresses.v1";
  var PAGE_KEY = "binday.page.v1";
  var REMIND_KEY = "binday.reminder.v1";
  var C = window.BinDayCalendar;
  var DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // ------------------------------------------------------------ helpers

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function storageGet(key, fallback) {
    try {
      var v = JSON.parse(localStorage.getItem(key));
      return v === null || v === undefined ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode: just don't persist */ }
  }

  function loadSaved() {
    var list = storageGet(KEY, []);
    return Array.isArray(list) ? list.filter(function (x) { return typeof x === "string" && x; }) : [];
  }

  var dateOverride = new URLSearchParams(location.search).get("date");
  function today() {
    return /^\d{4}-\d{2}-\d{2}$/.test(dateOverride || "") ? dateOverride : B.todayIn(D.timezone);
  }

  function rangeLabel(rule) {
    return rule.label.replace(/-/g, "–").replace(/\((odd|even|rear)\)/, "$1");
  }

  // Menu button (top left). menu.js opens the menu written into index.html.
  var MENU_BUTTON = '<button class="icon-btn" type="button" data-menu-open aria-label="Menu" aria-haspopup="dialog" aria-controls="menu" aria-expanded="false">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5h16M4 15.5h16"/></svg></button>';

  // Top bar: menu on the left, the address (tap to change it) on the right.
  function topBar(address, act) {
    var right = address
      ? '<button class="addr" type="button" data-act="' + act + '" aria-label="' + esc(address) + ', change address">' + esc(address) + "</button>"
      : "";
    return '<div class="bar">' + MENU_BUTTON + right + "</div>";
  }

  // ------------------------------------------------------------ state

  var state = {
    view: "ask",
    saved: loadSaved(),
    page: storageGet(PAGE_KEY, 0) || 0,
    askValue: "",
    askMessage: "",
    miss: null,
    renderedFor: null,
    remindFor: null,   // which saved address the reminders page is for (index)
    remind: C.normalizeOpts(storageGet(REMIND_KEY, {})),
  };

  function persist() {
    storageSet(KEY, state.saved);
    storageSet(PAGE_KEY, state.page);
  }

  // These pages have their own URLs (#about, ...); the rest share one.
  var PAGES = { about: 1, install: 1, reminders: 1 };
  function urlFor(view) {
    return location.pathname + location.search + (PAGES[view] ? "#" + view : "");
  }
  function pageFromHash() {
    var h = location.hash.replace(/^#/, "");
    return PAGES[h] ? h : null;
  }
  function homeView() { return state.saved.length ? "answers" : "ask"; }

  function go(view, push) {
    state.view = view;
    if (push) history.pushState({ view: view }, "", urlFor(view));
    else history.replaceState({ view: view }, "", urlFor(view));
    render();
  }

  window.addEventListener("popstate", function (e) {
    if (skipPop) { skipPop = false; return; }
    // Back from the schedule overlay: just close it.
    var toSheet = e.state && e.state.sheet === "schedule";
    if (sheetEl && sheetEl.open && !toSheet) { sheetPushed = false; sheetEl.close(); return; }
    if (toSheet) { state.view = "answers"; render(); openSchedule(state.page, false); return; }
    var v = (e.state && e.state.view) || pageFromHash();
    state.view = v === "ask" || v === "miss" || PAGES[v] ? v : homeView();
    if (state.view === "miss" && !state.miss) state.view = "ask";
    render();
  });
  // Someone edits the URL to #about, #install or #reminders by hand.
  window.addEventListener("hashchange", function () {
    var v = pageFromHash();
    if (v && v !== state.view) { state.view = v; render(); }
  });

  // ------------------------------------------------------------ dots

  /* One dot per saved address, then a + for the lookup. Shown on the answer
   * pages (current = the page in view) and on the lookup (current = null, so
   * the + is current). The + is a tap target, never a swipe page. */
  function dotsHtml(current) {
    // A lone + with no dots looks odd, so show nothing until there's an address.
    if (!state.saved.length) return "";
    var onAnswers = current !== null;
    return '<nav class="dots" aria-label="Saved addresses">' +
      state.saved.map(function (a, i) {
        return '<button type="button" data-act="' + (onAnswers ? "page" : "open") + '" data-i="' + i + '" aria-label="' + esc(a) + '"' +
          (i === current ? ' aria-current="true"' : "") + "></button>";
      }).join("") +
      '<button type="button" class="add" data-act="add" aria-label="Add another address"' +
        (onAnswers ? "" : ' aria-current="true"') + "></button>" +
      "</nav>";
  }

  // ------------------------------------------------------------ ask

  function renderAsk() {
    var saved = state.saved;
    var savedHtml = "";
    if (saved.length) {
      savedHtml = '<section class="saved"><h2>Saved on this device</h2><ul>' +
        saved.map(function (a, i) {
          return '<li><button class="open" type="button" data-act="open" data-i="' + i + '">' + esc(a) + "</button>" +
            '<button class="remove" type="button" data-act="remove" data-i="' + i + '" aria-label="Remove ' + esc(a) + '">Remove</button></li>';
        }).join("") + "</ul></section>";
    }
    app.innerHTML =
      '<section class="view' + (state.saved.length ? " has-dots" : "") + '">' +
        '<div class="bar">' + MENU_BUTTON + "</div>" +
        '<div class="spacer"></div>' +
        '<h1 class="hero sm">Which bins go out this week?</h1>' +
        '<form class="ask-form" novalidate autocomplete="on">' +
          '<label class="line dim ask-label" for="addr">I live at</label>' +
          '<div class="input-line">' +
            '<input id="addr" name="addr" type="text" autocomplete="address-line1" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="42 Humphrey St" value="' + esc(state.askValue) + '">' +
            '<button class="go" type="submit" aria-label="Look up">→</button>' +
          "</div>" +
          '<ul class="suggestions" id="suggestions"></ul>' +
        "</form>" +
        '<div id="message">' + state.askMessage + "</div>" +
        '<div class="spacer"></div>' +
        savedHtml +
      "</section>" +
      dotsHtml(null);
    if (window.BinDayTheme) window.BinDayTheme.sync();
  }

  function showSuggestions(value) {
    var list = document.getElementById("suggestions");
    if (!list) return;
    var p = B.parseAddress(value);
    var items = B.suggest(D, value, 5);
    // Hide once the typed street already is a full street name.
    if (items.length === 1 && B.normalize(items[0].name) === B.normalize(p.street)) items = [];
    list.innerHTML = items.map(function (s) {
      var fill = (p.number !== null ? p.number + p.suffix + " " : "") + s.name;
      return '<li><button type="button" data-act="fill" data-value="' + esc(fill) + '">' + esc(s.name) + "</button></li>";
    }).join("");
  }

  function choicesHtml(options, number, suffix) {
    return '<div class="choices">' + options.map(function (s) {
      var fill = (number !== null && number !== undefined ? number + (suffix || "") + " " : "") + s.name;
      return '<button class="choice" type="button" data-act="fill" data-value="' + esc(fill) + '">' + esc(s.name) + "</button>";
    }).join("") + "</div>";
  }

  function submit(value) {
    state.askValue = value;
    var r = B.lookup(D, value);
    var msg = "";
    switch (r.status) {
      case "ok":
        var lower = r.address.toLowerCase();
        state.saved = [r.address].concat(state.saved.filter(function (a) { return a.toLowerCase() !== lower; }));
        state.page = 0;
        state.askValue = "";
        state.askMessage = "";
        persist();
        go("answers", false);
        return;
      case "not-listed":
        state.miss = r;
        state.askMessage = "";
        go("miss", true);
        return;
      case "ambiguous":
        msg = '<p class="message">Which one?</p>' + choicesHtml(r.options, r.number, r.suffix);
        break;
      case "street-not-found":
        msg = '<p class="message">We couldn\'t find “' + esc(r.query) + '” in the town\'s list.' +
          (r.options.length ? " Did you mean:" : " Check the spelling and try again.") + "</p>" +
          (r.options.length ? choicesHtml(r.options, r.number, r.suffix) : "");
        break;
      case "need-number":
        msg = '<p class="message">' + esc(r.street.name) + " is split by house number. Add yours, like “12 " + esc(r.street.name) + "”.</p>";
        break;
      default:
        msg = '<p class="message">Type your house number and street, like “42 Humphrey St”.</p>';
    }
    state.askMessage = msg;
    renderAsk();
    var input = document.getElementById("addr");
    if (input) input.focus();
  }

  // ------------------------------------------------------------ answers

  function answerPage(address, i, total) {
    var bar = topBar(address, "edit");
    var r = B.lookup(D, address);
    if (r.status !== "ok") {
      return '<section class="view" aria-label="' + esc(address) + '">' + bar + '<div class="spacer"></div>' +
        '<p class="hero sm">Can\'t find this one anymore.</p>' +
        '<p class="line dim">The town\'s directory may have changed. Tap the address to remove it and look it up again.</p>' +
        '<div class="spacer"></div></section>';
    }
    var p = B.nextPickup(D, r.rule, today());
    var who = '<p class="small">' + weekLine(r.rule) +
      ' <a class="sched-link" href="#schedule" data-act="schedule" data-i="' + i + '">View schedule.</a></p>';
    if (p.status !== "ok") {
      return '<section class="view" aria-label="' + esc(address) + '">' + bar + '<div class="spacer"></div>' +
        '<div class="answer"><div class="rule"></div>' +
        '<p class="hero sm">No ' + (D.year + 1) + " calendar yet.</p>" +
        '<p class="line dim">This site only has the town\'s ' + D.year + ' schedule. Check the <a href="' + esc(D.sources.landing) + '">town page</a> for the new one.</p></div>' +
        '<div class="spacer"></div>' + who + "</section>";
    }
    var hero = p.isToday ? "Today." : B.dayName(p.date) + ".";
    var on = ' on <span class="date">' + B.dayName(p.date).slice(0, 3) + " " + B.shortDate(p.date) + "</span>.";
    var line = p.recycling
      ? 'Trash <span class="rec">and recycling</span>' + on + ' <span class="dim">Both bins go out.</span>'
      : "Just trash" + on + ' <span class="dim">Not a recycling week.</span>';
    var pill = p.holiday ? '<span class="pill hol">' + esc(p.holiday) + " · one day late</span>" : "";
    return '<section class="view" aria-label="' + esc(address) + (total > 1 ? ", " + (i + 1) + " of " + total : "") + '">' +
      bar +
      '<div class="spacer"></div>' +
      '<div class="answer">' +
        '<div class="rule"></div>' +
        '<h1 class="hero">' + hero + "</h1>" +
        '<p class="line">' + line + "</p>" +
        pill +
      "</div>" +
      '<div class="spacer"></div>' +
      who +
    "</section>";
  }

  // Position the pager without the smooth-scroll animation used for swipes and dots.
  function jumpTo(pager, page) {
    pager.style.scrollBehavior = "auto";
    pager.scrollLeft = page * pager.clientWidth;
    pager.style.scrollBehavior = "";
  }

  function renderAnswers() {
    var saved = state.saved;
    var total = saved.length;
    if (state.page >= total) state.page = 0;
    var pages = saved.map(function (a, i) { return answerPage(a, i, total); }).join("");
    app.innerHTML = '<div class="pager has-dots" id="pager">' + pages + "</div>" + dotsHtml(state.page);

    var pager = document.getElementById("pager");
    jumpTo(pager, state.page);
    var ticking = false;
    pager.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        ticking = false;
        var i = Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth));
        if (i !== state.page) {
          state.page = i;
          storageSet(PAGE_KEY, i);
          var btns = app.querySelectorAll(".dots button");
          for (var k = 0; k < btns.length; k++) {
            if (k === i) btns[k].setAttribute("aria-current", "true");
            else btns[k].removeAttribute("aria-current");
          }
        }
      });
    }, { passive: true });
  }

  // ------------------------------------------------------------ not listed

  function renderMiss() {
    var r = state.miss;
    var num = r.number + (r.suffix || "");
    var split = r.street.rules.length > 1;
    var intro = split
      ? esc(r.street.name) + " is split by house number, and " + esc(num) + " isn't in the listed ranges" +
        (r.listed.length < r.street.rules.length ? ". These are the " + r.parity + "-numbered ones:" : ":")
      : esc(num) + " isn't in the listed range for " + esc(r.street.name) + ":";
    var ranges = r.listed.map(function (rule) {
      return "<li><span>" + esc(rangeLabel(rule)) + "</span>" + DAY_NAMES[rule.day] + " · Week " + rule.week + "</li>";
    }).join("");
    app.innerHTML =
      '<section class="view">' +
        topBar(r.address, "retry") +
        '<div class="spacer"></div>' +
        '<h1 class="hero sm">Hmm. Not in the town\'s list.</h1>' +
        '<p class="line dim">' + intro + "</p>" +
        '<ul class="ranges">' + ranges + "</ul>" +
        '<button class="secondary" type="button" data-act="retry">Try another address</button>' +
        '<div class="spacer"></div>' +
        '<p class="small">Not sure? Check the town\'s <a href="' + esc(D.sources.landing) + '">Trash &amp; Recycling Information</a> page.</p>' +
      "</section>";
  }

  // ------------------------------------------------------------ schedule

  function weekLine(rule) {
    return "You\'re <b>Week " + rule.week + "</b>, normally <b>" + B.pluralDay(rule.day) + "</b>.";
  }

  var sheetEl = document.getElementById("schedule");
  var sheetPushed = false;   // did opening it add a history entry?
  var skipPop = false;       // closing popped that entry; nothing to redraw

  /* The schedule overlay: every pickup of the year for saved address i, by
   * month. Past weeks fade; the next pickup is marked and scrolled into view. */
  function openSchedule(i, push) {
    if (!sheetEl || !state.saved.length) return;
    state.page = i >= 0 && i < state.saved.length ? i : 0;
    persist();
    var address = state.saved[state.page];
    var r = B.lookup(D, address);
    if (r.status !== "ok") return;
    var t = today();
    var next = B.nextPickup(D, r.rule, t);
    var nextDate = next.status === "ok" ? next.date : null;
    var months = [], month = null;
    B.schedule(D, r.rule).forEach(function (p) {
      var name = B.monthName(p.date);
      if (!month || month.name !== name) { month = { name: name, rows: [] }; months.push(month); }
      var cls = p.date < t ? "past" : p.date === nextDate ? "next" : "";
      var tag = p.date === nextDate ? '<span class="tag">' + (p.date === t ? "Today" : "Next") + "</span>" : "";
      month.rows.push(
        '<li' + (cls ? ' class="' + cls + '"' : "") + (cls === "next" ? ' id="sched-next" aria-current="date"' : "") + ">" +
          '<span class="when"><b>' + B.dayName(p.date).slice(0, 3) + "</b> " + B.shortDate(p.date) + "</span>" +
          '<span class="what">' + (p.recycling ? 'Trash <span class="rec">and recycling</span>' : "Trash") +
            (p.holiday ? '<span class="hol-note">' + esc(p.holiday) + " · one day late</span>" : "") + "</span>" +
          tag +
        "</li>");
    });
    sheetEl.setAttribute("aria-label", D.year + " schedule for " + address);
    sheetEl.innerHTML =
      '<div class="sheet-inner">' +
        '<div class="sheet-top">' +
          '<button class="icon-btn" type="button" data-sheet-close aria-label="Close schedule">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
          '<span class="sheet-addr">' + esc(address) + "</span>" +
        "</div>" +
        '<div class="rule"></div>' +
        '<h1 class="hero sm">' + D.year + " schedule.</h1>" +
        '<p class="small">' + weekLine(r.rule) +
          ' <a class="sched-link" href="#reminders" data-sheet-act="reminders">Add reminders to your calendar.</a></p>' +
        months.map(function (m) {
          return '<section class="sched-month"><h2>' + m.name + '</h2><ol class="sched-list">' + m.rows.join("") + "</ol></section>";
        }).join("") +
      "</div>";
    if (!sheetEl.open) {
      if (sheetEl.showModal) sheetEl.showModal();
      else sheetEl.setAttribute("open", "");
    }
    var url = urlFor("answers") + "#schedule";
    var hs = { view: "answers", sheet: "schedule" };
    if (push) history.pushState(hs, "", url);
    else history.replaceState(hs, "", url);
    sheetPushed = !!push;
    var closeBtn = sheetEl.querySelector("[data-sheet-close]");
    if (closeBtn) closeBtn.focus();
    sheetEl.scrollTop = 0;
    var el = document.getElementById("sched-next");
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "center" });
  }

  if (sheetEl) {
    sheetEl.addEventListener("click", function (e) {
      if (e.target.closest("[data-sheet-close]")) sheetEl.close ? sheetEl.close() : sheetEl.removeAttribute("open");
      if (e.target.closest('[data-sheet-act="reminders"]')) {
        // Swap the #schedule history entry for #reminders, so back returns to the answer.
        e.preventDefault();
        state.remindFor = state.page;
        sheetPushed = false;
        sheetEl.close ? sheetEl.close() : sheetEl.removeAttribute("open");
        go("reminders", false);
      }
    });
    // However it closed (X, Esc), drop the #schedule entry and return focus.
    sheetEl.addEventListener("close", function () {
      if (location.hash === "#schedule") {
        if (sheetPushed) { skipPop = true; history.back(); }
        else history.replaceState({ view: state.view }, "", urlFor(state.view));
      }
      sheetPushed = false;
      var link = app.querySelector('.sched-link[data-i="' + state.page + '"]');
      if (link) link.focus({ preventScroll: true });
    });
  }

  // ------------------------------------------------------------ install + about

  // External links open in a new tab, with the site they go to underneath.
  function extLink(href, label, tag) {
    var site = href.replace(/^(https?:\/\/)(www\.)?([^\/]+).*$/, "$1$3");
    return '<li><a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' +
      '<span class="ext-text"><span>' + label + '</span><span class="ext-url">' + esc(site) + "</span></span>" +
      (tag ? '<span class="tag">' + tag + "</span>" : "") +
      '<span class="sr-only"> (opens in a new tab)</span></a></li>';
  }
  function townLinks() {
    return "<ul>" +
      extLink(D.sources.landing, "Town Trash &amp; Recycling Information") +
      extLink(D.sources.directory, "Street Directory", "PDF") +
      extLink(D.sources.calendar, D.year + " Collection Calendar", "PDF") +
      "</ul>";
  }

  var SHARE_ICON = '<svg class="inline-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5M7 11H5.5v9.5h13V11H17"/></svg>';

  function installed() {
    return navigator.standalone === true ||
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  }

  var INSTALL_TABS = [
    { id: "ios", label: "iPhone and iPad", steps: [
      "Open this page in <b>Safari</b>.",
      "Tap the button just to the <b>left of the web address</b>.",
      "Tap <b>Share</b> " + SHARE_ICON + ".",
      "Tap <b>View More</b>.",
      "Scroll down and tap <b>Add to Home Screen</b>.",
      "Leave <b>Open as Web App</b> on, then tap <b>Add</b>.",
    ] },
    { id: "android", label: "Android", steps: [
      "Open this page in <b>Chrome</b>.",
      "Tap the <b>⋮</b> menu in the top right.",
      "Tap <b>Add to Home screen</b> or <b>Install app</b>.",
      "Tap <b>Install</b> or <b>Add</b>.",
    ] },
  ];

  function renderInstall() {
    // iPhone starts highlighted, but no steps show until a tab is tapped.
    if (!state.installTab) state.installTab = "ios";
    var tabs = INSTALL_TABS.map(function (t) {
      var on = t.id === state.installTab;
      return '<button type="button" role="tab" id="tab-' + t.id + '" aria-controls="panel-' + t.id + '"' +
        ' aria-selected="' + on + '" tabindex="' + (on ? 0 : -1) + '" data-act="tab" data-tab="' + t.id + '">' + t.label + "</button>";
    }).join("");
    var panels = INSTALL_TABS.map(function (t) {
      return '<section class="howto" role="tabpanel" id="panel-' + t.id + '" aria-labelledby="tab-' + t.id + '"' +
        (state.installOpen && t.id === state.installTab ? "" : " hidden") + '><ol class="steps">' +
        t.steps.map(function (x) { return "<li>" + x + "</li>"; }).join("") + "</ol>" +
        "</section>";
    }).join("");
    app.innerHTML =
      '<section class="view page">' +
        topBar() +
        '<div class="rule"></div>' +
        '<h1 class="hero sm">Put it on your home screen.</h1>' +
        '<p class="line dim">It opens straight to your address, full screen, like your other apps. Nothing to download from an app store.</p>' +
        (installed() ? '<p class="line">You\'re already using it from your home screen.</p>' : "") +
        '<div class="tabs" role="tablist" aria-label="Phone">' + tabs + "</div>" +
        panels +
      "</section>";
  }

  // Switch install tabs in place (no re-render), so focus stays on the tab.
  function selectTab(id, focus) {
    state.installTab = id;
    state.installOpen = true;
    INSTALL_TABS.forEach(function (t) {
      var tab = document.getElementById("tab-" + t.id);
      var panel = document.getElementById("panel-" + t.id);
      if (!tab || !panel) return;
      var on = t.id === id;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panel.hidden = !on;
      if (on && focus) tab.focus();
    });
  }

  function renderAbout() {
    app.innerHTML =
      '<section class="view page">' +
        topBar() +
        '<div class="rule"></div>' +
        '<h1 class="hero sm">About.</h1>' +
        '<p class="line">This is an unofficial site, not made by or affiliated with the Town of Swampscott.</p>' +
        '<p class="line">Built by a Swampscott resident to make it easier to keep track. Made available to others in case it may help them too.</p>' +
        '<p class="line dim">Note: When in doubt, refer to the town links for official information. Data may become out of date.</p>' +
      "</section>";
  }

  // ------------------------------------------------------------ reminders

  // Subscription feeds are static files, one per weekday, week and reminder choice.
  function feedUrls(rule) {
    var web = /^https?:$/.test(location.protocol) && location.host;
    var path = (web ? location.host + location.pathname.replace(/[^\/]*$/, "") : "swampscottrecyclingschedule.com/") +
      "cal/" + C.feedName(rule, state.remind);
    return {
      webcal: "webcal://" + path,
      google: "https://calendar.google.com/calendar/render?cid=" + encodeURIComponent("webcal://" + path),
    };
  }

  function selectField(id, label, options, value) {
    return '<div class="field"><label class="field-label" for="' + id + '">' + label + "</label>" +
      '<div class="select-line"><select id="' + id + '">' +
      options.map(function (o) {
        return '<option value="' + esc(o.value) + '"' + (o.value === String(value) ? " selected" : "") + ">" + esc(o.label) + "</option>";
      }).join("") + "</select></div></div>";
  }

  function renderReminders() {
    var head = '<section class="view page reminders">' + topBar() +
      '<div class="rule"></div><h1 class="hero sm">Add calendar reminders.</h1>';
    if (!state.saved.length) {
      app.innerHTML = head +
        '<p class="line dim">Add events to your calendar app. Look up your address first, then come back here.</p>' +
        '<button class="secondary" type="button" data-act="add">Look up an address</button></section>';
      return;
    }
    var i = state.remindFor !== null && state.remindFor < state.saved.length ? state.remindFor : state.page;
    if (!(i >= 0 && i < state.saved.length)) i = 0;
    state.remindFor = i;
    var address = state.saved[i];
    var r = B.lookup(D, address);
    var o = state.remind;

    var addrField = state.saved.length > 1
      ? selectField("rem-addr", "Address", state.saved.map(function (a, k) { return { value: String(k), label: a }; }), i)
      : '<div class="field"><span class="field-label">Address</span><p class="field-static">' + esc(address) + "</p></div>";
    var fields = addrField +
      selectField("rem-when", "Remind me", C.WHEN.map(function (w) { return { value: w.id, label: w.label }; }), o.when) +
      selectField("rem-time", "Time", C.TIMES[o.when].map(function (t) { return { value: t, label: C.timeLabel(t) }; }), o.time);

    if (r.status !== "ok") {
      app.innerHTML = head + fields + '<p class="line dim">Can\'t find this address in the town\'s list anymore.</p></section>';
      return;
    }
    var upcoming = C.reminders(D, r.rule, { when: o.when, time: o.time, from: today() }).slice(0, 3);
    var timeText = o.time === "allday" ? "All day · alert " + C.timeLabel(C.ALLDAY_ALERT[o.when]) : C.timeLabel(o.time);
    var preview = upcoming.length
      ? '<section class="rem-preview"><h2>Preview</h2><ol class="sched-list">' + upcoming.map(function (e) {
          return "<li>" +
            '<span class="when"><b>' + B.dayName(e.date).slice(0, 3) + "</b> " + B.shortDate(e.date) + "</span>" +
            '<span class="what">' + esc(e.title) + '<span class="rem-time">' + timeText + "</span>" +
              (e.pickup.holiday ? '<span class="hol-note">' + esc(e.pickup.holiday) + " · one day late</span>" : "") + "</span>" +
          "</li>";
        }).join("") + "</ol></section>"
      : '<p class="line dim">No more pickups in the ' + D.year + " schedule.</p>";
    var urls = feedUrls(r.rule);
    // Each option: title and note on the left, the lookup page's round button (with a +) on the right.
    var PLUS = '<span class="go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>';
    var opt = function (tagOpen, tagClose, title, sub) {
      return "<li>" + tagOpen + '<span class="ext-text"><span>' + title + '</span><span class="ext-url">' + sub + "</span></span>" + PLUS + tagClose + "</li>";
    };
    app.innerHTML = head +
      '<p class="line dim">Add events to your calendar app.</p>' +
      '<div class="rem-fields">' + fields + "</div>" +
      preview +
      '<section class="menu-section rem-add"><h2>Add to your calendar</h2><ul>' +
        opt('<a href="' + esc(urls.webcal) + '">', "</a>", "Apple Calendar or Outlook", "Subscribes, so it stays up to date.") +
        opt('<a href="' + esc(urls.google) + '" target="_blank" rel="noopener noreferrer">', '<span class="sr-only"> (opens in a new tab)</span></a>',
          "Google Calendar", "Subscribes. Google uses its own alert settings.") +
        opt('<button type="button" data-act="ics-download">', "</button>", "Download a file",
          "A one-time copy of the rest of " + D.year + ", for any calendar app.") +
      "</ul></section>" +
    "</section>";
  }

  function downloadIcs() {
    var address = state.saved[state.remindFor];
    var r = address && B.lookup(D, address);
    if (!r || r.status !== "ok") return;
    var text = C.ics(D, r.rule, { when: state.remind.when, time: state.remind.time, from: today(), label: address });
    var url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
    var a = document.createElement("a");
    a.href = url;
    a.download = "trash-reminders-" + D.year + ".ics";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }

  // Changing a dropdown redraws the page (time choices depend on "Remind me").
  app.addEventListener("change", function (e) {
    var id = e.target.id;
    if (id === "rem-addr") state.remindFor = parseInt(e.target.value, 10) || 0;
    else if (id === "rem-when") state.remind = C.normalizeOpts({ when: e.target.value, time: state.remind.time });
    else if (id === "rem-time") state.remind = C.normalizeOpts({ when: state.remind.when, time: e.target.value });
    else return;
    storageSet(REMIND_KEY, state.remind);
    renderReminders();
    var again = document.getElementById(id);
    if (again) again.focus();
  });

  // ------------------------------------------------------------ render + events

  function render() {
    if (state.view === "answers" && !state.saved.length) state.view = "ask";
    state.renderedFor = today();
    window.scrollTo(0, 0);
    if (state.view === "answers") renderAnswers();
    else if (state.view === "miss" && state.miss) renderMiss();
    else if (state.view === "install") renderInstall();
    else if (state.view === "about") renderAbout();
    else if (state.view === "reminders") renderReminders();
    else renderAsk();
  }

  app.addEventListener("click", function (e) {
    var el = e.target.closest("[data-act]");
    if (!el) return;
    var act = el.getAttribute("data-act");
    var i = parseInt(el.getAttribute("data-i"), 10);
    if (act === "edit") {
      state.askMessage = "";
      go("ask", true);
      var input = document.getElementById("addr");
      if (input && !state.saved.length) input.focus();
    } else if (act === "open") {
      state.page = i;
      persist();
      go("answers", true);
    } else if (act === "remove") {
      state.saved.splice(i, 1);
      if (state.page >= state.saved.length) state.page = 0;
      persist();
      renderAsk();
    } else if (act === "fill") {
      submit(el.getAttribute("data-value"));
    } else if (act === "retry") {
      state.askValue = state.miss ? state.miss.address : "";
      state.askMessage = "";
      go("ask", true);
      var inp = document.getElementById("addr");
      if (inp) { inp.focus(); inp.select(); }
    } else if (act === "schedule") {
      e.preventDefault();
      openSchedule(i, true);
    } else if (act === "add") {
      if (state.view !== "ask") {
        state.askValue = "";
        state.askMessage = "";
        go("ask", true);
      }
      var addInput = document.getElementById("addr");
      if (addInput) addInput.focus();
    } else if (act === "ics-download") {
      downloadIcs();
    } else if (act === "tab") {
      selectTab(el.getAttribute("data-tab"), false);
    } else if (act === "page") {
      var pager = document.getElementById("pager");
      if (pager) pager.scrollTo({ left: i * pager.clientWidth });
    }
  });

  // ------------------------------------------------------------ menu

  var menuEl = document.getElementById("menu");

  function renderMenu() {
    if (!menuEl) return;
    var current = function (on) { return on ? ' aria-current="page"' : ""; };
    var addrs = state.saved.length
      ? '<ul class="menu-addrs">' + state.saved.map(function (a, i) {
          return '<li><a href="index.html" data-menu-act="open" data-i="' + i + '"' +
            current(state.view === "answers" && state.page === i) + ">" + esc(a) + "</a></li>";
        }).join("") + "</ul>"
      : "";
    menuEl.innerHTML =
      '<div class="menu-inner">' +
        '<div class="menu-top"><button class="icon-btn" type="button" data-menu-close aria-label="Close menu">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>' +
        '<nav class="menu-links" aria-label="Addresses">' +
          '<a href="index.html" data-menu-act="ask"' + current(state.view === "ask") + ">Lookup address</a>" +
          addrs +
        "</nav>" +
        '<section class="menu-section" aria-label="This site"><ul>' +
          '<li><a href="#reminders" data-menu-act="page" data-view="reminders"' + current(state.view === "reminders") + ">Add calendar reminders</a></li>" +
          '<li><a href="#install" data-menu-act="page" data-view="install"' + current(state.view === "install") + ">Install app on your phone</a></li>" +
          '<li><a href="#about" data-menu-act="page" data-view="about"' + current(state.view === "about") + ">About</a></li>" +
          '<li class="menu-theme"><span>Theme</span>' +
            '<span class="theme-switch" role="group" aria-label="Theme">' +
              '<button type="button" data-set-theme="auto">Auto</button>' +
              '<button type="button" data-set-theme="light">Light</button>' +
              '<button type="button" data-set-theme="dark">Dark</button>' +
            "</span></li>" +
        "</ul></section>" +
        '<section class="menu-section"><h2>External links</h2>' + townLinks() + "</section>" +
        '<p class="menu-fine">Note: Not made by or affiliated with the Town of Swampscott. Information may be out of date. Always refer to the official town information.</p>' +
      "</div>";
    if (window.BinDayTheme) window.BinDayTheme.sync();
  }

  if (menuEl) {
    menuEl.addEventListener("menu:beforeopen", renderMenu);
    menuEl.addEventListener("click", function (e) {
      var el = e.target.closest("[data-menu-act]");
      if (!el) return;
      e.preventDefault();
      window.BinDayMenu.close();
      var act = el.getAttribute("data-menu-act");
      if (act === "ask") {
        state.askMessage = "";
        go("ask", true);
      } else if (act === "page") {
        if (el.getAttribute("data-view") === "reminders") state.remindFor = state.page;
        go(el.getAttribute("data-view"), true);
      } else {
        state.page = parseInt(el.getAttribute("data-i"), 10) || 0;
        persist();
        go("answers", true);
      }
    });
  }

  // Arrow keys move between install tabs.
  app.addEventListener("keydown", function (e) {
    if (!e.target.closest || !e.target.closest('[role="tab"]')) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    var ids = INSTALL_TABS.map(function (t) { return t.id; });
    var i = ids.indexOf(state.installTab) + (e.key === "ArrowRight" ? 1 : -1);
    selectTab(ids[(i + ids.length) % ids.length], true);
    e.preventDefault();
  });

  app.addEventListener("submit", function (e) {
    e.preventDefault();
    var input = document.getElementById("addr");
    submit(input ? input.value : "");
  });

  app.addEventListener("input", function (e) {
    if (e.target.id === "addr") {
      state.askValue = e.target.value;
      showSuggestions(e.target.value);
    }
  });

  // Keep the answer current if the page stays open past midnight.
  function refreshIfNewDay() {
    if (state.view === "answers" && state.renderedFor !== today()) render();
  }
  setInterval(refreshIfNewDay, 60 * 1000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) refreshIfNewDay();
  });
  window.addEventListener("resize", function () {
    var pager = document.getElementById("pager");
    if (pager) jumpTo(pager, state.page);
  });

  state.view = pageFromHash() || homeView();
  var startOnSchedule = location.hash === "#schedule" && state.saved.length;
  history.replaceState({ view: state.view }, "", urlFor(state.view));
  render();
  if (startOnSchedule) openSchedule(state.page, false);
})();
