// Localized adaptive intake questions for the COU / hypertension / travel / general protocols.
// These structures mirror the question shapes emitted by ai-clinical.mjs`deterministicQuestions`
// (id, group, type, label, options, required, redFlagIf) and are consumed by ai-clinical.mjs and
// ai-workflow-assist.mjs. French is authored as the reference; the other seven locales are natively
// translated patient-facing wording that still requires qualified clinical review before production.

export const SUPPORTED_LOCALES = ['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant'];
export const SEVEN_DIMENSION_IDS = Object.freeze([
  'gen_onset', 'gen_location', 'gen_quality', 'gen_intensity',
  'gen_circumstances', 'gen_factors', 'gen_associated',
]);

export const LOCALE_LANGUAGE_NAMES = {
  fr: 'French (Québec)',
  en: 'English',
  vi: 'Vietnamese',
  es: 'Spanish',
  el: 'Greek',
  it: 'Italian',
  'zh-Hans': 'Simplified Chinese',
  'zh-Hant': 'Traditional Chinese',
};

export const YES_NO_UNKNOWN = {
  fr: [
    { value: 'yes', label: 'Oui' },
    { value: 'no', label: 'Non' },
    { value: 'unknown', label: 'Je ne sais pas' },
  ],
  en: [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
    { value: 'unknown', label: 'Not sure' },
  ],
  vi: [
    { value: 'yes', label: 'Có' },
    { value: 'no', label: 'Không' },
    { value: 'unknown', label: 'Không chắc' },
  ],
  es: [
    { value: 'yes', label: 'Sí' },
    { value: 'no', label: 'No' },
    { value: 'unknown', label: 'No sé' },
  ],
  el: [
    { value: 'yes', label: 'Ναι' },
    { value: 'no', label: 'Όχι' },
    { value: 'unknown', label: 'Δεν γνωρίζω' },
  ],
  it: [
    { value: 'yes', label: 'Sì' },
    { value: 'no', label: 'No' },
    { value: 'unknown', label: 'Non so' },
  ],
  'zh-Hans': [
    { value: 'yes', label: '是' },
    { value: 'no', label: '否' },
    { value: 'unknown', label: '不确定' },
  ],
  'zh-Hant': [
    { value: 'yes', label: '是' },
    { value: 'no', label: '否' },
    { value: 'unknown', label: '不確定' },
  ],
};

export const AI_DISCLAIMERS = {
  fr: 'Ces questions aident à préparer l’évaluation du pharmacien. Elles ne constituent pas un diagnostic et ne remplacent pas une consultation.',
  en: 'These questions help prepare the pharmacist’s evaluation. They do not constitute a diagnosis and do not replace a consultation.',
  vi: 'Những câu hỏi này giúp chuẩn bị cho việc đánh giá của dược sĩ. Chúng không phải là chẩn đoán và không thay thế một buổi tư vấn.',
  es: 'Estas preguntas ayudan a preparar la evaluación del farmacéutico. No constituyen un diagnóstico ni sustituyen una consulta.',
  el: 'Αυτές οι ερωτήσεις βοηθούν στην προετοιμασία της αξιολόγησης από τον φαρμακοποιό. Δεν αποτελούν διάγνωση και δεν αντικαθιστούν μια συμβουλευτική επίσκεψη.',
  it: 'Queste domande aiutano a preparare la valutazione del farmacista. Non costituiscono una diagnosi e non sostituiscono una consulenza.',
  'zh-Hans': '这些问题有助于为药剂师的评估做准备。它们不构成诊断，也不能替代就医咨询。',
  'zh-Hant': '這些問題有助於為藥師的評估做準備。它們不構成診斷，也不能取代就醫諮詢。',
};

const PROTOCOL_STRUCTURES = {
  cou: {
    questions: [
      { id: 'cou_delay', group: 'timeline', type: 'single', options: ['lt24', '24_72', '72_120', 'gt120', 'unknown'] },
      { id: 'cou_reason', group: 'context', type: 'single', options: ['no_method', 'condom', 'missed_pill', 'other'] },
      { id: 'cou_lmp', group: 'timeline', type: 'text', placeholder: true },
      { id: 'cou_pregnancy_test', group: 'red_flags', type: 'yesno', redFlagIf: 'yes' },
      { id: 'cou_other_episodes', group: 'context', type: 'yesno' },
      { id: 'cou_recent_hormones', group: 'context', type: 'yesno' },
      { id: 'cou_liver_meds', group: 'safety', type: 'yesno' },
      { id: 'cou_followup_contraception', group: 'followup', type: 'single', options: ['yes', 'no', 'unsure'] },
    ],
  },
  hypertension: {
    questions: [
      { id: 'bp_redflag', group: 'red_flags', type: 'yesno', redFlagIf: 'yes' },
      { id: 'bp_values', group: 'severity', type: 'text' },
      { id: 'bp_context', group: 'context', type: 'single', options: ['routine', 'elevated', 'headache_dizziness', 'refill'] },
      { id: 'bp_duration', group: 'timeline', type: 'text' },
      { id: 'bp_adherence', group: 'context', type: 'yesno' },
    ],
  },
  voyage: {
    questions: [
      { id: 'voy_destination', group: 'context', type: 'text', placeholder: true },
      { id: 'voy_departure', group: 'timeline', type: 'text', placeholder: true },
      { id: 'voy_style', group: 'context', type: 'multi', options: ['resort', 'urban', 'rural', 'altitude', 'cruise'] },
      { id: 'voy_vaccines', group: 'context', type: 'multi', options: ['hepa', 'hepb', 'typhoid', 'yellow_fever', 'tetanus', 'unknown'] },
      { id: 'voy_immuno', group: 'red_flags', type: 'yesno', redFlagIf: 'yes' },
      { id: 'voy_needs', group: 'tried', type: 'text' },
    ],
  },
  general: {
    questions: [
      { id: 'gen_redflag', group: 'red_flags', type: 'yesno', redFlagIf: 'yes' },
      { id: 'gen_onset', group: 'clinical', type: 'text' },
      { id: 'gen_location', group: 'clinical', type: 'text' },
      { id: 'gen_quality', group: 'clinical', type: 'text' },
      { id: 'gen_intensity', group: 'clinical', type: 'scale' },
      { id: 'gen_circumstances', group: 'clinical', type: 'text' },
      { id: 'gen_factors', group: 'clinical', type: 'text' },
      { id: 'gen_associated', group: 'context', type: 'text' },
      { id: 'gen_tried', group: 'tried', type: 'text' },
    ],
  },
  'nouveau-dossier': {
    questions: [
      { id: 'nd_conditions', group: 'context', type: 'text' },
      { id: 'nd_meds_current', group: 'context', type: 'text' },
      { id: 'nd_prev_pharmacy', group: 'context', type: 'text' },
      { id: 'nd_family_doctor', group: 'context', type: 'text' },
      { id: 'nd_adherence', group: 'context', type: 'single', options: ['easy', 'some_difficulty', 'pillbox'] },
      { id: 'nd_recent_hospital', group: 'red_flags', type: 'yesno', redFlagIf: 'yes' },
      { id: 'nd_delivery', group: 'followup', type: 'single', options: ['pickup', 'delivery', 'unsure'] },
      { id: 'nd_priority_question', group: 'followup', type: 'text' },
    ],
  },
};

const PROTOCOL_TEXT = {
  fr: {
    cou: {
      topicLabel: 'Contraception orale d’urgence (COU)',
      questions: {
        cou_delay: 'Quel est le délai depuis le rapport sexuel non protégé (ou l’échec contraceptif) ?',
        cou_reason: 'Quelle est la situation concernée ?',
        cou_lmp: 'Date du 1er jour des dernières menstruations normales et avez-vous un retard de règles ?',
        cou_pregnancy_test: 'Avez-vous fait récemment un test de grossesse et celui-ci était-il positif ?',
        cou_other_episodes: 'Y a-t-il eu d’autres rapports non protégés il y a plus de 120 h au cours du même cycle menstruel ?',
        cou_recent_hormones: 'Avez-vous pris une contraception hormonale ou un progestatif au cours des 5 à 7 derniers jours ?',
        cou_liver_meds: 'Prenez-vous des médicaments qui accélèrent l’élimination des hormones, comme des antiépileptiques, du millepertuis ou de la rifampine ?',
        cou_followup_contraception: 'Souhaitez-vous également discuter d’une contraception régulière ou d’un dépistage ITSS ?',
      },
      placeholders: {
        cou_lmp: 'ex. il y a 2 semaines, cycle régulier, aucun retard',
      },
      options: {
        cou_delay: {
          lt24: 'Moins de 24 h',
          '24_72': '24 à 72 h (1 à 3 jours)',
          '72_120': '72 à 120 h (3 à 5 jours)',
          gt120: 'Plus de 5 jours (> 120 h)',
          unknown: 'Je ne sais pas',
        },
        cou_reason: {
          no_method: 'Aucune contraception utilisée',
          condom: 'Condom brisé ou glissé',
          missed_pill: 'Oubli de pilule, timbre ou anneau',
          other: 'Autre méthode / échec',
        },
        cou_followup_contraception: {
          yes: 'Oui',
          no: 'Non',
          unsure: 'À discuter',
        },
      },
    },
    hypertension: {
      topicLabel: 'Tension artérielle / hypertension',
      questions: {
        bp_redflag: 'Avez-vous une douleur thoracique, un essoufflement, un mal de tête soudain et intense, une vision floue, ou une faiblesse ou un engourdissement soudain d’un côté ?',
        bp_values: 'Quelles sont vos récentes mesures de tension (systolique/diastolique) et à quel moment ont-elles été prises ?',
        bp_context: 'Qu’est-ce qui motive cette consultation aujourd’hui ?',
        bp_duration: 'Depuis quand ces tensions ont-elles été remarquées ?',
        bp_adherence: 'Prenez-vous actuellement votre médicament pour la tension comme prescrit, et avez-vous manqué des doses récemment ?',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: 'Suivi de routine',
          elevated: 'Mesures élevées récemment',
          headache_dizziness: 'Mal de tête ou étourdissements',
          refill: 'Renouvellement de médicament',
        },
      },
    },
    voyage: {
      topicLabel: 'Santé voyage',
      questions: {
        voy_destination: 'Quelles destinations visitez-vous (pays / régions) ?',
        voy_departure: 'Date de départ approximative et durée du séjour :',
        voy_style: 'Type d’hébergement ou d’activités prévues :',
        voy_vaccines: 'Vaccins déjà reçus par le passé (si connus) :',
        voy_immuno: 'Prenez-vous un médicament immunosuppresseur ou avez-vous eu une réaction grave après un vaccin récent ?',
        voy_needs: 'Préoccupations particulières (diarrhée du voyageur, paludisme, mal d’altitude, renouvellement) :',
      },
      placeholders: {
        voy_destination: 'ex. Mexique (Riviera Maya), Thaïlande…',
        voy_departure: 'ex. 15 janv., 2 semaines',
      },
      options: {
        voy_style: {
          resort: 'Tout-inclus / hôtel',
          urban: 'Séjour urbain',
          rural: 'Zone rurale / sac à dos',
          altitude: 'Haute altitude (> 2 500 m)',
          cruise: 'Croisière',
        },
        voy_vaccines: {
          hepa: 'Hépatite A',
          hepb: 'Hépatite B',
          typhoid: 'Typhoïde',
          yellow_fever: 'Fièvre jaune',
          tetanus: 'Tétanos récent (< 10 ans)',
          unknown: 'Ne sais pas',
        },
      },
    },
    general: {
      topicLabel: 'Évaluation clinique générale',
      questions: {
        gen_redflag: 'Avez-vous des signes graves ou soudains (douleur thoracique, essoufflement, confusion, faiblesse d’un côté, fièvre élevée) ?',
        gen_onset: 'Chronologie d’apparition : depuis quand avez-vous ces symptômes et comment évoluent-ils ?',
        gen_location: 'Localisation : à quel endroit précis se manifestent vos symptômes ?',
        gen_quality: 'Qualité : comment décrivez-vous vos symptômes (à quoi ressemblent-ils) ?',
        gen_intensity: 'Quantité / intensité : évaluez vos symptômes sur une échelle de 1 à 10 :',
        gen_circumstances: 'Circonstance d’apparition : à la suite de quoi ou comment sont-ils apparus ?',
        gen_factors: 'Éléments aggravants ou atténuants : qu’est-ce qui augmente ou soulage vos symptômes ?',
        gen_associated: 'Symptômes associés : avez-vous d’autres symptômes présents ou signaux d’alarme ?',
        gen_tried: 'Traitements déjà essayés (médicaments, mesures non pharmacologiques, durée et efficacité) :',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: 'Nouveau dossier — Collecte de données',
      questions: {
        nd_conditions: 'Avez-vous des problèmes de santé chroniques (hypertension, diabète, asthme, thyroïde, etc.) ?',
        nd_meds_current: 'Quels médicaments prenez-vous régulièrement (ordonnances, inhalateurs, injections) ?',
        nd_prev_pharmacy: 'Quel est le nom et la ville de votre pharmacie précédente (si un transfert de dossier est nécessaire) ?',
        nd_family_doctor: 'Quel est le nom de votre médecin de famille ou de votre clinique (s’il y a lieu) ?',
        nd_adherence: 'Comment préférez-vous organiser vos médicaments (flacons standard ou pilulier) ?',
        nd_recent_hospital: 'Avez-vous été hospitalisé ou avez-vous consulté à l’urgence au cours des 30 derniers jours, ou vos médicaments ont-ils changé récemment ?',
        nd_delivery: 'Préférez-vous ramasser vos médicaments en pharmacie ou les faire livrer ?',
        nd_priority_question: 'Avez-vous des questions précises ou des médicaments dont vous avez besoin aujourd’hui ?',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: 'Facile — je gère mes flacons',
          some_difficulty: 'Un peu de difficulté — j’aimerais simplifier',
          pillbox: 'Pilulier / dosette souhaité',
        },
        nd_delivery: {
          pickup: 'Ramassage en pharmacie',
          delivery: 'Livraison',
          unsure: 'Je ne sais pas encore',
        },
      },
    },
  },
  en: {
    cou: {
      topicLabel: 'Emergency Oral Contraception (ECP)',
      questions: {
        cou_delay: 'How long ago did the unprotected intercourse (or contraceptive failure) occur?',
        cou_reason: 'What happened?',
        cou_lmp: 'First day of your last normal period, and is your period currently late?',
        cou_pregnancy_test: 'Have you had a recent pregnancy test, and was it positive?',
        cou_other_episodes: 'Have there been other unprotected intercourse episodes more than 120 h ago during this same menstrual cycle?',
        cou_recent_hormones: 'Have you used hormonal contraception or a progestin in the past 5 to 7 days?',
        cou_liver_meds: 'Do you take medications that speed up hormone breakdown, such as anti-epileptics, St. John’s wort, or rifampin?',
        cou_followup_contraception: 'Would you also like to discuss regular contraception or STI screening?',
      },
      placeholders: {
        cou_lmp: 'e.g. 2 weeks ago, regular cycle, not late',
      },
      options: {
        cou_delay: {
          lt24: 'Less than 24 h',
          '24_72': '24 to 72 h (1 to 3 days)',
          '72_120': '72 to 120 h (3 to 5 days)',
          gt120: 'More than 5 days (> 120 h)',
          unknown: 'Not sure',
        },
        cou_reason: {
          no_method: 'No contraception used',
          condom: 'Broken or slipped condom',
          missed_pill: 'Missed pill, patch, or ring',
          other: 'Other method / failure',
        },
        cou_followup_contraception: {
          yes: 'Yes',
          no: 'No',
          unsure: 'Maybe / discuss',
        },
      },
    },
    hypertension: {
      topicLabel: 'Blood pressure / hypertension',
      questions: {
        bp_redflag: 'Do you have chest pain, shortness of breath, a sudden severe headache, blurred vision, or sudden weakness or numbness on one side?',
        bp_values: 'What are your recent blood pressure readings (systolic/diastolic), and when were they measured?',
        bp_context: 'What brings you in for this consultation today?',
        bp_duration: 'Since when have you noticed these blood pressure readings?',
        bp_adherence: 'Are you currently taking your blood pressure medication as prescribed, and have you missed any doses recently?',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: 'Routine follow-up',
          elevated: 'Recently elevated readings',
          headache_dizziness: 'Headache or dizziness',
          refill: 'Medication refill',
        },
      },
    },
    voyage: {
      topicLabel: 'Travel Health',
      questions: {
        voy_destination: 'Which destinations are you visiting (countries / regions)?',
        voy_departure: 'Approximate departure date and length of stay:',
        voy_style: 'Planned accommodation type or activities:',
        voy_vaccines: 'Previous travel vaccines already received (if known):',
        voy_immuno: 'Do you take an immunosuppressant medication, or have you had a severe reaction after a recent vaccine?',
        voy_needs: 'Specific concerns (traveler’s diarrhea, malaria, altitude sickness, refills):',
      },
      placeholders: {
        voy_destination: 'e.g. Mexico (Riviera Maya), Thailand…',
        voy_departure: 'e.g. Jan 15, 2 weeks',
      },
      options: {
        voy_style: {
          resort: 'Resort / hotel',
          urban: 'Urban travel',
          rural: 'Rural / backpacking',
          altitude: 'High altitude (> 2,500 m)',
          cruise: 'Cruise',
        },
        voy_vaccines: {
          hepa: 'Hepatitis A',
          hepb: 'Hepatitis B',
          typhoid: 'Typhoid',
          yellow_fever: 'Yellow fever',
          tetanus: 'Tetanus (< 10 yrs)',
          unknown: 'Not sure',
        },
      },
    },
    general: {
      topicLabel: 'General clinical assessment',
      questions: {
        gen_redflag: 'Do you have severe or sudden warning signs (chest pain, shortness of breath, confusion, one-sided weakness, high fever)?',
        gen_onset: 'Onset timeline: when did these symptoms start and how are they changing?',
        gen_location: 'Location: where exactly do your symptoms appear?',
        gen_quality: 'Quality: how would you describe your symptoms or what do they feel like?',
        gen_intensity: 'Quantity / severity: rate your symptom intensity on a 1 to 10 scale:',
        gen_circumstances: 'Onset circumstances: how did your symptoms start or what triggered them?',
        gen_factors: 'Aggravating or relieving factors: what makes your symptoms worse or better?',
        gen_associated: 'Associated symptoms: do you have any other symptoms or warning signs?',
        gen_tried: 'Treatments already tried (medications, non-drug measures, duration, and relief):',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: 'New patient file — Data collection',
      questions: {
        nd_conditions: 'Do you have any chronic medical conditions (hypertension, diabetes, asthma, thyroid, etc.)?',
        nd_meds_current: 'Which medications do you take regularly (prescriptions, inhalers, injections)?',
        nd_prev_pharmacy: 'Previous pharmacy name and city (if a file transfer is needed):',
        nd_family_doctor: 'Family physician or clinic name (if any):',
        nd_adherence: 'How would you prefer to organize your medications (standard vials or pill organizer)?',
        nd_recent_hospital: 'Have you been hospitalized or visited the ER in the past 30 days, or have your medications changed recently?',
        nd_delivery: 'Would you prefer to pick up your medications at the pharmacy or have them delivered?',
        nd_priority_question: 'Do you have specific questions or medications you need today?',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: 'Easy — I manage my vials',
          some_difficulty: 'Some difficulty — I would like to simplify',
          pillbox: 'Pill organizer / blister pack preferred',
        },
        nd_delivery: {
          pickup: 'Pickup at the pharmacy',
          delivery: 'Delivery',
          unsure: 'Not sure yet',
        },
      },
    },
  },
  vi: {
    cou: {
      topicLabel: 'Thuốc tránh thai khẩn cấp dạng uống (COU)',
      questions: {
        cou_delay: 'Đã bao lâu kể từ khi quan hệ tình dục không được bảo vệ (hoặc phương pháp tránh thai thất bại)?',
        cou_reason: 'Tình huống đã xảy ra là gì?',
        cou_lmp: 'Ngày đầu tiên của kỳ kinh bình thường gần nhất và hiện tại bạn có bị trễ kinh không?',
        cou_pregnancy_test: 'Gần đây bạn có làm xét nghiệm thai và kết quả có dương tính không?',
        cou_other_episodes: 'Trong cùng chu kỳ kinh này, có lần quan hệ không được bảo vệ nào khác cách đây hơn 120 giờ không?',
        cou_recent_hormones: 'Bạn có sử dụng thuốc tránh thai nội tiết hoặc progestin trong 5 đến 7 ngày qua không?',
        cou_liver_meds: 'Bạn có dùng thuốc làm tăng chuyển hóa hormone như thuốc chống động kinh, cỏ thánh John hoặc rifampin không?',
        cou_followup_contraception: 'Bạn có muốn thảo luận thêm về biện pháp tránh thai thường xuyên hoặc xét nghiệm bệnh lây truyền qua đường tình dục không?',
      },
      placeholders: {
        cou_lmp: 'ví dụ: cách đây 2 tuần, chu kỳ đều, không trễ',
      },
      options: {
        cou_delay: {
          lt24: 'Dưới 24 giờ',
          '24_72': '24 đến 72 giờ (1 đến 3 ngày)',
          '72_120': '72 đến 120 giờ (3 đến 5 ngày)',
          gt120: 'Hơn 5 ngày (> 120 giờ)',
          unknown: 'Không chắc',
        },
        cou_reason: {
          no_method: 'Không sử dụng biện pháp tránh thai nào',
          condom: 'Bao cao su bị rách hoặc tuột',
          missed_pill: 'Quên uống thuốc, miếng dán hoặc vòng tránh thai',
          other: 'Phương pháp khác / thất bại',
        },
        cou_followup_contraception: {
          yes: 'Có',
          no: 'Không',
          unsure: 'Cần trao đổi thêm',
        },
      },
    },
    hypertension: {
      topicLabel: 'Huyết áp / tăng huyết áp',
      questions: {
        bp_redflag: 'Bạn có đau ngực, khó thở, đau đầu dữ dội đột ngột, nhìn mờ, hoặc yếu hay tê đột ngột một bên người không?',
        bp_values: 'Các chỉ số huyết áp gần đây của bạn (tâm thu/tâm trương) là bao nhiêu và được đo khi nào?',
        bp_context: 'Hôm nay điều gì khiến bạn đến tham vấn?',
        bp_duration: 'Bạn nhận thấy các chỉ số huyết áp này từ khi nào?',
        bp_adherence: 'Hiện bạn có dùng thuốc huyết áp đúng như chỉ định không, và gần đây có bỏ liều nào không?',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: 'Theo dõi định kỳ',
          elevated: 'Gần đây chỉ số cao',
          headache_dizziness: 'Đau đầu hoặc chóng mặt',
          refill: 'Cấp lại thuốc',
        },
      },
    },
    voyage: {
      topicLabel: 'Sức khỏe du lịch',
      questions: {
        voy_destination: 'Bạn sẽ đến những điểm đến nào (quốc gia / khu vực)?',
        voy_departure: 'Ngày khởi hành dự kiến và thời gian lưu trú:',
        voy_style: 'Loại chỗ ở hoặc hoạt động dự kiến:',
        voy_vaccines: 'Các vắc-xin du lịch đã tiêm trước đây (nếu biết):',
        voy_immuno: 'Bạn có dùng thuốc ức chế miễn dịch hoặc đã từng có phản ứng nặng sau khi tiêm vắc-xin gần đây không?',
        voy_needs: 'Những mối quan tâm cụ thể (tiêu chảy của người du lịch, sốt rét, say độ cao, cấp lại thuốc):',
      },
      placeholders: {
        voy_destination: 'ví dụ: Mexico (Riviera Maya), Thái Lan…',
        voy_departure: 'ví dụ: 15 tháng 1, 2 tuần',
      },
      options: {
        voy_style: {
          resort: 'Khu nghỉ dưỡng / khách sạn',
          urban: 'Du lịch thành thị',
          rural: 'Vùng nông thôn / du lịch bụi',
          altitude: 'Độ cao lớn (> 2.500 m)',
          cruise: 'Du thuyền',
        },
        voy_vaccines: {
          hepa: 'Viêm gan A',
          hepb: 'Viêm gan B',
          typhoid: 'Thương hàn',
          yellow_fever: 'Sốt vàng',
          tetanus: 'Uốn ván gần đây (< 10 năm)',
          unknown: 'Không chắc',
        },
      },
    },
    general: {
      topicLabel: 'Đánh giá lâm sàng tổng quát',
      questions: {
        gen_redflag: 'Bạn có dấu hiệu nặng hoặc đột ngột không (đau ngực, khó thở, lú lẫn, yếu một bên người, sốt cao)?',
        gen_onset: 'Thời gian khởi phát: các triệu chứng này bắt đầu từ khi nào và diễn biến ra sao?',
        gen_location: 'Vị trí: các triệu chứng xuất hiện chính xác ở đâu?',
        gen_quality: 'Tính chất: bạn mô tả các triệu chứng như thế nào?',
        gen_intensity: 'Mức độ (thang điểm 1 đến 10): cường độ triệu chứng hiện tại:',
        gen_circumstances: 'Hoàn cảnh khởi phát: triệu chứng xuất hiện sau sự việc gì hoặc bắt đầu như thế nào?',
        gen_factors: 'Yếu tố làm tăng hoặc giảm: điều gì khiến triệu chứng nặng hơn hoặc đỡ hơn?',
        gen_associated: 'Triệu chứng đi kèm: bạn có triệu chứng nào khác hay dấu hiệu báo động không?',
        gen_tried: 'Những cách đã thử (thuốc hoặc biện pháp khác, thời gian dùng và hiệu quả):',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: 'Hồ sơ mới — Thu thập dữ liệu',
      questions: {
        nd_conditions: 'Bạn có bệnh mạn tính nào không (tăng huyết áp, tiểu đường, hen suyễn, tuyến giáp, v.v.)?',
        nd_meds_current: 'Bạn thường xuyên dùng những thuốc nào (thuốc kê đơn, thuốc hít, thuốc tiêm)?',
        nd_prev_pharmacy: 'Tên và thành phố của nhà thuốc trước đây (nếu cần chuyển hồ sơ):',
        nd_family_doctor: 'Tên bác sĩ gia đình hoặc phòng khám (nếu có):',
        nd_adherence: 'Bạn muốn sắp xếp thuốc như thế nào (lọ thuốc tiêu chuẩn hay hộp chia thuốc)?',
        nd_recent_hospital: 'Bạn có nhập viện hoặc đến phòng cấp cứu trong 30 ngày qua, hoặc thuốc của bạn có thay đổi gần đây không?',
        nd_delivery: 'Bạn muốn nhận thuốc tại nhà thuốc hay được giao tận nơi?',
        nd_priority_question: 'Bạn có câu hỏi cụ thể hoặc loại thuốc nào cần hôm nay không?',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: 'Dễ dàng — tôi tự quản lý lọ thuốc',
          some_difficulty: 'Hơi khó khăn — tôi muốn đơn giản hóa',
          pillbox: 'Muốn dùng hộp chia thuốc',
        },
        nd_delivery: {
          pickup: 'Nhận tại nhà thuốc',
          delivery: 'Giao tận nơi',
          unsure: 'Chưa chắc',
        },
      },
    },
  },
  es: {
    cou: {
      topicLabel: 'Anticoncepción oral de emergencia (AOE)',
      questions: {
        cou_delay: '¿Cuánto tiempo ha pasado desde la relación sexual sin protección (o el fallo del método anticonceptivo)?',
        cou_reason: '¿Qué situación se produjo?',
        cou_lmp: '¿Primer día de su última menstruación normal y tiene actualmente un retraso menstrual?',
        cou_pregnancy_test: '¿Se ha hecho recientemente una prueba de embarazo y el resultado fue positivo?',
        cou_other_episodes: '¿Ha habido otras relaciones sin protección hace más de 120 h dentro de este mismo ciclo menstrual?',
        cou_recent_hormones: '¿Ha usado anticoncepción hormonal o un progestágeno en los últimos 5 a 7 días?',
        cou_liver_meds: '¿Toma medicamentos que aceleran la eliminación de las hormonas, como antiepilépticos, hierba de San Juan o rifampicina?',
        cou_followup_contraception: '¿Desea también hablar de anticoncepción habitual o de pruebas de ITS?',
      },
      placeholders: {
        cou_lmp: 'p. ej., hace 2 semanas, ciclo regular, sin retraso',
      },
      options: {
        cou_delay: {
          lt24: 'Menos de 24 h',
          '24_72': '24 a 72 h (1 a 3 días)',
          '72_120': '72 a 120 h (3 a 5 días)',
          gt120: 'Más de 5 días (> 120 h)',
          unknown: 'No sé',
        },
        cou_reason: {
          no_method: 'No se utilizó ningún anticonceptivo',
          condom: 'Preservativo roto o deslizado',
          missed_pill: 'Olvido de píldora, parche o anillo',
          other: 'Otro método / fallo',
        },
        cou_followup_contraception: {
          yes: 'Sí',
          no: 'No',
          unsure: 'Quizás / para comentar',
        },
      },
    },
    hypertension: {
      topicLabel: 'Presión arterial / hipertensión',
      questions: {
        bp_redflag: '¿Tiene dolor en el pecho, falta de aire, un dolor de cabeza súbito e intenso, visión borrosa, o debilidad o entumecimiento súbito en un lado?',
        bp_values: '¿Cuáles son sus mediciones recientes de presión arterial (sistólica/diastólica) y cuándo se las tomaron?',
        bp_context: '¿Qué motivo tiene esta consulta hoy?',
        bp_duration: '¿Desde cuándo ha notado estas mediciones de presión?',
        bp_adherence: '¿Está tomando actualmente su medicamento para la presión según lo indicado y ha olvidado alguna dosis recientemente?',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: 'Seguimiento de rutina',
          elevated: 'Mediciones elevadas recientes',
          headache_dizziness: 'Dolor de cabeza o mareos',
          refill: 'Renovación de medicamento',
        },
      },
    },
    voyage: {
      topicLabel: 'Salud del viajero',
      questions: {
        voy_destination: '¿Qué destinos visitará (países / regiones)?',
        voy_departure: 'Fecha aproximada de salida y duración de la estancia:',
        voy_style: 'Tipo de alojamiento o actividades previstas:',
        voy_vaccines: 'Vacunas de viaje recibidas anteriormente (si las conoce):',
        voy_immuno: '¿Toma algún medicamento inmunosupresor o ha tenido una reacción grave después de una vacuna reciente?',
        voy_needs: 'Preocupaciones específicas (diarrea del viajero, malaria, mal de altura, renovación):',
      },
      placeholders: {
        voy_destination: 'p. ej., México (Riviera Maya), Tailandia…',
        voy_departure: 'p. ej., 15 de enero, 2 semanas',
      },
      options: {
        voy_style: {
          resort: 'Todo incluido / hotel',
          urban: 'Viaje urbano',
          rural: 'Zona rural / mochilero',
          altitude: 'Gran altitud (> 2.500 m)',
          cruise: 'Crucero',
        },
        voy_vaccines: {
          hepa: 'Hepatitis A',
          hepb: 'Hepatitis B',
          typhoid: 'Tifoidea',
          yellow_fever: 'Fiebre amarilla',
          tetanus: 'Tétanos reciente (< 10 años)',
          unknown: 'No sé',
        },
      },
    },
    general: {
      topicLabel: 'Evaluación clínica general',
      questions: {
        gen_redflag: '¿Tiene signos graves o súbitos (dolor en el pecho, falta de aire, confusión, debilidad en un lado, fiebre alta)?',
        gen_onset: 'Cronología de aparición: ¿desde cuándo tiene estos síntomas y cómo evolucionan?',
        gen_location: 'Localización: ¿en qué lugar exacto se manifiestan sus síntomas?',
        gen_quality: 'Calidad: ¿cómo describiría sus síntomas o a qué se parecen?',
        gen_intensity: 'Cantidad / intensidad: califique sus síntomas en una escala de 1 a 10:',
        gen_circumstances: 'Circunstancia de aparición: ¿tras qué situación o cómo aparecieron sus síntomas?',
        gen_factors: 'Factores que agravan o alivian: ¿qué empeora o mejora sus síntomas?',
        gen_associated: 'Síntomas asociados: ¿presenta otros síntomas o señales de alarma?',
        gen_tried: 'Tratamientos probados (medicamentos, medidas no farmacológicas, duración y tolerancia):',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: 'Expediente nuevo — Recolección de datos',
      questions: {
        nd_conditions: '¿Tiene alguna enfermedad crónica (hipertensión, diabetes, asma, tiroides, etc.)?',
        nd_meds_current: '¿Qué medicamentos toma de forma habitual (recetas, inhaladores, inyecciones)?',
        nd_prev_pharmacy: 'Nombre y ciudad de su farmacia anterior (si se necesita transferir el expediente):',
        nd_family_doctor: 'Nombre de su médico de familia o clínica (si corresponde):',
        nd_adherence: '¿Cómo prefiere organizar sus medicamentos (frascos estándar o pastillero)?',
        nd_recent_hospital: '¿Ha estado hospitalizado o ha acudido a urgencias en los últimos 30 días, o han cambiado sus medicamentos recientemente?',
        nd_delivery: '¿Prefiere recoger sus medicamentos en la farmacia o recibirlos a domicilio?',
        nd_priority_question: '¿Tiene preguntas concretas o medicamentos que necesite hoy?',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: 'Fácil — manejo mis frascos',
          some_difficulty: 'Algo de dificultad — quisiera simplificar',
          pillbox: 'Prefiero pastillero',
        },
        nd_delivery: {
          pickup: 'Recoger en la farmacia',
          delivery: 'Entrega a domicilio',
          unsure: 'No estoy seguro',
        },
      },
    },
  },
  el: {
    cou: {
      topicLabel: 'Επείγουσα αντισύλληψη από το στόμα (COU)',
      questions: {
        cou_delay: 'Πόσος χρόνος έχει περάσει από την ανεπιφύλακτη σεξουαλική επαφή (ή την αποτυχία της αντισύλληψης);',
        cou_reason: 'Ποια ήταν η κατάσταση;',
        cou_lmp: 'Ποια ήταν η πρώτη ημέρα της τελευταίας φυσιολογικής περιόδου και έχετε τώρα καθυστέρηση;',
        cou_pregnancy_test: 'Έχετε κάνει πρόσφατα τεστ εγκυμοσύνης και ήταν θετικό;',
        cou_other_episodes: 'Υπήρξαν άλλες ανεπιφύλακτες επαφές πριν από περισσότερες από 120 ώρες στον ίδιο έμμηνο κύκλο;',
        cou_recent_hormones: 'Έχετε χρησιμοποιήσει ορμονική αντισύλληψη ή προγεστίνη τις τελευταίες 5 έως 7 ημέρες;',
        cou_liver_meds: 'Παίρνετε φάρμακα που επιταχύνουν τον μεταβολισμό των ορμονών, όπως αντιεπιληπτικά, βαλσαμόχορτο ή ριφαμπικίνη;',
        cou_followup_contraception: 'Θα θέλατε επίσης να συζητήσετε για τακτική αντισύλληψη ή εξέταση για σεξουαλικά μεταδιδόμενα νοσήματα;',
      },
      placeholders: {
        cou_lmp: 'π.χ. πριν από 2 εβδομάδες, τακτικός κύκλος, χωρίς καθυστέρηση',
      },
      options: {
        cou_delay: {
          lt24: 'Λιγότερο από 24 ώρες',
          '24_72': '24 έως 72 ώρες (1 έως 3 ημέρες)',
          '72_120': '72 έως 120 ώρες (3 έως 5 ημέρες)',
          gt120: 'Περισσότερο από 5 ημέρες (> 120 ώρες)',
          unknown: 'Δεν γνωρίζω',
        },
        cou_reason: {
          no_method: 'Δεν χρησιμοποιήθηκε αντισύλληψη',
          condom: 'Σπασμένο ή γλιστρημένο προφυλακτικό',
          missed_pill: 'Ξεχάσατε χάπι, έμπλαστρο ή δακτύλιο',
          other: 'Άλλη μέθοδος / αποτυχία',
        },
        cou_followup_contraception: {
          yes: 'Ναι',
          no: 'Όχι',
          unsure: 'Ίσως / προς συζήτηση',
        },
      },
    },
    hypertension: {
      topicLabel: 'Αρτηριακή πίεση / υπέρταση',
      questions: {
        bp_redflag: 'Έχετε πόνο στο στήθος, δύσπνοια, ξαφνικό έντονο πονοκέφαλο, θολή όραση ή ξαφνική αδυναμία ή μούδιασμα στη μία πλευρά;',
        bp_values: 'Ποιες είναι οι πρόσφατες μετρήσεις της αρτηριακής σας πίεσης (συστολική/διαστολική) και πότε μετρήθηκαν;',
        bp_context: 'Τι σας φέρνει σήμερα σε αυτή τη συμβουλευτική επίσκεψη;',
        bp_duration: 'Από πότε παρατηρείτε αυτές τις μετρήσεις πίεσης;',
        bp_adherence: 'Παίρνετε αυτή τη στιγμή το φάρμακο για την πίεση όπως έχει συνταγογραφηθεί και έχετε χάσει πρόσφατα κάποιες δόσεις;',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: 'Τακτική παρακολούθηση',
          elevated: 'Πρόσφατα αυξημένες μετρήσεις',
          headache_dizziness: 'Πονοκέφαλος ή ζάλη',
          refill: 'Ανανέωση φαρμάκου',
        },
      },
    },
    voyage: {
      topicLabel: 'Ταξιδιωτική υγεία',
      questions: {
        voy_destination: 'Ποιους προορισμούς επισκέπτεστε (χώρες / περιοχές);',
        voy_departure: 'Κατά προσέγγιση ημερομηνία αναχώρησης και διάρκεια παραμονής:',
        voy_style: 'Τύπος διαμονής ή προγραμματισμένες δραστηριότητες:',
        voy_vaccines: 'Εμβόλια ταξιδιού που έχετε ήδη κάνει (αν γνωρίζετε):',
        voy_immuno: 'Παίρνετε ανοσοκατασταλτικό φάρμακο ή είχατε σοβαρή αντίδραση μετά από πρόσφατο εμβόλιο;',
        voy_needs: 'Ειδικές ανησυχίες (διάρροια ταξιδιώτη, ελονοσία, ασθένεια του υψομέτρου, ανανέωση):',
      },
      placeholders: {
        voy_destination: 'π.χ. Μεξικό (Ριβιέρα Μάγια), Ταϊλάνδη…',
        voy_departure: 'π.χ. 15 Ιαν., 2 εβδομάδες',
      },
      options: {
        voy_style: {
          resort: 'All-inclusive / ξενοδοχείο',
          urban: 'Αστική διαμονή',
          rural: 'Αγροτική περιοχή / πεζοπορία',
          altitude: 'Μεγάλο υψόμετρο (> 2.500 m)',
          cruise: 'Κρουαζιέρα',
        },
        voy_vaccines: {
          hepa: 'Ηπατίτιδα A',
          hepb: 'Ηπατίτιδα B',
          typhoid: 'Τυφοειδής πυρετός',
          yellow_fever: 'Κίτρινος πυρετός',
          tetanus: 'Πρόσφατος τέτανος (< 10 έτη)',
          unknown: 'Δεν γνωρίζω',
        },
      },
    },
    general: {
      topicLabel: 'Γενική κλινική αξιολόγηση',
      questions: {
        gen_redflag: 'Έχετε σοβαρά ή ξαφνικά προειδοποιητικά σημεία (πόνο στο στήθος, δύσπνοια, σύγχυση, αδυναμία στη μία πλευρά, υψηλό πυρετό);',
        gen_onset: 'Χρονολογία εμφάνισης: από πότε έχετε αυτά τα συμπτώματα και πώς εξελίσσονται;',
        gen_location: 'Εντόπιση: σε ποιο ακριβώς σημείο εμφανίζονται τα συμπτώματά σας;',
        gen_quality: 'Ποιότητα: πώς περιγράφετε τα συμπτώματά σας και με τι μοιάζουν;',
        gen_intensity: 'Ποσότητα / ένταση: βαθμολογήστε τα συμπτώματα σε κλίμακα 1 έως 10:',
        gen_circumstances: 'Συνθήκες εμφάνισης: έπειτα από τι ή πώς ξεκίνησαν τα συμπτώματά σας;',
        gen_factors: 'Επιβαρυντικοί ή ανακουφιστικοί παράγοντες: τι επιδεινώνει ή βελτιώνει τα συμπτώματά σας;',
        gen_associated: 'Συνοδά συμπτώματα: έχετε άλλα συμπτώματα ή προειδοποιητικά σημεία;',
        gen_tried: 'Θεραπείες που δοκιμάστηκαν (φάρμακα ή μη φαρμακευτικά μέτρα, διάρκεια και αποτέλεσμα):',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: 'Νέος φάκελος — Συλλογή δεδομένων',
      questions: {
        nd_conditions: 'Έχετε χρόνια ιατρικά προβλήματα (υπέρταση, διαβήτης, άσθμα, θυρεοειδής κ.λπ.);',
        nd_meds_current: 'Ποια φάρμακα παίρνετε τακτικά (συνταγές, εισπνεόμενα, ενέσεις);',
        nd_prev_pharmacy: 'Όνομα και πόλη του προηγούμενου φαρμακείου σας (αν χρειάζεται μεταφορά φακέλου):',
        nd_family_doctor: 'Όνομα οικογενειακού γιατρού ή κλινικής (αν υπάρχει):',
        nd_adherence: 'Πώς προτιμάτε να οργανώνετε τα φάρμακά σας (τυπικά φιαλίδια ή θήκη χαπιών);',
        nd_recent_hospital: 'Νοσηλευτήκατε ή επισκεφθήκατε τα επείγοντα τους τελευταίους 30 ημέρες, ή άλλαξαν πρόσφατα τα φάρμακά σας;',
        nd_delivery: 'Προτιμάτε να παραλαμβάνετε τα φάρμακα από το φαρμακείο ή να σας παραδίδονται;',
        nd_priority_question: 'Έχετε συγκεκριμένες ερωτήσεις ή φάρμακα που χρειάζεστε σήμερα;',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: 'Εύκολο — διαχειρίζομαι μόνος/η τα φιαλίδια',
          some_difficulty: 'Κάποια δυσκολία — θα ήθελα απλοποίηση',
          pillbox: 'Προτιμώ θήκη χαπιών',
        },
        nd_delivery: {
          pickup: 'Παραλαβή από το φαρμακείο',
          delivery: 'Παράδοση',
          unsure: 'Δεν είμαι σίγουρος/η',
        },
      },
    },
  },
  it: {
    cou: {
      topicLabel: 'Contraccezione orale d’emergenza (COE)',
      questions: {
        cou_delay: 'Quanto tempo è passato dal rapporto sessuale non protetto (o dal fallimento del metodo contraccettivo)?',
        cou_reason: 'Qual è stata la situazione?',
        cou_lmp: 'Primo giorno dell’ultima mestruazione normale e ha attualmente un ritardo del ciclo?',
        cou_pregnancy_test: 'Ha fatto recentemente un test di gravidanza ed è risultato positivo?',
        cou_other_episodes: 'Ci sono stati altri rapporti non protetti più di 120 ore fa nello stesso ciclo mestruale?',
        cou_recent_hormones: 'Ha usato una contraccezione ormonale o un progestinico negli ultimi 5–7 giorni?',
        cou_liver_meds: 'Assume farmaci che accelerano l’eliminazione degli ormoni, come antiepilettici, iperico o rifampicina?',
        cou_followup_contraception: 'Desidera anche parlare di contraccezione abituale o di screening per le MST?',
      },
      placeholders: {
        cou_lmp: 'es. 2 settimane fa, ciclo regolare, nessun ritardo',
      },
      options: {
        cou_delay: {
          lt24: 'Meno di 24 ore',
          '24_72': 'Da 24 a 72 ore (1–3 giorni)',
          '72_120': 'Da 72 a 120 ore (3–5 giorni)',
          gt120: 'Più di 5 giorni (> 120 ore)',
          unknown: 'Non so',
        },
        cou_reason: {
          no_method: 'Nessun metodo contraccettivo utilizzato',
          condom: 'Preservativo rotto o sfilato',
          missed_pill: 'Pillola, cerotto o anello dimenticati',
          other: 'Altro metodo / fallimento',
        },
        cou_followup_contraception: {
          yes: 'Sì',
          no: 'No',
          unsure: 'Forse / da discutere',
        },
      },
    },
    hypertension: {
      topicLabel: 'Pressione arteriosa / ipertensione',
      questions: {
        bp_redflag: 'Ha dolore al petto, mancanza di respiro, un forte mal di testa improvviso, visione offuscata, o improvvisa debolezza o intorpidimento a un lato?',
        bp_values: 'Quali sono le sue recenti misurazioni della pressione (sistolica/diastolica) e quando sono state rilevate?',
        bp_context: 'Qual è il motivo di questa consulenza oggi?',
        bp_duration: 'Da quando ha notato queste misurazioni della pressione?',
        bp_adherence: 'Sta attualmente assumendo il farmaco per la pressione come prescritto e ha saltato qualche dose di recente?',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: 'Controllo di routine',
          elevated: 'Misurazioni recentemente elevate',
          headache_dizziness: 'Mal di testa o capogiri',
          refill: 'Rinnovo del farmaco',
        },
      },
    },
    voyage: {
      topicLabel: 'Salute in viaggio',
      questions: {
        voy_destination: 'Quali destinazioni visiterà (paesi / regioni)?',
        voy_departure: 'Data di partenza approssimativa e durata del soggiorno:',
        voy_style: 'Tipo di alloggio o attività previste:',
        voy_vaccines: 'Vaccini da viaggio già ricevuti (se noti):',
        voy_immuno: 'Assume un farmaco immunosoppressore o ha avuto una reazione grave dopo un vaccino recente?',
        voy_needs: 'Preoccupazioni specifiche (diarrea del viaggiatore, malaria, mal di montagna, rinnovi):',
      },
      placeholders: {
        voy_destination: 'es. Messico (Riviera Maya), Thailandia…',
        voy_departure: 'es. 15 gen., 2 settimane',
      },
      options: {
        voy_style: {
          resort: 'Tutto incluso / hotel',
          urban: 'Viaggio urbano',
          rural: 'Zona rurale / zaino in spalla',
          altitude: 'Grande altitudine (> 2.500 m)',
          cruise: 'Crociera',
        },
        voy_vaccines: {
          hepa: 'Epatite A',
          hepb: 'Epatite B',
          typhoid: 'Tifo',
          yellow_fever: 'Febbre gialla',
          tetanus: 'Tetano recente (< 10 anni)',
          unknown: 'Non so',
        },
      },
    },
    general: {
      topicLabel: 'Valutazione clinica generale',
      questions: {
        gen_redflag: 'Ha segni gravi o improvvisi (dolore al petto, mancanza di respiro, confusione, debolezza a un lato, febbre alta)?',
        gen_onset: 'Cronologia di comparsa: da quanto tempo ha questi sintomi e come stanno evolvendo?',
        gen_location: 'Localizzazione: in quale punto preciso si manifestano i sintomi?',
        gen_quality: 'Qualità: come descriverebbe i sintomi o a cosa assomigliano?',
        gen_intensity: 'Quantità / intensità: valuti i sintomi su una scala da 1 a 10:',
        gen_circumstances: 'Circostanze di comparsa: in seguito a cosa o come sono iniziati i sintomi?',
        gen_factors: 'Fattori aggravanti o allevianti: cosa peggiora o migliora i sintomi?',
        gen_associated: 'Sintomi associati: ha altri sintomi o segnali d’allarme?',
        gen_tried: 'Trattamenti già provati (farmaci, rimedi non farmacologici, durata ed efficacia):',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: 'Nuova scheda — Raccolta dati',
      questions: {
        nd_conditions: 'Ha malattie croniche (ipertensione, diabete, asma, tiroide, ecc.)?',
        nd_meds_current: 'Quali farmaci assume regolarmente (ricette, inalatori, iniezioni)?',
        nd_prev_pharmacy: 'Nome e città della farmacia precedente (se serve il trasferimento della scheda):',
        nd_family_doctor: 'Nome del medico di famiglia o dell’ambulatorio (se presente):',
        nd_adherence: 'Come preferisce organizzare i farmaci (flaconi standard o portapillole)?',
        nd_recent_hospital: 'È stato ricoverato o è andato al pronto soccorso negli ultimi 30 giorni, o i suoi farmaci sono cambiati di recente?',
        nd_delivery: 'Preferisce ritirare i farmaci in farmacia o riceverli a domicilio?',
        nd_priority_question: 'Ha domande specifiche o farmaci di cui ha bisogno oggi?',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: 'Facile — gestisco i flaconi',
          some_difficulty: 'Qualche difficoltà — vorrei semplificare',
          pillbox: 'Preferisco il portapillole',
        },
        nd_delivery: {
          pickup: 'Ritiro in farmacia',
          delivery: 'Consegna a domicilio',
          unsure: 'Non sono sicuro',
        },
      },
    },
  },
  'zh-Hans': {
    cou: {
      topicLabel: '紧急口服避孕（COU）',
      questions: {
        cou_delay: '距离无保护性行为（或避孕失败）发生已过去多久？',
        cou_reason: '具体情况是什么？',
        cou_lmp: '您最近一次正常月经的第一天是哪天？目前月经是否推迟？',
        cou_pregnancy_test: '您最近是否做过妊娠检测，结果是否为阳性？',
        cou_other_episodes: '在同一月经周期内，是否还有超过120小时前的其他无保护性行为？',
        cou_recent_hormones: '过去5至7天内，您是否使用过激素避孕或孕激素？',
        cou_liver_meds: '您是否服用会加快激素代谢的药物，例如抗癫痫药、圣约翰草或利福平？',
        cou_followup_contraception: '您是否也希望讨论常规避孕或性传播感染筛查？',
      },
      placeholders: {
        cou_lmp: '例如：2周前，周期规律，未推迟',
      },
      options: {
        cou_delay: {
          lt24: '少于24小时',
          '24_72': '24至72小时（1至3天）',
          '72_120': '72至120小时（3至5天）',
          gt120: '超过5天（> 120小时）',
          unknown: '不确定',
        },
        cou_reason: {
          no_method: '未使用任何避孕措施',
          condom: '避孕套破裂或滑脱',
          missed_pill: '漏服避孕药、贴片或阴道环',
          other: '其他方法／失败',
        },
        cou_followup_contraception: {
          yes: '是',
          no: '否',
          unsure: '也许／需要讨论',
        },
      },
    },
    hypertension: {
      topicLabel: '血压／高血压',
      questions: {
        bp_redflag: '您是否有胸痛、呼吸困难、突发剧烈头痛、视力模糊，或突然出现一侧无力或麻木？',
        bp_values: '您最近的血压读数（收缩压／舒张压）是多少？是在什么时候测量的？',
        bp_context: '您今天前来咨询的主要原因是什么？',
        bp_duration: '您从什么时候开始注意到这些血压读数？',
        bp_adherence: '您目前是否按医嘱服用降压药？最近是否漏服过？',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: '常规随访',
          elevated: '最近血压偏高',
          headache_dizziness: '头痛或头晕',
          refill: '药物续方',
        },
      },
    },
    voyage: {
      topicLabel: '旅行健康',
      questions: {
        voy_destination: '您将前往哪些目的地（国家／地区）？',
        voy_departure: '预计出发日期和停留时长：',
        voy_style: '计划中的住宿类型或活动：',
        voy_vaccines: '过去已接种的旅行疫苗（如知道）：',
        voy_immuno: '您是否服用免疫抑制药物，或最近接种疫苗后出现过严重反应？',
        voy_needs: '特别关注的问题（旅行者腹泻、疟疾、高原反应、续方）：',
      },
      placeholders: {
        voy_destination: '例如：墨西哥（里维埃拉玛雅）、泰国……',
        voy_departure: '例如：1月15日，2周',
      },
      options: {
        voy_style: {
          resort: '全包度假村／酒店',
          urban: '城市旅行',
          rural: '乡村／背包旅行',
          altitude: '高海拔（> 2,500米）',
          cruise: '邮轮',
        },
        voy_vaccines: {
          hepa: '甲型肝炎',
          hepb: '乙型肝炎',
          typhoid: '伤寒',
          yellow_fever: '黄热病',
          tetanus: '近期破伤风（< 10年）',
          unknown: '不确定',
        },
      },
    },
    general: {
      topicLabel: '一般临床评估',
      questions: {
        gen_redflag: '您是否有严重或突发的警示症状（胸痛、呼吸困难、意识混乱、一侧无力、高烧）？',
        gen_onset: '出现时间：这些症状从何时开始，以及如何变化？',
        gen_location: '部位：您的症状具体出现在哪里？',
        gen_quality: '性质：您如何描述这些症状（感觉像什么）？',
        gen_intensity: '严重程度（1 至 10 分）：症状强度与范围：',
        gen_circumstances: '诱因与经过：症状是在什么情况下或如何开始的？',
        gen_factors: '加重或缓解因素：什么会让症状加重或减轻？',
        gen_associated: '伴随症状：您是否还有其他伴随症状或警示信号？',
        gen_tried: '已尝试的处理方式（药物或非药物措施、使用时长及效果）：',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: '新档案 — 资料收集',
      questions: {
        nd_conditions: '您是否有慢性疾病（高血压、糖尿病、哮喘、甲状腺疾病等）？',
        nd_meds_current: '您定期服用哪些药物（处方药、吸入剂、注射剂）？',
        nd_prev_pharmacy: '上一家药房的名称和城市（如需转移档案）：',
        nd_family_doctor: '家庭医生或诊所名称（如有）：',
        nd_adherence: '您希望如何整理药物（普通药瓶或分药盒）？',
        nd_recent_hospital: '过去30天内您是否住院或去过急诊，或近期药物是否有变化？',
        nd_delivery: '您希望在药房取药还是送货上门？',
        nd_priority_question: '您今天有具体问题或需要的药物吗？',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: '容易 — 我自己管理药瓶',
          some_difficulty: '有些困难 — 希望简化',
          pillbox: '希望使用分药盒',
        },
        nd_delivery: {
          pickup: '药房取药',
          delivery: '送货上门',
          unsure: '还不确定',
        },
      },
    },
  },
  'zh-Hant': {
    cou: {
      topicLabel: '緊急口服避孕（COU）',
      questions: {
        cou_delay: '距離無保護性行為（或避孕失敗）發生已過去多久？',
        cou_reason: '具體情況是什麼？',
        cou_lmp: '您最近一次正常月經的第一天是哪天？目前月經是否延遲？',
        cou_pregnancy_test: '您最近是否做過妊娠檢測，結果是否為陽性？',
        cou_other_episodes: '在同一月經週期內，是否還有超過120小時前的其他無保護性行為？',
        cou_recent_hormones: '過去5至7天內，您是否使用過荷爾蒙避孕或黃體素？',
        cou_liver_meds: '您是否服用會加快荷爾蒙代謝的藥物，例如抗癲癇藥、聖約翰草或利福平？',
        cou_followup_contraception: '您是否也希望討論常規避孕或性傳染病篩檢？',
      },
      placeholders: {
        cou_lmp: '例如：2週前，週期規律，未延遲',
      },
      options: {
        cou_delay: {
          lt24: '少於24小時',
          '24_72': '24至72小時（1至3天）',
          '72_120': '72至120小時（3至5天）',
          gt120: '超過5天（> 120小時）',
          unknown: '不確定',
        },
        cou_reason: {
          no_method: '未使用任何避孕措施',
          condom: '保險套破裂或滑脫',
          missed_pill: '漏服避孕藥、貼片或陰道環',
          other: '其他方法／失敗',
        },
        cou_followup_contraception: {
          yes: '是',
          no: '否',
          unsure: '也許／需要討論',
        },
      },
    },
    hypertension: {
      topicLabel: '血壓／高血壓',
      questions: {
        bp_redflag: '您是否有胸痛、呼吸困難、突發劇烈頭痛、視力模糊，或突然出現一側無力或麻木？',
        bp_values: '您最近的血壓讀數（收縮壓／舒張壓）是多少？是在什麼時候測量的？',
        bp_context: '您今天前來諮詢的主要原因是什麼？',
        bp_duration: '您從什麼時候開始注意到這些血壓讀數？',
        bp_adherence: '您目前是否按醫囑服用降壓藥？最近是否漏服過？',
      },
      placeholders: {},
      options: {
        bp_context: {
          routine: '常規追蹤',
          elevated: '最近血壓偏高',
          headache_dizziness: '頭痛或頭暈',
          refill: '藥物續方',
        },
      },
    },
    voyage: {
      topicLabel: '旅遊健康',
      questions: {
        voy_destination: '您將前往哪些目的地（國家／地區）？',
        voy_departure: '預計出發日期和停留時間：',
        voy_style: '計劃中的住宿類型或活動：',
        voy_vaccines: '過去已接種的旅遊疫苗（如知道）：',
        voy_immuno: '您是否服用免疫抑制藥物，或最近接種疫苗後出現過嚴重反應？',
        voy_needs: '特別關注的問題（旅行者腹瀉、瘧疾、高山症、續方）：',
      },
      placeholders: {
        voy_destination: '例如：墨西哥（里維埃拉瑪雅）、泰國……',
        voy_departure: '例如：1月15日，2週',
      },
      options: {
        voy_style: {
          resort: '全包度假村／飯店',
          urban: '城市旅行',
          rural: '鄉村／背包旅行',
          altitude: '高海拔（> 2,500公尺）',
          cruise: '郵輪',
        },
        voy_vaccines: {
          hepa: 'A型肝炎',
          hepb: 'B型肝炎',
          typhoid: '傷寒',
          yellow_fever: '黃熱病',
          tetanus: '近期破傷風（< 10年）',
          unknown: '不確定',
        },
      },
    },
    general: {
      topicLabel: '一般臨床評估',
      questions: {
        gen_redflag: '您是否有嚴重或突發的警示症狀（胸痛、呼吸困難、意識混亂、一側無力、高燒）？',
        gen_onset: '出現時間：這些症狀從何時開始，以及如何變化？',
        gen_location: '部位：您的症狀具體出現在哪裡？',
        gen_quality: '性質：您如何描述這些症狀（感覺像什麼）？',
        gen_intensity: '嚴重程度（1 至 10 分）：症狀強度與範圍：',
        gen_circumstances: '誘因與經過：症狀是在什麼情況下或如何開始的？',
        gen_factors: '加重或緩解因素：什麼會讓症狀加重或減輕？',
        gen_associated: '伴隨症狀：您是否還有其他伴隨症狀或警示訊號？',
        gen_tried: '已嘗試的處理方式（藥物或非藥物措施、使用時長及效果）：',
      },
      placeholders: {},
      options: {},
    },
    'nouveau-dossier': {
      topicLabel: '新檔案 — 資料收集',
      questions: {
        nd_conditions: '您是否有慢性疾病（高血壓、糖尿病、氣喘、甲狀腺疾病等）？',
        nd_meds_current: '您定期服用哪些藥物（處方藥、吸入劑、注射劑）？',
        nd_prev_pharmacy: '上一家藥局的名稱和城市（如需轉移檔案）：',
        nd_family_doctor: '家庭醫師或診所名稱（如有）：',
        nd_adherence: '您希望如何整理藥物（一般藥瓶或分藥盒）？',
        nd_recent_hospital: '過去30天內您是否住院或去過急診，或近期藥物是否有變化？',
        nd_delivery: '您希望在藥局取藥還是送貨到府？',
        nd_priority_question: '您今天有具體問題或需要的藥物嗎？',
      },
      placeholders: {},
      options: {
        nd_adherence: {
          easy: '容易 — 我自己管理藥瓶',
          some_difficulty: '有些困難 — 希望簡化',
          pillbox: '希望使用分藥盒',
        },
        nd_delivery: {
          pickup: '藥局取藥',
          delivery: '送貨到府',
          unsure: '還不確定',
        },
      },
    },
  },
};

function resolveLocale(locale) {
  return SUPPORTED_LOCALES.includes(locale) ? locale : 'fr';
}

function buildProtocol(kind, locale) {
  const lang = resolveLocale(locale);
  const structure = PROTOCOL_STRUCTURES[kind];
  const text = PROTOCOL_TEXT[lang][kind];

  return {
    topicLabel: text.topicLabel,
    questions: structure.questions.map((spec) => {
      const question = {
        id: spec.id,
        group: spec.group,
        type: spec.type,
        label: text.questions[spec.id],
        required: true,
      };
      if (spec.type === 'yesno') {
        question.options = YES_NO_UNKNOWN[lang].map((option) => ({ ...option }));
      } else if (Array.isArray(spec.options)) {
        question.options = spec.options.map((value) => ({
          value,
          label: text.options[spec.id][value],
        }));
      }
      if (spec.placeholder) question.placeholder = text.placeholders[spec.id];
      if (spec.redFlagIf !== undefined) question.redFlagIf = spec.redFlagIf;
      return question;
    }),
  };
}

export function getLocalizedCouProtocol(locale) {
  return buildProtocol('cou', locale);
}

export function getLocalizedHypertensionProtocol(locale) {
  return buildProtocol('hypertension', locale);
}

export function getLocalizedVoyageProtocol(locale) {
  return buildProtocol('voyage', locale);
}

export function getLocalizedGeneralProtocol(locale) {
  return buildProtocol('general', locale);
}

export function getSevenDimensionQuestions(locale) {
  return getLocalizedGeneralProtocol(locale).questions.filter((q) => SEVEN_DIMENSION_IDS.includes(q.id));
}

export function getLocalizedNewFileProtocol(locale) {
  return buildProtocol('nouveau-dossier', locale);
}

// ---------------------------------------------------------------------------
// Cross-language Q/A translation for the pharmacist workflow drafts.
// ---------------------------------------------------------------------------

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const QUESTION_DEFS = new Map();
const QUESTION_TEXT_INDEX = new Map();

for (const kind of Object.keys(PROTOCOL_STRUCTURES)) {
  for (const locale of SUPPORTED_LOCALES) {
    const protocol = buildProtocol(kind, locale);
    for (const question of protocol.questions) {
      let def = QUESTION_DEFS.get(question.id);
      if (!def) {
        def = { kind, locales: {} };
        QUESTION_DEFS.set(question.id, def);
      }
      def.locales[locale] = question;
      const normalizedLabel = normalizeText(question.label);
      if (normalizedLabel && !QUESTION_TEXT_INDEX.has(normalizedLabel)) {
        QUESTION_TEXT_INDEX.set(normalizedLabel, question.id);
      }
    }
  }
}

function findCanonicalAnswer(questionId, answer) {
  const raw = String(answer ?? '').trim();
  if (!raw) return null;
  const normalizedAnswer = normalizeText(raw);

  // Yes / no / unknown can be expressed in any of the eight locales, including for text questions.
  for (const locale of SUPPORTED_LOCALES) {
    for (const option of YES_NO_UNKNOWN[locale]) {
      if (option.value === raw || normalizeText(option.label) === normalizedAnswer) return option.value;
    }
  }

  const def = QUESTION_DEFS.get(questionId);
  if (!def) return null;

  for (const locale of SUPPORTED_LOCALES) {
    const question = def.locales[locale];
    for (const option of question.options || []) {
      if (option.value === raw || normalizeText(option.label) === normalizedAnswer) return option.value;
    }
  }
  return null;
}

function localizeAnswer(questionId, canonicalValue, lang) {
  const yesNo = YES_NO_UNKNOWN[lang].find((option) => option.value === canonicalValue);
  if (yesNo) return yesNo.label;

  const question = QUESTION_DEFS.get(questionId)?.locales[lang];
  const option = (question?.options || []).find((entry) => entry.value === canonicalValue);
  return option ? option.label : canonicalValue;
}

/**
 * Translate a free-standing question/answer pair (as stored in the pharmacist's dynamic QA list)
 * into `targetLang`. Questions are matched by `id` first, then by normalized text in any of the
 * eight supported locales. Answers are matched against YES_NO_UNKNOWN and the protocol option
 * values/labels; unrecognized free text is returned unchanged with `matchedAnswer: false`.
 */
export function translateProtocolQaItem(item, targetLang) {
  const safeItem = item && typeof item === 'object' ? item : {};
  const lang = resolveLocale(targetLang);
  const originalQuestion = typeof safeItem.question === 'string' ? safeItem.question : '';
  const originalAnswer = safeItem.answer;

  let questionId = null;
  if (typeof safeItem.id === 'string' && QUESTION_DEFS.has(safeItem.id)) {
    questionId = safeItem.id;
  } else if (originalQuestion) {
    questionId = QUESTION_TEXT_INDEX.get(normalizeText(originalQuestion)) || null;
  }

  if (!questionId) {
    return {
      question: originalQuestion,
      answer: originalAnswer,
      matchedQuestion: false,
      matchedAnswer: false,
    };
  }

  const question = QUESTION_DEFS.get(questionId).locales[lang].label;
  const canonicalAnswer = findCanonicalAnswer(questionId, originalAnswer);

  if (canonicalAnswer === null) {
    return {
      question,
      answer: originalAnswer,
      matchedQuestion: true,
      matchedAnswer: false,
    };
  }

  return {
    question,
    answer: localizeAnswer(questionId, canonicalAnswer, lang),
    matchedQuestion: true,
    matchedAnswer: true,
  };
}
