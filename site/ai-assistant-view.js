// Gemini-style Clinical & Operational AI Assistant tab for Pharmasoins (/tableau).
// Zero innerHTML, zero inline styles, 100% Trusted Types & strict CSP compliant.
// Privacy & Quebec compliance invariants:
// - Client-side reversible Zero-PHI pseudonymization before any outbound call (Loi 25 art. 17 / LRSSS art. 78).
// - Ephemeral in-memory session conversations cleared on vault lock/reset (Loi 25 data minimization).
// - Mandatory explicit pharmacist approval card before ANY vault mutation (Loi 25 art. 12.1 + OPQ).

import { createVaultPrivacySession } from './ai-assistant-privacy.js';
import {
  buildAssistantSystemPrompt,
  buildOfflineAssistantReply,
  executeApprovedActions,
  isLikelyClinicalQuestion,
  parseAndValidateActionPlan,
} from './ai-assistant-tools.js';

const CQL_MODELS = Object.freeze([
  { id: 'Digby-Dart-1', fr: 'Digby-Dart-1 (Rapide · fr-CA)', en: 'Digby-Dart-1 (Fast · fr-CA)' },
  { id: 'DeepSeek-V4.1-Flash-1214', fr: 'DeepSeek-V4.1-Flash-1214 (Approfondi)', en: 'DeepSeek-V4.1-Flash-1214 (Deep reasoning)' },
]);

const CQL_VARIANTS = Object.freeze([
  { id: 'off', fr: 'Instantané (off)', en: 'Instant (off)' },
  { id: 'low', fr: 'Rapide (low)', en: 'Fast (low)' },
  { id: 'high', fr: 'Approfondi (high)', en: 'Deep (high)' },
  { id: 'xhigh', fr: 'Maximum (xhigh)', en: 'Maximum (xhigh)' },
]);

const LOCAL_VARIANTS = Object.freeze([
  { id: 'precise', temp: 0.1, fr: 'Précis (0,1)', en: 'Precise (0.1)' },
  { id: 'balanced', temp: 0.4, fr: 'Équilibré (0,4)', en: 'Balanced (0.4)' },
  { id: 'creative', temp: 0.7, fr: 'Détaillé (0,7)', en: 'Detailed (0.7)' },
]);

const STARTER_PROMPTS = Object.freeze([
  {
    id: 'followups-summary',
    frTitle: 'Suivis en retard & aujourd’hui',
    enTitle: 'Overdue & today’s follow-ups',
    frPrompt: 'Résume mes suivis en retard et ceux prévus aujourd’hui, classés par priorité clinique.',
    enPrompt: 'Summarize my overdue follow-ups and those due today, ranked by clinical priority.',
  },
  {
    id: 'followups-cleanup',
    frTitle: 'Nettoyer / reporter les suivis en retard',
    enTitle: 'Reschedule overdue follow-ups',
    frPrompt: 'Prépare un plan pour reporter tous mes suivis en retard à demain afin que je puisse les approuver d’un coup.',
    enPrompt: 'Prepare a plan to reschedule all my overdue follow-ups to tomorrow so I can approve them in one click.',
  },
  {
    id: 'urgent-cases',
    frTitle: 'Triage consultations urgentes',
    enTitle: 'Urgent consultations triage',
    frPrompt: 'Résume les consultations en attente (en commençant par les urgentes) et indique les éléments manquants à vérifier.',
    enPrompt: 'Summarize open consultations (starting with urgent ones) and list key missing details to check.',
  },
  {
    id: 'clinical-qa',
    frTitle: 'Question clinique Québec (INESSS / PL 67)',
    enTitle: 'Quebec clinical Q&A (INESSS / Bill 67)',
    frPrompt: 'Quels sont les critères et ajustements clés (PL 67 / INESSS) pour une cystite simple chez la femme adulte avec allergie aux sulfamides ?',
    enPrompt: 'What are the key Quebec criteria and adjustments (Bill 67 / INESSS) for uncomplicated cystitis in an adult female with sulfa allergy?',
  },
  {
    id: 'vax-agenda',
    frTitle: 'Clinique vaccination & agenda d’équipe',
    enTitle: 'Vaccination clinic & team agenda',
    frPrompt: 'Fais-moi un résumé rapide des rendez-vous de vaccination et des tâches d’agenda d’équipe encore ouvertes.',
    enPrompt: 'Give me a quick summary of vaccination appointments and open team agenda tasks.',
  },
]);

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function isEn() {
  return String(document.documentElement?.lang || 'fr').toLowerCase().startsWith('en');
}

function localTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString(isEn() ? 'en-CA' : 'fr-CA', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Pure-DOM inline Markdown parser (zero innerHTML). Supports **bold**, *italic*, `code`.
 */
function appendInlineMarkdown(doc, parent, text) {
  const src = String(text ?? '');
  const re = /(\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`)/g;
  let lastIdx = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m.index > lastIdx) {
      parent.append(doc.createTextNode(src.slice(lastIdx, m.index)));
    }
    if (m[2] !== undefined) {
      const s = doc.createElement('strong');
      s.textContent = m[2];
      parent.append(s);
    } else if (m[3] !== undefined) {
      const em = doc.createElement('em');
      em.textContent = m[3];
      parent.append(em);
    } else if (m[4] !== undefined) {
      const c = doc.createElement('code');
      c.className = 'assistant-inline-code';
      c.textContent = m[4];
      parent.append(c);
    }
    lastIdx = re.lastIndex;
  }
  if (lastIdx < src.length) {
    parent.append(doc.createTextNode(src.slice(lastIdx)));
  }
}

/**
 * Pure-DOM block Markdown renderer (headings, lists, tables, blockquotes, code blocks, paragraphs).
 */
export function renderAssistantMarkdown(doc, markdownText) {
  const root = doc.createElement('div');
  root.className = 'assistant-md';
  const lines = String(markdownText ?? '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const pre = doc.createElement('pre');
      pre.className = 'assistant-code-block';
      const code = doc.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.append(code);
      root.append(pre);
      continue;
    }

    // Heading (## / ### / ####)
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = Math.min(4, Math.max(3, hMatch[1].length + 1));
      const h = doc.createElement(`h${level}`);
      h.className = 'assistant-md-heading';
      appendInlineMarkdown(doc, h, hMatch[2]);
      root.append(h);
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const bq = doc.createElement('blockquote');
      bq.className = 'assistant-md-quote';
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const p = doc.createElement('p');
      appendInlineMarkdown(doc, p, qLines.join(' '));
      bq.append(p);
      root.append(bq);
      continue;
    }

    // Markdown table
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|?[\s:-]+\|/.test(lines[i + 1].trim())) {
      const parseCells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const headers = parseCells(lines[i]);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      const wrap = doc.createElement('div');
      wrap.className = 'assistant-table-wrap';
      const tbl = doc.createElement('table');
      tbl.className = 'assistant-md-table';
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const hText of headers) {
        const th = doc.createElement('th');
        appendInlineMarkdown(doc, th, hText);
        hr.append(th);
      }
      thead.append(hr);
      tbl.append(thead);
      const tbody = doc.createElement('tbody');
      for (const rowCells of bodyRows) {
        const tr = doc.createElement('tr');
        for (let cIdx = 0; cIdx < headers.length; cIdx += 1) {
          const td = doc.createElement('td');
          appendInlineMarkdown(doc, td, rowCells[cIdx] ?? '');
          tr.append(td);
        }
        tbody.append(tr);
      }
      tbl.append(tbody);
      wrap.append(tbl);
      root.append(wrap);
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const ul = doc.createElement('ul');
      ul.className = 'assistant-md-list';
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const li = doc.createElement('li');
        appendInlineMarkdown(doc, li, lines[i].replace(/^\s*[-*•]\s+/, ''));
        ul.append(li);
        i += 1;
      }
      root.append(ul);
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const ol = doc.createElement('ol');
      ol.className = 'assistant-md-list';
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const li = doc.createElement('li');
        appendInlineMarkdown(doc, li, lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        ol.append(li);
        i += 1;
      }
      root.append(ol);
      continue;
    }

    // Paragraph
    const pLines = [];
    while (
      i < lines.length
      && lines[i].trim()
      && !lines[i].trim().startsWith('```')
      && !/^#{1,4}\s+/.test(lines[i].trim())
      && !lines[i].trim().startsWith('>')
      && !/^\s*[-*•]\s+/.test(lines[i])
      && !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      pLines.push(lines[i].trim());
      i += 1;
    }
    const p = doc.createElement('p');
    appendInlineMarkdown(doc, p, pLines.join(' '));
    root.append(p);
  }

  return root;
}

export function mountAiAssistantView(container, options = {}) {
  const PREFS_KEY = 'pharmasoins:ai-assistant-prefs-v1';

  let sessions = [];
  let activeSessionId = '';
  let sidebarCollapsed = false;
  let privacyDrawerOpen = false;
  let busy = false;
  let activeAbort = null;
  let vaultPrivacySession = null;
  let localModels = [];
  let localProbeStatus = '';
  let lastPrivacyAudit = null;

  let prefs = {
    provider: 'cql', // 'cql' | 'local'
    cqlModel: 'Digby-Dart-1',
    cqlVariant: 'low',
    localModel: '',
    localVariant: 'precise',
  };

  function loadPrefs() {
    try {
      const raw = globalThis.localStorage?.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.provider === 'cql' || parsed.provider === 'local') prefs.provider = parsed.provider;
          if (CQL_MODELS.some((m) => m.id === parsed.cqlModel)) prefs.cqlModel = parsed.cqlModel;
          if (CQL_VARIANTS.some((v) => v.id === parsed.cqlVariant)) prefs.cqlVariant = parsed.cqlVariant;
          if (typeof parsed.localModel === 'string') prefs.localModel = parsed.localModel.trim();
          if (LOCAL_VARIANTS.some((v) => v.id === parsed.localVariant)) prefs.localVariant = parsed.localVariant;
        }
      }
    } catch { /* ignore */ }
    const byok = options.getByokConfig?.();
    if (byok?.localEnabled && !byok?.cqlEnabled && !localStorageHasExplicitProvider()) {
      prefs.provider = 'local';
    }
    if (!prefs.localModel && byok?.localModel) {
      prefs.localModel = byok.localModel;
    }
  }

  function localStorageHasExplicitProvider() {
    try {
      return Boolean(globalThis.localStorage?.getItem(PREFS_KEY));
    } catch {
      return false;
    }
  }

  function savePrefs() {
    try {
      globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch { /* ignore */ }
  }

  function createSession() {
    const id = `asst-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const session = {
      id,
      title: isEn() ? 'New conversation' : 'Nouvelle conversation',
      createdAt: Date.now(),
      messages: [],
    };
    sessions.unshift(session);
    activeSessionId = id;
    return session;
  }

  function currentSession() {
    let s = sessions.find((item) => item.id === activeSessionId);
    if (!s) {
      s = sessions[0] || createSession();
      activeSessionId = s.id;
    }
    return s;
  }

  const q = (id) => container.querySelector(`#${id}`);

  function buildSkeleton() {
    const en = isEn();
    container.replaceChildren();

    const shell = el('div', 'assistant-shell');
    shell.id = 'assistant-shell';

    // Left collapsible sidebar
    const sidebar = el('aside', 'assistant-sidebar');
    sidebar.id = 'assistant-sidebar';
    sidebar.setAttribute('aria-label', en ? 'Conversations & shortcuts' : 'Conversations et raccourcis');

    const newChatBtn = el('button', 'primary assistant-new-chat-btn', en ? '+ New conversation' : '+ Nouvelle conversation');
    newChatBtn.type = 'button';
    newChatBtn.id = 'assistant-new-chat-btn';

    const scopeBox = el('div', 'assistant-scope-card');
    scopeBox.id = 'assistant-scope-card';
    const scopeHead = el('div', 'assistant-scope-head');
    scopeHead.append(el('strong', 'small', en ? 'Local vault context' : 'Contexte local lié'));
    const refreshCtxBtn = el('button', 'ghost compact-btn', '↻');
    refreshCtxBtn.type = 'button';
    refreshCtxBtn.id = 'assistant-refresh-ctx-btn';
    refreshCtxBtn.title = en ? 'Refresh local vault snapshot' : 'Actualiser le contexte du dossier';
    refreshCtxBtn.setAttribute('aria-label', refreshCtxBtn.title);
    scopeHead.append(refreshCtxBtn);
    const scopeMetrics = el('div', 'assistant-scope-metrics');
    scopeMetrics.id = 'assistant-scope-metrics';
    scopeBox.append(scopeHead, scopeMetrics);

    const sessionsSec = el('div', 'assistant-sidebar-sec');
    sessionsSec.append(el('span', 'assistant-sidebar-label small muted', en ? 'Session history (ephemeral)' : 'Sessions (éphémères)'));
    const sessionsList = el('div', 'assistant-sessions-list');
    sessionsList.id = 'assistant-sessions-list';
    sessionsSec.append(sessionsList);

    const quickSec = el('div', 'assistant-sidebar-sec');
    quickSec.append(el('span', 'assistant-sidebar-label small muted', en ? 'Quick tasks' : 'Actions rapides'));
    const quickList = el('div', 'assistant-quick-list');
    quickList.id = 'assistant-quick-list';
    quickSec.append(quickList);

    sidebar.append(newChatBtn, scopeBox, sessionsSec, quickSec);

    // Main Gemini-like pane
    const main = el('div', 'assistant-main');

    const topbar = el('div', 'assistant-topbar');
    const titleGroup = el('div', 'assistant-title-group');
    const toggleSideBtn = el('button', 'secondary compact-btn assistant-sidebar-toggle', '☰');
    toggleSideBtn.type = 'button';
    toggleSideBtn.id = 'assistant-sidebar-toggle';
    toggleSideBtn.setAttribute('aria-expanded', 'true');
    toggleSideBtn.setAttribute('aria-controls', 'assistant-sidebar');
    toggleSideBtn.title = en ? 'Hide sidebar' : 'Masquer le panneau latéral';
    const titleEl = el('h2', 'assistant-panel-title', en ? 'AI Assistant' : 'Assistant IA');
    titleEl.id = 'assistant-panel-title';
    titleGroup.append(toggleSideBtn, titleEl);

    const controls = el('div', 'assistant-model-controls');

    const providerSel = el('select', 'assistant-select');
    providerSel.id = 'assistant-provider-select';
    providerSel.setAttribute('aria-label', en ? 'AI provider' : 'Fournisseur IA');
    const optCql = el('option', '', en ? 'CQL Canada (ZDR)' : 'CQL Canada (ZDR)');
    optCql.value = 'cql';
    const optLocal = el('option', '', en ? 'Local server (Ollama / LM Studio)' : 'Serveur local (Ollama / LM Studio)');
    optLocal.value = 'local';
    providerSel.append(optCql, optLocal);

    const modelSel = el('select', 'assistant-select assistant-model-select');
    modelSel.id = 'assistant-model-select';
    modelSel.setAttribute('aria-label', en ? 'AI model' : 'Modèle IA');

    const refreshModelsBtn = el('button', 'secondary compact-btn', '↻');
    refreshModelsBtn.type = 'button';
    refreshModelsBtn.id = 'assistant-refresh-models-btn';
    refreshModelsBtn.hidden = true;
    refreshModelsBtn.title = en ? 'Detect local models' : 'Détecter les modèles locaux';
    refreshModelsBtn.setAttribute('aria-label', refreshModelsBtn.title);

    const variantSel = el('select', 'assistant-select assistant-variant-select');
    variantSel.id = 'assistant-variant-select';
    variantSel.setAttribute('aria-label', en ? 'Reasoning variant' : 'Variante / raisonnement');

    const privacyPill = el('button', 'assistant-privacy-pill', en ? 'Zero-PHI · Pseudonymized' : 'Zéro-PHI · Pseudonymisé');
    privacyPill.type = 'button';
    privacyPill.id = 'assistant-privacy-pill';
    privacyPill.setAttribute('aria-expanded', 'false');

    const clearBtn = el('button', 'ghost compact-btn', en ? 'Clear' : 'Effacer');
    clearBtn.type = 'button';
    clearBtn.id = 'assistant-clear-btn';

    controls.append(providerSel, modelSel, refreshModelsBtn, variantSel, privacyPill, clearBtn);
    topbar.append(titleGroup, controls);

    // Collapsible Law 25 / Zero-PHI Inspector drawer
    const privacyDrawer = el('div', 'assistant-privacy-drawer');
    privacyDrawer.id = 'assistant-privacy-drawer';
    privacyDrawer.hidden = true;

    // Messages stage
    const messagesStage = el('div', 'assistant-messages-stage');
    const messagesList = el('div', 'assistant-messages');
    messagesList.id = 'assistant-messages';
    messagesList.setAttribute('role', 'log');
    messagesList.setAttribute('aria-live', 'polite');

    const scrollBtn = el('button', 'secondary compact-btn assistant-scroll-bottom-btn', en ? '↓ Bottom' : '↓ Bas');
    scrollBtn.type = 'button';
    scrollBtn.id = 'assistant-scroll-bottom-btn';
    scrollBtn.hidden = true;
    messagesStage.append(messagesList, scrollBtn);

    // Pinned composer dock
    const dock = el('div', 'assistant-composer-dock');
    const form = el('form', 'assistant-composer-form');
    form.id = 'assistant-composer-form';

    const inputRow = el('div', 'assistant-composer-row');
    const textarea = el('textarea', 'assistant-composer-input');
    textarea.id = 'assistant-composer-input';
    textarea.rows = 2;
    textarea.maxLength = 4000;
    textarea.placeholder = en
      ? 'Ask a Quebec clinical question, summarize follow-ups due, or ask to reorganize/add tasks… (Enter to send)'
      : 'Posez une question clinique (Québec), demandez un résumé des suivis ou un nettoyage en lot… (Entrée pour envoyer)';

    const sendBtn = el('button', 'primary assistant-send-btn', en ? 'Send' : 'Envoyer');
    sendBtn.type = 'submit';
    sendBtn.id = 'assistant-send-btn';

    const stopBtn = el('button', 'secondary assistant-stop-btn', en ? 'Stop' : 'Arrêter');
    stopBtn.type = 'button';
    stopBtn.id = 'assistant-stop-btn';
    stopBtn.hidden = true;

    inputRow.append(textarea, sendBtn, stopBtn);

    const footerBar = el('div', 'assistant-footer-bar');
    const disclaimer = el(
      'p',
      'assistant-disclaimer-callout',
      en
        ? 'AI is a clinical documentation & organization aid — it never replaces pharmacist judgment. Every modification requires your explicit approval (Law 25 art. 12.1). Emergencies: 911 / Info-Santé 811.'
        : 'L’IA est un outil d’aide à la documentation et à l’organisation et ne remplace pas le jugement professionnel du pharmacien. Chaque modification exige votre approbation explicite (Loi 25 art. 12.1). Urgences : 911 / Info-Santé 811.',
    );
    disclaimer.id = 'assistant-disclaimer';
    const settingsLinkBtn = el('button', 'ghost compact-btn assistant-settings-link', en ? 'AI Settings' : 'Paramètres IA');
    settingsLinkBtn.type = 'button';
    settingsLinkBtn.id = 'assistant-settings-link';
    footerBar.append(disclaimer, settingsLinkBtn);

    form.append(inputRow, footerBar);
    dock.append(form);

    main.append(topbar, privacyDrawer, messagesStage, dock);
    shell.append(sidebar, main);
    container.append(shell);

    bindEvents();
  }

  async function refreshVaultContext() {
    const data = await options.getVaultSnapshot?.();
    vaultPrivacySession = createVaultPrivacySession({
      cases: data?.cases ?? [],
      followUps: data?.followUps ?? [],
      vaccinations: data?.vaccinations ?? null,
      chat: data?.chat ?? null,
      todayIso: localTodayIso(),
    });
    renderScopeMetrics();
    renderPrivacyDrawer();
  }

  async function probeLocalModels() {
    const en = isEn();
    const byok = options.getByokConfig?.();
    const endpoint = String(byok?.localEndpoint || 'http://localhost:11434/v1').replace(/\/+$/, '');
    localProbeStatus = en ? 'Checking local server…' : 'Vérification du serveur local…';
    renderPrivacyDrawer();
    try {
      const headers = {};
      if (byok?.localApiKey) headers.Authorization = `Bearer ${byok.localApiKey}`;
      const res = await fetch(`${endpoint}/models`, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json().catch(() => null);
      const list = Array.isArray(json?.data) ? json.data : (Array.isArray(json?.models) ? json.models : []);
      const ids = [...new Set(list.map((m) => (typeof m === 'string' ? m : (m?.id || m?.name || m?.model || ''))).filter(Boolean))];
      localModels = ids;
      if (ids.length > 0 && (!prefs.localModel || !ids.includes(prefs.localModel))) {
        prefs.localModel = ids[0];
        savePrefs();
      }
      localProbeStatus = ids.length
        ? (en ? `${ids.length} local model(s) detected` : `${ids.length} modèle(s) local(aux) détecté(s)`)
        : (en ? 'Connected (no models listed)' : 'Connecté (aucun modèle listé)');
    } catch {
      localProbeStatus = en
        ? `Local server unreachable at ${endpoint}`
        : `Serveur local inaccessible sur ${endpoint}`;
    }
    syncModelControls();
    renderPrivacyDrawer();
  }

  function syncModelControls() {
    const en = isEn();
    const provSel = q('assistant-provider-select');
    const modelSel = q('assistant-model-select');
    const varSel = q('assistant-variant-select');
    const refreshBtn = q('assistant-refresh-models-btn');
    const privPill = q('assistant-privacy-pill');

    if (provSel) provSel.value = prefs.provider;
    if (refreshBtn) refreshBtn.hidden = prefs.provider !== 'local';

    if (modelSel) {
      modelSel.replaceChildren();
      if (prefs.provider === 'cql') {
        for (const m of CQL_MODELS) {
          const opt = el('option', '', en ? m.en : m.fr);
          opt.value = m.id;
          modelSel.append(opt);
        }
        modelSel.value = prefs.cqlModel;
      } else {
        const byok = options.getByokConfig?.();
        const combined = [...new Set([
          ...localModels,
          ...(prefs.localModel ? [prefs.localModel] : []),
          ...(byok?.localModel ? [byok.localModel] : []),
        ])];
        if (combined.length === 0) {
          const opt = el('option', '', en ? 'No local model detected (click ↻)' : 'Aucun modèle local détecté (cliquez ↻)');
          opt.value = '';
          modelSel.append(opt);
        } else {
          for (const id of combined) {
            const opt = el('option', '', id);
            opt.value = id;
            modelSel.append(opt);
          }
          modelSel.value = prefs.localModel || combined[0];
          prefs.localModel = modelSel.value;
        }
      }
    }

    if (varSel) {
      varSel.replaceChildren();
      const list = prefs.provider === 'cql' ? CQL_VARIANTS : LOCAL_VARIANTS;
      for (const v of list) {
        const opt = el('option', '', en ? v.en : v.fr);
        opt.value = v.id;
        varSel.append(opt);
      }
      varSel.value = prefs.provider === 'cql' ? prefs.cqlVariant : prefs.localVariant;
    }

    if (privPill) {
      const byok = options.getByokConfig?.();
      if (prefs.provider === 'local') {
        privPill.textContent = en ? '100% Local · Pseudonymized' : '100 % Local · Pseudonymisé';
        privPill.dataset.mode = 'local';
      } else if (byok?.cqlEnabled && byok?.cqlApiKey) {
        privPill.textContent = en ? 'Zero-PHI · Direct CQL CA' : 'Zéro-PHI · CQL direct CA';
        privPill.dataset.mode = 'cql-byok';
      } else {
        privPill.textContent = en ? 'Zero-PHI · CQL Canada ZDR' : 'Zéro-PHI · CQL Canada ZDR';
        privPill.dataset.mode = 'cql-proxy';
      }
    }
  }

  function renderScopeMetrics() {
    const host = q('assistant-scope-metrics');
    if (!host) return;
    const en = isEn();
    const st = vaultPrivacySession?.stats ?? {
      overdueFollowUpsCount: 0,
      todayFollowUpsCount: 0,
      casesCount: 0,
      vaccinationsCount: 0,
      openTasksCount: 0,
    };
    const pills = [
      { cls: st.overdueFollowUpsCount > 0 ? 'is-alert' : '', txt: en ? `${st.overdueFollowUpsCount} overdue` : `${st.overdueFollowUpsCount} en retard` },
      { cls: '', txt: en ? `${st.todayFollowUpsCount} today` : `${st.todayFollowUpsCount} aujourd’hui` },
      { cls: '', txt: en ? `${st.casesCount} cases` : `${st.casesCount} dossiers` },
      { cls: '', txt: en ? `${st.vaccinationsCount} vax` : `${st.vaccinationsCount} vacc.` },
      { cls: '', txt: en ? `${st.openTasksCount} tasks` : `${st.openTasksCount} tâches` },
    ];
    host.replaceChildren(...pills.map((p) => el('span', `assistant-scope-pill ${p.cls}`.trim(), p.txt)));
  }

  function renderPrivacyDrawer() {
    const drawer = q('assistant-privacy-drawer');
    const pill = q('assistant-privacy-pill');
    if (pill) pill.setAttribute('aria-expanded', String(privacyDrawerOpen));
    if (!drawer) return;
    drawer.hidden = !privacyDrawerOpen;
    if (!privacyDrawerOpen) return;

    const en = isEn();
    const byok = options.getByokConfig?.();
    const routeText = prefs.provider === 'local'
      ? `${byok?.localEndpoint || 'http://localhost:11434/v1'} (${localProbeStatus || (en ? 'workstation/LAN only' : 'poste/LAN uniquement')})`
      : (byok?.cqlEnabled && byok?.cqlApiKey
        ? `direct.api.cql.ca/v1 (${en ? 'Direct BYOK, CA-BC ZDR' : 'Connexion directe BYOK, C.-B. ZDR'})`
        : `/api/ai/chat → api.pharmasoins.ca → direct.api.cql.ca (${en ? 'Demo / de-identified relay' : 'Relais dénominalisé'})`);

    const patCount = vaultPrivacySession?.stats?.patientsCount ?? 0;
    const auditLine = lastPrivacyAudit
      ? (en
        ? `Last turn: ${lastPrivacyAudit.redactionCount} identifier(s) pseudonymized/scrubbed locally (${lastPrivacyAudit.redactedKinds.join(', ') || 'none needed'}) · 0 raw PHI transmitted.`
        : `Dernier échange : ${lastPrivacyAudit.redactionCount} identifiant(s) pseudonymisé(s)/retiré(s) localement (${lastPrivacyAudit.redactedKinds.join(', ') || 'aucun requis'}) · 0 RPS brut transmis.`)
      : (en
        ? `${patCount} patient(s) mapped strictly locally to [P-01]… aliases. Real names never leave your browser.`
        : `${patCount} patient(s) remplacé(s) localement par des alias [P-01]…. Les vrais noms ne quittent jamais votre navigateur.`);

    drawer.replaceChildren(
      el('div', 'assistant-privacy-row', `${en ? 'Active route: ' : 'Voie active : '}${routeText}`),
      el('div', 'assistant-privacy-row small', auditLine),
      el('div', 'assistant-privacy-row small muted', en
        ? 'Law 25 & OPQ guardrails: ephemeral browser-only chat (cleared on vault lock), explicit checkbox confirmation required before any vault edit, permanent patient/case deletion disabled.'
        : 'Garde-fous Loi 25 & OPQ : historique éphémère en mémoire (effacé au verrouillage), approbation explicite par cases à cocher avant toute modification, suppression définitive de dossier bloquée.'),
    );
  }

  function renderSidebar() {
    const en = isEn();
    const shell = q('assistant-shell');
    const toggleBtn = q('assistant-sidebar-toggle');
    if (shell) shell.classList.toggle('is-sidebar-collapsed', sidebarCollapsed);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(!sidebarCollapsed));
      toggleBtn.title = sidebarCollapsed
        ? (en ? 'Show sidebar' : 'Afficher le panneau latéral')
        : (en ? 'Hide sidebar' : 'Masquer le panneau latéral');
    }

    const listEl = q('assistant-sessions-list');
    if (listEl) {
      const items = sessions.map((s) => {
        const row = el('div', `assistant-session-item${s.id === activeSessionId ? ' is-active' : ''}`);
        const btn = el('button', 'assistant-session-btn', s.title);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          activeSessionId = s.id;
          renderMessages();
          renderSidebar();
        });
        row.append(btn);
        if (sessions.length > 1) {
          const del = el('button', 'ghost compact-btn assistant-session-del', '×');
          del.type = 'button';
          del.setAttribute('aria-label', en ? 'Delete conversation' : 'Supprimer la conversation');
          del.addEventListener('click', (ev) => {
            ev.stopPropagation();
            sessions = sessions.filter((x) => x.id !== s.id);
            if (activeSessionId === s.id) activeSessionId = sessions[0]?.id || '';
            if (!sessions.length) createSession();
            renderSidebar();
            renderMessages();
          });
          row.append(del);
        }
        return row;
      });
      listEl.replaceChildren(...items);
    }

    const quickEl = q('assistant-quick-list');
    if (quickEl) {
      const btns = STARTER_PROMPTS.map((sp) => {
        const btn = el('button', 'assistant-quick-btn', en ? sp.enTitle : sp.frTitle);
        btn.type = 'button';
        btn.addEventListener('click', () => {
          void sendPrompt(en ? sp.enPrompt : sp.frPrompt);
        });
        return btn;
      });
      quickEl.replaceChildren(...btns);
    }
  }

  function buildActionPlanCard(msg) {
    const en = isEn();
    const plan = msg.plan;
    const card = el('div', `assistant-action-card${plan.applied ? ' is-applied' : ''}`);
    card.dataset.planCard = msg.id;

    const head = el('div', 'assistant-action-card-head');
    head.append(
      el('strong', '', en ? 'Proposed action plan (approval required)' : 'Plan d’actions proposé (approbation requise)'),
      el('span', 'assistant-law-pill', en ? 'Law 25 art. 12.1' : 'Loi 25 art. 12.1'),
    );
    const summaryP = el('p', 'small muted assistant-action-summary', plan.summary);

    const list = el('div', 'assistant-action-list');
    for (const act of plan.actions) {
      const row = el('div', `assistant-action-item is-${act.status || 'pending'}`);
      const labelEl = el('label', 'assistant-action-check-wrap');
      const cb = el('input', 'assistant-action-checkbox');
      cb.type = 'checkbox';
      cb.checked = act.checked !== false;
      cb.disabled = Boolean(plan.applied || plan.applying || act.status === 'done');
      cb.addEventListener('change', () => {
        act.checked = cb.checked;
        renderMessages();
      });
      const textWrap = el('span', 'assistant-action-item-text');
      textWrap.append(el('strong', 'small', act.label));
      if (act.detail) textWrap.append(el('span', 'small muted', act.detail));
      labelEl.append(cb, textWrap);
      row.append(labelEl);

      const right = el('div', 'assistant-action-item-right');
      if (act.status === 'done') {
        right.append(el('span', 'assistant-action-status is-done', en ? '✓ Applied' : '✓ Appliqué'));
      } else if (act.status === 'error') {
        right.append(el('span', 'assistant-action-status is-error', act.error || (en ? 'Error' : 'Erreur')));
      }
      if (act.link) {
        const openBtn = el('button', 'ghost compact-btn', en ? 'Open →' : 'Ouvrir →');
        openBtn.type = 'button';
        openBtn.addEventListener('click', () => {
          void options.onOpenLinkedRecord?.(act.link);
        });
        right.append(openBtn);
      }
      row.append(right);
      list.append(row);
    }

    const foot = el('div', 'assistant-action-card-foot');
    const selectedCount = plan.actions.filter((a) => a.checked !== false && a.status !== 'done').length;
    const actor = options.getActiveStaffActor?.();
    const actorTxt = actor?.name
      ? (en ? `Recorded under: ${actor.name}` : `Enregistré au nom de : ${actor.name}`)
      : (en ? 'Select a staff member to sign edits' : 'Sélectionnez un membre de l’équipe pour signer');

    if (plan.applied) {
      foot.append(el('span', 'small assistant-action-done-msg', plan.applyMessage || (en ? 'Approved changes applied to local vault.' : 'Modifications approuvées appliquées au dossier local.')));
    } else if (plan.cancelled) {
      foot.append(el('span', 'small muted', en ? 'Cancelled — no changes made.' : 'Annulé — aucune modification effectuée.'));
    } else {
      const applyBtn = el(
        'button',
        'primary compact-btn assistant-apply-btn',
        plan.applying
          ? (en ? 'Applying…' : 'Application…')
          : (en ? `Apply checked (${selectedCount})` : `Appliquer les actions cochées (${selectedCount})`),
      );
      applyBtn.type = 'button';
      applyBtn.disabled = Boolean(plan.applying || selectedCount === 0);
      applyBtn.addEventListener('click', () => { void applyPlan(msg); });

      const cancelBtn = el('button', 'ghost compact-btn assistant-cancel-plan-btn', en ? 'Cancel' : 'Annuler');
      cancelBtn.type = 'button';
      cancelBtn.disabled = Boolean(plan.applying);
      cancelBtn.addEventListener('click', () => {
        plan.cancelled = true;
        renderMessages();
      });

      foot.append(applyBtn, cancelBtn, el('span', 'small muted assistant-action-actor', actorTxt));
    }

    card.append(head, summaryP, list, foot);
    return card;
  }

  async function applyPlan(msg) {
    const plan = msg.plan;
    if (!plan || plan.applied || plan.applying) return;
    const en = isEn();
    const actor = options.getActiveStaffActor?.();
    if (!actor?.name && typeof options.onRequireStaffActor === 'function') {
      const ok = await options.onRequireStaffActor();
      if (!ok) return;
    }
    plan.applying = true;
    renderMessages();
    const execRes = await executeApprovedActions(plan.actions, {
      api: options.api,
      activeActor: options.getActiveStaffActor?.(),
    });
    for (const r of execRes.results) {
      const target = plan.actions.find((a) => a.id === r.id);
      if (target) {
        target.status = r.ok ? 'done' : 'error';
        target.error = r.error || '';
      }
    }
    plan.applying = false;
    plan.applied = execRes.appliedCount > 0 && execRes.failedCount === 0;
    plan.applyMessage = en
      ? `${execRes.appliedCount} action(s) applied${execRes.failedCount ? `, ${execRes.failedCount} failed` : ''}.`
      : `${execRes.appliedCount} action(s) appliquée(s)${execRes.failedCount ? `, ${execRes.failedCount} échec(s)` : ''}.`;
    await options.onVaultMutated?.(execRes.touchedPanels);
    await refreshVaultContext();
    renderMessages();
  }

  function renderMessages() {
    const host = q('assistant-messages');
    if (!host) return;
    const en = isEn();
    const session = currentSession();

    if (!session.messages.length) {
      const welcome = el('div', 'assistant-welcome');
      welcome.append(
        el('div', 'assistant-welcome-badge', en ? 'Sovereign Quebec Pharmacy AI' : 'IA pharmaceutique souveraine · Québec'),
        el('h3', 'assistant-welcome-title', en ? 'How can I help your pharmacy today?' : 'Comment puis-je aider votre pharmacie aujourd’hui ?'),
        el('p', 'assistant-welcome-sub muted', en
          ? 'Ask clinical questions grounded in Quebec references (OPQ, INESSS, RAMQ, PIQ), summarize overdue follow-ups, or stage bulk cleanups — with Zero-PHI pseudonymization and mandatory pharmacist approval.'
          : 'Posez vos questions cliniques (OPQ, INESSS, RAMQ, PIQ), résumez vos suivis en retard ou préparez des nettoyages en lot — avec pseudonymisation Zéro-PHI et approbation pharmacien obligatoire.'),
      );
      const grid = el('div', 'assistant-welcome-grid');
      for (const sp of STARTER_PROMPTS.slice(0, 4)) {
        const card = el('button', 'assistant-starter-card');
        card.type = 'button';
        card.dataset.starterId = sp.id;
        card.append(
          el('strong', '', en ? sp.enTitle : sp.frTitle),
          el('span', 'small muted', en ? sp.enPrompt : sp.frPrompt),
        );
        card.addEventListener('click', () => {
          void sendPrompt(en ? sp.enPrompt : sp.frPrompt);
        });
        grid.append(card);
      }
      welcome.append(grid);
      host.replaceChildren(welcome);
      updateScrollBottom();
      return;
    }

    const nodes = session.messages.map((msg) => {
      const art = el('article', `assistant-msg is-${msg.role}`);
      art.dataset.msgId = msg.id;

      const meta = el('div', 'assistant-msg-head');
      const who = msg.role === 'user'
        ? (msg.authorName || (en ? 'You' : 'Vous'))
        : (en ? 'Pharmasoins AI' : 'Assistant IA Pharmasoins');
      meta.append(el('strong', 'assistant-msg-author', who));
      if (msg.badge) meta.append(el('span', 'assistant-msg-badge', msg.badge));
      if (msg.redactedNote) meta.append(el('span', 'assistant-msg-privacy-tag', msg.redactedNote));
      if (msg.createdAt) meta.append(el('time', 'small muted', formatTime(msg.createdAt)));
      art.append(meta);

      if (msg.pending) {
        const thinking = el('div', 'assistant-typing', en ? 'Analyzing with Zero-PHI guardrails…' : 'Analyse en cours (garde-fous Zéro-PHI actifs)…');
        art.append(thinking);
        return art;
      }

      if (msg.reasoning) {
        const det = el('details', 'assistant-thinking-details');
        det.append(el('summary', 'small muted', en ? 'Show reasoning' : 'Afficher le raisonnement'));
        const body = el('div', 'assistant-thinking-body small');
        body.textContent = msg.reasoning;
        det.append(body);
        art.append(det);
      }

      if (msg.role === 'user') {
        art.append(el('p', 'assistant-user-text', msg.text));
      } else {
        art.append(renderAssistantMarkdown(document, msg.text));
      }

      if (Array.isArray(msg.allergyAlerts) && msg.allergyAlerts.length > 0) {
        const alertBox = el('div', 'assistant-allergy-box');
        alertBox.append(el('strong', 'small', en ? 'Local allergy alerts (INESSS 2025)' : 'Alertes allergies locales (INESSS 2025)'));
        const ul = el('ul', 'assistant-md-list');
        for (const a of msg.allergyAlerts) {
          ul.append(el('li', 'small', a.message));
        }
        alertBox.append(ul);
        art.append(alertBox);
      }

      if (Array.isArray(msg.clinicalReferences) && msg.clinicalReferences.length > 0) {
        const refsBox = el('div', 'assistant-refs-box');
        refsBox.append(el('strong', 'small', en ? 'Quebec clinical sources (verify at source)' : 'Sources cliniques Québec (à vérifier à la source)'));
        const ul = el('ul', 'assistant-refs-list');
        for (const r of msg.clinicalReferences) {
          const li = el('li', 'small');
          const txt = [r.title, r.source, r.date].filter(Boolean).join(' · ');
          li.textContent = `${txt}${r.verified ? '' : (en ? ' (auto-curated)' : ' (curation auto — à valider)')}`;
          ul.append(li);
        }
        refsBox.append(ul);
        art.append(refsBox);
      }

      if (Array.isArray(msg.rejectedActions) && msg.rejectedActions.length > 0) {
        const rej = el('div', 'assistant-rejected-box small');
        rej.append(el('strong', '', en ? 'Blocked by safety policy:' : 'Bloqué par la politique de sécurité :'));
        for (const item of msg.rejectedActions) {
          rej.append(el('div', '', `• ${item.reason}`));
        }
        art.append(rej);
      }

      if (msg.plan) {
        art.append(buildActionPlanCard(msg));
      }

      return art;
    });

    host.replaceChildren(...nodes);
    scrollToBottom();
  }

  function updateScrollBottom() {
    const list = q('assistant-messages');
    const btn = q('assistant-scroll-bottom-btn');
    if (!list || !btn) return;
    const dist = list.scrollHeight - list.scrollTop - list.clientHeight;
    btn.hidden = dist <= 96;
  }

  function scrollToBottom() {
    const list = q('assistant-messages');
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    updateScrollBottom();
  }

  function setBusyState(nextBusy) {
    busy = nextBusy;
    const sendBtn = q('assistant-send-btn');
    const stopBtn = q('assistant-stop-btn');
    const input = q('assistant-composer-input');
    if (sendBtn) sendBtn.hidden = busy;
    if (stopBtn) stopBtn.hidden = !busy;
    if (input) input.disabled = busy;
  }

  async function callConnectedModel({ outboundMessages, latestScrubbedUserText, language, signal }) {
    const byok = options.getByokConfig?.();

    // 1. Local server (Ollama / LM Studio / vLLM on localhost)
    if (prefs.provider === 'local') {
      const localVariant = LOCAL_VARIANTS.find((v) => v.id === prefs.localVariant) || LOCAL_VARIANTS[0];
      if (!prefs.localModel) {
        return { ok: false, fallbackReason: isEn() ? 'No local model selected' : 'Aucun modèle local sélectionné' };
      }
      const res = await options.callLocalByok?.({
        config: { ...(byok || {}), localModel: prefs.localModel },
        messages: outboundMessages,
        model: prefs.localModel,
        temperature: localVariant.temp,
        maxTokens: 4096,
        jsonMode: false,
        signal,
      });
      if (res?.ok) {
        return {
          ok: true,
          text: res.text || '',
          reasoning: res.reasoning || '',
          badge: `${res.model || prefs.localModel} · ${isEn() ? 'Local' : 'Local'}`,
          clinicalReferences: [],
          allergyAlerts: [],
        };
      }
      return {
        ok: false,
        aborted: res?.error === 'ABORTED',
        fallbackReason: res?.message || (isEn() ? 'Local server unavailable' : 'Serveur local indisponible'),
      };
    }

    // 2. Mode 2 Direct CQL BYOK (browser -> direct.api.cql.ca/v1) when configured
    if (byok?.cqlEnabled && byok?.cqlApiKey) {
      const res = await options.callCqlByok?.({
        config: byok,
        messages: outboundMessages,
        model: prefs.cqlModel,
        reasoningEffort: prefs.cqlVariant,
        temperature: 0.15,
        maxTokens: 4096,
        jsonMode: false,
        signal,
      });
      if (res?.ok) {
        return {
          ok: true,
          text: res.text || '',
          reasoning: '',
          badge: `${res.model || prefs.cqlModel} · ${prefs.cqlVariant} · CQL BYOK`,
          clinicalReferences: [],
          allergyAlerts: [],
        };
      }
      return {
        ok: false,
        aborted: res?.error === 'ABORTED',
        fallbackReason: res?.message || (isEn() ? 'Direct CQL error' : 'Erreur CQL directe'),
      };
    }

    // 3. Mode 1 / Sovereign Proxy (/api/ai/chat -> api.pharmasoins.ca -> direct.api.cql.ca)
    try {
      const fetchAi = options.fetchAiWithTimeout || fetch;
      const response = await fetchAi('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          messages: outboundMessages,
          model: prefs.cqlModel,
          reasoningEffort: prefs.cqlVariant,
          language,
          includeClinicalRag: isLikelyClinicalQuestion(latestScrubbedUserText),
        }),
        signal,
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) {
        return {
          ok: true,
          text: data.text || '',
          reasoning: '',
          badge: `${data.model || prefs.cqlModel} · ${data.reasoningEffort || prefs.cqlVariant} · CQL CA`,
          clinicalReferences: Array.isArray(data.clinicalReferences) ? data.clinicalReferences : [],
          allergyAlerts: Array.isArray(data.allergyScreening?.alerts) ? data.allergyScreening.alerts : [],
        };
      }
      return {
        ok: false,
        fallbackReason: data?.message || (data?.code === 'cql-not-configured'
          ? (isEn() ? 'CQL key not configured on local preview' : 'Clé CQL non configurée sur cet aperçu local')
          : (isEn() ? 'CQL relay unavailable' : 'Relais CQL indisponible')),
      };
    } catch (err) {
      return {
        ok: false,
        aborted: err?.name === 'AbortError',
        fallbackReason: isEn() ? 'AI server unreachable' : 'Serveur IA inaccessible',
      };
    }
  }

  async function sendPrompt(rawText) {
    const clean = String(rawText ?? '').trim();
    if (!clean || busy) return;
    const en = isEn();
    const session = currentSession();
    if (!vaultPrivacySession) await refreshVaultContext();
    else await refreshVaultContext();

    if (session.messages.length === 0) {
      session.title = clean.slice(0, 44) + (clean.length > 44 ? '…' : '');
    }

    // ALWAYS pseudonymize/scrub user input locally BEFORE sending anywhere
    const scrub = vaultPrivacySession.scrubPrompt(clean);
    lastPrivacyAudit = {
      redactionCount: scrub.redactionCount,
      redactedKinds: scrub.redactedKinds,
    };
    renderPrivacyDrawer();

    const actor = options.getActiveStaffActor?.();
    const userMsg = {
      id: `m-u-${Date.now()}`,
      role: 'user',
      authorName: actor?.name || '',
      text: clean,
      scrubbedText: scrub.text,
      redactedNote: scrub.redactionCount > 0
        ? (en ? `${scrub.redactionCount} identifier(s) pseudonymized` : `${scrub.redactionCount} identifiant(s) pseudonymisé(s)`)
        : '',
      createdAt: Date.now(),
    };
    const pendingMsg = {
      id: `m-a-${Date.now() + 1}`,
      role: 'assistant',
      pending: true,
      text: '',
      createdAt: Date.now(),
    };
    session.messages.push(userMsg, pendingMsg);
    renderSidebar();
    renderMessages();

    const input = q('assistant-composer-input');
    if (input) input.value = '';

    activeAbort = typeof AbortController === 'function' ? new AbortController() : null;
    setBusyState(true);

    try {
      const language = en ? 'en' : 'fr';
      const systemPrompt = buildAssistantSystemPrompt(vaultPrivacySession, { language });
      const historyTurns = session.messages
        .filter((m) => !m.pending)
        .slice(-12)
        .map((m) => ({
          role: m.role,
          content: m.role === 'user' ? (m.scrubbedText || vaultPrivacySession.scrubPrompt(m.text).text) : (m.scrubbedText || m.text),
        }));
      const outboundMessages = [{ role: 'system', content: systemPrompt }, ...historyTurns];

      const aiRes = await callConnectedModel({
        outboundMessages,
        latestScrubbedUserText: scrub.text,
        language,
        signal: activeAbort?.signal,
      });

      let rawReplyText = '';
      let badge = '';
      let reasoning = '';
      let clinicalReferences = [];
      let allergyAlerts = [];

      if (aiRes.ok) {
        rawReplyText = aiRes.text;
        badge = aiRes.badge;
        reasoning = aiRes.reasoning || '';
        clinicalReferences = aiRes.clinicalReferences || [];
        allergyAlerts = aiRes.allergyAlerts || [];
      } else if (aiRes.aborted) {
        rawReplyText = en ? '_Generation stopped._' : '_Génération interrompue._';
        badge = en ? 'Stopped' : 'Interrompu';
      } else {
        const offline = buildOfflineAssistantReply(clean, vaultPrivacySession, {
          language,
          reason: aiRes.fallbackReason,
        });
        rawReplyText = offline.text;
        badge = en ? 'Local deterministic mode' : 'Mode local déterministe';
      }

      const { displayMarkdown, plan, rejected } = parseAndValidateActionPlan(
        rawReplyText,
        vaultPrivacySession,
        { language },
      );
      const rehydratedMarkdown = vaultPrivacySession.rehydrateDisplayText(displayMarkdown);

      Object.assign(pendingMsg, {
        pending: false,
        text: rehydratedMarkdown,
        scrubbedText: displayMarkdown,
        reasoning: reasoning ? vaultPrivacySession.rehydrateDisplayText(reasoning) : '',
        badge,
        plan,
        rejectedActions: rejected,
        clinicalReferences,
        allergyAlerts,
        createdAt: Date.now(),
      });
    } finally {
      activeAbort = null;
      setBusyState(false);
      renderMessages();
      q('assistant-composer-input')?.focus?.();
    }
  }

  function bindEvents() {
    q('assistant-sidebar-toggle')?.addEventListener('click', () => {
      sidebarCollapsed = !sidebarCollapsed;
      renderSidebar();
    });

    q('assistant-new-chat-btn')?.addEventListener('click', () => {
      createSession();
      renderSidebar();
      renderMessages();
      q('assistant-composer-input')?.focus?.();
    });

    q('assistant-refresh-ctx-btn')?.addEventListener('click', () => {
      void refreshVaultContext();
    });

    q('assistant-provider-select')?.addEventListener('change', (ev) => {
      prefs.provider = ev.target?.value === 'local' ? 'local' : 'cql';
      savePrefs();
      syncModelControls();
      renderPrivacyDrawer();
      if (prefs.provider === 'local' && localModels.length === 0) {
        void probeLocalModels();
      }
    });

    q('assistant-model-select')?.addEventListener('change', (ev) => {
      const val = String(ev.target?.value || '').trim();
      if (prefs.provider === 'cql' && CQL_MODELS.some((m) => m.id === val)) {
        prefs.cqlModel = val;
      } else if (prefs.provider === 'local' && val) {
        prefs.localModel = val;
      }
      savePrefs();
    });

    q('assistant-variant-select')?.addEventListener('change', (ev) => {
      const val = String(ev.target?.value || '').trim();
      if (prefs.provider === 'cql' && CQL_VARIANTS.some((v) => v.id === val)) {
        prefs.cqlVariant = val;
      } else if (prefs.provider === 'local' && LOCAL_VARIANTS.some((v) => v.id === val)) {
        prefs.localVariant = val;
      }
      savePrefs();
    });

    q('assistant-refresh-models-btn')?.addEventListener('click', () => {
      void probeLocalModels();
    });

    q('assistant-privacy-pill')?.addEventListener('click', () => {
      privacyDrawerOpen = !privacyDrawerOpen;
      renderPrivacyDrawer();
    });

    q('assistant-clear-btn')?.addEventListener('click', () => {
      const s = currentSession();
      s.messages = [];
      s.title = isEn() ? 'New conversation' : 'Nouvelle conversation';
      lastPrivacyAudit = null;
      renderSidebar();
      renderMessages();
      renderPrivacyDrawer();
    });

    q('assistant-messages')?.addEventListener('scroll', () => {
      updateScrollBottom();
    });

    q('assistant-scroll-bottom-btn')?.addEventListener('click', () => {
      scrollToBottom();
    });

    q('assistant-stop-btn')?.addEventListener('click', () => {
      activeAbort?.abort?.();
    });

    q('assistant-settings-link')?.addEventListener('click', () => {
      options.onOpenAiSettings?.();
    });

    q('assistant-composer-input')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        void sendPrompt(ev.currentTarget.value);
      }
    });

    q('assistant-composer-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void sendPrompt(q('assistant-composer-input')?.value || '');
    });
  }

  async function activate() {
    await refreshVaultContext();
    syncModelControls();
    renderSidebar();
    renderMessages();
    if (prefs.provider === 'local' && localModels.length === 0) {
      void probeLocalModels();
    }
    q('assistant-composer-input')?.focus?.();
  }

  function reset() {
    activeAbort?.abort?.();
    activeAbort = null;
    busy = false;
    sessions = [];
    activeSessionId = '';
    vaultPrivacySession = null;
    lastPrivacyAudit = null;
    privacyDrawerOpen = false;
    createSession();
    syncModelControls();
    renderSidebar();
    renderMessages();
    renderPrivacyDrawer();
  }

  loadPrefs();
  createSession();
  buildSkeleton();
  syncModelControls();
  renderSidebar();
  renderMessages();

  window.addEventListener('pharmasoins:langchange', () => {
    buildSkeleton();
    syncModelControls();
    renderScopeMetrics();
    renderPrivacyDrawer();
    renderSidebar();
    renderMessages();
  });

  return { activate, refresh: refreshVaultContext, reset };
}
