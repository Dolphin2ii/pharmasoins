export const consultationStates = {
  received: 'Reçue par la pharmacie',
  callback: 'Rappel planifié',
  done: 'Terminée',
  cancelled: 'Annulée',
  unreachable: 'Pharmacie non joignable',
};

export function needsIdentityConfirmation(form) {
  return !form?.identity?.address;
}

export function renderAddenda(host, addenda = [], locale = 'fr', prefix = 'Ajout du') {
  host.replaceChildren();
  for (const item of addenda) {
    const entry = document.createElement('li');
    const when = document.createElement('strong');
    when.textContent = prefix + ' ' + new Intl.DateTimeFormat(locale, {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    }).format(new Date(item.createdAt));
    const text = document.createElement('p');
    text.textContent = item.text;
    entry.append(when, text);
    host.append(entry);
  }
  return addenda.length;
}

export function renderAnswers(host, form, definition, options = {}) {
  host.replaceChildren();
  const show = (label, answer, fieldId) => {
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = label;
    let display = answer;
    if (typeof answer === 'string' && /^[A-Z]{4}\d{8}$/.test(answer)) {
      display = options.maskRamq ? `${answer.slice(0, 4)} •••• ${answer.slice(-4)}`
        : `${answer.slice(0, 4)} ${answer.slice(4, 8)} ${answer.slice(8)}`;
    } else if (fieldId === 'dateOfBirth' && typeof answer === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(answer)) {
      const date = new Date(`${answer}T00:00:00Z`);
      display = Number.isFinite(date.getTime())
        ? new Intl.DateTimeFormat(options.locale ?? 'fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)
        : answer;
    }
    value.textContent = display;
    host.append(term, value);
  };
  const intent = definition.intent.values.find((option) => option.value === form.intent);
  if (intent) show(definition.intent.label, intent.label);
  for (const [fields, answers] of [[definition.identity, form.identity], [definition.questions, form.answers]]) {
    for (const field of fields) {
      const answer = answers[field.id];
      if (answer !== undefined) show(field.label, field.values?.find((option) => option.value === answer)?.label ?? answer, field.id);
    }
  }
  // Legacy cases stored one name field. Show it once instead of a silent blank when no split name exists.
  const identity = form.identity ?? {};
  if (identity.fullName && !identity.firstName && !identity.lastName) {
    show(definition.fullNameLabel ?? definition.privateLabels?.fullName ?? 'Nom complet', identity.fullName);
  }
}
