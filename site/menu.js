/* Full-screen menu: a <dialog id="menu">. Any [data-menu-open] button opens
 * it; [data-menu-close] closes it, and so does Esc. Just before it opens, the
 * dialog gets a "menu:beforeopen" event so the page can fill in its contents. */
(function () {
  "use strict";

  function menu() { return document.getElementById("menu"); }

  function open(trigger) {
    var m = menu();
    if (!m || m.open) return;
    m.dispatchEvent(new CustomEvent("menu:beforeopen"));
    if (m.showModal) m.showModal();
    else m.setAttribute("open", "");
    var buttons = document.querySelectorAll("[data-menu-open]");
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute("aria-expanded", "true");
    var close = m.querySelector("[data-menu-close]");
    if (close) close.focus();
    m._trigger = trigger || null;
  }

  function close() {
    var m = menu();
    if (!m || !m.open) return;
    if (m.close) m.close();
    else m.removeAttribute("open");
  }

  document.addEventListener("click", function (e) {
    if (!e.target.closest) return;
    var opener = e.target.closest("[data-menu-open]");
    if (opener) { open(opener); return; }
    if (e.target.closest("[data-menu-close]")) close();
  });

  document.addEventListener("close", function (e) {
    if (e.target !== menu()) return;
    var buttons = document.querySelectorAll("[data-menu-open]");
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute("aria-expanded", "false");
    var t = menu()._trigger;
    if (t && document.contains(t)) t.focus();
  }, true);

  window.BinDayMenu = { open: open, close: close };
})();
