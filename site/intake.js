// Accountless public intake and read-only tracking, served by the central relay origin. The page
// encrypts every request to one pharmacy's published key; the relay only forwards opaque envelopes.
// Public self-start uses the owner-approved trust model: the platform directory supplies the pharmacy
// key, the page only requires the directory label to equal the fingerprint of the JWK it encrypts to,
// and the connector's token is obtained through intake.verifyKey. That is not independent key
// verification; a malicious origin could substitute a coherent key. Tracking links carry the key id of
// the session that issued them, so the bearer token is never sent to a directory-discovered key. Staff
// and invitation flows keep their independent anchors. No unverified default.
import { sealRequest, openResponse } from '/relay/v1/envelope.js';
import { actualKeyId, normalizeKeyId } from '/relay/v1/relay-browser.js';
import { buildCallbackIcs, googleCalendarUrl } from '/relay/v1/ics.js';
import { deriveRamq } from '/relay/v1/ramq.js';
import { parseWeightInput, parseHeightInput, formatWeightDual, formatHeightDual } from '/relay/v1/clinical-metrics.js';
import { formatLiveRamq, formatLivePhone, attachLiveFormatter } from '/relay/v1/input-format.js';
import { enhanceDateInput } from '/date-input.js';
import { handoffCopy } from '/consultation-handoff-copy.js';
import { bindHandoff, closedHandoff, drawHandoff, handoffFetch } from '/consultation-handoff.js';
import { clearDraft, readContact, readDraft, saveDraft, saveLocalHandoff } from '/consultation-local.js';
import { followupCopy, followupDate } from '/consultation-followup-copy.js';

const $ = (id) => document.getElementById(id);
const PUBLIC_OPERATIONS = new Set(['intake.verifyKey', 'intake.create', 'intake.load', 'intake.save', 'intake.submit', 'intake.slots', 'tracking.status']);
const LANGUAGE_NAMES = { fr: 'Français', en: 'English', vi: 'Tiếng Việt', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', es: 'Español', el: 'Ελληνικά', it: 'Italiano' };
const LOCALES = Object.keys(LANGUAGE_NAMES);
const STEP_COUNTER = {
  fr: 'Étape {n} sur 5', en: 'Step {n} of 5', vi: 'Bước {n} trên 5', es: 'Paso {n} de 5',
  el: 'Βήμα {n} από 5', it: 'Passo {n} di 5', 'zh-Hans': '第 {n} 步，共 5 步', 'zh-Hant': '第 {n} 步，共 5 步',
};
const TRACKING_KEY = 'aipharmagent.tracking';
const PENDING_KEY = 'aipharmagent.pending-submit';
const PIN_PREFIX = 'aipharmagent.key.';
const VERIFY_PREFIX = 'aipharmagent.intake.verify.';

// Generic, non-clinical UI strings needed before any pharmacy is selected. All clinical and safety
// wording arrives inside the encrypted definition.
const STATIC = {
  fr: {
    keyMismatch: 'La clé publiée ne correspond pas à son empreinte réelle. N’envoyez rien et appelez la pharmacie à son numéro habituel.', keyCodeLabel: 'Empreinte affichée par cette page', keyCompareSummary: 'Afficher l’empreinte pour la comparer', keyVerifyNote: 'Votre demande sera chiffrée avec la clé que cette plateforme publie pour la pharmacie. La plateforme centrale pourrait techniquement la remplacer : ne poursuivez pas si vous préférez appeler la pharmacie.', keyLoading: 'Chargement de la clé…', keyRequired: 'La clé de la pharmacie n’est pas chargée. Réessayez.', keyChangedVerified: 'La clé de cette pharmacie a changé depuis votre dernier passage. Si vous n’êtes pas à l’origine de ce changement, appelez la pharmacie avant d’envoyer des renseignements.',    formExpiry: 'Formulaire valide jusqu’à', languageLocked: 'La langue ne peut pas être changée pendant que ce formulaire est ouvert.',
    language: 'Langue', title: 'Formulaire',
    intro: 'Aucun compte n’est requis. Pour un service de pharmacie, appelez votre pharmacie à son numéro habituel.',    nonUrgentNotice: 'Urgence : 911. Situation non urgente : Info-Santé 811, option 1.',
    phoneLabel: 'Nom, ville ou numéro de téléphone (facultatif)', lookup: 'Chercher une pharmacie', lookingUp: 'Chargement…',
    noMatch: 'Aucune pharmacie trouvée. Essayez un autre nom, une ville ou un numéro, ou appelez votre pharmacie à son numéro habituel.',
    directoryEmpty: 'Aucune pharmacie n’est affichée pour le moment. Appelez votre pharmacie à son numéro habituel.',
    choose: 'Confirmez votre pharmacie', confirmPharmacy: 'Continuer avec cette pharmacie',
    changePharmacy: 'Changer de pharmacie', required: 'Ce champ est requis.',
    saveError: 'Enregistrement impossible. Réessayez.', offline: 'Connexion interrompue. Réessayez.',
    keyChanged: 'Le code de sécurité de la pharmacie a changé. N’envoyez rien avant de l’avoir vérifié par téléphone.',
    expiredRestart: 'Nouveau formulaire avec mes réponses',
    trackingNotFound: 'Lien de suivi invalide. Appelez la pharmacie.',
    trackingKeyMismatch: 'Ce lien de suivi ne correspond pas à la clé publiée par la pharmacie. N’envoyez rien et appelez la pharmacie.',
    trackingLinkOld: 'Ce lien de suivi provient d’une version antérieure et ne peut pas être vérifié. Ouvrez le lien de suivi de votre reçu ou demandez un nouveau lien à la pharmacie.', retry: 'Réessayer',
    errorGeneric: 'Une erreur est survenue. Réessayez.', busy: 'La pharmacie est momentanément occupée. Réessayez plus tard.',
    editAnswer: 'Modifier', skipToContent: 'Aller au contenu', progressLabel: 'Étapes du formulaire', themeLabel: 'Thème', themeSystem: 'Comme mon appareil', themeLight: 'Clair', themeDark: 'Sombre',
  },
  en: {
    keyMismatch: 'The published key does not match its own fingerprint. Send nothing and call the pharmacy at its usual number.', keyCodeLabel: 'Fingerprint shown by this page', keyCompareSummary: 'Show the fingerprint to compare', keyVerifyNote: 'Your request is encrypted with the key this platform publishes for the pharmacy. The central platform could technically replace it; do not continue if you would rather call the pharmacy.', keyLoading: 'Loading the key…', keyRequired: 'The pharmacy key is not loaded. Try again.', keyChangedVerified: 'This pharmacy’s key changed since your last visit. If you did not expect that, call the pharmacy before sending information.',    formExpiry: 'Form valid until', languageLocked: 'The language cannot be changed while this form is open.',
    language: 'Language', title: 'Form',
    intro: 'No account is required. For pharmacy services, call your pharmacy at its usual number.',    nonUrgentNotice: 'Emergency: 911. Non-urgent situation: Info-Santé 811, option 1.',
    phoneLabel: 'Pharmacy name, city or telephone (optional)', lookup: 'Search for a pharmacy', lookingUp: 'Loading…',
    noMatch: 'No pharmacy found. Try another name, city or number, or call your pharmacy at its usual number.',
    directoryEmpty: 'No pharmacy is listed right now. Call your pharmacy at its usual number.',
    choose: 'Confirm your pharmacy', confirmPharmacy: 'Continue with this pharmacy',
    changePharmacy: 'Change pharmacy', required: 'This field is required.',
    saveError: 'Could not save. Try again.', offline: 'Connection interrupted. Try again.',
    keyChanged: 'The pharmacy security code changed. Do not send anything before checking it by telephone.',
    expiredRestart: 'New form with my answers',
    trackingNotFound: 'Tracking link invalid. Call the pharmacy.',
    trackingKeyMismatch: 'This tracking link does not match the key the pharmacy publishes. Send nothing and call the pharmacy.',
    trackingLinkOld: 'This tracking link comes from an earlier version and cannot be verified. Open the tracking link in your receipt or ask the pharmacy for a new link.', retry: 'Try again',
    errorGeneric: 'Something went wrong. Try again.', busy: 'The pharmacy is momentarily busy. Try again later.',
    editAnswer: 'Edit', skipToContent: 'Skip to content', progressLabel: 'Form steps', themeLabel: 'Theme', themeSystem: 'Match my device', themeLight: 'Light', themeDark: 'Dark',
  },
  vi: {
    keyMismatch: 'Khóa đã công bố không khớp với dấu vân tay thực của nó. Không gửi gì và hãy gọi nhà thuốc theo số thường dùng.', keyCodeLabel: 'Dấu vân tay hiển thị trên trang này', keyCompareSummary: 'Hiện dấu vân tay để so sánh', keyVerifyNote: 'Yêu cầu của bạn được mã hóa bằng khóa mà nền tảng này công bố cho nhà thuốc. Nền tảng trung tâm có thể thay thế khóa đó về mặt kỹ thuật; đừng tiếp tục nếu bạn muốn gọi nhà thuốc.', keyLoading: 'Đang tải khóa…', keyRequired: 'Chưa tải được khóa của nhà thuốc. Hãy thử lại.', keyChangedVerified: 'Khóa của nhà thuốc này đã thay đổi kể từ lần trước. Nếu bạn không biết về thay đổi này, hãy gọi nhà thuốc trước khi gửi thông tin.',    formExpiry: 'Biểu mẫu có hiệu lực đến', languageLocked: 'Không thể đổi ngôn ngữ khi biểu mẫu đang mở.',
    language: 'Ngôn ngữ', title: 'Biểu mẫu', intro: 'Không cần tài khoản. Để được phục vụ, hãy gọi số điện thoại thường dùng của nhà thuốc.',    nonUrgentNotice: 'Khẩn cấp: 911. Không khẩn cấp: Info-Santé 811, lựa chọn 1.',
    phoneLabel: 'Tên, thành phố hoặc số điện thoại (không bắt buộc)', lookup: 'Tìm nhà thuốc', lookingUp: 'Đang tìm…',
    noMatch: 'Không tìm thấy nhà thuốc nào. Hãy thử tên, thành phố hoặc số khác, hoặc gọi nhà thuốc theo số thường dùng.',
    directoryEmpty: 'Hiện không có nhà thuốc nào được hiển thị. Hãy gọi nhà thuốc theo số thường dùng.',
    choose: 'Xác nhận nhà thuốc', confirmPharmacy: 'Tiếp tục với nhà thuốc này', changePharmacy: 'Đổi nhà thuốc',
    required: 'Trường này là bắt buộc.', saveError: 'Không lưu được. Thử lại.', offline: 'Mất kết nối. Thử lại.',
    keyChanged: 'Mã bảo mật của nhà thuốc đã thay đổi. Không gửi gì trước khi kiểm tra qua điện thoại.',
    expiredRestart: 'Biểu mẫu mới với câu trả lời của tôi',
    trackingNotFound: 'Liên kết theo dõi không hợp lệ. Gọi nhà thuốc.',
    trackingKeyMismatch: 'Liên kết theo dõi này không khớp với khóa mà nhà thuốc công bố. Không gửi gì và hãy gọi nhà thuốc.',
    trackingLinkOld: 'Liên kết theo dõi này từ phiên bản trước và không thể xác minh. Hãy mở liên kết trong biên nhận của bạn hoặc yêu cầu nhà thuốc cấp liên kết mới.', retry: 'Thử lại',
    errorGeneric: 'Đã xảy ra lỗi. Thử lại.', busy: 'Nhà thuốc đang bận. Thử lại sau.', editAnswer: 'Sửa', skipToContent: 'Chuyển đến nội dung', progressLabel: 'Các bước biểu mẫu', themeLabel: 'Giao diện', themeSystem: 'Theo thiết bị của tôi', themeLight: 'Sáng', themeDark: 'Tối',
  },
  es: {
    keyMismatch: 'La clave publicada no coincide con su propia huella. No envíe nada y llame a la farmacia a su número habitual.', keyCodeLabel: 'Huella mostrada por esta página', keyCompareSummary: 'Mostrar la huella para compararla', keyVerifyNote: 'Su solicitud se cifra con la clave que esta plataforma publica para la farmacia. La plataforma central podría sustituirla técnicamente; no continúe si prefiere llamar a la farmacia.', keyLoading: 'Cargando la clave…', keyRequired: 'La clave de la farmacia no está cargada. Inténtelo de nuevo.', keyChangedVerified: 'La clave de esta farmacia cambió desde su última visita. Si no esperaba ese cambio, llame a la farmacia antes de enviar información.',    formExpiry: 'Formulario válido hasta', languageLocked: 'No se puede cambiar el idioma con el formulario abierto.',
    language: 'Idioma', title: 'Formulario', intro: 'No se requiere cuenta. Para un servicio, llame a su farmacia al número habitual.',    nonUrgentNotice: 'Emergencia: 911. Situación no urgente: Info-Santé 811, opción 1.',
    phoneLabel: 'Nombre, ciudad o teléfono (facultativo)', lookup: 'Buscar una farmacia', lookingUp: 'Buscando…',
    noMatch: 'No se encontró ninguna farmacia. Pruebe otro nombre, ciudad o número, o llame a su farmacia al número habitual.',
    directoryEmpty: 'No hay ninguna farmacia visible por el momento. Llame a su farmacia a su número habitual.',
    choose: 'Confirme su farmacia', confirmPharmacy: 'Continuar con esta farmacia', changePharmacy: 'Cambiar de farmacia',
    required: 'Campo obligatorio.', saveError: 'No se pudo guardar. Inténtelo de nuevo.', offline: 'Conexión interrumpida. Inténtelo de nuevo.',
    keyChanged: 'El código de seguridad de la farmacia cambió. No envíe nada antes de verificarlo por teléfono.',
    expiredRestart: 'Nuevo formulario con mis respuestas',
    trackingNotFound: 'Enlace de seguimiento no válido. Llame a la farmacia.',
    trackingKeyMismatch: 'Este enlace de seguimiento no coincide con la clave que publica la farmacia. No envíe nada y llame a la farmacia.',
    trackingLinkOld: 'Este enlace de seguimiento proviene de una versión anterior y no se puede verificar. Abra el enlace de su recibo o pida a la farmacia un enlace nuevo.', retry: 'Reintentar',
    errorGeneric: 'Se produjo un error. Inténtelo de nuevo.', busy: 'La farmacia está ocupada. Inténtelo más tarde.', editAnswer: 'Editar', skipToContent: 'Ir al contenido', progressLabel: 'Pasos del formulario', themeLabel: 'Tema', themeSystem: 'Como mi dispositivo', themeLight: 'Claro', themeDark: 'Oscuro',
  },
  el: {
    keyMismatch: 'Το δημοσιευμένο κλειδί δεν ταιριάζει με το πραγματικό του αποτύπωμα. Μην στείλετε τίποτα και καλέστε το φαρμακείο στον συνήθη αριθμό.', keyCodeLabel: 'Αποτύπωμα που εμφανίζει αυτή η σελίδα', keyCompareSummary: 'Εμφάνιση αποτυπώματος για σύγκριση', keyVerifyNote: 'Το αίτημά σας κρυπτογραφείται με το κλειδί που δημοσιεύει αυτή η πλατφόρμα για το φαρμακείο. Η κεντρική πλατφόρμα θα μπορούσε τεχνικά να το αντικαταστήσει· μην συνεχίσετε αν προτιμάτε να καλέσετε το φαρμακείο.', keyLoading: 'Φόρτωση κλειδιού…', keyRequired: 'Το κλειδί του φαρμακείου δεν φορτώθηκε. Δοκιμάστε ξανά.', keyChangedVerified: 'Το κλειδί αυτού του φαρμακείου άλλαξε από την τελευταία σας επίσκεψη. Αν δεν περιμένατε αυτή την αλλαγή, καλέστε το φαρμακείο πριν στείλετε πληροφορίες.',    formExpiry: 'Η φόρμα ισχύει έως', languageLocked: 'Η γλώσσα δεν αλλάζει όσο η φόρμα είναι ανοιχτή.',
    language: 'Γλώσσα', title: 'Φόρμα', intro: 'Δεν απαιτείται λογαριασμός. Για εξυπηρέτηση καλέστε το φαρμακείο σας στον συνηθισμένο αριθμό του.',    nonUrgentNotice: 'Επείγον: 911. Μη επείγουσα κατάσταση: Info-Santé 811, επιλογή 1.',
    phoneLabel: 'Όνομα, πόλη ή τηλέφωνο (προαιρετικό)', lookup: 'Αναζήτηση φαρμακείου', lookingUp: 'Αναζήτηση…',
    noMatch: 'Δεν βρέθηκε φαρμακείο. Δοκιμάστε άλλο όνομα, πόλη ή αριθμό ή καλέστε το φαρμακείο στον συνήθη αριθμό του.',
    directoryEmpty: 'Δεν εμφανίζεται κανένα φαρμακείο αυτή τη στιγμή. Καλέστε το φαρμακείο στον συνήθη αριθμό του.',
    choose: 'Επιβεβαιώστε το φαρμακείο', confirmPharmacy: 'Συνέχεια με αυτό το φαρμακείο', changePharmacy: 'Αλλαγή φαρμακείου',
    required: 'Το πεδίο είναι υποχρεωτικό.', saveError: 'Η αποθήκευση απέτυχε. Δοκιμάστε ξανά.', offline: 'Η σύνδεση διακόπηκε. Δοκιμάστε ξανά.',
    keyChanged: 'Ο κωδικός ασφαλείας του φαρμακείου άλλαξε. Μην στείλετε τίποτα πριν τον ελέγξετε τηλεφωνικά.',
    expiredRestart: 'Νέα φόρμα με τις απαντήσεις μου',
    trackingNotFound: 'Μη έγκυρος σύνδεσμος. Καλέστε το φαρμακείο.',
    trackingKeyMismatch: 'Αυτός ο σύνδεσμος παρακολούθησης δεν ταιριάζει με το κλειδί που δημοσιεύει το φαρμακείο. Μην στείλετε τίποτα και καλέστε το φαρμακείο.',
    trackingLinkOld: 'Αυτός ο σύνδεσμος προέρχεται από παλαιότερη έκδοση και δεν μπορεί να επαληθευτεί. Ανοίξτε τον σύνδεσμο της απόδειξής σας ή ζητήστε νέο σύνδεσμο από το φαρμακείο.', retry: 'Δοκιμάστε ξανά',
    errorGeneric: 'Παρουσιάστηκε σφάλμα. Δοκιμάστε ξανά.', busy: 'Το φαρμακείο είναι προσωρινά απασχολημένο. Δοκιμάστε αργότερα.', editAnswer: 'Επεξεργασία', skipToContent: 'Μετάβαση στο περιεχόμενο', progressLabel: 'Βήματα φόρμας', themeLabel: 'Θέμα', themeSystem: 'Όπως η συσκευή μου', themeLight: 'Ανοιχτό', themeDark: 'Σκούρο',
  },
  it: {
    keyMismatch: 'La chiave pubblicata non corrisponde alla sua impronta reale. Non inviare nulla e chiama la farmacia al suo numero abituale.', keyCodeLabel: 'Impronta mostrata da questa pagina', keyCompareSummary: 'Mostra l’impronta per confrontarla', keyVerifyNote: 'La tua richiesta è cifrata con la chiave che questa piattaforma pubblica per la farmacia. La piattaforma centrale potrebbe tecnicamente sostituirla; non continuare se preferisci chiamare la farmacia.', keyLoading: 'Caricamento della chiave…', keyRequired: 'La chiave della farmacia non è caricata. Riprova.', keyChangedVerified: 'La chiave di questa farmacia è cambiata dalla tua ultima visita. Se non te lo aspettavi, chiama la farmacia prima di inviare informazioni.',    formExpiry: 'Modulo valido fino al', languageLocked: 'La lingua non può essere cambiata con il modulo aperto.',
    language: 'Lingua', title: 'Modulo', intro: 'Nessun account richiesto. Per assistenza chiama la tua farmacia al numero abituale.',    nonUrgentNotice: 'Emergenza: 911. Situazione non urgente: Info-Santé 811, opzione 1.',
    phoneLabel: 'Nome, città o telefono (facoltativo)', lookup: 'Cerca una farmacia', lookingUp: 'Ricerca…',
    noMatch: 'Nessuna farmacia trovata. Prova un altro nome, città o numero, oppure chiama la farmacia al suo numero abituale.',
    directoryEmpty: 'Nessuna farmacia è mostrata al momento. Chiama la farmacia al suo numero abituale.',
    choose: 'Conferma la farmacia', confirmPharmacy: 'Continua con questa farmacia', changePharmacy: 'Cambia farmacia',
    required: 'Campo obbligatorio.', saveError: 'Salvataggio non riuscito. Riprova.', offline: 'Connessione interrotta. Riprova.',
    keyChanged: 'Il codice di sicurezza della farmacia è cambiato. Non inviare nulla prima di averlo verificato al telefono.',
    expiredRestart: 'Nuovo modulo con le mie risposte',
    trackingNotFound: 'Link non valido. Chiama la farmacia.',
    trackingKeyMismatch: 'Questo link di monitoraggio non corrisponde alla chiave pubblicata dalla farmacia. Non inviare nulla e chiama la farmacia.',
    trackingLinkOld: 'Questo link proviene da una versione precedente e non può essere verificato. Apri il link della ricevuta o chiedi alla farmacia un nuovo link.', retry: 'Riprova',
    errorGeneric: 'Si è verificato un errore. Riprova.', busy: 'La farmacia è momentaneamente occupata. Riprova più tardi.', editAnswer: 'Modifica', skipToContent: 'Vai al contenuto', progressLabel: 'Passaggi del modulo', themeLabel: 'Tema', themeSystem: 'Come il mio dispositivo', themeLight: 'Chiaro', themeDark: 'Scuro',
  },
  'zh-Hans': {
    keyMismatch: '已发布的密钥与其真实指纹不符。请勿发送任何内容，并拨打药房常用电话。', keyCodeLabel: '本页显示的指纹', keyCompareSummary: '显示指纹以便核对', keyVerifyNote: '您的请求将使用本平台为该药房公布的密钥加密。中央平台在技术上可能替换该密钥；如果您更愿意致电药房，请不要继续。', keyLoading: '正在加载密钥…', keyRequired: '药房密钥未加载。请重试。', keyChangedVerified: '自您上次访问以来，该药房的密钥已更改。如果您没有预期此更改，请在发送信息前致电药房。',    formExpiry: '表格有效期至', languageLocked: '表格打开时无法更改语言。',
    language: '语言', title: '在线表格', intro: '无需账户。如需药房服务，请拨打您常用的药房电话。',    nonUrgentNotice: '紧急情况：911。非紧急情况：Info-Santé 811，选项 1。',
    phoneLabel: '药房名称、城市或电话号码（可选）', lookup: '查找药房', lookingUp: '搜索中…',
    noMatch: '未找到匹配的药房。请尝试其他名称、城市或号码，或拨打您常用的药房电话。',
    directoryEmpty: '目前没有显示的药房。请拨打您常用的药房电话。',
    choose: '确认您的药房', confirmPharmacy: '使用此药房继续', changePharmacy: '更换药房',
    required: '此项必填。', saveError: '无法保存。请重试。', offline: '连接中断。请重试。',
    keyChanged: '药房安全码已更改。在电话核实前请不要发送任何内容。',
    expiredRestart: '用我的答案新建表格',
    trackingNotFound: '跟踪链接无效。请致电药房。',
    trackingKeyMismatch: '此跟踪链接与药房公布的密钥不匹配。请勿发送任何内容，并致电药房。',
    trackingLinkOld: '此跟踪链接来自较早版本，无法验证。请打开收据中的跟踪链接，或向药房索取新链接。', retry: '重试',
    errorGeneric: '发生错误。请重试。', busy: '药房暂时繁忙。请稍后再试。', editAnswer: '修改', skipToContent: '跳到内容', progressLabel: '表单步骤', themeLabel: '主题', themeSystem: '跟随我的设备', themeLight: '浅色', themeDark: '深色',
  },
  'zh-Hant': {
    keyMismatch: '已發佈的金鑰與其真實指紋不符。請勿傳送任何內容，並撥打藥局常用電話。', keyCodeLabel: '本頁顯示的指紋', keyCompareSummary: '顯示指紋以便核對', keyVerifyNote: '您的請求將使用本平台為該藥局公開的金鑰加密。中央平台在技術上可能替換該金鑰；如果您更願意致電藥局，請不要繼續。', keyLoading: '正在載入金鑰…', keyRequired: '藥局金鑰未載入。請重試。', keyChangedVerified: '自您上次造訪以來，該藥局的金鑰已變更。如果您沒有預期此變更，請在傳送資訊前致電藥局。',    formExpiry: '表格有效期至', languageLocked: '表格開啟時無法變更語言。',
    language: '語言', title: '線上表格', intro: '無需帳戶。如需藥局服務，請撥打您常用的藥局電話。',    nonUrgentNotice: '緊急情況：911。非緊急情況：Info-Santé 811，選項 1。',
    phoneLabel: '藥局名稱、城市或電話號碼（選填）', lookup: '尋找藥局', lookingUp: '搜尋中…',
    noMatch: '找不到符合的藥局。請嘗試其他名稱、城市或號碼，或撥打您常用的藥局電話。',
    directoryEmpty: '目前沒有顯示的藥局。請撥打您常用的藥局電話。',
    choose: '確認您的藥局', confirmPharmacy: '使用此藥局繼續', changePharmacy: '更換藥局',
    required: '此欄必填。', saveError: '無法儲存。請重試。', offline: '連線中斷。請重試。',
    keyChanged: '藥局安全碼已變更。在電話核實前請勿傳送任何內容。',
    expiredRestart: '用我的答案建立新表格',
    trackingNotFound: '追蹤連結無效。請致電藥局。',
    trackingKeyMismatch: '此追蹤連結與藥局公開的金鑰不符。請勿傳送任何內容，並致電藥局。',
    trackingLinkOld: '此追蹤連結來自較早版本，無法驗證。請開啟收據中的追蹤連結，或向藥局索取新連結。', retry: '重試',
    errorGeneric: '發生錯誤。請重試。', busy: '藥局暫時忙碌。請稍後再試。', editAnswer: '修改', skipToContent: '跳至內容', progressLabel: '表單步驟', themeLabel: '主題', themeSystem: '跟隨我的裝置', themeLight: '淺色', themeDark: '深色',
  },
};

// Open-slot choice at the review stage. The labels are patient-facing in all eight locales; the
// connector returns only ids and timestamps, never a patient or staff field.
const SLOT_COPY = {
  fr: {
    slotTitle: 'Choisir une plage de consultation',
    slotNote: 'Si la plage choisie est déjà prise, votre demande reste en liste d’attente.',
    slotWaitlist: 'Dès que possible (liste d’attente)',
    slotLoading: 'Chargement des plages libres…',
    slotUnavailable: 'Aucune plage libre pour le moment; votre demande ira en liste d’attente.',
    slotBooked: 'Plage confirmée',
    slotConflict: 'La plage choisie vient d’être prise. Votre demande est enregistrée en liste d’attente.',
    slotWaitingNotice: 'Votre demande est en liste d’attente; la pharmacie vous appellera pour fixer une heure.',
  },
  en: {
    slotTitle: 'Choose a consultation time',
    slotNote: 'If the chosen slot is already taken, your request stays on the waiting list.',
    slotWaitlist: 'As soon as possible (waiting list)',
    slotLoading: 'Loading open slots…',
    slotUnavailable: 'No open slot right now; your request will go on the waiting list.',
    slotBooked: 'Confirmed time',
    slotConflict: 'The chosen time was just taken. Your request is recorded on the waiting list.',
    slotWaitingNotice: 'Your request is on the waiting list; the pharmacy will call you to set a time.',
  },
  vi: {
    slotTitle: 'Chọn khung giờ tư vấn',
    slotNote: 'Nếu khung giờ đã bị lấy, yêu cầu của bạn sẽ vào danh sách chờ.',
    slotWaitlist: 'Sớm nhất có thể (danh sách chờ)',
    slotLoading: 'Đang tải khung giờ trống…',
    slotUnavailable: 'Hiện không có khung giờ trống; yêu cầu sẽ vào danh sách chờ.',
    slotBooked: 'Khung giờ đã xác nhận',
    slotConflict: 'Khung giờ vừa bị lấy. Yêu cầu của bạn đã được ghi vào danh sách chờ.',
    slotWaitingNotice: 'Yêu cầu của bạn đang ở danh sách chờ; nhà thuốc sẽ gọi để hẹn giờ.',
  },
  es: {
    slotTitle: 'Elegir una franja de consulta',
    slotNote: 'Si la franja elegida ya está ocupada, su solicitud queda en lista de espera.',
    slotWaitlist: 'Lo antes posible (lista de espera)',
    slotLoading: 'Cargando franjas libres…',
    slotUnavailable: 'No hay franjas libres por ahora; su solicitud irá a la lista de espera.',
    slotBooked: 'Franja confirmada',
    slotConflict: 'La franja elegida acaba de ocuparse. Su solicitud queda en lista de espera.',
    slotWaitingNotice: 'Su solicitud está en lista de espera; la farmacia le llamará para fijar una hora.',
  },
  el: {
    slotTitle: 'Επιλέξτε ώρα συμβουλευτικής',
    slotNote: 'Αν η ώρα έχει ήδη κρατηθεί, το αίτημά σας μένει στη λίστα αναμονής.',
    slotWaitlist: 'Το συντομότερο δυνατό (λίστα αναμονής)',
    slotLoading: 'Φόρτωση διαθέσιμων ωρών…',
    slotUnavailable: 'Δεν υπάρχει διαθέσιμη ώρα τώρα· το αίτημα θα πάει στη λίστα αναμονής.',
    slotBooked: 'Επιβεβαιωμένη ώρα',
    slotConflict: 'Η ώρα μόλις κρατήθηκε. Το αίτημά σας καταχωρίστηκε στη λίστα αναμονής.',
    slotWaitingNotice: 'Το αίτημά σας είναι στη λίστα αναμονής· το φαρμακείο θα σας καλέσει για ώρα.',
  },
  it: {
    slotTitle: 'Scegli una fascia di consultazione',
    slotNote: 'Se la fascia scelta è già occupata, la richiesta resta in lista d’attesa.',
    slotWaitlist: 'Il prima possibile (lista d’attesa)',
    slotLoading: 'Caricamento fasce libere…',
    slotUnavailable: 'Nessuna fascia libera al momento; la richiesta andrà in lista d’attesa.',
    slotBooked: 'Fascia confermata',
    slotConflict: 'La fascia scelta è appena stata occupata. La richiesta è registrata in lista d’attesa.',
    slotWaitingNotice: 'La richiesta è in lista d’attesa; la farmacia la chiamerà per fissare un orario.',
  },
  'zh-Hans': {
    slotTitle: '选择咨询时段',
    slotNote: '若所选时段已被占用，您的请求将进入等候名单。',
    slotWaitlist: '尽快（等候名单）',
    slotLoading: '正在加载可用时段…',
    slotUnavailable: '目前没有可用时段；您的请求将进入等候名单。',
    slotBooked: '已确认时段',
    slotConflict: '所选时段刚被占用。您的请求已记录在等候名单。',
    slotWaitingNotice: '您的请求已进入等候名单；药房会致电与您确定时间。',
  },
  'zh-Hant': {
    slotTitle: '選擇諮詢時段',
    slotNote: '若所選時段已被佔用，您的請求將進入等候名單。',
    slotWaitlist: '儘快（等候名單）',
    slotLoading: '正在載入可用時段…',
    slotUnavailable: '目前沒有可用時段；您的請求將進入等候名單。',
    slotBooked: '已確認時段',
    slotConflict: '所選時段剛被佔用。您的請求已記錄在等候名單。',
    slotWaitingNotice: '您的請求已進入等候名單；藥局會致電與您確定時間。',
  },
};
for (const [locale, copy] of Object.entries(SLOT_COPY)) Object.assign(STATIC[locale], copy);

// Compact identity helpers: date parts, the default "no allergies" choice and the receipt view link.
const FIELD_UI = {
  fr: { yearLabel: 'Année', monthLabel: 'Mois', dayLabel: 'Jour', allergyNone: 'Aucune', intoleranceNone: 'Aucune', yesChoice: 'Oui', finishEditing: 'Terminer', sexRequired: 'Indiquez votre sexe.', sexPlaceholder: 'Choisir', viewRequest: 'Voir ma demande', dueDateRequired: 'Indiquez la date d’accouchement prévue.' },
  en: { yearLabel: 'Year', monthLabel: 'Month', dayLabel: 'Day', allergyNone: 'None', intoleranceNone: 'None', yesChoice: 'Yes', finishEditing: 'Finish', sexRequired: 'Select your sex.', sexPlaceholder: 'Choose', viewRequest: 'View my request', dueDateRequired: 'Enter the expected due date.' },
  vi: { yearLabel: 'Năm', monthLabel: 'Tháng', dayLabel: 'Ngày', allergyNone: 'Không có', intoleranceNone: 'Không có', yesChoice: 'Có', finishEditing: 'Hoàn tất', sexRequired: 'Chọn giới tính.', sexPlaceholder: 'Chọn', viewRequest: 'Xem yêu cầu của tôi', dueDateRequired: 'Nhập ngày dự sinh.' },
  es: { yearLabel: 'Año', monthLabel: 'Mes', dayLabel: 'Día', allergyNone: 'Ninguna', intoleranceNone: 'Ninguna', yesChoice: 'Sí', finishEditing: 'Terminar', sexRequired: 'Indique su sexo.', sexPlaceholder: 'Elegir', viewRequest: 'Ver mi solicitud', dueDateRequired: 'Indique la fecha probable de parto.' },
  el: { yearLabel: 'Έτος', monthLabel: 'Μήνας', dayLabel: 'Ημέρα', allergyNone: 'Κανένα', intoleranceNone: 'Κανένα', yesChoice: 'Ναι', finishEditing: 'Ολοκλήρωση', sexRequired: 'Επιλέξτε φύλο.', sexPlaceholder: 'Επιλογή', viewRequest: 'Προβολή αιτήματος', dueDateRequired: 'Εισαγάγετε την αναμενόμενη ημερομηνία τοκετού.' },
  it: { yearLabel: 'Anno', monthLabel: 'Mese', dayLabel: 'Giorno', allergyNone: 'Nessuna', intoleranceNone: 'Nessuna', yesChoice: 'Sì', finishEditing: 'Termina', sexRequired: 'Indichi il sesso.', sexPlaceholder: 'Scegli', viewRequest: 'Vedi la mia richiesta', dueDateRequired: 'Indichi la data presunta del parto.' },
  'zh-Hans': { yearLabel: '年', monthLabel: '月', dayLabel: '日', allergyNone: '无', intoleranceNone: '无', yesChoice: '是', finishEditing: '完成', sexRequired: '请选择性别。', sexPlaceholder: '选择', viewRequest: '查看我的请求', dueDateRequired: '请输入预产期。' },
  'zh-Hant': { yearLabel: '年', monthLabel: '月', dayLabel: '日', allergyNone: '無', intoleranceNone: '無', yesChoice: '是', finishEditing: '完成', sexRequired: '請選擇性別。', sexPlaceholder: '選擇', viewRequest: '查看我的請求', dueDateRequired: '請輸入預產期。' },
};
for (const [locale, copy] of Object.entries(FIELD_UI)) Object.assign(STATIC[locale], copy);

// Additions for the directory list, the prior-file question and the staged form. The eight patient
// locales stay available; fr/en are authored and the other six are machine drafts like the rest.
const EXTRA = {
  fr: {
    searchPlaceholder: 'Nom, ville ou téléphone', searchHint: 'Laissez vide pour voir la liste.',
    lookupError: 'La recherche est temporairement indisponible. Réessayez ou appelez votre pharmacie à son numéro habituel.',
    priorTitle: 'Votre dossier à cette pharmacie',
    priorLegend: 'Avez-vous déjà un dossier à cette pharmacie?', priorYes: 'Oui, j’ai déjà un dossier',
    priorNo: 'Non, pas encore', priorUnsure: 'Je ne sais pas',
    priorRecommendation: 'Si vous n’avez pas encore de dossier, votre pharmacie actuelle connaît déjà vos médicaments et peut traiter votre demande plus rapidement. Vous pouvez tout de même continuer pour demander l’ouverture d’un dossier à la pharmacie choisie; elle vérifiera avant de répondre.',
    priorUnsureNote: 'La pharmacie vérifiera votre dossier avant de vous répondre.', priorRequired: 'Choisissez une réponse.',
    priorContinue: 'Continuer', stageBack: '← Retour', stageNext: 'Continuer →',
    reviewTitle: 'Relire mes réponses', reviewEmpty: 'Aucune réponse pour le moment.',
    callPharmacy: 'Appeler la pharmacie', notifyOpen: 'M’avertir (page ouverte)',
    priorDraftNotice: 'Vos réponses sont chiffrées et enregistrées temporairement à la pharmacie choisie pendant que vous remplissez le formulaire; rien n’est envoyé avant « Envoyer à la pharmacie ».',
    showMore: 'Afficher plus',
    notAccepting: 'Cette pharmacie ne prend pas de nouvelles demandes en ce moment. Appelez-la directement.',
  },
  en: {
    searchPlaceholder: 'Name, city or telephone', searchHint: 'Leave blank to see the list.',
    lookupError: 'Search is temporarily unavailable. Try again or call your pharmacy at its usual number.',
    priorTitle: 'Your file at this pharmacy',
    priorLegend: 'Do you already have a file at this pharmacy?', priorYes: 'Yes, I already have a file',
    priorNo: 'No, not yet', priorUnsure: 'I don’t know',
    priorRecommendation: 'If you do not have a file yet, your current pharmacy already knows your medications and may handle your request faster. You can still continue to request that the chosen pharmacy open a file; it will verify before responding.',
    priorUnsureNote: 'The pharmacy will check your file before responding.', priorRequired: 'Choose an answer.',
    priorContinue: 'Continue', stageBack: '← Back', stageNext: 'Continue →',
    reviewTitle: 'Review my answers', reviewEmpty: 'No answer yet.',
    callPharmacy: 'Call the pharmacy', notifyOpen: 'Notify me (page open)',
    priorDraftNotice: 'Your answers are encrypted and saved temporarily at the selected pharmacy while you fill the form; nothing is submitted until you press “Send to the pharmacy”.',
    showMore: 'Show more',
    notAccepting: 'This pharmacy is not accepting new requests right now. Please call it directly.',
  },
  vi: {
    searchPlaceholder: 'Tên, thành phố hoặc điện thoại', searchHint: 'Để trống để xem danh sách.',
    lookupError: 'Tìm kiếm tạm thời không khả dụng. Hãy thử lại hoặc gọi nhà thuốc theo số thường dùng.',
    priorTitle: 'Hồ sơ của bạn tại nhà thuốc này',
    priorLegend: 'Bạn đã có hồ sơ tại nhà thuốc này chưa?', priorYes: 'Có, tôi đã có hồ sơ',
    priorNo: 'Chưa có', priorUnsure: 'Tôi không biết',
    priorRecommendation: 'Nếu chưa có hồ sơ, nhà thuốc hiện tại đã biết thuốc của bạn và có thể xử lý nhanh hơn. Bạn vẫn có thể tiếp tục với nhà thuốc đã chọn.',
    priorUnsureNote: 'Nhà thuốc sẽ kiểm tra hồ sơ trước khi trả lời.', priorRequired: 'Hãy chọn một câu trả lời.',
    priorContinue: 'Tiếp tục', stageBack: '← Quay lại', stageNext: 'Tiếp tục →',
    reviewTitle: 'Xem lại câu trả lời', reviewEmpty: 'Chưa có câu trả lời.', callPharmacy: 'Gọi nhà thuốc', notifyOpen: 'Thông báo cho tôi (trang đang mở)',
    priorDraftNotice: 'Câu trả lời của bạn được mã hóa và lưu tạm tại nhà thuốc đã chọn trong khi bạn điền biểu mẫu; chỉ gửi khi bạn nhấn “Gửi đến nhà thuốc”.',
    showMore: 'Hiển thị thêm',
    notAccepting: 'Nhà thuốc này hiện không nhận yêu cầu mới. Vui lòng gọi trực tiếp.',
  },
  es: {
    searchPlaceholder: 'Nombre, ciudad o teléfono', searchHint: 'Déjelo en blanco para ver la lista.',
    lookupError: 'La búsqueda no está disponible temporalmente. Inténtelo de nuevo o llame a su farmacia al número habitual.',
    priorTitle: 'Su expediente en esta farmacia',
    priorLegend: '¿Ya tiene un expediente en esta farmacia?', priorYes: 'Sí, ya tengo un expediente',
    priorNo: 'No, todavía no', priorUnsure: 'No lo sé',
    priorRecommendation: 'Si aún no tiene expediente, su farmacia actual ya conoce sus medicamentos y puede tramitar su solicitud más rápido. Aun así puede continuar con la farmacia elegida.',
    priorUnsureNote: 'La farmacia verificará su expediente antes de responder.', priorRequired: 'Elija una respuesta.',
    priorContinue: 'Continuar', stageBack: '← Atrás', stageNext: 'Continuar →',
    reviewTitle: 'Revisar mis respuestas', reviewEmpty: 'Aún no hay respuestas.', callPharmacy: 'Llamar a la farmacia', notifyOpen: 'Avisarme (página abierta)',
    priorDraftNotice: 'Sus respuestas se cifran y se guardan temporalmente en la farmacia elegida mientras completa el formulario; nada se envía hasta que pulse «Enviar a la farmacia».',
    showMore: 'Mostrar más',
    notAccepting: 'Esta farmacia no acepta nuevas solicitudes en este momento. Llámela directamente.',
  },
  el: {
    searchPlaceholder: 'Όνομα, πόλη ή τηλέφωνο', searchHint: 'Αφήστε το κενό για να δείτε τη λίστα.',
    lookupError: 'Η αναζήτηση δεν είναι προσωρινά διαθέσιμη. Δοκιμάστε ξανά ή καλέστε το φαρμακείο στον συνήθη αριθμό του.',
    priorTitle: 'Ο φάκελός σας σε αυτό το φαρμακείο',
    priorLegend: 'Έχετε ήδη φάκελο σε αυτό το φαρμακείο;', priorYes: 'Ναι, έχω ήδη φάκελο',
    priorNo: 'Όχι, όχι ακόμη', priorUnsure: 'Δεν ξέρω',
    priorRecommendation: 'Αν δεν έχετε φάκελο, το σημερινό σας φαρμακείο γνωρίζει ήδη τα φάρμακά σας και μπορεί να χειριστεί το αίτημα πιο γρήγορα. Μπορείτε παρόλα αυτά να συνεχίσετε με το φαρμακείο που επιλέξατε.',
    priorUnsureNote: 'Το φαρμακείο θα ελέγξει τον φάκελό σας πριν απαντήσει.', priorRequired: 'Επιλέξτε απάντηση.',
    priorContinue: 'Συνέχεια', stageBack: '← Πίσω', stageNext: 'Συνέχεια →',
    reviewTitle: 'Έλεγχος των απαντήσεών μου', reviewEmpty: 'Δεν υπάρχουν απαντήσεις ακόμη.', callPharmacy: 'Καλέστε το φαρμακείο', notifyOpen: 'Ειδοποίησέ με (σελίδα ανοιχτή)',
    priorDraftNotice: 'Οι απαντήσεις σας κρυπτογραφούνται και αποθηκεύονται προσωρινά στο επιλεγμένο φαρμακείο όσο συμπληρώνετε τη φόρμα· τίποτα δεν αποστέλλεται πριν πατήσετε «Αποστολή στο φαρμακείο».',
    showMore: 'Εμφάνιση περισσότερων',
    notAccepting: 'Το φαρμακείο δεν δέχεται νέα αιτήματα αυτή τη στιγμή. Καλέστε το απευθείας.',
  },
  it: {
    searchPlaceholder: 'Nome, città o telefono', searchHint: 'Lascia vuoto per vedere l’elenco.',
    lookupError: 'La ricerca non è temporaneamente disponibile. Riprova o chiama la farmacia al suo numero abituale.',
    priorTitle: 'La tua scheda presso questa farmacia',
    priorLegend: 'Hai già una scheda presso questa farmacia?', priorYes: 'Sì, ho già una scheda',
    priorNo: 'No, non ancora', priorUnsure: 'Non lo so',
    priorRecommendation: 'Se non hai ancora una scheda, la tua farmacia attuale conosce già i tuoi farmaci e può gestire la richiesta più rapidamente. Puoi comunque continuare con la farmacia scelta.',
    priorUnsureNote: 'La farmacia verificherà la tua scheda prima di rispondere.', priorRequired: 'Scegli una risposta.',
    priorContinue: 'Continua', stageBack: '← Indietro', stageNext: 'Continua →',
    reviewTitle: 'Rivedi le mie risposte', reviewEmpty: 'Nessuna risposta per ora.', callPharmacy: 'Chiama la farmacia', notifyOpen: 'Avvisami (pagina aperta)',
    priorDraftNotice: 'Le tue risposte sono cifrate e salvate temporaneamente presso la farmacia scelta mentre compili il modulo; nulla viene inviato prima di «Invia alla farmacia».',
    showMore: 'Mostra altro',
    notAccepting: 'Questa farmacia non accetta nuove richieste in questo momento. Chiamala direttamente.',
  },
  'zh-Hans': {
    searchPlaceholder: '名称、城市或电话', searchHint: '留空可查看列表。',
    lookupError: '搜索暂时不可用。请重试或拨打您常用的药房电话。',
    priorTitle: '您在该药房的档案',
    priorLegend: '您在该药房已有档案吗？', priorYes: '是，我已有档案',
    priorNo: '不，还没有', priorUnsure: '我不知道',
    priorRecommendation: '如果您还没有档案，您目前的药房已了解您的用药，可能更快处理您的请求。您仍可选择所选药房继续。',
    priorUnsureNote: '药房会在回复前核实您的档案。', priorRequired: '请选择一项。',
    priorContinue: '继续', stageBack: '← 返回', stageNext: '继续 →',
    reviewTitle: '核对我的回答', reviewEmpty: '尚无回答。', callPharmacy: '致电药房', notifyOpen: '通知我（页面打开时）',
    priorDraftNotice: '填写表格时，您的回答会加密并临时保存在所选药房；在您点击“发送至药房”之前不会提交任何内容。',
    showMore: '显示更多',
    notAccepting: '该药房目前不接受新的请求，请直接致电。',
  },
  'zh-Hant': {
    searchPlaceholder: '名稱、城市或電話', searchHint: '留空可查看列表。',
    lookupError: '搜尋暫時無法使用。請重試或撥打您常用的藥局電話。',
    priorTitle: '您在該藥局的檔案',
    priorLegend: '您在該藥局已有檔案嗎？', priorYes: '是，我已有檔案',
    priorNo: '不，還沒有', priorUnsure: '我不知道',
    priorRecommendation: '如果您還沒有檔案，您目前的藥局已了解您的用藥，可能更快處理您的請求。您仍可選擇所選藥局繼續。',
    priorUnsureNote: '藥局會在回覆前核實您的檔案。', priorRequired: '請選擇一項。',
    priorContinue: '繼續', stageBack: '← 返回', stageNext: '繼續 →',
    reviewTitle: '核對我的回答', reviewEmpty: '尚無回答。', callPharmacy: '致電藥局', notifyOpen: '通知我（頁面開啟時）',
    priorDraftNotice: '填寫表格時，您的回答會加密並暫時保存在所選藥局；在您按下「傳送至藥局」之前不會傳送任何內容。',
    showMore: '顯示更多',
    notAccepting: '該藥局目前不接受新的請求，請直接致電。',
  },
};
for (const [locale, extraCopy] of Object.entries(EXTRA)) Object.assign(STATIC[locale], extraCopy);

// Final confirmation step: the recipient is named explicitly and the send action is bound to the
// pharmacy the case was created with. These strings are UI guidance, not a security control; the
// connector enforces the tenant and case.
const CONFIRM = {
  fr: { sendTo: 'Envoyer à {pharmacy}', recipientChanged: 'La pharmacie a changé. Vérifiez la destination avant d’envoyer.', recipientLabel: 'Destination de votre demande', reviewAgain: 'Vérifiez de nouveau vos réponses avant d’envoyer.' },
  en: { sendTo: 'Send to {pharmacy}', recipientChanged: 'The pharmacy changed. Check the recipient before sending.', recipientLabel: 'Where your request goes', reviewAgain: 'Review your answers again before sending.' },
  vi: { sendTo: 'Gửi đến {pharmacy}', recipientChanged: 'Nhà thuốc đã thay đổi. Hãy kiểm tra nơi nhận trước khi gửi.', recipientLabel: 'Nơi gửi yêu cầu của bạn', reviewAgain: 'Hãy xem lại câu trả lời trước khi gửi.' },
  es: { sendTo: 'Enviar a {pharmacy}', recipientChanged: 'La farmacia cambió. Verifique el destinatario antes de enviar.', recipientLabel: 'Destino de su solicitud', reviewAgain: 'Revise de nuevo sus respuestas antes de enviar.' },
  el: { sendTo: 'Αποστολή στο {pharmacy}', recipientChanged: 'Το φαρμακείο άλλαξε. Ελέγξτε τον παραλήπτη πριν από την αποστολή.', recipientLabel: 'Προορισμός του αιτήματός σας', reviewAgain: 'Ελέγξτε ξανά τις απαντήσεις σας πριν από την αποστολή.' },
  it: { sendTo: 'Invia a {pharmacy}', recipientChanged: 'La farmacia è cambiata. Controlla il destinatario prima di inviare.', recipientLabel: 'Destinazione della tua richiesta', reviewAgain: 'Controlla di nuovo le risposte prima di inviare.' },
  'zh-Hans': { sendTo: '发送至 {pharmacy}', recipientChanged: '药房已更改。发送前请核对接收方。', recipientLabel: '您的请求发送至', reviewAgain: '发送前请再次检查您的回答。' },
  'zh-Hant': { sendTo: '傳送至 {pharmacy}', recipientChanged: '藥局已變更。傳送前請核對接收方。', recipientLabel: '您的請求傳送至', reviewAgain: '傳送前請再次檢查您的回答。' },
};
for (const [locale, copy] of Object.entries(CONFIRM)) Object.assign(STATIC[locale], copy);

// Confirming receipt of an exact submission whose answer was lost. This state is not an expired draft:
// nothing is resent automatically and no replacement case is created until the outcome is authoritative.
const PENDING = {
  fr: {
    pendingTitle: 'Vérification de votre envoi',
    pendingNote: 'La réception n’est pas encore confirmée. Ne renvoyez pas et ne modifiez pas vos réponses : vérifiez d’abord.',
    pendingChecking: 'Vérification de la réception auprès de la pharmacie…',
    pendingRetry: 'Vérifier de nouveau',
    pendingErrored: 'Connexion interrompue. Vos réponses sont conservées; vérifiez de nouveau avant de recommencer.',
    pendingUnknown: 'La réception n’a pas pu être confirmée. Communiquez avec la pharmacie avant toute nouvelle demande.',
    pendingSubmitted: 'Une demande a déjà été enregistrée pour ce formulaire. Ne renvoyez rien : communiquez avec la pharmacie.',
    pendingExpired: 'La pharmacie n’a pas reçu cet envoi (vérifié). Vos réponses sont conservées; vous pouvez continuer avec un nouveau formulaire.',
    storageRequired: 'Impossible d’enregistrer la preuve de cet envoi dans ce navigateur : rien n’a été envoyé. Gardez cette page ouverte, autorisez le stockage de session, ou appelez la pharmacie.',
  },
  en: {
    pendingTitle: 'Checking your send',
    pendingNote: 'Receipt is not confirmed yet. Do not resend or edit your answers: check first.',
    pendingChecking: 'Checking receipt with the pharmacy…',
    pendingRetry: 'Check again',
    pendingErrored: 'Connection interrupted. Your answers are kept; check again before starting over.',
    pendingUnknown: 'Receipt could not be confirmed. Contact the pharmacy before making a new request.',
    pendingSubmitted: 'A request was already recorded for this form. Send nothing: contact the pharmacy.',
    pendingExpired: 'The pharmacy did not receive this send (checked). Your answers are kept; you can continue in a new form.',
    storageRequired: 'This browser could not store the send record, so nothing was sent. Keep this page open, allow session storage, or call the pharmacy.',
  },
  vi: {
    pendingTitle: 'Đang kiểm tra việc gửi của bạn',
    pendingNote: 'Chưa xác nhận được việc nhận. Không gửi lại và không sửa câu trả lời: hãy kiểm tra trước.',
    pendingChecking: 'Đang kiểm tra với nhà thuốc…', pendingRetry: 'Kiểm tra lại',
    pendingErrored: 'Mất kết nối. Câu trả lời được giữ lại; hãy kiểm tra lại trước khi bắt đầu lại.',
    pendingUnknown: 'Không thể xác nhận việc nhận. Hãy liên hệ nhà thuốc trước khi gửi yêu cầu mới.',
    pendingSubmitted: 'Đã có yêu cầu được ghi cho biểu mẫu này. Không gửi lại: hãy liên hệ nhà thuốc.',
    pendingExpired: 'Nhà thuốc chưa nhận được lần gửi này (đã kiểm tra). Câu trả lời được giữ lại; bạn có thể tiếp tục với biểu mẫu mới.',
    storageRequired: 'Trình duyệt không thể lưu bản ghi gửi, nên chưa có gì được gửi. Giữ trang này mở, cho phép lưu phiên, hoặc gọi nhà thuốc.',
  },
  es: {
    pendingTitle: 'Verificando su envío',
    pendingNote: 'La recepción aún no está confirmada. No reenvíe ni modifique sus respuestas: verifique primero.',
    pendingChecking: 'Verificando la recepción con la farmacia…', pendingRetry: 'Verificar de nuevo',
    pendingErrored: 'Conexión interrumpida. Sus respuestas se conservan; verifique de nuevo antes de empezar otra vez.',
    pendingUnknown: 'No se pudo confirmar la recepción. Comuníquese con la farmacia antes de una nueva solicitud.',
    pendingSubmitted: 'Ya se registró una solicitud para este formulario. No envíe nada: comuníquese con la farmacia.',
    pendingExpired: 'La farmacia no recibió este envío (verificado). Sus respuestas se conservan; puede continuar en un formulario nuevo.',
    storageRequired: 'El navegador no pudo guardar el registro del envío, así que no se envió nada. Mantenga esta página abierta, permita el almacenamiento de sesión o llame a la farmacia.',
  },
  el: {
    pendingTitle: 'Έλεγχος της αποστολής σας',
    pendingNote: 'Η παραλαβή δεν έχει επιβεβαιωθεί. Μην ξαναστείλετε και μην αλλάξετε τις απαντήσεις: ελέγξτε πρώτα.',
    pendingChecking: 'Έλεγχος παραλαβής με το φαρμακείο…', pendingRetry: 'Έλεγχος ξανά',
    pendingErrored: 'Η σύνδεση διακόπηκε. Οι απαντήσεις διατηρούνται· ελέγξτε ξανά πριν ξεκινήσετε από την αρχή.',
    pendingUnknown: 'Η παραλαβή δεν επιβεβαιώθηκε. Επικοινωνήστε με το φαρμακείο πριν από νέο αίτημα.',
    pendingSubmitted: 'Έχει ήδη καταχωριστεί αίτημα για αυτή τη φόρμα. Μην στείλετε τίποτα: επικοινωνήστε με το φαρμακείο.',
    pendingExpired: 'Το φαρμακείο δεν παρέλαβε αυτή την αποστολή (ελέγχθηκε). Οι απαντήσεις διατηρούνται· μπορείτε να συνεχίσετε σε νέα φόρμα.',
    storageRequired: 'Το πρόγραμμα περιήγησης δεν μπόρεσε να αποθηκεύσει το αρχείο αποστολής, οπότε δεν στάλθηκε τίποτα. Κρατήστε τη σελίδα ανοιχτή, επιτρέψτε την αποθήκευση συνεδρίας ή καλέστε το φαρμακείο.',
  },
  it: {
    pendingTitle: 'Verifica del tuo invio',
    pendingNote: 'La ricezione non è ancora confermata. Non reinviare e non modificare le risposte: verifica prima.',
    pendingChecking: 'Verifica della ricezione con la farmacia…', pendingRetry: 'Verifica di nuovo',
    pendingErrored: 'Connessione interrotta. Le risposte sono conservate; verifica di nuovo prima di ricominciare.',
    pendingUnknown: 'Non è stato possibile confermare la ricezione. Contatta la farmacia prima di una nuova richiesta.',
    pendingSubmitted: 'Una richiesta è già stata registrata per questo modulo. Non inviare nulla: contatta la farmacia.',
    pendingExpired: 'La farmacia non ha ricevuto questo invio (verificato). Le risposte sono conservate; puoi continuare in un nuovo modulo.',
    storageRequired: 'Il browser non ha potuto salvare la registrazione dell’invio, quindi non è stato inviato nulla. Tieni aperta questa pagina, consenti l’archiviazione di sessione o chiama la farmacia.',
  },
  'zh-Hans': {
    pendingTitle: '正在核对您的发送',
    pendingNote: '尚未确认已收到。请勿重发或修改回答：请先核对。',
    pendingChecking: '正在向药房核对接收情况…', pendingRetry: '再次核对',
    pendingErrored: '连接中断。您的回答已保留；请先再次核对再重新开始。',
    pendingUnknown: '无法确认是否已收到。提出新请求前请先联系药房。',
    pendingSubmitted: '此表格已记录过一项请求。请勿再次发送：请联系药房。',
    pendingExpired: '药房未收到此次发送（已核实）。您的回答已保留；可在新表格中继续。',
    storageRequired: '浏览器无法保存发送记录，因此没有发送任何内容。请保持此页面打开、允许会话存储，或致电药房。',
  },
  'zh-Hant': {
    pendingTitle: '正在核對您的傳送',
    pendingNote: '尚未確認已收到。請勿重傳或修改回答：請先核對。',
    pendingChecking: '正在向藥局核對接收情況…', pendingRetry: '再次核對',
    pendingErrored: '連線中斷。您的回答已保留；請先再次核對再重新開始。',
    pendingUnknown: '無法確認是否已收到。提出新請求前請先聯絡藥局。',
    pendingSubmitted: '此表格已記錄過一項請求。請勿再次傳送：請聯絡藥局。',
    pendingExpired: '藥局未收到此次傳送（已核實）。您的回答已保留；可在新表格中繼續。',
    storageRequired: '瀏覽器無法儲存傳送記錄，因此沒有傳送任何內容。請保持此頁面開啟、允許工作階段儲存，或致電藥局。',
  },
};
for (const [locale, copy] of Object.entries(PENDING)) Object.assign(STATIC[locale], copy);

// Small strings for the prior/pending views and the single-pharmacy confirmation. The language can be
// changed after the form is open, so every one of these views has to be fully localizable.
const UX = {
  fr: {
    homeLabel: 'Accueil PharmaSoins',
    pendingHoldNote: 'Ne fermez pas cette page avant d’avoir vérifié. Aucun nouveau formulaire ne sera créé automatiquement.',
    pharmacistLink: 'Vous êtes pharmacien ? Inscrire votre pharmacie',
    ramqAmbiguous: 'Deux dates sont possibles avec ce numéro. Laquelle est la bonne?',
    ramqDerived: 'Date et sexe dérivés de la RAMQ. Vérifiez.', noRamqLabel: 'Je n’ai pas de carte RAMQ', phoneRequired: 'Indiquez votre numéro de téléphone.', ramqInvalid: 'Vérifiez votre numéro RAMQ.', dobRequired: 'Indiquez votre date de naissance.', addressRequired: 'Indiquez votre adresse.', postalRequired: 'Indiquez un code postal valide (A1A 1A1).', verify: 'Vérifiez.', editRamq: 'Modifier',
  },
  en: {
    homeLabel: 'PharmaSoins home',
    pendingHoldNote: 'Do not close this page before checking. No new form is created automatically.',
    pharmacistLink: 'Are you a pharmacist? Register your pharmacy',
    ramqAmbiguous: 'Two dates are possible with this number. Which one is correct?',
    ramqDerived: 'Date and sex derived from the RAMQ. Please verify.', noRamqLabel: 'I do not have a RAMQ card', phoneRequired: 'Enter your phone number.', ramqInvalid: 'Check your RAMQ number.', dobRequired: 'Enter your date of birth.', addressRequired: 'Enter your address.', postalRequired: 'Enter a valid postal code (A1A 1A1).', verify: 'Please verify.', editRamq: 'Edit',
  },
  vi: {
    homeLabel: 'Trang chủ PharmaSoins',
    pendingHoldNote: 'Không đóng trang này trước khi kiểm tra. Không có biểu mẫu mới nào được tạo tự động.',
    pharmacistLink: 'Bạn là dược sĩ? Đăng ký nhà thuốc của bạn',
    ramqAmbiguous: 'Số này có thể ứng với hai ngày. Ngày nào đúng?',
    ramqDerived: 'Ngày sinh và giới tính suy ra từ RAMQ. Vui lòng kiểm tra.', noRamqLabel: 'Tôi không có thẻ RAMQ', phoneRequired: 'Hãy nhập số điện thoại của bạn.', ramqInvalid: 'Hãy kiểm tra số RAMQ.', dobRequired: 'Hãy nhập ngày sinh.', addressRequired: 'Hãy nhập địa chỉ.', postalRequired: 'Hãy nhập mã bưu chính hợp lệ (A1A 1A1).', verify: 'Vui lòng kiểm tra.', editRamq: 'Sửa',
  },
  es: {
    homeLabel: 'Inicio de PharmaSoins',
    pendingHoldNote: 'No cierre esta página antes de verificar. No se crea un formulario nuevo automáticamente.',
    pharmacistLink: '¿Es farmacéutico? Inscriba su farmacia',
    ramqAmbiguous: 'Dos fechas son posibles con este número. ¿Cuál es la correcta?',
    ramqDerived: 'Fecha y sexo derivados del RAMQ. Verifique.', noRamqLabel: 'No tengo tarjeta RAMQ', phoneRequired: 'Indique su número de teléfono.', ramqInvalid: 'Verifique su número RAMQ.', dobRequired: 'Indique su fecha de nacimiento.', addressRequired: 'Indique su dirección.', postalRequired: 'Indique un código postal válido (A1A 1A1).', verify: 'Verifique.', editRamq: 'Modificar',
  },
  el: {
    homeLabel: 'Αρχική PharmaSoins',
    pendingHoldNote: 'Μην κλείσετε αυτή τη σελίδα πριν ελέγξετε. Δεν δημιουργείται νέα φόρμα αυτόματα.',
    pharmacistLink: 'Είστε φαρμακοποιός; Καταχωρίστε το φαρμακείο σας',
    ramqAmbiguous: 'Δύο ημερομηνίες είναι δυνατές με αυτόν τον αριθμό. Ποια είναι σωστή;',
    ramqDerived: 'Ημερομηνία και φύλο από το RAMQ. Ελέγξτε τα.', noRamqLabel: 'Δεν έχω κάρτα RAMQ', phoneRequired: 'Εισαγάγετε τον αριθμό τηλεφώνου σας.', ramqInvalid: 'Ελέγξτε τον αριθμό RAMQ.', dobRequired: 'Εισαγάγετε την ημερομηνία γέννησης.', addressRequired: 'Εισαγάγετε τη διεύθυνσή σας.', postalRequired: 'Εισαγάγετε έγκυρο ταχυδρομικό κώδικα (A1A 1A1).', verify: 'Ελέγξτε.', editRamq: 'Αλλαγή',
  },
  it: {
    homeLabel: 'Home di PharmaSoins',
    pendingHoldNote: 'Non chiudere questa pagina prima di aver verificato. Nessun nuovo modulo viene creato automaticamente.',
    pharmacistLink: 'Sei un farmacista? Registra la tua farmacia',
    ramqAmbiguous: 'Due date sono possibili con questo numero. Quale è corretta?',
    ramqDerived: 'Data e sesso derivati dal RAMQ. Verifica.', noRamqLabel: 'Non ho una tessera RAMQ', phoneRequired: 'Indichi il suo numero di telefono.', ramqInvalid: 'Verifichi il numero RAMQ.', dobRequired: 'Indichi la data di nascita.', addressRequired: 'Indichi il suo indirizzo.', postalRequired: 'Indichi un codice postale valido (A1A 1A1).', verify: 'Verifichi.', editRamq: 'Modifica',
  },
  'zh-Hans': {
    homeLabel: 'PharmaSoins 首页',
    pendingHoldNote: '核对前请勿关闭此页面。不会自动创建新表格。',
    pharmacistLink: '您是药剂师？注册您的药房',
    ramqAmbiguous: '此号码可能对应两个日期。哪一个是正确的？',
    ramqDerived: '日期和性别来自 RAMQ，请核对。', noRamqLabel: '我没有 RAMQ 卡', phoneRequired: '请输入您的电话号码。', ramqInvalid: '请核对 RAMQ 号码。', dobRequired: '请输入出生日期。', addressRequired: '请输入地址。', postalRequired: '请输入有效的邮政编码（A1A 1A1）。', verify: '请核对。', editRamq: '修改',
  },
  'zh-Hant': {
    homeLabel: 'PharmaSoins 首頁',
    pendingHoldNote: '核對前請勿關閉此頁面。不會自動建立新表格。',
    pharmacistLink: '您是藥師？註冊您的藥局',
    ramqAmbiguous: '此號碼可能對應兩個日期。哪一個是正確的？',
    ramqDerived: '日期和性別來自 RAMQ，請核對。', noRamqLabel: '我沒有 RAMQ 卡', phoneRequired: '請輸入您的電話號碼。', ramqInvalid: '請核對 RAMQ 號碼。', dobRequired: '請輸入出生日期。', addressRequired: '請輸入地址。', postalRequired: '請輸入有效的郵遞區號（A1A 1A1）。', verify: '請核對。', editRamq: '修改',
  },
};
for (const [locale, copy] of Object.entries(UX)) Object.assign(STATIC[locale], copy);

// S4 local storage and pre-claim editing. The six non-authored locales are machine drafts like the
// rest of the patient catalog.
const LOCAL_UX = {
  fr: {
    saveLater: 'Enregistrer et continuer plus tard', savedLater: 'Brouillon enregistré dans ce navigateur.',
    sharedDevice: 'Cet appareil est peut-être partagé. Vos réponses restent dans ce navigateur.',
    clearDraft: 'Effacer le brouillon', draftCleared: 'Brouillon effacé.',
    ramqNotSaved: 'Pour votre sécurité, votre numéro RAMQ n’est pas enregistré. Entrez-le de nouveau.',
    draftResumed: 'Brouillon repris à l’étape enregistrée.',
    saveContact: 'Enregistrer mes coordonnées sur cet appareil', saveContactHelp: 'Pour la prochaine fois. Seulement dans ce navigateur.',
    contactSaved: 'Coordonnées enregistrées dans ce navigateur.', contactPrefill: 'Coordonnées préremplies depuis cet appareil. Cet appareil est peut-être partagé.',
    clearContact: 'Effacer mes coordonnées enregistrées', contactCleared: 'Coordonnées enregistrées effacées.',
    editNotice: 'Vous modifiez ce formulaire. Votre nouveau code remplacera l’ancien.', updated: 'Formulaire mis à jour. Votre nouveau code remplace l’ancien.',
    notStored: 'Ce navigateur ne peut pas enregistrer le brouillon.',
  },
  en: {
    saveLater: 'Save and continue later', savedLater: 'Draft saved in this browser.',
    sharedDevice: 'This device may be shared. Your answers stay in this browser.',
    clearDraft: 'Clear the draft', draftCleared: 'Draft cleared.',
    ramqNotSaved: 'For your security, your RAMQ number is not saved. Enter it again.',
    draftResumed: 'Draft resumed at the saved step.',
    saveContact: 'Save my contact details on this device', saveContactHelp: 'For next time. Only in this browser.',
    contactSaved: 'Contact details saved in this browser.', contactPrefill: 'Contact details filled from this device. This device may be shared.',
    clearContact: 'Clear my saved contact details', contactCleared: 'Saved contact details cleared.',
    editNotice: 'You are editing this form. Your new code will replace the old one.', updated: 'Form updated. Your new code replaces the old one.',
    notStored: 'This browser cannot save the draft.',
  },
  vi: {
    saveLater: 'Lưu và tiếp tục sau', savedLater: 'Đã lưu bản nháp trong trình duyệt này.',
    sharedDevice: 'Thiết bị này có thể được dùng chung. Câu trả lời của bạn chỉ ở trong trình duyệt này.',
    clearDraft: 'Xóa bản nháp', draftCleared: 'Đã xóa bản nháp.',
    ramqNotSaved: 'Vì sự an toàn của bạn, số RAMQ không được lưu. Hãy nhập lại.',
    draftResumed: 'Đã tiếp tục bản nháp ở bước đã lưu.',
    saveContact: 'Lưu thông tin liên hệ của tôi trên thiết bị này', saveContactHelp: 'Cho lần sau. Chỉ trong trình duyệt này.',
    contactSaved: 'Đã lưu thông tin liên hệ trong trình duyệt này.', contactPrefill: 'Thông tin liên hệ được điền từ thiết bị này. Thiết bị này có thể được dùng chung.',
    clearContact: 'Xóa thông tin liên hệ đã lưu', contactCleared: 'Đã xóa thông tin liên hệ đã lưu.',
    editNotice: 'Bạn đang sửa biểu mẫu này. Mã mới sẽ thay thế mã cũ.', updated: 'Đã cập nhật biểu mẫu. Mã mới thay thế mã cũ.',
    notStored: 'Trình duyệt này không thể lưu bản nháp.',
  },
  es: {
    saveLater: 'Guardar y continuar más tarde', savedLater: 'Borrador guardado en este navegador.',
    sharedDevice: 'Este dispositivo puede ser compartido. Sus respuestas quedan en este navegador.',
    clearDraft: 'Borrar el borrador', draftCleared: 'Borrador borrado.',
    ramqNotSaved: 'Por su seguridad, el número RAMQ no se guarda. Vuelva a introducirlo.',
    draftResumed: 'Borrador reanudado en el paso guardado.',
    saveContact: 'Guardar mis datos de contacto en este dispositivo', saveContactHelp: 'Para la próxima vez. Solo en este navegador.',
    contactSaved: 'Datos de contacto guardados en este navegador.', contactPrefill: 'Datos de contacto completados desde este dispositivo. Este dispositivo puede ser compartido.',
    clearContact: 'Borrar mis datos de contacto guardados', contactCleared: 'Datos de contacto guardados borrados.',
    editNotice: 'Está modificando este formulario. Su nuevo código reemplazará al anterior.', updated: 'Formulario actualizado. Su nuevo código reemplaza al anterior.',
    notStored: 'Este navegador no puede guardar el borrador.',
  },
  el: {
    saveLater: 'Αποθήκευση και συνέχεια αργότερα', savedLater: 'Το πρόχειρο αποθηκεύτηκε σε αυτό το πρόγραμμα περιήγησης.',
    sharedDevice: 'Αυτή η συσκευή μπορεί να είναι κοινή. Οι απαντήσεις σας μένουν σε αυτό το πρόγραμμα περιήγησης.',
    clearDraft: 'Διαγραφή πρόχειρου', draftCleared: 'Το πρόχειρο διαγράφηκε.',
    ramqNotSaved: 'Για την ασφάλειά σας, ο αριθμός RAMQ δεν αποθηκεύεται. Εισαγάγετέ τον ξανά.',
    draftResumed: 'Το πρόχειρο συνεχίστηκε στο αποθηκευμένο βήμα.',
    saveContact: 'Αποθήκευση των στοιχείων επικοινωνίας μου σε αυτή τη συσκευή', saveContactHelp: 'Για την επόμενη φορά. Μόνο σε αυτό το πρόγραμμα περιήγησης.',
    contactSaved: 'Τα στοιχεία επικοινωνίας αποθηκεύτηκαν σε αυτό το πρόγραμμα περιήγησης.', contactPrefill: 'Τα στοιχεία επικοινωνίας συμπληρώθηκαν από αυτή τη συσκευή. Η συσκευή μπορεί να είναι κοινή.',
    clearContact: 'Διαγραφή αποθηκευμένων στοιχείων επικοινωνίας', contactCleared: 'Τα αποθηκευμένα στοιχεία επικοινωνίας διαγράφηκαν.',
    editNotice: 'Επεξεργάζεστε αυτή τη φόρμα. Ο νέος κωδικός θα αντικαταστήσει τον παλιό.', updated: 'Η φόρμα ενημερώθηκε. Ο νέος κωδικός αντικαθιστά τον παλιό.',
    notStored: 'Αυτό το πρόγραμμα περιήγησης δεν μπορεί να αποθηκεύσει το πρόχειρο.',
  },
  it: {
    saveLater: 'Salva e continua più tardi', savedLater: 'Bozza salvata in questo browser.',
    sharedDevice: 'Questo dispositivo potrebbe essere condiviso. Le risposte restano in questo browser.',
    clearDraft: 'Cancella la bozza', draftCleared: 'Bozza cancellata.',
    ramqNotSaved: 'Per la sua sicurezza, il numero RAMQ non viene salvato. Lo inserisca di nuovo.',
    draftResumed: 'Bozza ripresa al passaggio salvato.',
    saveContact: 'Salva i miei recapiti su questo dispositivo', saveContactHelp: 'Per la prossima volta. Solo in questo browser.',
    contactSaved: 'Recapiti salvati in questo browser.', contactPrefill: 'Recapiti compilati da questo dispositivo. Il dispositivo potrebbe essere condiviso.',
    clearContact: 'Cancella i miei recapiti salvati', contactCleared: 'Recapiti salvati cancellati.',
    editNotice: 'Sta modificando questo modulo. Il nuovo codice sostituirà il precedente.', updated: 'Modulo aggiornato. Il nuovo codice sostituisce il precedente.',
    notStored: 'Questo browser non può salvare la bozza.',
  },
  'zh-Hans': {
    saveLater: '保存并稍后继续', savedLater: '草稿已保存在此浏览器中。',
    sharedDevice: '此设备可能与他人共用。您的回答仅保留在此浏览器中。',
    clearDraft: '清除草稿', draftCleared: '草稿已清除。',
    ramqNotSaved: '为了您的安全，RAMQ 号码不会被保存。请重新输入。',
    draftResumed: '已从保存的步骤继续草稿。',
    saveContact: '在此设备上保存我的联系信息', saveContactHelp: '供下次使用。仅在此浏览器中。',
    contactSaved: '联系信息已保存在此浏览器中。', contactPrefill: '联系信息已从此设备填入。此设备可能与他人共用。',
    clearContact: '清除已保存的联系信息', contactCleared: '已清除保存的联系信息。',
    editNotice: '您正在修改此表格。新代码将替代旧代码。', updated: '表格已更新。新代码替代旧代码。',
    notStored: '此浏览器无法保存草稿。',
  },
  'zh-Hant': {
    saveLater: '儲存並稍後繼續', savedLater: '草稿已儲存在此瀏覽器中。',
    sharedDevice: '此裝置可能與他人共用。您的回答僅保留在此瀏覽器中。',
    clearDraft: '清除草稿', draftCleared: '草稿已清除。',
    ramqNotSaved: '為了您的安全，RAMQ 號碼不會被儲存。請重新輸入。',
    draftResumed: '已從儲存的步驟繼續草稿。',
    saveContact: '在此裝置上儲存我的聯絡資訊', saveContactHelp: '供下次使用。僅在此瀏覽器中。',
    contactSaved: '聯絡資訊已儲存在此瀏覽器中。', contactPrefill: '聯絡資訊已從此裝置填入。此裝置可能與他人共用。',
    clearContact: '清除已儲存的聯絡資訊', contactCleared: '已清除儲存的聯絡資訊。',
    editNotice: '您正在修改此表格。新代碼將取代舊代碼。', updated: '表格已更新。新代碼取代舊代碼。',
    notStored: '此瀏覽器無法儲存草稿。',
  },
};
for (const [locale, copy] of Object.entries(LOCAL_UX)) Object.assign(STATIC[locale], copy);

// S4 remediation copy: submit-time identity check, claimed edit refusal, contact-storage failure and
// the platform-versus-pharmacy retention distinction shown beside the storage consent.
const LOCAL_UX2 = {
  fr: {
    identityRequired: 'Vérifiez vos coordonnées, dont le numéro RAMQ, avant de finaliser.',
    editClaimed: 'Cette demande a été reçue par la pharmacie. Utilisez un ajout daté depuis Mes demandes ou communiquez avec la pharmacie.',
    contactNotStored: 'Ce navigateur ne peut pas enregistrer vos coordonnées.',
    retentionNote: 'Le code QR non réclamé expire après 48 heures. Si une pharmacie reçoit le formulaire, sa copie suit la conservation de son dossier; la plateforme ne prolonge pas le code.',
  },
  en: {
    identityRequired: 'Check your contact details, including the RAMQ number, before finalizing.',
    editClaimed: 'This request was received by the pharmacy. Use a dated addition from My requests or contact the pharmacy.',
    contactNotStored: 'This browser cannot save your contact details.',
    retentionNote: 'The unclaimed QR code expires after 48 hours. If a pharmacy receives the form, its copy follows the pharmacy record retention; the platform does not extend the code.',
  },
  vi: {
    identityRequired: 'Hãy kiểm tra thông tin liên hệ, gồm số RAMQ, trước khi hoàn tất.',
    editClaimed: 'Nhà thuốc đã nhận yêu cầu này. Hãy dùng phần bổ sung có ngày trong Yêu cầu của tôi hoặc liên hệ nhà thuốc.',
    contactNotStored: 'Trình duyệt này không thể lưu thông tin liên hệ của bạn.',
    retentionNote: 'Mã QR chưa được nhận sẽ hết hạn sau 48 giờ. Nếu nhà thuốc nhận biểu mẫu, bản sao của họ theo thời hạn lưu hồ sơ của nhà thuốc; nền tảng không gia hạn mã.',
  },
  es: {
    identityRequired: 'Verifique sus datos de contacto, incluido el número RAMQ, antes de finalizar.',
    editClaimed: 'La farmacia recibió esta solicitud. Use una adición fechada en Mis solicitudes o comuníquese con la farmacia.',
    contactNotStored: 'Este navegador no puede guardar sus datos de contacto.',
    retentionNote: 'El código QR no reclamado expira a las 48 horas. Si una farmacia recibe el formulario, su copia sigue la conservación de su expediente; la plataforma no prolonga el código.',
  },
  el: {
    identityRequired: 'Ελέγξτε τα στοιχεία επικοινωνίας, μαζί με τον αριθμό RAMQ, πριν την ολοκλήρωση.',
    editClaimed: 'Το φαρμακείο παρέλαβε το αίτημα. Χρησιμοποιήστε προσθήκη με ημερομηνία από τα Αιτήματά μου ή επικοινωνήστε με το φαρμακείο.',
    contactNotStored: 'Αυτό το πρόγραμμα περιήγησης δεν μπορεί να αποθηκεύσει τα στοιχεία επικοινωνίας.',
    retentionNote: 'Ο μη διεκδικημένος κωδικός QR λήγει μετά από 48 ώρες. Αν το φαρμακείο παραλάβει τη φόρμα, το αντίγραφό του ακολουθεί τη διατήρηση του φακέλου του· η πλατφόρμα δεν παρατείνει τον κωδικό.',
  },
  it: {
    identityRequired: 'Verifichi i suoi recapiti, incluso il numero RAMQ, prima di finalizzare.',
    editClaimed: 'La farmacia ha ricevuto questa richiesta. Usi un’aggiunta datata da Le mie richieste o contatti la farmacia.',
    contactNotStored: 'Questo browser non può salvare i suoi recapiti.',
    retentionNote: 'Il codice QR non reclamato scade dopo 48 ore. Se una farmacia riceve il modulo, la sua copia segue la conservazione del fascicolo; la piattaforma non prolunga il codice.',
  },
  'zh-Hans': {
    identityRequired: '完成前请核对您的联系信息，包括 RAMQ 号码。',
    editClaimed: '药房已收到此请求。请在“我的请求”中使用带日期的补充，或联系药房。',
    contactNotStored: '此浏览器无法保存您的联系信息。',
    retentionNote: '未领取的二维码在 48 小时后过期。若药房收到表格，其副本按药房档案的保存期限处理；平台不会延长代码。',
  },
  'zh-Hant': {
    identityRequired: '完成前請核對您的聯絡資訊，包括 RAMQ 號碼。',
    editClaimed: '藥局已收到此請求。請在「我的請求」中使用附日期的補充，或聯絡藥局。',
    contactNotStored: '此瀏覽器無法儲存您的聯絡資訊。',
    retentionNote: '未領取的 QR 碼在 48 小時後過期。若藥局收到表格，其副本依藥局檔案的保存期限處理；平台不會延長代碼。',
  },
};
for (const [locale, copy] of Object.entries(LOCAL_UX2)) Object.assign(STATIC[locale], copy);

// Post-submission receipt additions: the 911/811 notice and the optional email of the case link.
const RECEIPT_UX = {
  fr: {
    receiptEmailSend: 'Recevoir mon lien et code QR par courriel', receiptEmailSent: 'Courriel envoyé à votre adresse.',
    receiptEmailSimulatedSuffix: ' (mode local simulé)', receiptEmailFailed: 'Impossible d’envoyer le courriel pour le moment.',
    receiptEmailMissing: 'Aucune adresse courriel n’est enregistrée dans ce formulaire.',
  },
  en: {
    receiptEmailSend: 'Email me my link and QR code', receiptEmailSent: 'Email sent to your address.',
    receiptEmailSimulatedSuffix: ' (local simulated mode)', receiptEmailFailed: 'Could not send the email right now.',
    receiptEmailMissing: 'No email address is recorded in this form.',
  },
  vi: {
    receiptEmailSend: 'Gửi liên kết và mã QR của tôi qua email', receiptEmailSent: 'Đã gửi email đến địa chỉ của bạn.',
    receiptEmailSimulatedSuffix: ' (chế độ mô phỏng cục bộ)', receiptEmailFailed: 'Không thể gửi email lúc này.',
    receiptEmailMissing: 'Biểu mẫu này không có địa chỉ email.',
  },
  es: {
    receiptEmailSend: 'Recibir mi enlace y código QR por correo', receiptEmailSent: 'Correo enviado a su dirección.',
    receiptEmailSimulatedSuffix: ' (modo local simulado)', receiptEmailFailed: 'No se pudo enviar el correo en este momento.',
    receiptEmailMissing: 'Este formulario no tiene dirección de correo.',
  },
  el: {
    receiptEmailSend: 'Λήψη του συνδέσμου και του κωδικού QR με email', receiptEmailSent: 'Το email στάλθηκε στη διεύθυνσή σας.',
    receiptEmailSimulatedSuffix: ' (τοπική προσομοίωση)', receiptEmailFailed: 'Δεν ήταν δυνατή η αποστολή email αυτή τη στιγμή.',
    receiptEmailMissing: 'Δεν υπάρχει διεύθυνση email σε αυτή τη φόρμα.',
  },
  it: {
    receiptEmailSend: 'Ricevi il mio link e codice QR via email', receiptEmailSent: 'Email inviata al tuo indirizzo.',
    receiptEmailSimulatedSuffix: ' (modalità locale simulata)', receiptEmailFailed: 'Impossibile inviare l’email in questo momento.',
    receiptEmailMissing: 'Questo modulo non contiene un indirizzo email.',
  },
  'zh-Hans': {
    receiptEmailSend: '通过电子邮件接收我的链接和二维码', receiptEmailSent: '邮件已发送到您的地址。',
    receiptEmailSimulatedSuffix: '（本地模拟模式）', receiptEmailFailed: '目前无法发送电子邮件。',
    receiptEmailMissing: '此表单未记录电子邮件地址。',
  },
  'zh-Hant': {
    receiptEmailSend: '透過電子郵件接收我的連結和 QR 碼', receiptEmailSent: '郵件已傳送到您的地址。',
    receiptEmailSimulatedSuffix: '（本機模擬模式）', receiptEmailFailed: '目前無法傳送電子郵件。',
    receiptEmailMissing: '此表單未記錄電子郵件地址。',
  },
};
for (const [locale, copy] of Object.entries(RECEIPT_UX)) Object.assign(STATIC[locale], copy);

const state = {
  locale: 'fr',
  copy: STATIC.fr,
  copyOverride: null,
  standalone: false,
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
  casePharmacyId: null,
  selectionGeneration: 0,
  creating: false,
  selectionBlocked: false,
  selectionErrorKey: null,
  selectionErrorPharmacy: null,
  moreErrorKey: null,
  pendingSubmit: null,
  reconciling: false,
  restarting: false,
  controls: {},
  directoryQuery: '',
  directoryHasMore: false,
  priorFile: null,
  noRamq: false,
  placesEnabled: false,
  placesStub: false,
  visitedReview: false,
  intent: null,
  stage: 0,
  editCaseId: null,
  editUnavailable: false,
  editLoading: false,
  receiptRef: null,
  receiptCaseId: null,
  receiptLocalId: null,
  lastSubmittedForm: null,
  receiptHasEmail: false,
  resumedDraft: false,
  trackingBound: false,
  trackingActiveKey: 'aipharmagent.tracking.active',
  slots: [],
  slotsFor: null,
  slotsLoading: false,
  preferredBlockId: '',
  kiosk: null,
  offlineQr: false,
  staticDefinitions: null,
  standaloneBound: false,
  directPharmacy: null,
  aiQuestions: [],
  aiQuestionsKey: '',
  aiQuestionsLoading: false,
  aiQuestionsAnswers: {},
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
function sessionDelete(key) {
  try { sessionStorage.removeItem(key); } catch { /* unavailable */ }
}

function preferredLocale() {
  const params = new URLSearchParams(location.search);
  const fromUrl = params.get('lang');
  if (LOCALES.includes(fromUrl)) return fromUrl;
  if (params.get('kiosk') === '1') return 'fr';
  const stored = storageGet('aipharmagent.intake.lang');
  if (LOCALES.includes(stored)) return stored;
  const siteLang = storageGet('pharmasoins:lang');
  if (siteLang === 'en' || siteLang === 'fr') return siteLang;
  return 'fr';
}

function t(key) {
  return state.copy?.[key] ?? STATIC[state.locale]?.[key] ?? STATIC.fr[key] ?? key;
}

function setLocale(locale, { persist = true } = {}) {
  state.locale = LOCALES.includes(locale) ? locale : 'fr';
  state.copy = state.copyOverride ?? state.definition?.copy ?? STATIC[state.locale] ?? STATIC.fr;
  document.documentElement.lang = state.locale;
  if (persist) {
    storageSet('aipharmagent.intake.lang', state.locale);
    const url = new URL(location.href);
    url.searchParams.set('lang', state.locale);
    history.replaceState(history.state, '', url);
  }
  $('lang').value = state.locale;
  for (const node of document.querySelectorAll('[data-i18n]')) {
    node.textContent = t(node.dataset.i18n);
  }
  // Keep the translated warning in reading order and make only the two public numbers callable.
  document.title = 'PharmaSoins — ' + t('title');
  // The search placeholder and the home-link label follow the patient language too: they are visible
  // before any pharmacy is chosen and must never stay in the previous language.
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
    node.setAttribute('placeholder', t(node.dataset.i18nPlaceholder));
  }
  for (const node of document.querySelectorAll('[data-i18n-aria-label]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel));
  }
  const themeBtn = $('theme-toggle');
  if (themeBtn) {
    const labelDark = `${t('themeLabel')} : ${t('themeDark')}`;
    const labelLight = `${t('themeLabel')} : ${t('themeLight')}`;
    themeBtn.dataset.labelDark = labelDark;
    themeBtn.dataset.labelLight = labelLight;
    const isDark = document.documentElement.dataset.theme === 'dark';
    const activeLabel = isDark ? labelLight : labelDark;
    themeBtn.setAttribute('aria-label', activeLabel);
    themeBtn.setAttribute('title', activeLabel);
    themeBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  }
  if (state.moreErrorKey && $('more-error') && !$('more-error').hidden) {
    showError($('more-error'), t(state.moreErrorKey));
  }
  if (state.selectionErrorKey && $('key-error') && !$('key-error').hidden) {
    const message = state.selectionErrorKey === 'keyChangedVerified' && state.selectionErrorPharmacy
      ? `${state.selectionErrorPharmacy} · ${t(state.selectionErrorKey)}`
      : t(state.selectionErrorKey);
    showError($('key-error'), message);
  }
  if (state.definition) renderFormLabels();
  if (state.definition) renderRecipient();
  if (state.standalone) paintStandalone();
  else if (!$('view-closed').hidden) closedHandoff();
  if (state.standalone) paintLocalNotices();
  if (state.receiptRef || state.receiptLocalId || state.lastSubmittedForm) paintReceiptActions();
}

async function loadStaticDefinitions() {
  if (!state.staticDefinitions) {
    const mod = await import('/relay/v1/central/handoff-definition.js');
    state.staticDefinitions = mod.STANDALONE_DEFINITIONS;
  }
  return state.staticDefinitions;
}

// A language switch while the form is open is a normal patient action. The connector stores the new
// case language and returns the localized strings; answers, private answers and the current stage stay
// exactly where they are, and the final submit uses the newest locale.
async function switchLocale(locale) {
  if (!LOCALES.includes(locale)) return;
  if (state.standalone && (state.kiosk || state.offlineQr)) {
    const defs = await loadStaticDefinitions();
    state.definition = defs[locale] ?? defs.fr;
    setLocale(locale, { persist: !state.kiosk?.kioskTablet });
    if ($('view-handoff').hidden) renderStage({ focusHeading: false });
    return;
  }
  if (state.standalone) {
    const version = ++state.selectionGeneration;
    const result = await handoffFetch('config?lang=' + encodeURIComponent(locale));
    if (version !== state.selectionGeneration) return;
    if (result.ok) {
      state.placesEnabled = Boolean(result.places?.enabled);
      state.placesStub = Boolean(result.places?.stub);
      state.definition = result.definition;
      state.aiQuestionsKey = '';
      setLocale(locale);
      if ($('view-handoff').hidden) renderStage({ focusHeading: false });
    } else {
      $('lang').value = state.locale;
      showLive(handoffCopy(state.locale).closed);
    }
    return;
  }
  if (!state.capability || !state.pharmacy) {
    setLocale(locale);
    return;
  }
  const pharmacy = state.pharmacy;
  const capability = state.capability;
  const generation = state.selectionGeneration;
  const select = $('lang');
  select.disabled = true;
  try {
    const result = await relayCall(pharmacy, 'intake.load', { capability, locale });
    if (generation !== state.selectionGeneration || state.capability !== capability) return;
    if (!result?.ok) throw { code: result?.code || 'locale-failed' };
    const previousExpiry = state.definition?.expiresAt;
    state.definition = {
      ...result.definition,
      expiresAt: previousExpiry ?? result.definition.expiresAt,
      pharmacy: state.definition?.pharmacy ?? result.definition.pharmacy,
    };
    state.copyOverride = null;
    state.copy = result.definition.copy;
    setLocale(locale);
    buildForm({ preserveStage: true });
    $('form-title').textContent = t('formTitle');
    $('form-pharmacy').textContent = `${state.definition.pharmacy.name} · ${formatPhone(state.definition.pharmacy.phone)}`;
    updateExpiry();
    showLive('');
  } catch (error) {
    if (generation !== state.selectionGeneration) return;
    select.value = state.locale;
    showLive(errorCode(error) === 'rate-limited' ? t('busy') : t('offline'));
  } finally {
    select.disabled = false;
  }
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

function view(name, { focusHeading = true } = {}) {
  for (const id of ['closed', 'lookup', 'confirm', 'prior', 'form', 'receipt', 'tracking', 'pending', 'handoff']) {
    $(`view-${id}`).hidden = id !== name;
  }
  // One notice at the public entry only; it is not repeated while filling or tracking.
  const notice = $('main')?.querySelector('[data-demo-notice="true"]');
  if (notice) notice.hidden = name !== 'lookup';
  const heading = $(name === 'handoff' ? 'handoff-heading' : name + '-title');
  if (focusHeading) heading?.focus();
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
  // Single pre-send anchor gate for every public operation: a stronger local independent pin is checked
  // against the exact key this envelope would use, before sealing or any request. Selection-time checks
  // are not enough: the pin can be established or changed while a form, a retry or a pending replay is
  // waiting.
  if (independentPinConflict(pharmacy)) throw { code: 'key-anchor-conflict' };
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
  // The relay holds this request for up to 15 s and answers as soon as the connector's ciphertext
  // arrives. A 202 is a real timeout, not a reason to hammer the endpoint.
  while (Date.now() < deadline) {
    let poll;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 17_000);
    try {
      poll = await fetch(
        `/relay/v1/responses/${encodeURIComponent(startBody.requestId)}?wait=15000`,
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

// A pin records how a key was established. Public self-start now trusts the platform directory for the
// pharmacy-key association, so its record says so; it is not independent verification. A stronger
// record (an out-of-band code) is never overwritten by a weaker one. Records written before version 2
// carry no provenance: they are warning-only and are never treated as verification.
const PIN_VERSION = 2;
function pinKey(pharmacy, provenance = 'directory') {
  const existing = readPin(pharmacy.id);
  if (existing?.provenance === 'independent' && provenance !== 'independent') return existing;
  const record = {
    v: PIN_VERSION, keyId: pharmacy.key.keyId, pharmacyId: pharmacy.id, provenance,
    pinnedAt: new Date().toISOString(),
  };
  state.memoryPins.set(pharmacy.id, record);
  storageSet(`${PIN_PREFIX}${pharmacy.id}`, JSON.stringify(record));
  return record;
}

function readPin(pharmacyId) {
  const raw = storageGet(`${PIN_PREFIX}${pharmacyId}`);
  if (raw) {
    try { return JSON.parse(raw); } catch { return null; }
  }
  return state.memoryPins.get(pharmacyId) ?? null;
}

// The strongest local anchor for this pharmacy. An independent v2 pin was established outside the
// platform, so a directory key that differs is never used: not at selection, not for a cached token and
// not at case creation, restart, save or submit. Legacy pins without provenance stay warning-only.
function independentPinConflict(pharmacy) {
  if (!pharmacy?.key?.keyId) return false;
  const pin = readPin(pharmacy.id);
  return Boolean(pin?.v === PIN_VERSION && pin.provenance === 'independent' && pin.keyId !== pharmacy.key.keyId);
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

// Bounded pagination: the directory returns at most 100 per request, so a 51st pharmacy stays
// reachable instead of disappearing behind a fixed cap.
async function loadMorePharmacies() {
  const button = $('more-pharmacies');
  state.moreErrorKey = null;
  showError($('more-error'), '');
  setBusy(button, true, null, t('showMore'));
  try {
    const response = await fetch(`/relay/v1/directory?q=${encodeURIComponent(state.directoryQuery)}&offset=${state.choices.length}`, { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok || !Array.isArray(body.pharmacies)) throw { code: 'lookup-failed' };
    renderPharmacy([...(state.choices ?? []), ...body.pharmacies]);
    state.directoryHasMore = body.hasMore === true;
    button.hidden = !state.directoryHasMore;
  } catch {
    state.moreErrorKey = 'lookupError';
    showError($('more-error'), t('lookupError'));
  } finally {
    setBusy(button, false, null, t('showMore'));
  }
}

function readVerification(pharmacy) {  const key = `${VERIFY_PREFIX}${pharmacy.id}`;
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

// Every selection change invalidates work that is still in flight: a delayed key response, prior gate
// or case creation must never attach to the selection the user is looking at now.
function resetSlots() {
  state.slots = [];
  state.slotsFor = null;
  state.slotsLoading = false;
  state.preferredBlockId = '';
  if ($('slot-options')) $('slot-options').replaceChildren();
  if ($('slot-picker')) $('slot-picker').hidden = true;
  if ($('slot-status')) $('slot-status').textContent = '';
}

function invalidateSelection() {
  state.selectionGeneration += 1;
  resetSlots();
  return state.selectionGeneration;
}

// The page enforces only that the directory label equals the fingerprint of the JWK it encrypts to,
// then obtains the connector's short-lived token with that public value. This relies on the platform
// directory for the pharmacy-key association; it is not independent verification, and a malicious or
// compromised origin could substitute a coherent key. Staff sign-in, case-bound invitations, verified
// prior pins and key-bound tracking links keep their stronger anchors.
async function selectPharmacy(pharmacy) {
  const generation = invalidateSelection();
  const box = $('fingerprint');
  box.replaceChildren();
  box.hidden = false;
  showError($('key-error'), '');
  state.selectionBlocked = false;
  state.selectionErrorKey = null;
  state.selectionErrorPharmacy = null;
  if ($('confirm-submit')) $('confirm-submit').disabled = false;
  state.pharmacy = null;
  state.verification = null;
  state.priorFile = null;
  state.priorAcknowledged = false;
  state.casePharmacyId = null;
  // A selection change discards the previous case UI state; a delayed save response is ignored by its
  // generation check and can never mutate this selection.
  clearTimeout(state.saveTimer);
  state.capability = null;
  state.definition = null;
  state.answers = {};
  state.privateAnswers = {};
  state.noRamq = false;
  state.revision = 0;
  state.dirty = false;
  state.submissionId = null;
  state.stage = 0;
  // The directory label is checked against the JWK this page would encrypt to. This catches an
  // incoherent directory, not a coherent substitution.
  let actual;
  try {
    actual = await actualKeyId(pharmacy.key);
  } catch {
    actual = null;
  }
  if (generation !== state.selectionGeneration) return;
  if (!actual || normalizeKeyId(pharmacy.key?.keyId) !== actual) {
    box.hidden = true;
    state.selectionBlocked = true;
    state.selectionErrorKey = 'keyMismatch';
    state.selectionErrorPharmacy = pharmacy.name ?? null;
    if ($('confirm-submit')) $('confirm-submit').disabled = true;
    showError($('key-error'), t('keyMismatch'));
    return;
  }
  const pin = readPin(pharmacy.id);
  // A v2 independent pin is a key this device verified through an independent channel. If the directory
  // now advertises a different key, the approved directory-trust path must not silently override it: the
  // selection is left uninstalled (no continue button target, no cached token, no later case) and the
  // patient is told to contact the pharmacy.
  if (pin?.v === PIN_VERSION && pin.provenance === 'independent' && pin.keyId !== actual) {
    box.hidden = true;
    state.selectionBlocked = true;
    state.selectionErrorKey = 'keyChangedVerified';
    state.selectionErrorPharmacy = pharmacy.name ?? null;
    if ($('confirm-submit')) $('confirm-submit').disabled = true;
    showError($('key-error'), `${pharmacy.name} · ${t('keyChangedVerified')}`);
    return;
  }
  state.selectionBlocked = false;
  state.selectionErrorKey = null;
  state.selectionErrorPharmacy = null;
  if ($('confirm-submit')) $('confirm-submit').disabled = false;
  state.pharmacy = { ...pharmacy, key: { ...pharmacy.key, keyId: actual } };
  for (const item of document.querySelectorAll('#pharmacy-list li')) item.classList.remove('selected');
  const index = state.choices.indexOf(pharmacy);
  document.querySelectorAll('#pharmacy-list li')[index]?.classList.add('selected');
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
  note.textContent = t('keyVerifyNote');
  box.append(note);

  const call = document.createElement('a');
  call.href = `tel:${String(pharmacy.phone).replace(/[^0-9+]/g, '')}`;
  call.textContent = t('callPharmacy');
  box.append(call);

  if (changed) {
    // A rotation or mismatch is stated, never swallowed. A stronger prior pin is not overwritten.
    const rotated = document.createElement('p');
    rotated.className = 'note';
    rotated.id = 'key-changed';
    rotated.textContent = t('keyChangedVerified');
    box.append(rotated);
  }

  // The fingerprint is public; it is shown for an optional comparison with the pharmacy, not as proof
  // and not as an acknowledgement gate.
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
    // The legacy synthetic-key warning is no longer shown; the local preview uses the
    // standalone consultation flow, and test-mode copy must not appear on a public screen.
    box.classList.add('synthetic');
  }

  if (verification) {
    state.verification = verification;
    pinKey(state.pharmacy, 'directory');
    showPrior();
    return;
  }
  await requestDirectoryKey(state.pharmacy, generation);
}

// The connector still requires its short-lived token; the page submits the directory fingerprint
// through the existing intake.verifyKey operation. That token is a protocol gate, not proof that the
// pharmacy key was independently authenticated or that anyone called the pharmacy.
async function requestDirectoryKey(pharmacy = state.pharmacy, generation = state.selectionGeneration) {
  if (!pharmacy) return false;
  document.getElementById('key-retry')?.remove?.();
  showError($('key-error'), t('keyLoading'));
  try {
    const result = await relayCall(pharmacy, 'intake.verifyKey', { code: pharmacy.key.keyId });
    if (generation !== state.selectionGeneration || state.pharmacy?.id !== pharmacy.id) return false;
    if (!result?.ok) throw { code: result?.code || 'key-verification-failed' };
    saveVerification(pharmacy, result.keyVerification, result.expiresAt);
    state.verification = readVerification(pharmacy);
    pinKey(pharmacy, 'directory');
    showError($('key-error'), '');
    showPrior();
    return true;
  } catch (error) {
    if (generation !== state.selectionGeneration) return false;
    showError($('key-error'), errorCode(error) === 'rate-limited' ? t('busy') : t('offline'));
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.id = 'key-retry';
    retry.className = 'secondary';
    retry.textContent = t('retry');
    retry.addEventListener('click', () => { void requestDirectoryKey(pharmacy, generation); });
    $('fingerprint').append(retry);
    return false;
  }
}

async function loadClientConfig() {
  try {
    const response = await fetch('/relay/v1/client-config', { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    // Only the loopback synthetic test relay reports this; anything else stays fail-closed.
    state.synthetic = Boolean(response.ok && body?.ok && body.synthetic === true);
    // Operator-supplied notice shown before data entry (for example a hosted-access note).
    if (typeof body?.demoNotice === 'string' && body.demoNotice) {
      const notice = document.createElement('p');
      notice.className = 'demo-notice';
      notice.dataset.demoNotice = 'true';
      notice.setAttribute('role', 'note');
      notice.textContent = body.demoNotice;
      notice.hidden = Boolean($('view-lookup')?.hidden);
      $('main')?.prepend(notice);
    }
    return body;
  } catch {
    state.synthetic = false;
    return null;
  }
}

async function lookup(event) {
  event?.preventDefault?.();
  invalidateSelection();
  const button = $('lookup-submit');
  const query = $('search').value.trim();
  showError($('lookup-error'), '');
  state.moreErrorKey = null;
  showError($('more-error'), '');
  state.selectionBlocked = false;
  state.selectionErrorKey = null;
  state.selectionErrorPharmacy = null;
  showError($('key-error'), '');
  if ($('confirm-submit')) $('confirm-submit').disabled = false;
  setBusy(button, true, t('lookingUp'));
  try {
    // The public list only contains verified, active pharmacies with a published key. A phone is an
    // optional filter, not an identifier the patient has to remember.
    const response = await fetch(`/relay/v1/directory?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw { code: body?.code || 'lookup-failed' };
    if (!body.pharmacies.length) {
      showError($('lookup-error'), query ? t('noMatch') : t('directoryEmpty'));
      return;
    }
    state.directoryQuery = query;
    state.directoryHasMore = body.hasMore === true;
    renderPharmacy(body.pharmacies);
    if ($('more-pharmacies')) $('more-pharmacies').hidden = !state.directoryHasMore;
    state.pharmacy = null;
    view('confirm');
    if (body.pharmacies.length === 1) await selectPharmacy(body.pharmacies[0]);
  } catch (error) {
    showError($('lookup-error'), t('lookupError'));
  } finally {
    setBusy(button, false, null, t('lookup'));
  }
}

function showPrior() {
  if (!state.pharmacy) return;
  const selected = state.priorFile;
  $('prior-pharmacy').textContent = `${state.pharmacy.name} · ${formatPhone(state.pharmacy.phone)}`;
  $('prior-note').hidden = true;
  showError($('prior-error'), '');
  for (const input of document.querySelectorAll('input[name="prior-file"]')) input.checked = input.value === selected;
  view('prior');
}

function priorContinue() {
  const picked = document.querySelector('input[name="prior-file"]:checked');
  if (!picked) {
    showError($('prior-error'), t('priorRequired'));
    return;
  }
  state.priorFile = picked.value;
  showError($('prior-error'), '');
  $('prior-note').hidden = picked.value !== 'no' && picked.value !== 'unsure';
  $('prior-note').textContent = picked.value === 'no' ? t('priorRecommendation') : picked.value === 'unsure' ? t('priorUnsureNote') : '';
  // Keep the recommendation visible before an explicit continue when there is no existing file.
  if ((picked.value === 'no' || picked.value === 'unsure') && !state.priorAcknowledged) {
    state.priorAcknowledged = true;
    state.priorFile = picked.value;
    state.privateAnswers.priorFile = picked.value;
    return;
  }
  state.privateAnswers.priorFile = picked.value;
  void startCase();
}

async function startCase() {
  if (!state.pharmacy) {
    const key = state.selectionErrorKey || (state.selectionBlocked ? 'keyChangedVerified' : 'choose');
    const message = key === 'keyChangedVerified' && state.selectionErrorPharmacy
      ? `${state.selectionErrorPharmacy} · ${t(key)}`
      : t(key);
    showError($('key-error'), message);
    return;
  }
  // The strongest local anchor is re-checked at every sensitive boundary, so a cached directory token
  // cannot be used to create a case after a conflicting independent pin is known.
  if (state.selectionBlocked || independentPinConflict(state.pharmacy)) {
    state.selectionBlocked = true;
    state.capability = null;
    state.casePharmacyId = null;
    showError($('key-error'), t('keyChangedVerified'));
    return;
  }
  // Every entry path (including Back from the prior view then Continue) goes through the gate.
  if (!['yes', 'no', 'unsure'].includes(state.priorFile ?? '')) {
    showPrior();
    return;
  }
  if ((state.priorFile === 'no' || state.priorFile === 'unsure') && !state.priorAcknowledged) {
    showPrior();
    return;
  }
  if (state.creating) return;
  const pharmacy = state.pharmacy;
  const generation = state.selectionGeneration;
  const verification = readVerification(pharmacy);
  state.verification = verification;
  const synthetic = $('key-synthetic')?.checked === true;
  if (!verification && !synthetic) {
    showError($('key-error'), t('keyRequired'));
    $('confirm-submit')?.focus();
    return;
  }
  const button = $('confirm-submit');
  state.creating = true;
  setBusy(button, true, STATIC[state.locale]?.lookingUp ?? '…');
  try {
    const result = await relayCall(pharmacy, 'intake.create', {
      locale: state.locale,
      ...(verification ? { keyVerification: verification.token } : {}),
    });
    if (generation !== state.selectionGeneration || state.pharmacy?.id !== pharmacy.id) return;
    if (!result?.ok) {
      if (result?.code === 'key-verification-required') {
        showError($('key-error'), t('keyRequired'));
        return;
      }
      throw { code: result?.code || 'error' };
    }
    pinKey(pharmacy, synthetic && !verification ? 'synthetic' : 'directory');
    state.definition = result.definition;
    state.copyOverride = null;
    state.capability = result.capability;
    state.casePharmacyId = pharmacy.id;
    state.revision = 0;
    state.answers = {};
    state.intent = null;
    state.privateAnswers = state.priorFile ? { priorFile: state.priorFile } : {};
    state.submitting = false;
    state.expired = false;
    state.submissionId = null;
    resetSlots();
    state.copy = result.definition.copy;
    setLocale(state.locale, { persist: false });
    buildForm();
    view('form');
    $('form-title').textContent = t('formTitle');
    $('form-pharmacy').textContent = `${result.definition.pharmacy.name} · ${formatPhone(result.definition.pharmacy.phone)}`;
    updateExpiry();
    showLive('');
    $('intake-form').querySelector('input, select, textarea')?.focus();
  } catch (error) {
    if (generation !== state.selectionGeneration) return;
    const code = errorCode(error);
    showError($('key-error'), code === 'pharmacy-busy' ? t('busy') : code === 'pharmacy-not-accepting' ? t('notAccepting') : t('offline'));
  } finally {
    state.creating = false;
    setBusy(button, false, null, t('confirmPharmacy'));
  }
}

// ---- form ----
const SINGLE_LINE_FIELDS = new Set(['address', 'allergies', 'intolerances']);
const DATE_FIELDS = new Set(['dateOfBirth', 'dueDate']);
const TOGGLE_ENUMS = new Set(['pregnant', 'breastfeeding', 'forSelf', 'alreadyConsulted', 'familyDoctorAware', 'course',
  'smoking', 'alcohol', 'otherPharmacy', 'medsChanged', 'otcNatural']);

function buildToggleControl({ idPrefix, field, value, onInput }) {
  const group = document.createElement('div');
  group.className = 'toggle-group';
  group.setAttribute('role', 'group');
  group.tabIndex = -1;
  let current = value !== undefined && value !== null ? String(value) : '';
  const buttons = [];
  const syncButtons = () => {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', button.dataset.value === current ? 'true' : 'false');
    }
  };
  for (const option of field.values ?? []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toggle-pill';
    btn.dataset.value = option.value;
    btn.textContent = option.label;
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      current = current === option.value && !field.required ? '' : option.value;
      syncButtons();
      onInput(group);
      group.dispatchEvent(new Event('change', { bubbles: true }));
    });
    buttons.push(btn);
    group.append(btn);
  }
  syncButtons();
  Object.defineProperty(group, 'value', {
    get() { return current; },
    set(next) {
      current = next !== undefined && next !== null ? String(next) : '';
      syncButtons();
    },
  });
  Object.defineProperty(group, 'disabled', {
    get() { return buttons[0]?.disabled ?? false; },
    set(flag) { for (const btn of buttons) btn.disabled = Boolean(flag); },
  });
  group.focus = () => buttons[0]?.focus?.();
  return group;
}

const BIOMETRIC_FIELDS = new Set(['weightKg', 'heightCm']);

function bioLocale() {
  return state.locale === 'en' ? 'en' : 'fr';
}

function biometricPlaceholder(fieldId) {
  if (fieldId === 'weightKg') {
    return bioLocale() === 'en' ? 'e.g. 72 kg or 160 lb' : 'ex. 72 kg ou 160 lb';
  }
  return bioLocale() === 'en' ? 'e.g. 175 cm, 5\'10" or 69 in' : 'ex. 175 cm, 5\'10" ou 69 po';
}

function parseBiometricValue(fieldId, rawValue, preferredUnit = null) {
  if (fieldId === 'weightKg' && typeof parseWeightInput === 'function') {
    const parsed = parseWeightInput(rawValue, { preferredUnit });
    return { ...parsed, canonical: parsed.kg };
  }
  if (fieldId === 'heightCm' && typeof parseHeightInput === 'function') {
    const parsed = parseHeightInput(rawValue, { preferredUnit });
    return { ...parsed, canonical: parsed.cm };
  }
  const cleaned = String(rawValue ?? '').replace(/,/g, '.').trim();
  if (!cleaned) return { ok: true, empty: true, canonical: null, unit: preferredUnit, autoDetected: false };
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0
    ? { ok: true, empty: false, canonical: Math.round(n * 10) / 10, unit: preferredUnit, autoDetected: false }
    : { ok: false, empty: false, canonical: null, unit: null, autoDetected: false };
}

function syncBiometricUi(control, parsed) {
  if (!control) return;
  const fieldId = control.name;
  const live = $(`${control.id}-bio-live`);
  const wrap = control.closest?.('.field');
  const activeUnit = parsed.empty
    ? (control.dataset.unitOverride || '')
    : (parsed.unit === 'ft-in' ? 'in' : (parsed.unit || ''));
  for (const pill of wrap?.querySelectorAll?.('.bio-unit-pill') ?? []) {
    pill.setAttribute('aria-pressed', String(Boolean(activeUnit) && pill.dataset.bioUnit === activeUnit));
  }
  if (parsed.empty) {
    control.dataset.bioInvalid = '0';
    if (live) { live.textContent = ''; live.removeAttribute('data-invalid'); }
    return;
  }
  if (!parsed.ok) {
    control.dataset.bioInvalid = '1';
    if (live) {
      live.textContent = bioLocale() === 'en'
        ? `Invalid format (${biometricPlaceholder(fieldId)})`
        : `Format invalide (${biometricPlaceholder(fieldId)})`;
      live.dataset.invalid = 'true';
    }
    return;
  }
  control.dataset.bioInvalid = '0';
  if (live) {
    live.removeAttribute('data-invalid');
    const loc = bioLocale();
    const textDual = fieldId === 'weightKg'
      ? (typeof formatWeightDual === 'function' ? formatWeightDual(parsed.canonical, loc) : `${parsed.canonical} kg`)
      : (typeof formatHeightDual === 'function' ? formatHeightDual(parsed.canonical, loc) : `${parsed.canonical} cm`);
    live.textContent = textDual ? `= ${textDual}${parsed.autoDetected ? ' (auto)' : ''}` : '';
  }
}

function attachBiometricUnitHelpers() {
  for (const fieldId of ['heightCm', 'weightKg']) {
    const control = $(`private-${fieldId}`);
    if (!control) continue;
    const fieldWrap = control.closest?.('.field');
    if (!fieldWrap || fieldWrap.querySelector?.('.bio-unit-row')) continue;
    const row = document.createElement('div');
    row.className = 'bio-unit-row';
    const pillsWrap = document.createElement('span');
    pillsWrap.className = 'bio-unit-pills';
    const units = fieldId === 'weightKg' ? [['kg', 'kg'], ['lb', 'lb']] : [['cm', 'cm'], ['in', 'pi/po']];
    for (const [unitCode, unitLabel] of units) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bio-unit-pill';
      btn.dataset.bioUnit = unitCode;
      btn.textContent = unitLabel;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        control.dataset.unitOverride = control.dataset.unitOverride === unitCode ? '' : unitCode;
        const parsed = parseBiometricValue(fieldId, control.value, control.dataset.unitOverride || null);
        if (parsed.ok && !parsed.empty) state.privateAnswers[fieldId] = parsed.canonical;
        else delete state.privateAnswers[fieldId];
        control.removeAttribute('aria-invalid');
        control.closest?.('.field')?.classList?.remove('field-invalid');
        state.controls[control.id]?.error?.setAttribute('hidden', '');
        syncBiometricUi(control, parsed);
        state.dirty = true;
        if (!state.submitting) state.submissionId = null;
        scheduleSave();
      });
      pillsWrap.append(btn);
    }
    const live = document.createElement('span');
    live.className = 'bio-unit-live';
    live.id = `${control.id}-bio-live`;
    live.setAttribute('aria-live', 'polite');
    row.append(pillsWrap, live);
    const errorNode = state.controls[control.id]?.error;
    if (errorNode && fieldWrap.insertBefore) fieldWrap.insertBefore(row, errorNode);
    else fieldWrap.append?.(row);
    if (control.value) {
      const parsed = parseBiometricValue(fieldId, control.value, control.dataset.unitOverride || null);
      syncBiometricUi(control, parsed);
    }
  }
}

function buildControl({ field, value, onInput, idPrefix }) {
  let control;
  if (field.kind === 'enum' && TOGGLE_ENUMS.has(field.id)) {
    control = buildToggleControl({ idPrefix, field, value, onInput });
  } else if (field.kind === 'enum') {
    control = document.createElement('select');
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = field.id === 'sex' ? t('sexPlaceholder') : '—';
    control.append(empty);
    for (const option of field.values ?? []) {
      const node = document.createElement('option');
      node.value = option.value;
      node.textContent = option.label;
      control.append(node);
    }
    if (value !== undefined) control.value = String(value);
  } else if (BIOMETRIC_FIELDS.has(field.id)) {
    // Accept metric/imperial strings ("5'10\"", "165 lb", "68 po", "1.75 m") as well as bare numbers.
    control = document.createElement('input');
    control.type = 'text';
    control.inputMode = 'decimal';
    control.maxLength = 32;
    control.placeholder = biometricPlaceholder(field.id);
    if (value !== undefined && value !== null) control.value = String(value);
  } else if (field.kind === 'number') {
    control = document.createElement('input');
    control.type = 'number';
    control.inputMode = 'decimal';
    if (field.min !== undefined) control.min = String(field.min);
    if (field.max !== undefined) control.max = String(field.max);
    if (value !== undefined && value !== null) control.value = String(value);
  } else if (idPrefix === 'private' && DATE_FIELDS.has(field.id)) {
    control = document.createElement('input');
    control.type = 'text';
    control.inputMode = 'numeric';
    control.maxLength = 10;
    control.placeholder = 'AAAA-MM-JJ';
    control.className = 'date-single';
    control.dataset.smartDate = '1';
    if (value !== undefined && value !== null) control.value = String(value);
  } else if ((field.max ?? 0) > 240 && field.id !== 'email' && !SINGLE_LINE_FIELDS.has(field.id)) {
    control = document.createElement('textarea');
    control.rows = 3;
    if (field.max) control.maxLength = field.max;
    if (value !== undefined) control.value = String(value);
  } else {
    control = document.createElement('input');
    control.type = field.id === 'email' ? 'email' : field.id === 'phone' ? 'tel' : 'text';
    if (field.max) control.maxLength = field.max;
    if (value !== undefined) control.value = String(value);
  }
  control.id = `${idPrefix}-${field.id}`;
  control.name = field.id;
  const autocomplete = {
    firstName: 'given-name', lastName: 'family-name', phone: 'tel', address: 'street-address',
    postalCode: 'postal-code', email: 'email', ramq: 'off',
  }[field.id];
  if (autocomplete && 'autocomplete' in control) control.autocomplete = autocomplete;
  if (field.id === 'phone') control.inputMode = 'tel';
  if (field.id === 'postalCode') control.inputMode = 'text';
  if (idPrefix === 'private' && DATE_FIELDS.has(field.id) && typeof enhanceDateInput === 'function') {
    enhanceDateInput(control);
  }
  if (!TOGGLE_ENUMS.has(field.id)) {
    control.addEventListener('input', () => onInput(control));
    control.addEventListener('change', () => onInput(control));
  }
  return control;
}

function fieldNode({ field, value, onInput, idPrefix, required }) {
  const wrap = document.createElement('div');
  wrap.className = 'field';
  const label = document.createElement('label');
  label.htmlFor = `${idPrefix}-${field.id}`;
  label.textContent = field.label + (required ? ' *' : '');
  const control = buildControl({ field, value, onInput, idPrefix });
  if (required && state.standalone) control.setAttribute('aria-required', 'true');
  else if (required) control.required = true;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = field.hint ?? '';
  const error = document.createElement('p');
  error.className = 'error';
  error.id = `${control.id}-error`;
  error.hidden = true;
  control.setAttribute('aria-describedby', [field.hint ? hint.id ||= `${control.id}-hint` : null, error.id].filter(Boolean).join(' '));
  wrap.append(label, control, hint, error);
  if (idPrefix === 'private' && DATE_FIELDS.has(field.id) && typeof enhanceDateInput === 'function') {
    enhanceDateInput(control);
  }
  state.controls[control.id] = { control, error, field, required, layer: idPrefix };
  return wrap;
}

const QUESTION_STAGES = [  ['reason', 'forSelf', 'alreadyConsulted', 'familyDoctorAware', 'product', 'productRecommendedBy', 'onset', 'course'],
  ['location', 'quality', 'intensity', 'onsetCircumstances', 'aggravating', 'relieving'],
];
const ALL_STAGES = 5;

// Detail follow-ups stay hidden and absent from the payload unless their parent says yes. The
// encrypted definition carries the same rules; this list is the offline fallback.
const DEFAULT_CONDITIONAL_RULES = [
  { parent: 'smoking', when: ['yes'], detail: 'smokingAmount' },
  { parent: 'alcohol', when: ['yes'], detail: 'alcoholPerWeek' },
  { parent: 'otherPharmacy', when: ['yes'], detail: 'otherPharmacyDetails' },
  { parent: 'medsChanged', when: ['yes'], detail: 'medsChangedDetails' },
  { parent: 'otcNatural', when: ['yes'], detail: 'otcNaturalDetails' },
];

function conditionalRules() {
  const declared = state.definition?.conditionalRules;
  return Array.isArray(declared) && declared.length ? declared : DEFAULT_CONDITIONAL_RULES;
}

function stageForQuestion(id) {
  if (state.standalone) {
    if (id === 'reason') return 0;
    if (['smoking', 'smokingAmount', 'alcohol', 'alcoholPerWeek', 'otherPharmacy', 'otherPharmacyDetails',
      'medsChanged', 'medsChangedDetails', 'otcNatural', 'otcNaturalDetails'].includes(id)) {
      return 2;
    }
    return 1;
  }
  const index = QUESTION_STAGES.findIndex((group) => group.includes(id));
  return index === -1 ? 3 : index + 1;
}

const STANDALONE_STAGE_TITLES = {
  fr: ['Motif et catégorie', 'Questions ciblées', 'Allergies, sécurité et habitudes', 'Identité et RAMQ', 'Relire et envoyer'],
  en: ['Reason & category', 'Targeted questions', 'Allergies, safety & habits', 'Identity & RAMQ', 'Review & send'],
};

const STANDALONE_SAFETY_IDS = new Set(['allergies', 'intolerances', 'pregnant', 'dueDate', 'breastfeeding', 'heightCm', 'weightKg']);

const INTAKE_CATEGORIES = [
  {
    id: 'consultation',
    intent: 'symptoms',
    fr: { title: 'Consultation', desc: 'Symptômes, affection mineure ou renouvellement' },
    en: { title: 'Consultation', desc: 'Symptoms, minor ailment or prescription review' },
  },
  {
    id: 'voyage',
    intent: 'prevention',
    fr: { title: 'Santé voyage', desc: 'Destination, prévention et conseils avant le départ' },
    en: { title: 'Travel health', desc: 'Destination, prevention and pre-trip advice' },
  },
  {
    id: 'vaccination',
    intent: 'prevention',
    fr: { title: 'Vaccination', desc: 'Vaccins recommandés, rappels ou immunisation' },
    en: { title: 'Vaccination', desc: 'Recommended vaccines, boosters or immunization' },
  },
];

function paintDirectPharmacyBanner() {
  const banner = $('direct-pharmacy-banner');
  if (!banner) return;
  const dp = state.directPharmacy;
  if (!state.standalone || !dp?.id || state.kiosk || state.editCaseId) {
    banner.hidden = true;
    banner.textContent = '';
    return;
  }
  const en = state.locale === 'en';
  const addr = dp.address ? ` · ${dp.address}` : '';
  banner.textContent = en
    ? `Direct delivery: your request will go straight to ${dp.name || dp.id}${addr}.`
    : `Envoi direct : votre demande sera transmise directement à ${dp.name || dp.id}${addr}.`;
  banner.hidden = false;
}

async function resolveDirectPharmacyFromUrl() {
  const raw = new URLSearchParams(location.search).get('pharmacy')?.trim() || '';
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(raw) || state.kiosk || state.editCaseId) {
    state.directPharmacy = null;
    paintDirectPharmacyBanner();
    return null;
  }
  const res = await handoffFetch('pharmacy-public?id=' + encodeURIComponent(raw));
  if (res?.ok && res.pharmacy?.id) {
    state.directPharmacy = res.pharmacy;
  } else {
    state.directPharmacy = null;
  }
  paintDirectPharmacyBanner();
  handoff?.paint?.();
  return state.directPharmacy;
}

function renderCategoryCards() {
  const host = $('intake-category-cards');
  if (!host || !state.standalone) return;
  host.replaceChildren();
  const lang = state.locale === 'en' ? 'en' : 'fr';
  const selectedCat = state.answers.category || 'consultation';
  if (!state.answers.category) state.answers.category = selectedCat;
  for (const cat of INTAKE_CATEGORIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'category-card';
    btn.dataset.category = cat.id;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(selectedCat === cat.id));
    const title = document.createElement('strong');
    title.className = 'category-card-title';
    title.textContent = cat[lang].title;
    const desc = document.createElement('span');
    desc.className = 'category-card-desc';
    desc.textContent = cat[lang].desc;
    btn.append(title, desc);
    btn.addEventListener('click', () => {
      state.answers.category = cat.id;
      state.aiQuestionsKey = '';
      if (!state.intent || ['symptoms', 'prevention'].includes(state.intent)) {
        state.intent = cat.intent;
        if ($('public-intent')) $('public-intent').value = cat.intent;
      }
      state.dirty = true;
      scheduleSave();
      renderCategoryCards();
    });
    host.append(btn);
  }
}

function paintIntakePhotoPreview() {
  const wrap = $('intake-photo-preview-wrap');
  const thumb = $('intake-photo-thumb');
  const meta = $('intake-photo-meta');
  if (!wrap) return;
  const photo = state.answers.photoAttachment;
  if (!photo?.dataUrl) {
    wrap.hidden = true;
    if (thumb) thumb.removeAttribute('src');
    if (meta) meta.textContent = '';
    return;
  }
  if (thumb) thumb.src = photo.dataUrl;
  if (meta) {
    const kb = photo.bytes ? Math.max(1, Math.round(photo.bytes / 1024)) : Math.max(1, Math.round(photo.dataUrl.length / 1024));
    meta.textContent = `${photo.width || '?'}×${photo.height || '?'} px · ~${kb} Ko`;
  }
  wrap.hidden = false;
}

async function compressIntakePhoto(file) {
  const readAsDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read-failed'));
    reader.readAsDataURL(blob);
  });
  const sourceUrl = await readAsDataUrl(file);
  const img = await new Promise((resolve, reject) => {
    const node = new Image();
    node.onload = () => resolve(node);
    node.onerror = () => reject(new Error('image-decode-failed'));
    node.src = sourceUrl;
  });
  const maxDim = 800;
  const ratio = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round((img.width || 800) * ratio));
  const height = Math.max(1, Math.round((img.height || 600) * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-unavailable');
  ctx.drawImage(img, 0, 0, width, height);
  let dataUrl = '';
  for (const quality of [0.72, 0.58, 0.44, 0.34]) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= 210_000) break;
  }
  if (dataUrl.length > 218_000) throw new Error('photo-too-large');
  return {
    dataUrl,
    mimeType: 'image/jpeg',
    width,
    height,
    bytes: Math.round((dataUrl.split(',')[1]?.length ?? 0) * 0.75),
  };
}

function bindClinixioStep0Tools() {
  const dictateBtn = $('intake-dictate-btn');
  const dictateStatus = $('intake-dictate-status');
  if (dictateBtn && !dictateBtn.dataset.bound) {
    dictateBtn.dataset.bound = '1';
    let recognition = null;
    dictateBtn.addEventListener('click', () => {
      const Ctor = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
      if (!Ctor) {
        if (dictateStatus) {
          dictateStatus.textContent = state.locale === 'en'
            ? 'Voice dictation is not supported on this browser.'
            : 'La dictée vocale n’est pas disponible sur ce navigateur.';
        }
        return;
      }
      if (recognition) {
        recognition.stop();
        recognition = null;
        dictateBtn.textContent = state.locale === 'en' ? 'Dictate' : 'Dicter';
        if (dictateStatus) dictateStatus.textContent = '';
        return;
      }
      recognition = new Ctor();
      recognition.lang = state.locale === 'en' ? 'en-CA' : 'fr-CA';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      dictateBtn.textContent = state.locale === 'en' ? 'Stop' : 'Arrêter';
      if (dictateStatus) dictateStatus.textContent = state.locale === 'en' ? 'Listening…' : 'Écoute en cours…';
      recognition.onresult = (event) => {
        const transcript = String(event?.results?.[0]?.[0]?.transcript ?? '').trim();
        const reasonInput = $('public-reason');
        if (transcript && reasonInput) {
          const prev = String(reasonInput.value ?? '').trim();
          reasonInput.value = prev ? `${prev} ${transcript}` : transcript;
          state.answers.reason = reasonInput.value;
          state.answers.dictationUsed = true;
          reasonInput.dispatchEvent(new Event('input', { bubbles: true }));
        }
      };
      recognition.onerror = () => {
        if (dictateStatus) dictateStatus.textContent = state.locale === 'en' ? 'Dictation stopped.' : 'Dictée interrompue.';
      };
      recognition.onend = () => {
        recognition = null;
        dictateBtn.textContent = state.locale === 'en' ? 'Dictate' : 'Dicter';
      };
      try {
        recognition.start();
      } catch {
        recognition = null;
        dictateBtn.textContent = state.locale === 'en' ? 'Dictate' : 'Dicter';
      }
    });
  }
  const photoInput = $('intake-photo-input');
  if (photoInput && !photoInput.dataset.bound) {
    photoInput.dataset.bound = '1';
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      if (!file) return;
      try {
        const compressed = await compressIntakePhoto(file);
        state.answers.photoAttachment = compressed;
        state.dirty = true;
        paintIntakePhotoPreview();
        scheduleSave();
      } catch {
        showError($('form-error'), state.locale === 'en'
          ? 'Could not attach image. Please choose a smaller JPEG or PNG.'
          : 'Impossible de joindre cette image. Choisissez une photo plus petite.');
      } finally {
        photoInput.value = '';
      }
    });
  }
  const photoRemove = $('intake-photo-remove');
  if (photoRemove && !photoRemove.dataset.bound) {
    photoRemove.dataset.bound = '1';
    photoRemove.addEventListener('click', () => {
      delete state.answers.photoAttachment;
      if (photoInput) photoInput.value = '';
      state.dirty = true;
      paintIntakePhotoPreview();
      scheduleSave();
    });
  }
  const refreshBtn = $('ai-questions-refresh');
  if (refreshBtn && !refreshBtn.dataset.bound) {
    refreshBtn.dataset.bound = '1';
    refreshBtn.addEventListener('click', () => {
      void loadAdaptiveQuestionsForStage1({ force: true });
    });
  }
}

function syncDynamicQaAnswersArray() {
  const out = [];
  for (const q of state.aiQuestions ?? []) {
    const val = state.aiQuestionsAnswers[q.id];
    if (val === undefined || val === null || val === '' || (Array.isArray(val) && !val.length)) continue;
    const answerStr = Array.isArray(val) ? val.join(', ') : String(val);
    out.push({
      id: q.id,
      group: q.group || 'clinical',
      question: q.label,
      answer: answerStr,
      isRedFlag: Boolean(q.redFlagIf),
    });
  }
  if (out.length) state.answers.dynamicQa = out;
  else delete state.answers.dynamicQa;
  updateRedFlagAlert();
}

function updateRedFlagAlert() {
  const alertBox = $('intake-redflag-alert');
  if (!alertBox) return;
  const triggered = (state.aiQuestions ?? []).some((q) => {
    if (!q.redFlagIf) return false;
    const val = state.aiQuestionsAnswers[q.id];
    const normalized = String(val ?? '').trim().toLowerCase();
    return normalized === String(q.redFlagIf).trim().toLowerCase() || /^(oui|yes)\b/i.test(normalized);
  });
  if (!triggered) {
    alertBox.hidden = true;
    alertBox.textContent = '';
    return;
  }
  alertBox.textContent = state.locale === 'en'
    ? 'Attention: you reported a warning sign. A pharmacist will prioritize review. For urgent chest pain or breathing difficulty, call 911 or 811.'
    : 'Attention : vous avez signalé un symptôme à surveiller rapidement. En cas de détresse urgente ou de difficulté à respirer, appelez le 911 ou Info-Santé 811.';
  alertBox.hidden = false;
}

const QA_GROUP_LABELS = {
  fr: { red_flags: 'Signes à vérifier', clinical: 'Symptômes ciblés', context: 'Contexte', tried: 'Mesures essayées' },
  en: { red_flags: 'Warning checks', clinical: 'Targeted symptoms', context: 'Context', tried: 'Tried so far' },
};

function renderAdaptiveQuestions() {
  const host = $('ai-questions-host');
  if (!host || !state.standalone) return;
  host.replaceChildren();
  const lang = state.locale === 'en' ? 'en' : 'fr';
  for (const q of state.aiQuestions ?? []) {
    const card = document.createElement('div');
    card.className = 'ai-question-card';
    card.dataset.questionId = q.id;
    const tag = document.createElement('span');
    tag.className = q.redFlagIf ? 'ai-question-group-tag is-redflag' : 'ai-question-group-tag';
    tag.textContent = QA_GROUP_LABELS[lang]?.[q.group] || QA_GROUP_LABELS[lang].clinical;
    const label = document.createElement('p');
    label.className = 'ai-question-label';
    label.textContent = q.label;
    card.append(tag, label);

    if (q.type === 'text') {
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 300;
      input.placeholder = q.placeholder || '';
      input.value = String(state.aiQuestionsAnswers[q.id] ?? '');
      input.addEventListener('input', () => {
        if (input.value.trim()) state.aiQuestionsAnswers[q.id] = input.value.trim();
        else delete state.aiQuestionsAnswers[q.id];
        syncDynamicQaAnswersArray();
        state.dirty = true;
        scheduleSave();
      });
      card.append(input);
    } else if (q.type === 'scale') {
      const group = document.createElement('div');
      group.className = 'toggle-group ai-scale-group';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', q.label || (lang === 'en' ? 'Intensity 0 to 10' : 'Intensité de 0 à 10'));
      const readout = document.createElement('p');
      readout.className = 'ai-scale-value small';
      readout.setAttribute('aria-live', 'polite');
      const buttons = [];
      const syncScale = () => {
        const cur = String(state.aiQuestionsAnswers[q.id] ?? '').trim();
        const matchedDigit = /^(\d{1,2})(?:\s*\/\s*10)?$/.exec(cur)?.[1] ?? '';
        for (const b of buttons) {
          b.setAttribute('aria-pressed', String(b.dataset.value === matchedDigit));
        }
        readout.textContent = matchedDigit !== ''
          ? (lang === 'en' ? `Selected intensity: ${matchedDigit} / 10` : `Intensité sélectionnée : ${matchedDigit} / 10`)
          : '';
      };
      for (let n = 0; n <= 10; n += 1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toggle-pill';
        btn.dataset.value = String(n);
        btn.textContent = String(n);
        btn.addEventListener('click', () => {
          state.aiQuestionsAnswers[q.id] = `${n}/10`;
          syncScale();
          syncDynamicQaAnswersArray();
          state.dirty = true;
          scheduleSave();
        });
        buttons.push(btn);
        group.append(btn);
      }
      syncScale();
      card.append(group, readout);
    } else {
      const rawOptions = Array.isArray(q.options) && q.options.length
        ? q.options
        : (lang === 'en' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : [{ value: 'yes', label: 'Oui' }, { value: 'no', label: 'Non' }]);
      const options = rawOptions.map((opt) => (typeof opt === 'object' && opt !== null
        ? { value: String(opt.value ?? opt.label ?? ''), label: String(opt.label ?? opt.value ?? '') }
        : { value: String(opt), label: String(opt) }));
      const isMulti = q.type === 'multi';
      const group = document.createElement('div');
      group.className = 'toggle-group';
      group.setAttribute('role', 'group');
      const buttons = [];
      const syncBtns = () => {
        const cur = state.aiQuestionsAnswers[q.id];
        for (const b of buttons) {
          const v = b.dataset.value;
          const lbl = b.dataset.label;
          const active = isMulti
            ? (Array.isArray(cur) && (cur.includes(lbl) || cur.includes(v)))
            : (cur === lbl || cur === v);
          b.setAttribute('aria-pressed', String(active));
        }
      };
      for (const opt of options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toggle-pill';
        btn.dataset.value = opt.value;
        btn.dataset.label = opt.label;
        btn.textContent = opt.label;
        btn.addEventListener('click', () => {
          const storedVal = opt.label;
          if (isMulti) {
            const existing = Array.isArray(state.aiQuestionsAnswers[q.id]) ? [...state.aiQuestionsAnswers[q.id]] : [];
            const idx = existing.indexOf(storedVal);
            if (idx >= 0) existing.splice(idx, 1);
            else existing.push(storedVal);
            if (existing.length) state.aiQuestionsAnswers[q.id] = existing;
            else delete state.aiQuestionsAnswers[q.id];
          } else {
            if (state.aiQuestionsAnswers[q.id] === storedVal) delete state.aiQuestionsAnswers[q.id];
            else state.aiQuestionsAnswers[q.id] = storedVal;
          }
          syncBtns();
          syncDynamicQaAnswersArray();
          state.dirty = true;
          scheduleSave();
        });
        buttons.push(btn);
        group.append(btn);
      }
      syncBtns();
      card.append(group);
    }
    host.append(card);
  }
  updateRedFlagAlert();
}

async function fetchAiQuestionsPayload(payload) {
  const relayReply = await handoffFetch('ai-questions', payload);
  if (relayReply?.ok && Array.isArray(relayReply.questions)) return relayReply;
  try {
    const resp = await fetch('/api/ai/questions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(payload),
    });
    const parsed = await resp.json();
    if (parsed?.ok && Array.isArray(parsed.questions)) return parsed;
  } catch { /* fallback handled below */ }
  return null;
}

async function loadAdaptiveQuestionsForStage1({ force = false } = {}) {
  if (!state.standalone) return;
  const motif = String(state.answers.reason ?? '').trim();
  const category = state.answers.category || 'consultation';
  const locale = state.locale === 'en' ? 'en' : 'fr';
  const key = `${locale}|${category}|${motif}`;
  if (!force && state.aiQuestionsKey === key && state.aiQuestions.length) {
    renderAdaptiveQuestions();
    return;
  }
  state.aiQuestionsLoading = true;
  if ($('ai-questions-status')) {
    $('ai-questions-status').textContent = locale === 'en'
      ? 'Tailoring clinical questions…'
      : 'Préparation des questions ciblées…';
  }
  const res = await fetchAiQuestionsPayload({ locale, category, motif });
  if (state.aiQuestionsKey === key && !force) {
    state.aiQuestionsLoading = false;
    return;
  }
  state.aiQuestionsLoading = false;
  state.aiQuestionsKey = key;
  if (res?.questions?.length) {
    state.aiQuestions = res.questions;
    if (Array.isArray(state.answers.dynamicQa)) {
      for (const qa of state.answers.dynamicQa) {
        if (qa?.id && qa.answer && state.aiQuestionsAnswers[qa.id] === undefined) {
          state.aiQuestionsAnswers[qa.id] = qa.answer;
        }
      }
    }
    if ($('ai-questions-status')) {
      $('ai-questions-status').textContent = res.topicLabel
        ? (locale === 'en' ? `Protocol: ${res.topicLabel}` : `Volet clinique : ${res.topicLabel}`)
        : '';
    }
  } else {
    state.aiQuestions = [];
    if ($('ai-questions-status')) $('ai-questions-status').textContent = '';
  }
  renderAdaptiveQuestions();
}

// Standalone identity controls: name, phone and explicit sex choice are always required.
// RAMQ populates DOB cleanly when unambiguous (without deducing or displaying sex in a banner),
// and reveals ambiguous-century choice buttons only when two birth years are possible.
const QC_POSTAL = /^[A-Z]\d[A-Z] ?\d[A-Z]\d$/;

function formatIdentityDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return new Intl.DateTimeFormat(state.locale, {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(date);
}

function attachIntakeIdentityControls() {
  const ramq = $('private-ramq');
  const dob = $('private-dateOfBirth');
  if (!ramq) return;
  const ramqField = ramq.closest('.field');
  const dobField = dob?.closest('.field');
  let initializing = true;
  let lastRamqRaw = '';
  const markDirty = () => {
    if (initializing) return;
    state.dirty = true;
    if (!state.submitting) state.submissionId = null;
    scheduleSave();
  };
  const setError = (id, message) => {
    const error = state.controls[`private-${id}`]?.error;
    if (error) { error.textContent = message || ''; error.hidden = !message; }
    const control = $(`private-${id}`);
    markControlInvalid(control, Boolean(message));
  };
  const setRequired = (id, required) => {
    const entry = state.controls[`private-${id}`];
    const control = $(`private-${id}`);
    if (!entry || !control) return;
    entry.required = required;
    if (required) control.setAttribute('aria-required', 'true');
    else control.removeAttribute('aria-required');
    const label = control.closest('.field')?.querySelector('label');
    if (label) label.textContent = entry.field.label + (required ? ' *' : '');
  };
  const toggleLabel = document.createElement('label');
  toggleLabel.className = 'consent no-ramq ramq-none-toggle';
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.id = 'private-noRamq';
  const toggleText = document.createElement('span');
  toggleText.textContent = t('noRamqLabel');
  toggleLabel.append(toggle, toggleText);

  const centuryBox = document.createElement('div');
  centuryBox.className = 'identity-derived';
  centuryBox.id = 'private-ramq-century';
  centuryBox.hidden = true;
  const centuryLine = document.createElement('p');
  centuryLine.className = 'hint';
  centuryLine.id = 'private-ramq-century-text';
  const choices = document.createElement('div');
  choices.className = 'row';
  choices.setAttribute('role', 'group');
  choices.setAttribute('aria-labelledby', 'private-ramq-century-text');
  centuryBox.append(centuryLine, choices);

  if (ramqField) {
    const ramqError = $('private-ramq-error');
    if (ramqError) ramqField.insertBefore(toggleLabel, ramqError);
    else ramqField.append(toggleLabel);
    ramqField.append(centuryBox);
  }

  const applyRamq = (raw) => {
    lastRamqRaw = raw;
    delete state.privateAnswers.dateOfBirth;
    if (dob) dob.value = '';
    centuryLine.textContent = '';
    choices.replaceChildren();
    centuryBox.hidden = true;
    if (!raw) {
      delete state.privateAnswers.ramq;
      setError('ramq', '');
      return;
    }
    if (raw.length < 12) {
      delete state.privateAnswers.ramq;
      setError('ramq', '');
      return;
    }
    const result = deriveRamq(raw);
    if (!result.ok || !result.centuryCandidates.length) {
      delete state.privateAnswers.ramq;
      setError('ramq', t('ramqInvalid'));
      return;
    }
    setError('ramq', '');
    state.privateAnswers.ramq = result.normalized;
    if (result.dob) {
      state.privateAnswers.dateOfBirth = result.dob;
      if (dob) dob.value = result.dob;
      markDirty();
      return;
    }
    centuryLine.textContent = `${result.formatted} — ${t('ramqAmbiguous')}`;
    centuryBox.hidden = false;
    for (const candidate of result.centuryCandidates) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = formatIdentityDate(candidate);
      button.addEventListener('click', () => {
        state.privateAnswers.dateOfBirth = candidate;
        if (dob) dob.value = candidate;
        setError('ramq', '');
        centuryBox.hidden = true;
        markDirty();
      });
      choices.append(button);
    }
    markDirty();
  };

  const applyMode = ({ reset = false } = {}) => {
    const noCard = toggle.checked;
    state.noRamq = noCard;
    const ramqLabel = ramqField?.querySelector('label[for="private-ramq"]');
    if (ramqLabel) ramqLabel.hidden = noCard;
    ramq.hidden = noCard;
    ramq.disabled = noCard;
    if (noCard) centuryBox.hidden = true;
    if (dobField) dobField.hidden = !noCard;
    setRequired('ramq', !noCard);
    setRequired('dateOfBirth', noCard);
    setRequired('address', noCard);
    setRequired('postalCode', noCard);
    if (noCard) {
      lastRamqRaw = '';
      if (reset || state.privateAnswers.ramq) {
        delete state.privateAnswers.ramq;
        delete state.privateAnswers.dateOfBirth;
        if (dob) dob.value = '';
      }
      ramq.value = '';
      setError('ramq', '');
    } else {
      if (reset) {
        delete state.privateAnswers.dateOfBirth;
        if (dob) dob.value = '';
      }
      if (state.privateAnswers.ramq) ramq.value = formatLiveRamq(state.privateAnswers.ramq);
    }
    markDirty();
  };

  const syncRamqFromFormatted = (formatted) => {
    const raw = String(formatted ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const derived = deriveRamq(raw);
    if (raw === lastRamqRaw && (!derived.ok || !derived.ambiguous || state.privateAnswers.dateOfBirth || choices.childElementCount > 0)) {
      if (derived.ok && !toggle.checked) state.privateAnswers.ramq = derived.normalized;
      return;
    }
    applyRamq(raw);
  };
  attachLiveFormatter(ramq, formatLiveRamq, { onFormatted: syncRamqFromFormatted });
  ramq.addEventListener('change', () => {
    ramq.value = formatLiveRamq(ramq.value);
    syncRamqFromFormatted(ramq.value);
  });
  toggle.checked = state.noRamq === true;
  toggle.addEventListener('change', () => applyMode({ reset: true }));
  if (state.privateAnswers.ramq && !state.noRamq) {
    const result = deriveRamq(state.privateAnswers.ramq);
    ramq.value = formatLiveRamq(state.privateAnswers.ramq);
    if (result.ok) {
      state.privateAnswers.ramq = result.normalized;
      if (result.dob && !state.privateAnswers.dateOfBirth) {
        state.privateAnswers.dateOfBirth = result.dob;
        if (dob) dob.value = result.dob;
      }
      if (result.dob || state.privateAnswers.dateOfBirth) lastRamqRaw = result.normalized;
    }
  }
  applyMode();
  if (!toggle.checked) {
    const entry = state.controls['private-dateOfBirth'];
    if (entry) entry.required = false;
  }
  initializing = false;
}

function attachAddressAutocomplete() {
  const address = $('private-address');
  const postal = $('private-postalCode');
  if (!address) return;
  // A local preview with PLACES_STUB keeps the field free-text: attaching the stub search would
  // replace whatever the patient typed with the fixture address on the first suggestion click.
  if (!state.placesEnabled || state.placesStub) {
    if (state.placesStub) {
      const hint = address.closest?.('.field')?.querySelector?.('.hint');
      if (hint) {
        hint.textContent = state.locale === 'en'
          ? 'Enter your address manually (Google Places autocomplete inactive in local preview).'
          : 'Saisie libre de l’adresse (autocomplétion Google Places inactive en aperçu local).';
      }
    }
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'address-autocomplete';
  address.before(wrap);
  wrap.append(address);
  const list = document.createElement('ul');
  list.id = 'private-address-suggestions';
  list.className = 'address-suggestions';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  wrap.append(list);

  let timer = null;
  let seq = 0;
  const hideList = () => {
    list.hidden = true;
    list.replaceChildren();
  };
  address.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideList();
  });
  document.addEventListener('click', (event) => {
    if (!wrap.contains?.(event.target)) hideList();
  });
  address.addEventListener('input', () => {
    clearTimeout(timer);
    const query = address.value.trim();
    if (query.length < 3) { hideList(); return; }
    const callSeq = ++seq;
    timer = setTimeout(async () => {
      const result = await handoffFetch('address-search', { query, lang: state.locale }).catch(() => null);
      if (callSeq !== seq) return;
      const items = result?.ok && Array.isArray(result.suggestions) ? result.suggestions : [];
      list.replaceChildren();
      if (!items.length) { list.hidden = true; return; }
      for (const item of items) {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'option');
        btn.textContent = item.text;
        btn.addEventListener('click', async () => {
          hideList();
          const detail = await handoffFetch('address-detail', { placeId: item.placeId }).catch(() => null);
          if (!detail?.ok || !detail.address) return;
          const fullAddr = [detail.address.street, detail.address.city].filter(Boolean).join(', ');
          address.value = fullAddr;
          state.privateAnswers.address = fullAddr;
          address.removeAttribute('aria-invalid');
          state.controls['private-address']?.error?.setAttribute('hidden', '');
          if (postal && detail.address.postalCode) {
            postal.value = detail.address.postalCode;
            state.privateAnswers.postalCode = detail.address.postalCode;
            postal.removeAttribute('aria-invalid');
            state.controls['private-postalCode']?.error?.setAttribute('hidden', '');
          }
          state.dirty = true;
          scheduleSave();
        });
        li.append(btn);
        list.append(li);
      }
      list.hidden = false;
    }, 220);
  });
}

function pairFields(ids, className) {
  const nodes = ids.map((id) => $(`private-${id}`)?.closest('.field')).filter(Boolean);
  if (nodes.length !== ids.length) return;
  const row = document.createElement('div');
  row.className = 'field-row ' + className;
  nodes[0].before(row);
  for (const node of nodes) row.append(node);
}

function attachDateFields() {
  const due = $('private-dueDate');
  const dueField = due?.closest('.field');
  const pregnant = $('private-pregnant');
  const updateDue = () => {
    const yes = pregnant?.value === 'yes';
    if (dueField) dueField.hidden = !yes;
    if (!yes) {
      delete state.privateAnswers.dueDate;
      if (due) due.value = '';
      const entry = state.controls['private-dueDate'];
      if (entry) entry.required = false;
    } else {
      const entry = state.controls['private-dueDate'];
      if (entry) entry.required = true;
    }
  };
  pregnant?.addEventListener('change', updateDue);
  updateDue();
}

function attachChoicePair(fieldId, noneKey) {
  const text = $(`private-${fieldId}`);
  if (!text) return;
  const field = text.closest('.field');
  const none = t(noneKey);
  const yesLabel = state.definition?.identity?.find((item) => item.id === 'pregnant')
    ?.values?.find((item) => item.value === 'yes')?.label ?? t('yesChoice') ?? 'Oui';
  const noneLabels = new Set(LOCALES.map((code) => STATIC[code]?.[noneKey]).filter(Boolean));
  const current = state.privateAnswers[fieldId];
  const isNone = !current || current === 'none' || noneLabels.has(current);
  let mode = isNone ? 'none' : 'yes';

  const choice = document.createElement('div');
  choice.id = `private-${fieldId}-choice`;
  choice.className = 'toggle-group';
  choice.setAttribute('role', 'group');
  const btns = [];
  const syncBtns = () => {
    for (const btn of btns) btn.setAttribute('aria-pressed', btn.dataset?.value === mode ? 'true' : 'false');
  };
  for (const [val, label] of [['none', none], ['yes', yesLabel]]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toggle-pill';
    btn.dataset.value = val;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      mode = val;
      syncBtns();
      choice.dispatchEvent(new Event('change', { bubbles: true }));
    });
    btns.push(btn);
    choice.append(btn);
  }
  syncBtns();
  Object.defineProperty(choice, 'value', {
    get() { return mode; },
    set(val) {
      mode = val === 'yes' ? 'yes' : 'none';
      syncBtns();
    },
  });

  text.hidden = mode !== 'yes';
  if (mode !== 'yes') {
    state.privateAnswers[fieldId] = none;
    text.value = '';
  }
  const updateRequired = () => {
    const entry = state.controls[`private-${fieldId}`];
    if (entry) entry.required = mode === 'yes' && !text.value.trim();
  };
  choice.addEventListener('change', () => {
    const yes = mode === 'yes';
    text.hidden = !yes;
    if (yes) {
      const stored = state.privateAnswers[fieldId];
      if (!stored || stored === 'none' || noneLabels.has(stored)) {
        delete state.privateAnswers[fieldId];
        text.value = '';
      }
      text.focus?.();
    } else {
      state.privateAnswers[fieldId] = none;
      text.value = '';
    }
    updateRequired();
    state.dirty = true;
    scheduleSave();
  });
  text.addEventListener('input', updateRequired);
  field.insertBefore(choice, text);
  updateRequired();
}

function attachAllergyChoice() {
  return attachChoicePair('allergies', 'allergyNone');
}

function attachIntoleranceChoice() {
  return attachChoicePair('intolerances', 'intoleranceNone');
}

function attachPhoneFormat() {
  const phone = $('private-phone');
  if (!phone) return;
  phone.value = formatLivePhone(phone.value);
  state.privateAnswers.phone = phone.value || undefined;
  attachLiveFormatter(phone, formatLivePhone, {
    onFormatted: (formatted) => {
      state.privateAnswers.phone = formatted || undefined;
      if (formatted) {
        markControlInvalid(phone, false);
        state.controls[phone.id]?.error?.setAttribute('hidden', '');
      }
    },
  });
}

function attachPostalFormat() {
  const postal = $('private-postalCode');
  if (!postal) return;
  postal.addEventListener('input', () => {
    postal.value = postal.value.toUpperCase();
    state.privateAnswers.postalCode = postal.value || undefined;
  });
  postal.addEventListener('blur', () => {
    const normalized = postal.value.toUpperCase().replace(/\s+/g, '').replace(/^(.{3})(.+)$/, '$1 $2');
    if (QC_POSTAL.test(normalized)) {
      postal.value = normalized;
      state.privateAnswers.postalCode = normalized;
    }
  });
}

function decorateIdentityFields() {
  pairFields(['firstName', 'lastName'], 'names');
  pairFields(['phone', 'email'], 'contact');
  pairFields(['ramq', 'sex'], 'ramq-sex');
  pairFields(['address', 'postalCode'], 'address');
  pairFields(['heightCm', 'weightKg'], 'biometrics');
  pairFields(['allergies', 'intolerances'], 'allergies-row');
  pairFields(['pregnant', 'breastfeeding'], 'pregnancy');
  attachDateFields();
  attachAllergyChoice();
  attachIntoleranceChoice();
  attachPhoneFormat();
  attachPostalFormat();
  attachBiometricUnitHelpers();
  attachAddressAutocomplete();
  attachIntakeIdentityControls();
}

function renderIntent() {
  const host = $('intent-field');
  if (!host) return;
  host.replaceChildren();
  const intent = state.definition?.intent;
  if (!intent) return;
  const field = document.createElement('div');
  field.className = 'field';
  const label = document.createElement('label');
  label.htmlFor = 'public-intent';
  label.textContent = intent.label;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.id = 'public-intent-hint';
  hint.textContent = intent.hint;
  const select = document.createElement('select');
  select.id = 'public-intent';
  select.setAttribute('aria-describedby', hint.id);
  const none = document.createElement('option');
  none.value = '';
  none.textContent = intent.blank || '—';
  select.append(none);
  for (const option of intent.values ?? []) {
    const node = document.createElement('option');
    node.value = option.value;
    node.textContent = option.label;
    select.append(node);
  }
  select.value = state.intent ?? '';
  select.addEventListener('change', () => {
    state.intent = select.value || null;
    state.dirty = true;
    if (!state.submitting) state.submissionId = null;
    scheduleSave();
  });
  field.append(label, hint, select);
  host.append(field);
}

function syncStandaloneSexVisibility() {
  if (!state.standalone) return;
  const isMale = state.privateAnswers?.sex === 'male';
  for (const id of ['pregnant', 'breastfeeding']) {
    const control = $(`private-${id}`);
    const field = control?.closest?.('.field');
    if (field) field.hidden = isMale;
    if (isMale) {
      delete state.privateAnswers[id];
      if (control) control.value = '';
    }
  }
  if (isMale) {
    delete state.privateAnswers.dueDate;
    const due = $('private-dueDate');
    if (due) due.value = '';
    const dueField = due?.closest?.('.field');
    if (dueField) dueField.hidden = true;
  }
}

function renderFormLabels() {
  if (!state.definition) return;
  const identity = state.standalone
    ? state.definition.identity.filter((field) => field.id !== 'priorFile')
    : state.definition.identity;

  if (state.standalone) {
    if ($('clinixio-step0-host')) $('clinixio-step0-host').hidden = false;
    if ($('clinixio-step1-host')) $('clinixio-step1-host').hidden = false;
    if ($('safety-fields')) $('safety-fields').hidden = false;
    if ($('clinixio-identity-slot')) $('clinixio-identity-slot').hidden = false;
    const identityHost = $('identity-fields');
    if (identityHost && $('clinixio-identity-slot') && identityHost.parentElement !== $('clinixio-identity-slot')) {
      $('clinixio-identity-slot').append(identityHost);
    }
    const intentHost = $('intent-field');
    const q1Host = $('question-fields-1');
    if (intentHost && $('clinixio-reason-slot') && intentHost.parentElement !== $('clinixio-reason-slot')) {
      $('clinixio-reason-slot').append(intentHost);
    }
    if (q1Host && $('clinixio-reason-slot') && q1Host.parentElement !== $('clinixio-reason-slot')) {
      $('clinixio-reason-slot').append(q1Host);
    }
    renderCategoryCards();
    renderIntent();
    const safetyFields = identity.filter((field) => STANDALONE_SAFETY_IDS.has(field.id));
    const adminIdentityFields = identity.filter((field) => !STANDALONE_SAFETY_IDS.has(field.id));
    renderInto('safety-fields', safetyFields, state.privateAnswers, 'private', true);
    renderInto('identity-fields', adminIdentityFields, state.privateAnswers, 'private', true);
    decorateIdentityFields();
    syncStandaloneSexVisibility();
    $('private-sex')?.addEventListener('change', syncStandaloneSexVisibility);
    bindClinixioStep0Tools();
    paintIntakePhotoPreview();
    paintDirectPharmacyBanner();

    const buckets = [[], [], [], []];
    for (const field of state.definition.questions) {
      buckets[stageForQuestion(field.id)]?.push(field);
    }
    const renderQuestionList = (container, fields) => {
      if (!container) return;
      container.replaceChildren();
      for (const field of fields) {
        container.append(fieldNode({
          field: field.id === 'reason'
            ? { ...field, label: handoffCopy(state.locale).consultationReason } : field,
          value: state.answers[field.id], idPrefix: 'public', required: Boolean(field.required),
          onInput: (control) => {
            const value = control.value === '' ? undefined : (field.kind === 'number' ? Number(control.value) : control.value);
            if (value === undefined || (field.kind === 'number' && !Number.isFinite(value))) delete state.answers[field.id];
            else state.answers[field.id] = value;
            control.removeAttribute('aria-invalid');
        control.closest?.('.field')?.classList?.remove('field-invalid');
            state.controls[control.id]?.error.setAttribute('hidden', '');
            if (field.id === 'product') syncProductFollowUp();
            if (conditionalRules().some((rule) => rule.parent === field.id)) {
              syncConditionalQuestions({ focusParent: value === 'yes' ? field.id : null });
            }
            state.dirty = true;
            if (!state.submitting) state.submissionId = null;
            scheduleSave();
          },
        }));
      }
    };
    renderQuestionList($('question-fields-1'), buckets[0]);
    renderQuestionList($('clinixio-extra-symptoms'), buckets[1]);
    renderQuestionList($('question-fields-2'), buckets[2]);
    if ($('question-fields-3')) $('question-fields-3').replaceChildren();
    syncProductFollowUp();
    syncConditionalQuestions();
    return;
  }

  if ($('clinixio-step0-host')) $('clinixio-step0-host').hidden = true;
  if ($('clinixio-step1-host')) $('clinixio-step1-host').hidden = true;
  if ($('safety-fields')) { $('safety-fields').hidden = true; $('safety-fields').replaceChildren(); }
  if ($('clinixio-identity-slot')) $('clinixio-identity-slot').hidden = true;
  const identityHost = $('identity-fields');
  if (identityHost && $('stage-0') && identityHost.parentElement !== $('stage-0')) {
    $('stage-0').append(identityHost);
  }
  const intentHost = $('intent-field');
  const q1Host = $('question-fields-1');
  if (intentHost && $('stage-1') && intentHost.parentElement !== $('stage-1')) {
    $('stage-1').append(intentHost);
  }
  if (q1Host && $('stage-1') && q1Host.parentElement !== $('stage-1')) {
    $('stage-1').append(q1Host);
  }
  renderIntent();
  renderInto('identity-fields', identity, state.privateAnswers, 'private', true);
  const buckets = [null, [], [], [], []];
  for (const field of state.definition.questions) buckets[stageForQuestion(field.id)]?.push(field);
  for (const [index, fields] of buckets.entries()) {
    if (!index || !fields?.length) continue;
    const container = $(`question-fields-${index}`);
    container.replaceChildren();
    for (const field of fields) {
      container.append(fieldNode({
        field,
        value: state.answers[field.id], idPrefix: 'public', required: Boolean(field.required),
        onInput: (control) => {
          const value = control.value === '' ? undefined : (field.kind === 'number' ? Number(control.value) : control.value);
          if (value === undefined || (field.kind === 'number' && !Number.isFinite(value))) delete state.answers[field.id];
          else state.answers[field.id] = value;
          control.removeAttribute('aria-invalid');
        control.closest?.('.field')?.classList?.remove('field-invalid');
          state.controls[control.id]?.error.setAttribute('hidden', '');
          if (field.id === 'product') syncProductFollowUp();
          if (conditionalRules().some((rule) => rule.parent === field.id)) {
            syncConditionalQuestions({ focusParent: value === 'yes' ? field.id : null });
          }
          state.dirty = true;
          if (!state.submitting) state.submissionId = null;
          scheduleSave();
        },
      }));
    }
  }
  syncProductFollowUp();
  syncConditionalQuestions();
}

function syncProductFollowUp() {
  const recInput = $('public-productRecommendedBy');
  const recWrap = recInput?.closest('.field');
  if (!recWrap || !recInput) return;
  const hasProduct = Boolean(String(state.answers.product ?? '').trim());
  recWrap.hidden = !hasProduct;
  if (!hasProduct) {
    recInput.value = '';
    delete state.answers.productRecommendedBy;
    recInput.removeAttribute('aria-invalid');
    state.controls['public-productRecommendedBy']?.error?.setAttribute('hidden', '');
  }
}

// Conditional details are shown only while their parent answer matches. Hiding also clears the stale
// detail so the encrypted payload never carries an answer the patient no longer gave.
function syncConditionalQuestions({ focusParent = null } = {}) {
  for (const rule of conditionalRules()) {
    const input = $(`public-${rule.detail}`);
    if (!input) continue;
    const wrap = input.closest?.('.field') ?? null;
    const open = rule.when.includes(state.answers[rule.parent]);
    if (wrap) wrap.hidden = !open;
    if (!open) {
      input.value = '';
      delete state.answers[rule.detail];
      input.removeAttribute?.('aria-invalid');
      state.controls[`public-${rule.detail}`]?.error?.setAttribute('hidden', '');
    } else if (focusParent === rule.parent) {
      input.focus?.();
    }
  }
}

let handoff;
function paintStandalone() {
  const copy = handoffCopy(state.locale);
  document.title = 'PharmaSoins — ' + copy.title;
  handoff.paint();
}

function startStandalone(definition, { offlineMode = null, customSubmit = null } = {}) {
  state.standalone = true;
  state.definition = definition;
  state.receiptHasEmail = false;
  const requestedEdit = new URLSearchParams(location.search).get('modifier');
  state.editCaseId = /^[a-f0-9]{64}$/.test(requestedEdit ?? '') ? requestedEdit : null;
  state.editLoading = Boolean(state.editCaseId);
  state.editUnavailable = false;
  const resumeDraft = new URLSearchParams(location.search).get('reprendre') === '1';
  if (!state.kiosk && !state.editCaseId) {
    const draft = resumeDraft ? readDraft() : null;
    if (draft) {
      state.answers = draft.answers ?? {};
      state.privateAnswers = { ...(draft.identity ?? {}) };
      state.intent = draft.intent ?? null;
      state.noRamq = draft.noRamq === true;
      state.stage = Math.min(ALL_STAGES - 1, Math.max(0, Number(draft.stage) || 0));
      state.resumedDraft = true;
    }
  }
  handoff = bindHandoff({
    offlineMode,
    customSubmit,
    getDirectPharmacy: () => state.directPharmacy,
    getForm: () => ({
      locale: state.locale, intent: state.intent, answers: state.answers,
      identity: { ...state.privateAnswers },
    }),
    showReceipt: (receipt, form) => {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      const isKioskTablet = Boolean(state.kiosk?.kioskTablet);
      if (!isKioskTablet) clearDraft();
      // Read the email flag before privateAnswers is cleared: the receipt decides whether to offer
      // emailing the case link, and the server re-reads the encrypted form when sending.
      state.receiptHasEmail = Boolean(form?.identity?.email);
      state.receiptRef = receipt.ref ?? null;
      state.receiptCaseId = receipt.caseId ?? null;
      if (!isKioskTablet && (receipt.kind === 'pin-qr' || receipt.kind === 'vault-qr')) {
        state.lastSubmittedForm = {
          locale: form.locale,
          intent: form.intent ?? null,
          answers: { ...(form.answers ?? {}) },
          identity: { ...(form.identity ?? {}) },
        };
        const reasonField = state.definition?.questions?.find((entry) => entry.id === 'reason');
        const reasonOption = reasonField?.values?.find((entry) => entry.value === form?.answers?.reason);
        const saved = saveLocalHandoff({
          id: state.receiptLocalId || undefined,
          kind: receipt.kind,
          url: receipt.url,
          payload: receipt.payload,
          pin: receipt.pin ?? '',
          pharmacyName: receipt.pharmacyName ?? '',
          reason: reasonOption?.label ?? String(form?.answers?.reason ?? ''),
        });
        state.receiptLocalId = saved?.id ?? null;
      } else {
        state.lastSubmittedForm = null;
        state.receiptLocalId = null;
      }
      state.resumedDraft = false;
      state.visitedReview = false;
      state.answers = {};
      state.privateAnswers = {};
      state.aiQuestions = [];
      state.aiQuestionsKey = '';
      state.aiQuestionsAnswers = {};
      state.noRamq = false;
      state.intent = null;
      state.editCaseId = null;
      state.editUnavailable = false;
      renderFormLabels();
      $('review-summary').replaceChildren();
      view('handoff');
      paintLocalNotices();
      paintReceiptActions();
      if (isKioskTablet) scheduleKioskAutoReset(receipt.kind);
    },
    edit: () => { state.stage = 0; renderStage(); },
    getEditCaseId: () => state.editCaseId,
    validateBeforeSubmit: validateIdentityForSubmit,
  });
  for (const id of ['standalone-intro', 'handoff-review']) $(id).hidden = false;
  for (const id of ['review-draft-notice', 'legacy-consent']) $(id).hidden = true;
  if (!state.standaloneBound) {
    state.standaloneBound = true;
    $('handoff-email-send')?.addEventListener('click', () => { void sendReceiptEmail(); });
    $('receipt-edit')?.addEventListener('click', (event) => {
      if (state.receiptCaseId || !state.lastSubmittedForm) return;
      event.preventDefault();
      const prev = state.lastSubmittedForm;
      state.answers = { ...(prev.answers ?? {}) };
      state.privateAnswers = { ...(prev.identity ?? {}) };
      state.aiQuestionsKey = '';
      state.aiQuestionsAnswers = Object.fromEntries(
        (prev.answers?.dynamicQa ?? []).map((qa) => [qa.id, qa.answer]),
      );
      state.intent = prev.intent ?? null;
      state.noRamq = !state.privateAnswers.ramq;
      state.visitedReview = true;
      state.stage = 0;
      handoff?.reset?.();
      renderFormLabels();
      view('form');
      renderStage();
      paintLocalNotices();
    });
  }
  for (const node of document.querySelectorAll('[data-legacy-form]')) node.hidden = true;
  setLocale(state.locale, { persist: !state.kiosk?.kioskTablet });
  view('form', { focusHeading: false });
  renderStage({ focusHeading: false });
  paintLocalNotices();
  if (state.editCaseId) void loadEditCase();
  if (!state.kiosk && !state.editCaseId) void resolveDirectPharmacyFromUrl();
}

function clearKioskTimers() {
  if (state.kiosk?.countdownTimer) {
    clearInterval(state.kiosk.countdownTimer);
    state.kiosk.countdownTimer = null;
  }
  if (state.kiosk?.idleTimer) {
    clearTimeout(state.kiosk.idleTimer);
    state.kiosk.idleTimer = null;
  }
}

function resetKioskForNextPatient() {
  if (!state.kiosk) return;
  clearKioskTimers();
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  state.resumedDraft = false;
  state.visitedReview = false;
  state.answers = {};
  state.privateAnswers = {};
  state.aiQuestions = [];
  state.aiQuestionsKey = '';
  state.aiQuestionsAnswers = {};
  state.noRamq = false;
  state.intent = null;
  state.editCaseId = null;
  state.editUnavailable = false;
  state.receiptRef = null;
  state.receiptCaseId = null;
  state.receiptLocalId = null;
  state.lastSubmittedForm = null;
  state.receiptHasEmail = false;
  state.stage = 0;
  handoff?.reset?.();
  if ($('kiosk-reset-countdown')) $('kiosk-reset-countdown').textContent = '';
  renderFormLabels();
  $('review-summary').replaceChildren();
  if (state.kiosk.initialLocale && state.locale !== state.kiosk.initialLocale) {
    void switchLocale(state.kiosk.initialLocale);
  }
  view('form', { focusHeading: false });
  renderStage({ focusHeading: false });
  paintLocalNotices();
}

function scheduleKioskAutoReset(receiptKind) {
  clearKioskTimers();
  if (!state.kiosk) return;
  if (receiptKind === 'kiosk-direct') {
    let remaining = 5;
    const renderCountdown = () => {
      if ($('kiosk-reset-countdown')) {
        $('kiosk-reset-countdown').textContent = `Nouveau formulaire prêt dans ${remaining} s…`;
      }
    };
    renderCountdown();
    state.kiosk.countdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        resetKioskForNextPatient();
      } else {
        renderCountdown();
      }
    }, 1000);
  } else if (receiptKind === 'vault-qr') {
    state.kiosk.idleTimer = setTimeout(() => resetKioskForNextPatient(), 180_000);
  }
}

function parseKioskFromLocation() {
  const params = new URLSearchParams(location.search);
  const rawHash = (location.hash || '').replace(/^#/, '');
  const hash = new URLSearchParams(rawHash);
  const hasKioskParam = params.get('kiosk') === '1';
  const patientPoster = hash.get('mode') === 'qr' && hash.get('patient') === '1';
  if (!hasKioskParam && !patientPoster) return null;
  const mode = hash.get('mode');
  const vaultId = hash.get('v');
  const publicKeyCompact = hash.get('pk');
  const pharmacyName = hash.get('pn');
  const token = hash.get('kt') || '';
  history.replaceState(null, '', hasKioskParam ? `${location.pathname}?kiosk=1` : location.pathname);
  if (!['lan', 'folder', 'qr'].includes(mode) || !vaultId || !publicKeyCompact || !pharmacyName) {
    return { invalid: true };
  }
  if (mode === 'lan' && !token) return { invalid: true };
  return {
    invalid: false,
    mode,
    vaultId,
    publicKeyCompact,
    pharmacyName,
    token,
    patientPoster,
    kioskTablet: !patientPoster,
  };
}

async function startKioskMode(kioskConfig) {
  state.kiosk = {
    ...kioskConfig,
    initialLocale: state.locale,
    inboxAdapter: null,
    countdownTimer: null,
    idleTimer: null,
  };
  if (kioskConfig.kioskTablet) {
    document.body?.classList?.add('kiosk-mode');
  }
  if ($('kiosk-header-bar')) $('kiosk-header-bar').hidden = false;
  if ($('kiosk-pharmacy-name')) $('kiosk-pharmacy-name').textContent = kioskConfig.pharmacyName;
  if ($('kiosk-status-badge')) {
    $('kiosk-status-badge').textContent = kioskConfig.patientPoster
      ? 'Code QR sans NIP'
      : kioskConfig.mode === 'lan'
        ? 'Envoi chiffré direct (LAN)'
        : kioskConfig.mode === 'folder'
          ? 'Dossier partagé à connecter'
          : 'Mode kiosque QR';
  }
  const lanInsecure = kioskConfig.mode === 'lan' && !globalThis.crypto?.subtle;
  if (lanInsecure && $('banner')) {
    $('banner').textContent = 'Chiffrement indisponible sur HTTP non sécurisé. Lancez le serveur local avec --https pour utiliser un iPad sur le réseau local.';
    $('banner').hidden = false;
  }
  if (kioskConfig.mode === 'folder') {
    const connectBtn = $('kiosk-connect-inbox');
    if (connectBtn) connectBtn.hidden = false;
    try {
      const { loadSavedDirectoryHandle, saveDirectoryHandle, SharedInboxAdapter } = await import('/vault-adapters.js');
      const saved = await loadSavedDirectoryHandle('kiosk-inbox');
      if (saved && typeof saved.queryPermission === 'function' && (await saved.queryPermission({ mode: 'readwrite' })) === 'granted') {
        state.kiosk.inboxAdapter = new SharedInboxAdapter(saved);
        if ($('kiosk-status-badge')) $('kiosk-status-badge').textContent = `Dossier connecté · ${saved.name || 'inbox'}`;
      }
      connectBtn?.addEventListener('click', async () => {
        try {
          const handle = await globalThis.showDirectoryPicker({ id: 'pharmasoins-kiosk-inbox', mode: 'readwrite' });
          await saveDirectoryHandle(handle, 'kiosk-inbox');
          state.kiosk.inboxAdapter = new SharedInboxAdapter(handle);
          if ($('kiosk-status-badge')) $('kiosk-status-badge').textContent = `Dossier connecté · ${handle.name || 'inbox'}`;
        } catch {
          showLive('Connexion au dossier annulée.');
        }
      });
    } catch { /* folder API unavailable */ }
  }
  $('kiosk-next-patient')?.addEventListener('click', resetKioskForNextPatient);
  $('kiosk-qr-done')?.addEventListener('click', resetKioskForNextPatient);
  const defs = await loadStaticDefinitions();
  const def = defs[state.locale] ?? defs.fr;
  startStandalone(def, {
    offlineMode: `kiosk-${kioskConfig.mode}`,
    customSubmit: async (form) => {
      if (kioskConfig.mode === 'lan' && !globalThis.crypto?.subtle) {
        return { ok: false, message: 'Chiffrement indisponible sur HTTP non sécurisé.' };
      }
      const { decodePublicKeyCompact, sealInboxSubmission, encodeVaultQr } = await import('/relay/v1/vault-crypto.js');
      const recipientPublicJwk = decodePublicKeyCompact(kioskConfig.publicKeyCompact);
      if (kioskConfig.mode === 'lan') {
        const envelope = await sealInboxSubmission(recipientPublicJwk, kioskConfig.vaultId, {
          form, approach: 'tablet', urgency: 'non-urgent',
        });
        const response = await fetch('/api/vault/inbox', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${kioskConfig.token}`,
          },
          body: JSON.stringify(envelope),
        });
        if (!response.ok) return { ok: false, message: 'Envoi refusé par le serveur local de la pharmacie.' };
        return { ok: true, kind: 'kiosk-direct', heading: `Demande envoyée à ${kioskConfig.pharmacyName}` };
      }
      if (kioskConfig.mode === 'folder') {
        if (!state.kiosk.inboxAdapter || !(await state.kiosk.inboxAdapter.reconnect())) {
          return { ok: false, message: 'Connectez le dossier de réception avant d’envoyer.' };
        }
        const envelope = await sealInboxSubmission(recipientPublicJwk, kioskConfig.vaultId, {
          form, approach: 'tablet', urgency: 'non-urgent',
        });
        await state.kiosk.inboxAdapter.writeInboxSubmission(`${String(Date.now()).padStart(15, '0')}_${envelope.submissionId}.inbox.enc`, envelope);
        return { ok: true, kind: 'kiosk-direct', heading: `Demande envoyée à ${kioskConfig.pharmacyName}` };
      }
      const payload = await encodeVaultQr(form, recipientPublicJwk, kioskConfig.vaultId);
      const url = `${location.origin}/remise#v=${payload}`;
      const { qrMatrixAuto } = await import('/relay/v1/qr.js');
      return {
        ok: true,
        kind: 'vault-qr',
        payload,
        url,
        kioskTablet: Boolean(kioskConfig.kioskTablet),
        matrix: qrMatrixAuto(url).rows,
        pharmacyName: kioskConfig.pharmacyName,
      };
    },
  });
}

async function startOfflinePinQr() {
  state.offlineQr = true;
  if ($('lang')) $('lang').disabled = false;
  const defs = await loadStaticDefinitions();
  const def = defs[state.locale] ?? defs.fr;
  startStandalone(def, {
    offlineMode: 'pin-qr',
    customSubmit: async (form) => {
      const [{ encodePinQr }, { qrMatrixAuto }] = await Promise.all([
        import('/relay/v1/vault-crypto.js'),
        import('/relay/v1/qr.js'),
      ]);
      const { payload, pin } = await encodePinQr(form);
      const url = `${location.origin}/remise#q=${payload}`;
      return {
        ok: true,
        kind: 'pin-qr',
        payload,
        url,
        pin,
        matrix: qrMatrixAuto(url).rows,
      };
    },
  });
}

async function loadEditCase() {
  const result = await handoffFetch('patient', { caseId: state.editCaseId });
  state.editLoading = false;
  if (!result.ok || !result.form) {
    state.editCaseId = null;
    paintLocalNotices();
    showLive(handoffCopy(state.locale).closed);
    return;
  }
  if (result.pharmacy) {
    state.editUnavailable = true;
    state.editCaseId = null;
    paintLocalNotices();
    $('edit-notice').textContent = t('editClaimed');
    $('edit-notice').hidden = false;
    showLive(t('editClaimed'));
    return;
  }
  state.editUnavailable = false;
  state.answers = result.form.answers ?? {};
  const identity = { ...(result.form.identity ?? {}) };
  if (!identity.firstName && !identity.lastName && typeof identity.fullName === 'string') {
    const parts = identity.fullName.trim().split(/\s+/).filter(Boolean);
    identity.firstName = parts.shift() ?? '';
    identity.lastName = parts.join(' ');
  }
  delete identity.fullName;
  state.privateAnswers = identity;
  state.intent = result.form.intent ?? null;
  state.noRamq = !identity.ramq;
  state.visitedReview = true;
  state.stage = 0;
  renderFormLabels();
  renderStage({ focusHeading: false });
  paintLocalNotices();
}

function hasDraftContent() {
  return Boolean(state.intent) || Object.keys(state.answers ?? {}).length > 0
    || Object.keys(state.privateAnswers ?? {}).length > 0;
}

function persistDraft({ announce = false } = {}) {
  if (!state.standalone || state.kiosk || state.editCaseId || state.editUnavailable) return;
  if (!$('view-handoff').hidden) return;
  if (!hasDraftContent()) return;
  saveDraft({
    stage: state.stage, answers: state.answers, identity: state.privateAnswers,
    includeDob: state.noRamq === true, intent: state.intent, noRamq: state.noRamq === true,
  });
  paintLocalNotices();
  if (announce) showLive(t('savedLater'));
}

function paintLocalNotices() {
  if (!state.standalone) return;
  if (state.kiosk) {
    if ($('draft-notice')) $('draft-notice').hidden = true;
    if ($('clear-draft')) $('clear-draft').hidden = true;
    if ($('edit-notice')) $('edit-notice').hidden = true;
    return;
  }
  const draft = state.editCaseId ? null : readDraft();
  const notice = $('draft-notice');
  if (notice) {
    const parts = [];
    if (state.resumedDraft && draft) parts.push(t('draftResumed'));
    if (draft && !draft.identity?.ramq && !state.noRamq) parts.push(t('ramqNotSaved'));
    notice.textContent = [...parts, draft ? t('sharedDevice') : ''].filter(Boolean).join(' ');
    notice.hidden = !notice.textContent;
  }
  const clearDraftButton = $('clear-draft');
  if (clearDraftButton) clearDraftButton.hidden = !draft;
  const editNotice = $('edit-notice');
  if (editNotice) {
    editNotice.textContent = state.editUnavailable ? t('editClaimed')
      : (state.editCaseId && !state.editLoading) ? t('editNotice') : '';
    editNotice.hidden = !editNotice.textContent;
  }
}

function paintReceiptEmergency(notice) {
  if (!notice) return;
  const followup = followupCopy(state.locale);
  notice.replaceChildren();
  notice.append(followup.emergencyBannerLead ?? '');
  const urgent = document.createElement('a');
  urgent.href = 'tel:911';
  urgent.textContent = '911';
  notice.append(urgent, followup.emergencyBannerMid ?? '');
  const info = document.createElement('a');
  info.href = 'tel:811';
  info.textContent = '811';
  notice.append(info, followup.emergencyBannerTail ?? '');
}

async function sendReceiptEmail() {
  const button = $('handoff-email-send');
  const status = $('handoff-email-status');
  if (!state.receiptCaseId || !status) return;
  if (button) button.disabled = true;
  const result = await handoffFetch('email-receipt', { caseId: state.receiptCaseId, origin: location.origin });
  if (button) button.disabled = false;
  if (result?.ok) {
    status.textContent = t('receiptEmailSent')
      + (result.simulated === true ? t('receiptEmailSimulatedSuffix') : '');
  } else {
    status.textContent = result?.code === 'patient-email-missing' ? t('receiptEmailMissing') : t('receiptEmailFailed');
  }
}

function paintReceiptActions() {
  const block = $('receipt-patient-actions');
  if (!block) return;
  paintReceiptEmergency($('handoff-emergency'));
  const emailBox = $('handoff-email-box');
  if (emailBox) {
    const offer = Boolean(state.receiptHasEmail && state.receiptCaseId);
    emailBox.hidden = !offer;
    if (offer) {
      $('handoff-email-send').textContent = t('receiptEmailSend');
      $('handoff-email-status').textContent = '';
    }
  }
  const caseId = state.receiptCaseId;
  if (caseId && state.receiptRef) {
    block.hidden = false;
    $('receipt-edit').hidden = false;
    $('receipt-edit').textContent = handoffCopy(state.locale).edit;
    $('receipt-edit').href = '/formulaire?modifier=' + caseId;
    $('receipt-view').hidden = false;
    $('receipt-view').textContent = t('viewRequest');
    $('receipt-view').href = '/remise#case=' + caseId;
    $('receipt-requests').textContent = followupCopy(state.locale).saved;
    $('receipt-requests').href = '/demandes?lang=' + encodeURIComponent(state.locale);
    if ($('receipt-home')) $('receipt-home').href = '/?lang=' + encodeURIComponent(state.locale);
    return;
  }
  const hasLocalReceipt = !state.kiosk?.kioskTablet && Boolean(state.receiptLocalId || state.lastSubmittedForm);
  block.hidden = !hasLocalReceipt;
  if (!hasLocalReceipt) return;
  $('receipt-edit').hidden = !state.lastSubmittedForm;
  $('receipt-edit').textContent = handoffCopy(state.locale).edit;
  $('receipt-edit').href = '#modifier';
  $('receipt-view').hidden = true;
  $('receipt-requests').textContent = followupCopy(state.locale).saved;
  $('receipt-requests').href = '/demandes?lang=' + encodeURIComponent(state.locale);
  if ($('receipt-home')) $('receipt-home').href = '/?lang=' + encodeURIComponent(state.locale);
}

function stageSummary() {
  const list = $('review-summary');
  list.replaceChildren();
  const fields = [...(state.definition?.identity ?? []), ...(state.definition?.questions ?? [])];
  let any = false;
  if (state.standalone && state.answers?.category) {
    any = true;
    const catMeta = INTAKE_CATEGORIES.find((c) => c.id === state.answers.category);
    const dt = document.createElement('dt');
    dt.textContent = state.locale === 'en' ? 'Category' : 'Catégorie clinique';
    const dd = document.createElement('dd');
    dd.textContent = catMeta?.[state.locale === 'en' ? 'en' : 'fr']?.title ?? state.answers.category;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary edit-answer';
    edit.dataset.editId = 'category';
    edit.textContent = t('editAnswer');
    edit.addEventListener('click', () => {
      state.lastEdited = 'category';
      state.stage = 0;
      renderStage();
    });
    dd.append(' ', edit);
    list.append(dt, dd);
  }
  for (const field of fields) {
    const isPrivate = state.definition.identity.some((entry) => entry.id === field.id);
    const layer = isPrivate ? state.privateAnswers : state.answers;
    const value = layer[field.id];
    if (value === undefined || value === '') continue;
    any = true;
    const fieldStage = isPrivate
      ? (state.standalone ? (STANDALONE_SAFETY_IDS.has(field.id) ? 2 : 3) : 0)
      : stageForQuestion(field.id);
    const dt = document.createElement('dt');
    const copy = state.standalone ? handoffCopy(state.locale) : null;
    dt.textContent = field.id === 'reason' ? copy?.consultationReason ?? field.label : field.label;
    const dd = document.createElement('dd');
    const option = field.values?.find((entry) => entry.value === value);
    dd.textContent = field.id === 'ramq' && typeof value === 'string'
      ? `${value.slice(0, 4)} •••• ${value.slice(-4)}`
      : (field.id === 'dateOfBirth' || field.id === 'dueDate') && validIdentityDate(value)
        ? formatIdentityDate(value)
        : option?.label ?? String(value);
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary edit-answer';
    edit.dataset.editId = field.id;
    edit.dataset.editStage = String(fieldStage);
    edit.textContent = t('editAnswer');
    edit.addEventListener('click', () => {
      state.lastEdited = field.id;
      state.stage = fieldStage;
      renderStage();
      $(`${isPrivate ? 'private' : 'public'}-${field.id}`)?.focus?.();
    });
    dd.append(' ', edit);
    list.append(dt, dd);
  }
  if (state.standalone && Array.isArray(state.answers?.dynamicQa)) {
    for (const qa of state.answers.dynamicQa) {
      any = true;
      const dt = document.createElement('dt');
      dt.textContent = qa.question;
      const dd = document.createElement('dd');
      dd.textContent = qa.answer;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'secondary edit-answer';
      edit.textContent = t('editAnswer');
      edit.addEventListener('click', () => {
        state.stage = 1;
        renderStage();
      });
      dd.append(' ', edit);
      list.append(dt, dd);
    }
  }
  if (state.standalone && state.answers?.photoAttachment?.dataUrl) {
    any = true;
    const dt = document.createElement('dt');
    dt.textContent = state.locale === 'en' ? 'Attached photo' : 'Photo jointe';
    const dd = document.createElement('dd');
    dd.textContent = state.locale === 'en' ? 'Included (encrypted for pharmacist only)' : 'Jointe (transmise chiffrée au pharmacien)';
    list.append(dt, dd);
  }
  if (state.intent && state.definition?.intent) {
    any = true;
    const dt = document.createElement('dt');
    dt.textContent = state.definition.intent.label;
    const dd = document.createElement('dd');
    const option = state.definition.intent.values?.find((entry) => entry.value === state.intent);
    dd.textContent = option?.label ?? state.intent;
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary edit-answer';
    edit.dataset.editId = 'intent';
    edit.textContent = t('editAnswer');
    edit.addEventListener('click', () => {
      state.lastEdited = 'intent';
      state.stage = state.standalone ? 0 : 1;
      renderStage();
      $('public-intent')?.focus?.();
    });
    dd.append(' ', edit);
    list.prepend(dt, dd);
  }
  if (!any) {
    const dt = document.createElement('dt');
    dt.textContent = t('reviewEmpty');
    list.append(dt);
  }
}

function submitLabel() {
  const name = state.pharmacy?.name ?? '';
  return name ? t('sendTo').replace('{pharmacy}', name) : t('submit');
}

// The final review names the exact recipient (name, address, phone) and labels the send action with it.
// Re-selecting a pharmacy creates a new case and re-renders this block, so a stale recipient cannot be
// carried into a send.
function renderRecipient() {
  const node = $('review-recipient');
  if (!node) return;
  node.replaceChildren();
  if (!state.pharmacy) return;
  const pharmacy = state.pharmacy;
  const strong = document.createElement('strong');
  strong.textContent = pharmacy.name;
  const address = [pharmacy.address, [pharmacy.city, pharmacy.postalCode].filter(Boolean).join(' ')]
    .filter(Boolean).join(', ');
  const phone = pharmacy.phone ? formatPhone(pharmacy.phone) : '';
  const line = [address, phone].filter(Boolean).join(' · ');
  node.append(strong, document.createTextNode(line ? ` — ${line}` : ''));
  $('submit').textContent = submitLabel();
}

// Open windows for this pharmacy, fetched only with the live form capability so an anonymous crawler
// can never read a schedule. A failure or a timeout is non-blocking: the waiting list stays valid.
const SLOT_TIMEOUT_MS = 8000;

function slotLabel(slot) {
  const timezone = state.definition?.pharmacy?.timezone || 'America/Toronto';
  return new Intl.DateTimeFormat(state.locale, {
    timeZone: timezone, dateStyle: 'full', timeStyle: 'short',
  }).format(new Date(slot.startsAt));
}

function renderSlots(unavailable = false) {
  const host = $('slot-options');
  if (!host) return;
  host.replaceChildren();
  $('slot-waitlist').checked = state.preferredBlockId === '';
  if (!state.slots.length) {
    $('slot-picker').hidden = true;
    $('slot-status').textContent = '';
    state.preferredBlockId = '';
    return;
  }
  $('slot-picker').hidden = false;
  $('slot-status').textContent = unavailable ? t('slotUnavailable') : '';
  for (const slot of state.slots) {
    const label = document.createElement('label');
    label.className = 'consent';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'slot';
    input.value = slot.id;
    input.checked = state.preferredBlockId === slot.id;
    input.addEventListener('change', () => { state.preferredBlockId = slot.id; });
    const span = document.createElement('span');
    span.textContent = slotLabel(slot);
    label.append(input, span);
    host.append(label);
  }
}

function bindSlotWaitlist() {
  const waitlist = $('slot-waitlist');
  if (!waitlist || waitlist.dataset.bound === '1') return;
  waitlist.dataset.bound = '1';
  waitlist.addEventListener('change', () => { if (waitlist.checked) state.preferredBlockId = ''; });
  document.querySelectorAll('input[name="slot"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.value) state.preferredBlockId = input.value;
    });
  });
}

async function loadSlots() {
  const pharmacy = state.pharmacy;
  const capability = state.capability;
  if (!pharmacy || !capability) return;
  if (state.slotsFor === capability) return;
  state.slotsFor = capability;
  $('slot-picker').hidden = false;
  bindSlotWaitlist();
  $('slot-status').textContent = t('slotLoading');
  let result = null;
  try {
    result = await Promise.race([
      relayCall(pharmacy, 'intake.slots', { capability }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), SLOT_TIMEOUT_MS)),
    ]);
  } catch {
    result = null;
  }
  if (state.capability !== capability) return;
  state.slots = result?.ok && Array.isArray(result.slots) ? result.slots : [];
  if (state.preferredBlockId && !state.slots.some((slot) => slot.id === state.preferredBlockId)) {
    state.preferredBlockId = '';
  }
  renderSlots(!result?.ok);
}

function renderStage({ focusHeading = true } = {}) {
  const last = ALL_STAGES - 1;
  state.stage = Math.max(0, Math.min(Number(state.stage) || 0, last));
  if (state.stage === last) state.visitedReview = true;
  for (let index = 0; index < ALL_STAGES; index += 1) {
    const review = index === last;
    const panel = $(review ? 'stage-review' : `stage-${index}`);
    panel.hidden = index !== state.stage;
  }
  const progress = $('form-progress-list') ?? $('form-progress');
  if (progress) progress.replaceChildren();
  const fill = $('progress-fill');
  if (fill?.style) fill.style.width = `${((state.stage + 1) / ALL_STAGES) * 100}%`;
  const labels = state.standalone
    ? (STANDALONE_STAGE_TITLES[state.locale === 'en' ? 'en' : 'fr'])
    : [t('identityTitle'), t('reasonTitle'), t('symptomsTitle'), t('otherInfoTitle'), t('reviewTitle')];
  if (state.standalone) {
    for (let i = 0; i < 4; i += 1) {
      const h = $(`stage-${i}-title`);
      if (h) h.textContent = labels[i];
    }
    if ($('stage-review-title')) $('stage-review-title').textContent = labels[4];
    if (state.stage === 1) void loadAdaptiveQuestionsForStage1();
  }
  const count = $('step-count');
  const stepText = (STEP_COUNTER[state.locale] ?? STEP_COUNTER.fr).replace('{n}', String(state.stage + 1));
  if (count) {
    count.textContent = stepText;
    count.setAttribute('aria-valuenow', String(state.stage + 1));
    count.setAttribute('aria-valuetext', stepText);
  }
  for (let index = 0; index < ALL_STAGES; index += 1) {
    const item = document.createElement('li');
    if (index === state.stage) {
      item.textContent = labels[index];
      item.setAttribute('aria-current', 'step');
    } else if (index < state.stage || state.visitedReview) {
      if (index < state.stage) item.dataset.done = 'true';
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = labels[index];
      jump.setAttribute('aria-label', labels[index]);
      jump.addEventListener('click', () => {
        if (index > state.stage && !validateStage()) return;
        state.stage = index;
        state.lastEdited = null;
        renderStage();
        revealSafety();
      });
      item.append(jump);
    } else {
      item.textContent = labels[index];
    }
    progress.append(item);
  }
  $('stage-back').hidden = state.stage === 0;
  $('stage-next').hidden = state.stage === last;
  if ($('stage-finish')) $('stage-finish').hidden = !state.visitedReview || state.stage === last;
  $('save').hidden = state.standalone || state.stage === last;
  $('save-later').hidden = !state.standalone || Boolean(state.editCaseId) || state.editUnavailable || Boolean(state.kiosk);
  $('submit').hidden = state.standalone || state.stage !== last;
  if (state.stage === last) {
    stageSummary();
    if (!state.standalone) { renderRecipient(); void loadSlots(); }
  }
  // Leaving a review edit returns focus to the edited item on desktop; on a phone the step heading is
  // the reliable landmark because the review list is no longer on screen.
  const edited = state.stage === last ? state.lastEdited : null;
  if (state.stage === last) state.lastEdited = null;
  if (!focusHeading) return;
  if (edited && !window.matchMedia('(max-width: 600px)').matches) {
    document.querySelector(`[data-edit-id="${edited}"]`)?.focus?.();
  } else {
    ($(state.stage === last ? 'stage-review-title' : `stage-${state.stage}-title`))?.focus?.();
  }
}

function goStage(delta) {
  const next = state.stage + delta;
  if (next < 0) return;
  if (next >= ALL_STAGES) return;
  if (delta < 0) state.lastEdited = null;
  state.stage = next;
  renderStage();
}

// Keep the single persistent 911/811 line in view when the step changes. The line is not focus
// target, so scrolling it to the top is a plain reading-position reset, never an aria-live repeat.
function revealSafety() {}

function validIdentityDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''))) return false;
  const [year, month, day] = String(value).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function markControlInvalid(control, invalid) {
  if (!control) return;
  const field = control.closest?.('.field') ?? control.closest?.('.consent');
  if (invalid) {
    control.setAttribute('aria-invalid', 'true');
    field?.classList?.add('field-invalid');
  } else {
    control.removeAttribute('aria-invalid');
    field?.classList?.remove('field-invalid');
  }
}

function validateStage() {
  // Only the current stage is checked on "Continue"; hidden required fields are checked at submit.
  let firstInvalid = null;
  let invalidCount = 0;
  for (const entry of Object.values(state.controls)) {
    const panel = entry.control.closest('.stage');
    if (panel && panel.hidden) continue;
    const id = entry.field.id;
    const isInvalidBio = BIOMETRIC_FIELDS.has(id) && entry.control.dataset?.bioInvalid === '1';
    if (!entry.required && !isInvalidBio) continue;
    const value = entry.layer === 'private' ? state.privateAnswers[id] : state.answers[id];
    let invalid = isInvalidBio || value == null || value === '' || (state.standalone && typeof value === 'string' && !value.trim());
    let message = null;
    if (isInvalidBio) {
      message = bioLocale() === 'en'
        ? `Invalid format (${biometricPlaceholder(id)})`
        : `Format invalide (${biometricPlaceholder(id)})`;
    } else if (state.standalone) {
      const copy = handoffCopy(state.locale);
      const messages = {
        reason: copy.reasonRequired, firstName: copy.nameRequired, lastName: copy.nameRequired,
        phone: t('phoneRequired'), ramq: t('ramqInvalid'), sex: t('sexRequired'),
        dateOfBirth: t('dobRequired'), dueDate: t('dueDateRequired'),
        address: t('addressRequired'), postalCode: t('postalRequired'),
      };
      message = messages[id] ?? t('required');
      if (id === 'ramq' && !invalid) {
        const derived = deriveRamq(value);
        const confirmed = state.privateAnswers.dateOfBirth;
        if (!derived.ok || !derived.centuryCandidates.length) {
          invalid = true;
          message = t('ramqInvalid');
        } else if (derived.dob) {
          if (confirmed !== derived.dob) {
            invalid = true;
            message = t('ramqInvalid');
          }
        } else if (!derived.centuryCandidates.includes(confirmed)) {
          invalid = true;
          message = t('ramqAmbiguous');
        }
      }
      if (id === 'dateOfBirth' && !invalid && !validIdentityDate(value)) {
        invalid = true;
        message = t('dobRequired');
      }
      if (id === 'dueDate' && !invalid && !validIdentityDate(value)) {
        invalid = true;
        message = t('dueDateRequired');
      }
      if (id === 'postalCode' && !invalid && !QC_POSTAL.test(String(value).toUpperCase())) {
        invalid = true;
        message = t('postalRequired');
      }
    } else if (id === 'reason' || id === 'firstName' || id === 'lastName') {
      message = (id === 'reason' ? handoffCopy(state.locale).reasonRequired : handoffCopy(state.locale).nameRequired);
    }
    entry.error.textContent = invalid ? (message || t('required')) : '';
    entry.error.hidden = !invalid;
    markControlInvalid(entry.control, invalid);
    if (invalid) {
      invalidCount += 1;
      firstInvalid ??= entry.control;
    }
  }
  const formError = $('form-error');
  if (formError) {
    if (invalidCount > 0) {
      formError.className = 'error form-missing-alert';
      formError.textContent = state.locale === 'en'
        ? `Please complete ${invalidCount} highlighted required field(s).`
        : `Veuillez remplir ${invalidCount} champ(s) obligatoire(s) en rouge.`;
      formError.hidden = false;
    } else {
      formError.className = 'error';
      formError.textContent = '';
      formError.hidden = true;
    }
  }
  firstInvalid?.focus();
  firstInvalid?.scrollIntoView({ block: 'center' });
  return !firstInvalid;
}

// A resumed draft deliberately omits the RAMQ number. Before the standalone handoff posts, re-check
// the identity step so a missing RAMQ sends the patient back to the field instead of a generic 400.
function validateIdentityForSubmit() {
  if (state.editUnavailable) {
    $('edit-notice').textContent = t('editClaimed');
    $('edit-notice').hidden = false;
    showLive(t('editClaimed'));
    return false;
  }
  const previous = state.stage;
  const stagesToCheck = state.standalone ? [2, 3] : [0];
  for (const stageIndex of stagesToCheck) {
    state.stage = stageIndex;
    renderStage();
    const valid = validateStage();
    if (!valid) {
      showLive(t('identityRequired'));
      return false;
    }
  }
  state.stage = previous;
  renderStage();
  return true;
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
        if (BIOMETRIC_FIELDS.has(field.id)) {
          const parsed = parseBiometricValue(field.id, control.value, control.dataset.unitOverride || null);
          if (parsed.ok && !parsed.empty) target[field.id] = parsed.canonical;
          else delete target[field.id];
          syncBiometricUi(control, parsed);
        } else {
          const value = control.value === '' ? undefined : (field.kind === 'number' ? Number(control.value) : control.value);
          if (value === undefined || (field.kind === 'number' && !Number.isFinite(value))) delete target[field.id];
          else target[field.id] = value;
        }
        control.removeAttribute('aria-invalid');
        control.closest?.('.field')?.classList?.remove('field-invalid');
        state.controls[control.id]?.error.setAttribute('hidden', '');
        state.dirty = true;
        if (!state.submitting) state.submissionId = null;
        scheduleSave();
      },
    }));
  }
}

function buildForm({ preserveStage = false } = {}) {
  const stage = state.stage;
  state.controls = {};
  renderFormLabels();
  state.stage = preserveStage ? stage : 0;
  renderStage();
}

function updateExpiry() {
  if (!state.definition?.expiresAt) return;
  const minutes = Math.max(0, Math.round((Date.parse(state.definition.expiresAt) - Date.now()) / 60_000));
  $('form-expiry').textContent = `${t('formExpiry')} ${new Date(state.definition.expiresAt).toLocaleTimeString(state.locale, { hour: '2-digit', minute: '2-digit' })} (${minutes} min)`;
}

function scheduleSave() {
  clearTimeout(state.saveTimer);
  if (state.standalone) {
    if (state.kiosk || !$('view-handoff').hidden || !hasDraftContent()) return;
    state.saveTimer = setTimeout(() => persistDraft(), 400);
    return;
  }
  state.saveTimer = setTimeout(() => { save({ silent: true }); }, 1200);
}

async function save({ silent = false } = {}) {
  // While an exact submission is pending reconciliation this case is no longer an editable draft: an
  // autosave must never overwrite it or turn an ambiguous commit into a misleading "expired" draft.
  if (state.pendingSubmit) return null;
  if (!state.capability || !state.pharmacy) return null;
  if (independentPinConflict(state.pharmacy)) {
    showError($('key-error'), t('keyChangedVerified'));
    return null;
  }
  if (state.saving) {
    state.queued = true;
    return state.savingPromise;
  }
  state.saving = true;
  state.queued = false;
  if (!silent) showLive(t('saving'));
  const capability = state.capability;
  const pharmacy = state.pharmacy;
  const generation = state.selectionGeneration;
  const payload = {
    capability,
    revision: state.revision,
    publicAnswers: state.answers,
    privateAnswers: state.privateAnswers,
    intent: state.intent,
    operationId: randomId('op_'),
  };
  state.savingPromise = (async () => {
    try {
      const result = await relayCall(pharmacy, 'intake.save', payload);
      // A response for a case that is no longer open must not mutate the current form.
      if (generation !== state.selectionGeneration || state.capability !== capability) return null;
      if (!result?.ok) throw { code: result?.code || 'save-failed' };
      state.revision = result.revision;
      state.dirty = false;
      if (!silent) showLive(t('saved'));
      $('conflict').hidden = true;
      return result;
    } catch (error) {
      // A late response for a case that is no longer the current one must not mark the replacement
      // expired, show a conflict or change any status.
      if (generation !== state.selectionGeneration || state.capability !== capability || state.pendingSubmit) return null;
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
      if (state.queued && !state.pendingSubmit) {
        state.queued = false;
        save({ silent: true });
      }
    }
  })();
  return state.savingPromise;
}

// ---- exact submission reconciliation ----
// A submission is durably identified before it is transmitted. If the response is lost, the same
// submission id and payload are replayed: the connector reconciles it to at most one clinical case.
// Until that outcome is authoritative the page must not autosave, rewrite the case or create another.
function readPendingSubmit() {
  const raw = sessionGet(PENDING_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value?.submissionId && value?.capability && value?.pharmacy?.key ? value : null;
  } catch {
    return null;
  }
}

function clearPendingSubmit() {
  state.pendingSubmit = null;
  sessionDelete(PENDING_KEY);
}

// The exact pending submission must survive a reload/reopen before a final, sensitive submission is
// transmitted. A blocked/quota/disabled session storage would make a lost response look like an unsent
// draft, so the write is verified by reading it back and the send is refused without it. No clinical
// payload is written to localStorage and nothing is stored server-side as a fallback.
function persistPendingSubmit(pending) {
  const value = JSON.stringify(pending);
  try {
    sessionStorage.setItem(PENDING_KEY, value);
    if (sessionStorage.getItem(PENDING_KEY) !== value) return false;
  } catch {
    return false;
  }
  state.pendingSubmit = pending;
  return true;
}

// Keep the reviewed answers in the page before a proven-unsent pending record is cleared, so the offered
// "new form with my answers" actually preserves them (after a reload they live only in the record).
function adoptPendingAnswers(pending) {
  if (!pending) return;
  state.answers = { ...(pending.publicAnswers ?? {}) };
  state.privateAnswers = { ...(pending.privateAnswers ?? {}) };
  state.intent = pending.intent ?? null;
  state.preferredBlockId = pending.preferredBlockId ?? '';
  state.priorFile = state.privateAnswers.priorFile ?? null;
}

function showPending(message = '', { retryable = true, restartable = false } = {}) {
  view('pending');
  const pending = state.pendingSubmit;
  const pharmacy = state.pharmacy ?? pending?.pharmacy ?? null;
  $('pending-title').textContent = t('pendingTitle');
  $('pending-message').textContent = message || t('pendingNote');
  $('pending-retry').hidden = !retryable;
  $('pending-retry').textContent = t('pendingRetry');
  $('pending-restart').hidden = !restartable;
  $('pending-restart').textContent = t('expiredRestart');
  showError($('pending-error'), '');
  const contact = $('pending-pharmacy');
  contact.replaceChildren();
  if (pharmacy) {
    const label = document.createElement('span');
    label.textContent = `${pharmacy.name} · `;
    const call = document.createElement('a');
    call.href = `tel:${String(pharmacy.phone).replace(/[^0-9+]/g, '')}`;
    call.textContent = formatPhone(pharmacy.phone);
    contact.append(label, call);
  }
}

// Replay exactly the pending capability/payload/submission id. Success is the only authoritative
// receipt; `already-submitted` or `submission-conflict` is a terminal ambiguity that only the pharmacy
// can resolve, and a network failure stays retryable.
async function reconcilePending() {
  const pending = state.pendingSubmit ?? readPendingSubmit();
  if (!pending || state.reconciling) return;
  state.pendingSubmit = pending;
  state.reconciling = true;
  const pharmacy = pending.pharmacy;
  showPending(t('pendingChecking'), { retryable: false });
  try {
    const result = await relayCall(pharmacy, 'intake.submit', {
      capability: pending.capability,
      revision: pending.revision,
      publicAnswers: pending.publicAnswers,
      privateAnswers: pending.privateAnswers,
      intent: pending.intent,
      submissionId: pending.submissionId,
      consent: true,
      ...(pending.locale ? { locale: pending.locale } : {}),
      ...(pending.preferredBlockId ? { preferredBlockId: pending.preferredBlockId } : {}),
      ...(pending.consentDetails ? { consentDetails: pending.consentDetails } : {}),
    });
    if (result?.ok) {
      clearPendingSubmit();
      state.pharmacy = pharmacy;
      state.capability = null;
      state.submissionId = null;
      state.dirty = false;
      state.expired = false;
      showReceipt(result);
      return;
    }
    const code = result?.code;
    if (code === 'already-submitted' || code === 'submission-conflict') {
      showPending(t('pendingSubmitted'), { retryable: false });
      return;
    }
    if (code === 'intake-unsent') {
      // Authoritative "not received": the connector proved the originating case is closed (revoked or
      // expired) and neither ledger has this operation, so it can never commit and a new form is safe.
      adoptPendingAnswers(pending);
      clearPendingSubmit();
      showPending(t('pendingExpired'), { retryable: false, restartable: true });
      return;
    }
    // Everything else (expired, invalid, revoked, reconcile-required, unavailable, unknown) may follow a
    // successful commit: keep the exact operation and retry; never replace it automatically.
    showPending(t('pendingUnknown'), { retryable: true });
  } catch {
    // Retrying is idempotent (same submission id), so an unclassified transport or relay failure stays
    // retryable; it can never create a second case.
    showPending(t('pendingErrored'), { retryable: true });
  } finally {
    state.reconciling = false;
  }
}

function markExpired(code) {
  if (state.pendingSubmit) {
    // An unconfirmed submission is not an ordinary expired draft.
    showPending(t('pendingUnknown'), { retryable: true });
    return;
  }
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
  // Single-flight: a second click while the replacement is being created must not create a second case.
  if (state.restarting) return;
  if (state.pendingSubmit) {
    showPending(t('pendingUnknown'), { retryable: true });
    return;
  }
  const pharmacy = state.pharmacy;
  if (!pharmacy) return;
  if (independentPinConflict(pharmacy)) {
    showError($('key-error'), t('keyChangedVerified'));
    return;
  }
  const generation = state.selectionGeneration;
  const retained = {
    answers: { ...state.answers },
    private: { ...state.privateAnswers },
    intent: state.intent,
    priorFile: state.priorFile,
    priorAcknowledged: state.priorAcknowledged,
  };
  // The old capability/submission/confirmation are stale: never reuse them for a new case. The answers
  // stay in the page so a failure loses nothing the patient typed.
  state.capability = null;
  state.submissionId = null;
  state.submitting = false;
  state.restarting = true;
  try {
    // Reacquire the connector token through the established directory-trust path; the expired create
    // must not be retried unverified, and an obsolete token cannot be sent to a different key.
    let verification = readVerification(pharmacy);
    if (!verification) {
      const key = await relayCall(pharmacy, 'intake.verifyKey', { code: pharmacy.key.keyId });
      if (generation !== state.selectionGeneration || state.pharmacy?.id !== pharmacy.id) return;
      if (!key?.ok) throw { code: key?.code || 'key-verification-required' };
      saveVerification(pharmacy, key.keyVerification, key.expiresAt);
      pinKey(pharmacy, 'directory');
      verification = readVerification(pharmacy);
    }
    if (!verification) throw { code: 'key-verification-required' };
    const result = await relayCall(pharmacy, 'intake.create', {
      locale: state.locale, keyVerification: verification.token,
    });
    if (generation !== state.selectionGeneration || state.pharmacy?.id !== pharmacy.id) return;
    if (!result?.ok) throw { code: result?.code || 'error' };
    state.definition = result.definition;
    state.copyOverride = null;
    state.capability = result.capability;
    state.casePharmacyId = pharmacy.id;
    state.revision = 0;
    state.answers = retained.answers;
    state.privateAnswers = retained.private;
    state.intent = retained.intent;
    state.priorFile = retained.priorFile;
    state.priorAcknowledged = retained.priorAcknowledged;
    state.expired = false;
    state.copy = result.definition.copy;
    setLocale(state.locale, { persist: false });
    buildForm();
    state.dirty = true;
    await save({ silent: true });
    if (generation !== state.selectionGeneration || state.capability !== result.capability) return;
    // The patient must review the recipient and answers again before the new case can be sent.
    state.stage = ALL_STAGES - 1;
    renderStage();
    view('form');
    showLive(t('reviewAgain'));
    $('form-error').hidden = true;
  } catch (error) {
    if (generation !== state.selectionGeneration || state.pharmacy?.id !== pharmacy.id) return;
    // Keep the draft and the honest recovery path: the answers are still in the page.
    state.answers = retained.answers;
    state.privateAnswers = retained.private;
    const code = errorCode(error);
    showLive(code === 'rate-limited' || code === 'pharmacy-busy' ? t('busy') : code === 'pharmacy-not-accepting' ? t('notAccepting') : t('offline'));
  } finally {
    state.restarting = false;
  }
}

function validateForm() {
  let firstInvalid = null;
  let firstStage = null;
  for (const entry of Object.values(state.controls)) {
    if (!entry.required) continue;
    const value = entry.layer === 'private' ? state.privateAnswers[entry.field.id] : state.answers[entry.field.id];
    const empty = value === undefined || value === null || value === '';
    entry.error.textContent = empty ? t('required') : '';
    entry.error.hidden = !empty;
    markControlInvalid(entry.control, empty);
    if (empty) {
      if (!firstInvalid) {
        firstInvalid = entry.control;
        firstStage = entry.layer === 'private' ? 0 : stageForQuestion(entry.field.id);
      }
    }
  }
  if (!$('consent').checked) {
    markControlInvalid($('consent'), true);
    showError($('form-error'), t('consentRequired'));
    if (!firstInvalid) { firstInvalid = $('consent'); firstStage = ALL_STAGES - 1; }
  } else {
    markControlInvalid($('consent'), false);
    showError($('form-error'), '');
  }
  if (firstInvalid) {
    state.stage = firstStage ?? state.stage;
    renderStage();
    firstInvalid.focus();
    firstInvalid.scrollIntoView({ block: 'center' });
  }
  return !firstInvalid;
}

// Editing and navigation are disabled while an exact reviewed payload is being transmitted. The frozen
// snapshot is the authority; disabling the DOM is only a courtesy, never the security boundary.
function setFormLocked(locked) {
  const form = $('intake-form');
  form?.setAttribute?.('aria-busy', locked ? 'true' : 'false');
  for (const node of form?.querySelectorAll?.('input, select, textarea, button') ?? []) {
    node.disabled = locked;
  }
}

async function submit() {
  if (state.submitting) return;
  if (state.pendingSubmit) {
    showPending(t('pendingNote'));
    return;
  }
  if (state.expired) return;
  if (state.pharmacy && (state.selectionBlocked || independentPinConflict(state.pharmacy))) {
    state.selectionBlocked = true;
    state.capability = null;
    state.casePharmacyId = null;
    showError($('key-error'), t('keyChangedVerified'));
    return;
  }
  if (!state.casePharmacyId || state.pharmacy?.id !== state.casePharmacyId) {
    // The case belongs to the pharmacy it was created with. A changed selection cannot reuse it.
    showError($('form-error'), t('recipientChanged'));
    state.stage = ALL_STAGES - 1;
    renderStage();
    return;
  }
  const pharmacy = state.pharmacy;
  const capability = state.capability;
  const generation = state.selectionGeneration;
  if (!validateForm()) return;
  // Freeze the exact reviewed payload and its recipient/case binding. Later edits, navigation or a
  // changed selection can never alter what is transmitted.
  const snapshot = {
    pharmacyId: pharmacy.id,
    pharmacy: { ...pharmacy, key: { ...pharmacy.key } },
    capability,
    submissionId: state.submissionId ??= randomId('sub_'),
    revision: state.revision,
    locale: state.locale,
    publicAnswers: { ...state.answers },
    privateAnswers: { ...state.privateAnswers },
    intent: state.intent,
    preferredBlockId: state.preferredBlockId || null,
    consentDetails: {
      collection: true,
      recordRetention: $('consent').checked === true,
      deidentifiedAiHelp: false,
    },
    frozenAt: new Date().toISOString(),
  };
  state.submitting = true;
  const button = $('submit');
  setBusy(button, true, t('submitting'));
  clearTimeout(state.saveTimer);
  setFormLocked(true);
  let pendingStored = false;
  try {
    // A queued autosave can still be in flight; drain it so the submission binds a revision the
    // connector actually holds. Its content is the same reviewed content the snapshot froze.
    while (state.saving) await state.savingPromise;
    if (generation !== state.selectionGeneration || state.capability !== capability) return;
    if (state.dirty) await save({ silent: true });
    while (state.saving) await state.savingPromise;
    // Revalidate immediately before seal/transmission: nothing stale may be sent.
    if (generation !== state.selectionGeneration || state.capability !== capability
      || state.pharmacy?.id !== pharmacy.id || independentPinConflict(pharmacy)) return;
    snapshot.revision = state.revision;
    if (!persistPendingSubmit(snapshot)) {
      // Without a durable pending record a lost response would look like an unsent draft, so no final
      // submission is transmitted. The reviewed answers stay on screen.
      showError($('form-error'), t('storageRequired'));
      return;
    }
    pendingStored = true;
    const result = await relayCall(pharmacy, 'intake.submit', {
      capability: snapshot.capability,
      revision: snapshot.revision,
      publicAnswers: snapshot.publicAnswers,
      privateAnswers: snapshot.privateAnswers,
      intent: snapshot.intent,
      submissionId: snapshot.submissionId,
      consent: true,
      ...(snapshot.locale ? { locale: snapshot.locale } : {}),
      ...(snapshot.preferredBlockId ? { preferredBlockId: snapshot.preferredBlockId } : {}),
      ...(snapshot.consentDetails ? { consentDetails: snapshot.consentDetails } : {}),
    });
    if (generation !== state.selectionGeneration || state.capability !== capability) return;
    await settleSubmission(result);
  } catch (error) {
    if (generation !== state.selectionGeneration || state.capability !== capability) return;
    const code = errorCode(error);
    if (code === 'key-anchor-conflict') {
      // Refused before sealing: nothing was transmitted, so the pending record is not needed.
      if (pendingStored) clearPendingSubmit();
      state.selectionBlocked = true;
      state.capability = null;
      state.casePharmacyId = null;
      showError($('key-error'), t('keyChangedVerified'));
      return;
    }
    if (pendingStored) {
      // Any other outcome is non-authoritative: an internal error, a decode/open failure, a transport
      // problem or an unknown code may follow a successful clinical commit. Keep the exact operation.
      showPending(t('pendingErrored'), { retryable: true });
      return;
    }
    if (['intake-expired', 'intake-invalid', 'intake-revoked'].includes(code)) markExpired(code);
    else if (code === 'revision-conflict') view('form');
    else {
      // No silent central fallback: an unavailable pharmacy is stated, with its own contact number.
      const contact = state.definition?.pharmacy?.phone ? ` · ${formatPhone(state.definition.pharmacy.phone)}` : '';
      showError($('form-error'), (code === 'intake-unavailable' || code === 'pharmacy-busy' ? t('busy') : t('offline')) + contact);
    }
  } finally {
    state.submitting = false;
    setFormLocked(false);
    setBusy(button, false, null, submitLabel());
  }
}

// A final answer about the exact pending submission. Only a confirmed receipt or an authoritative "not
// received" clears it; every other outcome keeps the pending record so a retry replays the same
// id/payload instead of creating a second case.
async function settleSubmission(result) {
  const code = result?.code;
  if (result?.ok) {
    clearPendingSubmit();
    state.capability = null;
    state.submissionId = null;
    state.dirty = false;
    state.expired = false;
    showReceipt(result);
    return;
  }
  if (code === 'already-submitted' || code === 'submission-conflict') {
    showPending(t('pendingSubmitted'), { retryable: false });
    return;
  }
  if (code === 'intake-unsent') {
    // Definitive: the originating case is closed and neither ledger has this operation, so nothing can
    // commit later for it. The restart below creates a new case and a new submission id.
    adoptPendingAnswers(state.pendingSubmit);
    clearPendingSubmit();
    showPending(t('pendingExpired'), { retryable: false, restartable: true });
    return;
  }
  if (code === 'revision-conflict') {
    clearPendingSubmit();
    view('form');
    $('conflict').hidden = false;
    return;
  }
  // intake-expired/invalid/revoked, intake-reconcile-required, intake-unavailable, internal errors and
  // anything unknown: the commit may exist, so the exact pending operation is preserved and retryable.
  showPending(t('pendingUnknown'), { retryable: true });
}

// The tracking link carries the expected key id that the issuing intake/staff session authenticated.
// Without it the page would have to trust whatever key the directory returns, which is exactly the
// substitution the envelope is meant to survive.
function trackingFragment(pharmacyId, keyId, token) {
  return `#t=${pharmacyId}:${keyId}:${token}`;
}

function trackingUrl(tracking) {
  return `${location.origin}/formulaire${trackingFragment(state.pharmacy.id, state.pharmacy.key.keyId, tracking.token)}`;
}

function rememberTracking(pharmacyId, keyId, token) {
  let list = [];
  try { list = JSON.parse(sessionGet(TRACKING_KEY) || '[]'); } catch { list = []; }
  list = [{ pharmacyId, keyId, token, at: new Date().toISOString() }, ...list.filter((entry) => entry.token !== token)].slice(0, 5);
  sessionSet(TRACKING_KEY, JSON.stringify(list));
}

function showReceipt(result) {
  state.copy = state.definition?.copy ?? state.copy;
  showLive('');
  view('receipt');
  $('receipt-title').textContent = t('submitted');
  const bookingBox = $('receipt-booking');
  if (bookingBox) {
    const booking = result?.booking ?? null;
    if (booking?.booked) {
      const timezone = state.definition?.pharmacy?.timezone || 'America/Toronto';
      const when = `${new Intl.DateTimeFormat(state.locale, {
        timeZone: timezone, dateStyle: 'full', timeStyle: 'short',
      }).format(new Date(booking.startsAt))} – ${new Intl.DateTimeFormat(state.locale, {
        timeZone: timezone, timeStyle: 'short',
      }).format(new Date(booking.endsAt))}`;
      bookingBox.textContent = `${t('slotBooked')}: ${when}`;
      bookingBox.hidden = false;
    } else if (booking?.conflict) {
      bookingBox.textContent = t('slotConflict');
      bookingBox.hidden = false;
    } else {
      // No window chosen: say so plainly instead of leaving the receipt silent about the wait.
      bookingBox.textContent = t('slotWaitingNotice');
      bookingBox.hidden = false;
    }
  }
  const box = $('tracking-box');
  if (result.tracking?.token) {
    rememberTracking(state.pharmacy.id, state.pharmacy.key.keyId, result.tracking.token);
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
function takeActiveTracking() {
  try { return JSON.parse(sessionGet(state.trackingActiveKey) || 'null'); } catch { return null; }
}

function parseTrackingFragment(rawValue) {
  let value = String(rawValue ?? '');
  if (value.startsWith('#')) value = value.slice(1);
  if (value.startsWith('t=')) value = value.slice(2);
  value = decodeURIComponent(value);
  const parts = value.split(':');
  if (parts.length === 2 && parts[0] && parts[1]) {
    // Link from before the key binding existed. It cannot be authenticated, so it is handled
    // explicitly instead of sending the bearer token to whatever key the directory returns.
    return { pharmacyId: parts[0], token: parts[1], legacy: true };
  }
  if (parts.length !== 3) return null;
  const [pharmacyId, keyId, token] = parts;
  if (!pharmacyId || !token) return null;
  const normalized = normalizeKeyId(keyId);
  if (!/^[a-f0-9]{16,64}$/.test(normalized)) return { pharmacyId, token, legacy: true };
  return { pharmacyId, keyId: normalized, token, legacy: false };
}

function takeTrackingFromHash() {
  if (!location.hash.startsWith('#t=')) return null;
  const parsed = parseTrackingFragment(location.hash);
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  return parsed;
}

function trackingFromHref(href) {
  const value = String(href ?? '');
  const index = value.indexOf('#');
  if (index < 0) return null;
  const parsed = parseTrackingFragment(value.slice(index));
  return parsed?.pharmacyId && parsed?.token ? parsed : null;
}

async function openTrackingFromHash() {
  const parsed = takeTrackingFromHash();
  if (!parsed?.pharmacyId || !parsed?.token) return false;
  await openTracking(parsed);
  return true;
}

async function loadPharmacyById(id) {
  const response = await fetch(`/relay/v1/directory/${encodeURIComponent(id)}`, { cache: 'no-store' });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.ok) throw { code: body?.code || 'pharmacy-unavailable' };
  return body.pharmacy;
}

// The bearer tracking token is released only when the link's own key id (issued by the authenticated
// intake or staff session) matches the fingerprint derived from the directory JWK. A coherent
// directory-substituted key therefore receives nothing. Legacy links carry no key id and are refused
// with recovery guidance; no key pin is written here because a tracking link is not key verification.
async function openTracking({ pharmacyId, keyId, token } = {}) {
  view('tracking');
  $('tracking-title').textContent = t('trackingTitle');
  $('tracking-status').textContent = t('lookingUp');
  $('view-tracking').setAttribute('aria-busy', 'true');
  const expected = normalizeKeyId(keyId);
  if (!expected || !/^[a-f0-9]{16,64}$/.test(expected)) {
    sessionDelete(state.trackingActiveKey);
    showError($('tracking-error'), t('trackingLinkOld'));
    $('view-tracking').removeAttribute('aria-busy');
    return;
  }
  sessionSet(state.trackingActiveKey, JSON.stringify({ pharmacyId, keyId: expected, token }));
  try {
    const pharmacy = await loadPharmacyById(pharmacyId);
    const actual = await actualKeyId(pharmacy.key);
    if (normalizeKeyId(pharmacy.key.keyId) !== actual) {
      sessionDelete(state.trackingActiveKey);
      showError($('tracking-error'), t('keyMismatch'));
      return;
    }
    // The link value came from the session that created or reissued this capability; the directory
    // label is untrusted and the derived value is the identity. All three must agree before sending.
    if (actual !== expected) {
      sessionDelete(state.trackingActiveKey);
      showError($('tracking-error'), t('trackingKeyMismatch'));
      return;
    }
    // The bearer token is never released to a key that conflicts with a stronger local anchor.
    if (independentPinConflict({ id: pharmacyId, key: { keyId: actual } })) {
      sessionDelete(state.trackingActiveKey);
      showError($('tracking-error'), t('keyChangedVerified'));
      return;
    }
    state.pharmacy = { ...pharmacy, key: { ...pharmacy.key, keyId: actual } };
    const result = await relayCall(state.pharmacy, 'tracking.status', { token });
    if (!result?.ok) throw { code: result?.code || 'tracking-invalid' };
    renderTracking(result, token);
    state.tracking = { token, pharmacyId, lastStatus: result.status };
    clearInterval(state.trackingTimer);
    state.trackingTimer = setInterval(() => refreshTracking(token), 15_000);
    if (!state.trackingBound) {
      state.trackingBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) clearInterval(state.trackingTimer);
        else if (state.tracking) {
          clearInterval(state.trackingTimer);
          state.trackingTimer = setInterval(() => refreshTracking(state.tracking.token), 15_000);
          void refreshTracking(state.tracking.token);
        }
      });
    }
  } catch (error) {
    sessionDelete(state.trackingActiveKey);
    showError($('tracking-error'), t('trackingNotFound'));
  } finally {
    $('view-tracking').removeAttribute('aria-busy');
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
  try { new Notification('PharmaSoins', { body: label, tag: 'aipharmagent-intake-status' }); } catch { /* unsupported */ }
}

function renderTimeline(result) {
  const list = $('tracking-timeline');
  list.replaceChildren();
  const order = ['received', 'scheduled', 'completed'];
  const current = order.indexOf(result.status);
  const cancelled = result.status === 'cancelled' || result.status === 'unreachable';
  for (const [index, key] of order.entries()) {
    const item = document.createElement('li');
    const label = result.copy?.status?.[key] ?? STATIC[state.locale]?.status?.[key] ?? key;
    item.textContent = label;
    if (!cancelled && current === index) item.setAttribute('aria-current', 'step');
    if ((!cancelled && current > index) || result.status === 'completed') item.dataset.done = 'true';
    if (cancelled && index > 0) item.dataset.upcoming = 'true';
    list.append(item);
  }
  if (cancelled) {
    const item = document.createElement('li');
    item.className = 'timeline-alert';
    item.textContent = result.copy?.status?.[result.status] ?? result.status;
    item.setAttribute('aria-current', 'step');
    list.append(item);
  }
}

function renderTracking(result, token) {
  $('view-tracking').removeAttribute('aria-busy');
  state.copyOverride = result.copy ?? null;
  state.copy = result.copy ?? state.copy;
  setLocale(result.locale ?? state.locale, { persist: false });
  const status = result.copy?.status?.[result.status] ?? result.status;
  $('tracking-status').textContent = status;
  $('tracking-status').dataset.status = result.status;
  renderTimeline(result);
  $('tracking-pharmacy').replaceChildren();
  const phone = formatPhone(result.pharmacy.phone);
  const contactLabel = document.createElement('span');
  contactLabel.textContent = `${result.pharmacy.name} · `;
  const call = document.createElement('a');
  call.href = `tel:${String(result.pharmacy.phone).replace(/[^0-9+]/g, '')}`;
  call.textContent = phone;
  $('tracking-pharmacy').append(contactLabel, call);
  const callback = $('tracking-callback');
  const actions = $('tracking-actions');
  if (result.callback) {
    const start = new Date(result.callback.startsAt);
    const end = new Date(result.callback.endsAt);
    const format = (date) => date.toLocaleString(state.locale, { dateStyle: 'medium', timeStyle: 'short' });
    callback.textContent = `${t('callback')} : ${format(start)} – ${format(end)}`;
    callback.hidden = false;
    actions.hidden = false;
    const includeTracking = $('include-tracking').checked;
    const url = includeTracking
      ? `${location.origin}/formulaire${trackingFragment(state.pharmacy.id, state.pharmacy.key.keyId, token)}`
      : null;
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
  // No confirmed window: say the request is on the waiting list instead of leaving a silent gap.
  const waiting = $('tracking-waiting');
  if (waiting) {
    waiting.textContent = result.callback ? '' : (result.copy?.waitingNotice ?? '');
    waiting.hidden = Boolean(result.callback) || !waiting.textContent;
  }
  $('tracking-retention').textContent = `${t('trackingRetention')} ${new Date(result.trackingExpiresAt).toLocaleString(state.locale, { dateStyle: 'medium', timeStyle: 'short' })}`;
  for (const node of document.querySelectorAll('#view-tracking [data-i18n]')) node.textContent = t(node.dataset.i18n);
  if (typeof Notification === 'function' && Notification.permission !== 'granted') {
    $('notify').hidden = false;
    $('notify').textContent = t('notifyOpen');
  } else {
    $('notify').hidden = true;
  }
}

function downloadIcs(result, trackingUrl) {
  const content = buildCallbackIcs({
    uid: `callback-${result.callback.startsAt}-${state.pharmacy.id}@pharmasoins.ca`,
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
async function init() {
  // The opt-in saved-contact feature is gone; clear any copy left by a previous version on load.
  readContact();
  const select = $('lang');
  for (const locale of LOCALES) {
    const option = document.createElement('option');
    option.value = locale;
    option.lang = locale;
    option.textContent = LANGUAGE_NAMES[locale];
    select.append(option);
  }
  state.locale = preferredLocale();
  select.addEventListener('change', () => {
    // Live switching: the form stays open, answers and stage are preserved, and the connector records
    // the new language so the submitted case and its tracking page use it.
    void switchLocale(select.value);
  });
  setLocale(state.locale, { persist: false });
  // Safe to run in the background: it only reports the relay's synthetic flag and fiction label, and
  // an HTTPS relay keeps both the unverified path and any fiction label off by configuration.
  $('stage-next').addEventListener('click', () => {
    if (!validateStage()) return;
    goStage(1);
  });
  $('stage-finish')?.addEventListener('click', () => {
    if (!validateStage()) return;
    state.stage = ALL_STAGES - 1;
    renderStage();
  });
  $('stage-back').addEventListener('click', () => goStage(-1));
  $('save-later')?.addEventListener('click', () => persistDraft({ announce: true }));
  $('clear-draft')?.addEventListener('click', () => {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    clearDraft();
    state.resumedDraft = false;
    paintLocalNotices();
    showLive(t('draftCleared'));
  });
  const intakeForm = $('intake-form');
  intakeForm.addEventListener('submit', (event) => event.preventDefault());
  $('offline-qr-open')?.addEventListener('click', () => { void startOfflinePinQr(); });

  const kiosk = parseKioskFromLocation();
  if (kiosk) {
    if (kiosk.invalid) {
      closedHandoff();
      if ($('banner')) {
        $('banner').textContent = 'Lien de tablette invalide ou incomplet. Scannez de nouveau le code QR de jumelage dans le Tableau de la pharmacie.';
        $('banner').hidden = false;
      }
      return;
    }
    await startKioskMode(kiosk);
    return;
  }
  if (new URLSearchParams(location.search).get('mode') === 'qr') {
    await startOfflinePinQr();
    return;
  }

  const config = await loadClientConfig();
  const activeTracking = takeTrackingFromHash() ?? takeActiveTracking();
  const pending = readPendingSubmit();
  if (config?.pharmacyIntake !== true && !activeTracking && !pending) {
    const locale = state.locale;
    $('lang').disabled = true;
    const result = await handoffFetch('config?lang=' + encodeURIComponent(locale));
    $('lang').disabled = false;
    if (result.ok) {
      state.placesEnabled = Boolean(result.places?.enabled);
      state.placesStub = Boolean(result.places?.stub);
      startStandalone(result.definition);
    } else if (result.code === 'handoff-disabled') {
      closedHandoff();
    } else {
      await startOfflinePinQr();
    }
    return;
  }
  $('lookup-form').addEventListener('submit', lookup);
  $('more-pharmacies')?.addEventListener('click', () => { void loadMorePharmacies(); });
  $('prior-continue').addEventListener('click', priorContinue);
  $('prior-back').addEventListener('click', () => { invalidateSelection(); state.priorFile = null; state.priorAcknowledged = false; view('confirm'); });
  for (const input of document.querySelectorAll('input[name="prior-file"]')) {
    input.addEventListener('change', () => {
      state.priorFile = input.value;
      $('prior-note').hidden = input.value === 'yes';
      $('prior-note').textContent = input.value === 'no' ? t('priorRecommendation') : input.value === 'unsure' ? t('priorUnsureNote') : '';
      state.priorAcknowledged = false;
      showError($('prior-error'), '');
    });
  }
  $('confirm-submit').addEventListener('click', startCase);
  $('confirm-back').addEventListener('click', () => {
    invalidateSelection();
    state.pharmacy = null;
    state.verification = null;
    state.priorFile = null;
    state.priorAcknowledged = false;
    state.casePharmacyId = null;
    state.moreErrorKey = null;
    showError($('more-error'), '');
    state.selectionBlocked = false;
    state.selectionErrorKey = null;
    state.selectionErrorPharmacy = null;
    showError($('key-error'), '');
    if ($('confirm-submit')) $('confirm-submit').disabled = false;
    view('lookup');
    $('search').focus();
  });
  $('save').addEventListener('click', () => save({ silent: false }));
  $('submit').addEventListener('click', submit);
  $('copy-link').addEventListener('click', copyTracking);
  // The receipt's tracking link is an in-page fragment. Without these handlers a click (or a pasted
  // #t= URL) would only change the address bar and never open the read-only tracking view.
  $('tracking-link').addEventListener('click', (event) => {
    const parsed = trackingFromHref(event.currentTarget.getAttribute('href'));
    if (!parsed) return;
    event.preventDefault();
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    void openTracking(parsed);
  });
  window.addEventListener('hashchange', () => { void openTrackingFromHash(); });
  $('new-request').addEventListener('click', () => {
    invalidateSelection();
    state.definition = null;
    state.capability = null;
    state.casePharmacyId = null;
    state.pharmacy = null;
    state.priorFile = null;
    state.moreErrorKey = null;
    showError($('more-error'), '');
    state.selectionBlocked = false;
    state.selectionErrorKey = null;
    state.selectionErrorPharmacy = null;
    showError($('key-error'), '');
    if ($('confirm-submit')) $('confirm-submit').disabled = false;
    view('lookup');
    $('search').focus();
  });
  $('conflict-reload').addEventListener('click', async () => {
    try {
      const result = await relayCall(state.pharmacy, 'intake.load', { capability: state.capability });
      if (!result?.ok) throw { code: result?.code };
      state.revision = result.revision;
      state.answers = result.publicAnswers;
      state.privateAnswers = result.privateAnswers;
      state.intent = result.reportedIntent ?? null;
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
  $('pending-retry').addEventListener('click', () => { void reconcilePending(); });
  $('pending-restart').addEventListener('click', () => {
    // Only offered for an authoritative "not received" outcome. The button stays visible so a failed
    // replacement (offline, refused key, busy) is retryable without losing the reviewed answers; the
    // restart itself is single-flight.
    clearPendingSubmit();
    void restartWithAnswers();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.dirty && state.capability) save({ silent: true });
  });
  window.addEventListener('pagehide', () => {
    if (state.dirty && state.capability) save({ silent: true });
  });
  if (pending) {
    // A send whose receipt was never confirmed outranks every other view: reconcile the exact submission
    // before anything else can autosave, edit or create a replacement case.
    state.pendingSubmit = pending;
    state.pharmacy = pending.pharmacy;
    showPending(t('pendingChecking'), { retryable: false });
    void reconcilePending();
  } else if (activeTracking?.pharmacyId && activeTracking?.token) {
    setLocale(state.locale, { persist: false });
    openTracking(activeTracking);
  } else {
    view(config?.pharmacyIntake === true ? 'lookup' : 'closed', { focusHeading: false });
  }
}

init();
