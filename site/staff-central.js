// Central staff bootstrap. It runs before the shared staff workspace: it resolves the pharmacy through
// the public directory, requires the staff member to verify the pharmacy key code read from the local
// connector's status page, and only then loads the workspace. Credentials and clinical payloads are
// encrypted to that key; the relay and this page keep no server-side session or PHI.
import { actualKeyId, callRelay, normalizeKeyId } from '/relay/v1/relay-browser.js';
import { LARGE_PAYLOAD_BYTES } from '/relay/v1/envelope.js';

const LOCALES = ['fr', 'en'];
const PIN_PREFIX = 'aipharmagent.staff-key.';
const LANGUAGE_KEY = 'consultation:staff-lang';
const PHARMACY_KEY = 'aipharmagent.staff.pharmacy';
const TOKEN_PREFIX = 'aipharmagent.staff.token.';
const VERIFY_PREFIX = 'aipharmagent.staff.verify.';
const PROD_KEY = (id) => `${PIN_PREFIX}${id}`;

const COPY = {
  fr: {
    keyMismatch: 'La clé publiée ne correspond pas à son empreinte réelle. Ne saisissez rien et contactez la pharmacie.',
    title: 'Connexion du personnel', note: 'Choisissez votre pharmacie, puis vérifiez le code de sécurité affiché sur le connecteur local de la pharmacie.',
    phoneLabel: 'Téléphone de la pharmacie', lookup: 'Trouver', choose: 'Choisir',
    codeLabel: 'Code de sécurité du connecteur local', verify: 'Vérifier et continuer',
    codeNote: 'Ce code se lit dans la page d’état du connecteur de la pharmacie (identité, code de sécurité). Il n’est jamais fourni par la plateforme centrale.',
    wrongCode: 'Le code ne correspond pas à la clé publiée. Ne saisissez pas vos identifiants; vérifiez auprès du connecteur local.',
    changed: 'La vérification a expiré ou la clé a changé. Vérifiez de nouveau le code du connecteur local.',
    rateLimited: 'Trop de tentatives. Attendez quelques minutes avant de réessayer.',
    noMatch: 'Aucune pharmacie participante ne correspond. Vérifiez le numéro.',
    offline: 'Connexion impossible. Réessayez.', back: 'Changer de pharmacie',
  },
  en: {
    keyMismatch: 'The published key does not match its own fingerprint. Enter nothing and contact the pharmacy.',
    title: 'Staff sign-in', note: 'Choose your pharmacy, then verify the security code shown by the pharmacy’s local connector.',
    phoneLabel: 'Pharmacy telephone', lookup: 'Find', choose: 'Choose',
    codeLabel: 'Local connector security code', verify: 'Verify and continue',
    codeNote: 'Read this code on the pharmacy connector status page (identity, security code). The central platform never supplies it.',
    wrongCode: 'The code does not match the published key. Do not enter your credentials; check the local connector.',
    changed: 'The verification expired or the key changed. Verify the connector code again.',
    rateLimited: 'Too many attempts. Wait a few minutes and try again.',
    noMatch: 'No participating pharmacy matches. Check the number.',
    offline: 'Connection failed. Try again.', back: 'Change pharmacy',
  },
  vi: {
    keyMismatch: 'Khóa đã công bố không khớp với dấu vân tay thực. Không nhập gì và hãy liên hệ nhà thuốc.',
    title: 'Đăng nhập nhân viên', note: 'Chọn nhà thuốc, sau đó xác minh mã bảo mật hiển thị trên connector cục bộ của nhà thuốc.',
    phoneLabel: 'Điện thoại nhà thuốc', lookup: 'Tìm', choose: 'Chọn',
    codeLabel: 'Mã bảo mật connector cục bộ', verify: 'Xác minh và tiếp tục',
    codeNote: 'Mã này nằm trên trang trạng thái connector của nhà thuốc. Nền tảng trung tâm không bao giờ cung cấp mã.',
    wrongCode: 'Mã không khớp với khóa đã công bố. Không nhập thông tin đăng nhập; hãy kiểm tra connector cục bộ.',
    changed: 'Khóa của nhà thuốc đã thay đổi. Xác minh mã mới trên connector cục bộ.',
    noMatch: 'Không có nhà thuốc phù hợp. Kiểm tra số.', offline: 'Không kết nối được. Thử lại.', back: 'Đổi nhà thuốc',
  },
  es: {
    keyMismatch: 'La clave publicada no coincide con su propia huella. No introduzca nada y contacte con la farmacia.',
    title: 'Acceso del personal', note: 'Elija su farmacia y verifique el código de seguridad que muestra el conector local.',
    phoneLabel: 'Teléfono de la farmacia', lookup: 'Buscar', choose: 'Elegir',
    codeLabel: 'Código de seguridad del conector local', verify: 'Verificar y continuar',
    codeNote: 'Lea este código en la página de estado del conector de la farmacia. La plataforma central nunca lo proporciona.',
    wrongCode: 'El código no coincide con la clave publicada. No introduzca sus credenciales; revise el conector local.',
    changed: 'La clave de la farmacia cambió. Verifique el nuevo código en el conector local.',
    noMatch: 'Ninguna farmacia coincide. Verifique el número.', offline: 'No se pudo conectar. Inténtelo de nuevo.', back: 'Cambiar de farmacia',
  },
  el: {
    keyMismatch: 'Το δημοσιευμένο κλειδί δεν ταιριάζει με το αποτύπωμά του. Μην εισάγετε τίποτα και επικοινωνήστε με το φαρμακείο.',
    title: 'Σύνδεση προσωπικού', note: 'Επιλέξτε το φαρμακείο και επαληθεύστε τον κωδικό ασφαλείας του τοπικού connector.',
    phoneLabel: 'Τηλέφωνο φαρμακείου', lookup: 'Εύρεση', choose: 'Επιλογή',
    codeLabel: 'Κωδικός ασφαλείας τοπικού connector', verify: 'Επαλήθευση και συνέχεια',
    codeNote: 'Ο κωδικός εμφανίζεται στη σελίδα κατάστασης του connector. Η κεντρική πλατφόρμα δεν τον παρέχει ποτέ.',
    wrongCode: 'Ο κωδικός δεν ταιριάζει με το δημοσιευμένο κλειδί. Μην εισάγετε διαπιστευτήρια· ελέγξτε τον connector.',
    changed: 'Το κλειδί του φαρμακείου άλλαξε. Επαληθεύστε τον νέο κωδικό στον connector.',
    noMatch: 'Κανένα φαρμακείο δεν αντιστοιχεί. Ελέγξτε τον αριθμό.', offline: 'Η σύνδεση απέτυχε. Δοκιμάστε ξανά.', back: 'Αλλαγή φαρμακείου',
  },
  it: {
    keyMismatch: 'La chiave pubblicata non corrisponde alla sua impronta. Non inserire nulla e contatta la farmacia.',
    title: 'Accesso del personale', note: 'Scegli la farmacia e verifica il codice di sicurezza mostrato dal connettore locale.',
    phoneLabel: 'Telefono della farmacia', lookup: 'Cerca', choose: 'Scegli',
    codeLabel: 'Codice di sicurezza del connettore locale', verify: 'Verifica e continua',
    codeNote: 'Leggi il codice nella pagina di stato del connettore. La piattaforma centrale non lo fornisce mai.',
    wrongCode: 'Il codice non corrisponde alla chiave pubblicata. Non inserire le credenziali; controlla il connettore locale.',
    changed: 'La chiave della farmacia è cambiata. Verifica il nuovo codice sul connettore locale.',
    noMatch: 'Nessuna farmacia corrisponde. Controlla il numero.', offline: 'Connessione non riuscita. Riprova.', back: 'Cambia farmacia',
  },
  'zh-Hans': {
    keyMismatch: '已发布的密钥与其真实指纹不符。请勿输入任何内容，并联系药房。',
    title: '员工登录', note: '选择您的药房，然后核对药房本地连接器显示的安全码。',
    phoneLabel: '药房电话', lookup: '查找', choose: '选择',
    codeLabel: '本地连接器安全码', verify: '验证并继续',
    codeNote: '此码显示在药房连接器的状态页面上。中央平台从不提供此码。',
    wrongCode: '安全码与已发布的密钥不匹配。请勿输入凭据；请核对本地连接器。',
    changed: '药房密钥已更改。请在本地连接器上核对新安全码。',
    noMatch: '没有匹配的药房。请核对号码。', offline: '连接失败。请重试。', back: '更换药房',
  },
  'zh-Hant': {
    keyMismatch: '已發佈的金鑰與其真實指紋不符。請勿輸入任何內容，並聯絡藥局。',
    title: '員工登入', note: '選擇您的藥局，然後核對藥局本地連接器顯示的安全碼。',
    phoneLabel: '藥局電話', lookup: '尋找', choose: '選擇',
    codeLabel: '本地連接器安全碼', verify: '驗證並繼續',
    codeNote: '此碼顯示在藥局連接器的狀態頁面。中央平台從不提供此碼。',
    wrongCode: '安全碼與已發佈的金鑰不符。請勿輸入憑證；請核對本地連接器。',
    changed: '藥局金鑰已變更。請在本地連接器核對新安全碼。',
    noMatch: '沒有符合的藥局。請核對號碼。', offline: '連線失敗。請重試。', back: '更換藥局',
  },
};

const state = { locale: 'fr', pharmacy: null, key: null, pin: null, verified: false, token: null, verification: null, actualKeyId: null };

const $ = (id) => document.getElementById(id);
const text = (id, value) => { const node = $(id); if (node) node.textContent = value; };
const show = (id, visible) => $(id)?.classList.toggle('hidden', !visible);

function copy() { return COPY[state.locale] ?? COPY.fr; }

function storageGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function storageSet(key, value) { try { localStorage.setItem(key, value); } catch { /* blocked */ } }
function sessionGet(key) { try { return sessionStorage.getItem(key); } catch { return null; } }
function sessionSet(key, value) { try { sessionStorage.setItem(key, value); } catch { /* blocked */ } }
function sessionDelete(key) { try { sessionStorage.removeItem(key); } catch { /* blocked */ } }

function preferredLocale() {
  const fromUrl = new URLSearchParams(location.search).get('lang');
  if (LOCALES.includes(fromUrl)) return fromUrl;
  const stored = storageGet(LANGUAGE_KEY);
  return LOCALES.includes(stored) ? stored : 'fr';
}

function codeOf(keyId) {
  return String(keyId ?? '').toUpperCase().match(/.{1,4}/g)?.join('-') ?? '';
}

function readVerification(pharmacy) {
  const raw = sessionGet(`${VERIFY_PREFIX}${pharmacy.id}`);
  if (!raw) return null;
  let record;
  try { record = JSON.parse(raw); } catch { return null; }
  if (record.keyId !== pharmacy.key.keyId || !(Date.parse(record.expiresAt) > Date.now())) return null;
  return record;
}

function saveVerification(pharmacy, token, expiresAt) {
  const record = { keyId: pharmacy.key.keyId, token, expiresAt };
  sessionSet(`${VERIFY_PREFIX}${pharmacy.id}`, JSON.stringify(record));
  return record;
}

function applyCopy() {
  document.documentElement.lang = state.locale;
  const c = copy();
  text('gate-title', c.title);
  text('gate-note', c.note);
  text('gate-phone-label', c.phoneLabel);
  text('gate-lookup', c.lookup);
  text('gate-code-label', c.codeLabel);
  text('gate-code-note', c.codeNote);
  text('gate-verify-button', c.verify);
  text('gate-back', c.back);
  $('goto-phone')?.setAttribute('aria-label', c.phoneLabel);
}

function message(value, isError = false) {
  const node = $('gate-message');
  if (!node) return;
  node.textContent = value || '';
  node.classList.toggle('error', Boolean(isError));
}

function readPin(pharmacyId) {
  const raw = storageGet(PROD_KEY(pharmacyId));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function writePin(pharmacyId, keyId) {
  storageSet(PROD_KEY(pharmacyId), JSON.stringify({ keyId, verifiedAt: new Date().toISOString(), mode: 'local-connector' }));
}

async function directoryByPhone(phone) {
  const response = await fetch(`/relay/v1/directory?phone=${encodeURIComponent(phone)}`, { cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw { code: body?.code || 'directory-failed' };
  return body.pharmacies;
}

async function directoryById(id) {
  const response = await fetch(`/relay/v1/directory/${encodeURIComponent(id)}`, { cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw { code: body?.code || 'pharmacy-unavailable' };
  return body.pharmacy;
}

async function selectPharmacy(pharmacy) {
  state.pharmacy = null;
  state.actualKeyId = null;
  state.verification = null;
  state.verified = false;
  let derived;
  try {
    derived = await actualKeyId(pharmacy.key);
  } catch {
    derived = null;
  }
  // The directory label is untrusted. Derive from the JWK the request will be encrypted to and refuse
  // any disagreement before a code or credential can be typed.
  if (!derived || normalizeKeyId(pharmacy.key.keyId) !== derived) {
    show('gate-select', true);
    show('gate-verify', false);
    text('gate-pharmacy-name', `${pharmacy.name} · ${pharmacy.phone}`);
    message(copy().keyMismatch, true);
    return;
  }
  state.pharmacy = { ...pharmacy, key: { ...pharmacy.key, keyId: derived } };
  state.actualKeyId = derived;
  const pin = readPin(pharmacy.id);
  state.pin = pin;
  text('gate-pharmacy-name', `${pharmacy.name} · ${pharmacy.phone}`);
  const verification = readVerification(state.pharmacy);
  state.verification = verification;
  state.verified = Boolean(verification);
  show('gate-select', true);
  show('gate-verify', !verification);
  if (verification) {
    // Already verified with this exact key in this tab session: continue.
    void proceed();
    return;
  }
  message(pin && pin.keyId === derived ? '' : (pin ? copy().changed : ''));
}

async function lookup() {
  const phone = $('gate-phone').value.trim();
  message('');
  try {
    const pharmacies = await directoryByPhone(phone);
    const list = $('gate-pharmacies');
    list.replaceChildren();
    if (!pharmacies.length) {
      message(copy().noMatch, true);
      return;
    }
    for (const pharmacy of pharmacies) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = `${pharmacy.name} — ${pharmacy.phone}`;
      button.addEventListener('click', () => { void selectPharmacy(pharmacy); });
      item.append(button);
      list.append(item);
    }
    show('gate-select', true);
  } catch {
    message(copy().offline, true);
  }
}

async function verifyCode() {
  const pharmacy = state.pharmacy;
  if (!pharmacy || !state.actualKeyId) return;
  message('');
  const entered = normalizeKeyId($('gate-code').value);
  // Local exact comparison against the fingerprint derived from the actual JWK is required: otherwise
  // a substituted-key relay decrypts the code and can answer success. The connector check is defense
  // in depth, not a substitute for authenticating the peer key. Centrally delivered JavaScript remains
  // an acknowledged residual threat.
  if (!entered || entered !== state.actualKeyId) {
    message(copy().wrongCode, true);
    $('gate-code').focus();
    return;
  }
  const button = $('gate-verify-button');
  button.disabled = true;
  try {
    const result = await callRelay({
      origin: location.origin,
      pharmacy,
      operation: 'intake.verifyKey',
      payload: { code: $('gate-code').value },
      expectedKeyId: state.actualKeyId,
    });
    if (!result?.ok) {
      message(result?.code === 'rate-limited' ? copy().offline : copy().wrongCode, true);
      $('gate-code').focus();
      return;
    }
    state.verification = saveVerification(pharmacy, result.keyVerification, result.expiresAt);
    writePin(pharmacy.id, pharmacy.key.keyId);
    state.verified = true;
    state.pin = readPin(pharmacy.id);
    show('gate-verify', false);
    await proceed();
  } catch (error) {
    message(error?.code === 'pharmacy-key-mismatch' ? copy().keyMismatch : copy().offline, true);
  } finally {
    button.disabled = false;
  }
}

async function proceed() {
  if (!state.pharmacy || !state.verified || !state.actualKeyId) return;
  show('central-gate', false);
  storageSet(PHARMACY_KEY, state.pharmacy.id);
  state.token = sessionGet(`${TOKEN_PREFIX}${state.pharmacy.id}`) || null;
  globalThis.__centralStaff = {
    pharmacy: state.pharmacy,
    relayOrigin: location.origin,
    api: centralApi,
    logout: () => {
      state.token = null;
      sessionDelete(`${TOKEN_PREFIX}${state.pharmacy.id}`);
    },
  };
  await import('/relay/v1/central/staff-workspace.js');
}

// ---- shared staff workspace transport (path → encrypted operation) ----
function mapPath(path, method = 'GET') {
  const url = new URL(path, location.origin);
  const p = url.pathname;
  const q = url.searchParams;
  let match;
  if (p === '/api/staff/session') return ['staff.session', {}];
  if (p === '/api/staff/login') return ['staff.login', null];
  if (p === '/api/staff/logout') return ['staff.logout', {}];
  if (p === '/api/staff/backup/status') return ['staff.backup.status', {}];
  if (p === '/api/staff/backup/export') return ['staff.backup.export', {}];
  if (p === '/api/staff/backup/restore') return ['staff.backup.restore', null];
  if (p === '/api/staff/queue') {
    return ['staff.queue', {
      statuses: (q.get('status') || '').split(',').map((value) => value.trim()).filter(Boolean),
      followUp: q.get('followUp') === '1' || q.get('followUp') === 'true',
      kind: q.get('kind') || null,
      q: q.get('q') || '',
    }];
  }
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)$/))) return ['staff.case', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/notes$/))) return ['staff.note', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/complete$/))) return ['staff.complete', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/assist$/))) return ['staff.assist', { id: decodeURIComponent(match[1]) }];
  if (p === '/api/staff/cases') return ['staff.createCase', {}];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/labs$/))) return ['staff.addLab', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/labs\/([^/]+)\/remove$/))) {
    return ['staff.removeLab', { id: decodeURIComponent(match[1]), labId: decodeURIComponent(match[2]) }];
  }
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/review$/))) return ['staff.review', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/follow-ups$/))) return ['staff.createFollowUp', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/book$/))) return ['staff.book', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/invitations$/))) return ['staff.invitation', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/consultations\/([^/]+)\/invitations\/revoke$/))) return ['staff.revokeInvitation', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/staff\/follow-ups\/([^/]+)\/(update|complete|cancel|book)$/))) {
    const op = { update: 'staff.updateFollowUp', complete: 'staff.completeFollowUp', cancel: 'staff.cancelFollowUp', book: 'staff.bookFollowUp' }[match[2]];
    return [op, { id: decodeURIComponent(match[1]) }];
  }
  if (p === '/api/staff/notifications/count') return ['staff.notificationsCount', {}];
  if (p === '/api/staff/notifications') return ['staff.notifications', {}];
  if (p === '/api/staff/notifications/read') return ['staff.notificationsRead', {}];
  if (p === '/api/calendar/staff/blocks') {
    if (method === 'POST') return ['staff.createBlocks', {}];
    return ['staff.blocks', { from: Number(q.get('from')), to: Number(q.get('to')) }];
  }
  if ((match = p.match(/^\/api\/calendar\/staff\/blocks\/([^/]+)\/cancel$/))) return ['staff.cancelBlock', { id: decodeURIComponent(match[1]) }];
  if ((match = p.match(/^\/api\/calendar\/staff\/consultations\/([^/]+)\/move$/))) return ['staff.moveBooking', { id: decodeURIComponent(match[1]) }];
  if (p === '/api/staff/intake/cases') return ['staff.intakeList', {}];
  if ((match = p.match(/^\/api\/staff\/intake\/cases\/([^/]+)\/(extend|revoke|tracking)$/))) {
    const op = { extend: 'staff.intakeExtend', revoke: 'staff.intakeRevoke', tracking: 'staff.intakeTracking' }[match[2]];
    return [op, { id: decodeURIComponent(match[1]) }];
  }
  if (p === '/api/staff/profile') {
    return method === 'POST' ? ['staff.profileUpdate', {}] : ['staff.profile', {}];
  }
  if (p === '/api/staff/analytics') return ['staff.analytics', { day: q.get('day') }];
  if (p === '/api/staff/analytics/export') return ['staff.aggregateExport', {}];
  return null;
}

async function centralApi(path, { method = 'GET', body } = {}) {
  const mapped = mapPath(path, method);
  if (!mapped) return { status: 404, ok: false, code: 'not-found' };
  const [operation, fixed] = mapped;
  let payload = fixed ?? {};
  if (operation === 'staff.login') {
    payload = { ...(body ?? {}), keyVerification: state.verification?.token };
  }
  else if (operation === 'staff.backup.restore') payload = body ?? {};
  else if (body !== undefined && fixed) payload = { ...fixed, ...body };
  else if (body !== undefined) payload = body;
  const publicLogin = operation === 'staff.login';
  if (!publicLogin && state.token) payload = { ...payload, token: state.token };
  let result;
  try {
    result = await callRelay({
      origin: location.origin,
      pharmacy: state.pharmacy,
      operation,
      payload,
      expectedKeyId: state.actualKeyId,
      maxPayloadBytes: operation.startsWith('staff.backup') ? LARGE_PAYLOAD_BYTES : undefined,
      waitMs: operation === 'staff.backup.export' || operation === 'staff.backup.restore' ? 120_000 : 75_000,
    });
  } catch (error) {
    return { status: 0, ok: false, code: error?.code || 'network' };
  }
  if (operation === 'staff.login' && result?.ok && result.token) {
    state.token = result.token;
    sessionSet(`${TOKEN_PREFIX}${state.pharmacy.id}`, result.token);
    const { token, ...safe } = result;
    return { status: 200, ...safe };
  }
  if (operation === 'staff.login' && result?.code === 'key-verification-required') {
    // The verification expired or the key changed: make the staff member go through the gate again.
    state.verification = null;
    sessionDelete(`${VERIFY_PREFIX}${state.pharmacy.id}`);
    show('central-gate', true);
    show('gate-verify', true);
    message(copy().changed, true);
  }
  if (operation === 'staff.logout' || result?.code === 'unauthenticated') {
    state.token = null;
    sessionDelete(`${TOKEN_PREFIX}${state.pharmacy.id}`);
  }
  return { status: result?.ok ? 200 : 400, ...result };
}

// ---- boot ----
// Operator-supplied fiction label for a demonstration relay. Text only; it grants nothing.
async function showDemoNotice() {
  try {
    const response = await fetch('/relay/v1/client-config', { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    const notice = typeof body?.demoNotice === 'string' ? body.demoNotice : '';
    if (!notice) return;
    const node = document.createElement('p');
    node.className = 'demo-notice';
    node.setAttribute('role', 'note');
    node.textContent = notice;
    $('central-gate')?.prepend(node);
  } catch { /* the notice is not a gate; a free deployment simply has none */ }
}

async function boot() {
  state.locale = preferredLocale();
  applyCopy();
  void showDemoNotice();
  $('gate-lookup').addEventListener('click', () => { void lookup(); });
  $('gate-phone').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); void lookup(); }
  });
  $('gate-verify-button').addEventListener('click', () => { void verifyCode(); });
  $('gate-back').addEventListener('click', () => {
    state.pharmacy = null;
    state.actualKeyId = null;
    state.verification = null;
    show('gate-verify', false);
    show('gate-select', false);
    $('gate-phone').focus();
  });
  const fromQuery = new URLSearchParams(location.search).get('pharmacy');
  const remembered = fromQuery || storageGet(PHARMACY_KEY);
  if (remembered) {
    try {
      await selectPharmacy(await directoryById(remembered));
      return;
    } catch {
      message(copy().offline, true);
    }
  }
  show('gate-lookup-row', true);
  $('gate-phone').focus();
}

boot();
