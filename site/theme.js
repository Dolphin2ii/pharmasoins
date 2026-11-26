// Public/patient theme bootstrap. Loaded synchronously from each public page head so the stored
// choice applies before first paint. It is a display preference only: it stays in this browser and
// is never sent to a pharmacy, account or server. No inline script; the page CSP is unchanged.
(function publicTheme() {
  var KEY = 'pharmasoins:theme';
  var ALLOWED = { system: true, light: true, dark: true };
  var current = 'system';
  try {
    var stored = window.localStorage.getItem(KEY);
    if (stored && ALLOWED[stored]) current = stored;
  } catch (error) {
    // Blocked storage keeps the system default; the page must still render.
  }

  function apply(value) {
    current = ALLOWED[value] ? value : 'system';
    document.documentElement.dataset.theme = current;
    var select = document.getElementById('theme-select');
    if (select) select.value = current;
  }

  apply(current);

  function init() {
    var select = document.getElementById('theme-select');
    if (!select) return;
    select.value = current;
    select.addEventListener('change', function onThemeChange() {
      apply(select.value);
      try { window.localStorage.setItem(KEY, current); } catch (error) { /* display only */ }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}());
