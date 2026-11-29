import { HANDOFF_LOCALES } from '/handoff-copy.js';

const LOCALE_KEY = 'aipharmagent.intake.lang';
const fields = ['prepared', 'received', 'callbackRequested', 'callback', 'done', 'cancelled', 'unreachable',
  'saved', 'empty', 'prepare', 'recover', 'recoveryUnavailable', 'makeRecovery', 'openRecovery', 'simulated',
  'pharmacy', 'pickPharmacy', 'pickPrompt', 'callbackReceipt', 'notScheduled', 'qrFallback',
  'qrUntil', 'availableUntil', 'request', 'openQr', 'revokedRetained'];

const catalog = {
  fr: ['Préparée', 'Reçue par la pharmacie', 'Rappel demandé', 'Rappel planifié', 'Terminée', 'Annulée', 'Pharmacie non joignable',
    'Mes demandes', 'Aucune demande disponible dans cette session.', 'Préparer une demande', 'Récupérer ma demande',
    'Ce lien de récupération est indisponible.', 'Préparer un lien de récupération', 'Ouvrir le lien privé', 'Courriel simulé',
    'Pharmacie', 'Choisir une pharmacie', 'Sélectionnez une pharmacie', 'Rappel demandé à {pharmacy}.',
    'Le rappel reste à planifier.', 'Vous pouvez aussi présenter ce code QR à la pharmacie.',
    'Code QR valide jusqu’au', 'Demande accessible jusqu’au', 'Demande', 'Ouvrir le code QR',
    'Ce code a été annulé. La demande reste accessible dans Mes demandes.'],
  en: ['Prepared', 'Received by the pharmacy', 'Callback requested', 'Callback scheduled', 'Completed', 'Cancelled', 'Pharmacy unreachable',
    'My requests', 'No requests are available in this session.', 'Prepare a request', 'Recover my request',
    'This recovery link is unavailable.', 'Prepare a recovery link', 'Open the private link', 'Simulated email',
    'Pharmacy', 'Choose a pharmacy', 'Select a pharmacy', 'Callback requested from {pharmacy}.',
    'The callback has yet to be scheduled.', 'You can also show this QR code at the pharmacy.',
    'QR code valid until', 'Request available until', 'Request', 'Open QR code',
    'This code was revoked. You can still find the request in My requests.'],
  vi: ['Đã chuẩn bị', 'Nhà thuốc đã nhận', 'Đã yêu cầu gọi lại', 'Đã hẹn gọi lại', 'Đã hoàn tất', 'Đã hủy', 'Không liên lạc được với nhà thuốc',
    'Yêu cầu của tôi', 'Phiên này không có yêu cầu.', 'Chuẩn bị yêu cầu', 'Khôi phục yêu cầu',
    'Liên kết khôi phục không khả dụng.', 'Tạo liên kết khôi phục', 'Mở liên kết riêng tư', 'Email mô phỏng',
    'Nhà thuốc', 'Chọn nhà thuốc', 'Vui lòng chọn nhà thuốc', 'Đã yêu cầu {pharmacy} gọi lại.',
    'Chưa có lịch gọi lại.', 'Bạn cũng có thể trình mã QR này tại nhà thuốc.',
    'Mã QR có hiệu lực đến', 'Yêu cầu xem được đến', 'Yêu cầu', 'Mở mã QR',
    'Mã đã bị hủy. Bạn vẫn có thể xem yêu cầu trong Yêu cầu của tôi.'],
  es: ['Preparada', 'Recibida por la farmacia', 'Llamada solicitada', 'Llamada programada', 'Finalizada', 'Cancelada', 'Farmacia no disponible',
    'Mis solicitudes', 'No hay solicitudes disponibles en esta sesión.', 'Preparar una solicitud', 'Recuperar mi solicitud',
    'Este enlace de recuperación no está disponible.', 'Preparar un enlace de recuperación', 'Abrir el enlace privado', 'Correo simulado',
    'Farmacia', 'Elegir una farmacia', 'Seleccione una farmacia', 'Se solicitó una llamada a {pharmacy}.',
    'La llamada está pendiente de programación.', 'También puede mostrar este código QR en la farmacia.',
    'Código QR válido hasta', 'Solicitud disponible hasta', 'Solicitud', 'Abrir el código QR',
    'Se anuló el código. Puede seguir consultando la solicitud en Mis solicitudes.'],
  el: ['Προετοιμάστηκε', 'Παραλήφθηκε από το φαρμακείο', 'Ζητήθηκε κλήση', 'Προγραμματίστηκε κλήση', 'Ολοκληρώθηκε', 'Ακυρώθηκε', 'Το φαρμακείο δεν είναι προσβάσιμο',
    'Τα αιτήματά μου', 'Δεν υπάρχουν αιτήματα σε αυτή τη συνεδρία.', 'Ετοιμάστε ένα αίτημα', 'Ανάκτηση αιτήματος',
    'Ο σύνδεσμος ανάκτησης δεν είναι διαθέσιμος.', 'Δημιουργία συνδέσμου ανάκτησης', 'Άνοιγμα ιδιωτικού συνδέσμου', 'Προσομοίωση email',
    'Φαρμακείο', 'Επιλέξτε φαρμακείο', 'Επιλέξτε ένα φαρμακείο', 'Ζητήθηκε κλήση από το φαρμακείο {pharmacy}.',
    'Η κλήση δεν έχει ακόμη προγραμματιστεί.', 'Μπορείτε επίσης να δείξετε αυτόν τον κωδικό QR στο φαρμακείο.',
    'Ο κωδικός QR ισχύει έως', 'Το αίτημα είναι διαθέσιμο έως', 'Αίτημα', 'Άνοιγμα κωδικού QR',
    'Ο κωδικός ακυρώθηκε. Το αίτημα παραμένει διαθέσιμο στα Αιτήματά μου.'],
  it: ['Preparata', 'Ricevuta dalla farmacia', 'Richiamata richiesta', 'Richiamata programmata', 'Completata', 'Annullata', 'Farmacia non raggiungibile',
    'Le mie richieste', 'Nessuna richiesta disponibile in questa sessione.', 'Preparare una richiesta', 'Recupera la mia richiesta',
    'Questo link di recupero non è disponibile.', 'Prepara un link di recupero', 'Apri il link privato', 'Email simulata',
    'Farmacia', 'Scegli una farmacia', 'Seleziona una farmacia', 'Richiamata richiesta a {pharmacy}.',
    'La richiamata deve ancora essere programmata.', 'Puoi anche mostrare questo codice QR in farmacia.',
    'Codice QR valido fino al', 'Richiesta disponibile fino al', 'Richiesta', 'Apri il codice QR',
    'Il codice è stato revocato. La richiesta resta disponibile in Le mie richieste.'],
  'zh-Hans': ['已准备', '药房已接收', '已请求回电', '已安排回电', '已完成', '已取消', '无法联系药房',
    '我的请求', '当前会话没有可查看的请求。', '准备请求', '找回我的请求', '此找回链接不可用。', '生成找回链接', '打开私密链接', '模拟邮件',
    '药房', '选择药房', '请选择一家药房', '已向{pharmacy}请求回电。', '回电尚未安排。', '您也可以在药房出示此二维码。',
    '二维码有效期至', '请求可查看至', '请求', '打开二维码', '此二维码已撤销。仍可在“我的请求”中查看该请求。'],
  'zh-Hant': ['已準備', '藥局已接收', '已請求回電', '已安排回電', '已完成', '已取消', '無法聯絡藥局',
    '我的請求', '目前沒有可查看的請求。', '準備請求', '找回我的請求', '此找回連結無法使用。', '產生找回連結', '開啟私密連結', '模擬郵件',
    '藥局', '選擇藥局', '請選擇一家藥局', '已向{pharmacy}請求回電。', '回電尚未安排。', '您也可以在藥局出示此 QR 碼。',
    'QR 碼有效期至', '請求可查看至', '請求', '開啟 QR 碼', '此 QR 碼已撤銷。仍可在「我的請求」查看該請求。'],
};

export function preferredFollowupLocale() {
  const param = new URLSearchParams(location.search).get('lang');
  if (HANDOFF_LOCALES.includes(param)) return param;
  try {
    const saved = localStorage.getItem(LOCALE_KEY);
    if (HANDOFF_LOCALES.includes(saved)) return saved;
  } catch { /* storage unavailable */ }
  return 'fr';
}

export function followupCopy(locale) {
  const values = catalog[locale] ?? catalog.fr;
  return Object.fromEntries(fields.map((field, index) => [field, values[index]]));
}

export function statusLabel(copy, state) {
  return copy[state === 'callback-requested' ? 'callbackRequested' : state] ?? copy.prepared;
}

export function followupUrl(route, locale, fragment = '') {
  return route + '?lang=' + encodeURIComponent(locale) + fragment;
}

export function followupDate(value, locale) {
  return new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}
