// Accountless public intake and read-only tracking, served by the central relay origin. The page
// encrypts every request to one pharmacy's published key; the relay only forwards opaque envelopes.
// The fingerprint is derived locally from the actual JWK and an independently obtained code must match
// it before anything is sent; a changed key requires verification again. No unverified default.
import { sealRequest, openResponse } from '/relay/v1/envelope.js';
import { actualKeyId, normalizeKeyId } from '/relay/v1/relay-browser.js';
import { buildCallbackIcs, googleCalendarUrl } from '/relay/v1/ics.js';

const $ = (id) => document.getElementById(id);
const PUBLIC_OPERATIONS = new Set(['intake.verifyKey', 'intake.create', 'intake.load', 'intake.save', 'intake.submit', 'tracking.status']);
const LOCALES = ['fr', 'en', 'vi', 'zh-Hans', 'zh-Hant', 'es', 'el', 'it'];
const TRACKING_KEY = 'aipharmagent.tracking';
const PIN_PREFIX = 'aipharmagent.key.';
const VERIFY_PREFIX = 'aipharmagent.intake.verify.';

// Generic, non-clinical UI strings needed before any pharmacy is selected. All clinical and safety
// wording arrives inside the encrypted definition.
const STATIC = {
  fr: {
    keyMismatch: 'La clé publiée ne correspond pas à son empreinte réelle. N’envoyez rien et appelez la pharmacie à son numéro habituel.', keyCodeLabel: 'Empreinte affichée par cette page', keyCompareSummary: 'Afficher l’empreinte pour la comparer', keyVerifyNote: 'Appelez la pharmacie à son numéro habituel. Elle vous lira le code de sécurité de son connecteur local. Saisissez ce code : aucun formulaire ne peut être créé avant cette vérification. Un code affiché par cette page ne prouve rien à lui seul.', keyInputLabel: 'Code de sécurité fourni par la pharmacie', keyVerifyButton: 'Vérifier avec la pharmacie', keyVerifiedOk: 'Clé vérifiée avec la pharmacie.', keyInvalid: 'Ce code ne correspond pas. Rappelez la pharmacie ; sans code confirmé, ne poursuivez pas.', keyRequired: 'Vérifiez la clé avec la pharmacie avant de continuer.', keySyntheticLabel: 'Mode synthétique non sécurisé — tests locaux seulement', keySyntheticNote: 'Option réservée aux tests sur boucle locale. Elle n’existe pas en production et n’offre aucune protection contre la plateforme centrale.', keyChangedVerified: 'La clé de la pharmacie a changé. Vérifiez le nouveau code auprès de la pharmacie avant de continuer.',    formExpiry: 'Formulaire valide jusqu’à', languageLocked: 'La langue ne peut pas être changée pendant que ce formulaire est ouvert.',
    language: 'Langue', title: 'Demander une consultation',
    intro: 'Trouvez votre pharmacie par son numéro de téléphone, puis remplissez le formulaire. Aucun compte n’est requis.',
    phoneLabel: 'Numéro de téléphone de la pharmacie', lookup: 'Trouver la pharmacie', lookingUp: 'Recherche…',
    noMatch: 'Aucune pharmacie participante ne correspond à ce numéro. Vérifiez le numéro ou appelez directement votre pharmacie.',
    choose: 'Confirmez votre pharmacie', confirmPharmacy: 'Continuer avec cette pharmacie',
    changePharmacy: 'Changer de pharmacie', required: 'Ce champ est requis.',
    saveError: 'Enregistrement impossible. Réessayez.', offline: 'Connexion interrompue. Réessayez.',
    keyChanged: 'Le code de sécurité de la pharmacie a changé. N’envoyez rien avant de l’avoir vérifié par téléphone.',
    expiredRestart: 'Nouveau formulaire avec mes réponses',
    trackingNotFound: 'Lien de suivi invalide. Appelez la pharmacie.', retry: 'Réessayer',
    errorGeneric: 'Une erreur est survenue. Réessayez.', busy: 'La pharmacie est momentanément occupée. Réessayez plus tard.',
  },
  en: {
    keyMismatch: 'The published key does not match its own fingerprint. Send nothing and call the pharmacy at its usual number.', keyCodeLabel: 'Fingerprint shown by this page', keyCompareSummary: 'Show the fingerprint to compare', keyVerifyNote: 'Call the pharmacy at its usual number. They will read you the security code from their local connector. Enter that code: no form can be created before this verification. A code shown by this page proves nothing on its own.', keyInputLabel: 'Security code supplied by the pharmacy', keyVerifyButton: 'Verify with the pharmacy', keyVerifiedOk: 'Key verified with the pharmacy.', keyInvalid: 'That code does not match. Call the pharmacy again; do not continue without a confirmed code.', keyRequired: 'Verify the key with the pharmacy before continuing.', keySyntheticLabel: 'Unsafe synthetic mode — local tests only', keySyntheticNote: 'Reserved for loopback tests. It does not exist in production and gives no protection against the central platform.', keyChangedVerified: 'The pharmacy key changed. Verify the new code with the pharmacy before continuing.',    formExpiry: 'Form valid until', languageLocked: 'The language cannot be changed while this form is open.',
    language: 'Language', title: 'Ask for a consultation',
    intro: 'Find your pharmacy by its telephone number, then fill in the form. No account is required.',
    phoneLabel: 'Pharmacy telephone number', lookup: 'Find the pharmacy', lookingUp: 'Searching…',
    noMatch: 'No participating pharmacy matches this number. Check the number or call your pharmacy directly.',
    choose: 'Confirm your pharmacy', confirmPharmacy: 'Continue with this pharmacy',
    changePharmacy: 'Change pharmacy', required: 'This field is required.',
    saveError: 'Could not save. Try again.', offline: 'Connection interrupted. Try again.',
    keyChanged: 'The pharmacy security code changed. Do not send anything before checking it by telephone.',
    expiredRestart: 'New form with my answers',
    trackingNotFound: 'Tracking link invalid. Call the pharmacy.', retry: 'Try again',
    errorGeneric: 'Something went wrong. Try again.', busy: 'The pharmacy is momentarily busy. Try again later.',
  },
  vi: {
    keyMismatch: 'Khóa đã công bố không khớp với dấu vân tay thực của nó. Không gửi gì và hãy gọi nhà thuốc theo số thường dùng.', keyCodeLabel: 'Dấu vân tay hiển thị trên trang này', keyCompareSummary: 'Hiện dấu vân tay để so sánh', keyVerifyNote: 'Gọi nhà thuốc theo số thông thường. Nhà thuốc sẽ đọc mã bảo mật từ connector cục bộ. Nhập mã đó: không biểu mẫu nào được tạo trước khi xác minh. Mã do trang này hiển thị không tự chứng minh điều gì.', keyInputLabel: 'Mã bảo mật do nhà thuốc cung cấp', keyVerifyButton: 'Xác minh với nhà thuốc', keyVerifiedOk: 'Đã xác minh khóa với nhà thuốc.', keyInvalid: 'Mã không khớp. Hãy gọi lại nhà thuốc; không tiếp tục nếu chưa có mã xác nhận.', keyRequired: 'Xác minh khóa với nhà thuốc trước khi tiếp tục.', keySyntheticLabel: 'Chế độ tổng hợp không an toàn — chỉ kiểm thử cục bộ', keySyntheticNote: 'Chỉ dành cho kiểm thử loopback. Không tồn tại trong sản xuất và không bảo vệ trước nền tảng trung tâm.', keyChangedVerified: 'Khóa nhà thuốc đã thay đổi. Xác minh mã mới với nhà thuốc trước khi tiếp tục.',    formExpiry: 'Biểu mẫu có hiệu lực đến', languageLocked: 'Không thể đổi ngôn ngữ khi biểu mẫu đang mở.',
    language: 'Ngôn ngữ', title: 'Yêu cầu tư vấn', intro: 'Tìm nhà thuốc theo số điện thoại, sau đó điền biểu mẫu. Không cần tài khoản.',
    phoneLabel: 'Số điện thoại nhà thuốc', lookup: 'Tìm nhà thuốc', lookingUp: 'Đang tìm…',
    noMatch: 'Không có nhà thuốc tham gia nào khớp số này. Kiểm tra số hoặc gọi nhà thuốc.',
    choose: 'Xác nhận nhà thuốc', confirmPharmacy: 'Tiếp tục với nhà thuốc này', changePharmacy: 'Đổi nhà thuốc',
    required: 'Trường này là bắt buộc.', saveError: 'Không lưu được. Thử lại.', offline: 'Mất kết nối. Thử lại.',
    keyChanged: 'Mã bảo mật của nhà thuốc đã thay đổi. Không gửi gì trước khi kiểm tra qua điện thoại.',
    expiredRestart: 'Biểu mẫu mới với câu trả lời của tôi',
    trackingNotFound: 'Liên kết theo dõi không hợp lệ. Gọi nhà thuốc.', retry: 'Thử lại',
    errorGeneric: 'Đã xảy ra lỗi. Thử lại.', busy: 'Nhà thuốc đang bận. Thử lại sau.',
  },
  es: {
    keyMismatch: 'La clave publicada no coincide con su propia huella. No envíe nada y llame a la farmacia a su número habitual.', keyCodeLabel: 'Huella mostrada por esta página', keyCompareSummary: 'Mostrar la huella para compararla', keyVerifyNote: 'Llame a la farmacia a su número habitual. Le leerá el código de seguridad de su conector local. Introduzca ese código: no se puede crear ningún formulario antes de esta verificación. Un código mostrado por esta página no prueba nada por sí solo.', keyInputLabel: 'Código de seguridad facilitado por la farmacia', keyVerifyButton: 'Verificar con la farmacia', keyVerifiedOk: 'Clave verificada con la farmacia.', keyInvalid: 'El código no coincide. Vuelva a llamar a la farmacia; no continúe sin un código confirmado.', keyRequired: 'Verifique la clave con la farmacia antes de continuar.', keySyntheticLabel: 'Modo sintético no seguro — solo pruebas locales', keySyntheticNote: 'Reservado para pruebas en bucle local. No existe en producción y no protege frente a la plataforma central.', keyChangedVerified: 'La clave de la farmacia cambió. Verifique el nuevo código con la farmacia antes de continuar.',    formExpiry: 'Formulario válido hasta', languageLocked: 'No se puede cambiar el idioma con el formulario abierto.',
    language: 'Idioma', title: 'Solicitar una consulta', intro: 'Encuentre su farmacia por teléfono y complete el formulario. No se requiere cuenta.',
    phoneLabel: 'Teléfono de la farmacia', lookup: 'Buscar la farmacia', lookingUp: 'Buscando…',
    noMatch: 'Ninguna farmacia participante coincide. Verifique el número o llame a su farmacia.',
    choose: 'Confirme su farmacia', confirmPharmacy: 'Continuar con esta farmacia', changePharmacy: 'Cambiar de farmacia',
    required: 'Campo obligatorio.', saveError: 'No se pudo guardar. Inténtelo de nuevo.', offline: 'Conexión interrumpida. Inténtelo de nuevo.',
    keyChanged: 'El código de seguridad de la farmacia cambió. No envíe nada antes de verificarlo por teléfono.',
    expiredRestart: 'Nuevo formulario con mis respuestas',
    trackingNotFound: 'Enlace de seguimiento no válido. Llame a la farmacia.', retry: 'Reintentar',
    errorGeneric: 'Se produjo un error. Inténtelo de nuevo.', busy: 'La farmacia está ocupada. Inténtelo más tarde.',
  },
  el: {
    keyMismatch: 'Το δημοσιευμένο κλειδί δεν ταιριάζει με το πραγματικό του αποτύπωμα. Μην στείλετε τίποτα και καλέστε το φαρμακείο στον συνήθη αριθμό.', keyCodeLabel: 'Αποτύπωμα που εμφανίζει αυτή η σελίδα', keyCompareSummary: 'Εμφάνιση αποτυπώματος για σύγκριση', keyVerifyNote: 'Καλέστε το φαρμακείο στον συνήθη αριθμό. Θα σας διαβάσει τον κωδικό ασφαλείας του τοπικού connector. Εισαγάγετε αυτόν τον κωδικό: καμία φόρμα δεν δημιουργείται πριν από την επαλήθευση. Κωδικός που εμφανίζει η σελίδα δεν αποδεικνύει τίποτα από μόνος του.', keyInputLabel: 'Κωδικός ασφαλείας από το φαρμακείο', keyVerifyButton: 'Επαλήθευση με το φαρμακείο', keyVerifiedOk: 'Το κλειδί επαληθεύτηκε με το φαρμακείο.', keyInvalid: 'Ο κωδικός δεν ταιριάζει. Καλέστε ξανά το φαρμακείο· μην συνεχίσετε χωρίς επιβεβαιωμένο κωδικό.', keyRequired: 'Επαληθεύστε το κλειδί με το φαρμακείο πριν συνεχίσετε.', keySyntheticLabel: 'Μη ασφαλής συνθετική λειτουργία — μόνο τοπικές δοκιμές', keySyntheticNote: 'Μόνο για δοκιμές loopback. Δεν υπάρχει σε παραγωγή και δεν προστατεύει από την κεντρική πλατφόρμα.', keyChangedVerified: 'Το κλειδί του φαρμακείου άλλαξε. Επαληθεύστε τον νέο κωδικό με το φαρμακείο πριν συνεχίσετε.',    formExpiry: 'Η φόρμα ισχύει έως', languageLocked: 'Η γλώσσα δεν αλλάζει όσο η φόρμα είναι ανοιχτή.',
    language: 'Γλώσσα', title: 'Αίτημα συμβουλευτικής', intro: 'Βρείτε το φαρμακείο με το τηλέφωνο και συμπληρώστε τη φόρμα. Δεν απαιτείται λογαριασμός.',
    phoneLabel: 'Τηλέφωνο φαρμακείου', lookup: 'Εύρεση φαρμακείου', lookingUp: 'Αναζήτηση…',
    noMatch: 'Κανένα φαρμακείο δεν αντιστοιχεί. Ελέγξτε τον αριθμό ή καλέστε το φαρμακείο.',
    choose: 'Επιβεβαιώστε το φαρμακείο', confirmPharmacy: 'Συνέχεια με αυτό το φαρμακείο', changePharmacy: 'Αλλαγή φαρμακείου',
    required: 'Το πεδίο είναι υποχρεωτικό.', saveError: 'Η αποθήκευση απέτυχε. Δοκιμάστε ξανά.', offline: 'Η σύνδεση διακόπηκε. Δοκιμάστε ξανά.',
    keyChanged: 'Ο κωδικός ασφαλείας του φαρμακείου άλλαξε. Μην στείλετε τίποτα πριν τον ελέγξετε τηλεφωνικά.',
    expiredRestart: 'Νέα φόρμα με τις απαντήσεις μου',
    trackingNotFound: 'Μη έγκυρος σύνδεσμος. Καλέστε το φαρμακείο.', retry: 'Δοκιμάστε ξανά',
    errorGeneric: 'Παρουσιάστηκε σφάλμα. Δοκιμάστε ξανά.', busy: 'Το φαρμακείο είναι προσωρινά απασχολημένο. Δοκιμάστε αργότερα.',
  },
  it: {
    keyMismatch: 'La chiave pubblicata non corrisponde alla sua impronta reale. Non inviare nulla e chiama la farmacia al suo numero abituale.', keyCodeLabel: 'Impronta mostrata da questa pagina', keyCompareSummary: 'Mostra l’impronta per confrontarla', keyVerifyNote: 'Chiama la farmacia al suo numero abituale. Ti leggerà il codice di sicurezza del suo connettore locale. Inserisci quel codice: nessun modulo può essere creato prima di questa verifica. Un codice mostrato da questa pagina non prova nulla da solo.', keyInputLabel: 'Codice di sicurezza fornito dalla farmacia', keyVerifyButton: 'Verifica con la farmacia', keyVerifiedOk: 'Chiave verificata con la farmacia.', keyInvalid: 'Il codice non corrisponde. Richiama la farmacia; non continuare senza un codice confermato.', keyRequired: 'Verifica la chiave con la farmacia prima di continuare.', keySyntheticLabel: 'Modalità sintetica non sicura — solo test locali', keySyntheticNote: 'Riservata ai test in loopback. Non esiste in produzione e non protegge dalla piattaforma centrale.', keyChangedVerified: 'La chiave della farmacia è cambiata. Verifica il nuovo codice con la farmacia prima di continuare.',    formExpiry: 'Modulo valido fino al', languageLocked: 'La lingua non può essere cambiata con il modulo aperto.',
    language: 'Lingua', title: 'Richiedi una consulenza', intro: 'Trova la farmacia con il numero di telefono, poi compila il modulo. Nessun account richiesto.',
    phoneLabel: 'Telefono della farmacia', lookup: 'Trova la farmacia', lookingUp: 'Ricerca…',
    noMatch: 'Nessuna farmacia partecipante corrisponde. Controlla il numero o chiama la farmacia.',
    choose: 'Conferma la farmacia', confirmPharmacy: 'Continua con questa farmacia', changePharmacy: 'Cambia farmacia',
    required: 'Campo obbligatorio.', saveError: 'Salvataggio non riuscito. Riprova.', offline: 'Connessione interrotta. Riprova.',
    keyChanged: 'Il codice di sicurezza della farmacia è cambiato. Non inviare nulla prima di averlo verificato al telefono.',
    expiredRestart: 'Nuovo modulo con le mie risposte',
    trackingNotFound: 'Link non valido. Chiama la farmacia.', retry: 'Riprova',
    errorGeneric: 'Si è verificato un errore. Riprova.', busy: 'La farmacia è momentaneamente occupata. Riprova più tardi.',
  },
  'zh-Hans': {
    keyMismatch: '已发布的密钥与其真实指纹不符。请勿发送任何内容，并拨打药房常用电话。', keyCodeLabel: '本页显示的指纹', keyCompareSummary: '显示指纹以便核对', keyVerifyNote: '请拨打药房的常用电话。药房会读出其本地连接器的安全码。请输入该安全码：在完成核验前无法创建任何表单。本页显示的编码本身不能证明任何事。', keyInputLabel: '药房提供的安全码', keyVerifyButton: '向药房核验', keyVerifiedOk: '已与药房核验密钥。', keyInvalid: '安全码不匹配。请重新致电药房；未获确认的码不要继续。', keyRequired: '继续前请与药房核验密钥。', keySyntheticLabel: '不安全的合成模式 — 仅供本地测试', keySyntheticNote: '仅用于回环测试。生产环境不存在，且不能防护中央平台。', keyChangedVerified: '药房密钥已更改。继续前请与药房核验新安全码。',    formExpiry: '表格有效期至', languageLocked: '表格打开时无法更改语言。',
    language: '语言', title: '申请咨询', intro: '通过电话号码找到药房，然后填写表格。无需账户。',
    phoneLabel: '药房电话号码', lookup: '查找药房', lookingUp: '搜索中…',
    noMatch: '没有参与药房符合此号码。请核对或直接致电药房。',
    choose: '确认您的药房', confirmPharmacy: '使用此药房继续', changePharmacy: '更换药房',
    required: '此项必填。', saveError: '无法保存。请重试。', offline: '连接中断。请重试。',
    keyChanged: '药房安全码已更改。在电话核实前请不要发送任何内容。',
    expiredRestart: '用我的答案新建表格',
    trackingNotFound: '跟踪链接无效。请致电药房。', retry: '重试',
    errorGeneric: '发生错误。请重试。', busy: '药房暂时繁忙。请稍后再试。',
  },
  'zh-Hant': {
    keyMismatch: '已發佈的金鑰與其真實指紋不符。請勿傳送任何內容，並撥打藥局常用電話。', keyCodeLabel: '本頁顯示的指紋', keyCompareSummary: '顯示指紋以便核對', keyVerifyNote: '請撥打藥局的常用電話。藥局會讀出其本地連接器的安全碼。請輸入該安全碼：在完成核驗前無法建立任何表單。本頁顯示的編碼本身不能證明任何事。', keyInputLabel: '藥局提供的安全碼', keyVerifyButton: '向藥局核驗', keyVerifiedOk: '已與藥局核驗金鑰。', keyInvalid: '安全碼不符。請重新致電藥局；未獲確認的碼不要繼續。', keyRequired: '繼續前請與藥局核驗金鑰。', keySyntheticLabel: '不安全的合成模式 — 僅供本地測試', keySyntheticNote: '僅用於回環測試。生產環境不存在，且不能防護中央平台。', keyChangedVerified: '藥局金鑰已變更。繼續前請與藥局核驗新安全碼。',    formExpiry: '表格有效期至', languageLocked: '表格開啟時無法變更語言。',
    language: '語言', title: '申請諮詢', intro: '透過電話號碼找到藥局，然後填寫表格。無需帳戶。',
    phoneLabel: '藥局電話號碼', lookup: '尋找藥局', lookingUp: '搜尋中…',
    noMatch: '沒有參與藥局符合此號碼。請核對或直接致電藥局。',
    choose: '確認您的藥局', confirmPharmacy: '使用此藥局繼續', changePharmacy: '更換藥局',
    required: '此欄必填。', saveError: '無法儲存。請重試。', offline: '連線中斷。請重試。',
    keyChanged: '藥局安全碼已變更。在電話核實前請勿傳送任何內容。',
    expiredRestart: '用我的答案建立新表格',
    trackingNotFound: '追蹤連結無效。請致電藥局。', retry: '重試',
    errorGeneric: '發生錯誤。請重試。', busy: '藥局暫時忙碌。請稍後再試。',
  },
};

const state = {
  locale: 'fr',
  copy: STATIC.fr,
  copyOverride: null,
  pharmacy: null,
  definition: null,
  capability: null,
  revision: 0,
  answers: {},
  privateAnswers: {},
  dirty: false,
  saving: false,
  queued: false,
  savingPromise: null,
  submitting: false,
  expired: false,
  tracking: null,
  trackingTimer: null,
  saveTimer: null,
  memoryPins: new Map(),
  memoryVerifications: new Map(),
  verification: null,
  synthetic: false,
  controls: {},
};

function randomId(prefix = '') {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return prefix + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* blocked storage: memory pin only */ }
}
function sessionGet(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function sessionSet(key, value) {
  try { sessionStorage.setItem(key, value); } catch { /* unavailable */ }
}

function preferredLocale() {
  const fromUrl = new URLSearchParams(location.search).get('lang');
  if (LOCALES.includes(fromUrl)) return fromUrl;
  const stored = storageGet('aipharmagent.intake.lang');
  if (LOCALES.includes(stored)) return stored;
  return 'fr';
}

function t(key) {
  return state.copy?.[key] ?? STATIC[state.locale]?.[key] ?? STATIC.fr[key] ?? key;
}

function setLocale(locale, { persist = true } = {}) {
  state.locale = LOCALES.includes(locale) ? locale : 'fr';
  state.copy = state.copyOverride ?? state.definition?.copy ?? STATIC[state.locale] ?? STATIC.fr;
  document.documentElement.lang = state.locale;
  if (persist) storageSet('aipharmagent.intake.lang', state.locale);
  $('lang').value = state.locale;
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  if (state.definition) renderFormLabels();
}

function showLive(message) {
  $('live').textContent = message || '';
}

function formatPhone(value) {
  const digits = String(value ?? '').replace(/[^0-9]/g, '');
  return /^[0-9]{10}$/.test(digits) ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : String(value ?? '');
}

function showError(node, message) {
  node.textContent = message || '';
  node.hidden = !message;
}

function view(name) {
  for (const id of ['lookup', 'confirm', 'form', 'receipt', 'tracking']) {
    $(`view-${id}`).hidden = id !== name;
  }
  const heading = $(`${name === 'lookup' ? 'lookup' : name}-title`);
  heading?.focus?.();
}

function setBusy(button, busy, label, restore) {
  button.disabled = busy;
  if (busy && label) button.textContent = label;
  if (!busy && restore) button.textContent = restore;
}

function errorCode(error) {
  return error?.code || error?.message || 'error';
}

async function relayCall(pharmacy, operation, payload) {
  if (!PUBLIC_OPERATIONS.has(operation)) throw { code: 'operation-refused' };
  const requestId = randomId('req_');
  const sealed = await sealRequest({
    pharmacyId: pharmacy.id,
    keyId: pharmacy.key.keyId,
    recipientPublicJwk: pharmacy.key.jwk,
    operation,
    payload,
    requestId,
    ttlMs: 90_000,
  });
  let start;
  try {
    start = await fetch('/relay/v1/requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pharmacyId: pharmacy.id, header: sealed.header, envelope: sealed.envelope }),
    });
  } catch {
    throw { code: 'network' };
  }
  const startBody = await start.json().catch(() => null);
  if (!start.ok || !startBody?.ok) throw { code: startBody?.code || `relay-${start.status}` };
  const deadline = Date.now() + 75_000;
  let delay = 500;
  while (Date.now() < deadline) {
    await new Promise((resolve) => { setTimeout(resolve, delay); });
    delay = Math.min(delay + 250, 1500);
    let poll;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      poll = await fetch(
        `/relay/v1/responses/${encodeURIComponent(startBody.requestId)}`,
        { cache: 'no-store', signal: controller.signal, headers: { 'x-relay-poll': startBody.pollToken } },
      );
    } catch {
      throw { code: 'network' };
    } finally {
      clearTimeout(timer);
    }
    if (poll.status === 202) continue;
    const body = await poll.json().catch(() => null);
    if (!poll.ok || !body?.ok || body.state !== 'ready') throw { code: body?.code || 'request-failed' };
    const opened = await openResponse({ session: sealed.session, header: body.header, envelope: body.envelope });
    return opened.payload;
  }
  throw { code: 'timeout' };
}

// ---- pharmacy lookup and key pinning ----
function fingerprint(keyId) {
  return keyId.toUpperCase().match(/.{1,4}/g)?.join(' ') ?? keyId;
}

function pinKey(pharmacy, mode = 'verified') {
  const record = {
    keyId: pharmacy.key.keyId, pharmacyId: pharmacy.id, mode,
    pinnedAt: new Date().toISOString(),
  };
  state.memoryPins.set(pharmacy.id, record);
  storageSet(`${PIN_PREFIX}${pharmacy.id}`, JSON.stringify(record));
}

function readPin(pharmacyId) {
  const raw = storageGet(`${PIN_PREFIX}${pharmacyId}`);
  if (raw) {
    try { return JSON.parse(raw); } catch { return null; }
  }
  return state.memoryPins.get(pharmacyId) ?? null;
}

function renderPharmacy(pharmacies) {
  const list = $('pharmacy-list');
  list.replaceChildren();
  state.choices = pharmacies;
  pharmacies.forEach((pharmacy, index) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = pharmacy.name;
    const detail = document.createElement('span');
    detail.className = 'note';
    detail.textContent = [pharmacy.address, pharmacy.city, pharmacy.phone ? `(${pharmacy.phone.slice(0, 3)}) ${pharmacy.phone.slice(3, 6)}-${pharmacy.phone.slice(6)}` : '']
      .filter(Boolean).join(' · ');
    button.append(name, document.createElement('br'), detail);
    button.addEventListener('click', () => { void selectPharmacy(pharmacies[index]); });
    item.append(button);
    list.append(item);
  });
}

function readVerification(pharmacy) {
  const key = `${VERIFY_PREFIX}${pharmacy.id}`;
  let record = state.memoryVerifications.get(pharmacy.id) ?? sessionGet(key);
  if (typeof record === 'string') {
    try { record = JSON.parse(record); } catch { return null; }
  }
  if (!record || record.keyId !== pharmacy.key.keyId) return null;
  if (!(Date.parse(record.expiresAt) > Date.now())) return null;
  return record;
}

function saveVerification(pharmacy, token, expiresAt) {
  const record = { keyId: pharmacy.key.keyId, token, expiresAt };
  state.memoryVerifications.set(pharmacy.id, record);
  sessionSet(`${VERIFY_PREFIX}${pharmacy.id}`, JSON.stringify(record));
}

// Fail closed: a form is created only after the pharmacy connector checked the full fingerprint the
// patient obtained out of band (the pharmacy reads it from its local connector), or after the explicit
// synthetic test flag agreed by relay and connector. A checkbox or a code copied from this page is not
// verification and is not treated as one.
async function selectPharmacy(pharmacy) {
  const box = $('fingerprint');
  box.replaceChildren();
  box.hidden = false;
  $('key-error').hidden = true;
  state.pharmacy = null;
  state.verification = null;
  // The key label from the directory is untrusted; the identity is the fingerprint derived from the
  // JWK this page would encrypt to.
  let actual;
  try {
    actual = await actualKeyId(pharmacy.key);
  } catch {
    actual = null;
  }
  if (!actual || normalizeKeyId(pharmacy.key.keyId) !== actual) {
    showError($('key-error'), t('keyMismatch'));
    return;
  }
  state.pharmacy = { ...pharmacy, key: { ...pharmacy.key, keyId: actual } };
  for (const item of document.querySelectorAll('#pharmacy-list li')) item.classList.remove('selected');
  const index = state.choices.indexOf(pharmacy);
  document.querySelectorAll('#pharmacy-list li')[index]?.classList.add('selected');
  const pin = readPin(pharmacy.id);
  const changed = Boolean(pin && pin.keyId !== actual);
  const verification = readVerification(state.pharmacy);
  box.classList.toggle('conflict', changed);

  const name = document.createElement('p');
  name.innerHTML = '';
  const strong = document.createElement('strong');
  strong.textContent = pharmacy.name;
  name.append(strong, document.createTextNode(` · ${formatPhone(pharmacy.phone)}`));
  box.append(name);

  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = changed ? t('keyChangedVerified') : t('keyVerifyNote');
  box.append(note);

  if (verification) {
    state.verification = verification;
    pinKey(state.pharmacy);
    const ok = document.createElement('p');
    ok.className = 'ok';
    ok.textContent = t('keyVerifiedOk');
    box.append(ok);
    void startCase();
    return;
  }

  const label = document.createElement('label');
  label.htmlFor = 'key-code';
  label.textContent = t('keyInputLabel');
  const input = document.createElement('input');
  input.id = 'key-code';
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); void verifyKey(); }
  });
  const verify = document.createElement('button');
  verify.type = 'button';
  verify.id = 'key-verify';
  verify.className = 'secondary';
  verify.textContent = t('keyVerifyButton');
  verify.addEventListener('click', () => { void verifyKey(); });
  box.append(label, input, verify);

  // The fingerprint this page would use is available for comparison with what the pharmacy reads,
  // but it is not presented as proof and no acknowledgement is accepted in its place.
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = t('keyCompareSummary');
  const codeLabel = document.createElement('p');
  codeLabel.className = 'note';
  const code = document.createElement('code');
  code.id = 'key-fingerprint';
  code.textContent = fingerprint(actual);
  codeLabel.append(document.createTextNode(`${t('keyCodeLabel')}: `), code);
  details.append(summary, codeLabel);
  box.append(details);

  if (state.synthetic === true) {
    const syntheticLabel = document.createElement('label');
    syntheticLabel.className = 'consent';
    const synthetic = document.createElement('input');
    synthetic.type = 'checkbox';
    synthetic.id = 'key-synthetic';
    const syntheticText = document.createElement('span');
    syntheticText.textContent = t('keySyntheticLabel');
    syntheticLabel.append(synthetic, syntheticText);
    const syntheticNote = document.createElement('p');
    syntheticNote.className = 'note';
    syntheticNote.textContent = t('keySyntheticNote');
    box.classList.add('synthetic');
    box.append(syntheticLabel, syntheticNote);
  }
}

async function verifyKey() {
  const pharmacy = state.pharmacy;
  if (!pharmacy) return;
  const button = $('key-verify');
  const code = $('key-code')?.value ?? '';
  showError($('key-error'), '');
  // Compare locally with the fingerprint derived from the actual JWK before sending the code anywhere;
  // a substituted-key relay must not receive it at all. The connector check is defense in depth.
  if (normalizeKeyId(code) !== pharmacy.key.keyId) {
    showError($('key-error'), t('keyInvalid'));
    $('key-code')?.focus();
    return;
  }
  setBusy(button, true, STATIC[state.locale]?.lookingUp ?? '…', t('keyVerifyButton'));
  try {
    const result = await relayCall(pharmacy, 'intake.verifyKey', { code });
    if (!result?.ok) {
      showError($('key-error'), result?.code === 'rate-limited' ? t('busy') : t('keyInvalid'));
      return;
    }
    saveVerification(pharmacy, result.keyVerification, result.expiresAt);
    state.verification = readVerification(pharmacy);
    pinKey(pharmacy);
    await startCase();
  } catch (error) {
    showError($('key-error'), errorCode(error) === 'rate-limited' ? t('busy') : t('offline'));
  } finally {
    setBusy(button, false, null, t('keyVerifyButton'));
  }
}

async function loadClientConfig() {
  try {
    const response = await fetch('/relay/v1/client-config', { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    // Only the loopback synthetic test relay reports this; anything else stays fail-closed.
    state.synthetic = Boolean(response.ok && body?.ok && body.synthetic === true);
    // Operator-supplied fiction label for a demonstration deployment. Text only, before data entry.
    if (typeof body?.demoNotice === 'string' && body.demoNotice) {
      const notice = document.createElement('p');
      notice.className = 'demo-notice';
      notice.setAttribute('role', 'note');
      notice.textContent = body.demoNotice;
      $('main')?.prepend(notice);
    }
  } catch {
    state.synthetic = false;
  }
}

async function lookup(event) {
  event.preventDefault();
  const button = $('lookup-submit');
  const phone = $('phone').value.trim();
  showError($('lookup-error'), '');
  setBusy(button, true, t('lookingUp'));
  try {
    const response = await fetch(`/relay/v1/directory?phone=${encodeURIComponent(phone)}`, { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) {
      if (response.status === 400) throw { code: 'phone-invalid' };
      throw { code: body?.code || 'lookup-failed' };
    }
    if (!body.pharmacies.length) {
      showError($('lookup-error'), t('noMatch'));
      return;
    }
    if (body.pharmacies.length === 1) {
      renderPharmacy(body.pharmacies);
      await selectPharmacy(body.pharmacies[0]);
    } else {
      renderPharmacy(body.pharmacies);
      state.pharmacy = null;
    }
    view('confirm');
  } catch (error) {
    showError($('lookup-error'), errorCode(error) === 'phone-invalid' ? t('noMatch') : t('offline'));
  } finally {
    setBusy(button, false, null, t('lookup'));
  }
}

async function startCase() {
  if (!state.pharmacy) {
    showError($('key-error'), t('noMatch'));
    return;
  }
  const verification = readVerification(state.pharmacy);
  state.verification = verification;
  const synthetic = $('key-synthetic')?.checked === true;
  if (!verification && !synthetic) {
    showError($('key-error'), t('keyRequired'));
    ($('key-code') ?? $('key-synthetic'))?.focus();
    return;
  }
  const button = $('confirm-submit');
  setBusy(button, true, STATIC[state.locale]?.lookingUp ?? '…');
  try {
    const result = await relayCall(state.pharmacy, 'intake.create', {
      locale: state.locale,
      ...(verification ? { keyVerification: verification.token } : {}),
    });
    if (!result?.ok) {
      if (result?.code === 'key-verification-required') {
        showError($('key-error'), t('keyRequired'));
        return;
      }
      throw { code: result?.code || 'error' };
    }
    pinKey(state.pharmacy, synthetic && !verification ? 'synthetic' : 'verified');
    state.definition = result.definition;
    state.copyOverride = null;
    state.capability = result.capability;
    state.revision = 0;
    state.answers = {};
    state.privateAnswers = {};
    state.submitting = false;
    state.expired = false;
    state.submissionId = null;
    state.copy = result.definition.copy;
    setLocale(state.locale, { persist: false });
    buildForm();
    view('form');
    $('form-title').textContent = t('formTitle');
    $('form-pharmacy').textContent = `${result.definition.pharmacy.name} · ${formatPhone(result.definition.pharmacy.phone)}`;
    updateExpiry();
    // An explicit synthetic form is labelled on every view; it is never presented as verified.
    showLive(result.syntheticUnverified === true ? t('keySyntheticLabel') : '');
    $('intake-form').querySelector('input, select, textarea')?.focus();
  } catch (error) {
    const code = errorCode(error);
    showError($('key-error'), code === 'pharmacy-busy' ? t('busy') : t('offline'));
  } finally {
    setBusy(button, false, null, t('confirmPharmacy'));
  }
}

// ---- form ----
function buildControl({ field, value, onInput, idPrefix }) {
  let control;
  if (field.kind === 'enum') {
    control = document.createElement('select');
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '—';
    control.append(empty);
    for (const option of field.values ?? []) {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      control.append(node);
    }
    if (value !== undefined) control.value = String(value);
  } else if (field.kind === 'number') {
    control = document.createElement('input');
    control.type = 'number';
    control.inputMode = 'numeric';
    if (field.min !== undefined) control.min = String(field.min);
    if (field.max !== undefined) control.max = String(field.max);
    if (value !== undefined && value !== null) control.value = String(value);
  } else if ((field.max ?? 0) > 240) {
    control = document.createElement('textarea');
    control.rows = 3;
    if (field.max) control.maxLength = field.max;
    if (value !== undefined) control.value = String(value);
  } else {
    control = document.createElement('input');
    control.type = 'text';
    if (field.max) control.maxLength = field.max;
    if (value !== undefined) control.value = String(value);
  }
  control.id = `${idPrefix}-${field.id}`;
  control.name = field.id;
  control.addEventListener('input', () => onInput(control));
  control.addEventListener('change', () => onInput(control));
  return control;
}

function fieldNode({ field, value, onInput, idPrefix, required }) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const label = document.createElement('label');
  label.htmlFor = `${idPrefix}-${field.id}`;
  label.textContent = field.label + (required ? ' *' : '');
  const control = buildControl({ field, value, onInput, idPrefix });
  if (required) control.required = true;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = field.hint ?? '';
  const error = document.createElement('p');
  error.className = 'error';
  error.id = `${control.id}-error`;
  error.hidden = true;
  control.setAttribute('aria-describedby', [field.hint ? hint.id ||= `${control.id}-hint` : null, error.id].filter(Boolean).join(' '));
  wrap.append(label, control, hint, error);
  state.controls[control.id] = { control, error, field, required, layer: idPrefix };
  return wrap;
}

function renderFormLabels() {
  if (!state.definition) return;
  renderInto('identity-fields', state.definition.identity, state.privateAnswers, 'private', true);
  renderInto('question-fields', state.definition.questions, state.answers, 'public', false);
}

function renderInto(containerId, fields, target, prefix, isPrivate) {
  const container = $(containerId);
  container.replaceChildren();
  for (const field of fields) {
    container.append(fieldNode({
      field,
      value: target[field.id],
      idPrefix: prefix,
      required: Boolean(field.required),
      onInput: (control) => {
        const value = control.value === '' ? undefined : (field.kind === 'number' ? Number(control.value) : control.value);
        if (value === undefined || (field.kind === 'number' && !Number.isFinite(value))) delete target[field.id];
        else target[field.id] = value;
        control.removeAttribute('aria-invalid');
        state.controls[control.id]?.error.setAttribute('hidden', '');
        state.dirty = true;
        if (!state.submitting) state.submissionId = null;
        scheduleSave();
      },
    }));
  }
}

function buildForm() {
  state.controls = {};
  renderFormLabels();
}

function updateExpiry() {
  if (!state.definition?.expiresAt) return;
  const minutes = Math.max(0, Math.round((Date.parse(state.definition.expiresAt) - Date.now()) / 60_000));
  $('form-expiry').textContent = `${t('formExpiry')} ${new Date(state.definition.expiresAt).toLocaleTimeString(state.locale, { hour: '2-digit', minute: '2-digit' })} (${minutes} min)`;
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => { save({ silent: true }); }, 1200);
}

async function save({ silent = false } = {}) {
  if (!state.capability || !state.pharmacy) return null;
  if (state.saving) {
    state.queued = true;
    return state.savingPromise;
  }
  state.saving = true;
  state.queued = false;
  if (!silent) showLive(t('saving'));
  const payload = {
    capability: state.capability,
    revision: state.revision,
    publicAnswers: state.answers,
    privateAnswers: state.privateAnswers,
    operationId: randomId('op_'),
  };
  state.savingPromise = (async () => {
    try {
      const result = await relayCall(state.pharmacy, 'intake.save', payload);
      if (!result?.ok) throw { code: result?.code || 'save-failed' };
      state.revision = result.revision;
      state.dirty = false;
      if (!silent) showLive(t('saved'));
      $('conflict').hidden = true;
      return result;
    } catch (error) {
      if (errorCode(error) === 'revision-conflict') {
        $('conflict').hidden = false;
        $('conflict-title').textContent = t('conflict');
        $('conflict-reload').textContent = t('reload');
        $('conflict-reapply').textContent = t('keepMine');
        $('conflict').scrollIntoView({ block: 'center' });
        $('conflict-reload').focus();
        return null;
      }
      if (errorCode(error) === 'intake-expired' || errorCode(error) === 'intake-invalid' || errorCode(error) === 'intake-revoked') {
        markExpired(errorCode(error));
        return null;
      }
      if (!silent) showLive(t('saveError'));
      return null;
    } finally {
      state.saving = false;
      if (state.queued) {
        state.queued = false;
        save({ silent: true });
      }
    }
  })();
  return state.savingPromise;
}

function markExpired(code) {
  state.expired = true;
  const message = code === 'intake-revoked' ? t('revoked') : t('expired');
  showLive(message);
  const error = $('form-error');
  error.replaceChildren();
  const text = document.createElement('span');
  text.textContent = message + ' ';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'link';
  retry.textContent = t('expiredRestart');
  retry.addEventListener('click', () => restartWithAnswers());
  error.append(text, retry);
  error.hidden = false;
  retry.focus();
}

async function restartWithAnswers() {
  if (!state.pharmacy) return;
  const retained = { answers: { ...state.answers }, private: { ...state.privateAnswers } };
  try {
    const result = await relayCall(state.pharmacy, 'intake.create', { locale: state.locale });
    if (!result?.ok) throw { code: result?.code };
    state.definition = result.definition;
    state.copyOverride = null;
    state.capability = result.capability;
    state.revision = 0;
    state.answers = retained.answers;
    state.privateAnswers = retained.private;
    state.expired = false;
    state.copy = result.definition.copy;
    buildForm();
    state.dirty = true;
    await save({ silent: true });
    showLive('');
    $('form-error').hidden = true;
    view('form');
  } catch {
    showLive(t('offline'));
  }
}

function validateForm() {
  let firstInvalid = null;
  for (const entry of Object.values(state.controls)) {
    if (!entry.required) continue;
    const value = entry.layer === 'private' ? state.privateAnswers[entry.field.id] : state.answers[entry.field.id];
    const empty = value === undefined || value === null || value === '';
    entry.error.textContent = empty ? t('required') : '';
    entry.error.hidden = !empty;
    if (empty) {
      entry.control.setAttribute('aria-invalid', 'true');
      firstInvalid ??= entry.control;
    } else {
      entry.control.removeAttribute('aria-invalid');
    }
  }
  if (!$('consent').checked) {
    showError($('form-error'), t('consentRequired'));
    firstInvalid ??= $('consent');
  } else {
    showError($('form-error'), '');
  }
  firstInvalid?.focus();
  firstInvalid?.scrollIntoView({ block: 'center' });
  return !firstInvalid;
}

async function submit() {
  if (state.submitting) return;
  if (state.expired) return;
  if (!validateForm()) return;
  state.submitting = true;
  const submissionId = state.submissionId ??= randomId('sub_');
  const button = $('submit');
  setBusy(button, true, t('submitting'));
  clearTimeout(state.saveTimer);
  // A queued autosave can still be in flight; wait for the queue to drain so the submission binds the
  // revision the connector actually holds instead of a stale one.
  while (state.saving) await state.savingPromise;
  await save({ silent: true });
  while (state.saving) await state.savingPromise;
  try {
    const result = await relayCall(state.pharmacy, 'intake.submit', {
      capability: state.capability,
      revision: state.revision,
      publicAnswers: state.answers,
      privateAnswers: state.privateAnswers,
      submissionId,
      consent: true,
    });
    if (!result?.ok) throw { code: result?.code || 'submit-failed' };
    state.capability = null;
    state.submissionId = null;
    showReceipt(result);
  } catch (error) {
    const code = errorCode(error);
    if (['intake-expired', 'intake-invalid', 'intake-revoked'].includes(code)) markExpired(code);
    else if (code === 'revision-conflict') $('conflict').hidden = false;
    else {
      // No silent central fallback: an unavailable pharmacy is stated, with its own contact number.
      const contact = state.definition?.pharmacy?.phone ? ` · ${formatPhone(state.definition.pharmacy.phone)}` : '';
      showError($('form-error'), (code === 'intake-unavailable' || code === 'pharmacy-busy' ? t('busy') : t('offline')) + contact);
    }
  } finally {
    state.submitting = false;
    setBusy(button, false, null, t('submit'));
  }
}

function trackingUrl(tracking) {
  return `${location.origin}/intake.html#t=${state.pharmacy.id}:${tracking.token}`;
}

function rememberTracking(pharmacyId, token) {
  let list = [];
  try { list = JSON.parse(sessionGet(TRACKING_KEY) || '[]'); } catch { list = []; }
  list = [{ pharmacyId, token, at: new Date().toISOString() }, ...list.filter((entry) => entry.token !== token)].slice(0, 5);
  sessionSet(TRACKING_KEY, JSON.stringify(list));
}

function showReceipt(result) {
  state.copy = state.definition?.copy ?? state.copy;
  showLive('');
  view('receipt');
  $('receipt-title').textContent = t('submitted');
  const box = $('tracking-box');
  if (result.tracking?.token) {
    rememberTracking(state.pharmacy.id, result.tracking.token);
    const url = trackingUrl(result.tracking);
    const link = $('tracking-link');
    link.href = url;
    link.textContent = url;
    box.hidden = false;
    $('copy-error').hidden = true;
    $('copy-link').textContent = t('copyLink');
  } else {
    box.hidden = true;
  }
  for (const node of document.querySelectorAll('#view-receipt [data-i18n]')) node.textContent = t(node.dataset.i18n);
}

async function copyTracking() {
  const link = $('tracking-link');
  try {
    await navigator.clipboard.writeText(link.href);
    showError($('copy-error'), '');
    $('copy-link').textContent = t('copied');
  } catch {
    showError($('copy-error'), t('copyFailed'));
    const range = document.createRange();
    range.selectNodeContents(link);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

// ---- tracking ----
function takeTrackingFromHash() {
  if (!location.hash.startsWith('#t=')) return null;
  const value = decodeURIComponent(location.hash.slice(3));
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  const index = value.indexOf(':');
  if (index <= 0) return null;
  return { pharmacyId: value.slice(0, index), token: value.slice(index + 1) };
}

async function loadPharmacyById(id) {
  const response = await fetch(`/relay/v1/directory/${encodeURIComponent(id)}`, { cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw { code: body?.code || 'pharmacy-unavailable' };
  return body.pharmacy;
}

async function openTracking({ pharmacyId, token }) {
  view('tracking');
  $('tracking-title').textContent = t('trackingTitle');
  try {
    const pharmacy = await loadPharmacyById(pharmacyId);
    const actual = await actualKeyId(pharmacy.key);
    if (normalizeKeyId(pharmacy.key.keyId) !== actual) {
      showError($('tracking-error'), t('keyMismatch'));
      return;
    }
    state.pharmacy = { ...pharmacy, key: { ...pharmacy.key, keyId: actual } };
    // A tracking link never trusts a substituted key silently.
    const pin = readPin(pharmacyId);
    if (pin && pin.keyId !== actual) {
      showError($('tracking-error'), STATIC[state.locale]?.keyChanged ?? STATIC.fr.keyChanged);
      return;
    }
    pinKey(state.pharmacy);
    const result = await relayCall(state.pharmacy, 'tracking.status', { token });
    if (!result?.ok) throw { code: result?.code || 'tracking-invalid' };
    renderTracking(result, token);
    state.tracking = { token, pharmacyId, lastStatus: result.status };
    clearInterval(state.trackingTimer);
    state.trackingTimer = setInterval(() => refreshTracking(token), 20_000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearInterval(state.trackingTimer);
    });
  } catch (error) {
    showError($('tracking-error'), t('trackingNotFound'));
  }
}

async function refreshTracking(token) {
  if (document.hidden || !state.pharmacy) return;
  try {
    const result = await relayCall(state.pharmacy, 'tracking.status', { token });
    if (!result?.ok) return;
    if (result.status !== state.tracking?.lastStatus) {
      notifyStatus(result.status);
      state.tracking.lastStatus = result.status;
    }
    renderTracking(result, token);
  } catch { /* the next poll retries; no false status is shown */ }
}

function notifyStatus(status) {
  const granted = typeof Notification === 'function' && Notification.permission === 'granted';
  if (!granted) return;
  const label = state.copy?.status?.[status] ?? status;
  try { new Notification('AI PharmAgent', { body: label, tag: 'aipharmagent-intake-status' }); } catch { /* unsupported */ }
}

function renderTracking(result, token) {
  state.copyOverride = result.copy ?? null;
  state.copy = result.copy ?? state.copy;
  setLocale(result.locale ?? state.locale, { persist: false });
  const status = result.copy?.status?.[result.status] ?? result.status;
  $('tracking-status').textContent = status;
  $('tracking-status').dataset.status = result.status;
  $('tracking-pharmacy').textContent = `${result.pharmacy.name} · ${formatPhone(result.pharmacy.phone)}`;
  const callback = $('tracking-callback');
  const actions = $('tracking-actions');
  if (result.callback) {
    const start = new Date(result.callback.startsAt);
    const end = new Date(result.callback.endsAt);
    const format = (date) => date.toLocaleString(state.locale, { dateStyle: 'medium', timeStyle: 'short' });
    callback.textContent = `${t('callback')}: ${format(start)} – ${format(end)}`;
    callback.hidden = false;
    actions.hidden = false;
    const includeTracking = $('include-tracking').checked;
    const url = includeTracking ? `${location.origin}/intake.html#t=${state.pharmacy.id}:${token}` : null;
    $('ics').onclick = () => downloadIcs(result, url);
    $('gcal').href = googleCalendarUrl({
      startsAt: result.callback.startsAt, endsAt: result.callback.endsAt,
      summary: `Rappel — ${result.pharmacy.name}`, pharmacyName: result.pharmacy.name,
      pharmacyPhone: result.pharmacy.phone, trackingUrl: url,
    });
  } else {
    callback.hidden = true;
    actions.hidden = true;
  }
  $('tracking-retention').textContent = `${t('trackingRetention')} ${new Date(result.trackingExpiresAt).toLocaleString(state.locale, { dateStyle: 'medium', timeStyle: 'short' })}`;
  for (const node of document.querySelectorAll('#view-tracking [data-i18n]')) node.textContent = t(node.dataset.i18n);
  if (typeof Notification === 'function' && Notification.permission === 'default') {
    $('notify').hidden = false;
    $('notify').textContent = t('notifications');
  }
}

function downloadIcs(result, trackingUrl) {
  const content = buildCallbackIcs({
    uid: `callback-${result.callback.startsAt}-${state.pharmacy.id}@aipharmagent`,
    startsAt: result.callback.startsAt, endsAt: result.callback.endsAt,
    summary: `Rappel — ${result.pharmacy.name}`,
    pharmacyName: result.pharmacy.name, pharmacyPhone: result.pharmacy.phone,
    trackingUrl,
  });
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'rappel-pharmacie.ics';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function requestNotifications() {
  if (typeof Notification !== 'function') {
    showLive(t('notificationsUnsupported'));
    return;
  }
  if (Notification.permission === 'granted') {
    showLive(t('notificationsOn'));
    return;
  }
  if (Notification.permission === 'denied') {
    showLive(t('notificationsDenied'));
    return;
  }
  Notification.requestPermission().then((permission) => {
    $('notify').hidden = permission !== 'default';
    showLive(permission === 'granted' ? t('notificationsOn')
      : (permission === 'denied' ? t('notificationsDenied') : t('notificationsLimit')));
  }).catch(() => showLive(t('notificationsUnsupported')));
}

// ---- wiring ----
function init() {
  const select = $('lang');
  for (const locale of LOCALES) {
    const option = document.createElement('option');
    option.value = locale;
    option.textContent = new Intl.DisplayNames([locale], { type: 'language' }).of(locale) ?? locale;
    select.append(option);
  }
  state.locale = preferredLocale();
  select.addEventListener('change', () => {
    if (state.capability) {
      showLive(t('languageLocked'));
      select.value = state.locale;
      return;
    }
    setLocale(select.value);
  });
  setLocale(state.locale, { persist: false });
  // Safe to run in the background: it only reports the relay's synthetic flag and fiction label, and
  // an HTTPS relay keeps both the unverified path and any fiction label off by configuration.
  void loadClientConfig();
  $('lookup-form').addEventListener('submit', lookup);
  $('confirm-submit').addEventListener('click', startCase);
  $('confirm-back').addEventListener('click', () => { state.pharmacy = null; view('lookup'); $('phone').focus(); });
  $('save').addEventListener('click', () => save({ silent: false }));
  $('submit').addEventListener('click', submit);
  $('copy-link').addEventListener('click', copyTracking);
  $('new-request').addEventListener('click', () => {
    state.definition = null;
    state.capability = null;
    state.pharmacy = null;
    view('lookup');
    $('phone').focus();
  });
  $('conflict-reload').addEventListener('click', async () => {
    try {
      const result = await relayCall(state.pharmacy, 'intake.load', { capability: state.capability });
      if (!result?.ok) throw { code: result?.code };
      state.revision = result.revision;
      state.answers = result.publicAnswers;
      state.privateAnswers = result.privateAnswers;
      state.dirty = false;
      buildForm();
      $('conflict').hidden = true;
      showLive('');
    } catch (error) {
      if (['intake-expired', 'intake-invalid', 'intake-revoked'].includes(errorCode(error))) markExpired(errorCode(error));
      else showLive(t('offline'));
    }
  });
  $('conflict-reapply').addEventListener('click', async () => {
    try {
      const result = await relayCall(state.pharmacy, 'intake.load', { capability: state.capability });
      if (!result?.ok) throw { code: result?.code };
      state.revision = result.revision;
      $('conflict').hidden = true;
      state.dirty = true;
      await save({ silent: false });
    } catch (error) {
      if (['intake-expired', 'intake-invalid', 'intake-revoked'].includes(errorCode(error))) markExpired(errorCode(error));
      else showLive(t('offline'));
    }
  });
  $('notify').addEventListener('click', requestNotifications);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.dirty && state.capability) save({ silent: true });
  });
  window.addEventListener('pagehide', () => {
    if (state.dirty && state.capability) save({ silent: true });
  });
  const fromHash = takeTrackingFromHash();
  if (fromHash) {
    setLocale(state.locale, { persist: false });
    openTracking(fromHash);
  } else {
    view('lookup');
  }
}

init();
