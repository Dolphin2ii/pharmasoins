// Shared FR / EN language translator for public PharmaSoins pages (except the 8-language
// patient intake/followup pages). Reads and responds to `window.pharmasoinsSiteLang` from theme.js.
const frTextCache = new WeakMap();
const frAttrCache = new WeakMap();
const frHtmlCache = new WeakMap();

export const SITE_PAGE_EN = Object.freeze({
  shared: {
    skip: 'Skip to content',
    brandSub: 'Pharmacy · Quebec',
    navHome: 'Home',
    navPatient: 'Patient',
    navPharmacist: 'Pharmacist',
    navTech: 'Technical tools',
    navDocs: 'Documents',
    navFaq: 'FAQ',
    navDonate: 'Donate',
    footerAbout: 'About',
    footerPrivacy: 'Privacy',
    footerTerms: 'Terms',
    footerGithub: 'GitHub',
    footerDonate: 'Donate',
  },
  landing: {
    pageTitle: 'Pharmacy care, adapted to your needs | PharmaSoins',
    pageDescription: 'PharmaSoins is a free, open-source platform built in Quebec by a pharmacist to simplify pharmacy consultations.',
    homeAria: 'PharmaSoins, home',
    navAria: 'Main navigation',
    heroPill: 'Free · Open source · Built in Quebec',
    heroTitleTop: 'Pharmacy care,',
    heroTitleAccent: 'adapted to your needs.',
    heroLede: 'A completely free, open-source platform designed in Quebec by a pharmacist to make pharmacy consultations simpler, clearer, and 100% private.',
    entrancesAria: 'Choose your workspace',
    patientTag: 'Form',
    patientTitle: 'Patient',
    patientDesc: 'Prepare your consultation in minutes and show your encrypted QR code at the pharmacy.',
    patientCta: 'Prepare my consultation',
    proTag: 'Dashboard',
    proTitle: 'Pharmacist',
    proDesc: 'Scan requests, follow up with patients, keep an encrypted local history, and access official references.',
    proCta: 'Open pharmacy space',
    trustAria: 'Platform principles',
    trust1: '100% free',
    trust2: 'Open source (Apache 2.0)',
    trust3: 'Local-first privacy',
    trust4: 'No patient account required',
    howEyebrow: 'Simple and fast',
    howTitle: 'How PharmaSoins works',
    howLede: 'Three simple steps, from preparing at home to local encrypted follow-up at the pharmacy.',
    step1Title: 'Prepare your request',
    step1Desc: 'Answer a quick questionnaire in your language right in your browser, with no account or server storage.',
    step2Title: 'Show your QR code',
    step2Desc: 'An encrypted QR code and PIN transmit your form directly at the counter — nothing transits through a central server.',
    step3Title: 'Your pharmacist follows up',
    step3Desc: 'The pharmacy saves the dossier in its own encrypted local vault, plans callbacks, and tracks follow-ups.',
    pl67Eyebrow: 'Bill 67',
    pl67Title: 'Built for Quebec pharmacy practice',
    pl67Lede: 'Structure clinical information clearly, keep consultation history locally under the pharmacy’s control, and review official references.',
    pl67PatientTitle: 'For patients',
    pl67PatientLead: 'Explain your situation calmly before stepping up to the counter.',
    pl67Patient1: 'No account, password, or server database.',
    pl67Patient2: 'Available in 8 languages with automatic French translation for the pharmacy.',
    pl67Patient3: 'Your encrypted request stays on your device until you show your QR code at the counter.',
    pl67PatientLink: 'Explore patient workflow',
    pl67ProTitle: 'For pharmacists',
    pl67ProLead: 'Start every interaction with clarity while keeping full clinical judgment and sole custody of data.',
    pl67Pro1: 'Structured requests, team notes, and follow-up calendar inside your local workspace.',
    pl67Pro2: 'Encrypted local database on your pharmacy’s devices or shared folder, with automatic backups.',
    pl67Pro3: 'Verifiable OPQ, INESSS, and RAMQ references with zero per-case fees.',
    pl67ProLink: 'Explore pharmacy space',
    aboutEyebrow: 'About',
    aboutTitle: 'Free, open source, and built here',
    aboutLede: 'Modern, transparent tools created in Quebec by a pharmacist so every team keeps full control of its data.',
    pillar1Title: '100% free',
    pillar1Desc: 'No hidden fees or subscriptions for patients or pharmacies.',
    pillar2Title: 'Open source (Apache 2.0)',
    pillar2Desc: 'Auditable Apache 2.0 code designed for Quebec privacy standards.',
    pillar3Title: 'Built by a Quebec pharmacist',
    pillar3Desc: 'Tailored to Quebec community pharmacy workflows and Bill 67.',
    pillar4Title: 'Local-first & automatic backups',
    pillar4Desc: 'No central patient database: your pharmacy stores records locally, encrypted with AES-256-GCM, and backs them up effortlessly.',
    ctaBandTitle: 'Ready to get started?',
    ctaBandDesc: 'Prepare a consultation request in your browser or set up your pharmacy’s local encrypted workspace.',
    ctaBandPatient: 'Patient space',
    ctaBandPro: 'Pharmacy space',
    footerAboutText: 'Free, open-source platform designed in Quebec by a pharmacist.',
    footerColPlatform: 'Platform',
    footerHow: 'How it works',
    footerColInfo: 'Information',
    footerAboutLink: 'About',
    footerColCommunity: 'Community',
    footerContact: 'Contact',
    footerDonateLink: 'Donate',
    footerLegal: 'Apache License 2.0 · Emergency: 911 · Info-Santé: 811',
  },
  patient: {
    pageTitle: 'Prepare your consultation | PharmaSoins',
    eyebrow: 'Patient',
    title: 'Prepare your consultation.',
    lede: 'Fill out the form in a few minutes. Your answers stay on your device until you visit the counter.',
    ctaPrimary: 'Fill out the form',
    ctaRequests: 'My requests',
    safetyHtml: 'Emergency: <a href="tel:911">911</a>. Non-urgent situation: Info-Santé <a href="tel:811">811</a>, option 1.',
    step1: 'Fill out the form.',
    step2: 'Show your encrypted QR code and PIN at the pharmacy.',
    step3: 'Your pharmacist reviews your answers and records the follow-up.',
    fine: 'Your answers stay in your browser and are never stored on PharmaSoins servers. Even if your pharmacy is new to PharmaSoins, they can read your QR code at the counter or open a local encrypted workspace in minutes.',
  },
  professionnel: {
    pageTitle: 'Pharmacy space | PharmaSoins',
    eyebrow: 'Pharmacist',
    title: 'Pharmacy space',
    lede: 'Organize requests, follow up with patients, and keep your history in a local encrypted vault.',
    signIn: 'Unlock workspace',
    register: 'Create a pharmacy vault',
    teamSpace: 'Team space',
    accessNote: 'Create your local encrypted pharmacy database in minutes or sign in to open your dashboard.',
    step1Title: 'Requests, triage, and callbacks',
    step1Desc: 'Scan the patient’s encrypted QR code or enter a request in assisted mode, prioritize urgent cases, add team notes, and schedule callbacks.',
    step2Title: 'Worksheet',
    step2Desc: 'The pharmacist separately records clinical judgment, authorized activities to verify, reimbursement conditions, and claim status. This tool calculates no fees and transmits no claims to RAMQ.',
    step3Title: 'Local encrypted history & backups',
    step3Html: 'Keep consultations, recurring follow-ups, and vaccination records in an encrypted database controlled by your pharmacy (browser, shared folder, or LAN server) with automatic backups, under our <a href="/documents.html#confidentialite">privacy notice</a>.',
    previewHeading: 'Inside the pharmacy dashboard',
    previewLede: 'A local-first interface designed to streamline triage, track clinical steps, keep your own history, and manage counter vaccination.',
    shot1Alt: 'Active consultation queue sorted by urgency inside the pharmacy dashboard',
    shot1Html: '<strong>Active queue &amp; triage</strong> — See incoming requests, prioritize urgent cases, and filter by status or appointment.',
    shot2Alt: 'Structured patient dossier with targeted answers and six-step progress rail',
    shot2Html: '<strong>Six-step clinical dossier</strong> — Review structured patient answers and track case progress from intake to closure.',
    shot3Alt: 'Vaccination clinic panel with schedule, recorded lots, and daily appointments',
    shot3Html: '<strong>Vaccination &amp; group tracking</strong> — Manage daily appointments, vaccine lots, and pre-immunization screening at a glance.',
    benefitsHeading: 'Why use PharmaSoins in your pharmacy?',
    b1Title: 'Complete intake before the conversation',
    b1Desc: 'Patients answer structured questions in 8 languages covering onset, severity, allergies, and context — translated directly into French.',
    b2Title: 'Your data stays under your roof',
    b2Desc: 'AES-256-GCM encrypted local vault on your workstation, shared pharmacy folder (OneDrive, NAS, network drive), or local LAN server — zero patient records stored on our servers.',
    b3Title: 'Automatic backups & effortless restore',
    b3Desc: 'Schedule encrypted backups to a folder of your choice, keep browser checkpoints, or download a backup file in one click to restore or move PCs.',
    b4Title: 'Built for Quebec pharmacy practice',
    b4Desc: 'Clear separation between technician and pharmacist tasks, longitudinal follow-ups, vaccination tracking, and verifiable OPQ, INESSS, and RAMQ references.',
    ctaTitle: 'Ready to set up your pharmacy workspace?',
    ctaDesc: 'Create your local encrypted database in minutes or unlock an existing workspace from your dashboard.',
  },
  agent: {
    pageTitle: 'Reference access for AI tools | PharmaSoins',
    eyebrow: 'Technical tools',
    title: 'Reference access for AI tools',
    lede: 'Tools can consult Quebec pharmacy references for free. The owner provides access privately. Zero patient data.',
    techHeading: 'For technical teams',
    copyBtn: 'Copy prompt',
    instructionsLink: 'Instructions for your agent',
    promptSummary: 'Read connection instructions',
    aiEyebrow: 'Pharmacy space',
    aiTitle: 'Pharmacy workspace AI compatibility (zero identifying data)',
  },
  connexion: {
    pageTitle: 'Sign in — PharmaSoins',
    eyebrow: 'Professional space',
    title: 'Pharmacy sign-in',
    pending: 'A consultation request is waiting for you. It will be ready to add to your pharmacy once signed in.',
    closed: 'Online pharmacy sign-in is not open yet.',
    phoneLabel: 'Phone number or email',
    passwordLabel: 'Password',
    submit: 'Sign in',
    register: 'Register my pharmacy',
    forgot: 'Forgot password?',
  },
  inscription: {
    pageTitle: 'Register my pharmacy — PharmaSoins',
    eyebrow: 'Professional space',
    title: 'Register my pharmacy',
    pending: 'A consultation request is waiting for you. It will be ready to add to your pharmacy once verification completes.',
    closed: 'Online pharmacy registration is not open yet.',
  },
  tableau: {
    pageTitle: 'Pharmacy dashboard — PharmaSoins',
    title: 'Pharmacy dashboard',
    closed: 'Sign in to access the dashboard.',
    signIn: 'Sign in',
    tabs: {
      schedule: 'Schedule',
      cases: 'Consultations',
      claim: 'Add a consultation request',
      history: 'History',
      settings: 'Settings',
    },
    signOut: 'Sign out',
    scheduleEyebrow: 'Appointments · Consultations',
    scheduleTitle: 'Schedule',
    claimHeading: 'Add a consultation request',
    qrPrintOpen: 'Patient QR code',
    assistedOpen: 'Assisted mode',
    today: 'Today',
    searchLabel: 'Search',
    allDatesLabel: 'All dates',
    statusLabel: 'Status',
  },
  conditions: {
    pageTitle: 'Pharmacy participation terms — PharmaSoins',
    navRegister: 'Register a pharmacy',
    navConsult: 'Request a consultation',
    title: 'Pharmacy participation terms',
  },
  faq: {
    pageTitle: 'Frequently asked questions (FAQ) | PharmaSoins',
    pageDescription: 'Frequently asked questions about PharmaSoins: encrypted patient QR requests, local pharmacy vault, automatic backups, Law 67, Law 25, and privacy.',
    navAria: 'FAQ categories',
    eyebrow: 'Help and compliance',
    title: 'Frequently asked questions',
    lede: 'Clear answers about QR code requests, the local pharmacy dashboard, Quebec laws (Law 67, Law 25), encrypted backups, security, and zero ad tracking.',
    chipGeneral: 'General',
    chipPatients: 'Patients',
    chipPharmacies: 'Pharmacists & teams',
    chipVaccination: 'Vaccination & follow-ups',
    chipPrivacy: 'Privacy & cookies',
    hGeneral: 'General',
    q1: 'What is PharmaSoins?',
    a1: 'PharmaSoins is a free, open-source platform built for community pharmacies in Quebec. It helps patients prepare structured consultation requests before coming to the counter, and gives pharmacy teams a local encrypted dashboard with no desktop installer required.',
    q2: 'Does PharmaSoins replace my pharmacist’s assessment or medical care?',
    a2: 'No. PharmaSoins only organizes your answers to support the conversation with your pharmacist. Clinical assessment, the decision to provide an authorized service, coverage verification, and billing always remain with the pharmacist and the pharmacy’s official software.',
    q3: 'Which languages are supported?',
    a3: 'Public pages and the pharmacy dashboard include an FR / EN toggle in the header to switch between French and English. The patient request form works in 8 languages (French, English, Vietnamese, Simplified and Traditional Chinese, Spanish, Greek, and Italian) and automatically translates answers into French for your pharmacist.',
    q4: 'What should I do in a medical emergency?',
    a4: 'In an emergency, call 911 immediately or go to the nearest emergency department. For non-urgent health needs, you can also call Info-Santé at 811.',
    hPatients: 'Patients',
    q5: 'How do I prepare or show my request with PharmaSoins?',
    a5: 'Open the Patient space or scan the QR code displayed at your pharmacy, complete the step-by-step form on your phone or computer, and present your encrypted QR code and PIN at the counter. You can also email yourself a secure link to find it easily — that email never contains your health details or PIN.',
    q6: 'My pharmacy does not use PharmaSoins yet — can I still show them my QR code?',
    a6: 'Yes. Even if your pharmacy does not yet have a PharmaSoins workspace, they can read your request right on screen by entering your PIN, or create their local encrypted vault for free in a few minutes to track follow-ups.',
    q7: 'Do I need to create an account or remember a password?',
    a7: 'No. Patients never create an account or password. The form generates an encrypted QR code (with a 6-digit PIN) directly in your browser.',
    q8: 'Where are my answers and drafts stored?',
    a8: 'Your answers stay only on your device: a temporary local draft keeps your progress in your browser (for up to 7 days, never saving your RAMQ health card number) alongside your local receipt in “My requests”. No patient clinical data is stored on PharmaSoins servers. Demonstration mode writes nothing to browser storage.',
    hPharmacies: 'Pharmacists and pharmacy teams',
    q9: 'How can my pharmacy activate its dashboard and receive requests?',
    a9: 'Create your pharmacy from the Pharmacy space: your profile and encrypted database are created locally with your passphrase. You can then print your pharmacy QR code on letter paper, a prescription label, or thermal receipt tape, or enter a request directly at the counter in assisted mode.',
    q10: 'Do we need to install special software on Windows workstations at the pharmacy?',
    a10: 'No. PharmaSoins runs directly in a modern browser (Chrome, Edge, Safari, Firefox) with nothing to install. Your encrypted database can stay in the browser, link to a shared pharmacy folder (OneDrive, NAS, network drive), or run on a lightweight local LAN server.',
    q11: 'How are Law 67 and OPQ, INESSS, and RAMQ sources handled?',
    a11: 'The worksheet separates the pharmacist’s clinical decision, authorized activities (including expanded scope under Law 67), coverage criteria, and claim status. Displayed reference excerpts are not automated clinical validation, and PharmaSoins never submits claims to RAMQ.',
    q12: 'Can I edit my pharmacy’s contact details and opening hours?',
    a12: 'Yes. In the Settings tab of the pharmacy dashboard, you can update the contact details and opening hours configured when you created your vault.',
    q12b: 'How do I easily back up and restore our pharmacy’s history?',
    a12b: 'Under Settings → Encrypted Vault & Backups, you can enable automatic backups to a folder of your choice (local drive, NAS, OneDrive, Google Drive) on your preferred schedule, keep encrypted browser checkpoints, or manually download a .psbackup.enc file. Restore lets you preview backup contents and merge or replace records — including directly from the lock screen on a new computer.',
    hVaccination: 'Vaccination and clinical follow-ups',
    q13: 'How is vaccination organized in the pharmacy dashboard?',
    a13: 'Vaccination has its own dedicated tab in the pharmacy dashboard alongside Schedule, Consultations, and Add a request, keeping vaccination distinct from general clinical follow-ups.',
    q14: 'Do displayed coverage criteria guarantee reimbursement?',
    a14: 'No. Actual coverage for a service, vaccine, or prescription always depends on the pharmacist’s complete clinical review at the counter and verification with RAMQ or your private insurer.',
    hPrivacy: 'Privacy, security, and cookies',
    q15: 'How is my information protected under Quebec’s Law 25?',
    a15: 'PharmaSoins applies privacy by design and data minimization: patient answers stay in their browser (AES-256-GCM encrypted QR code) and pharmacy records remain encrypted locally on their own devices with their own keys, with zero central patient database on our servers. Review our privacy policy for full details and your rights.',
    btnPrivacyPolicy: 'Read the privacy policy',
    q16: 'Do you use tracking or advertising cookies?',
    a16: 'No. PharmaSoins uses no advertising cookies, third-party trackers, or web analytics tools, so no cookie consent banner is shown. Your browser only stores what is strictly needed locally on your device: language, theme, a temporary RAMQ-free form draft, and for pharmacies, their local encrypted vault (plus strictly necessary session cookies only when running a private self-hosted relay). You can clear site data anytime in your browser.',
    btnCookieDetails: 'View details in the privacy policy',
    q17: 'How can I contact the PharmaSoins team?',
    a17Prefix: 'For questions about the platform, privacy protection, or partnering with your pharmacy, write to',
    ctaTitle: 'Ready to use PharmaSoins?',
    ctaBody: 'Prepare a patient request or set up your pharmacy’s encrypted vault in minutes.',
    ctaPatient: 'Patient space',
    ctaPharmacy: 'Pharmacy space',
  },
});

function setText(el, enText, lang) {
  if (!el || enText === undefined) return;
  if (!frTextCache.has(el)) frTextCache.set(el, el.textContent);
  el.textContent = lang === 'en' ? enText : frTextCache.get(el);
}

function setAttr(el, attr, enVal, lang) {
  if (!el || enVal === undefined) return;
  let map = frAttrCache.get(el);
  if (!map) {
    map = {};
    frAttrCache.set(el, map);
  }
  if (!Object.hasOwn(map, attr)) map[attr] = el.getAttribute(attr);
  const target = lang === 'en' ? enVal : map[attr];
  if (target !== null && target !== undefined) el.setAttribute(attr, target);
}

function setHtml(el, enHtml, lang) {
  if (!el || enHtml === undefined) return;
  if (!frHtmlCache.has(el)) frHtmlCache.set(el, el.innerHTML);
  el.innerHTML = lang === 'en' ? enHtml : frHtmlCache.get(el);
}

function setDocTitle(enTitle, lang) {
  if (!enTitle) return;
  if (!frTextCache.has(document)) frTextCache.set(document, document.title);
  document.title = lang === 'en' ? enTitle : frTextCache.get(document);
}

function applySharedChrome(lang) {
  const s = SITE_PAGE_EN.shared;
  setText(document.querySelector('a.skip'), s.skip, lang);
  setText(document.querySelector('.mark small, .brand small'), s.brandSub, lang);
  for (const [sel, val] of [
    ['header nav a[href="/"]', s.navHome],
    ['header nav a[href="/patient.html"]', s.navPatient],
    ['header nav a[href="/professionnel.html"]', s.navPharmacist],
    ['header nav a[href="/agent.html"]', s.navTech],
    ['header nav a[href="/documents.html"]', s.navDocs],
    ['header nav a[href="/faq.html"]', s.navFaq],
    ['header nav a[href="/don.html"]', s.navDonate],
    ['header nav a[href="/inscription"]', SITE_PAGE_EN.connexion.register],
    ['header nav a[href="/connexion"]', SITE_PAGE_EN.professionnel.signIn],
    ['footer a[href="/"]', s.navHome],
    ['footer a[href="/#a-propos"]', s.footerAbout],
    ['footer a[href="/documents.html"]', s.navDocs],
    ['footer a[href="/faq.html"]', s.navFaq],
    ['footer a[href="/documents.html#confidentialite"]', s.footerPrivacy],
    ['footer a[href="#confidentialite"]', s.footerPrivacy],
    ['footer a[href="/conditions.html"]', s.footerTerms],
    ['footer a[href^="https://github.com/pharmasoins/"]', s.footerGithub],
    ['footer a[href^="/don"]', s.footerDonate],
  ]) {
    for (const el of document.querySelectorAll(sel)) setText(el, val, lang);
  }
}

function applyLanding(lang) {
  const c = SITE_PAGE_EN.landing;
  setDocTitle(c.pageTitle, lang);
  setAttr(document.querySelector('meta[name="description"]'), 'content', c.pageDescription, lang);
  setAttr(document.querySelector('header.bar nav'), 'aria-label', c.navAria, lang);

  const titleEl = document.getElementById('title');
  if (titleEl) {
    if (!frTextCache.has(titleEl)) frTextCache.set(titleEl, titleEl.firstChild?.textContent || '');
    if (titleEl.firstChild && titleEl.firstChild.nodeType === 3) {
      titleEl.firstChild.textContent = lang === 'en' ? c.heroTitleTop : frTextCache.get(titleEl);
    }
    const accent = titleEl.querySelector('span');
    if (accent) setText(accent, c.heroTitleAccent, lang);
  }

  for (const node of document.querySelectorAll('[data-i18n]')) {
    const key = node.dataset.i18n;
    const val = Object.hasOwn(c, key) ? c[key] : (Object.hasOwn(SITE_PAGE_EN.shared, key) ? SITE_PAGE_EN.shared[key] : undefined);
    if (val !== undefined) setText(node, val, lang);
  }
  for (const node of document.querySelectorAll('[data-i18n-aria-label]')) {
    const key = node.dataset.i18nAriaLabel;
    if (Object.hasOwn(c, key)) setAttr(node, 'aria-label', c[key], lang);
  }

  setText(document.querySelector('#patient strong'), c.patientTitle, lang);
  setText(document.querySelector('#professionnel strong'), c.proTitle, lang);
  setText(document.querySelector('.footer-about p'), c.footerAboutText, lang);
  setText(document.getElementById('footer-donate-link'), c.footerDonateLink, lang);
  setAttr(document.getElementById('footer-donate-link'), 'href', '/don?lang=en', lang);
}

function applyPatientPage(lang) {
  const c = SITE_PAGE_EN.patient;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('.home-intro .eyebrow'), c.eyebrow, lang);
  setText(document.getElementById('title'), c.title, lang);
  setText(document.querySelector('.home-lede'), c.lede, lang);
  const formCta = document.querySelector('.cta-row a.button');
  setText(formCta, c.ctaPrimary, lang);
  setAttr(formCta, 'href', '/formulaire?lang=en', lang);
  const reqLink = document.querySelector('.cta-row a.text-link');
  setText(reqLink, c.ctaRequests, lang);
  setAttr(reqLink, 'href', '/demandes?lang=en', lang);
  setHtml(document.querySelector('.safety'), c.safetyHtml, lang);
  const steps = document.querySelectorAll('.flow-steps .flow-step h2');
  [c.step1, c.step2, c.step3].forEach((txt, i) => setText(steps[i], txt, lang));
  setText(document.querySelector('.page-body .fine'), c.fine, lang);
}

function applyProfessionnelPage(lang) {
  const c = SITE_PAGE_EN.professionnel;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('.home-intro .eyebrow'), c.eyebrow, lang);
  setText(document.getElementById('title'), c.title, lang);
  setText(document.querySelector('.home-lede'), c.lede, lang);
  setText(document.querySelector('.cta-row a[href="/connexion"]'), c.signIn, lang);
  setText(document.getElementById('register-link'), c.register, lang);
  setText(document.querySelector('.home-intro a[href="/equipe"]'), c.teamSpace, lang);
  setText(document.getElementById('pharmacy-access-summary'), c.accessNote, lang);
  const cards = document.querySelectorAll('#espace .flow-step');
  if (cards[0]) {
    setText(cards[0].querySelector('h2'), c.step1Title, lang);
    setText(cards[0].querySelector('p'), c.step1Desc, lang);
  }
  if (cards[1]) {
    setText(cards[1].querySelector('h2'), c.step2Title, lang);
    setText(cards[1].querySelector('p'), c.step2Desc, lang);
  }
  if (cards[2]) {
    setText(cards[2].querySelector('h2'), c.step3Title, lang);
    setHtml(cards[2].querySelector('p'), c.step3Html, lang);
  }
  setText(document.getElementById('apercu-heading'), c.previewHeading, lang);
  setText(document.querySelector('#apercu-tableau .pro-section-lede'), c.previewLede, lang);
  const shots = document.querySelectorAll('#apercu-tableau .pro-shot');
  const shotData = [
    [c.shot1Alt, c.shot1Html],
    [c.shot2Alt, c.shot2Html],
    [c.shot3Alt, c.shot3Html],
  ];
  shotData.forEach(([alt, html], i) => {
    const card = shots[i];
    if (!card) return;
    const img = card.querySelector('img');
    if (img) {
      if (!img.dataset.frAlt) img.dataset.frAlt = img.getAttribute('alt') || '';
      img.setAttribute('alt', lang === 'en' ? alt : img.dataset.frAlt);
    }
    setHtml(card.querySelector('figcaption'), html, lang);
  });
  setText(document.getElementById('avantages-heading'), c.benefitsHeading, lang);
  const benefitCards = document.querySelectorAll('#avantages-pharmacie .pro-benefit-card');
  const benefitData = [
    [c.b1Title, c.b1Desc],
    [c.b2Title, c.b2Desc],
    [c.b3Title, c.b3Desc],
    [c.b4Title, c.b4Desc],
  ];
  benefitData.forEach(([title, desc], i) => {
    if (!benefitCards[i]) return;
    setText(benefitCards[i].querySelector('h3'), title, lang);
    setText(benefitCards[i].querySelector('p'), desc, lang);
  });
  setText(document.getElementById('pro-cta-heading'), c.ctaTitle, lang);
  setText(document.querySelector('.pro-cta-band p'), c.ctaDesc, lang);
  setText(document.querySelector('.pro-cta-actions a[href="/inscription"]'), c.register, lang);
  setText(document.querySelector('.pro-cta-actions a[href="/connexion"]'), c.signIn, lang);
}

function applyAgentPage(lang) {
  const c = SITE_PAGE_EN.agent;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('.home-intro .eyebrow'), c.eyebrow, lang);
  setText(document.getElementById('title'), c.title, lang);
  setText(document.querySelector('.home-lede'), c.lede, lang);
  setText(document.getElementById('equipes-techniques'), c.techHeading, lang);
  setText(document.getElementById('copy'), c.copyBtn, lang);
  setText(document.querySelector('.agent-actions a[href="/llms.txt"]'), c.instructionsLink, lang);
  setText(document.getElementById('prompt-label'), c.promptSummary, lang);
  setText(document.querySelector('#ia-pharmacie .eyebrow'), c.aiEyebrow, lang);
  setText(document.getElementById('ia-pharmacie-title'), c.aiTitle, lang);
}

function applyConnexionPage(lang) {
  const c = SITE_PAGE_EN.connexion;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('main .eyebrow'), c.eyebrow, lang);
  setText(document.getElementById('title'), c.title, lang);
  setText(document.getElementById('connexion-pending'), c.pending, lang);
  setText(document.getElementById('connexion-closed'), c.closed, lang);
  setText(document.querySelector('label[for="login-phone"]'), c.phoneLabel, lang);
  setText(document.querySelector('label[for="login-password"]'), c.passwordLabel, lang);
  setText(document.getElementById('login-submit'), c.submit, lang);
  setText(document.querySelector('#connexion-form .actions a[href^="/inscription"]'), c.register, lang);
  setText(document.getElementById('forgot-password-toggle'), c.forgot, lang);
}

function applyInscriptionPage(lang) {
  const c = SITE_PAGE_EN.inscription;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('main .eyebrow'), c.eyebrow, lang);
  setText(document.getElementById('register-title'), c.title, lang);
  setText(document.getElementById('register-pending'), c.pending, lang);
  setText(document.getElementById('register-closed'), c.closed, lang);
}

function applyTableauPage(lang) {
  const c = SITE_PAGE_EN.tableau;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('main h1'), c.title, lang);
  setText(document.getElementById('closed'), c.closed, lang);
  setText(document.querySelector('#signin-link a'), c.signIn, lang);
  for (const btn of document.querySelectorAll('.view-tabs .tab')) {
    const key = btn.dataset.panel;
    if (!key || !c.tabs[key]) continue;
    const badge = btn.querySelector('.tab-badge');
    if (badge) {
      const firstText = [...btn.childNodes].find((n) => n.nodeType === 3);
      if (firstText) {
        if (!frTextCache.has(btn)) frTextCache.set(btn, firstText.nodeValue.trim());
        firstText.nodeValue = `${lang === 'en' ? c.tabs[key] : frTextCache.get(btn)} `;
      }
    } else {
      setText(btn, c.tabs[key], lang);
    }
  }
  setText(document.getElementById('signout'), c.signOut, lang);
  setText(document.querySelector('#schedule-panel .eyebrow'), c.scheduleEyebrow, lang);
  setText(document.getElementById('schedule-title'), c.scheduleTitle, lang);
  setText(document.getElementById('claim-heading'), c.claimHeading, lang);
  setText(document.getElementById('qr-print-open'), c.qrPrintOpen, lang);
  setText(document.getElementById('assisted-open'), c.assistedOpen, lang);
  setText(document.getElementById('date-today'), c.today, lang);
  setText(document.querySelector('label[for="queue-search"]'), c.searchLabel, lang);
  setText(document.querySelector('label[for="filter-status"]'), c.statusLabel, lang);
}

function applyConditionsPage(lang) {
  const c = SITE_PAGE_EN.conditions;
  setDocTitle(c.pageTitle, lang);
  setText(document.querySelector('header nav a[href="/inscription"]'), c.navRegister, lang);
  const consultLink = document.querySelector('header nav a[href^="/formulaire"]');
  setText(consultLink, c.navConsult, lang);
  setAttr(consultLink, 'href', '/formulaire?lang=en', lang);
  setText(document.getElementById('terms-title'), c.title, lang);
}

function applyFaqPage(lang) {
  const c = SITE_PAGE_EN.faq;
  setDocTitle(c.pageTitle, lang);
  setAttr(document.querySelector('meta[name="description"]'), 'content', c.pageDescription, lang);
  setAttr(document.querySelector('[data-faq-nav]'), 'aria-label', c.navAria, lang);
  for (const node of document.querySelectorAll('[data-faq]')) {
    const key = node.dataset.faq;
    if (key && Object.hasOwn(c, key)) setText(node, c[key], lang);
  }
}

export function applySitePageLanguage(lang) {
  if (typeof document === 'undefined') return;
  const active = lang === 'en' ? 'en' : 'fr';
  applySharedChrome(active);
  if (document.body?.classList.contains('landing-page')) {
    applyLanding(active);
  } else if (document.body?.classList.contains('faq-page')) {
    applyFaqPage(active);
  } else if (document.body?.classList.contains('patient-page')) {
    applyPatientPage(active);
  } else if (document.getElementById('register-link') && (document.getElementById('apercu-tableau') || document.getElementById('espace'))) {
    applyProfessionnelPage(active);
  } else if (document.getElementById('equipes-techniques') && document.getElementById('ia-pharmacie')) {
    applyAgentPage(active);
  } else if (document.getElementById('connexion-form')) {
    applyConnexionPage(active);
  } else if (document.getElementById('register-form')) {
    applyInscriptionPage(active);
  } else if (document.body?.classList.contains('consultation-dashboard')) {
    applyTableauPage(active);
  } else if (document.getElementById('terms-title')) {
    applyConditionsPage(active);
  }
}

if (typeof document !== 'undefined') {
  const initSiteLang = () => {
    const initial = window.pharmasoinsSiteLang?.get?.() || 'fr';
    if (initial === 'en') applySitePageLanguage('en');
  };
  window.addEventListener('pharmasoins:langchange', (event) => {
    applySitePageLanguage(event?.detail?.lang === 'en' ? 'en' : 'fr');
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSiteLang);
  else initSiteLang();
}
