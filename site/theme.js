/* Theme choice: "auto" (follow the system), "light" or "dark".
 * Load in <head> right after theme.css so the page never flashes the wrong theme.
 * Any button with data-set-theme="auto|light|dark" switches it. */
(function () {
  "use strict";
  var KEY = "binday.theme.v1";
  var root = document.documentElement;
  root.classList.add("js");

  function get() {
    try {
      var t = localStorage.getItem(KEY);
      return t === "light" || t === "dark" ? t : "auto";
    } catch (e) { return "auto"; }
  }

  function updateThemeColor() {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    var bg = getComputedStyle(root).getPropertyValue("--bg").trim();
    if (bg) meta.content = bg;
  }

  function sync() {
    var t = get();
    var buttons = document.querySelectorAll("[data-set-theme]");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute("aria-pressed", String(buttons[i].getAttribute("data-set-theme") === t));
    }
  }

  function apply(t) {
    if (t === "light" || t === "dark") root.setAttribute("data-theme", t);
    else root.removeAttribute("data-theme");
    updateThemeColor();
    sync();
  }

  function set(t) {
    try {
      if (t === "light" || t === "dark") localStorage.setItem(KEY, t);
      else localStorage.removeItem(KEY);
    } catch (e) { /* private mode: still switch for this page */ }
    apply(t);
  }

  apply(get());

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-set-theme]");
    if (b) set(b.getAttribute("data-set-theme"));
  });
  document.addEventListener("DOMContentLoaded", sync);
  if (window.matchMedia) {
    var mq = window.matchMedia("(prefers-color-scheme: light)");
    var onChange = function () { updateThemeColor(); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  window.BinDayTheme = { get: get, set: set, sync: sync };
})();
