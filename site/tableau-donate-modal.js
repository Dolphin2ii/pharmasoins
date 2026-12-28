// Self-contained header donation trigger & Stripe Checkout modal for /tableau.

export const TABLEAU_DON_COPY = Object.freeze({
  fr: {
    triggerLabel: 'Faire un don',
    title: 'Soutenir pharmasoins.ca',
    closeLabel: 'Fermer',
    lead: 'Pharmasoins.ca reste gratuit, sans dépendance imposée et open source (GNU GPLv3).',
    costs: 'L’entretien de la plateforme et certains services intégrés — comme l’IA clinique, les SMS et l’hébergement — entraînent des frais continus. Votre contribution volontaire aide à garder ces outils actifs et gratuits pour toute la profession.',
    cardLabel: 'Carte, Apple Pay ou Google Pay',
    freqAria: 'Fréquence de contribution',
    freqMonthly: 'Don mensuel',
    freqOnce: 'Don unique',
    presetsAria: 'Montants prédéfinis en dollars canadiens',
    presetLabel: (amt) => `${amt} $`,
    customLabel: 'Autre montant (CAD)',
    suffixMonthly: 'CAD / mois',
    suffixOnce: 'CAD',
    submitLabel: 'Donner',
    submitting: 'Redirection…',
    monthlyNote: 'Modifiable ou annulable en tout temps depuis votre reçu par courriel.',
    footnote: 'Contribution volontaire · Aucun reçu d’impôt officiel · La plateforme reste identique pour tous.',
    fullLink: 'Voir la page complète de don',
    errAmount: 'Montant invalide : entre 1,00 $ et 10000 $ CAD.',
    errUnavailable: 'Le paiement par carte n’est pas activé pour le moment. Écrivez-nous à contact@pharmasoins.ca.',
    errTier: (amounts) => `Montants mensuels disponibles : ${amounts.map((n) => `${n} $`).join(', ')}.`,
    errGeneric: 'Impossible d’ouvrir le paiement pour le moment. Réessayez dans quelques instants.',
  },
  en: {
    triggerLabel: 'Donate',
    title: 'Support pharmasoins.ca',
    closeLabel: 'Close',
    lead: 'Pharmasoins.ca remains free, without vendor lock-in, and open source (GNU GPLv3).',
    costs: 'Maintaining the website, hosting, public clinical references, and free demo clinical AI incurs ongoing costs. Your voluntary contribution helps keep these tools active and free for every pharmacy.',
    cardLabel: 'Card, Apple Pay, or Google Pay',
    freqAria: 'Donation frequency',
    freqMonthly: 'Monthly donation',
    freqOnce: 'One-time donation',
    presetsAria: 'Preset CAD amounts',
    presetLabel: (amt) => `$${amt}`,
    customLabel: 'Other amount (CAD)',
    suffixMonthly: 'CAD / mo',
    suffixOnce: 'CAD',
    submitLabel: 'Donate',
    submitting: 'Redirecting…',
    monthlyNote: 'Modify or cancel anytime from your email receipt.',
    footnote: 'Voluntary contribution · No official tax receipt issued · The platform stays identical for everyone.',
    fullLink: 'Open full donation page',
    errAmount: 'Invalid amount: enter $1.00–$10000 CAD.',
    errUnavailable: 'Card checkout is not enabled here yet. Write to us at contact@pharmasoins.ca.',
    errTier: (amounts) => `Available monthly amounts: ${amounts.map((n) => `$${n}`).join(', ')}.`,
    errGeneric: 'Unable to start checkout right now. Please try again in a moment.',
  },
});

export function validateTableauDonateAmount(rawValue) {
  const num = typeof rawValue === 'number' ? rawValue : Number(String(rawValue ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(num) || num < 1 || num > 10000) return null;
  const cents = Math.round(num * 100);
  if (Math.abs(num * 100 - cents) > 1e-6 || cents < 100) return null;
  return cents / 100;
}

export function isTrustedTableauStripeUrl(url) {
  return typeof url === 'string' && /^https:\/\/(?:checkout|buy|donate)\.stripe\.com\//.test(url);
}

export function createTableauDonateBinder({ $, text, dashLang, showModal }) {
  let bound = false;
  return function bindTableauDonateModal() {
    if (bound) return;
    const dialog = $('tableau-donate-dialog');
    const openBtn = $('tableau-donate-open');
    if (!dialog || !openBtn) return;
    bound = true;

    let frequency = 'monthly';
    let selectedAmount = 10;

    const closeBtn = $('tableau-donate-close');
    const freqButtons = [...dialog.querySelectorAll('.tableau-don-freq-btn')];
    const presetButtons = [...dialog.querySelectorAll('.tableau-don-preset-btn')];
    const amountInput = $('tableau-don-amount');
    const suffixEl = $('tableau-don-suffix');
    const monthlyNote = $('tableau-don-monthly-note');
    const errorEl = $('tableau-don-error');
    const submitBtn = $('tableau-don-submit');

    const copyFor = () => TABLEAU_DON_COPY[dashLang()] || TABLEAU_DON_COPY.fr;

    const syncAmountUi = () => {
      const c = copyFor();
      const valid = validateTableauDonateAmount(amountInput ? amountInput.value : selectedAmount);
      for (const btn of presetButtons) {
        const amt = Number(btn.dataset.amount);
        btn.textContent = c.presetLabel(amt);
        const active = valid === amt;
        btn.classList?.toggle?.('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      for (const btn of freqButtons) {
        const active = btn.dataset.frequency === frequency;
        btn.classList?.toggle?.('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      if (monthlyNote) monthlyNote.hidden = frequency !== 'monthly';
      if (suffixEl) suffixEl.textContent = frequency === 'monthly' ? c.suffixMonthly : c.suffixOnce;
      if (submitBtn && !submitBtn.disabled) submitBtn.textContent = c.submitLabel;
    };

    const applyDonateLocale = () => {
      const lang = dashLang();
      const c = TABLEAU_DON_COPY[lang] || TABLEAU_DON_COPY.fr;
      text('tableau-donate-open-label', c.triggerLabel);
      text('tableau-donate-title', c.title);
      if (closeBtn) closeBtn.setAttribute('aria-label', c.closeLabel);
      text('tableau-donate-lead', c.lead);
      text('tableau-donate-costs', c.costs);
      text('tableau-don-card-label', c.cardLabel);
      $('tableau-don-freq-group')?.setAttribute('aria-label', c.freqAria);
      text('tableau-don-freq-monthly', c.freqMonthly);
      text('tableau-don-freq-once', c.freqOnce);
      $('tableau-don-presets-group')?.setAttribute('aria-label', c.presetsAria);
      text('tableau-don-amount-label', c.customLabel);
      text('tableau-don-monthly-note', c.monthlyNote);
      text('tableau-donate-footnote', c.footnote);
      text('tableau-don-full-link', c.fullLink);
      if ($('tableau-don-full-link')) {
        $('tableau-don-full-link').href = lang === 'en' ? '/don.html?lang=en' : '/don.html';
      }
      syncAmountUi();
    };

    openBtn.addEventListener('click', () => {
      applyDonateLocale();
      if (errorEl) errorEl.hidden = true;
      showModal(dialog, true);
      submitBtn?.focus?.({ preventScroll: true });
    });
    closeBtn?.addEventListener('click', () => showModal(dialog, false));
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) showModal(dialog, false);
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
        if (amountInput) amountInput.value = String(amt);
        if (errorEl) errorEl.hidden = true;
        syncAmountUi();
      });
    }
    amountInput?.addEventListener('input', () => {
      const parsed = validateTableauDonateAmount(amountInput.value);
      if (parsed !== null) selectedAmount = parsed;
      if (errorEl) errorEl.hidden = true;
      syncAmountUi();
    });
    amountInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitBtn?.click();
      }
    });

    submitBtn?.addEventListener('click', async () => {
      const locale = dashLang();
      const c = copyFor();
      const amount = validateTableauDonateAmount(amountInput ? amountInput.value : selectedAmount);
      if (amount === null) {
        if (errorEl) {
          errorEl.textContent = c.errAmount;
          errorEl.hidden = false;
        }
        amountInput?.focus?.();
        return;
      }
      if (errorEl) errorEl.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = c.submitting;

      let checkoutTab = null;
      try {
        checkoutTab = globalThis.open?.('', '_blank') ?? null;
        if (checkoutTab) checkoutTab.opener = null;
      } catch {
        checkoutTab = null;
      }
      const closeCheckoutTab = () => {
        try {
          if (checkoutTab && !checkoutTab.closed) checkoutTab.close?.();
        } catch { /* ignore */ }
      };

      try {
        const response = await fetch('/api/donate/checkout', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amount, frequency, locale }),
        });
        const data = await response.json().catch(() => null);
        if (response.ok && data?.ok && isTrustedTableauStripeUrl(data.url)) {
          if (checkoutTab && !checkoutTab.closed && checkoutTab.location?.replace) {
            checkoutTab.location.replace(data.url);
          } else {
            globalThis.location?.assign?.(data.url);
          }
          showModal(dialog, false);
          return;
        }
        closeCheckoutTab();
        if (errorEl) {
          if (data?.code === 'stripe-not-configured') errorEl.textContent = c.errUnavailable;
          else if (data?.code === 'monthly-tier-unavailable' && Array.isArray(data.availableAmounts)) errorEl.textContent = c.errTier(data.availableAmounts);
          else if (data?.code === 'invalid-amount') errorEl.textContent = c.errAmount;
          else errorEl.textContent = c.errGeneric;
          errorEl.hidden = false;
        }
      } catch {
        closeCheckoutTab();
        if (errorEl) {
          errorEl.textContent = c.errGeneric;
          errorEl.hidden = false;
        }
      } finally {
        submitBtn.disabled = false;
        syncAmountUi();
      }
    });

    globalThis.addEventListener?.('pharmasoins:langchange', applyDonateLocale);
    applyDonateLocale();
  };
}
