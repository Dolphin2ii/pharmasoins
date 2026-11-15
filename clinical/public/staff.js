import { CATALOG } from '/collecte/i18n.js';
import {
  api, byId, clear, message, node, randomId, show, store, text,
} from '/collecte/collecte-client.js';

let lang = store.get('collecte:staff-lang') === 'en' ? 'en' : 'fr';
let csrf = '';
let patient = null;
let state = null;
let candidateId = null;
let lastInvitationId = null;
let selectedSession = null;
let detail = null;
let timer = null;
let busy = false;
let logoutBusy = false;
let authBusy = false;
let authEpoch = 0;
let contextEpoch = 0;

const labels = {
  fr: {
    name: 'Nom', dob: 'Date de naissance', ramq: 'RAMQ', id: 'Identifiant interne',
    attribution: 'Attribution', none: 'Non renseigné', created: 'Créé', confirmHint: 'Confirmez explicitement ce profil; aucune fusion automatique.',
    expires: 'Expire', invitations: 'Invitations', sessions: 'Sessions', noInvitations: 'Aucune invitation.',
    revoke: 'Révoquer', open: 'Voir les réponses', openState: 'Ouverte', mismatch: 'Signalements d’identité',
    graph: 'Aucune écriture patient dans le graphe de connaissances. Loi 25 : non certifiée.', loi: '',
  },
  en: {
    name: 'Name', dob: 'Date of birth', ramq: 'RAMQ', id: 'Internal id',
    attribution: 'Attribution', none: 'Not provided', created: 'Created', confirmHint: 'Confirm this profile explicitly; no automatic merge.',
    expires: 'Expires', invitations: 'Invitations', sessions: 'Sessions', noInvitations: 'No invitation.',
    revoke: 'Revoke', open: 'View answers', openState: 'Open', mismatch: 'Identity reports',
    graph: 'No patient write to the knowledge graph. Loi 25: not certified.', loi: '',
  },
};

const staff = () => CATALOG[lang].staff ?? CATALOG.en.staff;
const tr = () => labels[lang] ?? labels.en;
const when = (value) => {
  if (!value) return tr().none;
  try { return new Intl.DateTimeFormat(lang === 'en' ? 'en-CA' : 'fr-CA', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)); }
  catch { return value; }
};

// Every profile/context change invalidates late responses from the previous profile.
function resetContext() {
  contextEpoch += 1;
  patient = null;
  state = null;
  candidateId = null;
  selectedSession = null;
  detail = null;
  store.remove('collecte:patient');
  show(byId('patient-selected'), false);
  show(byId('invitation-panel'), false);
  show(byId('sessions-panel'), false);
  show(byId('session-detail'), false);
  show(byId('confirm-patient'), false);
  for (const id of ['invitation-list', 'session-list', 'answer-rows', 'annotation-list']) clear(byId(id));
  const link = byId('open-display');
  if (link) { link.classList.add('hidden'); link.setAttribute('href', '/collecte/display'); }
  const note = byId('annotation-note');
  if (note) note.value = '';
  sessionActionsEnabled();
  message('patient-message', '');
  message('invitation-message', '');
  message('annotation-message', '');
  return contextEpoch;
}

function applyLanguage() {
  document.documentElement.lang = lang;
  const s = staff();
  text('banner', CATALOG[lang].banner);
  text('page-title', s.workspaceTitle);
  text('test-mode', s.testMode);
  text('login-heading', s.signIn);
  text('username-label', s.username);
  text('password-label', s.password);
  text('login-submit', s.signIn);
  text('auth-note', s.authNote);
  text('patient-heading', s.patient);
  text('ramq-label', s.ramq);
  text('name-label', s.name);
  text('dob-label', s.dob);
  text('search-patient', s.search);
  text('create-patient', s.create);
  text('confirm-patient', s.confirm);
  text('selected-heading', s.selected);
  text('invitation-heading', s.invitation);
  text('create-invitation', s.createInvitation);
  text('open-display', s.openDisplay);
  text('display-hint', s.displayHint);
  text('sessions-heading', s.sessions);
  text('session-detail-heading', s.sessionDetail);
  text('answers-heading', s.answers);
  text('narrative-label', `${s.narrative} :`);
  text('narrative-note', CATALOG[lang].patient.narrativeUnavailable);
  text('annotations-heading', s.annotations);
  text('annotation-label', s.addAnnotation);
  text('annotation-submit', s.addAnnotation);
  text('end-session', s.closeSession);
  text('limits-heading', s.limits);
  text('limit-storage', s.storage);
  text('limit-messaging', s.messaging);
  text('limit-translation', s.translation);
  text('limit-privacy', s.privacy);
  text('limit-graph', tr().graph);
  text('logout', s.signOut);
  for (const button of document.querySelectorAll('#lang-switch button')) {
    button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
  }
  if (state) renderState();
  if (patient) renderPatient();
  if (detail) renderDetail();
}

function errorText(code) {
  const s = staff();
  switch (code) {
    case 'invalid-name': case 'invalid-ramq': case 'invalid-date-of-birth': case 'invalid-input': return s.invalid;
    case 'identity-conflict': return s.identityConflict;
    case 'ambiguous-identity': return s.ambiguous;
    case 'patient-not-found': return s.notFound;
    case 'confirmation-required': return s.candidate;
    case 'rate-limited': return s.rateLimited;
    case 'network': return s.network;
    case 'already-submitted': return s.alreadySubmitted;
    case 'revision-conflict': return s.conflictNotice;
    case 'invalid-credentials': return s.wrongCredentials;
    case 'busy': return s.network;
    case 'unauthenticated': return s.sessionExpired;
    case 'origin-refused': case 'csrf-refused': return s.network;
    default: return s.saveError;
  }
}

function patientBody() {
  const body = {};
  const ramq = byId('ramq').value.trim();
  const name = byId('fullname').value.trim();
  const dob = byId('dob').value;
  if (ramq) body.ramq = ramq;
  if (name) body.name = name;
  if (dob) body.dateOfBirth = dob;
  return body;
}

function renderPatient() {
  const list = byId('patient-details');
  clear(list);
  if (!patient) return show(byId('patient-selected'), false);
  show(byId('patient-selected'), true);
  const rows = [
    [tr().name, patient.displayName], [tr().dob, patient.dateOfBirth || tr().none],
    [tr().ramq, patient.ramq || tr().none], [tr().id, patient.id], [tr().attribution, patient.attribution],
  ];
  for (const [label, value] of rows) {
    const dt = node('dt', 'small muted', label);
    const dd = node('dd', '', value);
    list.append(dt, dd);
  }
}

function stateLabel(value) {
  const s = staff();
  return ({ pending: s.pending, redeemed: s.redeemedState, expired: s.expiredState, revoked: s.revokedState, open: tr().openState, ended: s.endedState, submitted: s.submittedState, draft: s.draft })[value] ?? value;
}

function renderState() {
  const s = staff();
  if (!state) return;
  const invitations = byId('invitation-list');
  const sessions = byId('session-list');
  clear(invitations);
  clear(sessions);
  if (!state.invitations.length) invitations.append(node('li', 'small muted', tr().noInvitations));
  for (const invitation of [...state.invitations].reverse()) {
    const item = node('li');
    item.append(node('span', `badge ${invitation.state}`, stateLabel(invitation.state)));
    item.append(node('p', 'small', `${tr().expires} ${when(invitation.expiresAt)} · ${invitation.id}`));
    if (invitation.state === 'pending') {
      const revoke = node('button', 'secondary', tr().revoke);
      revoke.type = 'button';
      revoke.addEventListener('click', () => revokeInvitation(invitation.id));
      item.append(revoke);
    }
    if (invitation.sessionId) {
      const open = node('button', 'secondary', tr().open);
      open.type = 'button';
      open.addEventListener('click', () => openSession(invitation.sessionId));
      item.append(open);
    }
    invitations.append(item);
  }
  if (!state.sessions.length) sessions.append(node('li', 'small muted', s.noSessions));
  for (const session of [...state.sessions].reverse()) {
    const item = node('li');
    item.append(node('span', `badge ${session.state}`, stateLabel(session.state)));
    item.append(node('p', 'small', `${when(session.createdAt)} · ${tr().expires} ${when(session.expiresAt)}`));
    const open = node('button', 'secondary', tr().open);
    open.type = 'button';
    open.dataset.sessionId = session.id;
    open.addEventListener('click', () => openSession(session.id));
    item.append(open);
    sessions.append(item);
  }
}

function sessionActionsEnabled() {
  const loaded = Boolean(detail && detail.session.id === selectedSession);
  const submit = byId('annotation-submit');
  const end = byId('end-session');
  if (submit) submit.disabled = !loaded;
  if (end) end.disabled = !loaded;
  return loaded;
}

function renderDetail() {
  if (!detail || detail.session.id !== selectedSession) {
    show(byId('session-detail'), false);
    sessionActionsEnabled();
    return;
  }
  show(byId('session-detail'), true);
  const s = staff();
  const form = detail.form;
  text('session-status', `${stateLabel(detail.session.state)} · ${stateLabel(form.status)} · révision ${form.revision} · ${when(form.updatedAt)}`);
  const rows = byId('answer-rows');
  clear(rows);
  const questions = detail.definition?.questions ?? [];
  for (const question of questions) {
    if (question.followupOf && form.answers[question.followupOf] !== question.when) continue;
    const tr1 = node('tr');
    const code = form.answers[question.id];
    const answer = code === undefined ? s.unanswered
      : CATALOG[lang].patient.states[code] ?? CATALOG[lang].questions[question.id]?.options?.[code] ?? code;
    tr1.append(node('th', '', CATALOG[lang].questions[question.id]?.question ?? question.id), node('td', '', answer));
    rows.append(tr1);
  }
  text('narrative-text', form.narrative || s.noNarrative);
  const annotations = byId('annotation-list');
  clear(annotations);
  if (!detail.annotations.length) annotations.append(node('li', 'small muted', s.noAnnotations));
  for (const annotation of detail.annotations) {
    const item = node('li', 'small');
    item.append(node('strong', '', `${annotation.author} · ${when(annotation.createdAt)}`));
    item.append(node('p', '', annotation.note));
    annotations.append(item);
  }
  const mismatches = detail.mismatches ?? [];
  if (mismatches.length) {
    const item = node('li', 'small');
    item.append(node('strong', '', tr().mismatch));
    for (const mismatch of mismatches) item.append(node('p', '', mismatch.note));
    annotations.append(item);
  }
  const loaded = sessionActionsEnabled();
  show(byId('end-session'), loaded && detail.session.state === 'open');
}

async function enterWorkspace(info) {
  csrf = info.csrf;
  const saved = store.get('collecte:patient');
  const epoch = resetContext();
  show(byId('login-panel'), false);
  show(byId('workspace'), true);
  text('pharmacy-name', `${info.pharmacy.name} · ${info.pharmacy.id}`);
  if (saved && /^[0-9a-f-]{36}$/i.test(saved)) {
    const result = await api(`/collecte/api/patients/${encodeURIComponent(saved)}/state`);
    if (epoch !== contextEpoch) return;
    if (result.ok) {
      patient = result.patient;
      state = result;
      store.set('collecte:patient', patient.id);
      show(byId('invitation-panel'), true);
      show(byId('sessions-panel'), true);
      renderPatient();
      renderState();
    }
  }
  if (!timer) timer = setInterval(poll, 4000);
}

async function poll() {
  if (document.visibilityState !== 'visible' || !patient || busy) return;
  const epoch = contextEpoch;
  const pid = patient.id;
  const result = await api(`/collecte/api/patients/${encodeURIComponent(pid)}/state`);
  if (epoch !== contextEpoch || patient?.id !== pid) return;
  if (result.ok) { state = result; renderState(); }
  if (selectedSession) {
    const sid = selectedSession;
    const detailResult = await api(`/collecte/api/sessions/${encodeURIComponent(sid)}`);
    if (epoch !== contextEpoch || selectedSession !== sid) return;
    if (detailResult.ok) { detail = detailResult; renderDetail(); }
  }
}

async function resolve(createConfirmed, confirmPatientId) {
  const epoch = resetContext();
  const body = patientBody();
  if (createConfirmed) body.createConfirmed = true;
  if (confirmPatientId) body.confirmPatientId = confirmPatientId;
  const result = await api('/collecte/api/patients/resolve', { method: 'POST', body, csrf });
  if (epoch !== contextEpoch) return;
  if (result.ok && result.patient) {
    patient = result.patient;
    state = null;
    candidateId = null;
    store.set('collecte:patient', patient.id);
    show(byId('confirm-patient'), false);
    show(byId('invitation-panel'), true);
    show(byId('sessions-panel'), true);
    renderPatient();
    message('patient-message', result.status === 'created' ? staff().created : staff().matched);
    const stateResult = await api(`/collecte/api/patients/${encodeURIComponent(patient.id)}/state`);
    if (epoch !== contextEpoch || patient?.id !== result.patient.id) return;
    if (stateResult.ok) { state = stateResult; renderState(); }
    return;
  }
  if (result.code === 'confirmation-required' && result.candidate?.patientId) {
    candidateId = result.candidate.patientId;
    show(byId('confirm-patient'), true);
    message('patient-message', `${staff().candidate} ${tr().confirmHint}`, true);
    return;
  }
  show(byId('confirm-patient'), false);
  message('patient-message', result.code === 'confirmation-required' ? staff().notFound : errorText(result.code), true);
}

async function issueInvitation() {
  if (!patient || busy) return;
  const epoch = contextEpoch;
  const pid = patient.id;
  busy = true;
  const result = await api('/collecte/api/invitations', { method: 'POST', body: { patientId: pid }, csrf });
  busy = false;
  if (epoch !== contextEpoch || patient?.id !== pid) return;
  if (!result.ok) return message('invitation-message', errorText(result.code), true);
  lastInvitationId = result.invitation.id;
  store.set(`collecte:token:${result.invitation.id}`, result.token);
  const link = byId('open-display');
  link.href = `/collecte/display?invitation=${encodeURIComponent(result.invitation.id)}`;
  show(link, true);
  message('invitation-message', staff().displayHint);
  const stateResult = await api(`/collecte/api/patients/${encodeURIComponent(pid)}/state`);
  if (epoch !== contextEpoch || patient?.id !== pid) return;
  if (stateResult.ok) { state = stateResult; renderState(); }
}

async function revokeInvitation(invitationId) {
  const epoch = contextEpoch;
  const pid = patient?.id;
  const result = await api('/collecte/api/invitations/revoke', { method: 'POST', body: { invitationId }, csrf });
  if (epoch !== contextEpoch || patient?.id !== pid) return;
  if (!result.ok) message('invitation-message', errorText(result.code), true);
  else message('invitation-message', staff().revokedNotice);
  if (pid) {
    const stateResult = await api(`/collecte/api/patients/${encodeURIComponent(pid)}/state`);
    if (epoch !== contextEpoch || patient?.id !== pid) return;
    if (stateResult.ok) { state = stateResult; renderState(); }
  }
}

async function openSession(sessionId, { keepNote = false } = {}) {
  const epoch = contextEpoch;
  const switched = sessionId !== selectedSession;
  selectedSession = sessionId;
  detail = null;
  if (!keepNote && switched) {
    const note = byId('annotation-note');
    if (note) note.value = '';
  }
  show(byId('session-detail'), false);
  clear(byId('answer-rows'));
  clear(byId('annotation-list'));
  sessionActionsEnabled();
  message('annotation-message', staff().loadingSession);
  const result = await api(`/collecte/api/sessions/${encodeURIComponent(sessionId)}`);
  if (epoch !== contextEpoch || selectedSession !== sessionId) return;
  if (!result.ok) {
    detail = null;
    sessionActionsEnabled();
    return message('annotation-message', errorText(result.code), true);
  }
  detail = result;
  message('annotation-message', '');
  renderDetail();
}

async function addAnnotation(event) {
  event.preventDefault();
  const sessionId = detail?.session.id;
  if (!sessionId || sessionId !== selectedSession) return;
  const epoch = contextEpoch;
  const note = byId('annotation-note').value.trim();
  if (!note) return;
  const result = await api(`/collecte/api/sessions/${encodeURIComponent(sessionId)}/annotations`, { method: 'POST', body: { note }, csrf });
  if (epoch !== contextEpoch || selectedSession !== sessionId || detail?.session.id !== sessionId) return;
  if (!result.ok) return message('annotation-message', errorText(result.code), true);
  const noteElement = byId('annotation-note');
  if (noteElement && noteElement.value === note) noteElement.value = '';
  await openSession(sessionId, { keepNote: true });
  if (epoch === contextEpoch && selectedSession === sessionId && detail?.session.id === sessionId) {
    message('annotation-message', staff().annotationSaved);
  }
}

async function endSession() {
  const sessionId = detail?.session.id;
  if (!sessionId || sessionId !== selectedSession) return;
  const epoch = contextEpoch;
  const result = await api(`/collecte/api/sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST', body: {}, csrf });
  if (epoch !== contextEpoch || selectedSession !== sessionId || detail?.session.id !== sessionId) return;
  if (!result.ok) return message('annotation-message', errorText(result.code), true);
  await openSession(sessionId);
  if (epoch === contextEpoch && selectedSession === sessionId && detail?.session.id === sessionId) {
    message('annotation-message', staff().endedState);
  }
}

function setAuthBusy(busy) {
  authBusy = busy;
  for (const id of ['login-submit', 'logout']) {
    const element = byId(id);
    if (element) element.disabled = busy;
  }
}

// Auth transitions are serialized in one client-side chain. A delayed login/logout response cannot
// install or clear a cookie after another auth transition has started; the epoch is a second guard.
async function logout() {
  if (authBusy || logoutBusy) return;
  const epoch = ++authEpoch;
  setAuthBusy(true);
  logoutBusy = true;
  message('logout-message', '');
  const result = await api('/collecte/api/logout', { method: 'POST', body: {}, csrf });
  logoutBusy = false;
  if (epoch !== authEpoch) return;
  setAuthBusy(false);
  if (!result.ok && result.code !== 'unauthenticated') {
    message('logout-message', staff().logoutFailed, true);
    return;
  }
  // A 401 confirms the session is already invalid; a network/error result keeps the workspace.
  csrf = '';
  resetContext();
  for (const key of Object.keys(sessionStorage)) {
    if (key === 'collecte:patient' || key === 'collecte:session' || key === 'collecte:submission'
      || key === 'collecte:pending-submit' || key.startsWith('collecte:token:')) store.remove(key);
  }
  show(byId('workspace'), false);
  show(byId('login-panel'), true);
  show(byId('logout-message'), false);
  if (timer) { clearInterval(timer); timer = null; }
}

function bind() {
  for (const button of document.querySelectorAll('#lang-switch button')) {
    button.addEventListener('click', () => {
      lang = button.dataset.lang === 'en' ? 'en' : 'fr';
      store.set('collecte:staff-lang', lang);
      applyLanguage();
    });
  }
  byId('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (authBusy) return;
    const epoch = ++authEpoch;
    setAuthBusy(true);
    message('login-error', '');
    const result = await api('/collecte/api/login', {
      method: 'POST', body: { username: byId('username').value, password: byId('password').value },
    });
    if (epoch !== authEpoch) { setAuthBusy(false); return; }
    if (!result.ok) {
      setAuthBusy(false);
      return message('login-error', errorText(result.code), true);
    }
    // Confirm the cookie that the browser actually kept before showing the workspace.
    const confirmed = await api('/collecte/api/session');
    if (epoch !== authEpoch || !confirmed.ok) {
      setAuthBusy(false);
      return message('login-error', errorText('unauthenticated'), true);
    }
    await enterWorkspace(confirmed);
    setAuthBusy(false);
  });
  byId('patient-form').addEventListener('submit', (event) => { event.preventDefault(); resolve(false, null); });
  byId('create-patient').addEventListener('click', () => resolve(true, null));
  byId('confirm-patient').addEventListener('click', () => resolve(false, candidateId));
  byId('create-invitation').addEventListener('click', issueInvitation);
  byId('annotation-form').addEventListener('submit', addAnnotation);
  byId('end-session').addEventListener('click', endSession);
  byId('logout').addEventListener('click', logout);
}

async function boot() {
  bind();
  applyLanguage();
  const epoch = ++authEpoch;
  setAuthBusy(true);
  const info = await api('/collecte/api/session');
  if (epoch !== authEpoch) return;
  if (info.ok) await enterWorkspace(info);
  else show(byId('login-panel'), true);
  setAuthBusy(false);
}

boot();
