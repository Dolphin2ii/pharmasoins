import { HANDOFF_COPY } from '/handoff-copy.js';

// S1/S2 founder redesign copy. `title`, `intro`, `storage`, `share`, `visit`, `create` and `show`
// carry the exact French wording from the 2026-11-29 specification; every other locale keeps the
// same meaning and both consent elements (up-to-48-hour code window, deletion right / place of sharing).
const supplemental = {
  fr: ['Demande de consultation', 'Remplissez le formulaire et remettez-le à votre pharmacien.', 'L’envoi en ligne n’est pas disponible pour le moment. Réessayez plus tard ou appelez votre pharmacie.', 'Relire mes réponses', 'Demander un rappel', 'Aucune pharmacie n’offre de rappel pour le moment. Présentez votre formulaire à une pharmacie.'],
  en: ['Consultation request', 'Complete the form and give it to your pharmacist.', 'Online submission is unavailable right now. Try again later or call your pharmacy.', 'Review my answers', 'Request a callback', 'No pharmacy offers callbacks right now. Present your form at a pharmacy.'],
  vi: ['Yêu cầu tư vấn', 'Hãy điền biểu mẫu và đưa cho nhà thuốc của bạn.', 'Hiện không thể gửi trực tuyến. Hãy thử lại sau hoặc gọi nhà thuốc.', 'Xem lại câu trả lời', 'Yêu cầu gọi lại', 'Hiện không có nhà thuốc nào nhận gọi lại. Hãy đưa biểu mẫu đến nhà thuốc.'],
  es: ['Solicitud de consulta', 'Complete el formulario y entréguelo a su farmacia.', 'El envío en línea no está disponible por el momento. Inténtelo más tarde o llame a su farmacia.', 'Revisar mis respuestas', 'Solicitar una llamada', 'Ninguna farmacia ofrece llamadas por el momento. Presente su formulario en una farmacia.'],
  el: ['Αίτημα συμβουλευτικής', 'Συμπληρώστε τη φόρμα και δώστε την στον φαρμακοποιό σας.', 'Η ηλεκτρονική υποβολή δεν είναι διαθέσιμη αυτή τη στιγμή. Δοκιμάστε αργότερα ή καλέστε το φαρμακείο σας.', 'Έλεγχος των απαντήσεών μου', 'Ζητήστε να σας καλέσουν', 'Κανένα φαρμακείο δεν δέχεται κλήσεις αυτή τη στιγμή. Παρουσιάστε τη φόρμα σε ένα φαρμακείο.'],
  it: ['Richiesta di consulenza', 'Compili il modulo e lo consegni al suo farmacista.', 'L’invio online non è disponibile al momento. Riprovi più tardi o chiami la sua farmacia.', 'Rivedi le mie risposte', 'Richiedi una chiamata', 'Nessuna farmacia accetta richieste di richiamata al momento. Presenti il modulo in farmacia.'],
  'zh-Hans': ['咨询申请', '请填写表格并交给您的药剂师。', '目前无法在线提交。请稍后重试或致电您的药房。', '核对我的回答', '请求回电', '目前没有药房提供回电。请将表格交给药房。'],
  'zh-Hant': ['諮詢申請', '請填寫表格並交給您的藥師。', '目前無法線上提交。請稍後再試或致電您的藥局。', '核對我的回答', '要求回電', '目前沒有藥局提供回電。請將表格交給藥局。'],
};

const consentCopy = {
  fr: ['Votre nom', 'Motif de la consultation', 'Indiquez le motif de la consultation.', 'Précisions (facultatif)', 'Modifier mes réponses', 'J’accepte que PharmaSoins conserve ce formulaire chiffré jusqu’à 48 heures pour préparer ma demande. Je peux le supprimer avant.', 'Confidentialité', 'Présenter ce formulaire au pharmacien', 'J’accepte de partager ce formulaire avec la pharmacie à laquelle je présente ce code.', 'Le formulaire n’a pas été créé. Réessayez.', 'Copier le lien', 'Lien copié.', 'L’accès pharmacie n’est pas encore disponible.', 'Urgence : 911. Situation non urgente : Info-Santé 811, option 1.', 'Finaliser mon formulaire', 'Votre formulaire est prêt. Présentez ce code à votre pharmacien.', 'Formulaire mis à jour. Votre nouveau code remplace l’ancien.'],
  en: ['Your name', 'Reason for the consultation', 'Enter the reason for the consultation.', 'Details (optional)', 'Edit my answers', 'I agree that PharmaSoins may store this form, encrypted, for up to 48 hours to prepare my request. I can delete it before then.', 'Privacy', 'Present this form to the pharmacist', 'I agree to share this form with the pharmacy where I present this code.', 'The form was not created. Try again.', 'Copy link', 'Link copied.', 'Pharmacy access is not yet available.', 'Emergency: 911. Non-urgent situation: Info-Santé 811, option 1.', 'Finalize my form', 'Your form is ready. Present this code at your pharmacy.', 'Form updated. Your new code replaces the old one.'],
  vi: ['Tên của bạn', 'Lý do tư vấn', 'Hãy cho biết lý do tư vấn.', 'Chi tiết (không bắt buộc)', 'Sửa câu trả lời', 'Tôi đồng ý để PharmaSoins lưu biểu mẫu này dưới dạng mã hóa trong tối đa 48 giờ để chuẩn bị yêu cầu của tôi. Tôi có thể xóa nó trước thời hạn.', 'Quyền riêng tư', 'Đưa biểu mẫu này cho dược sĩ', 'Tôi đồng ý chia sẻ biểu mẫu này với nhà thuốc nơi tôi xuất trình mã này.', 'Không tạo được biểu mẫu. Hãy thử lại.', 'Sao chép liên kết', 'Đã sao chép liên kết.', 'Nhà thuốc chưa thể truy cập.', 'Khẩn cấp: 911. Không khẩn cấp: Info-Santé 811, lựa chọn 1.', 'Hoàn tất biểu mẫu', 'Biểu mẫu của bạn đã sẵn sàng. Hãy xuất trình mã này tại nhà thuốc.', 'Đã cập nhật biểu mẫu. Mã mới thay thế mã cũ.'],
  es: ['Su nombre', 'Motivo de la consulta', 'Indique el motivo de la consulta.', 'Detalles (opcional)', 'Modificar mis respuestas', 'Acepto que PharmaSoins conserve este formulario cifrado durante un máximo de 48 horas para preparar mi solicitud. Puedo eliminarlo antes.', 'Privacidad', 'Presentar este formulario al farmacéutico', 'Acepto compartir este formulario con la farmacia a la que presento este código.', 'No se creó el formulario. Inténtelo de nuevo.', 'Copiar enlace', 'Enlace copiado.', 'El acceso para farmacias aún no está disponible.', 'Emergencia: 911. Situación no urgente: Info-Santé 811, opción 1.', 'Finalizar mi formulario', 'Su formulario está listo. Presente este código en su farmacia.', 'Formulario actualizado. Su nuevo código reemplaza al anterior.'],
  el: ['Το όνομά σας', 'Λόγος της συμβουλευτικής', 'Επιλέξτε τον λόγο της συμβουλευτικής.', 'Λεπτομέρειες (προαιρετικά)', 'Αλλαγή απαντήσεων', 'Συμφωνώ να διατηρήσει η PharmaSoins αυτή τη φόρμα κρυπτογραφημένη για έως 48 ώρες ώστε να προετοιμάσει το αίτημά μου. Μπορώ να τη διαγράψω νωρίτερα.', 'Απόρρητο', 'Παρουσιάστε αυτή τη φόρμα στον φαρμακοποιό', 'Συμφωνώ να μοιραστώ αυτή τη φόρμα με το φαρμακείο όπου παρουσιάζω αυτόν τον κωδικό.', 'Η φόρμα δεν δημιουργήθηκε. Δοκιμάστε ξανά.', 'Αντιγραφή συνδέσμου', 'Ο σύνδεσμος αντιγράφηκε.', 'Η πρόσβαση για φαρμακεία δεν είναι ακόμη διαθέσιμη.', 'Επείγον: 911. Μη επείγουσα κατάσταση: Info-Santé 811, επιλογή 1.', 'Ολοκλήρωση της φόρμας', 'Η φόρμα σας είναι έτοιμη. Παρουσιάστε αυτόν τον κωδικό στο φαρμακείο.', 'Η φόρμα ενημερώθηκε. Ο νέος κωδικός αντικαθιστά τον παλιό.'],
  it: ['Il suo nome', 'Motivo della consulenza', 'Indichi il motivo della consulenza.', 'Dettagli (facoltativi)', 'Modifica le mie risposte', 'Acconsento a che PharmaSoins conservi questo modulo cifrato per un massimo di 48 ore per preparare la mia richiesta. Posso eliminarlo prima.', 'Privacy', 'Presenti questo modulo al farmacista', 'Acconsento a condividere questo modulo con la farmacia a cui presento questo codice.', 'Il modulo non è stato creato. Riprovi.', 'Copia collegamento', 'Collegamento copiato.', 'L’accesso per le farmacie non è ancora disponibile.', 'Emergenza: 911. Situazione non urgente: Info-Santé 811, opzione 1.', 'Finalizza il mio modulo', 'Il suo modulo è pronto. Presenti questo codice in farmacia.', 'Modulo aggiornato. Il nuovo codice sostituisce il precedente.'],
  'zh-Hans': ['您的姓名', '咨询原因', '请选择咨询原因。', '详细信息（选填）', '修改答案', '我同意 PharmaSoins 将此表加密保存最多 48 小时以准备我的申请。我可以提前删除。', '隐私', '将此表交给药剂师', '我同意与我出示此码的药房分享此表。', '未能创建表格。请重试。', '复制链接', '链接已复制。', '药房入口暂不可用。', '紧急情况：911。非紧急情况：Info-Santé 811，选项 1。', '完成我的表格', '您的表格已准备好。请在药房出示此码。', '表格已更新。新代码替代旧代码。'],
  'zh-Hant': ['您的姓名', '諮詢原因', '請選擇諮詢原因。', '詳細資料（選填）', '修改答案', '我同意 PharmaSoins 將此表加密保存最多 48 小時以準備我的申請。我可以提前刪除。', '隱私', '將此表交給藥師', '我同意與我出示此碼的藥局分享此表。', '未能建立表格。請重試。', '複製連結', '連結已複製。', '藥局入口暫不可用。', '緊急情況：911。非緊急情況：Info-Santé 811，選項 1。', '完成我的表格', '您的表格已準備好。請在藥局出示此碼。', '表格已更新。新代碼取代舊代碼。'],
};

const qrCopy = {
  fr: ['Code QR de votre formulaire', 'Ce code est valide jusqu’à 48 heures. Vous pouvez supprimer ce formulaire avant de le présenter.'],
  en: ['QR code for your form', 'This code is valid for up to 48 hours. You can delete this form before presenting it.'],
  vi: ['Mã QR cho biểu mẫu của bạn', 'Mã này có hiệu lực tối đa 48 giờ. Bạn có thể xóa biểu mẫu trước khi xuất trình.'],
  es: ['Código QR de su formulario', 'Este código es válido durante un máximo de 48 horas. Puede eliminar este formulario antes de presentarlo.'],
  el: ['Κωδικός QR της φόρμας σας', 'Ο κωδικός ισχύει για έως 48 ώρες. Μπορείτε να διαγράψετε αυτή τη φόρμα πριν την παρουσιάσετε.'],
  it: ['Codice QR del suo modulo', 'Questo codice è valido per un massimo di 48 ore. Può eliminare questo modulo prima di presentarlo.'],
  'zh-Hans': ['您的表格二维码', '此码有效期最长为 48 小时。您可以在出示前删除此表格。'],
  'zh-Hant': ['您的表格 QR 碼', '此碼有效期最長為 48 小時。您可以在出示前刪除此表格。'],
};

const nameRequired = {
  fr: 'Indiquez votre nom.', en: 'Enter your name.', vi: 'Hãy nhập tên của bạn.', es: 'Indique su nombre.',
  el: 'Εισαγάγετε το όνομά σας.', it: 'Indichi il suo nome.', 'zh-Hans': '请输入您的姓名。', 'zh-Hant': '請輸入您的姓名。',
};

const extraCopy = {
  fr: {
    codeNoHealth: 'Votre code ne contient aucun renseignement de santé.',
    retentionNote: 'Le code QR non réclamé expire après un maximum de 48 heures. Si une pharmacie reçoit le formulaire, sa copie suit la conservation de son dossier; la plateforme ne prolonge pas le code.',
  },
  en: {
    codeNoHealth: 'Your code contains no health information.',
    retentionNote: 'The unclaimed QR code expires after up to 48 hours. If a pharmacy receives the form, its copy follows the pharmacy record retention; the platform does not extend the code.',
  },
  vi: {
    codeNoHealth: 'Mã của bạn không chứa thông tin sức khỏe.',
    retentionNote: 'Mã QR chưa được nhận sẽ hết hạn sau tối đa 48 giờ. Nếu nhà thuốc nhận biểu mẫu, bản sao của họ theo thời hạn lưu hồ sơ của nhà thuốc; nền tảng không gia hạn mã.',
  },
  es: {
    codeNoHealth: 'Su código no contiene información de salud.',
    retentionNote: 'El código QR no reclamado expira en un máximo de 48 horas. Si una farmacia recibe el formulario, su copia sigue la conservación de su expediente; la plataforma no prolonga el código.',
  },
  el: {
    codeNoHealth: 'Ο κωδικός δεν περιέχει πληροφορίες υγείας.',
    retentionNote: 'Ο μη διεκδικημένος κωδικός QR λήγει εντός έως 48 ωρών. Αν το φαρμακείο παραλάβει τη φόρμα, το αντίγραφό του ακολουθεί τη διατήρηση του φακέλου του· η πλατφόρμα δεν παρατείνει τον κωδικό.',
  },
  it: {
    codeNoHealth: 'Il codice non contiene informazioni sanitarie.',
    retentionNote: 'Il codice QR non reclamato scade entro un massimo di 48 ore. Se una farmacia riceve il modulo, la sua copia segue la conservazione del fascicolo; la piattaforma non prolunga il codice.',
  },
  'zh-Hans': {
    codeNoHealth: '您的代码不含任何健康信息。',
    retentionNote: '未领取的二维码在最多 48 小时后过期。若药房收到表格，其副本按药房档案的保存期限处理；平台不会延长代码。',
  },
  'zh-Hant': {
    codeNoHealth: '您的代碼不含任何健康資訊。',
    retentionNote: '未領取的 QR 碼在最多 48 小時後過期。若藥局收到表格，其副本依藥局檔案的保存期限處理；平台不會延長代碼。',
  },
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
    createFailed, copyLink, copied, professionalClosed, emergency, create, show, updated] = consentCopy[locale] ?? consentCopy.fr;
  const [qrLabel, qrNotice] = qrCopy[locale] ?? qrCopy.fr;
  return { ...(HANDOFF_COPY[locale] ?? HANDOFF_COPY.fr), title, intro, closed, review, callback, empty,
    yourName, consultationReason, reasonRequired, details, edit, storage, privacy, visit, share,
    createFailed, copyLink, copied, professionalClosed, emergency, create, show, updated, qrLabel, qrNotice,
    ...(extraCopy[locale] ?? extraCopy.fr),
    nameRequired: nameRequired[locale] ?? nameRequired.fr,
    callbackConsent: callbackConsent[locale] ?? callbackConsent.fr };
}
