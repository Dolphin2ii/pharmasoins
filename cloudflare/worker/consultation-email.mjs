// Opaque-link email helper for the consultation handoff.
//
// STRICT ZERO-PHI: this module only ever composes a message from a recipient address, a validated
// https link, an opaque case code, an optional pharmacy display name and a locale. It has no
// parameter that can carry a patient name, RAMQ, date of birth, phone, symptoms, medications,
// answers, notes or any other clinical detail, and nothing clinical can reach this function through
// an accidental spread. The email therefore never becomes a second copy of the dossier.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LINK = /^https?:\/\//;
const FALLBACK_FROM = 'PharmaSoins <noreply@pharmasoins.ca>';
const RECEIPT_FROM = 'PharmaSoins <suivi@pharmasoins.ca>';
const CONTACT_FROM = 'PharmaSoins <contact@pharmasoins.ca>';
const ENDPOINT = 'https://api.resend.com/emails';

const COPY = {
  fr: {
    receipt: {
      subject: (code) => `Votre lien sécurisé PharmaSoins — ${code}`,
      lead: (code) => `Votre demande de consultation ${code} est enregistrée.`,
      action: 'Ouvrez le lien sécurisé ci-dessous pour retrouver votre code QR, l’état de votre demande, le résumé de l’intervention et vos suivis :',
    },
    summary: {
      subject: (code) => `Votre résumé de consultation PharmaSoins — ${code}`,
      lead: (code) => `Le résumé de votre consultation ${code} est disponible.`,
      action: 'Ouvrez le lien sécurisé ci-dessous pour consulter l’état de votre demande, le résumé de l’intervention et vos suivis :',
    },
    pharmacy: (name) => `Pharmacie : ${name}`,
    safety: 'Pour une urgence, composez le 911. Pour un avis infirmier, appelez Info-Santé 811, option 1.',
    privacy: 'Ce courriel ne contient aucun renseignement clinique. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.',
    greeting: 'Bonjour,',
  },
  en: {
    receipt: {
      subject: (code) => `Your secure PharmaSoins link — ${code}`,
      lead: (code) => `Your consultation request ${code} has been recorded.`,
      action: 'Open the secure link below to view your QR code, your request status, the intervention summary and your follow-ups:',
    },
    summary: {
      subject: (code) => `Your PharmaSoins consultation summary — ${code}`,
      lead: (code) => `The summary of your consultation ${code} is available.`,
      action: 'Open the secure link below to view your request status, the intervention summary and your follow-ups:',
    },
    pharmacy: (name) => `Pharmacy: ${name}`,
    safety: 'For an emergency, call 911. For nurse advice, call Info-Santé 811, option 1.',
    privacy: 'This email contains no clinical information. If you did not make this request, ignore this message.',
    greeting: 'Hello,',
  },
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function emailConfigured(env) {
  return typeof env?.RESEND_API_KEY === 'string' && env.RESEND_API_KEY.trim().length >= 10;
}

export function emailFrom(env) {
  return typeof env?.RESEND_FROM === 'string' && env.RESEND_FROM.trim() ? env.RESEND_FROM.trim() : FALLBACK_FROM;
}

export function receiptEmailFrom(env) {
  if (typeof env?.RESEND_RECEIPT_FROM === 'string' && env.RESEND_RECEIPT_FROM.trim()) {
    return env.RESEND_RECEIPT_FROM.trim();
  }
  return typeof env?.RESEND_FROM === 'string' && env.RESEND_FROM.trim() ? env.RESEND_FROM.trim() : RECEIPT_FROM;
}

export function contactEmailFrom(env) {
  return typeof env?.RESEND_CONTACT_FROM === 'string' && env.RESEND_CONTACT_FROM.trim()
    ? env.RESEND_CONTACT_FROM.trim() : CONTACT_FROM;
}

function compose({ kind, url, caseCode, pharmacyName, locale }) {
  const copy = COPY[locale === 'en' ? 'en' : 'fr'];
  const chosen = kind === 'summary' ? copy.summary : copy.receipt;
  const subject = chosen.subject(caseCode);
  const lines = [
    copy.greeting,
    '',
    chosen.lead(caseCode),
    chosen.action,
    url,
    ...(pharmacyName ? ['', copy.pharmacy(pharmacyName)] : []),
    '',
    copy.safety,
    copy.privacy,
  ];
  const text = lines.join('\n');
  const html = [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#12212b;max-width:560px">',
    `<p>${escapeHtml(copy.greeting)}</p>`,
    `<p>${escapeHtml(chosen.lead(caseCode))}</p>`,
    `<p>${escapeHtml(chosen.action)}</p>`,
    `<p><a href="${escapeHtml(url)}" style="color:#0b6e6e">${escapeHtml(url)}</a></p>`,
    ...(pharmacyName ? [`<p>${escapeHtml(copy.pharmacy(pharmacyName))}</p>`] : []),
    `<p style="color:#5a6b74">${escapeHtml(copy.safety)}</p>`,
    `<p style="color:#5a6b74;font-size:13px">${escapeHtml(copy.privacy)}</p>`,
    '</div>',
  ].join('');
  return { subject, text, html };
}

/**
 * Send one opaque-link email. Returns a discriminated result and never throws on a provider failure.
 * Accepts only { to, kind, url, caseCode, pharmacyName, locale } — anything else is ignored.
 */
export async function sendOpaqueLinkEmail(env, {
  to, kind = 'receipt', url, caseCode, pharmacyName = null, locale = 'fr',
} = {}, fetchImpl = fetch) {
  if (typeof to !== 'string' || !EMAIL.test(to.trim())) return { ok: false, code: 'email-invalid' };
  if (typeof url !== 'string' || !LINK.test(url)) return { ok: false, code: 'email-invalid' };
  const code = String(caseCode ?? '').trim().slice(0, 64);
  if (!code) return { ok: false, code: 'email-invalid' };
  const recipient = to.trim();
  const pharmacy = typeof pharmacyName === 'string' && pharmacyName.trim() ? pharmacyName.trim().slice(0, 120) : null;
  const { subject, text, html } = compose({ kind, url, caseCode: code, pharmacyName: pharmacy, locale });

  if (!emailConfigured(env)) {
    if (env?.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures') {
      return { ok: true, simulated: true, to: recipient, from: receiptEmailFrom(env), subject, url, caseCode: code };
    }
    return { ok: false, code: 'email-unavailable' };
  }

  let payload = null;
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.RESEND_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from: receiptEmailFrom(env), to: [recipient], subject, text, html }),
    });
    if (!res?.ok) return { ok: false, code: 'email-failed' };
    try { payload = await res.json(); } catch { payload = null; }
  } catch {
    return { ok: false, code: 'email-failed' };
  }
  return { ok: true, simulated: false, id: payload?.id ?? null };
}

const RESET_COPY = {
  fr: {
    subject: 'Réinitialisation de votre mot de passe — PharmaSoins',
    greeting: 'Bonjour,',
    lead: (name) => name
      ? `Une réinitialisation de mot de passe a été demandée pour le compte pharmacie ${name}.`
      : 'Une réinitialisation de mot de passe a été demandée pour votre compte pharmacie PharmaSoins.',
    action: 'Utilisez le lien ci-dessous dans les 30 prochaines minutes pour choisir un nouveau mot de passe :',
    ignore: 'Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer ce courriel : votre mot de passe actuel reste inchangé.',
  },
  en: {
    subject: 'Reset your PharmaSoins password',
    greeting: 'Hello,',
    lead: (name) => name
      ? `A password reset was requested for pharmacy account ${name}.`
      : 'A password reset was requested for your PharmaSoins pharmacy account.',
    action: 'Open the link below within the next 30 minutes to choose a new password:',
    ignore: 'If you did not request this reset, you may ignore this email and your current password will stay unchanged.',
  },
};

export async function sendPasswordResetEmail(env, {
  to, url, pharmacyName = null, locale = 'fr',
} = {}, fetchImpl = fetch) {
  if (typeof to !== 'string' || !EMAIL.test(to.trim())) return { ok: false, code: 'email-invalid' };
  if (typeof url !== 'string' || !LINK.test(url)) return { ok: false, code: 'email-invalid' };
  const recipient = to.trim();
  const pharmacy = typeof pharmacyName === 'string' && pharmacyName.trim() ? pharmacyName.trim().slice(0, 120) : null;
  const copy = RESET_COPY[locale === 'en' ? 'en' : 'fr'];
  const subject = copy.subject;
  const text = [copy.greeting, '', copy.lead(pharmacy), copy.action, url, '', copy.ignore].join('\n');
  const html = [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#12212b;max-width:560px">',
    `<p>${escapeHtml(copy.greeting)}</p>`,
    `<p>${escapeHtml(copy.lead(pharmacy))}</p>`,
    `<p>${escapeHtml(copy.action)}</p>`,
    `<p><a href="${escapeHtml(url)}" style="color:#0b6e6e">Réinitialiser le mot de passe / Reset password</a></p>`,
    `<p style="color:#5a6b74;font-size:13px">${escapeHtml(copy.ignore)}</p>`,
    '</div>',
  ].join('');
  const from = contactEmailFrom(env);

  if (!emailConfigured(env)) {
    if (env?.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures') {
      return { ok: true, simulated: true, to: recipient, from, subject, url };
    }
    return { ok: false, code: 'email-unavailable' };
  }

  let payload = null;
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.RESEND_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [recipient], subject, text, html }),
    });
    if (!res?.ok) return { ok: false, code: 'email-failed' };
    try { payload = await res.json(); } catch { payload = null; }
  } catch {
    return { ok: false, code: 'email-failed' };
  }
  return { ok: true, simulated: false, id: payload?.id ?? null };
}

const SIGNUP_CONFIRM_COPY = {
  fr: {
    subject: 'Confirmez votre compte pharmacie — PharmaSoins',
    greeting: 'Bonjour,',
    lead: (name) => name
      ? `Activez votre espace pharmacie PharmaSoins pour ${name} en confirmant votre adresse courriel :`
      : 'Activez votre espace pharmacie PharmaSoins en confirmant votre adresse courriel :',
    cta: 'Confirmer mon courriel et ouvrir le tableau de bord',
    ignore: 'Ce lien est valide 24 heures. Si vous n’avez pas demandé d’inscription, ignorez ce message.',
  },
  en: {
    subject: 'Confirm your PharmaSoins pharmacy account',
    greeting: 'Hello,',
    lead: (name) => name
      ? `Activate your PharmaSoins workspace for ${name} by confirming your email address:`
      : 'Activate your PharmaSoins workspace by confirming your email address:',
    cta: 'Confirm email and open dashboard',
    ignore: 'This link expires in 24 hours. If you did not sign up, ignore this message.',
  },
};

export async function sendSignupConfirmationEmail(env, {
  to, url, pharmacyName = null, locale = 'fr',
} = {}, fetchImpl = fetch) {
  if (typeof to !== 'string' || !EMAIL.test(to.trim())) return { ok: false, code: 'email-invalid' };
  if (typeof url !== 'string' || !LINK.test(url)) return { ok: false, code: 'email-invalid' };
  const recipient = to.trim();
  const pharmacy = typeof pharmacyName === 'string' && pharmacyName.trim() ? pharmacyName.trim().slice(0, 120) : null;
  const copy = SIGNUP_CONFIRM_COPY[locale === 'en' ? 'en' : 'fr'];
  const subject = copy.subject;
  const text = [copy.greeting, '', copy.lead(pharmacy), url, '', copy.ignore].join('\n');
  const html = [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#12212b;max-width:560px">',
    `<p>${escapeHtml(copy.greeting)}</p>`,
    `<p>${escapeHtml(copy.lead(pharmacy))}</p>`,
    `<p><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#0b6e6e;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(copy.cta)}</a></p>`,
    `<p style="color:#5a6b74;font-size:13px">${escapeHtml(copy.ignore)}</p>`,
    '</div>',
  ].join('');
  const from = contactEmailFrom(env);

  if (!emailConfigured(env)) {
    if (env?.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures') {
      return { ok: true, simulated: true, to: recipient, from, subject, url };
    }
    return { ok: false, code: 'email-unavailable' };
  }

  let payload = null;
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.RESEND_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [recipient], subject, text, html }),
    });
    if (!res?.ok) return { ok: false, code: 'email-failed' };
    try { payload = await res.json(); } catch { payload = null; }
  } catch {
    return { ok: false, code: 'email-failed' };
  }
  return { ok: true, simulated: false, id: payload?.id ?? null };
}

const DIRECT_LINK_COPY = {
  fr: {
    subject: (name) => (name ? `Votre formulaire de consultation — ${name}` : 'Votre formulaire de consultation — PharmaSoins'),
    greeting: 'Bonjour,',
    lead: (name) => (name
      ? `La pharmacie ${name} vous invite à remplir votre demande de consultation sécurisée avant votre visite :`
      : 'Veuillez remplir votre demande de consultation sécurisée PharmaSoins avant votre visite :'),
    cta: 'Remplir le formulaire sécurisé',
    safety: 'Pour une urgence, composez le 911. Pour un avis infirmier, appelez Info-Santé 811, option 1.',
    privacy: 'Ce courriel ne contient aucun renseignement clinique. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.',
  },
  en: {
    subject: (name) => (name ? `Your consultation form — ${name}` : 'Your PharmaSoins consultation form'),
    greeting: 'Hello,',
    lead: (name) => (name
      ? `${name} invites you to complete your secure consultation request before your visit:`
      : 'Please complete your secure PharmaSoins consultation request before your visit:'),
    cta: 'Open secure consultation form',
    safety: 'For an emergency, call 911. For nurse advice, call Info-Santé 811, option 1.',
    privacy: 'This email contains no clinical information. If you did not request this link, ignore this message.',
  },
};

/**
 * Send one zero-PHI direct intake link email via Resend.
 * Accepts only { to, url, pharmacyName, locale } — ignores all other properties.
 */
export async function sendDirectLinkEmail(env, {
  to, url, pharmacyName = null, locale = 'fr',
} = {}, fetchImpl = fetch) {
  if (typeof to !== 'string' || !EMAIL.test(to.trim())) return { ok: false, code: 'email-invalid' };
  if (typeof url !== 'string' || !LINK.test(url.trim())) return { ok: false, code: 'url-invalid' };
  const recipient = to.trim();
  const cleanUrl = url.trim();
  const pharmacy = typeof pharmacyName === 'string' && pharmacyName.trim() ? pharmacyName.trim().slice(0, 120) : null;
  const copy = DIRECT_LINK_COPY[locale === 'en' ? 'en' : 'fr'];
  const subject = copy.subject(pharmacy);
  const text = [
    copy.greeting,
    '',
    copy.lead(pharmacy),
    cleanUrl,
    '',
    copy.safety,
    copy.privacy,
  ].join('\n');
  const html = [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#12212b;max-width:560px">',
    `<p>${escapeHtml(copy.greeting)}</p>`,
    `<p>${escapeHtml(copy.lead(pharmacy))}</p>`,
    `<p><a href="${escapeHtml(cleanUrl)}" style="display:inline-block;padding:10px 16px;background:#0b6e6e;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(copy.cta)}</a></p>`,
    `<p style="font-size:13px;word-break:break-all"><a href="${escapeHtml(cleanUrl)}" style="color:#0b6e6e">${escapeHtml(cleanUrl)}</a></p>`,
    `<p style="color:#5a6b74">${escapeHtml(copy.safety)}</p>`,
    `<p style="color:#5a6b74;font-size:13px">${escapeHtml(copy.privacy)}</p>`,
    '</div>',
  ].join('');
  const from = emailFrom(env);

  if (!emailConfigured(env)) {
    if (env?.CONSULTATION_PHARMACY_MODE === 'isolated-fixtures') {
      return { ok: true, simulated: true, provider: 'resend', to: recipient, from, subject, url: cleanUrl };
    }
    return { ok: false, code: 'email-unavailable' };
  }

  let payload = null;
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + env.RESEND_API_KEY.trim(),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [recipient], subject, text, html }),
    });
    if (!res?.ok) return { ok: false, code: 'email-failed' };
    try { payload = await res.json(); } catch { payload = null; }
  } catch {
    return { ok: false, code: 'email-failed' };
  }
  return { ok: true, simulated: false, provider: 'resend', id: payload?.id ?? null };
}
