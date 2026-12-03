// Shared print/PDF body renderer. The server print route and the browser guest view both call this
// one function, so the escaping and the "patient-authored content only" rule exist once.
// No imports: the file is also served verbatim to the browser at /consultation/print-document.js.
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

// A callback window is formatted from the epoch values in the display locale. Timezone is fixed: a
// window is Montreal wall-clock, not the reader's device timezone.
export function formatWindow(locale, block) {
  const tag = typeof locale === 'string' && locale ? locale : 'fr';
  const zone = 'America/Toronto';
  const date = new Intl.DateTimeFormat(tag, { timeZone: zone, dateStyle: 'medium' }).format(new Date(block.startsAt));
  const time = (ms) => new Intl.DateTimeFormat(tag, { timeZone: zone, timeStyle: 'short' }).format(new Date(ms));
  return `${date} ${time(block.startsAt)}–${time(block.endsAt)}`;
}

export function renderPrintBody({
  c, questions, publicAnswers = {}, summary = {}, submittedAt = '', pharmacyName = '', locale = 'fr', booking = null,
  finalComment = '', assisted = false,
}) {
  const questionLabel = (id) => c.questions?.[id]?.q ?? c.newRxQuestions?.[id] ?? id;
  const answerLabel = (question, value) => {
    const options = c.enum?.[question.id] ?? c.newRxEnum?.[question.id];
    if (options && typeof value === 'string' && options[value]) return options[value];
    return String(value);
  };
  const answered = questions.filter((question) => publicAnswers[question.id] !== undefined);
  const rows = answered.map((question) => (
    `<dt>${escapeHtml(questionLabel(question.id))}</dt><dd>${escapeHtml(answerLabel(question, publicAnswers[question.id]))}</dd>`
  )).join('');
  const redFlags = (summary.redFlags ?? []).map((code) => `<li>${escapeHtml(c.redFlagLabels[code] ?? code)}</li>`).join('');
  const missing = (summary.missing ?? []).map((id) => `<li>${escapeHtml(questionLabel(id))}</li>`).join('');
  return `<header><h1>${escapeHtml(c.print.title)}</h1><p class="banner">${escapeHtml(c.banner)}</p></header>
<main>
<p><strong>${escapeHtml(c.print.pharmacy)}:</strong> ${escapeHtml(pharmacyName)}</p>
<p><strong>${escapeHtml(c.print.date)}:</strong> ${escapeHtml(submittedAt)}</p>
${booking ? `<p><strong>${escapeHtml(c.calendar.bookingWindow)}:</strong> ${escapeHtml(formatWindow(locale, booking))}</p>${c.calendar.note ? `\n<p class="notice">${escapeHtml(c.calendar.note)}</p>` : ''}` : ''}
<p class="notice">${escapeHtml(c.print.unverified)}</p>
${assisted ? `<p class="notice">${escapeHtml(c.print.assistNote)}</p>` : ''}
${redFlags ? `<section class="red-flags"><h2>${escapeHtml(c.print.redFlags)}</h2><ul>${redFlags}</ul></section>` : ''}
<h2>${escapeHtml(c.draft.consultTitle)}</h2><dl class="summary-list">${rows}</dl>
${finalComment ? `<section><h2>${escapeHtml(c.print.patientComment)}</h2><p>${escapeHtml(finalComment)}</p></section>` : ''}
${missing ? `<section><h2>${escapeHtml(c.print.missing)}</h2><ul>${missing}</ul></section>` : ''}
<p class="muted">${escapeHtml(c.print.privateOmitted)}</p>
</main>
<footer><p class="muted">${escapeHtml(c.print.footer)}</p></footer>`;
}
