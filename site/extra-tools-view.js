// Dashboard "Autres outils" tab: transfer request form (persisted in the local pharmacy folder),
// clinical dose calculators, 35-period Dispill pillbox calendar, and 2-week team schedule.
// Strictly DOM-safe (pure createElement/textContent, zero third-party requests, zero client cookies).

const KG_PER_LB = 0.45359237;
const DAYS_FR = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
const PEDI_REF_ROWS = [
  ['Acétaminophène', '10–15 mg/kg/dose', 'q4–6h', '1000 mg/dose · 5×/jour · 75 mg/kg/jour · 4 g/jour'],
  ['Ibuprofène', '4–10 mg/kg/dose', 'TID–QID (q6–8h)', '400 mg/dose · 40 mg/kg/jour'],
  ['Benadryl', '1,25 mg/kg/dose', 'q6h', '75 mg/dose · 300 mg/jour'],
  ['Gravol', '1–1,25 mg/kg/dose', 'q6h', '75 mg/dose · 300 mg/jour'],
  ['Dextrométhorphane', '1–2 mg/kg/dose', 'TID–QID (q6h)', '30 mg/dose'],
  ['Azithromycine', '10 mg/kg (J1) · 5 mg/kg (J2–5)', 'DIE', '500 mg J1 · 250 mg J2–5'],
];

function node(tag, className = '', textContent = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (textContent !== undefined && textContent !== null && textContent !== '') {
    el.textContent = String(textContent);
  }
  return el;
}

function labeledInput(id, labelText, opts = {}) {
  const wrap = node('div', `field ${opts.fieldClass || ''}`.trim());
  const label = node('label', '', labelText);
  label.htmlFor = id;
  const tag = opts.tag === 'textarea' ? 'textarea' : opts.tag === 'select' ? 'select' : 'input';
  const input = document.createElement(tag);
  input.id = id;
  if (tag === 'input') {
    input.type = opts.type || 'text';
    if (opts.inputMode) input.inputMode = opts.inputMode;
    if (opts.maxLength) input.maxLength = opts.maxLength;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    if (opts.autocomplete) input.autocomplete = opts.autocomplete;
    if (opts.step) input.step = opts.step;
  } else if (tag === 'textarea') {
    if (opts.rows) input.rows = opts.rows;
    if (opts.maxLength) input.maxLength = opts.maxLength;
    if (opts.placeholder) input.placeholder = opts.placeholder;
  } else if (tag === 'select' && Array.isArray(opts.options)) {
    for (const [val, text] of opts.options) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = text;
      input.append(opt);
    }
  }
  if (opts.value !== undefined) input.value = String(opts.value);
  if (opts.ariaLabel) input.setAttribute('aria-label', opts.ariaLabel);
  wrap.append(label, input);
  return { wrap, input, label };
}

function todayLocalYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatPhoneDash(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(0, 10);
  const parts = [];
  if (digits.length >= 3) parts.push(digits.slice(0, 3));
  if (digits.length >= 6) parts.push(digits.slice(3, 6));
  if (digits.length > 6) parts.push(digits.slice(6, 10));
  return parts.join('-') || String(value ?? '').trim();
}

function formatDdnInput(value) {
  const digits = String(value ?? '').replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

function openPrintHost(kind, contentNodes) {
  const printHost = document.getElementById('tools-print-sheet');
  if (!printHost) {
    globalThis.print?.();
    return;
  }
  const cleanup = () => {
    globalThis.removeEventListener?.('afterprint', cleanup);
    document.body?.classList?.remove('print-tools-sheet');
    if (document.body?.dataset) delete document.body.dataset.toolsPrint;
    printHost.hidden = true;
    printHost.replaceChildren();
  };
  cleanup();
  printHost.dataset.toolsPrint = kind;
  printHost.replaceChildren(...contentNodes);
  printHost.hidden = false;
  if (document.body?.dataset) document.body.dataset.toolsPrint = kind;
  document.body?.classList?.add('print-tools-sheet');
  globalThis.addEventListener?.('afterprint', cleanup);
  globalThis.setTimeout?.(cleanup, 60_000);
  globalThis.print?.();
}

export function mountExtraToolsView(containerArg, optionsArg = {}) {
  let container = containerArg;
  let options = optionsArg;
  if (containerArg && !containerArg.append && typeof containerArg === 'object') {
    options = containerArg;
    container = containerArg.container;
  }
  if (!container) return { activate: () => {}, refresh: () => {}, reset: () => {} };

  const api = options.api;
  const getPharmacy = typeof options.getPharmacy === 'function' ? options.getPharmacy : () => null;
  const openToolbox = typeof options.openToolbox === 'function' ? options.openToolbox : () => {};
  const onStatus = typeof options.onStatus === 'function' ? options.onStatus : () => {};

  let activeSubTab = 'transfer';
  let loadedFromStore = false;
  let storeTools = {
    transferRequester: {
      pharmacyName: '', address: '', phone: '', fax: '', pharmacistName: '', licenseNumber: '',
    },
    timesheet: { pharmacyName: '', employees: [] },
    posterLabel: '',
  };
  let lastSavedRequesterJson = '';
  let lastCalcCopyText = '';

  const root = node('div', 'dashboard-card tools-workspace');
  const headerBar = node('div', 'dashboard-topbar tools-header-bar');
  const headText = node('div');
  const titleEl = node('h2', '', 'Autres outils');
  titleEl.id = 'tools-panel-title';
  const subEl = node('p', 'muted small', 'Formulaire de transfert, calculateurs cliniques, calendrier pilulier et horaire — enregistrés localement dans le dossier de votre pharmacie.');
  headText.append(titleEl, subEl);
  const headActions = node('div', 'tools-header-actions');
  const openToolboxBtn = node('button', 'secondary compact-btn', 'Boîte à outils & références');
  openToolboxBtn.type = 'button';
  openToolboxBtn.id = 'tools-open-toolbox-btn';
  openToolboxBtn.addEventListener('click', () => openToolbox());
  headActions.append(openToolboxBtn);
  headerBar.append(headText, headActions);

  const subTabs = node('div', 'tools-subtabs');
  subTabs.id = 'tools-subtabs';
  subTabs.setAttribute('role', 'tablist');
  subTabs.setAttribute('aria-label', 'Catégories d’autres outils');

  const SUBTAB_DEFS = [
    ['transfer', 'Formulaire de transfert'],
    ['calculator', 'Calculateur clinique'],
    ['dispill', 'Calendrier pilulier (Dispill)'],
    ['timesheet', 'Horaire'],
  ];

  const paneMap = new Map();
  const tabBtnMap = new Map();

  function setSubTab(key, { focus = false } = {}) {
    activeSubTab = paneMap.has(key) ? key : 'transfer';
    for (const [k, btn] of tabBtnMap.entries()) {
      const selected = k === activeSubTab;
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      btn.classList.toggle('is-active', selected);
    }
    for (const [k, pane] of paneMap.entries()) {
      pane.hidden = k !== activeSubTab;
    }
    if (focus) tabBtnMap.get(activeSubTab)?.focus?.();
  }

  for (const [key, label] of SUBTAB_DEFS) {
    const btn = node('button', `tools-subtab-btn${key === activeSubTab ? ' is-active' : ''}`, label);
    btn.type = 'button';
    btn.id = `tools-tab-${key}`;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(key === activeSubTab));
    btn.setAttribute('aria-controls', `tools-pane-${key}`);
    btn.tabIndex = key === activeSubTab ? 0 : -1;
    btn.dataset.toolsTab = key;
    btn.addEventListener('click', () => setSubTab(key));
    btn.addEventListener('keydown', (event) => {
      const keys = SUBTAB_DEFS.map(([k]) => k);
      const idx = keys.indexOf(key);
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setSubTab(keys[(idx + 1) % keys.length], { focus: true });
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setSubTab(keys[(idx - 1 + keys.length) % keys.length], { focus: true });
      } else if (event.key === 'Home') {
        event.preventDefault();
        setSubTab(keys[0], { focus: true });
      } else if (event.key === 'End') {
        event.preventDefault();
        setSubTab(keys[keys.length - 1], { focus: true });
      }
    });
    tabBtnMap.set(key, btn);
    subTabs.append(btn);
  }

  // ---------------------------------------------------------------------------
  // 1. Formulaire de transfert (requester coords saved in local pharmacy folder)
  // ---------------------------------------------------------------------------
  const transferPane = node('section', 'tools-pane');
  transferPane.id = 'tools-pane-transfer';
  transferPane.setAttribute('role', 'tabpanel');
  transferPane.setAttribute('aria-labelledby', 'tools-tab-transfer');

  const transferCard = node('div', 'tools-card');
  const transferHead = node('div', 'tools-section-head');
  transferHead.append(
    node('h3', '', 'Formulaire de demande de transfert'),
    node('p', 'small muted', 'Les coordonnées de la pharmacie requérante sont conservées dans votre dossier local (elles restent même si l’historique du navigateur est effacé).'),
  );
  const transferStatus = node('p', 'status small', '');
  transferStatus.id = 'tools-transfer-status';
  transferStatus.setAttribute('role', 'status');
  transferStatus.setAttribute('aria-live', 'polite');

  const trPharmName = labeledInput('tools-transfer-pharm-name', 'Pharmacie requérante – Nom', { autocomplete: 'organization', maxLength: 160 });
  const trPharmAddr = labeledInput('tools-transfer-pharm-address', 'Adresse', { autocomplete: 'street-address', maxLength: 300 });
  const trPharmPhone = labeledInput('tools-transfer-pharm-phone', 'Téléphone', { type: 'tel', inputMode: 'tel', placeholder: '___-___-____', maxLength: 40 });
  const trPharmFax = labeledInput('tools-transfer-pharm-fax', 'Télécopieur', { type: 'tel', inputMode: 'tel', placeholder: '___-___-____', maxLength: 40 });
  const trPharmacist = labeledInput('tools-transfer-pharmacist', 'Pharmacien en service', { placeholder: 'Nom du pharmacien', maxLength: 120 });
  const trLicense = labeledInput('tools-transfer-license', '# Licence', { placeholder: '_____', maxLength: 40 });

  const requesterBox = node('div', 'tools-requester-box');
  requesterBox.append(node('h4', '', 'Pharmacie requérante (sauvegarde dossier local)'));
  const reqGrid1 = node('div', 'two-columns');
  reqGrid1.append(trPharmName.wrap, trPharmAddr.wrap);
  const reqGrid2 = node('div', 'two-columns');
  reqGrid2.append(trPharmPhone.wrap, trPharmFax.wrap);
  const reqGrid3 = node('div', 'two-columns');
  reqGrid3.append(trPharmacist.wrap, trLicense.wrap);
  const saveReqRow = node('div', 'actions tools-inline-actions');
  const saveReqBtn = node('button', 'secondary compact-btn', 'Enregistrer ces coordonnées locales');
  saveReqBtn.type = 'button';
  saveReqBtn.id = 'tools-transfer-save-requester';
  saveReqRow.append(saveReqBtn, transferStatus);
  requesterBox.append(reqGrid1, reqGrid2, reqGrid3, saveReqRow);

  function readRequesterFromInputs() {
    return {
      pharmacyName: trPharmName.input.value.trim(),
      address: trPharmAddr.input.value.trim(),
      phone: trPharmPhone.input.value.trim(),
      fax: trPharmFax.input.value.trim(),
      pharmacistName: trPharmacist.input.value.trim(),
      licenseNumber: trLicense.input.value.trim(),
    };
  }

  function applyRequesterToInputs(reqObj) {
    trPharmName.input.value = reqObj.pharmacyName || '';
    trPharmAddr.input.value = reqObj.address || '';
    trPharmPhone.input.value = reqObj.phone || '';
    trPharmFax.input.value = reqObj.fax || '';
    trPharmacist.input.value = reqObj.pharmacistName || '';
    trLicense.input.value = reqObj.licenseNumber || '';
  }

  async function persistRequester({ announce = false } = {}) {
    if (typeof api !== 'function') return;
    trPharmPhone.input.value = formatPhoneDash(trPharmPhone.input.value);
    trPharmFax.input.value = formatPhoneDash(trPharmFax.input.value);
    const next = readRequesterFromInputs();
    const serialized = JSON.stringify(next);
    if (!announce && serialized === lastSavedRequesterJson) return;
    try {
      const reply = await api('pharmacy-tools-save', { transferRequester: next });
      if (reply?.ok) {
        storeTools.transferRequester = { ...next };
        lastSavedRequesterJson = serialized;
        transferStatus.textContent = announce ? 'Coordonnées enregistrées dans le dossier de la pharmacie.' : 'Enregistré dans le dossier local.';
        if (announce) onStatus('Coordonnées de transfert enregistrées.');
      }
    } catch {
      if (announce) transferStatus.textContent = 'Impossible d’enregistrer les coordonnées.';
    }
  }

  for (const field of [trPharmName.input, trPharmAddr.input, trPharmPhone.input, trPharmFax.input, trPharmacist.input, trLicense.input]) {
    field.addEventListener('blur', () => { void persistRequester({ announce: false }); });
  }
  saveReqBtn.addEventListener('click', () => { void persistRequester({ announce: true }); });

  const trDate = labeledInput('tools-transfer-date', 'Date', { type: 'date', value: todayLocalYmd() });
  const trPatient = labeledInput('tools-transfer-patient', 'Patient', { placeholder: 'Nom, prénom', maxLength: 140 });
  const trDdn = labeledInput('tools-transfer-ddn', 'DDN', { inputMode: 'numeric', placeholder: 'AAAAMMJJ', maxLength: 12 });
  trDdn.input.addEventListener('blur', () => { trDdn.input.value = formatDdnInput(trDdn.input.value); });

  const reqPatientGrid = node('div', 'tools-transfer-row3');
  reqPatientGrid.append(trDate.wrap, trPatient.wrap, trDdn.wrap);

  const trContactPhone = labeledInput('tools-transfer-contact-phone', 'Téléphone', { type: 'tel', inputMode: 'tel', placeholder: '___-___-____', maxLength: 40 });
  const trContactFax = labeledInput('tools-transfer-contact-fax', 'Télécopieur', { type: 'tel', inputMode: 'tel', placeholder: '___-___-____', maxLength: 40 });
  trContactPhone.input.addEventListener('blur', () => { trContactPhone.input.value = formatPhoneDash(trContactPhone.input.value); });
  trContactFax.input.addEventListener('blur', () => { trContactFax.input.value = formatPhoneDash(trContactFax.input.value); });

  const contactGrid = node('div', 'two-columns');
  contactGrid.append(trContactPhone.wrap, trContactFax.wrap);

  const consentRow = node('div', 'tools-consent-row');
  const consentLabel = node('label', 'inline-check');
  const trConsent = document.createElement('input');
  trConsent.type = 'checkbox';
  trConsent.id = 'tools-transfer-consent';
  consentLabel.append(trConsent, node('span', '', 'Consentement au transfert obtenu de la part du patient.'));
  const trAtp = labeledInput('tools-transfer-atp', 'Initiales ATP', { maxLength: 12, fieldClass: 'tools-tiny-field' });
  consentRow.append(consentLabel, trAtp.wrap);

  const urgencyGroup = node('fieldset', 'tools-fieldset');
  urgencyGroup.append(node('legend', '', 'Priorité du transfert'));
  const urgencyWrap = node('div', 'tools-radio-row');
  for (const [val, labelText, idSuffix] of [
    ['Urgent', 'Urgent', 'urgent'],
    ['Dans la prochaine heure', 'Dans la prochaine heure', 'hour'],
    ['Non-urgent', 'Non-urgent', 'nonurgent'],
  ]) {
    const lbl = node('label', 'inline-check');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'tools-transfer-urgency';
    radio.value = val;
    radio.id = `tools-transfer-urgency-${idSuffix}`;
    lbl.append(radio, node('span', '', labelText));
    urgencyWrap.append(lbl);
  }
  urgencyGroup.append(urgencyWrap);

  const typeGroup = node('fieldset', 'tools-fieldset');
  typeGroup.append(node('legend', '', 'À transférer'));
  const trPartielRadio = document.createElement('input');
  trPartielRadio.type = 'radio';
  trPartielRadio.name = 'tools-transfer-type';
  trPartielRadio.value = 'partiel';
  trPartielRadio.id = 'tools-transfer-type-partiel';
  const trPartielDuration = document.createElement('input');
  trPartielDuration.type = 'text';
  trPartielDuration.id = 'tools-transfer-partial-duration';
  trPartielDuration.inputMode = 'numeric';
  trPartielDuration.placeholder = '__';
  trPartielDuration.maxLength = 6;
  trPartielDuration.className = 'tools-duration-input';
  trPartielDuration.setAttribute('aria-label', 'Durée du transfert partiel');
  const trPartielUnit = document.createElement('select');
  trPartielUnit.id = 'tools-transfer-partial-unit';
  trPartielUnit.className = 'tools-duration-unit';
  trPartielUnit.setAttribute('aria-label', 'Unité de durée');
  for (const u of ['jours', 'mois', 'fois']) {
    const opt = document.createElement('option');
    opt.value = u;
    opt.textContent = u;
    trPartielUnit.append(opt);
  }
  const partielLine = node('label', 'inline-check tools-duration-line');
  partielLine.append(trPartielRadio, node('span', '', 'Transfert partiel pour'), trPartielDuration, trPartielUnit);
  const trPartielMeds = labeledInput('tools-transfer-partial-meds', 'Médicaments (partiel)', {
    tag: 'textarea', rows: 2, placeholder: 'Médicaments concernés pour le transfert partiel…',
  });

  const trCompletRadio = document.createElement('input');
  trCompletRadio.type = 'radio';
  trCompletRadio.name = 'tools-transfer-type';
  trCompletRadio.value = 'complet';
  trCompletRadio.id = 'tools-transfer-type-complet';
  const completLine = node('label', 'inline-check');
  completLine.append(trCompletRadio, node('span', '', 'Transfert complet pour certains médicaments'));
  const trCompletMeds = labeledInput('tools-transfer-complete-meds', 'Médicaments (complet)', {
    tag: 'textarea', rows: 2, placeholder: 'Médicaments à transférer complètement…',
  });

  const trDefinitifRadio = document.createElement('input');
  trDefinitifRadio.type = 'radio';
  trDefinitifRadio.name = 'tools-transfer-type';
  trDefinitifRadio.value = 'definitif';
  trDefinitifRadio.id = 'tools-transfer-type-definitif';
  const definitifLine = node('label', 'inline-check');
  definitifLine.append(trDefinitifRadio, node('span', '', 'Transfert de dossier définitif (complet)'));

  typeGroup.append(partielLine, trPartielMeds.wrap, completLine, trCompletMeds.wrap, definitifLine);

  const trInsuranceLbl = node('label', 'inline-check');
  const trInsurance = document.createElement('input');
  trInsurance.type = 'checkbox';
  trInsurance.id = 'tools-transfer-insurance';
  trInsuranceLbl.append(trInsurance, node('span', '', 'Information des assurances'));

  const trMasterLbl = node('label', 'inline-check');
  const trMaster = document.createElement('input');
  trMaster.type = 'checkbox';
  trMaster.id = 'tools-transfer-master';
  trMasterLbl.append(trMaster, node('span', '', 'SVP joindre le dossier maître.'));

  const trNotes = labeledInput('tools-transfer-notes', 'Notes importantes', { tag: 'textarea', rows: 2, placeholder: 'Information complémentaire…' });
  const trContinuity = labeledInput('tools-transfer-continuity', 'Notes particulières pour la pharmacie requérante', { tag: 'textarea', rows: 2, placeholder: 'Notes particulières utiles pour la pharmacie requérante…' });

  const trActions = node('div', 'actions');
  const trResetBtn = node('button', 'secondary', 'Réinitialiser');
  trResetBtn.type = 'button';
  trResetBtn.id = 'tools-transfer-reset';
  const trPrintBtn = node('button', 'primary', 'Imprimer');
  trPrintBtn.type = 'button';
  trPrintBtn.id = 'tools-transfer-print';
  trActions.append(trResetBtn, trPrintBtn);

  trResetBtn.addEventListener('click', () => {
    for (const el of [trDate.input, trPatient.input, trDdn.input, trContactPhone.input, trContactFax.input, trAtp.input, trPartielDuration, trPartielMeds.input, trCompletMeds.input, trNotes.input, trContinuity.input]) {
      el.value = '';
    }
    for (const chk of [trConsent, trInsurance, trMaster, trPartielRadio, trCompletRadio, trDefinitifRadio]) {
      chk.checked = false;
    }
    for (const r of transferPane.querySelectorAll('input[name="tools-transfer-urgency"]')) {
      r.checked = false;
    }
    applyRequesterToInputs(storeTools.transferRequester);
    trDate.input.value = todayLocalYmd();
    transferStatus.textContent = 'Formulaire réinitialisé (coordonnées locales conservées).';
  });

  function printBlock(labelText, valueText, { box = false, tall = false } = {}) {
    const wrap = node('div', 'tools-print-block');
    wrap.append(node('div', 'tools-print-label', labelText));
    const valEl = node('div', box ? (tall ? 'tools-print-note is-tall' : 'tools-print-note') : 'tools-print-field', valueText || ' ');
    wrap.append(valEl);
    return wrap;
  }

  trPrintBtn.addEventListener('click', () => {
    const req = readRequesterFromInputs();
    const pageEl = node('article', 'tools-print-page tools-print-transfer');
    const hdr = node('div', 'tools-print-header');
    hdr.append(node('h1', 'tools-print-title', 'Formulaire de demande de transfert'));

    const reqBlock = node('div', 'tools-print-block');
    reqBlock.append(
      node('div', 'tools-print-label', 'Pharmacie requérante'),
      node('div', 'tools-print-plain is-strong', req.pharmacyName),
      node('div', 'tools-print-plain', req.address),
      node('div', 'tools-print-plain', [req.phone && `Tél. : ${req.phone}`, req.fax && `Téléc. : ${req.fax}`].filter(Boolean).join(' | ')),
    );

    const ptRow = node('div', 'tools-print-cols3');
    ptRow.append(
      printBlock('Date', trDate.input.value.trim()),
      printBlock('Patient', trPatient.input.value.trim()),
      printBlock('DDN', trDdn.input.value.trim()),
    );

    const contactLine = [
      trContactPhone.input.value.trim() && `Tél. : ${trContactPhone.input.value.trim()}`,
      trContactFax.input.value.trim() && `Téléc. : ${trContactFax.input.value.trim()}`,
    ].filter(Boolean).join(' | ');
    const contactBlock = printBlock('Pharmacie à contacter', contactLine);

    const urgChecked = transferPane.querySelector('input[name="tools-transfer-urgency"]:checked');
    const consentText = (trConsent.checked ? 'Oui' : 'Non') + (trAtp.input.value.trim() ? ` | Initiales ATP : ${trAtp.input.value.trim()}` : '');
    const metaCols = node('div', 'tools-print-cols2');
    metaCols.append(
      printBlock('Consentement obtenu', consentText),
      printBlock('Priorité du transfert', urgChecked?.value || ''),
    );

    let trTypeLabel = '';
    let trTypeDetails = '';
    if (trDefinitifRadio.checked) {
      trTypeLabel = 'Transfert de dossier définitif (complet)';
    } else if (trCompletRadio.checked) {
      trTypeLabel = 'Transfert complet pour certains médicaments';
      trTypeDetails = trCompletMeds.input.value.trim();
    } else if (trPartielRadio.checked) {
      trTypeLabel = `Transfert partiel pour ${trPartielDuration.value.trim() || '___'} ${trPartielUnit.value || 'jours'}`;
      trTypeDetails = trPartielMeds.input.value.trim();
    }

    const extraLine = [
      trInsurance.checked ? 'Assurances : Oui' : 'Assurances : Non',
      trMaster.checked ? 'Joindre dossier maître : Oui' : '',
    ].filter(Boolean).join(' | ');

    const signCols = node('div', 'tools-print-cols2');
    signCols.append(
      printBlock('Pharmacien en service', req.pharmacistName),
      printBlock('# Licence', req.licenseNumber ? `Licence : ${req.licenseNumber}` : ''),
    );

    pageEl.append(
      hdr,
      reqBlock,
      ptRow,
      contactBlock,
      metaCols,
      printBlock('À transférer', trTypeLabel),
      printBlock('Médicaments / détails', trTypeDetails, { box: true, tall: true }),
      printBlock('Information complémentaire', extraLine),
      printBlock('Notes importantes', trNotes.input.value.trim(), { box: true }),
      printBlock('Notes particulières pour la pharmacie requérante', trContinuity.input.value.trim(), { box: true }),
      signCols,
    );
    openPrintHost('transfer', [pageEl]);
  });

  const contactHeading = node('h4', '', 'Pharmacie à contacter & détails de la demande');
  const compHeading = node('h4', '', 'Information complémentaire');
  transferCard.append(
    transferHead,
    requesterBox,
    contactHeading,
    reqPatientGrid,
    contactGrid,
    consentRow,
    urgencyGroup,
    typeGroup,
    compHeading,
    trInsuranceLbl,
    trMasterLbl,
    trNotes.wrap,
    trContinuity.wrap,
    trActions,
  );
  transferPane.append(transferCard);

  // ---------------------------------------------------------------------------
  // 2. Calculateur clinique adaptatif
  // ---------------------------------------------------------------------------
  const calcPane = node('section', 'tools-pane');
  calcPane.id = 'tools-pane-calculator';
  calcPane.setAttribute('role', 'tabpanel');
  calcPane.setAttribute('aria-labelledby', 'tools-tab-calculator');
  calcPane.hidden = true;

  const round1 = (n) => Math.round(n * 10) / 10;
  const num1 = (n) => Number(n).toFixed(1).replace('.', ',');
  const fmtSmart = (n, dec = 2) => {
    const x = Number(n);
    if (!Number.isFinite(x)) return '';
    if (Math.abs(x - Math.round(x)) < 1e-9) return String(Math.round(x));
    return x.toFixed(dec).replace(/0+$/, '').replace(/\.$/, '');
  };
  const todayIso = () => new Date().toISOString().slice(0, 10);
  const addDaysIso = (n, unit) => {
    const d = new Date();
    d.setDate(d.getDate() + (unit === 'weeks' ? n * 7 : n));
    return d.toISOString().slice(0, 10);
  };
  const getWeightKg = (v) => (v.poidsKg ? v.poidsKg : v.poidsLb ? v.poidsLb * KG_PER_LB : 0);
  const classifyWarfarin = (inr, t23) => {
    if (t23) return inr < 2 ? 'sous-thérapeutique' : inr <= 3 ? 'thérapeutique' : 'suprathérapeutique';
    return inr < 2.5 ? 'sous-thérapeutique' : inr <= 3.5 ? 'thérapeutique' : 'suprathérapeutique';
  };
  const applyPctRange = (wk, pctStr) => {
    const m = pctStr.match(/-?\d+[.,]?\d*/g);
    if (!m || !m.length) return 'continuer idem';
    const nums = m.map((x) => parseFloat(x.replace(',', '.')) / 100);
    if (nums.length === 1) return `${(wk * (1 + nums[0])).toFixed(1)} mg/sem`;
    const a = wk * (1 + nums[0]);
    const b = wk * (1 + nums[1]);
    return `${Math.min(a, b).toFixed(1)} – ${Math.max(a, b).toFixed(1)} mg/sem`;
  };
  const extractFollowup = (s) => {
    const t = s.toLowerCase();
    const m = t.match(/(\d+)\s*(?:–|-)?\s*(\d+)?\s*(semaine|semaines|jour|jours)/);
    if (!m) return { n: 4, unit: 'weeks', label: '4 semaines' };
    const n2 = m[2] ? Number(m[2]) : Number(m[1]);
    const u = m[3].startsWith('jour') ? 'days' : 'weeks';
    const base = u === 'weeks' ? (n2 > 1 ? 'semaines' : 'semaine') : (n2 > 1 ? 'jours' : 'jour');
    return { n: n2, unit: u, label: `${m[1]}${m[2] ? `–${m[2]}` : ''} ${base}` };
  };

  const calcResultBox = node('div', 'tools-calc-result');
  calcResultBox.id = 'tools-calc-result';
  calcResultBox.setAttribute('role', 'status');
  calcResultBox.setAttribute('aria-live', 'polite');

  const calcCopyPreview = node('pre', 'tools-copy-preview');
  calcCopyPreview.id = 'tools-calc-copy-preview';
  calcCopyPreview.hidden = true;

  function renderCalcResult(rows = [], notes = [], level = 'ok') {
    calcResultBox.replaceChildren();
    for (const [k, val] of rows) {
      const row = node('div', 'tools-calc-row');
      row.append(node('strong', '', `${k} : `), document.createTextNode(String(val)));
      calcResultBox.append(row);
    }
    for (const n of notes) {
      calcResultBox.append(node('div', `tools-calc-note is-${level}`, n));
    }
  }

  function updateCopyPreview(text) {
    lastCalcCopyText = text || '';
    calcCopyPreview.textContent = lastCalcCopyText;
    calcCopyPreview.hidden = !lastCalcCopyText;
  }

  const CALC_DEFS = {
    pedi: {
      label: 'Pédiatrique',
      fields: [
        { id: 'poidsPair', label: 'Poids', type: 'weightPair' },
        { id: 'dose', label: 'Dose (mg/kg/dose)', type: 'number', value: '' },
        { id: 'concPair', label: 'Concentration', type: 'concPair', value: '', mode: 'mg5ml', options: [['mgml', 'mg/mL'], ['mg5ml', 'mg/5mL']] },
      ],
      run: (v) => {
        const kg = getWeightKg(v);
        const doseMg = kg * v.dose;
        const doseDay = doseMg * 4;
        const mgPerMl = v.concMode === 'mg5ml' ? v.conc / 5 : v.conc;
        const mlDose = doseMg / Math.max(0.0001, mgPerMl);
        updateCopyPreview('');
        return renderCalcResult([
          ['Dose quotidienne', `${Math.round(doseDay)} mg`],
          ['Dose par prise', `${round1(mlDose).toFixed(1)} mL (${Math.round(doseMg)} mg)`],
        ]);
      },
    },
    pyrantel: {
      label: 'Pyrantel',
      fields: [
        { id: 'poidsPair', label: 'Poids', type: 'weightPair' },
        { id: 'mgBaseKg', label: 'Dose mg base/kg', type: 'number', value: '11' },
      ],
      run: (v) => {
        const kg = getWeightKg(v);
        const rawDose = kg * v.mgBaseKg;
        const maxDoseMg = 8 * 125;
        const dose = Math.min(rawDose, maxDoseMg);
        const capped = rawDose > maxDoseMg;
        const compDose = Math.round((dose / 125) * 4) / 4;
        const compTotal = Math.round(((dose * 2) / 125) * 4) / 4;
        const mlDose = dose / 50;
        const mlTotal = mlDose * 2;
        const notes = capped ? ['Dose plafonnée : maximum 8 comprimés (1000 mg) par dose.'] : [];
        updateCopyPreview('');
        return renderCalcResult([
          ['Posologie comprimé', `${fmtSmart(compDose, 2)} comprimé(s) de 125 mg`],
          ['Posologie liquide', `${fmtSmart(round1(mlDose), 1)} mL (250 mg/5mL)`],
          ['Total traitement (J0 + J14) comprimés', `${fmtSmart(compTotal, 2)} comprimé(s)`],
          ['Total traitement (J0 + J14) liquide', `${fmtSmart(round1(mlTotal), 1)} mL`],
        ], notes, capped ? 'warn' : 'ok');
      },
    },
    abx_ped: {
      label: 'Antibiotique pédiatrique',
      fields: [
        { id: 'poidsPair', label: 'Poids', type: 'weightPair' },
        { id: 'dose', label: 'Dose', type: 'number', value: '50' },
        { id: 'doseMode', label: 'Type de dose', type: 'select', value: 'day', options: [['day', 'mg/kg/jr'], ['dose', 'mg/kg/dose']] },
        { id: 'prises', label: 'Prises / jour', type: 'number', value: '2' },
        { id: 'concMg5', label: 'Suspension (mg/5mL)', type: 'number', value: '250' },
        { id: 'duree', label: 'Durée traitement (jours)', type: 'number', value: '7' },
      ],
      run: (v) => {
        const kg = getWeightKg(v);
        const prises = Math.max(1, v.prises || 1);
        const dosePer = v.doseMode === 'day' ? (kg * v.dose) / prises : kg * v.dose;
        const doseDay = dosePer * prises;
        const mlPer = (dosePer * 5) / Math.max(0.0001, v.concMg5);
        const totalMl = mlPer * prises * Math.max(1, v.duree || 1);
        updateCopyPreview('');
        return renderCalcResult([
          ['Dose quotidienne', `${Math.round(doseDay)} mg`],
          ['Dose par prise', `${round1(mlPer).toFixed(1)} mL (${Math.round(dosePer)} mg)`],
          ['Total mL traitement', `${round1(totalMl).toFixed(1)} mL`],
        ]);
      },
    },
    warfarin: {
      label: 'Warfarine (ajustement)',
      fields: [
        { id: 'target', label: 'Cible INR', type: 'select', value: '23', options: [['23', '2.0–3.0'], ['2535', '2.5–3.5']] },
        { id: 'inr', label: 'INR actuel', type: 'number', value: '' },
        { id: 'weekly', label: 'Dose hebdo actuelle (mg)', type: 'number', value: '' },
        { id: 'variation', label: 'Facteur de variation identifié ?', type: 'select', value: 'non', options: [['oui', 'Oui'], ['non', 'Non']] },
      ],
      run: (v) => {
        const i = v.inr;
        const t23 = v.target === '23';
        const varId = v.variation === 'oui';
        const wk = v.weekly;
        let suggestion = '';
        let pct = '';
        let doseTxt = 'continuer idem';
        if (varId) {
          if (t23) {
            if (i <= 1.5) suggestion = 'Dose de charge × 3 jours puis INR dans 1 semaine; Aviser MD; Considérer HFPM — INR dans 3 jours';
            else if (i <= 1.79) suggestion = 'Dose de charge × 2 jours puis INR dans 1–2 semaines; Aviser MD; Considérer HFPM — INR dans 3 jours';
            else if (i <= 1.99) suggestion = 'Dose de charge × 1 jour puis INR dans 4 semaines';
            else if (i <= 3.09) suggestion = 'INR thérapeutique — continuer même dose · INR dans 4 semaines';
            else if (i <= 3.39) suggestion = 'INR suprathérapeutique — continuer même dose · INR dans 2–4 semaines';
            else if (i <= 3.79) suggestion = 'Omettre une dose ou continuer à monitorer · INR dans 1–2 semaines';
            else if (i <= 4.59) suggestion = 'Omettre une dose · INR dans 1 semaine';
            else suggestion = 'Omettre 2 doses · INR dans 1 semaine';
          } else {
            if (i <= 1.5) suggestion = 'Dose de charge × 3 jours puis INR dans 1 semaine; Aviser MD; Considérer HFPM — INR dans 3 jours';
            else if (i <= 1.99) suggestion = 'Dose de charge × 2 jours puis INR dans 1 semaine; Aviser MD; Considérer HFPM — INR dans 3 jours';
            else if (i <= 2.29) suggestion = 'Dose de charge × 1 jour · INR dans 1–2 semaines';
            else if (i <= 2.49) suggestion = 'Dose de charge × 1 jour · INR dans 2–4 semaines';
            else if (i <= 3.59) suggestion = 'INR thérapeutique — continuer même dose · INR dans 4 semaines';
            else if (i <= 3.99) suggestion = 'INR suprathérapeutique — continuer même dose · INR dans 2–4 semaines';
            else if (i <= 4.49) suggestion = 'Omettre une dose ou continuer à monitorer · INR dans 1 semaine';
            else if (i <= 5.39) suggestion = 'Omettre une dose · INR dans 1 semaine · Aviser MD';
            else suggestion = 'Omettre 2 doses · Diriger vers MD — INR dans 2 jours';
          }
        } else if (t23) {
          if (i <= 1.5) { suggestion = 'Dose de charge × 2–3 jours puis INR dans 1 semaine · Aviser MD — Considérer HFPM (INR dans 3–4 jours) · Augmenter dose de 15–20%'; pct = '15–20%'; }
          else if (i <= 1.79) { suggestion = 'Dose de charge × 2 jours puis INR dans 1–2 semaines · Aviser MD — Considérer HFPM · Augmenter dose de 10–12,5%'; pct = '10–12,5%'; }
          else if (i <= 1.99) { suggestion = 'Dose de charge × 1 jour puis INR dans 2–4 semaines · Augmenter dose de 5–7,5%'; pct = '5–7,5%'; }
          else if (i <= 3.09) suggestion = 'INR thérapeutique — continuer même dose · INR dans 4 semaines';
          else if (i <= 3.39) suggestion = 'INR suprathérapeutique — continuer même dose · INR dans 2–4 semaines';
          else if (i <= 3.79) { suggestion = 'INR suprathérapeutique · Diminuer dose de 5%'; pct = '-5%'; }
          else if (i <= 4.59) { suggestion = 'Omettre 1 dose et INR dans 1 semaine · Diminuer dose de 5–7,5%'; pct = '-5 à -7,5%'; }
          else { suggestion = 'Omettre 2 doses et INR dans 2 jours · Diminuer dose de 10–15%'; pct = '-10 à -15%'; }
        } else {
          if (i <= 1.5) { suggestion = 'Dose de charge × 3 jours puis INR dans 1 semaine · Aviser MD — HFPM (INR dans 3–4 jours) · Augmenter dose de 15–20%'; pct = '15–20%'; }
          else if (i <= 1.89) { suggestion = 'Dose de charge × 2 jours puis INR dans 1 semaine · Aviser MD — HFPM · Augmenter dose de 10–12,5%'; pct = '10–12,5%'; }
          else if (i <= 2.29) { suggestion = 'Dose de charge × 1 jour puis INR dans 2 semaines · Augmenter dose de 7,5–10%'; pct = '7,5–10%'; }
          else if (i <= 2.49) { suggestion = 'INR sub-thérapeutique · INR dans 2–4 semaines · Augmenter dose de 3–5%'; pct = '3–5%'; }
          else if (i <= 3.59) suggestion = 'INR thérapeutique — continuer même dose · INR dans 4 semaines';
          else if (i <= 3.99) suggestion = 'INR suprathérapeutique — continuer même dose · INR dans 2–4 semaines';
          else if (i <= 4.49) { suggestion = 'Omettre 1 dose et INR dans 1 semaine · Diminuer dose de 2,5–5%'; pct = '-2,5 à -5%'; }
          else if (i <= 5.39) { suggestion = 'Omettre 1 dose et INR dans 1 semaine · Aviser MD · Diminuer dose de 5–7,5%'; pct = '-5 à -7,5%'; }
          else { suggestion = 'Omettre 2 doses et INR dans 2 jours · Diriger vers MD · Diminuer dose de 10–15%'; pct = '-10 à -15%'; }
        }
        const rows = [];
        if (pct) {
          rows.push(['Ajustement dose', pct]);
          doseTxt = wk ? applyPctRange(wk, pct) : `ajuster ${pct}`;
        }
        if (wk && pct) rows.push(['Dose hebdo cible (approx.)', doseTxt]);
        const cls = classifyWarfarin(i, t23);
        const cibleTxt = t23 ? '2-3' : '2,5-3,5';
        const freq = extractFollowup(suggestion);
        const nextDate = addDaysIso(freq.n, freq.unit);
        const copyTxt = `${todayIso()}: INR = ${num1(i)} (${cls}). Cible: ${cibleTxt}. Dose: ${doseTxt || 'continuer idem'}. Facteur de variation: ${v.variation}. Prochain INR dans ${freq.label} le ${nextDate}.`;
        updateCopyPreview(copyTxt);
        return renderCalcResult(rows, [suggestion], 'warn');
      },
    },
    custom: {
      label: 'Autre',
      fields: [
        { id: 'poidsPair', label: 'Poids', type: 'weightPair' },
        { id: 'dose', label: 'Dose', type: 'number', value: '' },
        { id: 'doseMode', label: 'Type de dose', type: 'select', value: 'day', options: [['day', 'mg/kg/jr'], ['dose', 'mg/kg/dose']] },
        { id: 'prises', label: 'Prises / jour', type: 'number', value: '2' },
        { id: 'duree', label: 'Durée traitement (jours)', type: 'number', value: '7' },
        { id: 'concMg', label: 'Concentration (mg)', type: 'number', value: '' },
        { id: 'concMl', label: 'Unité (mL)', type: 'number', value: '' },
      ],
      run: (v) => {
        const kg = getWeightKg(v);
        const prises = Math.max(1, v.prises || 1);
        const dosePer = v.doseMode === 'day' ? (kg * v.dose) / prises : kg * v.dose;
        const day = dosePer * prises;
        const rows = [['Dose par jour', `${Math.round(day)} mg`], ['Dose par prise', `${Math.round(dosePer)} mg`]];
        if (v.concMg && v.concMl) {
          const mlDose = dosePer / (v.concMg / Math.max(0.0001, v.concMl));
          const totalMl = mlDose * prises * Math.max(1, v.duree || 1);
          rows.push(['Ratio concentration', `${v.concMg} mg / ${v.concMl} mL`]);
          rows.push(['Volume par prise', `${round1(mlDose).toFixed(1)} mL`]);
          rows.push(['Total mL traitement', `${round1(totalMl).toFixed(1)} mL`]);
        }
        updateCopyPreview('');
        return renderCalcResult(rows);
      },
    },
  };

  const calcCard = node('div', 'tools-card');
  calcCard.append(
    node('h3', '', 'Calculateur clinique adaptatif'),
    node('p', 'small muted', 'Doses pédiatriques, pyrantel, antibiotiques, warfarine — validation clinique finale par le pharmacien requise.'),
  );
  const calcTypeField = labeledInput('tools-calc-type', 'Type de calculateur', {
    tag: 'select',
    options: Object.entries(CALC_DEFS).map(([k, v]) => [k, v.label]),
  });
  const calcForm = node('div', 'tools-calc-grid');
  calcForm.id = 'tools-calc-form';

  const pediRefCard = node('div', 'tools-ref-card');
  pediRefCard.id = 'tools-calc-ref-card';
  pediRefCard.append(node('h4', '', 'Référence rapide (pédiatrie)'));
  const pediTableWrap = node('div', 'tools-table-wrap');
  const pediTable = node('table', 'tools-ref-table');
  const pediThead = document.createElement('thead');
  const pediTr = document.createElement('tr');
  for (const h of ['Médicament', 'Dose', 'Fréquence', 'Maximum']) pediTr.append(node('th', '', h));
  pediThead.append(pediTr);
  const pediTbody = document.createElement('tbody');
  for (const row of PEDI_REF_ROWS) {
    const tr = document.createElement('tr');
    for (const cell of row) tr.append(node('td', '', cell));
    pediTbody.append(tr);
  }
  pediTable.append(pediThead, pediTbody);
  pediTableWrap.append(pediTable);
  pediRefCard.append(pediTableWrap);

  const calcActions = node('div', 'actions');
  const calcSubmitBtn = node('button', 'primary', 'Calculer');
  calcSubmitBtn.type = 'button';
  calcSubmitBtn.id = 'tools-calc-submit';
  const calcResetBtn = node('button', 'secondary', 'Réinitialiser');
  calcResetBtn.type = 'button';
  calcResetBtn.id = 'tools-calc-reset';
  const calcCopyBtn = node('button', 'secondary', 'Copier la note');
  calcCopyBtn.type = 'button';
  calcCopyBtn.id = 'tools-calc-copy';
  calcCopyBtn.hidden = true;
  calcActions.append(calcSubmitBtn, calcResetBtn, calcCopyBtn);

  function renderCalcFields() {
    const modeKey = calcTypeField.input.value || 'pedi';
    const def = CALC_DEFS[modeKey] || CALC_DEFS.pedi;
    calcForm.replaceChildren();
    calcResultBox.replaceChildren();
    updateCopyPreview('');

    for (const field of def.fields) {
      if (field.type === 'weightPair') {
        const wrap = node('div', 'field');
        const lbl = node('span', 'tools-field-label', field.label);
        const pair = node('div', 'tools-pair-grid');
        const kg = document.createElement('input');
        kg.type = 'number';
        kg.step = 'any';
        kg.id = 'tools-calc-poidsKg';
        kg.placeholder = 'kg';
        kg.setAttribute('aria-label', 'Poids en kg');
        const lb = document.createElement('input');
        lb.type = 'number';
        lb.step = 'any';
        lb.id = 'tools-calc-poidsLb';
        lb.placeholder = 'lbs';
        lb.setAttribute('aria-label', 'Poids en lbs');
        kg.addEventListener('input', () => {
          const val = parseFloat(kg.value);
          lb.value = Number.isFinite(val) ? (val / KG_PER_LB).toFixed(2) : '';
        });
        lb.addEventListener('input', () => {
          const val = parseFloat(lb.value);
          kg.value = Number.isFinite(val) ? (val * KG_PER_LB).toFixed(2) : '';
        });
        pair.append(kg, lb);
        wrap.append(lbl, pair);
        calcForm.append(wrap);
      } else if (field.type === 'concPair') {
        const wrap = node('div', 'field');
        const lbl = node('label', '', field.label);
        lbl.htmlFor = 'tools-calc-conc';
        const pair = node('div', 'tools-pair-grid');
        const concInp = document.createElement('input');
        concInp.type = 'number';
        concInp.step = 'any';
        concInp.id = 'tools-calc-conc';
        concInp.value = field.value || '';
        const concMode = document.createElement('select');
        concMode.id = 'tools-calc-concMode';
        concMode.setAttribute('aria-label', 'Unité de concentration');
        for (const [val, txt] of field.options || []) {
          const opt = document.createElement('option');
          opt.value = val;
          opt.textContent = txt;
          concMode.append(opt);
        }
        concMode.value = field.mode || 'mg5ml';
        pair.append(concInp, concMode);
        wrap.append(lbl, pair);
        calcForm.append(wrap);
      } else {
        const f = labeledInput(`tools-calc-${field.id}`, field.label, {
          tag: field.type === 'select' ? 'select' : 'input',
          type: field.type === 'select' ? undefined : field.type,
          step: field.type === 'number' ? 'any' : undefined,
          options: field.options,
          value: field.value,
        });
        calcForm.append(f.wrap);
      }
    }
    pediRefCard.hidden = modeKey !== 'pedi';
    calcCopyBtn.hidden = modeKey !== 'warfarin';
  }

  function readCalcValues() {
    const modeKey = calcTypeField.input.value || 'pedi';
    const def = CALC_DEFS[modeKey] || CALC_DEFS.pedi;
    const vals = {};
    for (const m of def.fields) {
      if (m.type === 'weightPair') {
        vals.poidsKg = Number(document.getElementById('tools-calc-poidsKg')?.value || 0);
        vals.poidsLb = Number(document.getElementById('tools-calc-poidsLb')?.value || 0);
      } else if (m.type === 'concPair') {
        vals.conc = Number(document.getElementById('tools-calc-conc')?.value || 0);
        vals.concMode = document.getElementById('tools-calc-concMode')?.value || 'mg5ml';
      } else {
        const raw = document.getElementById(`tools-calc-${m.id}`)?.value ?? '';
        vals[m.id] = m.type === 'number' ? Number(raw || 0) : raw;
      }
    }
    return vals;
  }

  calcSubmitBtn.addEventListener('click', () => {
    const def = CALC_DEFS[calcTypeField.input.value || 'pedi'] || CALC_DEFS.pedi;
    try {
      def.run(readCalcValues());
    } catch {
      renderCalcResult([], ['Paramètres invalides.'], 'warn');
    }
  });
  calcResetBtn.addEventListener('click', () => renderCalcFields());
  calcTypeField.input.addEventListener('change', () => renderCalcFields());
  calcCopyBtn.addEventListener('click', async () => {
    if (!lastCalcCopyText) return renderCalcResult([], ['Calculez d’abord.'], 'warn');
    try {
      await globalThis.navigator?.clipboard?.writeText?.(lastCalcCopyText);
      calcCopyBtn.textContent = 'Copié';
      globalThis.setTimeout?.(() => { calcCopyBtn.textContent = 'Copier la note'; }, 1200);
    } catch {
      onStatus('Copiez le texte affiché manuellement.');
    }
  });
  renderCalcFields();

  calcCard.append(calcTypeField.wrap, calcForm, calcActions, calcResultBox, calcCopyPreview);
  calcPane.append(calcCard, pediRefCard);

  // ---------------------------------------------------------------------------
  // 3. Calendrier pilulier (Dispill) — 35 périodes
  // ---------------------------------------------------------------------------
  const dispillPane = node('section', 'tools-pane');
  dispillPane.id = 'tools-pane-dispill';
  dispillPane.setAttribute('role', 'tabpanel');
  dispillPane.setAttribute('aria-labelledby', 'tools-tab-dispill');
  dispillPane.hidden = true;

  const dispillCard = node('div', 'tools-card');
  dispillCard.append(
    node('h3', '', 'Calendrier pilulier (Dispill)'),
    node('p', 'small muted', 'Complétez les champs (ou laissez la date vide pour un gabarit vierge de 35 lignes), puis générez et imprimez.'),
  );
  const dpPatient = labeledInput('tools-dispill-patient', 'Patient', { maxLength: 140, placeholder: 'Nom, prénom' });
  const dpStart = labeledInput('tools-dispill-start', 'Date de début (facultatif)', { type: 'date' });
  const dpGrid = node('div', 'two-columns');
  dpGrid.append(dpPatient.wrap, dpStart.wrap);

  const dpFreqSet = node('fieldset', 'tools-fieldset');
  dpFreqSet.append(node('legend', '', 'Fréquence'));
  const dpFreqWrap = node('div', 'tools-radio-row');
  for (const [days, labelTxt, checked] of [
    ['7', 'Hebdomadaire (7 j)', true],
    ['14', 'Aux 2 semaines (14 j)', false],
    ['28', 'Aux 4 semaines (28 j)', false],
  ]) {
    const lbl = node('label', 'inline-check');
    const r = document.createElement('input');
    r.type = 'radio';
    r.name = 'tools-dispill-freq';
    r.value = days;
    r.id = `tools-dispill-q${days}`;
    r.checked = checked;
    lbl.append(r, node('span', '', labelTxt));
    dpFreqWrap.append(lbl);
  }
  dpFreqSet.append(dpFreqWrap);

  const dpActions = node('div', 'actions');
  const dpGenerateBtn = node('button', 'primary', 'Générer le calendrier');
  dpGenerateBtn.type = 'button';
  dpGenerateBtn.id = 'tools-dispill-generate';
  const dpPrintBtn = node('button', 'secondary', 'Imprimer');
  dpPrintBtn.type = 'button';
  dpPrintBtn.id = 'tools-dispill-print';
  dpActions.append(dpGenerateBtn, dpPrintBtn);

  const dpOutput = node('div', 'tools-dispill-output');
  dpOutput.id = 'tools-dispill-output';

  function buildDispillDocumentFragment() {
    const startRaw = dpStart.input.value.trim();
    const patient = dpPatient.input.value.trim();
    const checkedFreq = dispillPane.querySelector('input[name="tools-dispill-freq"]:checked');
    const stepDays = Number(checkedFreq?.value || 7);

    const wrap = node('div', 'tools-dispill-sheet');
    if (patient) wrap.append(node('p', 'tools-dispill-patient-title', patient));

    const table = node('table', 'tools-dispill-table');
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    for (const col of ['Début', 'Fin', 'Préparé par', 'Vérification', 'Changement']) htr.append(node('th', '', col));
    thead.append(htr);
    const tbody = document.createElement('tbody');

    const rows = [];
    if (!startRaw) {
      for (let i = 0; i < 35; i += 1) rows.push(['', '']);
    } else {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startRaw);
      if (m) {
        const startUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const endLimit = startUtc + stepDays * 35 * 86_400_000;
        let curStart = startUtc;
        let curEnd = startUtc + (stepDays - 1) * 86_400_000;
        while (curStart <= endLimit) {
          const sd = new Date(curStart);
          const ed = new Date(curEnd);
          rows.push([
            `${sd.getUTCDate()}/${sd.getUTCMonth() + 1}`,
            `${ed.getUTCDate()}/${ed.getUTCMonth() + 1}`,
          ]);
          curStart += stepDays * 86_400_000;
          curEnd += stepDays * 86_400_000;
        }
      }
    }

    for (const [d1, d2] of rows) {
      const tr = document.createElement('tr');
      tr.append(node('td', 'is-date', d1), node('td', 'is-date', d2), node('td'), node('td'), node('td'));
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    return wrap;
  }

  function renderDispill() {
    dpOutput.replaceChildren(buildDispillDocumentFragment());
  }

  dpGenerateBtn.addEventListener('click', renderDispill);
  dpPrintBtn.addEventListener('click', () => {
    renderDispill();
    const sheet = buildDispillDocumentFragment();
    openPrintHost('dispill', [sheet]);
  });

  dispillCard.append(dpGrid, dpFreqSet, dpActions, dpOutput);
  dispillPane.append(dispillCard);

  // ---------------------------------------------------------------------------
  // 4. Horaire / Feuille de temps (1 seule copie, sauvegarde dossier local)
  // ---------------------------------------------------------------------------
  const timesheetPane = node('section', 'tools-pane');
  timesheetPane.id = 'tools-pane-timesheet';
  timesheetPane.setAttribute('role', 'tabpanel');
  timesheetPane.setAttribute('aria-labelledby', 'tools-tab-timesheet');
  timesheetPane.hidden = true;

  const tsCard = node('div', 'tools-card');
  const tsHeaderRow = node('div', 'tools-section-head');
  const tsHeading = node('h3', '', 'Feuille de temps / Horaire');
  tsHeading.id = 'tools-timesheet-title';
  const tsSub = node('p', 'small muted', 'Configuration d’équipe enregistrée dans le dossier local de votre pharmacie — période de 2 semaines (lundi au samedi).');
  tsHeaderRow.append(tsHeading, tsSub);

  const tsConfigBox = node('div', 'tools-requester-box');
  tsConfigBox.id = 'tools-timesheet-config';
  const tsPharmInput = labeledInput('tools-timesheet-pharmacy', 'Nom de la pharmacie', { placeholder: 'ex. Pharmacie Centrale', maxLength: 160 });
  const tsEmpsInput = labeledInput('tools-timesheet-employees', 'Noms des employés (un par ligne)', {
    tag: 'textarea', rows: 4, placeholder: 'ex.\nAlex\nCamille\nMarie',
  });
  const tsStatus = node('p', 'status small', '');
  tsStatus.id = 'tools-timesheet-status';
  tsStatus.setAttribute('role', 'status');
  tsStatus.setAttribute('aria-live', 'polite');
  const tsConfigActions = node('div', 'actions tools-inline-actions');
  const tsSaveBtn = node('button', 'primary compact-btn', 'Enregistrer dans le dossier local');
  tsSaveBtn.type = 'button';
  tsSaveBtn.id = 'tools-timesheet-save';
  const tsSkipBtn = node('button', 'secondary compact-btn', 'Continuer vers la grille');
  tsSkipBtn.type = 'button';
  tsSkipBtn.id = 'tools-timesheet-skip';
  tsConfigActions.append(tsSaveBtn, tsSkipBtn, tsStatus);
  tsConfigBox.append(tsPharmInput.wrap, tsEmpsInput.wrap, tsConfigActions);

  const tsControls = node('div', 'tools-timesheet-controls');
  tsControls.id = 'tools-timesheet-controls';
  const tsStartField = labeledInput('tools-timesheet-start', 'Premier lundi de la période', { type: 'date' });
  const tsCtrlActions = node('div', 'actions');
  const tsGenerateBtn = node('button', 'secondary', 'Générer l’horaire (2 semaines)');
  tsGenerateBtn.type = 'button';
  tsGenerateBtn.id = 'tools-timesheet-generate';
  const tsEditConfigBtn = node('button', 'secondary', 'Modifier la configuration');
  tsEditConfigBtn.type = 'button';
  tsEditConfigBtn.id = 'tools-timesheet-edit-config';
  const tsPrintBtn = node('button', 'primary', 'Imprimer');
  tsPrintBtn.type = 'button';
  tsPrintBtn.id = 'tools-timesheet-print';
  tsCtrlActions.append(tsGenerateBtn, tsEditConfigBtn, tsPrintBtn);
  tsControls.append(tsStartField.wrap, tsCtrlActions);

  const tsWeeksContainer = node('div', 'tools-timesheet-weeks');
  tsWeeksContainer.id = 'tools-timesheet-weeks';

  function updateTimesheetTitle() {
    const name = tsPharmInput.input.value.trim();
    tsHeading.textContent = name ? `${name} – Horaire` : 'Feuille de temps / Horaire';
  }

  function currentEmployeesList() {
    const lines = tsEmpsInput.input.value.split('\n').map((n) => n.trim()).filter(Boolean);
    return lines.length ? lines : [''];
  }

  function buildWeekTable(mondayUtcMs, employees) {
    const table = node('table', 'tools-timesheet-table');
    const thead = document.createElement('thead');
    const row1 = document.createElement('tr');
    const cornerTh = document.createElement('th');
    cornerTh.rowSpan = 2;
    cornerTh.textContent = 'Employé';
    row1.append(cornerTh);
    for (let i = 0; i < 6; i += 1) {
      const d = new Date(mondayUtcMs + i * 86_400_000);
      row1.append(node('th', '', `${d.getUTCDate()}/${d.getUTCMonth() + 1}`));
    }
    const row2 = document.createElement('tr');
    for (let i = 0; i < 6; i += 1) row2.append(node('th', '', DAYS_FR[i]));
    thead.append(row1, row2);

    const tbody = document.createElement('tbody');
    for (const emp of employees) {
      const tr = document.createElement('tr');
      const nameTd = document.createElement('td');
      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'ts-emp-input';
      nameInp.value = emp;
      nameInp.setAttribute('aria-label', 'Nom de l’employé');
      nameTd.append(nameInp);
      tr.append(nameTd);
      for (let i = 0; i < 6; i += 1) {
        const cellTd = document.createElement('td');
        const shiftInp = document.createElement('input');
        shiftInp.type = 'text';
        shiftInp.className = 'ts-shift-input';
        shiftInp.setAttribute('aria-label', `${emp || 'Employé'} — ${DAYS_FR[i]}`);
        cellTd.append(shiftInp);
        tr.append(cellTd);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    return table;
  }

  function generateTimesheetWeeks() {
    const raw = tsStartField.input.value.trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return;
    const picked = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    const day = picked.getUTCDay() || 7;
    const nextMonday = picked.getTime() + (day === 1 ? 0 : (8 - day) * 86_400_000);
    const emps = currentEmployeesList();
    tsWeeksContainer.replaceChildren(
      buildWeekTable(nextMonday, emps),
      buildWeekTable(nextMonday + 7 * 86_400_000, emps),
    );
  }

  tsStartField.input.addEventListener('change', generateTimesheetWeeks);
  tsGenerateBtn.addEventListener('click', generateTimesheetWeeks);

  tsSaveBtn.addEventListener('click', async () => {
    const pharmacyName = tsPharmInput.input.value.trim();
    const employees = tsEmpsInput.input.value.split('\n').map((n) => n.trim()).filter(Boolean).slice(0, 60);
    storeTools.timesheet = { pharmacyName, employees };
    updateTimesheetTitle();
    if (typeof api === 'function') {
      try {
        const reply = await api('pharmacy-tools-save', { timesheet: storeTools.timesheet });
        if (reply?.ok) {
          tsStatus.textContent = 'Configuration enregistrée dans le dossier de la pharmacie.';
          onStatus('Configuration d’horaire enregistrée.');
        }
      } catch {
        tsStatus.textContent = 'Impossible d’enregistrer la configuration.';
      }
    }
    tsConfigBox.hidden = true;
    tsControls.hidden = false;
    if (tsStartField.input.value) generateTimesheetWeeks();
  });

  tsSkipBtn.addEventListener('click', () => {
    updateTimesheetTitle();
    tsConfigBox.hidden = true;
    tsControls.hidden = false;
  });

  tsEditConfigBtn.addEventListener('click', () => {
    tsConfigBox.hidden = false;
    tsControls.hidden = true;
  });

  tsPrintBtn.addEventListener('click', () => {
    if (!tsWeeksContainer.children.length) {
      if (!tsStartField.input.value) tsStartField.input.value = todayLocalYmd();
      generateTimesheetWeeks();
    }
    const pageEl = node('article', 'tools-print-page tools-print-timesheet');
    pageEl.append(node('h1', 'tools-print-title tools-print-ts-title', tsHeading.textContent));
    for (const liveTable of tsWeeksContainer.querySelectorAll('table')) {
      const printTable = document.createElement('table');
      printTable.className = 'tools-print-ts-table';
      printTable.append(liveTable.querySelector('thead').cloneNode(true));
      const printBody = document.createElement('tbody');
      for (const tr of liveTable.querySelectorAll('tbody tr')) {
        const outTr = document.createElement('tr');
        for (const td of tr.querySelectorAll('td')) {
          const inp = td.querySelector('input');
          outTr.append(node('td', '', inp ? inp.value : td.textContent));
        }
        printBody.append(outTr);
      }
      printTable.append(printBody);
      pageEl.append(printTable);
    }
    openPrintHost('timesheet', [pageEl]);
  });

  tsCard.append(tsHeaderRow, tsConfigBox, tsControls, tsWeeksContainer);
  timesheetPane.append(tsCard);

  paneMap.set('transfer', transferPane);
  paneMap.set('calculator', calcPane);
  paneMap.set('dispill', dispillPane);
  paneMap.set('timesheet', timesheetPane);

  root.append(headerBar, subTabs, transferPane, calcPane, dispillPane, timesheetPane);
  container.replaceChildren(root);
  setSubTab(activeSubTab);

  async function hydrateFromVault({ force = false } = {}) {
    if (loadedFromStore && !force) return;
    if (typeof api !== 'function') return;
    try {
      const reply = await api('pharmacy-tools-get');
      if (!reply?.ok) return;
      loadedFromStore = true;
      const pharm = reply.profile || getPharmacy() || {};
      const vaccSet = reply.vaccSettings || {};
      const tools = reply.tools || {};
      storeTools = {
        transferRequester: {
          pharmacyName: tools.transferRequester?.pharmacyName || pharm.name || '',
          address: tools.transferRequester?.address || pharm.address || '',
          phone: tools.transferRequester?.phone || pharm.phone || '',
          fax: tools.transferRequester?.fax || pharm.fax || '',
          pharmacistName: tools.transferRequester?.pharmacistName || vaccSet.pharmacistName || '',
          licenseNumber: tools.transferRequester?.licenseNumber || vaccSet.licenseNumber || '',
        },
        timesheet: {
          pharmacyName: tools.timesheet?.pharmacyName || pharm.name || '',
          employees: Array.isArray(tools.timesheet?.employees) ? [...tools.timesheet.employees] : [],
        },
        posterLabel: String(tools.posterLabel ?? ''),
      };
      applyRequesterToInputs(storeTools.transferRequester);
      lastSavedRequesterJson = JSON.stringify(storeTools.transferRequester);

      tsPharmInput.input.value = storeTools.timesheet.pharmacyName || '';
      tsEmpsInput.input.value = storeTools.timesheet.employees.join('\n');
      updateTimesheetTitle();
      const hasTsConfig = Boolean(storeTools.timesheet.pharmacyName || storeTools.timesheet.employees.length);
      tsConfigBox.hidden = hasTsConfig;
      tsControls.hidden = !hasTsConfig;
    } catch {
      // Keep interactive local form usable even if tools storage isn't backed yet.
    }
  }

  return {
    activate() {
      setSubTab(activeSubTab);
      void hydrateFromVault({ force: true });
    },
    refresh() {
      loadedFromStore = false;
      void hydrateFromVault({ force: true });
    },
    reset() {
      loadedFromStore = false;
      storeTools = {
        transferRequester: {
          pharmacyName: '', address: '', phone: '', fax: '', pharmacistName: '', licenseNumber: '',
        },
        timesheet: { pharmacyName: '', employees: [] },
        posterLabel: '',
      };
      lastSavedRequesterJson = '';
      applyRequesterToInputs(storeTools.transferRequester);
      tsPharmInput.input.value = '';
      tsEmpsInput.input.value = '';
      tsWeeksContainer.replaceChildren();
      dpOutput.replaceChildren();
      transferStatus.textContent = '';
      tsStatus.textContent = '';
    },
  };
}
