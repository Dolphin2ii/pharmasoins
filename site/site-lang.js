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
    footerAbout: 'About',
    footerPrivacy: 'Privacy',
    footerTerms: 'Terms',
    footerGithub: 'GitHub',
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
    trust2: 'Open source (Apache 2.0)',
    trust3: 'Built in Quebec',
    trust4: 'No patient account required',
    howEyebrow: 'Simple and fast',
    howTitle: 'How PharmaSoins works',
    howLede: 'Three simple steps, from preparing at home to follow-up at the pharmacy.',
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
    pl67Patient3: 'Your consultation forms can be kept seamlessly for future reference and better follow-ups.',
    pl67PatientLink: 'Explore patient workflow',
    pl67ProTitle: 'For pharmacists',
    pl67ProLead: 'Start every visit with clarity while keeping full clinical judgment.',
    pl67Pro1: 'Structured requests, addenda, and callbacks organized in the pharmacy dashboard.',
    pl67Pro2: 'Consultation forms kept throughout follow-up with a complete, traceable history.',
    pl67Pro3: 'Verifiable OPQ, INESSS, and RAMQ references with zero per-case fees.',
    pl67ProLink: 'Explore pharmacist space',
    aboutEyebrow: 'About',
    aboutTitle: 'Free, open source, and built here',
    aboutLede: 'Modern, open tools created in Quebec by a pharmacist for patients and pharmacy teams.',
    pillar1Title: '100% free',
    pillar1Desc: 'No hidden fees or subscriptions for patients or pharmacies.',
    pillar2Title: 'Open source (Apache 2.0)',
    pillar2Desc: 'Transparent Apache 2.0-licensed code, open and auditable on GitHub.',
    pillar3Title: 'Built by a Quebec pharmacist',
    pillar3Desc: 'Tailored to Quebec community pharmacies and Bill 67 workflows.',
    pillar4Title: 'Complete, traceable history',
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
    footerDonateLink: 'Donate',
    footerLegal: 'Apache License 2.0 · Emergency: 911 · Info-Santé: 811',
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
    step3: 'Your pharmacist reviews and answers your request.',
    fine: 'Does your pharmacy not use PharmaSoins yet? Show them your QR code anyway: they can preview your request and create an account if they wish to follow up.',
  },
  professionnel: {
    pageTitle: 'Pharmacy space | PharmaSoins',
    eyebrow: 'Pharmacist',
    title: 'Pharmacy space',
    lede: 'Review requests, add a clarification, and schedule a callback.',
    signIn: 'Sign in',
    register: 'Register my pharmacy',
    teamSpace: 'Team space',
    accessNote: 'Register your pharmacy or sign in to access the pharmacist dashboard and manage follow-ups.',
    step1Title: 'Requests and callbacks',
    step1Desc: 'Review structured requests as they arrive, prioritize clinical cases, add a team note, and schedule an appointment or callback.',
    step2Title: 'Worksheet',
    step2Desc: 'The pharmacist separately records clinical judgment, professional authorization to verify, reimbursement conditions, and any claim status. This tool calculates no fees and transmits no claims to RAMQ.',
    step3Title: 'Follow-ups & longitudinal history',
    step3Html: 'Manage clinical follow-ups, assessments, and vaccination records in a continuous history, with a clear patient summary under the <a href="/documents.html#confidentialite">privacy notice</a>.',
    previewHeading: 'Inside the pharmacy dashboard',
    previewLede: 'An interface designed to streamline triage, guide every clinical step, and centralize counter vaccination.',
    shot1Alt: 'Active consultation queue sorted by urgency inside the pharmacy dashboard',
    shot1Html: '<strong>Active queue &amp; triage</strong> — See incoming requests, prioritize urgent cases, and filter by status or appointment.',
    shot2Alt: 'Structured patient dossier with targeted answers and six-step progress rail',
    shot2Html: '<strong>Six-step clinical dossier</strong> — Review structured patient answers and track case progress from intake to closure.',
    shot3Alt: 'Vaccination clinic panel with schedule, recorded lots, and daily appointments',
    shot3Html: '<strong>Vaccination &amp; group tracking</strong> — Manage daily appointments, vaccine lots, and pre-immunization screening at a glance.',
    benefitsHeading: 'Why register your pharmacy?',
    b1Title: 'Complete intake before the conversation',
    b1Desc: 'Patients answer structured questions in their preferred language covering onset, location, severity, and context before you even call.',
    b2Title: 'Clear technician & pharmacist handoff',
    b2Desc: 'Support staff verify contact details, allergies, and vitals; pharmacists retain clinical decisions, structured notes, and worksheets.',
    b3Title: 'Longitudinal follow-up & patient summary',
    b3Desc: 'Every intervention, recurring follow-up, and vaccination visit builds a clear history with a readable summary shared back to the patient.',
    b4Title: 'Built for Quebec pharmacy practice',
    b4Desc: 'Encrypted health records under your pharmacy’s control, transparent official references, and quick workspace activation.',
    ctaTitle: 'Ready to activate your pharmacy space?',
    ctaDesc: 'Create your pharmacy account in a few minutes or sign in to open your dashboard.',
    referencesTitle: 'Point-of-care references',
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
    pageDescription: 'Frequently asked questions about PharmaSoins: patient QR code requests, pharmacy dashboard, Law 67, Law 25, privacy, and security.',
    navAria: 'FAQ categories',
    eyebrow: 'Help and compliance',
    title: 'Frequently asked questions',
    lede: 'Quick answers about QR code requests, the pharmacy dashboard, Quebec regulatory safeguards (Law 67, Law 25), security, and actual cookie usage.',
    chipGeneral: 'General',
    chipPatients: 'Patients',
    chipPharmacies: 'Pharmacists & teams',
    chipVaccination: 'Vaccination & follow-ups',
    chipPrivacy: 'Privacy & cookies',
    hGeneral: 'General',
    q1: 'What is PharmaSoins?',
    a1: 'PharmaSoins is a platform designed for community pharmacy in Quebec. It helps patients clearly structure clinical, renewal, or follow-up requests before arriving at the counter, and gives pharmacy teams a clear, encrypted workflow queue with zero complex installation.',
    q2: 'Does PharmaSoins replace my pharmacist’s assessment or medical care?',
    a2: 'No. PharmaSoins organizes helpful information to support the discussion with your pharmacist. Clinical assessment, the decision to perform an authorized service, reimbursement eligibility, and claims always remain with the qualified professional and the pharmacy’s official systems.',
    q3: 'Is the service available in French and English?',
    a3: 'Yes. Public pages, the patient request form, and the pharmacy dashboard include an FR / EN toggle in the header to switch languages immediately.',
    q4: 'What should I do in a medical emergency?',
    a4: 'In an emergency, call 911 immediately or go to the nearest emergency department. For non-urgent health needs requiring prompt guidance, you can also call Info-Santé 811.',
    hPatients: 'Patients',
    q5: 'How do I submit a request with PharmaSoins?',
    a5: 'Open the Patient space or scan the QR code displayed at your pharmacy, complete the step-by-step form from your phone or computer, and then show your request QR code at the counter (or send it directly if your pharmacy is already registered).',
    q6: 'My pharmacy does not use PharmaSoins yet — can I still show them my QR code?',
    a6: 'Yes. Even if your pharmacy does not yet have a PharmaSoins account, they can read a preview of your request from your QR code. To manage full follow-ups and use the complete dashboard, the pharmacy can create an account with no strings attached.',
    q7: 'Do I need to create an account or remember a password?',
    a7: 'No. Patients do not need to create an account or set a password to prepare a request and generate their QR code.',
    q8: 'Is a draft of my form saved on my device?',
    a8: 'On standard request pages, a temporary local browser draft keeps your answers for up to 7 days without ever storing your RAMQ health insurance number. Demonstration mode stores nothing in browser storage.',
    hPharmacies: 'Pharmacists and pharmacy teams',
    q9: 'How can my pharmacy activate its dashboard and receive follow-ups?',
    a9: 'Register your pharmacy from the Pharmacy space, then sign in to the dashboard. You can print your pharmacy’s QR code on standard letter paper, a pharmacy label, or receipt tape, or enter a follow-up directly in assisted mode at the counter.',
    q10: 'Do we need to install heavy software on Windows workstations at the pharmacy?',
    a10: 'No. PharmaSoins runs directly in a modern web browser (zero-install architecture). Your team can work from the browser and manage an encrypted local vault without deploying desktop installers.',
    q11: 'How are Law 67 and OPQ, INESSS, and RAMQ sources handled?',
    a11: 'The worksheet separates the pharmacist’s clinical decision, authorized activities (including expanded scope under Law 67), coverage criteria, and claim status. Displayed reference excerpts are not automated clinical validation, and PharmaSoins never submits claims to RAMQ.',
    q12: 'Can I edit my pharmacy’s contact details and opening hours?',
    a12: 'Yes. In the Settings tab of the pharmacy dashboard, you can update the contact details and opening hours provided during registration.',
    hVaccination: 'Vaccination and clinical follow-ups',
    q13: 'How is vaccination organized in the pharmacy dashboard?',
    a13: 'Vaccination has its own dedicated tab in the pharmacy dashboard alongside Schedule, Consultations, and Add a request, keeping vaccination distinct from general clinical follow-ups.',
    q14: 'Do displayed coverage criteria guarantee reimbursement?',
    a14: 'No. Actual coverage for a service, vaccine, or prescription always depends on the pharmacist’s complete clinical review at the counter and verification with RAMQ or your private insurer.',
    hPrivacy: 'Privacy, security, and cookies',
    q15: 'How is my information protected under Quebec’s Law 25?',
    a15: 'PharmaSoins applies data minimization and uses end-to-end encryption for requests sent over the secure relay. You can review our full data handling practices and your rights at any time in our Privacy Policy.',
    btnPrivacyPolicy: 'Read the privacy policy',
    q16: 'Do you use tracking or advertising cookies?',
    a16: 'No. PharmaSoins uses no advertising cookies, third-party trackers, or web analytics tools, so no cookie consent banner is shown. Only strictly necessary first-party session cookies (48-hour patient handoff access and 1-hour pharmacy session) and local browser storage for language, theme, and temporary form drafts (without RAMQ) are used. You can clear site data at any time in your browser.',
    btnCookieDetails: 'View details in the privacy policy',
    q17: 'How can I contact the PharmaSoins team?',
    a17Prefix: 'For questions about the platform, privacy protection, or partnering with your pharmacy, write to',
    ctaTitle: 'Ready to use PharmaSoins?',
    ctaBody: 'Prepare a patient request or set up your pharmacy workspace in minutes.',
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
  setText(document.querySelector('#references h2'), c.referencesTitle, lang);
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
