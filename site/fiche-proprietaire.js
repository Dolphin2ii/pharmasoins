const printBtn = document.getElementById('owner-sheet-print-btn');
if (printBtn) {
  printBtn.addEventListener('click', () => {
    window.print();
  });
}
