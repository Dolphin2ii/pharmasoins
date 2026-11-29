import { HANDOFF_COPY } from '/handoff-copy.js';

const supplemental = {
  fr: ['Préparer ma consultation', 'Remplissez le formulaire. Vous pourrez le remettre à une pharmacie.', 'L’envoi en ligne n’est pas disponible.', 'Relire mes réponses', 'Demander un rappel', 'Aucune pharmacie n’offre de rappel pour le moment. Vous pouvez présenter votre code QR à une pharmacie.'],
  en: ['Prepare my consultation', 'Complete the form. You can share it with your pharmacy.', 'Online submission is unavailable.', 'Review', 'Request a callback', 'No pharmacy offers callbacks. You can use your QR code.'],
  vi: ['Chuẩn bị buổi tư vấn', 'Hãy điền biểu mẫu. Bạn có thể gửi cho nhà thuốc của mình.', 'Không thể gửi trực tuyến.', 'Xem lại', 'Yêu cầu gọi lại', 'Không có nhà thuốc nào hỗ trợ gọi lại. Bạn có thể dùng mã QR.'],
  es: ['Preparar mi consulta', 'Complete el formulario. Podrá compartirlo con su farmacia.', 'El envío en línea no está disponible.', 'Revisar', 'Solicitar una llamada', 'Ninguna farmacia ofrece llamadas. Puede usar su código QR.'],
  el: ['Προετοιμασία της συμβουλευτικής μου', 'Συμπληρώστε τη φόρμα. Μπορείτε να τη δώσετε στο φαρμακείο σας.', 'Η ηλεκτρονική υποβολή δεν είναι διαθέσιμη.', 'Έλεγχος', 'Ζητήστε να σας καλέσουν', 'Κανένα φαρμακείο δεν προσφέρει κλήσεις. Μπορείτε να χρησιμοποιήσετε τον κωδικό QR.'],
  it: ['Preparare la mia consulenza', 'Compili il modulo. Potrà consegnarlo alla sua farmacia.', 'L’invio online non è disponibile.', 'Rivedi', 'Richiedi una chiamata', 'Nessuna farmacia offre richiami. Può usare il codice QR.'],
  'zh-Hans': ['准备咨询', '请填写表格。您可以将它交给您的药房。', '暂不支持在线提交。', '核对', '请求回电', '目前没有药房提供回电。您可以使用二维码。'],
  'zh-Hant': ['準備諮詢', '請填寫表格。您可以將它交給您的藥房。', '暫不支援線上提交。', '核對', '要求回電', '目前沒有藥局提供回電。您可以使用 QR 碼。'],
};

const consentCopy = {
  fr: ['Votre nom', 'Motif de la consultation', 'Indiquez le motif de la consultation.', 'Précisions (facultatif)', 'Modifier mes réponses', 'J’accepte que PharmaSoins conserve ce formulaire pour préparer ma demande.', 'Confidentialité', 'Aller à une pharmacie', 'J’accepte de partager ce formulaire avec la pharmacie à laquelle je présenterai ce code.', 'Le code QR n’a pas été créé. Réessayez.', 'Copier le lien', 'Lien copié.', 'L’accès pharmacie n’est pas encore disponible.', 'Urgence : 911. Situation non urgente : Info-Santé 811, option 1.'],
  en: ['Your name', 'Reason for the consultation', 'Choose the reason for the consultation.', 'Details (optional)', 'Edit my answers', 'I agree that PharmaSoins may store this form to prepare my request.', 'Privacy', 'Go to a pharmacy', 'I agree to share this form with the pharmacy where I present this code.', 'The QR code was not created. Try again.', 'Copy link', 'Link copied.', 'Pharmacy access is not yet available.', 'Emergency: 911. Non-urgent situation: Info-Santé 811, option 1.'],
  vi: ['Tên của bạn', 'Lý do tư vấn', 'Hãy chọn lý do tư vấn.', 'Chi tiết (không bắt buộc)', 'Sửa câu trả lời', 'Tôi đồng ý cho PharmaSoins lưu biểu mẫu để chuẩn bị yêu cầu của tôi.', 'Quyền riêng tư', 'Đến nhà thuốc', 'Tôi đồng ý chia sẻ biểu mẫu với nhà thuốc nơi tôi xuất trình mã này.', 'Không tạo được mã QR. Hãy thử lại.', 'Sao chép liên kết', 'Đã sao chép liên kết.', 'Nhà thuốc chưa thể truy cập.', 'Khẩn cấp: 911. Không khẩn cấp: Info-Santé 811, chọn 1.'],
  es: ['Su nombre', 'Motivo de la consulta', 'Indique el motivo de la consulta.', 'Detalles (opcional)', 'Modificar mis respuestas', 'Acepto que PharmaSoins conserve este formulario para preparar mi solicitud.', 'Privacidad', 'Ir a una farmacia', 'Acepto compartir este formulario con la farmacia a la que presente este código.', 'No se creó el código QR. Inténtelo de nuevo.', 'Copiar enlace', 'Enlace copiado.', 'El acceso para farmacias aún no está disponible.', 'Emergencia: 911. Situación no urgente: Info-Santé 811, opción 1.'],
  el: ['Το όνομά σας', 'Λόγος της συμβουλευτικής', 'Επιλέξτε τον λόγο της συμβουλευτικής.', 'Λεπτομέρειες (προαιρετικά)', 'Αλλαγή απαντήσεων', 'Συμφωνώ να αποθηκεύσει η PharmaSoins αυτή τη φόρμα για να προετοιμάσει το αίτημά μου.', 'Απόρρητο', 'Πηγαίνετε σε φαρμακείο', 'Συμφωνώ να μοιραστώ αυτή τη φόρμα με το φαρμακείο όπου θα παρουσιάσω τον κωδικό.', 'Ο κωδικός QR δεν δημιουργήθηκε. Δοκιμάστε ξανά.', 'Αντιγραφή συνδέσμου', 'Ο σύνδεσμος αντιγράφηκε.', 'Η πρόσβαση για φαρμακεία δεν είναι ακόμη διαθέσιμη.', 'Επείγον: 911. Μη επείγουσα κατάσταση: Info-Santé 811, επιλογή 1.'],
  it: ['Il suo nome', 'Motivo della consulenza', 'Indichi il motivo della consulenza.', 'Dettagli (facoltativi)', 'Modifica le mie risposte', 'Acconsento a che PharmaSoins conservi questo modulo per preparare la mia richiesta.', 'Privacy', 'Vai in farmacia', 'Acconsento a condividere questo modulo con la farmacia a cui presenterò il codice.', 'Il codice QR non è stato creato. Riprovi.', 'Copia collegamento', 'Collegamento copiato.', 'L’accesso per le farmacie non è ancora disponibile.', 'Emergenza: 911. Situazione non urgente: Info-Santé 811, opzione 1.'],
  'zh-Hans': ['您的姓名', '咨询原因', '请选择咨询原因。', '详细信息（选填）', '修改答案', '我同意 PharmaSoins 保存此表以准备我的申请。', '隐私', '前往药房', '我同意与我出示此二维码的药房分享此表。', '未能创建二维码。请重试。', '复制链接', '链接已复制。', '药房入口暂不可用。', '紧急情况：911。非紧急情况：Info-Santé 811，选项 1。'],
  'zh-Hant': ['您的姓名', '諮詢原因', '請選擇諮詢原因。', '詳細資料（選填）', '修改答案', '我同意 PharmaSoins 保存此表以準備我的申請。', '隱私', '前往藥局', '我同意與我出示此 QR 碼的藥局分享此表。', '無法建立 QR 碼。請重試。', '複製連結', '連結已複製。', '藥局入口暫不可用。', '緊急情況：911。非緊急情況：Info-Santé 811，選項 1。'],
};

const nameRequired = {
  fr: 'Indiquez votre nom.', en: 'Enter your name.', vi: 'Hãy nhập tên của bạn.', es: 'Indique su nombre.',
  el: 'Εισαγάγετε το όνομά σας.', it: 'Indichi il suo nome.', 'zh-Hans': '请输入您的姓名。', 'zh-Hant': '請輸入您的姓名。',
};

export const openStandalone = {
  fr: 'Ouvrir le formulaire', en: 'Open the form', vi: 'Mở biểu mẫu', es: 'Abrir el formulario',
  el: 'Άνοιγμα φόρμας', it: 'Apri il modulo', 'zh-Hans': '打开表格', 'zh-Hant': '開啟表格',
};

const callbackConsent = {
  fr: 'J’accepte de partager ce formulaire avec la pharmacie sélectionnée.',
  en: 'I agree to share this form with the selected pharmacy.',
  vi: 'Tôi đồng ý chia sẻ biểu mẫu này với nhà thuốc đã chọn.',
  es: 'Acepto compartir este formulario con la farmacia seleccionada.',
  el: 'Συμφωνώ να κοινοποιήσω τη φόρμα στο επιλεγμένο φαρμακείο.',
  it: 'Acconsento a condividere il modulo con la farmacia selezionata.',
  'zh-Hans': '我同意与所选药房共享此表单。',
  'zh-Hant': '我同意與所選藥局分享此表單。',
};

export function handoffCopy(locale) {
  const [title, intro, closed, review, callback, empty] = supplemental[locale] ?? supplemental.fr;
  const [yourName, consultationReason, reasonRequired, details, edit, storage, privacy, visit, share,
    createFailed, copyLink, copied, professionalClosed, emergency] = consentCopy[locale] ?? consentCopy.fr;
  return { ...(HANDOFF_COPY[locale] ?? HANDOFF_COPY.fr), title, intro, closed, review, callback, empty,
    yourName, consultationReason, reasonRequired, details, edit, storage, privacy, visit, share,
    createFailed, copyLink, copied, professionalClosed, emergency, nameRequired: nameRequired[locale] ?? nameRequired.fr,
    callbackConsent: callbackConsent[locale] ?? callbackConsent.fr };
}
