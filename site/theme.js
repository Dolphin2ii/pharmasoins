// Public/patient theme bootstrap. Loaded synchronously from each public page head so the stored
// choice applies before first paint. It is a display preference only: it stays in this browser and
// is never sent to a pharmacy, account or server. No inline script; the page CSP is unchanged.
(function publicTheme() {
  var KEY = 'pharmasoins:theme';
  var ALLOWED = { light: true, dark: true };
  var current = 'light';
  try {
    var stored = window.localStorage.getItem(KEY);
    if (stored && ALLOWED[stored]) current = stored;
  } catch (error) {
    // Blocked storage keeps the light default; the page must still render.
  }

  function syncButton(btn) {
    if (!btn) return;
    var isDark = current === 'dark';
    var labelDark = btn.dataset.labelDark || 'Passer au mode sombre';
    var labelLight = btn.dataset.labelLight || 'Passer au mode clair';
    var label = isDark ? labelLight : labelDark;
    btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }

  function apply(value) {
    current = ALLOWED[value] ? value : 'light';
    document.documentElement.dataset.theme = current;
    syncButton(document.getElementById('theme-toggle'));
  }

  apply(current);

  function init() {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    syncButton(btn);
    btn.addEventListener('click', function onThemeToggle() {
      apply(current === 'dark' ? 'light' : 'dark');
      try { window.localStorage.setItem(KEY, current); } catch (error) { /* display only */ }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}());
