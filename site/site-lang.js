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
    footerAbout: 'About',
    footerPrivacy: 'Privacy',
    footerTerms: 'Terms',
    footerGithub: 'GitHub (opening soon)',
    footerDonate: 'Donate',
  },
  landing: {
    pageTitle: 'Pharmacy care, adapted to your needs | PharmaSoins',
    pageDescription: 'PharmaSoins is a free, open-source platform built in Quebec by a Quebec pharmacist to streamline pharmacy consultations.',
    homeAria: 'PharmaSoins, home',
    navAria: 'Main navigation',
    heroPill: 'Free · Open source · Built in Quebec',
    heroTitleTop: 'Pharmacy care,',
    heroTitleAccent: 'adapted to your needs.',
    heroLede: 'A completely free, open-source platform designed in Quebec by a pharmacist to make consultations simpler.',
    entrancesAria: 'Choose your workspace',
    patientTag: 'Form',
    patientTitle: 'Patient',
    patientDesc: 'Prepare your consultation in minutes and show your QR code to your chosen pharmacy.',
    patientCta: 'Prepare my consultation',
    proTag: 'Dashboard',
    proTitle: 'Pharmacist',
    proDesc: 'Receive structured requests, schedule follow-ups, and check Bill 67 references.',
    proCta: 'Open pharmacist space',
    trustAria: 'Platform principles',
    trust1: '100% free',
    trust2: 'Open source (MIT license)',
    trust3: 'Built in Quebec',
    trust4: 'No patient account required',
    howEyebrow: 'Simple and fast',
    howTitle: 'How PharmaSoins works',
    howLede: 'Three straightforward steps—no unnecessary calls or lost paper forms.',
    step1Title: 'Prepare your request',
    step1Desc: 'Answer a short questionnaire in your own language without creating an account.',
    step2Title: 'Show your QR code',
    step2Desc: 'A QR code sends your form directly to the pharmacy you choose.',
    step3Title: 'Your pharmacist follows up',
    step3Desc: 'The team reviews your answers, plans callbacks, and keeps a traceable follow-up history.',
    pl67Eyebrow: 'Bill 67',
    pl67Title: 'Built for Quebec pharmacy practice',
    pl67Lede: 'Gather clinical information, preserve consultation forms for future follow-ups, and access official references.',
    pl67PatientTitle: 'For patients',
    pl67PatientLead: 'Explain your situation calmly before arriving at the counter.',
    pl67Patient1: 'No account or password to remember.',
    pl67Patient2: 'Available in 8 languages to describe symptoms clearly.',
    pl67Patient3: 'End-to-end consultation forms can be preserved for future reference and better follow-ups.',
    pl67PatientLink: 'Explore patient workflow',
    pl67ProTitle: 'For pharmacists',
    pl67ProLead: 'Start every visit with clarity while keeping full clinical judgment.',
    pl67Pro1: 'Structured requests, addenda, and callbacks organized in the pharmacy dashboard.',
    pl67Pro2: 'End-to-end consultation forms preserved with a fully traceable history for better follow-ups.',
    pl67Pro3: 'Verifiable OPQ, INESSS, and RAMQ references with zero per-case fees.',
    pl67ProLink: 'Explore pharmacist space',
    aboutEyebrow: 'About',
    aboutTitle: 'Free, open source, and built here',
    aboutLede: 'Modern, open tools created in Quebec by a pharmacist for patients and pharmacy teams.',
    pillar1Title: '100% free',
    pillar1Desc: 'No hidden fees or subscriptions for patients or pharmacies.',
    pillar2Title: 'Open source (MIT license)',
    pillar2Desc: 'Transparent MIT-licensed code designed for community audit (GitHub repo opening soon).',
    pillar3Title: 'Built by a Quebec pharmacist',
    pillar3Desc: 'Tailored to Quebec community pharmacies and Bill 67 workflows.',
    pillar4Title: 'End-to-end traceable history',
    pillar4Desc: 'Consultation forms can be preserved for future reference, supporting thorough, traceable follow-ups.',
    ctaBandTitle: 'Ready to get started?',
    ctaBandDesc: 'Prepare a consultation request or open your pharmacy workspace in a few clicks.',
    ctaBandPatient: 'Patient space',
    ctaBandPro: 'Pharmacist space',
    footerAboutText: 'Free, open-source platform designed in Quebec by a pharmacist.',
    footerColPlatform: 'Platform',
    footerHow: 'How it works',
    footerColInfo: 'Information',
    footerAboutLink: 'About',
    footerColCommunity: 'Community',
    footerContact: 'Contact',
    footerDonateLink: 'Donate (dons@pharmasoins.ca)',
    footerLegal: 'MIT License · Emergency: 911 · Info-Santé: 811',
  },
  patient: {
    pageTitle: 'Prepare your consultation | PharmaSoins',
    eyebrow: 'Patient',
    title: 'Prepare your consultation.',
    lede: 'Fill out the form in a few minutes. Your pharmacist reviews it when you present it.',
    ctaPrimary: 'Fill out the form',
    ctaRequests: 'My requests',
    safetyHtml: 'Emergency: <a href="tel:911">911</a>. Non-urgent situation: Info-Santé <a href="tel:811">811</a>, option 1.',
    step1: 'Fill out the form.',
    step2: 'Show your QR code at the pharmacy.',
    step3: 'Your pharmacist sees your answers.',
    fine: 'Does your pharmacy not use PharmaSoins yet? Show them your QR code anyway: they can preview your request and create an account if they wish to follow up.',
  },
  professionnel: {
    pageTitle: 'Pharmacy space | PharmaSoins',
    eyebrow: 'Pharmacist',
    title: 'Pharmacy space',
    lede: 'Review requests, add a clarification, and schedule a callback.',
    signIn: 'Sign in',
    register: 'Register my pharmacy',
    accessNote: 'Online registration is not available.',
    accessLink: 'I already have an access link',
    step1Title: 'Requests and callbacks',
    step1Desc: 'View incoming requests and schedule a callback.',
    step2Title: 'Worksheet',
    step2Desc: 'The pharmacist separately records clinical judgment, professional authorization to verify, reimbursement conditions, and any claim status. This tool calculates no fees and transmits no claims to RAMQ.',
    step3Title: 'Information and access',
    step3Html: 'Read the <a href="/documents.html#confidentialite">privacy notice</a> to see who receives which information.',
    referencesTitle: 'Point-of-care references',
    technicalHeading: 'For technical teams',
    statusSummary: 'Database documentary status',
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
    closed: 'Pharmacy sign-in is not available in this environment.',
    phoneLabel: 'Phone number or email',
    passwordLabel: 'Password',
    submit: 'Sign in',
    register: 'Register my pharmacy',
    testHint: 'Local test account: 514-111-1111 — phone code not required.',
    forgot: 'Forgot password? Register your pharmacy again.',
  },
  inscription: {
    pageTitle: 'Register my pharmacy — PharmaSoins',
    eyebrow: 'Professional space',
    title: 'Register my pharmacy',
    pending: 'A consultation request is waiting for you. It will be ready to add to your pharmacy once verification completes.',
    closed: 'Online registration is not available in this environment.',
  },
  tableau: {
    pageTitle: 'Pharmacy dashboard — PharmaSoins',
    title: 'Pharmacy dashboard',
    closed: 'Sign in to access the dashboard.',
    signIn: 'Sign in',
    tabs: {
      schedule: 'Schedule',
      cases: 'Consultations',
      claim: 'Add a request',
      history: 'History',
      settings: 'Settings',
    },
    signOut: 'Sign out',
    scheduleEyebrow: 'Appointments · Consultations',
    scheduleTitle: 'Schedule',
    counterOpen: 'Counter consultation',
    phoneOpen: 'Phone',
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
    ['header nav a[href="/inscription"]', SITE_PAGE_EN.connexion.register],
    ['header nav a[href="/connexion"]', SITE_PAGE_EN.professionnel.signIn],
    ['footer a[href="/"]', s.navHome],
    ['footer a[href="/#a-propos"]', s.footerAbout],
    ['footer a[href="/documents.html"]', s.navDocs],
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
  setText(document.getElementById('pharmacy-access-summary'), c.accessNote, lang);
  setText(document.querySelector('.home-intro a[href="/equipe"]'), c.accessLink, lang);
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
  setText(document.querySelector('#references h2'), c.referencesTitle, lang);
  setText(document.getElementById('technical-heading'), c.technicalHeading, lang);
  setText(document.querySelector('details summary'), c.statusSummary, lang);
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
  setText(document.getElementById('connexion-test-hint'), c.testHint, lang);
  setText(document.querySelector('#connexion-form > p:last-of-type a'), c.forgot, lang);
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
    if (key && c.tabs[key]) setText(btn, c.tabs[key], lang);
  }
  setText(document.getElementById('signout'), c.signOut, lang);
  setText(document.querySelector('#schedule-panel .eyebrow'), c.scheduleEyebrow, lang);
  setText(document.getElementById('schedule-title'), c.scheduleTitle, lang);
  setText(document.getElementById('counter-open'), c.counterOpen, lang);
  setText(document.getElementById('phone-open'), c.phoneOpen, lang);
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

export function applySitePageLanguage(lang) {
  if (typeof document === 'undefined') return;
  const active = lang === 'en' ? 'en' : 'fr';
  applySharedChrome(active);
  if (document.body?.classList.contains('landing-page')) {
    applyLanding(active);
  } else if (document.body?.classList.contains('patient-page')) {
    applyPatientPage(active);
  } else if (document.getElementById('register-link') && document.getElementById('technical-heading')) {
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
