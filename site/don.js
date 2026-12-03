// Donation page controller for `/don` (synced with site-wide FR/EN toggle).
// Editable operational cost & contribution constants:
export const DONATION_COSTS = Object.freeze({
  domainCadPerYear: 20,
  hostingCadPerMonth: 20,
  hostingCadPerYear: 240,
  aiMaintenanceCadPerYear: 400,
  totalDirectCadPerYear: 660,
  totalDirectCadPerMonth: 55,
  interacEmail: 'dons@pharmasoins.ca',
  interacMaintainerLegalName: 'Danny Ho',
  presetAmountsCad: [5, 10, 25, 50],
  defaultAmountCad: 10,
  minAmountCad: 1,
  maxAmountCad: 10000,
  suggestedMonthlyExampleCad: 5,
  suggestedOneTimeExampleCad: 10,
});

export const DON_COPY = Object.freeze({
  fr: {
    htmlLang: 'fr-CA',
    pageTitle: 'Soutenir pharmasoins.ca | PharmaSoins',
    pageDescription: 'Contribution volontaire et transparente aux frais d’exploitation de pharmasoins.ca : virement Interac sans frais ou paiement Stripe en CAD.',
    skip: 'Aller au contenu',
    brandSub: 'Pharmacie · Québec',
    navHome: 'Accueil',
    navPatient: 'Patient',
    navPharmacist: 'Pharmacien',
    navDocs: 'Documents',
    footerAbout: 'À propos',
    footerPrivacy: 'Confidentialité',
    footerTerms: 'Conditions',
    eyebrow: 'Contribution volontaire',
    heroTitle: 'Soutenir pharmasoins.ca',
    heroLead: 'Projet indépendant, gratuit et open source. Les dons couvrent uniquement ses coûts réels de fonctionnement.',
    costsEyebrow: 'Transparence',
    costsTitle: 'Coûts d’exploitation et maintenance',
    costDomainLabel: 'Nom de domaine (pharmasoins.ca)',
    costDomainValue: `~${DONATION_COSTS.domainCadPerYear} $ CAD / an`,
    costHostingLabel: 'Hébergement serveur et relais',
    costHostingValue: `~${DONATION_COSTS.hostingCadPerMonth} $ CAD / mois (~${DONATION_COSTS.hostingCadPerYear} $ / an)`,
    costAiLabel: 'Agent IA de maintenance et opérations',
    costAiValue: `~${DONATION_COSTS.aiMaintenanceCadPerYear} $ CAD / an`,
    costTotalLabel: 'Total des coûts directs déboursés',
    costTotalValue: `~${DONATION_COSTS.totalDirectCadPerYear} $ CAD / an (~${DONATION_COSTS.totalDirectCadPerMonth} $ / mois)`,
    costVolunteerLabel: 'Développement bénévole et mise à jour des données',
    costVolunteerValue: 'Temps personnel continu (correctifs, sécurité, données pharmacie — non compté ci-dessus)',
    costsNote: `Même ${DONATION_COSTS.suggestedMonthlyExampleCad} $/mois ou ${DONATION_COSTS.suggestedOneTimeExampleCad} $ une fois aide à couvrir ces ~${DONATION_COSTS.totalDirectCadPerYear} $/an afin que pharmasoins.ca reste gratuit et sans publicité.`,
    methodsAria: 'Modes de contribution',
    interacEyebrow: 'Méthode 1 · Recommandée',
    interacTitle: 'Virement Interac (0 % de frais)',
    interacBadge: '0 % de frais',
    copyEmailBtn: 'Copier',
    copiedBtn: 'Copié !',
    copiedStatus: `${DONATION_COSTS.interacEmail} copié.`,
    copyFallbackStatus: 'Copie automatique impossible — sélectionnez l’adresse ci-dessus.',
    interacAutodeposit: 'Dépôt automatique activé (aucune question requise). 100 % du virement couvre l’hébergement et la maintenance, sans frais.',
    interacLegalNoteHtml: (name, email) => `Note : projet indépendant, le dépôt automatique affiche le nom légal du mainteneur (<strong>${name}</strong>) pour <code>${email}</code>.`,
    interacNoPhi: 'N’inscrivez aucune donnée de santé ni nom de patient dans le message.',
    stripeEyebrow: 'Méthode 2 · Carte et portefeuille',
    stripeTitle: 'Carte, Apple Pay ou Google Pay',
    stripeSubtitle: 'Paiement invité Stripe en CAD — aucun compte requis.',
    freqAria: 'Fréquence de contribution',
    freqOnce: 'Ponctuel',
    freqMonthly: 'Mensuel',
    presetsAria: 'Montants prédéfinis en CAD',
    presetLabel: (amount) => `${amount} $`,
    customLabel: 'Autre montant (CAD, min. 1,00 $)',
    monthlyCancelNote: 'Aucun compte requis : pause, annulation ou changement de carte en un clic depuis le reçu Stripe.',
    stripeFeeNote: 'Frais Stripe : ~2,9 % + 0,30 $ CAD (ponctuel) ou ~3,6 % + 0,30 $ CAD (mensuel), contre 0 % par Interac.',
    submitLabel: (amount, freq) => freq === 'monthly'
      ? `Contribuer ${formatCad(amount, 'fr')} / mois via Stripe`
      : `Contribuer ${formatCad(amount, 'fr')} via Stripe`,
    submitting: 'Redirection vers Stripe…',
    errAmount: `Montant invalide : entre ${DONATION_COSTS.minAmountCad},00 $ et ${DONATION_COSTS.maxAmountCad} $ CAD.`,
    errUnavailable: 'Stripe n’est pas activé sur ce serveur. Utilisez Interac à dons@pharmasoins.ca.',
    errTier: (amounts) => `Montants mensuels disponibles : ${amounts.map((n) => `${n} $`).join(', ')}.`,
    errGeneric: 'Impossible d’ouvrir Stripe pour le moment. Réessayez ou utilisez Interac.',
    bannerSuccess: 'Merci pour votre don volontaire à pharmasoins.ca. Un reçu Stripe est envoyé par courriel.',
    bannerCanceled: 'Paiement annulé — aucun montant débité.',
    legalEyebrow: 'Avis fiscal et juridique (ARC / Revenu Québec)',
    legalTitle: 'Aucun reçu officiel ni contrepartie',
    legalPoint1: 'pharmasoins.ca est un projet open source indépendant, et non un organisme de bienfaisance ou un OBNL.',
    legalPoint2: 'Aucun reçu officiel pour fins d’impôt (ARC / Revenu Québec) n’est délivré.',
    legalPoint3: 'Toute contribution est 100 % volontaire et sert uniquement aux frais d’hébergement et de maintenance.',
    legalPoint4: 'Aucune contrepartie : aucun bien, service, accès exclusif, soutien prioritaire ni commandite.',
  },
  en: {
    htmlLang: 'en',
    pageTitle: 'Support pharmasoins.ca | PharmaSoins',
    pageDescription: 'Transparent operating costs and voluntary gifts for pharmasoins.ca via 0%-fee Interac e-Transfer or Stripe CAD guest checkout.',
    skip: 'Skip to content',
    brandSub: 'Pharmacy · Quebec',
    navHome: 'Home',
    navPatient: 'Patient',
    navPharmacist: 'Pharmacist',
    navDocs: 'Documents',
    footerAbout: 'About',
    footerPrivacy: 'Privacy',
    footerTerms: 'Terms',
    eyebrow: 'Voluntary contribution',
    heroTitle: 'Support pharmasoins.ca',
    heroLead: 'Independent, free, open-source project. Voluntary gifts cover operating costs only.',
    costsEyebrow: 'Transparency',
    costsTitle: 'Operational Costs & Maintenance',
    costDomainLabel: 'Domain registration (pharmasoins.ca)',
    costDomainValue: `~$${DONATION_COSTS.domainCadPerYear} CAD / year`,
    costHostingLabel: 'Server & relay hosting',
    costHostingValue: `~$${DONATION_COSTS.hostingCadPerMonth} CAD / month (~$${DONATION_COSTS.hostingCadPerYear} / year)`,
    costAiLabel: 'AI Maintenance & Hosting Operations Agent',
    costAiValue: `~$${DONATION_COSTS.aiMaintenanceCadPerYear} CAD / year`,
    costTotalLabel: 'Total Direct Out-of-Pocket Cost',
    costTotalValue: `~$${DONATION_COSTS.totalDirectCadPerYear} CAD / year (~$${DONATION_COSTS.totalDirectCadPerMonth} / month)`,
    costVolunteerLabel: 'Volunteer Development & Data Updates',
    costVolunteerValue: 'Ongoing personal time (fixes, security, pharmacy data — not counted above)',
    costsNote: `Even $${DONATION_COSTS.suggestedMonthlyExampleCad}/month or $${DONATION_COSTS.suggestedOneTimeExampleCad} once helps cover these ~$${DONATION_COSTS.totalDirectCadPerYear}/year costs so pharmasoins.ca stays free and ad-free.`,
    methodsAria: 'Contribution methods',
    interacEyebrow: 'Option 1 · Recommended',
    interacTitle: 'Interac e-Transfer (0% Fee)',
    interacBadge: '0% fee',
    copyEmailBtn: 'Copy',
    copiedBtn: 'Copied!',
    copiedStatus: `${DONATION_COSTS.interacEmail} copied.`,
    copyFallbackStatus: 'Automatic copy unavailable — select the address above.',
    interacAutodeposit: 'Autodeposit enabled (no security question). 100% goes to hosting and maintenance with $0 fees.',
    interacLegalNoteHtml: (name, email) => `Note: independent project—Autodeposit displays maintainer <strong>${name}</strong> for <code>${email}</code>.`,
    interacNoPhi: 'Never include health details or patient names in the transfer message.',
    stripeEyebrow: 'Option 2 · Card & Wallet',
    stripeTitle: 'Stripe Card / Apple Pay / Google Pay',
    stripeSubtitle: 'CAD guest checkout — no account required.',
    freqAria: 'Contribution frequency',
    freqOnce: 'One-time',
    freqMonthly: 'Monthly',
    presetsAria: 'Preset CAD amounts',
    presetLabel: (amount) => `$${amount}`,
    customLabel: 'Custom amount (CAD, min. $1.00)',
    monthlyCancelNote: 'No account needed: pause, cancel, or update your card in one click via Stripe’s email receipt.',
    stripeFeeNote: 'Stripe fees: ~2.9% + $0.30 CAD (one-time) or ~3.6% + $0.30 CAD (monthly), vs 0% with Interac.',
    submitLabel: (amount, freq) => freq === 'monthly'
      ? `Contribute ${formatCad(amount, 'en')} / month via Stripe`
      : `Contribute ${formatCad(amount, 'en')} via Stripe`,
    submitting: 'Redirecting to Stripe…',
    errAmount: `Invalid amount: enter $${DONATION_COSTS.minAmountCad}.00–$${DONATION_COSTS.maxAmountCad} CAD.`,
    errUnavailable: 'Stripe checkout is not enabled here yet. Use Interac at dons@pharmasoins.ca.',
    errTier: (amounts) => `Available monthly amounts: ${amounts.map((n) => `$${n}`).join(', ')}.`,
    errGeneric: 'Unable to start Stripe checkout right now. Try again or use Interac.',
    bannerSuccess: 'Thank you for your voluntary gift to pharmasoins.ca. Stripe will email a receipt.',
    bannerCanceled: 'Checkout canceled — no charge was made.',
    legalEyebrow: 'Legal & Tax Safeguards (CRA / Revenu Québec)',
    legalTitle: 'No official tax receipts and no perks in return',
    legalPoint1: 'pharmasoins.ca is an independent open-source project—not a registered charity or incorporated nonprofit.',
    legalPoint2: 'No official tax receipts (CRA / Revenu Québec) can be issued.',
    legalPoint3: 'All contributions are 100% voluntary gifts solely for hosting and maintenance costs.',
    legalPoint4: 'No goods, services, exclusive features, priority support, or sponsor placement/backlinks in return.',
  },
});

export function formatCad(amount, locale) {
  const rounded = Math.round(Number(amount) * 100) / 100;
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return locale === 'en' ? `$${formatted} CAD` : `${formatted.replace('.', ',')} $ CAD`;
}

export function validateClientAmount(rawValue) {
  const num = typeof rawValue === 'number' ? rawValue : Number(String(rawValue ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(num) || num < DONATION_COSTS.minAmountCad || num > DONATION_COSTS.maxAmountCad) {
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
    let selectedAmount = DONATION_COSTS.defaultAmountCad;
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

      if ($('don-cost-domain')) $('don-cost-domain').textContent = copy.costDomainValue;
      if ($('don-cost-hosting')) $('don-cost-hosting').textContent = copy.costHostingValue;
      if ($('don-cost-ai')) $('don-cost-ai').textContent = copy.costAiValue;
      if ($('don-cost-total')) $('don-cost-total').textContent = copy.costTotalValue;
      if ($('don-costs-note')) $('don-costs-note').textContent = copy.costsNote;
      if ($('don-interac-email')) $('don-interac-email').textContent = DONATION_COSTS.interacEmail;
      if ($('don-interac-legal-name-note')) {
        $('don-interac-legal-name-note').innerHTML = copy.interacLegalNoteHtml(
          DONATION_COSTS.interacMaintainerLegalName,
          DONATION_COSTS.interacEmail,
        );
      }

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
          await navigator.clipboard.writeText(DONATION_COSTS.interacEmail);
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
