export const consultationStates = {
  received: 'Reçue par la pharmacie',
  callback: 'Rappel planifié',
  done: 'Terminée',
  cancelled: 'Annulée',
  unreachable: 'Pharmacie non joignable',
};

const TORONTO_ZONE = 'America/Toronto';
const SEX_LABELS = { female: 'Féminin', f: 'Féminin', male: 'Masculin', m: 'Masculin', other: 'Autre' };

export function needsIdentityConfirmation(form) {
  return !form?.identity?.address;
}

/**
 * Compact, unambiguous staff timestamp: `YYYY-MM-DD HHhMM` in America/Toronto (24-hour clock, no
 * seconds). Returns an empty string for anything that is not a usable date.
 */
export function formatCompactDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO_ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}h${parts.minute}`;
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
  // Legacy cases may still carry an internal PL67 intent code, so the wider list stays renderable.
  const categoryLabels = { consultation: 'Consultation', voyage: 'Santé voyage', vaccination: 'Vaccination' };
  if (form.answers?.category && categoryLabels[form.answers.category]) {
    show(options.locale === 'en' ? 'Clinical category' : 'Catégorie clinique', categoryLabels[form.answers.category]);
  }
  const intentValues = definition.intent.allValues ?? definition.intent.values;
  const intent = intentValues.find((option) => option.value === form.intent);
  if (intent) show(definition.intent.label, intent.label);
  for (const [fields, answers] of [[definition.identity, form.identity], [definition.questions, form.answers]]) {
    for (const field of fields) {
      const answer = answers[field.id];
      if (answer !== undefined) show(field.label, field.values?.find((option) => option.value === answer)?.label ?? answer, field.id);
    }
  }
  if (Array.isArray(form.answers?.dynamicQa)) {
    for (const qa of form.answers.dynamicQa) {
      if (!qa?.question || !qa?.answer) continue;
      const flag = qa.isRedFlag && /^(oui|yes)\b/i.test(String(qa.answer)) ? ' [Drapeau rouge]' : '';
      show(qa.question, `${qa.answer}${flag}`);
    }
  }
  // Legacy cases stored one name field. Show it once instead of a silent blank when no split name exists.
  const identity = form.identity ?? {};
  if (identity.fullName && !identity.firstName && !identity.lastName) {
    show(definition.fullNameLabel ?? definition.privateLabels?.fullName ?? 'Nom complet', identity.fullName);
  }
}

function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined && value !== null && value !== '') element.textContent = String(value);
  return element;
}

const isFilled = (value) => value !== undefined && value !== null && String(value).trim() !== '';
const NONE_EXACT = new Set([
  'aucun', 'aucune', 'aucune connue', 'aucun connu', 'aucune allergie', 'aucune allergie connue',
  'aucune intolerance', 'aucune intolerance connue', 'aucune allergie rapportee', 'aucune intolerance rapportee',
  'none', 'no', 'non', 'no known intolerance', 'no known allergy', 'no known allergies', 'n/a', 'na', 'ras', 'rien',
  'khong co', 'sin intolerancia conocida', 'ninguna', 'καμια γνωστη δυσανεξια', 'κανενα',
  'nessuna intolleranza nota', 'nessuna', '无已知不耐受', '无', '無已知不耐受', '無',
]);
const normalizeDisplayWord = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/\p{M}/gu, '')
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .trim();
const hasFinding = (value) => {
  if (!isFilled(value)) return false;
  const norm = normalizeDisplayWord(value);
  if (NONE_EXACT.has(norm)) return false;
  if (/^(?:aucune?|none|no known|sin|nessuna)(?:\s+(?:allergie|intolerance|intolerances|reaction|allergy|allergies|intolleranza|conocida|connue|known|nota|rapportee|declaree))*\s*$/i.test(norm)) {
    return false;
  }
  return true;
};

function groupedRamq(value) {
  const raw = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  if (!raw) return '';
  return raw.length === 12 ? `${raw.slice(0, 4)} ${raw.slice(4, 8)} ${raw.slice(8)}` : raw;
}

function longDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return '';
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function ageFromDob(dob) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dob ?? ''));
  if (!match) return null;
  const today = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  let age = Number(today.year) - Number(match[1]);
  if (Number(today.month) < Number(match[2])
    || (Number(today.month) === Number(match[2]) && Number(today.day) < Number(match[3]))) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}

const sexLabel = (value) => SEX_LABELS[String(value ?? '').toLowerCase()] ?? '';

/**
 * Clinical-grade, scannable summary of the immutable patient form for the pharmacist workspace.
 *
 * Built exclusively with safe DOM APIs (never innerHTML): the patient's free text is displayed as
 * text, so a stored answer can never inject markup into the staff page. Returns the identity facts it
 * resolved so the caller can reuse them.
 */
export function renderPharmacistSummary(host, form = {}, definition = {}, extra = {}) {
  host.replaceChildren();
  const identity = form?.identity ?? {};
  const answers = form?.answers ?? {};
  const questions = Array.isArray(definition?.questions) ? definition.questions : [];
  const questionFor = (id) => questions.find((field) => field.id === id) ?? null;
  const labelFor = (id, fallback) => questionFor(id)?.label ?? fallback ?? id;
  const answerLabel = (id, value) => questionFor(id)?.values?.find((option) => option.value === value)?.label ?? String(value ?? '');

  const intentValues = definition?.intent?.allValues ?? definition?.intent?.values ?? [];
  const intentRaw = form?.intent ?? form?.reportedIntent ?? null;
  const extraIntents = {
    cou: 'COU — Condition mineure / urgence',
    vaccination: 'Vaccination',
    consultation: 'Consultation générale',
    'chronic-followup': 'Suivi clinique',
  };
  const intent = Array.isArray(intentValues) ? intentValues.find((option) => option.value === intentRaw) : null;
  const intentLabelText = intent?.label || extraIntents[intentRaw] || '';
  const name = [identity.firstName, identity.lastName].filter(Boolean).join(' ').trim()
    || String(identity.fullName ?? '').trim() || groupedRamq(identity.ramq) || 'Patient';
  const dob = identity.dateOfBirth ?? '';
  const age = Number.isFinite(extra?.age) ? extra.age
    : typeof extra?.calculateAge === 'function' ? extra.calculateAge(dob) : ageFromDob(dob);
  const weight = Number(identity.weightKg);
  const height = Number(identity.heightCm);
  const hasWeight = Number.isFinite(weight) && weight > 0;
  const hasHeight = Number.isFinite(height) && height > 0;
  const bmi = hasWeight && hasHeight ? Math.round((weight / ((height / 100) ** 2)) * 10) / 10 : null;
  const bmiCategory = bmi === null ? ''
    : bmi < 18.5 ? 'maigreur' : bmi < 25 ? 'normal' : bmi < 30 ? 'embonpoint' : 'obésité';

  // ---- 1. Header strip -------------------------------------------------------------------------
  const card = node('section', 'summary-patient-card');
  const head = node('div', 'summary-patient-head');
  head.append(node('h3', 'summary-patient-name', name));
  if (Number.isFinite(age)) head.append(node('span', 'summary-badge summary-badge-age', `${age} ans`));
  const sex = sexLabel(identity.sex);
  if (sex) head.append(node('span', 'summary-badge summary-badge-sex', sex));
  const categoryLabels = { consultation: 'Consultation', voyage: 'Santé voyage', vaccination: 'Vaccination', cou: 'COU' };
  if (answers.category && categoryLabels[answers.category]) {
    head.append(node('span', 'summary-type-pill', categoryLabels[answers.category]));
  }
  if (intentLabelText && intentLabelText !== categoryLabels[answers.category]) head.append(node('span', 'summary-type-pill', intentLabelText));
  if (isFilled(extra?.caseCode)) head.append(node('span', 'summary-case-code', extra.caseCode));
  head.append(node('span', 'summary-readonly', 'Formulaire original · Lecture seule'));
  card.append(head);

  const meta = node('div', 'summary-meta');
  const addMeta = (label, value) => {
    if (!isFilled(value)) return;
    const item = node('span', 'summary-meta-item');
    item.append(node('b', 'summary-meta-label', label), node('span', 'summary-meta-value', value));
    meta.append(item);
  };
  addMeta('RAMQ :', groupedRamq(identity.ramq));
  addMeta('DDN :', longDate(dob));
  addMeta('Tél :', identity.phone);
  addMeta('Courriel :', identity.email);
  addMeta('Adresse :', [identity.address, identity.postalCode].filter(Boolean).join(', '));
  addMeta('Taille / Poids :', [hasHeight ? `${height} cm` : null, hasWeight ? `${weight} kg` : null].filter(Boolean).join(' / '));
  if (bmi !== null) addMeta('IMC :', `${bmi} kg/m² (${bmiCategory})`);
  if (meta.children.length) card.append(meta);
  host.append(card);

  // ---- 2. Safety & habits strip ---------------------------------------------------------------
  const strip = node('div', 'summary-alerts-strip');
  const addChip = (alert, label, value) => {
    const chip = node('span', 'safety-chip');
    chip.dataset.alert = alert;
    chip.append(node('b', 'safety-chip-label', label), node('span', 'safety-chip-value', value));
    strip.append(chip);
  };
  addChip(
    hasFinding(identity.allergies) ? 'high' : (isFilled(identity.allergies) ? 'ok' : 'missing'),
    'Allergies',
    isFilled(identity.allergies) ? String(identity.allergies) : 'Non précisé',
  );
  addChip(
    hasFinding(identity.intolerances) ? 'warn' : (isFilled(identity.intolerances) ? 'ok' : 'missing'),
    'Intolérances',
    isFilled(identity.intolerances) ? String(identity.intolerances) : 'Non précisé',
  );
  if (identity.pregnant === 'yes') {
    addChip('high', 'Grossesse', `Oui${isFilled(identity.dueDate) ? ` · DPA ${longDate(identity.dueDate) || identity.dueDate}` : ''}`);
  }
  if (identity.breastfeeding === 'yes') addChip('warn', 'Allaitement', 'Oui');
  const withDetail = (id, detailId, base) => {
    const value = isFilled(base) ? answerLabel(id, base) : 'Non précisé';
    return isFilled(answers[detailId]) ? `${value} · ${answers[detailId]}` : value;
  };
  const habitAlert = (val) => (!isFilled(val) ? 'missing' : (val === 'yes' ? 'warn' : 'ok'));
  addChip(habitAlert(answers.smoking), 'Tabac', withDetail('smoking', 'smokingAmount', answers.smoking));
  addChip(habitAlert(answers.alcohol), 'Alcool', withDetail('alcohol', 'alcoholPerWeek', answers.alcohol));
  addChip(habitAlert(answers.otherPharmacy), 'Autre pharmacie', withDetail('otherPharmacy', 'otherPharmacyDetails', answers.otherPharmacy));
  addChip(habitAlert(answers.medsChanged), 'Rx cessés/modifiés', withDetail('medsChanged', 'medsChangedDetails', answers.medsChanged));
  addChip(habitAlert(answers.otcNatural), 'MVL / naturels', withDetail('otcNatural', 'otcNaturalDetails', answers.otcNatural));
  host.append(strip);

  // ---- 3. Reason & clinical history ------------------------------------------------------------
  const hma = node('section', 'summary-hma-card');
  const reasonBox = node('div', 'summary-hma-reason');
  reasonBox.append(node('span', 'summary-hma-label', 'Motif principal'), node('p', 'summary-hma-text', isFilled(answers.reason) ? String(answers.reason) : 'Non précisé'));
  if (answers.dictationUsed) {
    reasonBox.append(node('span', 'summary-readonly', 'Saisie par dictée vocale'));
  }
  hma.append(reasonBox);

  const metaChips = node('div', 'summary-hma-meta');
  const addMetaChip = (label, value) => {
    if (!isFilled(value)) return;
    const chip = node('span', 'summary-meta-chip');
    chip.append(node('b', 'summary-meta-label', `${label} :`), node('span', 'summary-meta-value', value));
    metaChips.append(chip);
  };
  if (answers.forSelf === 'self') addMetaChip('Pour', 'moi');
  else if (answers.forSelf === 'other') addMetaChip('Pour', 'une autre personne');
  addMetaChip('Début', answers.onset);
  if (isFilled(answers.course)) addMetaChip('Évolution', answerLabel('course', answers.course));
  if (isFilled(answers.intensity) && Number.isFinite(Number(answers.intensity))) addMetaChip('Intensité', `${answers.intensity}/10`);
  if (isFilled(answers.alreadyConsulted)) addMetaChip('Déjà consulté', answerLabel('alreadyConsulted', answers.alreadyConsulted));
  if (isFilled(answers.familyDoctorAware)) addMetaChip('Médecin informé', answerLabel('familyDoctorAware', answers.familyDoctorAware));
  if (metaChips.children.length) hma.append(metaChips);

  const grid = node('div', 'summary-qa-grid');
  for (const id of ['location', 'quality', 'onsetCircumstances', 'aggravating', 'relieving', 'associated',
    'product', 'productRecommendedBy', 'tried', 'labs', 'other']) {
    const value = answers[id];
    if (!isFilled(value)) continue;
    const item = node('div', 'summary-qa-item');
    item.append(node('span', 'summary-qa-key', labelFor(id)), node('span', 'summary-qa-value', Array.isArray(value) ? value.join(', ') : String(value)));
    grid.append(item);
  }
  if (grid.children.length) hma.append(grid);
  if (Array.isArray(answers.dynamicQa) && answers.dynamicQa.length) {
    const dynWrap = node('div', 'summary-dynamic-qa');
    dynWrap.append(node('p', 'summary-hma-label', 'Questions ciblées'));
    const dynGrid = node('div', 'summary-qa-grid');
    for (const qa of answers.dynamicQa) {
      if (!qa?.question) continue;
      const answerStr = String(qa.answer ?? '—');
      const flagged = Boolean(qa.isRedFlag) && /^(oui|yes)\b/i.test(answerStr);
      const item = node('div', flagged ? 'summary-qa-item is-redflag' : 'summary-qa-item');
      item.append(node('span', 'summary-qa-key', qa.question));
      const valNode = node('span', 'summary-qa-value', answerStr);
      if (flagged) {
        valNode.append(' ', node('span', 'summary-redflag-badge', 'Drapeau rouge'));
      }
      item.append(valNode);
      dynGrid.append(item);
    }
    if (dynGrid.children.length) {
      dynWrap.append(dynGrid);
      hma.append(dynWrap);
    }
  }

  const photoUrl = answers.photoAttachment?.dataUrl;
  if (typeof photoUrl === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]{16,220000}$/.test(photoUrl)) {
    const photoCard = node('div', 'summary-photo-card');
    photoCard.append(node('p', 'summary-hma-label', 'Photo jointe par le patient (jamais envoyée à l’IA)'));
    const row = node('div', 'summary-photo-row');
    const thumb = document.createElement('img');
    thumb.className = 'summary-photo-thumb';
    thumb.src = photoUrl;
    thumb.alt = 'Photo clinique transmise par le patient';
    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'secondary';
    zoomBtn.textContent = 'Agrandir la photo';
    zoomBtn.addEventListener('click', () => {
      if (typeof document?.createElement !== 'function' || !document.body) return;
      let dlg = document.getElementById('summary-photo-modal');
      if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'summary-photo-modal';
        dlg.className = 'qr-modal summary-photo-modal';
        const head = node('div', 'qr-modal-head');
        head.append(node('h3', '', 'Photo jointe par le patient'));
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'secondary';
        closeBtn.textContent = 'Fermer';
        closeBtn.addEventListener('click', () => {
          if (typeof dlg.close === 'function') dlg.close();
          else dlg.removeAttribute('open');
        });
        head.append(closeBtn);
        const fullImg = document.createElement('img');
        fullImg.id = 'summary-photo-full';
        fullImg.className = 'summary-photo-full';
        fullImg.alt = 'Photo clinique en grand format';
        const note = node('p', 'small muted', 'Image stockée localement et chiffrée — jamais transmise à un service d’IA externe.');
        dlg.append(head, fullImg, note);
        document.body.append(dlg);
      }
      const fullImg = document.getElementById('summary-photo-full');
      if (fullImg) fullImg.src = photoUrl;
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
    });
    row.append(thumb, zoomBtn);
    photoCard.append(row);
    hma.append(photoCard);
  }

  host.append(hma);

  return { name, age, bmi, intent: intent?.label ?? null };
}
