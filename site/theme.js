// Public/patient theme & FR/EN site language bootstrap. Loaded synchronously from each public
// page head so preferences apply before first paint. Display preference only, stored locally in
// this browser (`pharmasoins:theme`, `pharmasoins:lang`). No inline script; page CSP is unchanged.
(function publicThemeAndLang() {
  var THEME_KEY = 'pharmasoins:theme';
  var LANG_KEY = 'pharmasoins:lang';
  var INTAKE_LANG_KEY = 'aipharmagent.intake.lang';
  var ALLOWED_THEMES = { light: true, dark: true };
  var ALLOWED_LANGS = { fr: true, en: true };
  var currentTheme = 'light';
  var currentLang = 'fr';
  var cachedFrText = new WeakMap();
  var cachedFrAttr = new WeakMap();

  try {
    var storedTheme = window.localStorage.getItem(THEME_KEY);
    if (storedTheme && ALLOWED_THEMES[storedTheme]) currentTheme = storedTheme;
  } catch (error) {
    // Blocked storage keeps the light default; the page must still render.
  }

  try {
    var urlLang = new URLSearchParams(window.location.search).get('lang');
    var hasIntakeSelect = false;
    try { hasIntakeSelect = window.location.pathname.indexOf('/formulaire') === 0; } catch (e) {}
    if (!hasIntakeSelect && (urlLang === 'fr' || urlLang === 'en')) {
      currentLang = urlLang;
    } else {
      var storedLang = window.localStorage.getItem(LANG_KEY);
      if (storedLang && ALLOWED_LANGS[storedLang]) currentLang = storedLang;
    }
  } catch (error) {
    // Blocked storage keeps the French default.
  }

  function syncThemeButton(btn) {
    if (!btn) return;
    if (document.getElementById('site-lang-toggle')) {
      if (currentLang === 'en') {
        btn.dataset.labelDark = 'Switch to dark mode';
        btn.dataset.labelLight = 'Switch to light mode';
      } else {
        btn.dataset.labelDark = 'Passer au mode sombre';
        btn.dataset.labelLight = 'Passer au mode clair';
      }
    }
    var isDark = currentTheme === 'dark';
    var labelDark = btn.dataset.labelDark || 'Passer au mode sombre';
    var labelLight = btn.dataset.labelLight || 'Passer au mode clair';
    var label = isDark ? labelLight : labelDark;
    btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }

  function syncLangButton(btn) {
    if (!btn) return;
    var isEn = currentLang === 'en';
    var label = isEn ? 'Passer en français' : 'Switch to English';
    btn.setAttribute('aria-pressed', isEn ? 'true' : 'false');
    // WCAG 2.5.3: the accessible name must contain the visible text (FR / EN).
    btn.setAttribute('aria-label', 'FR / EN, ' + label);
    btn.setAttribute('title', label);
    var frSpan = btn.querySelector('[data-lang-opt="fr"]');
    var enSpan = btn.querySelector('[data-lang-opt="en"]');
    if (frSpan) frSpan.classList.toggle('is-active', !isEn);
    if (enSpan) enSpan.classList.toggle('is-active', isEn);
  }

  function setTextWithCache(el, enText, lang) {
    if (!el) return;
    if (!cachedFrText.has(el)) cachedFrText.set(el, el.textContent);
    el.textContent = lang === 'en' ? enText : cachedFrText.get(el);
  }

  function setAttrWithCache(el, attr, enValue, lang) {
    if (!el) return;
    var map = cachedFrAttr.get(el);
    if (!map) {
      map = {};
      cachedFrAttr.set(el, map);
    }
    if (!Object.prototype.hasOwnProperty.call(map, attr)) map[attr] = el.getAttribute(attr);
    var nextVal = lang === 'en' ? enValue : map[attr];
    if (nextVal !== null && nextVal !== undefined) el.setAttribute(attr, nextVal);
  }

  function applyDocumentsFallback(lang) {
    if (!document.body || !document.body.classList.contains('comment') || !document.getElementById('confidentialite')) return;
    if (!cachedFrText.has(document)) cachedFrText.set(document, document.title);
    document.title = lang === 'en' ? 'Documents | PharmaSoins' : cachedFrText.get(document);
    var pairs = [
      ['a.skip', 'Skip to content'],
      ['.mark small', 'Pharmacy · Quebec'],
      ['header nav a[href="/"]', 'Home'],
      ['header nav a[href="/patient.html"]', 'Patient'],
      ['header nav a[href="/professionnel.html"]', 'Pharmacist'],
      ['header nav a[href="/agent.html"]', 'Technical tools'],
      ['header nav a[href="/documents.html"]', 'Documents'],
      ['#title', 'Prepare a consultation. Understand your references.'],
      ['.comment-intro .home-lede', 'PharmaSoins helps patients prepare a consultation request and gives Quebec pharmacists verifiable references. Free. No account for patients.'],
      ['.doc-cards a[href^="/formulaire"] .eyebrow', 'For patients'],
      ['.doc-cards a[href^="/formulaire"] strong', 'Fill out the form'],
      ['.doc-cards a[href^="/formulaire"] span:last-child', 'No account required. Your pharmacist reviews your answers when you present your code.'],
      ['.doc-cards a[href="/connexion"] .eyebrow', 'For pharmacists'],
      ['.doc-cards a[href="/connexion"] strong', 'Open dashboard'],
      ['.doc-cards a[href="/connexion"] span:last-child', 'Receive and track patient requests.'],
      ['.doc-cards a[href="#sources"] .eyebrow', 'References & sources'],
      ['.doc-cards a[href="#sources"] strong', 'View sources'],
      ['.doc-cards a[href="#sources"] span:last-child', 'Published excerpts, collection targets, and limits.'],
      ['#pour-qui .eyebrow', 'Audiences'],
      ['#pour-qui-title', 'Who is this project for?'],
      ['#questions .eyebrow', 'Questions'],
      ['#questions-title', 'What the project aims to document better'],
      ['#fonctionnement .eyebrow', 'How it works'],
      ['#fonctionnement-title', 'Verified sources before sharing'],
      ['#sources .eyebrow', 'References'],
      ['#sources-title', 'Local references, with clear limits'],
      ['#collaboration .eyebrow', 'Collaboration'],
      ['#collaboration-title', 'Free, collaborative, and built to be open'],
      ['#confidentialite .eyebrow', 'Privacy & terms'],
      ['#confidentialite-title', 'What is collected, by whom, and what is not'],
      ['footer a[href="/"]', 'Home'],
      ['footer a[href="/#a-propos"]', 'About'],
      ['footer a[href="#confidentialite"]', 'Privacy & rights'],
      ['footer a[href="/conditions.html"]', 'Terms'],
      ['footer a[href="/professionnel.html#references"]', 'Back to sources'],
      ['footer a[href^="/don"]', 'Donate'],
    ];
    for (var i = 0; i < pairs.length; i += 1) {
      setTextWithCache(document.querySelector(pairs[i][0]), pairs[i][1], lang);
    }
    setTextWithCache(document.querySelector('header nav a[href="/faq.html"]'), 'FAQ', lang);
    setTextWithCache(document.querySelector('footer a[href="/faq.html"]'), 'FAQ', lang);
    var formCard = document.querySelector('.doc-cards a[href^="/formulaire"]');
    if (formCard) setAttrWithCache(formCard, 'href', '/formulaire?lang=en', lang);
  }

  var COOKIE_KEY = 'pharmasoins:cookie-consent';
  var consentUi = null;

  var CONSENT_COPY = {
    fr: {
      title: 'Nous utilisons des témoins de connexion',
      body1: 'Nous utilisons des témoins nécessaires au fonctionnement et à la sécurité de notre site Web. Avec votre consentement, nous utilisons également des témoins non nécessaires pour analyser l’utilisation de notre site et améliorer votre expérience.',
      body2: 'Vous pouvez accepter tous les témoins, refuser les témoins non nécessaires ou gérer vos préférences. Vous pouvez modifier vos choix en tout temps.',
      policy: 'Politique de confidentialité',
      accept: 'Accepter tous les témoins',
      refuse: 'Refuser les témoins non nécessaires',
      manage: 'Gérer mes préférences',
      footerBtn: 'Gérer les témoins',
      inlineBtn: 'Gérer mes préférences de témoins',
      dialogTitle: 'Préférences de témoins de connexion',
      closeLabel: 'Fermer',
      essentialTitle: 'Témoins nécessaires',
      essentialBadge: 'Toujours actifs',
      essentialDesc: 'Indispensables au fonctionnement du site, à la sécurité des sessions, au choix de langue ou de thème et à la mémorisation de vos préférences.',
      analyticsTitle: 'Témoins non nécessaires',
      analyticsBadge: 'Optionnels',
      analyticsDesc: 'Avec votre accord, servent uniquement à analyser l’utilisation du site Web et à améliorer votre expérience. Aucun renseignement de santé ou dossier patient n’est transmis.',
      save: 'Enregistrer mes préférences',
    },
    en: {
      title: 'We use cookies',
      body1: 'We use essential cookies needed for the operation and security of our website. With your consent, we also use non-essential cookies to analyze how our site is used and improve your experience.',
      body2: 'You can accept all cookies, decline non-essential cookies, or manage your preferences. You can change your choices at any time.',
      policy: 'Privacy policy',
      accept: 'Accept all cookies',
      refuse: 'Decline non-essential cookies',
      manage: 'Manage my preferences',
      footerBtn: 'Cookie preferences',
      inlineBtn: 'Manage cookie preferences',
      dialogTitle: 'Cookie preferences',
      closeLabel: 'Close',
      essentialTitle: 'Essential cookies',
      essentialBadge: 'Always active',
      essentialDesc: 'Required for core site functionality, session security, language and theme selection, and saving your cookie choices.',
      analyticsTitle: 'Non-essential cookies',
      analyticsBadge: 'Optional',
      analyticsDesc: 'With your consent, used only to understand website usage and improve your experience. No health information or patient record is ever shared.',
      save: 'Save my preferences',
    },
  };

  function isDemoPage() {
    try {
      return window.location.pathname.indexOf('/patient-demo') === 0;
    } catch (error) {
      return false;
    }
  }

  function readConsent() {
    if (isDemoPage()) return null;
    try {
      var raw = window.localStorage.getItem(COOKIE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || typeof parsed.analytics !== 'boolean') return null;
      return {
        version: 1,
        essential: true,
        analytics: Boolean(parsed.analytics),
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    } catch (error) {
      return null;
    }
  }

  function writeConsent(analytics) {
    var record = {
      version: 1,
      essential: true,
      analytics: Boolean(analytics),
      updatedAt: new Date().toISOString(),
    };
    try {
      window.localStorage.setItem(COOKIE_KEY, JSON.stringify(record));
    } catch (error) { /* blocked storage keeps UI dismissed for current view */ }
    syncBannerVisibility(true);
    try {
      window.dispatchEvent(new CustomEvent('pharmasoins:consentchange', { detail: record }));
    } catch (error) { /* ignore */ }
    return record;
  }

  function syncBannerVisibility(forceHide) {
    if (!consentUi) return;
    var decided = Boolean(forceHide) || Boolean(readConsent());
    consentUi.banner.hidden = decided;
    document.documentElement.classList.toggle('has-cookie-banner', !decided);
    if (document.body) document.body.classList.toggle('has-cookie-banner', !decided);
  }

  function makeEl(tag, cls, textValue) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (textValue !== undefined) node.textContent = textValue;
    return node;
  }

  function openPreferencesModal() {
    if (!consentUi) return;
    var saved = readConsent();
    consentUi.analyticsInput.checked = Boolean(saved && saved.analytics);
    if (typeof consentUi.dialog.showModal === 'function') {
      if (!consentUi.dialog.open) consentUi.dialog.showModal();
    } else {
      consentUi.dialog.setAttribute('open', '');
    }
    consentUi.closeBtn.focus();
  }

  function closePreferencesModal() {
    if (!consentUi) return;
    if (typeof consentUi.dialog.close === 'function') {
      if (consentUi.dialog.open) consentUi.dialog.close();
    } else {
      consentUi.dialog.removeAttribute('open');
    }
  }

  function bindCookieTrigger(node) {
    if (!node || node.dataset.cookieBound === '1') return;
    node.dataset.cookieBound = '1';
    node.addEventListener('click', function onOpenCookiePrefs(event) {
      event.preventDefault();
      openPreferencesModal();
    });
  }

  function updateConsentUi() {
    var copy = CONSENT_COPY[currentLang === 'en' ? 'en' : 'fr'];
    if (consentUi) {
      consentUi.title.textContent = copy.title;
      consentUi.body1.textContent = copy.body1;
      consentUi.body2.textContent = copy.body2;
      consentUi.policy.textContent = copy.policy;
      consentUi.accept.textContent = copy.accept;
      consentUi.refuse.textContent = copy.refuse;
      consentUi.manage.textContent = copy.manage;
      consentUi.dialogTitle.textContent = copy.dialogTitle;
      consentUi.closeBtn.setAttribute('aria-label', copy.closeLabel);
      consentUi.essentialTitle.textContent = copy.essentialTitle;
      consentUi.essentialBadge.textContent = copy.essentialBadge;
      consentUi.essentialDesc.textContent = copy.essentialDesc;
      consentUi.analyticsTitle.textContent = copy.analyticsTitle;
      consentUi.analyticsBadge.textContent = copy.analyticsBadge;
      consentUi.analyticsDesc.textContent = copy.analyticsDesc;
      consentUi.dialogPolicy.textContent = copy.policy;
      consentUi.dialogRefuse.textContent = copy.refuse;
      consentUi.dialogSave.textContent = copy.save;
      consentUi.dialogAccept.textContent = copy.accept;
    }
    var triggers = document.querySelectorAll('[data-cookie-preferences]');
    for (var i = 0; i < triggers.length; i += 1) {
      var btn = triggers[i];
      bindCookieTrigger(btn);
      btn.textContent = btn.getAttribute('data-cookie-preferences') === 'inline' ? copy.inlineBtn : copy.footerBtn;
    }
  }

  function buildConsentUi() {
    if (isDemoPage() || !document.body || consentUi) return;

    var footer = document.querySelector('footer.footer, footer.site-footer');
    if (footer && !footer.querySelector('[data-cookie-preferences]')) {
      var footerBtn = makeEl('button', 'footer-cookie-btn');
      footerBtn.type = 'button';
      footerBtn.setAttribute('data-cookie-preferences', 'footer');
      if (footer.classList.contains('site-footer')) {
        var infoList = footer.querySelector('.footer-col:nth-child(3) ul') || footer.querySelector('.footer-bottom');
        if (infoList && infoList.tagName === 'UL') {
          var li = makeEl('li');
          li.append(footerBtn);
          infoList.append(li);
        } else {
          footer.append(footerBtn);
        }
      } else {
        footer.append(footerBtn);
      }
    }

    var banner = makeEl('aside', 'ps-cookie-banner');
    banner.id = 'ps-cookie-banner';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-labelledby', 'ps-cookie-title');

    var title = makeEl('h2');
    title.id = 'ps-cookie-title';
    var body1 = makeEl('p', 'ps-cookie-copy');
    var body2 = makeEl('p', 'ps-cookie-copy');
    var policyWrap = makeEl('p', 'ps-cookie-policy-wrap');
    var policy = makeEl('a');
    policy.id = 'ps-cookie-policy';
    policy.href = '/documents.html#confidentialite';
    policyWrap.append(policy);

    var actions = makeEl('div', 'ps-cookie-actions');
    var accept = makeEl('button', 'ps-cookie-btn ps-cookie-btn-primary');
    accept.id = 'ps-cookie-accept';
    accept.type = 'button';
    var refuse = makeEl('button', 'ps-cookie-btn ps-cookie-btn-secondary');
    refuse.id = 'ps-cookie-refuse';
    refuse.type = 'button';
    var manage = makeEl('button', 'ps-cookie-btn ps-cookie-btn-ghost');
    manage.id = 'ps-cookie-manage';
    manage.type = 'button';
    actions.append(accept, refuse, manage);
    banner.append(title, body1, body2, policyWrap, actions);

    var dialog = makeEl('dialog', 'ps-cookie-dialog');
    dialog.id = 'ps-cookie-dialog';
    dialog.setAttribute('aria-labelledby', 'ps-cookie-dialog-title');

    var dialogHead = makeEl('div', 'ps-cookie-dialog-head');
    var dialogTitle = makeEl('h2');
    dialogTitle.id = 'ps-cookie-dialog-title';
    var closeBtn = makeEl('button', 'ps-cookie-close', '×');
    closeBtn.id = 'ps-cookie-close';
    closeBtn.type = 'button';
    dialogHead.append(dialogTitle, closeBtn);

    var essentialCard = makeEl('div', 'ps-cookie-cat');
    var essentialLabel = makeEl('label', 'ps-cookie-cat-head');
    var essentialInput = makeEl('input');
    essentialInput.id = 'ps-cookie-essential';
    essentialInput.type = 'checkbox';
    essentialInput.checked = true;
    essentialInput.disabled = true;
    var essentialTitle = makeEl('strong');
    var essentialBadge = makeEl('span', 'ps-cookie-badge');
    essentialLabel.append(essentialInput, essentialTitle, essentialBadge);
    var essentialDesc = makeEl('p', 'ps-cookie-cat-desc');
    essentialCard.append(essentialLabel, essentialDesc);

    var analyticsCard = makeEl('div', 'ps-cookie-cat');
    var analyticsLabel = makeEl('label', 'ps-cookie-cat-head');
    var analyticsInput = makeEl('input');
    analyticsInput.id = 'ps-cookie-analytics';
    analyticsInput.type = 'checkbox';
    var analyticsTitle = makeEl('strong');
    var analyticsBadge = makeEl('span', 'ps-cookie-badge optional');
    analyticsLabel.append(analyticsInput, analyticsTitle, analyticsBadge);
    var analyticsDesc = makeEl('p', 'ps-cookie-cat-desc');
    analyticsCard.append(analyticsLabel, analyticsDesc);

    var dialogPolicyWrap = makeEl('p', 'ps-cookie-policy-wrap');
    var dialogPolicy = makeEl('a');
    dialogPolicy.id = 'ps-cookie-dialog-policy';
    dialogPolicy.href = '/documents.html#confidentialite';
    dialogPolicyWrap.append(dialogPolicy);

    var dialogActions = makeEl('div', 'ps-cookie-dialog-actions');
    var dialogRefuse = makeEl('button', 'ps-cookie-btn ps-cookie-btn-secondary');
    dialogRefuse.id = 'ps-cookie-dialog-refuse';
    dialogRefuse.type = 'button';
    var dialogSave = makeEl('button', 'ps-cookie-btn ps-cookie-btn-secondary');
    dialogSave.id = 'ps-cookie-dialog-save';
    dialogSave.type = 'button';
    var dialogAccept = makeEl('button', 'ps-cookie-btn ps-cookie-btn-primary');
    dialogAccept.id = 'ps-cookie-dialog-accept';
    dialogAccept.type = 'button';
    dialogActions.append(dialogRefuse, dialogSave, dialogAccept);

    dialog.append(dialogHead, essentialCard, analyticsCard, dialogPolicyWrap, dialogActions);
    document.body.append(banner, dialog);

    consentUi = {
      banner: banner,
      title: title,
      body1: body1,
      body2: body2,
      policy: policy,
      accept: accept,
      refuse: refuse,
      manage: manage,
      dialog: dialog,
      dialogTitle: dialogTitle,
      closeBtn: closeBtn,
      essentialTitle: essentialTitle,
      essentialBadge: essentialBadge,
      essentialDesc: essentialDesc,
      analyticsInput: analyticsInput,
      analyticsTitle: analyticsTitle,
      analyticsBadge: analyticsBadge,
      analyticsDesc: analyticsDesc,
      dialogPolicy: dialogPolicy,
      dialogRefuse: dialogRefuse,
      dialogSave: dialogSave,
      dialogAccept: dialogAccept,
    };

    accept.addEventListener('click', function onAcceptAll() {
      writeConsent(true);
      closePreferencesModal();
    });
    refuse.addEventListener('click', function onRefuseOptional() {
      writeConsent(false);
      closePreferencesModal();
    });
    manage.addEventListener('click', openPreferencesModal);
    closeBtn.addEventListener('click', closePreferencesModal);
    dialog.addEventListener('click', function onBackdropClick(event) {
      if (event.target === dialog) closePreferencesModal();
    });
    dialogAccept.addEventListener('click', function onDialogAccept() {
      writeConsent(true);
      closePreferencesModal();
    });
    dialogRefuse.addEventListener('click', function onDialogRefuse() {
      writeConsent(false);
      closePreferencesModal();
    });
    dialogSave.addEventListener('click', function onDialogSave() {
      writeConsent(Boolean(analyticsInput.checked));
      closePreferencesModal();
    });

    updateConsentUi();
    syncBannerVisibility(false);
  }

  window.pharmasoinsConsent = {
    get: readConsent,
    hasDecided: function hasConsentDecided() { return Boolean(readConsent()); },
    hasAnalyticsConsent: function hasAnalyticsConsent() {
      var saved = readConsent();
      return Boolean(saved && saved.analytics);
    },
    acceptAll: function acceptAllConsent() { closePreferencesModal(); return writeConsent(true); },
    refuseOptional: function refuseOptionalConsent() { closePreferencesModal(); return writeConsent(false); },
    save: function saveConsent(opts) { closePreferencesModal(); return writeConsent(Boolean(opts && opts.analytics)); },
    openPreferences: openPreferencesModal,
  };

  function applyTheme(value) {
    currentTheme = ALLOWED_THEMES[value] ? value : 'light';
    document.documentElement.dataset.theme = currentTheme;
    syncThemeButton(document.getElementById('theme-toggle'));
  }

  function applyLang(value, opts) {
    var persist = Boolean(opts && opts.persist);
    currentLang = value === 'en' ? 'en' : 'fr';
    document.documentElement.dataset.siteLang = currentLang;
    if (document.getElementById('site-lang-toggle')) {
      document.documentElement.lang = currentLang === 'en' ? 'en' : 'fr-CA';
    }
    if (persist) {
      try {
        window.localStorage.setItem(LANG_KEY, currentLang);
        window.localStorage.setItem(INTAKE_LANG_KEY, currentLang);
      } catch (error) { /* display only */ }
    }
    syncLangButton(document.getElementById('site-lang-toggle'));
    syncThemeButton(document.getElementById('theme-toggle'));
    applyDocumentsFallback(currentLang);
    updateConsentUi();
    try {
      window.dispatchEvent(new CustomEvent('pharmasoins:langchange', { detail: { lang: currentLang } }));
    } catch (error) { /* ignore in constrained contexts */ }
    return currentLang;
  }

  window.pharmasoinsSiteLang = {
    get: function getLang() { return currentLang; },
    set: function setLang(next, opts) { return applyLang(next, opts); },
    toggle: function toggleLang() { return applyLang(currentLang === 'en' ? 'fr' : 'en', { persist: true }); },
  };

  applyTheme(currentTheme);
  document.documentElement.dataset.siteLang = currentLang;

  function init() {
    var themeBtn = document.getElementById('theme-toggle');
    if (themeBtn) {
      syncThemeButton(themeBtn);
      themeBtn.addEventListener('click', function onThemeToggle() {
        applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
        try { window.localStorage.setItem(THEME_KEY, currentTheme); } catch (error) { /* display only */ }
      });
    }
    var langBtn = document.getElementById('site-lang-toggle');
    if (langBtn) {
      syncLangButton(langBtn);
      langBtn.addEventListener('click', function onSiteLangToggle() {
        window.pharmasoinsSiteLang.toggle();
      });
    }
    buildConsentUi();
    if (currentLang === 'en' && document.getElementById('site-lang-toggle')) {
      applyLang('en', { persist: false });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}());
