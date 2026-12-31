/* Lookup UI. Screens:
 *   ask      – "I live at ___" form (+ saved addresses when there are any)
 *   answers  – one full-height page per saved address, swiped sideways
 *   miss     – the street exists but the house number isn't listed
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

  function footer() {
    return '<p class="foot">Unofficial. From the town\'s <a href="' + esc(D.sources.directory) + '">Street Directory</a> and ' +
      '<a href="' + esc(D.sources.calendar) + '">' + D.year + " Calendar</a>.</p>";
  }

  // Menu button (top left). menu.js opens the menu written into index.html.
  var MENU_BUTTON = '<button class="icon-btn" type="button" data-menu-open aria-label="Menu" aria-haspopup="dialog" aria-controls="menu" aria-expanded="false">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>';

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
  };

  function persist() {
    storageSet(KEY, state.saved);
    storageSet(PAGE_KEY, state.page);
  }

  function go(view, push) {
    state.view = view;
    if (push) history.pushState({ view: view }, "");
    render();
  }

  window.addEventListener("popstate", function (e) {
    var v = e.state && e.state.view;
    state.view = v === "ask" || v === "miss" ? v : state.saved.length ? "answers" : "ask";
    if (state.view === "miss" && !state.miss) state.view = "ask";
    render();
  });

  // ------------------------------------------------------------ ask

  function renderAsk() {
    var saved = state.saved;
    var top = saved.length ? '<button class="textbtn" type="button" data-act="done">Done</button>' : "";
    var savedHtml = "";
    if (saved.length) {
      savedHtml = '<section class="saved"><h2>Saved on this device</h2><ul>' +
        saved.map(function (a, i) {
          return '<li><button class="open" type="button" data-act="open" data-i="' + i + '">' + esc(a) + "</button>" +
            '<button class="remove" type="button" data-act="remove" data-i="' + i + '" aria-label="Remove ' + esc(a) + '">Remove</button></li>';
        }).join("") + "</ul></section>";
    }
    app.innerHTML =
      '<section class="view">' +
        '<div class="bar">' + MENU_BUTTON + top + "</div>" +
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
        footer() +
      "</section>";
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
        history.replaceState({ view: "answers" }, "");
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
          (r.options.length ? " Did you mean:" : " Check the spelling, or browse <a href=\"directory.html\">all streets</a>.") + "</p>" +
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
    var who = '<p class="small">You\'re <b>Week ' + r.rule.week + "</b>, normally <b>" + B.pluralDay(r.rule.day) + "</b>.</p>";
    if (p.status !== "ok") {
      return '<section class="view" aria-label="' + esc(address) + '">' + bar + '<div class="spacer"></div>' +
        '<div class="answer"><div class="rule"></div>' +
        '<p class="hero sm">No ' + (D.year + 1) + " calendar yet.</p>" +
        '<p class="line dim">This site only has the town\'s ' + D.year + ' schedule. Check the <a href="' + esc(D.sources.landing) + '">town page</a> for the new one.</p></div>' +
        '<div class="spacer"></div>' + who + "</section>";
    }
    var hero = p.isToday ? "Today." : B.dayName(p.date) + ".";
    var line = p.recycling
      ? 'Trash <span class="rec">and recycling.</span> <span class="dim">Both bins go out.</span>'
      : 'Just trash. <span class="dim">Not a recycling week.</span>';
    var pill = p.holiday ? '<span class="pill hol">' + esc(p.holiday) + " · one day late</span>" : "";
    var season = p.beforeSeason
      ? '<p class="small">The town\'s ' + D.year + " schedule starts " + B.shortDate(D.coverage.start) + ". This is its first pickup for you.</p>"
      : "";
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
      season +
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
    var dots = total > 1
      ? '<nav class="dots" aria-label="Saved addresses">' + saved.map(function (a, i) {
          return '<button type="button" data-act="page" data-i="' + i + '" aria-label="' + esc(a) + '"' +
            (i === state.page ? ' aria-current="true"' : "") + "></button>";
        }).join("") + "</nav>"
      : "";
    app.innerHTML = '<div class="pager' + (total > 1 ? " has-dots" : "") + '" id="pager">' + pages + "</div>" + dots;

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
        '<p class="small">Not sure? Republic Services: <b><a href="tel:+17812890500">781-289-0500</a></b> · <a href="' + esc(D.sources.landing) + '">Town page</a></p>' +
      "</section>";
  }

  // ------------------------------------------------------------ render + events

  function render() {
    if (state.view === "answers" && !state.saved.length) state.view = "ask";
    state.renderedFor = today();
    if (state.view === "answers") renderAnswers();
    else if (state.view === "miss" && state.miss) renderMiss();
    else renderAsk();
    window.scrollTo(0, 0);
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
    } else if (act === "done") {
      go("answers", true);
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
    } else if (act === "page") {
      var pager = document.getElementById("pager");
      if (pager) pager.scrollTo({ left: i * pager.clientWidth });
    }
  });

  // "Your bin day" in the menu: back to the answers instead of reloading.
  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest('#menu a[aria-current="page"]') && state.saved.length && state.view !== "answers") {
      go("answers", true);
    }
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

  state.view = state.saved.length ? "answers" : "ask";
  history.replaceState({ view: state.view }, "");
  render();
})();
