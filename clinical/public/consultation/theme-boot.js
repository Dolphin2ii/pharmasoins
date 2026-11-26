// Apply the stored staff theme before the first paint. This file is loaded synchronously from the
// staff document head: an inline script is forbidden by the CSP (script-src 'self'), and applying the
// theme only from staff.js (a module at the end of the body) would flash the light theme first.
// The preference is a display setting only: it is never sent to the pharmacy or stored server-side.
(function applyStoredStaffTheme() {
  var theme = 'system';
  try {
    var stored = window.localStorage.getItem('consultation:staff-theme');
    if (stored === 'light' || stored === 'dark' || stored === 'system') theme = stored;
  } catch (error) {
    // Blocked storage keeps the system default; the workspace must still load.
  }
  document.documentElement.dataset.theme = theme;
}());
