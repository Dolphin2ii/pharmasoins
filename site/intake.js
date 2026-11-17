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
    intro: 'Choisissez votre pharmacie dans la liste, puis remplissez le formulaire. Aucun compte n’est requis.',
    phoneLabel: 'Rechercher une pharmacie', lookup: 'Afficher les pharmacies', lookingUp: 'Chargement…',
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
    intro: 'Choose your pharmacy from the list, then fill in the form. No account is required.',
    phoneLabel: 'Search for a pharmacy', lookup: 'Show pharmacies', lookingUp: 'Loading…',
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

// Additions for the directory list, the prior-file question and the staged form. The eight patient
// locales stay available; fr/en are authored and the other six are machine drafts like the rest.
const EXTRA = {
  fr: {
    searchPlaceholder: 'Nom, ville ou téléphone', priorTitle: 'Votre dossier à cette pharmacie',
    priorLegend: 'Avez-vous déjà un dossier à cette pharmacie?', priorYes: 'Oui, j’ai déjà un dossier',
    priorNo: 'Non, pas encore', priorUnsure: 'Je ne sais pas',
    priorRecommendation: 'Si vous n’avez pas encore de dossier, votre pharmacie actuelle connaît déjà vos médicaments et peut traiter votre demande plus rapidement. Vous pouvez tout de même continuer pour demander l’ouverture d’un dossier à la pharmacie choisie; elle vérifiera avant de répondre.',
    priorUnsureNote: 'La pharmacie vérifiera votre dossier avant de vous répondre.', priorRequired: 'Choisissez une réponse.',
    priorContinue: 'Continuer', stageBack: '← Retour', stageNext: 'Continuer →',
    reviewTitle: 'Vérifier et envoyer', reviewEmpty: 'Aucune réponse pour le moment.',
    callPharmacy: 'Appeler la pharmacie', notifyOpen: 'M’avertir (page ouverte)',
  },
  en: {
    searchPlaceholder: 'Name, city or telephone', priorTitle: 'Your file at this pharmacy',
    priorLegend: 'Do you already have a file at this pharmacy?', priorYes: 'Yes, I already have a file',
    priorNo: 'No, not yet', priorUnsure: 'I don’t know',
    priorRecommendation: 'If you do not have a file yet, your current pharmacy already knows your medications and may handle your request faster. You can still continue to request that the chosen pharmacy open a file; it will verify before responding.',
    priorUnsureNote: 'The pharmacy will check your file before responding.', priorRequired: 'Choose an answer.',
    priorContinue: 'Continue', stageBack: '← Back', stageNext: 'Continue →',
    reviewTitle: 'Review and send', reviewEmpty: 'No answer yet.',
    callPharmacy: 'Call the pharmacy', notifyOpen: 'Notify me (page open)',
  },
  vi: {
    searchPlaceholder: 'Tên, thành phố hoặc điện thoại', priorTitle: 'Hồ sơ của bạn tại nhà thuốc này',
    priorLegend: 'Bạn đã có hồ sơ tại nhà thuốc này chưa?', priorYes: 'Có, tôi đã có hồ sơ',
    priorNo: 'Chưa có', priorUnsure: 'Tôi không biết',
    priorRecommendation: 'Nếu chưa có hồ sơ, nhà thuốc hiện tại đã biết thuốc của bạn và có thể xử lý nhanh hơn. Bạn vẫn có thể tiếp tục với nhà thuốc đã chọn.',
    priorUnsureNote: 'Nhà thuốc sẽ kiểm tra hồ sơ trước khi trả lời.', priorRequired: 'Hãy chọn một câu trả lời.',
    priorContinue: 'Tiếp tục', stageBack: '← Quay lại', stageNext: 'Tiếp tục →',
    reviewTitle: 'Xem lại và gửi', reviewEmpty: 'Chưa có câu trả lời.', callPharmacy: 'Gọi nhà thuốc', notifyOpen: 'Thông báo cho tôi (trang đang mở)',
  },
  es: {
    searchPlaceholder: 'Nombre, ciudad o teléfono', priorTitle: 'Su expediente en esta farmacia',
    priorLegend: '¿Ya tiene un expediente en esta farmacia?', priorYes: 'Sí, ya tengo un expediente',
    priorNo: 'No, todavía no', priorUnsure: 'No lo sé',
    priorRecommendation: 'Si aún no tiene expediente, su farmacia actual ya conoce sus medicamentos y puede tramitar su solicitud más rápido. Aun así puede continuar con la farmacia elegida.',
    priorUnsureNote: 'La farmacia verificará su expediente antes de responder.', priorRequired: 'Elija una respuesta.',
    priorContinue: 'Continuar', stageBack: '← Atrás', stageNext: 'Continuar →',
    reviewTitle: 'Revisar y enviar', reviewEmpty: 'Aún no hay respuestas.', callPharmacy: 'Llamar a la farmacia', notifyOpen: 'Avisarme (página abierta)',
  },
  el: {
    searchPlaceholder: 'Όνομα, πόλη ή τηλέφωνο', priorTitle: 'Ο φάκελός σας σε αυτό το φαρμακείο',
    priorLegend: 'Έχετε ήδη φάκελο σε αυτό το φαρμακείο;', priorYes: 'Ναι, έχω ήδη φάκελο',
    priorNo: 'Όχι, όχι ακόμη', priorUnsure: 'Δεν ξέρω',
    priorRecommendation: 'Αν δεν έχετε φάκελο, το σημερινό σας φαρμακείο γνωρίζει ήδη τα φάρμακά σας και μπορεί να χειριστεί το αίτημα πιο γρήγορα. Μπορείτε παρόλα αυτά να συνεχίσετε με το φαρμακείο που επιλέξατε.',
    priorUnsureNote: 'Το φαρμακείο θα ελέγξει τον φάκελό σας πριν απαντήσει.', priorRequired: 'Επιλέξτε απάντηση.',
    priorContinue: 'Συνέχεια', stageBack: '← Πίσω', stageNext: 'Συνέχεια →',
    reviewTitle: 'Έλεγχος και αποστολή', reviewEmpty: 'Δεν υπάρχουν απαντήσεις ακόμη.', callPharmacy: 'Καλέστε το φαρμακείο', notifyOpen: 'Ειδοποίησέ με (σελίδα ανοιχτή)',
  },
  it: {
    searchPlaceholder: 'Nome, città o telefono', priorTitle: 'La tua scheda presso questa farmacia',
    priorLegend: 'Hai già una scheda presso questa farmacia?', priorYes: 'Sì, ho già una scheda',
    priorNo: 'No, non ancora', priorUnsure: 'Non lo so',
    priorRecommendation: 'Se non hai ancora una scheda, la tua farmacia attuale conosce già i tuoi farmaci e può gestire la richiesta più rapidamente. Puoi comunque continuare con la farmacia scelta.',
    priorUnsureNote: 'La farmacia verificherà la tua scheda prima di rispondere.', priorRequired: 'Scegli una risposta.',
    priorContinue: 'Continua', stageBack: '← Indietro', stageNext: 'Continua →',
    reviewTitle: 'Verifica e invia', reviewEmpty: 'Nessuna risposta per ora.', callPharmacy: 'Chiama la farmacia', notifyOpen: 'Avvisami (pagina aperta)',
  },
  'zh-Hans': {
    searchPlaceholder: '名称、城市或电话', priorTitle: '您在该药房的档案',
    priorLegend: '您在该药房已有档案吗？', priorYes: '是，我已有档案',
    priorNo: '不，还没有', priorUnsure: '我不知道',
    priorRecommendation: '如果您还没有档案，您目前的药房已了解您的用药，可能更快处理您的请求。您仍可选择所选药房继续。',
    priorUnsureNote: '药房会在回复前核实您的档案。', priorRequired: '请选择一项。',
    priorContinue: '继续', stageBack: '← 返回', stageNext: '继续 →',
    reviewTitle: '检查并发送', reviewEmpty: '尚无回答。', callPharmacy: '致电药房', notifyOpen: '通知我（页面打开时）',
  },
  'zh-Hant': {
    searchPlaceholder: '名稱、城市或電話', priorTitle: '您在該藥局的檔案',
    priorLegend: '您在該藥局已有檔案嗎？', priorYes: '是，我已有檔案',
    priorNo: '不，還沒有', priorUnsure: '我不知道',
    priorRecommendation: '如果您還沒有檔案，您目前的藥局已了解您的用藥，可能更快處理您的請求。您仍可選擇所選藥局繼續。',
    priorUnsureNote: '藥局會在回覆前核實您的檔案。', priorRequired: '請選擇一項。',
    priorContinue: '繼續', stageBack: '← 返回', stageNext: '繼續 →',
    reviewTitle: '檢查並傳送', reviewEmpty: '尚無回答。', callPharmacy: '致電藥局', notifyOpen: '通知我（頁面開啟時）',
  },
};
for (const [locale, extraCopy] of Object.entries(EXTRA)) Object.assign(STATIC[locale], extraCopy);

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
  priorFile: null,
  stage: 0,
  trackingBound: false,
  trackingActiveKey: 'aipharmagent.tracking.active',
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
  for (const id of ['lookup', 'confirm', 'prior', 'form', 'receipt', 'tracking']) {
    $(`view-${id}`).hidden = id !== name;
  }
  // One notice at the public entry only; it is not repeated while filling or tracking.
  const notice = $('main')?.querySelector('[data-demo-notice="true"]');
  if (notice) notice.hidden = name !== 'lookup';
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
  state.priorFile = null;
  state.priorAcknowledged = false;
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
    showPrior();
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
    showPrior();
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
      notice.dataset.demoNotice = 'true';
      notice.setAttribute('role', 'note');
      notice.textContent = body.demoNotice;
      notice.hidden = Boolean($('view-lookup')?.hidden);
      $('main')?.prepend(notice);
    }
  } catch {
    state.synthetic = false;
  }
}

async function lookup(event) {
  event?.preventDefault?.();
  const button = $('lookup-submit');
  const query = $('search').value.trim();
  showError($('lookup-error'), '');
  setBusy(button, true, t('lookingUp'));
  try {
    // The public list only contains verified, active pharmacies with a published key. A phone is an
    // optional filter, not an identifier the patient has to remember.
    const response = await fetch(`/relay/v1/directory?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw { code: body?.code || 'lookup-failed' };
    if (!body.pharmacies.length) {
      showError($('lookup-error'), t('noMatch'));
      return;
    }
    renderPharmacy(body.pharmacies);
    state.pharmacy = null;
    view('confirm');
    if (body.pharmacies.length === 1) await selectPharmacy(body.pharmacies[0]);
  } catch (error) {
    showError($('lookup-error'), t('offline'));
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
    state.privateAnswers = state.priorFile ? { priorFile: state.priorFile } : {};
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

const QUESTION_STAGES = [
  ['reason', 'forSelf', 'alreadyConsulted', 'familyDoctorAware', 'product', 'productRecommendedBy', 'onset', 'course'],
  ['location', 'quality', 'intensity', 'onsetCircumstances', 'aggravating', 'relieving'],
];
const ALL_STAGES = 5;

function stageForQuestion(id) {
  const index = QUESTION_STAGES.findIndex((group) => group.includes(id));
  return index === -1 ? 3 : index + 1;
}

function renderFormLabels() {
  if (!state.definition) return;
  renderInto('identity-fields', state.definition.identity, state.privateAnswers, 'private', true);
  const buckets = [null, [], [], [], []];
  for (const field of state.definition.questions) buckets[stageForQuestion(field.id)]?.push(field);
  for (const [index, fields] of buckets.entries()) {
    if (!index || !fields?.length) continue;
    const container = $(`question-fields-${index}`);
    container.replaceChildren();
    for (const field of fields) {
      container.append(fieldNode({
        field, value: state.answers[field.id], idPrefix: 'public', required: Boolean(field.required),
        onInput: (control) => {
          const value = control.value === '' ? undefined : (field.kind === 'number' ? Number(control.value) : control.value);
          if (value === undefined || (field.kind === 'number' && !Number.isFinite(value))) delete state.answers[field.id];
          else state.answers[field.id] = value;
          control.removeAttribute('aria-invalid');
          state.controls[control.id]?.error.setAttribute('hidden', '');
          state.dirty = true;
          if (!state.submitting) state.submissionId = null;
          scheduleSave();
        },
      }));
    }
  }
}

function stageSummary() {
  const list = $('review-summary');
  list.replaceChildren();
  const fields = [...(state.definition?.identity ?? []), ...(state.definition?.questions ?? [])];
  let any = false;
  for (const field of fields) {
    const layer = state.definition.identity.some((entry) => entry.id === field.id) ? state.privateAnswers : state.answers;
    const value = layer[field.id];
    if (value === undefined || value === '') continue;
    any = true;
    const dt = document.createElement('dt');
    dt.textContent = field.label;
    const dd = document.createElement('dd');
    const option = field.values?.find((entry) => entry.value === value);
    dd.textContent = option?.label ?? String(value);
    list.append(dt, dd);
  }
  if (!any) {
    const dt = document.createElement('dt');
    dt.textContent = t('reviewEmpty');
    list.append(dt);
  }
}

function renderStage() {
  const last = ALL_STAGES - 1;
  state.stage = Math.max(0, Math.min(Number(state.stage) || 0, last));
  for (let index = 0; index < ALL_STAGES; index += 1) {
    const review = index === last;
    const panel = $(review ? 'stage-review' : `stage-${index}`);
    panel.hidden = index !== state.stage;
  }
  const progress = $('form-progress');
  progress.replaceChildren();
  const labels = [t('identityTitle'), t('reasonTitle'), t('detailsTitle'), t('detailsTitle'), t('reviewTitle')];
  for (let index = 0; index < ALL_STAGES; index += 1) {
    const item = document.createElement('li');
    item.textContent = labels[index];
    if (index === state.stage) item.setAttribute('aria-current', 'step');
    if (index < state.stage) item.dataset.done = 'true';
    progress.append(item);
  }
  $('stage-back').hidden = state.stage === 0;
  $('stage-next').hidden = state.stage === last;
  $('save').hidden = state.stage === last;
  $('submit').hidden = state.stage !== last;
  if (state.stage === last) stageSummary();
  ($(state.stage === last ? 'stage-review-title' : `stage-${state.stage}-title`))?.focus?.();
}

function goStage(delta) {
  const next = state.stage + delta;
  if (next < 0) return;
  if (next >= ALL_STAGES) return;
  state.stage = next;
  renderStage();
}

function validateStage() {
  // Only the current stage is checked on "Continue"; hidden required fields are checked at submit.
  let firstInvalid = null;
  for (const entry of Object.values(state.controls)) {
    if (!entry.required) continue;
    const panel = entry.control.closest('.stage');
    if (panel && panel.hidden) continue;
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
  firstInvalid?.focus();
  firstInvalid?.scrollIntoView({ block: 'center' });
  return !firstInvalid;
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
  state.stage = 0;
  renderFormLabels();
  renderStage();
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
  let firstStage = null;
  for (const entry of Object.values(state.controls)) {
    if (!entry.required) continue;
    const value = entry.layer === 'private' ? state.privateAnswers[entry.field.id] : state.answers[entry.field.id];
    const empty = value === undefined || value === null || value === '';
    entry.error.textContent = empty ? t('required') : '';
    entry.error.hidden = !empty;
    if (empty) {
      entry.control.setAttribute('aria-invalid', 'true');
      if (!firstInvalid) {
        firstInvalid = entry.control;
        firstStage = entry.layer === 'private' ? 0 : stageForQuestion(entry.field.id);
      }
    } else {
      entry.control.removeAttribute('aria-invalid');
    }
  }
  if (!$('consent').checked) {
    showError($('form-error'), t('consentRequired'));
    if (!firstInvalid) { firstInvalid = $('consent'); firstStage = ALL_STAGES - 1; }
  } else {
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
function takeActiveTracking() {
  try { return JSON.parse(sessionGet(state.trackingActiveKey) || 'null'); } catch { return null; }
}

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
  $('tracking-status').textContent = t('lookingUp');
  $('view-tracking').setAttribute('aria-busy', 'true');
  sessionSet(state.trackingActiveKey, JSON.stringify({ pharmacyId, token }));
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
  try { new Notification('AI PharmAgent', { body: label, tag: 'aipharmagent-intake-status' }); } catch { /* unsupported */ }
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
  $('tracking-safety').textContent = result.copy?.safety ?? '';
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
  $('prior-continue').addEventListener('click', priorContinue);
  $('prior-back').addEventListener('click', () => { state.priorFile = null; state.priorAcknowledged = false; view('confirm'); });
  for (const input of document.querySelectorAll('input[name="prior-file"]')) {
    input.addEventListener('change', () => {
      state.priorFile = input.value;
      $('prior-note').hidden = input.value === 'yes';
      $('prior-note').textContent = input.value === 'no' ? t('priorRecommendation') : input.value === 'unsure' ? t('priorUnsureNote') : '';
      state.priorAcknowledged = false;
      showError($('prior-error'), '');
    });
  }
  $('stage-next').addEventListener('click', () => { if (validateStage()) goStage(1); });
  $('stage-back').addEventListener('click', () => goStage(-1));
  $('confirm-submit').addEventListener('click', startCase);
  $('confirm-back').addEventListener('click', () => { state.pharmacy = null; state.priorFile = null; view('lookup'); $('search').focus(); });
  $('save').addEventListener('click', () => save({ silent: false }));
  $('submit').addEventListener('click', submit);
  $('copy-link').addEventListener('click', copyTracking);
  $('new-request').addEventListener('click', () => {
    state.definition = null;
    state.capability = null;
    state.pharmacy = null;
    state.priorFile = null;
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
  const activeTracking = fromHash ?? takeActiveTracking();
  if (activeTracking?.pharmacyId && activeTracking?.token) {
    setLocale(state.locale, { persist: false });
    openTracking(activeTracking);
  } else {
    view('lookup');
  }
}

init();
