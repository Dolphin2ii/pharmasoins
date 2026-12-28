// Print handler for hosted compliance and legal pages (strict CSP, zero inline scripts).
for (const btn of document.querySelectorAll('[data-print-page]')) {
  btn.addEventListener('click', () => {
    window.print();
  });
}
