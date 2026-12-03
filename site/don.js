// Donation page controller for `/don` (synced with site-wide FR/EN toggle).
export const DONATION_CONFIG = Object.freeze({
  interacEmail: 'dons@pharmasoins.ca',
  contactEmail: 'contact@pharmasoins.ca',
  interacMaintainerLegalName: 'Danny Ho',
  presetAmountsCad: [5, 10, 25, 50],
  defaultAmountCad: 10,
  minAmountCad: 1,
  maxAmountCad: 10000,
});

export const DON_COPY = Object.freeze({
  fr: {
    htmlLang: 'fr-CA',
    pageTitle: 'Soutenir pharmasoins.ca | PharmaSoins',
    pageDescription: 'Soutenez pharmasoins.ca, plateforme québécoise gratuite, à but non lucratif et open source (licence Apache 2.0) pour la pharmacie.',
    skip: 'Aller au contenu',
    brandSub: 'Pharmacie · Québec',
    navAria: 'Navigation principale',
    navHome: 'Accueil',
    navPatient: 'Patient',
    navPharmacist: 'Pharmacien',
    navDocs: 'Documents',
    footerAbout: 'À propos',
    footerPrivacy: 'Confidentialité',
    footerTerms: 'Conditions',
    eyebrow: 'Soutien communautaire',
    heroTitle: 'Soutenir pharmasoins.ca',
    heroLead: 'PharmaSoins.ca restera toujours gratuit, à but non lucratif et open source (licence Apache 2.0).',
    missionTitle: 'Pourquoi soutenir le projet?',
    missionValues: 'Ce projet est volontairement gratuit et open source parce que je crois profondément à l’accès universel aux soins de santé, à la liberté sans verrouillage fournisseur, à la collaboration entre pharmaciens et autres professionnels de la santé, et à l’avancement du rôle de notre profession.',
    missionSupport: 'Concevoir, héberger et maintenir la plateforme demande du temps et entraîne des coûts continus. Vos dons permettent de faire évoluer le site, de corriger les bogues et d’ajouter de nouvelles fonctionnalités demandées par les utilisateurs.',
    missionGithubLink: 'Voir le code source sur GitHub (licence Apache 2.0)',
    methodsAria: 'Modes de contribution',
    interacTitle: 'Virement Interac',
    copyEmailBtn: 'Copier',
    copiedBtn: 'Copié !',
    copiedStatus: `${DONATION_CONFIG.interacEmail} copié.`,
    copyFallbackStatus: 'Copie automatique impossible — sélectionnez l’adresse ci-dessus.',
    interacNote: `Dépôt automatique activé (au nom de ${DONATION_CONFIG.interacMaintainerLegalName}). Aucune question requise.`,
    interacNoPhi: 'Merci de ne pas inclure de renseignements de santé dans le message.',
    stripeTitle: 'Carte, Apple Pay ou Google Pay',
    freqAria: 'Fréquence de contribution',
    freqOnce: 'Ponctuel',
    freqMonthly: 'Mensuel',
    presetsAria: 'Montants prédéfinis en CAD',
    presetLabel: (amount) => `${amount} $`,
    customLabel: 'Autre montant (CAD)',
    monthlyCancelNote: 'Modifiable ou annulable en tout temps depuis votre reçu par courriel.',
    submitLabel: (amount, freq) => {
      const short = formatShortCad(amount, 'fr');
      return freq === 'monthly' ? `Donner ${short} / mois` : `Donner ${short}`;
    },
    submitting: 'Redirection…',
    errAmount: `Montant invalide : entre ${DONATION_CONFIG.minAmountCad},00 $ et ${DONATION_CONFIG.maxAmountCad} $ CAD.`,
    errUnavailable: `Le paiement par carte n’est pas activé pour le moment. Vous pouvez utiliser Interac à ${DONATION_CONFIG.interacEmail}.`,
    errTier: (amounts) => `Montants mensuels disponibles : ${amounts.map((n) => `${n} $`).join(', ')}.`,
    errGeneric: 'Impossible d’ouvrir le paiement pour le moment. Réessayez ou utilisez Interac.',
    bannerSuccess: 'Merci beaucoup pour votre don et votre soutien à pharmasoins.ca ! Un reçu vous sera envoyé par courriel.',
    bannerCanceled: 'Paiement annulé — aucun montant débité.',
    thanksTitle: 'Merci',
    thanksBody: 'Merci d’utiliser pharmasoins.ca et de contribuer à faire avancer la profession de pharmacien et la collaboration en santé.',
    thanksContactLead: 'Des questions ou des suggestions? Écrivez-nous à ',
    thanksContactTail: '.',
    noteTitle: 'À propos des dons',
    noteBody: 'Les dons sont entièrement volontaires. Comme pharmasoins.ca est un projet communautaire indépendant et non un organisme de bienfaisance enregistré, aucun reçu d’impôt officiel n’est délivré. La plateforme reste gratuite et identique pour tous.',
  },
  en: {
    htmlLang: 'en',
    pageTitle: 'Support pharmasoins.ca | PharmaSoins',
    pageDescription: 'Support pharmasoins.ca, a free, non-profit, open-source (Apache License 2.0) pharmacy platform built in Quebec.',
    skip: 'Skip to content',
    brandSub: 'Pharmacy · Quebec',
    navAria: 'Main navigation',
    navHome: 'Home',
    navPatient: 'Patient',
    navPharmacist: 'Pharmacist',
    navDocs: 'Documents',
    footerAbout: 'About',
    footerPrivacy: 'Privacy',
    footerTerms: 'Terms',
    eyebrow: 'Community support',
    heroTitle: 'Support pharmasoins.ca',
    heroLead: 'PharmaSoins.ca will always remain free, non-profit, and open source (Apache License 2.0).',
    missionTitle: 'Why support this project?',
    missionValues: 'This project is purposely free and open source because I truly believe in universal access to healthcare, no vendor lock-in, collaboration between pharmacists and other healthcare professionals, and expanding the scope of our profession.',
    missionSupport: 'Building, hosting, and maintaining the platform takes ongoing time and incurs real costs. Your donations help keep the site running while supporting continuous improvements, bug fixes, and new features requested by users.',
    missionGithubLink: 'View source code on GitHub (Apache License 2.0)',
    methodsAria: 'Donation methods',
    interacTitle: 'Interac e-Transfer',
    copyEmailBtn: 'Copy',
    copiedBtn: 'Copied!',
    copiedStatus: `${DONATION_CONFIG.interacEmail} copied.`,
    copyFallbackStatus: 'Automatic copy unavailable — select the address above.',
    interacNote: `Autodeposit enabled (under ${DONATION_CONFIG.interacMaintainerLegalName}). No security question needed.`,
    interacNoPhi: 'Please do not include any personal health information in the message.',
    stripeTitle: 'Card, Apple Pay, or Google Pay',
    freqAria: 'Donation frequency',
    freqOnce: 'One-time',
    freqMonthly: 'Monthly',
    presetsAria: 'Preset CAD amounts',
    presetLabel: (amount) => `$${amount}`,
    customLabel: 'Other amount (CAD)',
    monthlyCancelNote: 'Modify or cancel anytime from your email receipt.',
    submitLabel: (amount, freq) => {
      const short = formatShortCad(amount, 'en');
      return freq === 'monthly' ? `Donate ${short} / month` : `Donate ${short}`;
    },
    submitting: 'Redirecting…',
    errAmount: `Invalid amount: enter $${DONATION_CONFIG.minAmountCad}.00–$${DONATION_CONFIG.maxAmountCad} CAD.`,
    errUnavailable: `Card checkout is not enabled here yet. You can use Interac at ${DONATION_CONFIG.interacEmail}.`,
    errTier: (amounts) => `Available monthly amounts: ${amounts.map((n) => `$${n}`).join(', ')}.`,
    errGeneric: 'Unable to start checkout right now. Try again or use Interac.',
    bannerSuccess: 'Thank you so much for your donation and support for pharmasoins.ca! A receipt will be sent by email.',
    bannerCanceled: 'Checkout canceled — no charge was made.',
    thanksTitle: 'Thank you',
    thanksBody: 'Thank you for using pharmasoins.ca and for helping move the pharmacy profession and healthcare collaboration forward.',
    thanksContactLead: 'Have a question or a suggestion? Write to us at ',
    thanksContactTail: '.',
    noteTitle: 'About donations',
    noteBody: 'All donations are completely voluntary. Because pharmasoins.ca is an independent community project rather than a registered charity, official tax receipts cannot be issued. The platform remains free and identical for everyone.',
  },
});

export function formatShortCad(amount, locale) {
  const rounded = Math.round(Number(amount) * 100) / 100;
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return locale === 'en' ? `$${formatted}` : `${formatted.replace('.', ',')} $`;
}

export function formatCad(amount, locale) {
  return `${formatShortCad(amount, locale)} CAD`;
}

export function validateClientAmount(rawValue) {
  const num = typeof rawValue === 'number' ? rawValue : Number(String(rawValue ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(num) || num < DONATION_CONFIG.minAmountCad || num > DONATION_CONFIG.maxAmountCad) {
    return null;
  }
  const cents = Math.round(num * 100);
  if (Math.abs(num * 100 - cents) > 1e-6 || cents < 100) return null;
  return cents / 100;
}

export function isTrustedStripeRedirect(url) {
  return typeof url === 'string' && /^https:\/\/(?:checkout|buy|donate)\.stripe\.com\//.test(url);
}

function detectInitialLocale() {
  try {
    const paramLang = new URLSearchParams(window.location.search).get('lang');
    if (paramLang === 'en' || paramLang === 'fr') return paramLang;
    const siteLang = window.pharmasoinsSiteLang?.get?.();
    if (siteLang === 'en' || siteLang === 'fr') return siteLang;
  } catch { /* ignore storage errors */ }
  return 'fr';
}

if (typeof document !== 'undefined') {
  const initDonPage = () => {
    let locale = detectInitialLocale();
    let frequency = 'one_time';
    let selectedAmount = DONATION_CONFIG.defaultAmountCad;
    let copyTimer = null;

    const $ = (id) => document.getElementById(id);
    const customInput = $('don-custom-amount');
    const submitBtn = $('don-stripe-submit');
    const errorEl = $('don-stripe-error');
    const monthlyNote = $('don-monthly-note');
    const copyBtn = $('don-copy-email');
    const copyStatus = $('don-copy-status');
    const statusBanner = $('don-status-banner');
    const presetButtons = [...document.querySelectorAll('.don-preset-btn')];
    const freqButtons = [...document.querySelectorAll('.don-freq-btn')];

    const copyFor = () => DON_COPY[locale] || DON_COPY.fr;

    function renderStatusBanner() {
      if (!statusBanner) return;
      const status = new URLSearchParams(window.location.search).get('status');
      const copy = copyFor();
      if (status === 'success') {
        statusBanner.textContent = copy.bannerSuccess;
        statusBanner.className = 'don-status-banner is-success';
        statusBanner.hidden = false;
      } else if (status === 'canceled') {
        statusBanner.textContent = copy.bannerCanceled;
        statusBanner.className = 'don-status-banner is-canceled';
        statusBanner.hidden = false;
      } else {
        statusBanner.hidden = true;
      }
    }

    function syncAmountUi() {
      const copy = copyFor();
      const valid = validateClientAmount(customInput ? customInput.value : selectedAmount);
      const displayAmount = valid ?? selectedAmount;

      for (const btn of presetButtons) {
        const amt = Number(btn.dataset.amount);
        btn.textContent = copy.presetLabel(amt);
        const active = valid === amt;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      for (const btn of freqButtons) {
        const active = btn.dataset.frequency === frequency;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      if (monthlyNote) monthlyNote.hidden = frequency !== 'monthly';
      if (submitBtn && !submitBtn.disabled) {
        submitBtn.textContent = copy.submitLabel(displayAmount, frequency);
      }
    }

    function applyLocale(nextLocale) {
      locale = nextLocale === 'en' ? 'en' : 'fr';
      const copy = copyFor();

      document.documentElement.lang = copy.htmlLang;
      document.title = copy.pageTitle;
      const meta = document.querySelector('meta[name="description"]');
      if (meta) meta.setAttribute('content', copy.pageDescription);

      for (const node of document.querySelectorAll('[data-i18n]')) {
        const key = node.dataset.i18n;
        if (Object.hasOwn(copy, key) && typeof copy[key] === 'string') {
          node.textContent = copy[key];
        }
      }
      for (const node of document.querySelectorAll('[data-i18n-aria-label]')) {
        const key = node.dataset.i18nAriaLabel;
        if (Object.hasOwn(copy, key)) node.setAttribute('aria-label', copy[key]);
      }

      if ($('don-interac-email')) $('don-interac-email').textContent = DONATION_CONFIG.interacEmail;

      renderStatusBanner();
      syncAmountUi();
    }

    window.addEventListener('pharmasoins:langchange', (event) => {
      applyLocale(event?.detail?.lang === 'en' ? 'en' : 'fr');
    });

    for (const btn of freqButtons) {
      btn.addEventListener('click', () => {
        frequency = btn.dataset.frequency === 'monthly' ? 'monthly' : 'one_time';
        if (errorEl) errorEl.hidden = true;
        syncAmountUi();
      });
    }

    for (const btn of presetButtons) {
      btn.addEventListener('click', () => {
        const amt = Number(btn.dataset.amount);
        selectedAmount = amt;
        if (customInput) customInput.value = String(amt);
        if (errorEl) errorEl.hidden = true;
        syncAmountUi();
      });
    }

    if (customInput) {
      customInput.addEventListener('input', () => {
        const parsed = validateClientAmount(customInput.value);
        if (parsed !== null) selectedAmount = parsed;
        if (errorEl) errorEl.hidden = true;
        syncAmountUi();
      });
      customInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          submitBtn?.click();
        }
      });
    }

    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const copy = copyFor();
        try {
          await navigator.clipboard.writeText(DONATION_CONFIG.interacEmail);
          copyBtn.textContent = copy.copiedBtn;
          copyBtn.classList.add('is-copied');
          if (copyStatus) {
            copyStatus.textContent = copy.copiedStatus;
            copyStatus.hidden = false;
          }
          if (copyTimer) clearTimeout(copyTimer);
          copyTimer = setTimeout(() => {
            copyBtn.textContent = copyFor().copyEmailBtn;
            copyBtn.classList.remove('is-copied');
          }, 2200);
        } catch {
          const emailEl = $('don-interac-email');
          if (emailEl && window.getSelection) {
            const range = document.createRange();
            range.selectNodeContents(emailEl);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          }
          if (copyStatus) {
            copyStatus.textContent = copy.copyFallbackStatus;
            copyStatus.hidden = false;
          }
        }
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', async () => {
        const copy = copyFor();
        const amount = validateClientAmount(customInput ? customInput.value : selectedAmount);
        if (amount === null) {
          if (errorEl) {
            errorEl.textContent = copy.errAmount;
            errorEl.hidden = false;
          }
          customInput?.focus();
          return;
        }
        if (errorEl) errorEl.hidden = true;
        submitBtn.disabled = true;
        submitBtn.textContent = copy.submitting;
        try {
          const response = await fetch('/api/donate/checkout', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ amount, frequency, locale }),
          });
          const data = await response.json().catch(() => null);
          if (response.ok && data?.ok && isTrustedStripeRedirect(data.url)) {
            window.location.assign(data.url);
            return;
          }
          if (data?.code === 'stripe-not-configured') {
            if (errorEl) {
              errorEl.textContent = copy.errUnavailable;
              errorEl.hidden = false;
            }
          } else if (data?.code === 'monthly-tier-unavailable' && Array.isArray(data.availableAmounts)) {
            if (errorEl) {
              errorEl.textContent = copy.errTier(data.availableAmounts);
              errorEl.hidden = false;
            }
          } else if (data?.code === 'invalid-amount') {
            if (errorEl) {
              errorEl.textContent = copy.errAmount;
              errorEl.hidden = false;
            }
          } else if (errorEl) {
            errorEl.textContent = copy.errGeneric;
            errorEl.hidden = false;
          }
        } catch {
          if (errorEl) {
            errorEl.textContent = copy.errGeneric;
            errorEl.hidden = false;
          }
        } finally {
          submitBtn.disabled = false;
          syncAmountUi();
        }
      });
    }

    applyLocale(locale);
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDonPage);
  else initDonPage();
}
