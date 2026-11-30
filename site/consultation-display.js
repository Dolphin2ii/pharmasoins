export const consultationStates = {
  received: 'Reçue par la pharmacie',
  callback: 'Rappel planifié',
  done: 'Terminée',
  cancelled: 'Annulée',
  unreachable: 'Pharmacie non joignable',
};

export function renderAnswers(host, form, definition) {
  host.replaceChildren();
  const show = (label, answer) => {
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    term.textContent = label;
    value.textContent = typeof answer === 'string' && /^[A-Z]{4}\d{8}$/.test(answer)
      ? `${answer.slice(0, 4)} ${answer.slice(4, 8)} ${answer.slice(8)}`
      : answer;
    host.append(term, value);
  };
  const intent = definition.intent.values.find((option) => option.value === form.intent);
  if (intent) show(definition.intent.label, intent.label);
  for (const [fields, answers] of [[definition.identity, form.identity], [definition.questions, form.answers]]) {
    for (const field of fields) {
      const answer = answers[field.id];
      if (answer !== undefined) show(field.label, field.values?.find((option) => option.value === answer)?.label ?? answer);
    }
  }
}
