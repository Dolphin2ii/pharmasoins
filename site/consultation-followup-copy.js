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

// S4 device drafts, two-list requests page and QR lifecycle copy. French and English are authored;
// the other six are machine drafts like the rest of the patient catalog.
const s4 = {
  fr: {
    draftsTitle: 'Brouillons sur cet appareil', draftsNote: 'Enregistrés dans ce navigateur seulement. Ils disparaissent si vous effacez les données du navigateur.',
    sentTitle: 'Demandes envoyées', sentNote: 'Accessibles dans ce navigateur ou avec le lien que vous avez conservé.',
    nonSent: 'Non envoyé', continueDraft: 'Continuer', deleteDraft: 'Supprimer le brouillon', draftDeleted: 'Brouillon supprimé.',
    emptyTwo: 'Aucune demande pour le moment.', fillForm: 'Remplir le formulaire',
    savedContact: 'Coordonnées enregistrées sur cet appareil', clearContact: 'Effacer mes coordonnées enregistrées', contactCleared: 'Coordonnées enregistrées effacées.',
    lastModified: 'Modifié', validUntil: 'Valide jusqu’au', codeNoHealth: 'Votre code ne contient aucun renseignement de santé.',
    deleteForm: 'Supprimer ce formulaire', deleteConfirm: 'Supprimer ce formulaire? Cette action est définitive.', deleted: 'Formulaire supprimé.',
    editAnswers: 'Modifier mes réponses', claimedNotice: 'Votre pharmacien a reçu ce formulaire. Pour le corriger, communiquez avec la pharmacie.',
    addendumTitle: 'Ajouter une précision datée', addendumHelp: 'Ce texte sera ajouté au formulaire reçu par la pharmacie.',
    addendumPlaceholder: 'Votre précision', addendumAdd: 'Ajouter la précision', addendumAdded: 'Précision ajoutée.', addendumFailed: 'Impossible d’ajouter la précision.',
    addendaTitle: 'Ajouts datés', addendumPrefix: 'Ajout du', newRequest: 'Créer une nouvelle demande', createNewCode: 'Créer un nouveau code',
    expiredNew: 'Ce code a expiré. Créez un nouveau code avec vos réponses.', revokedNew: 'Ce code a été annulé.',
    claimedLocked: 'Cette demande a été reçue par la pharmacie. Communiquez avec elle pour la supprimer.',
    archivedUnavailable: 'Vos réponses ne sont plus accessibles. Remplissez un nouveau formulaire.',
  },
  en: {
    draftsTitle: 'Drafts on this device', draftsNote: 'Saved in this browser only. They disappear if you clear the browser data.',
    sentTitle: 'Sent requests', sentNote: 'Available in this browser or with the link you kept.',
    nonSent: 'Not sent', continueDraft: 'Continue', deleteDraft: 'Delete the draft', draftDeleted: 'Draft deleted.',
    emptyTwo: 'No request yet.', fillForm: 'Fill in the form',
    savedContact: 'Contact details saved on this device', clearContact: 'Clear my saved contact details', contactCleared: 'Saved contact details cleared.',
    lastModified: 'Modified', validUntil: 'Valid until', codeNoHealth: 'Your code contains no health information.',
    deleteForm: 'Delete this form', deleteConfirm: 'Delete this form? This cannot be undone.', deleted: 'Form deleted.',
    editAnswers: 'Edit my answers', claimedNotice: 'Your pharmacist received this form. To correct it, contact the pharmacy.',
    addendumTitle: 'Add a dated note', addendumHelp: 'This text is added to the form the pharmacy received.',
    addendumPlaceholder: 'Your note', addendumAdd: 'Add the note', addendumAdded: 'Note added.', addendumFailed: 'Could not add the note.',
    addendaTitle: 'Dated additions', addendumPrefix: 'Added on', newRequest: 'Create a new request', createNewCode: 'Create a new code',
    expiredNew: 'This code expired. Create a new code with your answers.', revokedNew: 'This code was cancelled.',
    claimedLocked: 'The pharmacy received this request. Contact it to delete it.',
    archivedUnavailable: 'Your answers are no longer available. Fill in a new form.',
  },
  vi: {
    draftsTitle: 'Bản nháp trên thiết bị này', draftsNote: 'Chỉ lưu trong trình duyệt này. Chúng sẽ mất nếu bạn xóa dữ liệu trình duyệt.',
    sentTitle: 'Yêu cầu đã gửi', sentNote: 'Có thể xem trong trình duyệt này hoặc bằng liên kết bạn đã giữ.',
    nonSent: 'Chưa gửi', continueDraft: 'Tiếp tục', deleteDraft: 'Xóa bản nháp', draftDeleted: 'Đã xóa bản nháp.',
    emptyTwo: 'Chưa có yêu cầu nào.', fillForm: 'Điền biểu mẫu',
    savedContact: 'Thông tin liên hệ đã lưu trên thiết bị này', clearContact: 'Xóa thông tin liên hệ đã lưu', contactCleared: 'Đã xóa thông tin liên hệ đã lưu.',
    lastModified: 'Đã sửa', validUntil: 'Có hiệu lực đến', codeNoHealth: 'Mã của bạn không chứa thông tin sức khỏe.',
    deleteForm: 'Xóa biểu mẫu này', deleteConfirm: 'Xóa biểu mẫu này? Không thể hoàn tác.', deleted: 'Đã xóa biểu mẫu.',
    editAnswers: 'Sửa câu trả lời', claimedNotice: 'Nhà thuốc đã nhận biểu mẫu này. Để sửa, hãy liên hệ nhà thuốc.',
    addendumTitle: 'Thêm ghi chú có ngày', addendumHelp: 'Văn bản này được thêm vào biểu mẫu nhà thuốc đã nhận.',
    addendumPlaceholder: 'Ghi chú của bạn', addendumAdd: 'Thêm ghi chú', addendumAdded: 'Đã thêm ghi chú.', addendumFailed: 'Không thể thêm ghi chú.',
    addendaTitle: 'Bổ sung có ngày', addendumPrefix: 'Thêm ngày', newRequest: 'Tạo yêu cầu mới', createNewCode: 'Tạo mã mới',
    expiredNew: 'Mã đã hết hạn. Hãy tạo mã mới với câu trả lời của bạn.', revokedNew: 'Mã đã bị hủy.',
    claimedLocked: 'Nhà thuốc đã nhận yêu cầu này. Hãy liên hệ để xóa.',
    archivedUnavailable: 'Câu trả lời không còn truy cập được. Hãy điền biểu mẫu mới.',
  },
  es: {
    draftsTitle: 'Borradores en este dispositivo', draftsNote: 'Guardados solo en este navegador. Desaparecen si borra los datos del navegador.',
    sentTitle: 'Solicitudes enviadas', sentNote: 'Disponibles en este navegador o con el enlace que guardó.',
    nonSent: 'No enviado', continueDraft: 'Continuar', deleteDraft: 'Borrar el borrador', draftDeleted: 'Borrador borrado.',
    emptyTwo: 'Aún no hay solicitudes.', fillForm: 'Rellenar el formulario',
    savedContact: 'Datos de contacto guardados en este dispositivo', clearContact: 'Borrar mis datos de contacto guardados', contactCleared: 'Datos de contacto guardados borrados.',
    lastModified: 'Modificado', validUntil: 'Válido hasta', codeNoHealth: 'Su código no contiene información de salud.',
    deleteForm: 'Borrar este formulario', deleteConfirm: '¿Borrar este formulario? No se puede deshacer.', deleted: 'Formulario borrado.',
    editAnswers: 'Modificar mis respuestas', claimedNotice: 'Su farmacia recibió este formulario. Para corregirlo, comuníquese con la farmacia.',
    addendumTitle: 'Añadir una nota fechada', addendumHelp: 'Este texto se añade al formulario que recibió la farmacia.',
    addendumPlaceholder: 'Su nota', addendumAdd: 'Añadir la nota', addendumAdded: 'Nota añadida.', addendumFailed: 'No se pudo añadir la nota.',
    addendaTitle: 'Añadidos fechados', addendumPrefix: 'Añadido el', newRequest: 'Crear una nueva solicitud', createNewCode: 'Crear un nuevo código',
    expiredNew: 'Este código expiró. Cree un nuevo código con sus respuestas.', revokedNew: 'Este código fue anulado.',
    claimedLocked: 'La farmacia recibió esta solicitud. Comuníquese con ella para borrarla.',
    archivedUnavailable: 'Sus respuestas ya no están disponibles. Rellene un nuevo formulario.',
  },
  el: {
    draftsTitle: 'Πρόχειρα σε αυτή τη συσκευή', draftsNote: 'Αποθηκεύονται μόνο σε αυτό το πρόγραμμα περιήγησης. Εξαφανίζονται αν διαγράψετε τα δεδομένα.',
    sentTitle: 'Απεσταλμένα αιτήματα', sentNote: 'Διαθέσιμα σε αυτό το πρόγραμμα περιήγησης ή με τον σύνδεσμο που κρατήσατε.',
    nonSent: 'Μη απεσταλμένο', continueDraft: 'Συνέχεια', deleteDraft: 'Διαγραφή πρόχειρου', draftDeleted: 'Το πρόχειρο διαγράφηκε.',
    emptyTwo: 'Δεν υπάρχει αίτημα ακόμη.', fillForm: 'Συμπληρώστε τη φόρμα',
    savedContact: 'Στοιχεία επικοινωνίας σε αυτή τη συσκευή', clearContact: 'Διαγραφή αποθηκευμένων στοιχείων επικοινωνίας', contactCleared: 'Τα στοιχεία επικοινωνίας διαγράφηκαν.',
    lastModified: 'Τροποποιήθηκε', validUntil: 'Ισχύει έως', codeNoHealth: 'Ο κωδικός δεν περιέχει πληροφορίες υγείας.',
    deleteForm: 'Διαγραφή αυτής της φόρμας', deleteConfirm: 'Διαγραφή αυτής της φόρμας; Δεν αναιρείται.', deleted: 'Η φόρμα διαγράφηκε.',
    editAnswers: 'Αλλαγή απαντήσεων', claimedNotice: 'Το φαρμακείο παρέλαβε αυτή τη φόρμα. Για διόρθωση, επικοινωνήστε με το φαρμακείο.',
    addendumTitle: 'Προσθήκη σημείωσης με ημερομηνία', addendumHelp: 'Το κείμενο προστίθεται στη φόρμα που παρέλαβε το φαρμακείο.',
    addendumPlaceholder: 'Η σημείωσή σας', addendumAdd: 'Προσθήκη σημείωσης', addendumAdded: 'Η σημείωση προστέθηκε.', addendumFailed: 'Δεν ήταν δυνατή η προσθήκη.',
    addendaTitle: 'Προσθήκες με ημερομηνία', addendumPrefix: 'Προστέθηκε στις', newRequest: 'Νέο αίτημα', createNewCode: 'Νέος κωδικός',
    expiredNew: 'Ο κωδικός έληξε. Δημιουργήστε νέο κωδικό με τις απαντήσεις σας.', revokedNew: 'Ο κωδικός ακυρώθηκε.',
    claimedLocked: 'Το φαρμακείο παρέλαβε το αίτημα. Επικοινωνήστε μαζί του για διαγραφή.',
    archivedUnavailable: 'Οι απαντήσεις δεν είναι πλέον διαθέσιμες. Συμπληρώστε νέα φόρμα.',
  },
  it: {
    draftsTitle: 'Bozze su questo dispositivo', draftsNote: 'Salvate solo in questo browser. Spariscono se cancella i dati del browser.',
    sentTitle: 'Richieste inviate', sentNote: 'Disponibili in questo browser o con il link conservato.',
    nonSent: 'Non inviato', continueDraft: 'Continua', deleteDraft: 'Cancella la bozza', draftDeleted: 'Bozza cancellata.',
    emptyTwo: 'Nessuna richiesta per ora.', fillForm: 'Compila il modulo',
    savedContact: 'Recapiti salvati su questo dispositivo', clearContact: 'Cancella i miei recapiti salvati', contactCleared: 'Recapiti salvati cancellati.',
    lastModified: 'Modificato', validUntil: 'Valido fino al', codeNoHealth: 'Il codice non contiene informazioni sanitarie.',
    deleteForm: 'Cancella questo modulo', deleteConfirm: 'Cancellare questo modulo? Non è reversibile.', deleted: 'Modulo cancellato.',
    editAnswers: 'Modifica le mie risposte', claimedNotice: 'La farmacia ha ricevuto questo modulo. Per correggerlo, contatti la farmacia.',
    addendumTitle: 'Aggiungi una nota datata', addendumHelp: 'Il testo viene aggiunto al modulo ricevuto dalla farmacia.',
    addendumPlaceholder: 'La sua nota', addendumAdd: 'Aggiungi la nota', addendumAdded: 'Nota aggiunta.', addendumFailed: 'Impossibile aggiungere la nota.',
    addendaTitle: 'Aggiunte datate', addendumPrefix: 'Aggiunto il', newRequest: 'Crea una nuova richiesta', createNewCode: 'Crea un nuovo codice',
    expiredNew: 'Il codice è scaduto. Crei un nuovo codice con le sue risposte.', revokedNew: 'Il codice è stato annullato.',
    claimedLocked: 'La farmacia ha ricevuto la richiesta. La contatti per cancellarla.',
    archivedUnavailable: 'Le risposte non sono più disponibili. Compili un nuovo modulo.',
  },
  'zh-Hans': {
    draftsTitle: '此设备上的草稿', draftsNote: '仅保存在此浏览器中。清除浏览器数据后即消失。',
    sentTitle: '已发送的请求', sentNote: '可在此浏览器中或通过您保存的链接查看。',
    nonSent: '未发送', continueDraft: '继续', deleteDraft: '删除草稿', draftDeleted: '草稿已删除。',
    emptyTwo: '目前没有请求。', fillForm: '填写表格',
    savedContact: '已保存在此设备上的联系信息', clearContact: '清除已保存的联系信息', contactCleared: '已清除保存的联系信息。',
    lastModified: '修改于', validUntil: '有效期至', codeNoHealth: '您的代码不含任何健康信息。',
    deleteForm: '删除此表格', deleteConfirm: '删除此表格？此操作无法撤销。', deleted: '表格已删除。',
    editAnswers: '修改我的回答', claimedNotice: '药房已收到此表格。如需更正，请联系药房。',
    addendumTitle: '添加带日期的说明', addendumHelp: '此文本将添加到药房收到的表格中。',
    addendumPlaceholder: '您的说明', addendumAdd: '添加说明', addendumAdded: '说明已添加。', addendumFailed: '无法添加说明。',
    addendaTitle: '带日期的补充', addendumPrefix: '添加于', newRequest: '创建新请求', createNewCode: '创建新代码',
    expiredNew: '此代码已过期。请用您的回答创建新代码。', revokedNew: '此代码已取消。',
    claimedLocked: '药房已收到此请求。请联系药房删除。',
    archivedUnavailable: '您的回答已无法访问。请填写新表格。',
  },
  'zh-Hant': {
    draftsTitle: '此裝置上的草稿', draftsNote: '僅儲存在此瀏覽器中。清除瀏覽器資料後即消失。',
    sentTitle: '已傳送的請求', sentNote: '可在此瀏覽器中或透過您儲存的連結查看。',
    nonSent: '未傳送', continueDraft: '繼續', deleteDraft: '刪除草稿', draftDeleted: '草稿已刪除。',
    emptyTwo: '目前沒有請求。', fillForm: '填寫表格',
    savedContact: '已儲存在此裝置上的聯絡資訊', clearContact: '清除已儲存的聯絡資訊', contactCleared: '已清除儲存的聯絡資訊。',
    lastModified: '修改於', validUntil: '有效期至', codeNoHealth: '您的代碼不含任何健康資訊。',
    deleteForm: '刪除此表格', deleteConfirm: '刪除此表格？此操作無法復原。', deleted: '表格已刪除。',
    editAnswers: '修改我的回答', claimedNotice: '藥局已收到此表格。如需更正，請聯絡藥局。',
    addendumTitle: '新增附日期的說明', addendumHelp: '此文字將加入藥局收到的表格。',
    addendumPlaceholder: '您的說明', addendumAdd: '新增說明', addendumAdded: '說明已新增。', addendumFailed: '無法新增說明。',
    addendaTitle: '附日期的補充', addendumPrefix: '新增於', newRequest: '建立新請求', createNewCode: '建立新代碼',
    expiredNew: '此代碼已過期。請用您的回答建立新代碼。', revokedNew: '此代碼已取消。',
    claimedLocked: '藥局已收到此請求。請聯絡藥局刪除。',
    archivedUnavailable: '您的回答已無法存取。請填寫新表格。',
  },
};

const s4Extra = {
  fr: { newCodeConsent: 'J’accepte de créer un nouveau formulaire avec mes réponses. Un nouveau code remplacera l’ancien.' },
  en: { newCodeConsent: 'I agree to create a new form with my answers. A new code will replace the old one.' },
  vi: { newCodeConsent: 'Tôi đồng ý tạo biểu mẫu mới với câu trả lời của tôi. Mã mới sẽ thay thế mã cũ.' },
  es: { newCodeConsent: 'Acepto crear un nuevo formulario con mis respuestas. Un nuevo código reemplazará al anterior.' },
  el: { newCodeConsent: 'Συμφωνώ να δημιουργηθεί νέα φόρμα με τις απαντήσεις μου. Νέος κωδικός θα αντικαταστήσει τον παλιό.' },
  it: { newCodeConsent: 'Acconsento a creare un nuovo modulo con le mie risposte. Un nuovo codice sostituirà il precedente.' },
  'zh-Hans': { newCodeConsent: '我同意用我的回答创建新表格。新代码将替代旧代码。' },
  'zh-Hant': { newCodeConsent: '我同意用我的回答建立新表格。新代碼將取代舊代碼。' },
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
  return { ...Object.fromEntries(fields.map((field, index) => [field, values[index]])), ...(s4[locale] ?? s4.fr), ...(s4Extra[locale] ?? s4Extra.fr) };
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
