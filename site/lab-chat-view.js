// Private lab chat ("Clavardage") and Team Agenda ("Agenda d'équipe") for the Pharmasoins dashboard.
// All discussions, stickies, dated team agenda notes, and linked record cards stay strictly inside
// the pharmacy's local encrypted PharmacyVault. Pure DOM APIs (zero innerHTML, zero inline styles).

import {
  buildMonthCalendarCells,
  buildWeekDays,
  filterAgendaItems,
  formatAgendaDateHeading,
  formatCreatedStamp,
  formatMonthTitle,
  formatShortAgendaDate,
  isAgendaItemDone,
  isValidIsoDate,
  localIsoDate,
  parseIsoDateLocal,
  shiftIsoDate,
  summarizeAgendaByDate,
} from './lab-chat-agenda-utils.js?v=20261228-w8';

const ROLE_LABELS_FR = Object.freeze({
  pharmacist: 'Pharmacien',
  atp: 'Tech / ATP',
  intern: 'Interne',
  resident: 'Résident',
  student: 'Étudiant',
  admin: 'Admin',
});

const ROLE_LABELS_EN = Object.freeze({
  pharmacist: 'Pharmacist',
  atp: 'Tech / PTA',
  intern: 'Intern',
  resident: 'Resident',
  student: 'Student',
  admin: 'Admin',
});

const KIND_LABELS_FR = Object.freeze({
  consultation: 'Consultation',
  followup: 'Suivi',
  vaccination: 'Vaccination',
});

const KIND_LABELS_EN = Object.freeze({
  consultation: 'Consultation',
  followup: 'Follow-up',
  vaccination: 'Vaccination',
});

const ASSIGNEE_LABELS_FR = Object.freeze({
  comptoir: 'Comptoir',
  atp: 'Tech / ATP',
  pharmacist: 'Pharmacien',
});

const ASSIGNEE_LABELS_EN = Object.freeze({
  comptoir: 'Counter',
  atp: 'Tech / PTA',
  pharmacist: 'Pharmacist',
});

const SHIFT_LABELS_FR = Object.freeze({
  am: 'Matin',
  pm: 'Après-midi',
  evening: 'Soir',
});

const SHIFT_LABELS_EN = Object.freeze({
  am: 'Morning',
  pm: 'Afternoon',
  evening: 'Evening',
});

// Monday-first weekday headers matching Horaire (#month-calendar)
const WEEKDAYS_FR = Object.freeze(['LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM', 'DIM']);
const WEEKDAYS_EN = Object.freeze(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);
const STICKY_COLORS = Object.freeze(['amber', 'blue', 'teal', 'rose']);

function isEn() {
  return window.pharmasoinsSiteLang?.get?.() === 'en' || document.documentElement?.lang === 'en';
}

function el(tag, className = '', textContent = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent !== undefined && textContent !== null && textContent !== '') {
    node.textContent = String(textContent);
  }
  return node;
}

function roleLabel(role) {
  const map = isEn() ? ROLE_LABELS_EN : ROLE_LABELS_FR;
  return role && Object.hasOwn(map, role) ? map[role] : '';
}

function kindLabel(kind) {
  const map = isEn() ? KIND_LABELS_EN : KIND_LABELS_FR;
  return kind && Object.hasOwn(map, kind) ? map[kind] : kind;
}

function assigneeLabel(role) {
  const map = isEn() ? ASSIGNEE_LABELS_EN : ASSIGNEE_LABELS_FR;
  return role && Object.hasOwn(map, role) ? map[role] : '';
}

function shiftLabel(slot) {
  const map = isEn() ? SHIFT_LABELS_EN : SHIFT_LABELS_FR;
  return slot && Object.hasOwn(map, slot) ? map[slot] : '';
}

function formatMessageTime(ts) {
  if (!ts) return '';
  try {
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const today = new Date();
    const sameDay = d.getFullYear() === today.getFullYear()
      && d.getMonth() === today.getMonth()
      && d.getDate() === today.getDate();
    if (sameDay) {
      return d.toLocaleTimeString(isEn() ? 'en-CA' : 'fr-CA', { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString(isEn() ? 'en-CA' : 'fr-CA', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function linkKey(link) {
  return `${link?.kind || ''}:${link?.subKind || ''}:${link?.recordId || ''}`;
}

export function mountLabChatView(container, options = {}) {
  if (!container) return null;

  let chatState = { tabs: [], messages: [], stickies: [], updatedAt: 0 };
  let staffRoster = [];
  let activeVaultActor = null;
  let workspaceMode = 'chat'; // 'chat' | 'agenda'
  let tabFilter = 'active';
  let msgFilter = 'all'; // 'all' | 'tasks' | 'urgent'
  let activeTabId = 'lab-general';
  let pendingLinks = [];
  let linkPickerOpen = false;
  let linkCategory = 'all';
  let linkSearch = '';
  let linkOptions = { consultations: [], followups: [], vaccinations: [] };
  let renameOpen = false;
  let newTabOpen = false;
  let identityFormOpen = false;
  let stickyFormOpen = false;
  let stickyColor = 'amber';
  let composeIsTask = false;
  let composeUrgent = false;
  let composeAssignee = 'comptoir';
  let composeDueDate = '';
  let schedulePopoverMsgId = '';

  // Team agenda ("Agenda d'équipe") state
  const initToday = localIsoDate();
  const initParsed = parseIsoDateLocal(initToday) || new Date();
  let agendaSelectedDate = initToday;
  let agendaCalYear = initParsed.getFullYear();
  let agendaCalMonth = initParsed.getMonth();
  let agendaView = 'day'; // 'day' | 'week' | 'month' | 'list'
  let agendaStatusFilter = 'open'; // 'open' | 'all' | 'done'
  let agendaRoleFilter = 'all'; // 'all' | 'pharmacist' | 'atp' | 'comptoir' | 'urgent'
  let agendaQuery = '';
  let agendaAssignee = 'comptoir';
  let agendaShift = '';
  let agendaUrgent = false;
  let agendaPendingLinks = [];
  let agendaMoveMsgId = '';

  let senderStore = { activeId: '', activeSource: '', activeName: '', activeRole: '', localSenders: [] };
  let readCursors = {};
  let localSessionId = '';
  let scopePrefix = '';
  let userOverrodeStaff = false;
  let loadSeq = 0;

  function helpers() {
    return options.getChatHelpers?.() ?? null;
  }

  function ensureLocalScope() {
    const h = helpers();
    const scope = options.getVaultScope?.() ?? {};
    const nextPrefix = h?.getChatStoragePrefix?.(scope.vaultId || '', scope.adapterKind || 'local')
      || `pharmasoins.chat.v1.${scope.vaultId || 'default'}.${scope.adapterKind || 'local'}`;
    if (nextPrefix !== scopePrefix) {
      scopePrefix = nextPrefix;
      localSessionId = h?.getOrCreateLocalChatSessionId?.(scopePrefix) || `poste-${Date.now()}`;
      readCursors = h?.loadLocalChatReadCursors?.(scopePrefix) || {};
      senderStore = h?.loadLocalChatSenders?.(scopePrefix) || {
        activeId: '', activeSource: '', activeName: '', activeRole: '', localSenders: [],
      };
      userOverrodeStaff = Boolean(senderStore.activeSource === 'local' && senderStore.activeName);
    }
    return { scopePrefix, localSessionId };
  }

  function persistSenders() {
    const h = helpers();
    if (scopePrefix && h?.saveLocalChatSenders) {
      senderStore = h.saveLocalChatSenders(scopePrefix, senderStore);
    }
  }

  function persistReadCursors() {
    const h = helpers();
    if (scopePrefix && h?.saveLocalChatReadCursors) {
      readCursors = h.saveLocalChatReadCursors(scopePrefix, readCursors);
    }
  }

  // Defaults seamlessly to the active Pharmasoins session user (from "Choisir un utilisateur"),
  // then saved workstation quick-switch, then first registered staff member.
  function resolveActiveSender() {
    if (senderStore.activeName && userOverrodeStaff) {
      if (senderStore.activeSource === 'staff') {
        const matched = staffRoster.find((m) => m.id === senderStore.activeId);
        if (matched) {
          return { source: 'staff', id: matched.id, name: matched.name, role: matched.role || '' };
        }
      } else {
        return {
          source: 'local',
          id: senderStore.activeId || senderStore.activeName,
          name: senderStore.activeName,
          role: senderStore.activeRole || '',
        };
      }
    }
    if (activeVaultActor?.name) {
      return {
        source: 'staff',
        id: activeVaultActor.id || '',
        name: activeVaultActor.name,
        role: activeVaultActor.role || '',
      };
    }
    if (senderStore.activeName) {
      if (senderStore.activeSource === 'staff') {
        const matched = staffRoster.find((m) => m.id === senderStore.activeId);
        if (matched) {
          return { source: 'staff', id: matched.id, name: matched.name, role: matched.role || '' };
        }
      } else {
        return {
          source: 'local',
          id: senderStore.activeId || senderStore.activeName,
          name: senderStore.activeName,
          role: senderStore.activeRole || '',
        };
      }
    }
    const firstStaff = staffRoster.find((m) => m?.name && m.active !== false);
    if (firstStaff) {
      return { source: 'staff', id: firstStaff.id, name: firstStaff.name, role: firstStaff.role || '' };
    }
    return null;
  }

  function selectSender(sender, { explicit = true } = {}) {
    if (!sender?.name) return;
    if (explicit) {
      userOverrodeStaff = !(activeVaultActor?.name && sender.source === 'staff' && sender.id === activeVaultActor.id);
    }
    senderStore = {
      ...senderStore,
      activeSource: sender.source === 'staff' ? 'staff' : 'local',
      activeId: sender.id || sender.name,
      activeName: sender.name,
      activeRole: sender.role || '',
    };
    if (sender.source === 'local') {
      const idx = senderStore.localSenders.findIndex(
        (s) => s.id === senderStore.activeId || s.name.toLowerCase() === sender.name.toLowerCase(),
      );
      const entry = {
        id: idx >= 0 ? senderStore.localSenders[idx].id : (sender.id || `local-${Date.now().toString(36)}`),
        name: sender.name,
        role: sender.role || '',
        lastUsedAt: Date.now(),
      };
      senderStore.activeId = entry.id;
      const next = [...senderStore.localSenders];
      if (idx >= 0) next[idx] = entry;
      else next.unshift(entry);
      senderStore.localSenders = next.slice(0, 12);
    }
    persistSenders();
  }

  function computeUnread() {
    ensureLocalScope();
    const h = helpers();
    if (h?.computeChatUnreadSummary) {
      return h.computeChatUnreadSummary(chatState, {
        sessionId: localSessionId,
        readCursors,
        todayIso: localIsoDate(),
      });
    }
    return {
      total: 0,
      byTab: {},
      latestByTab: {},
      openTasks: 0,
      urgentUnread: 0,
      stickyCount: 0,
      stickyColors: [],
      agendaTodayOpen: 0,
      agendaOverdue: 0,
      agendaUpcoming: 0,
    };
  }

  function markTabRead(tabId, upToTs = 0) {
    if (!tabId) return false;
    ensureLocalScope();
    const tabMessages = chatState.messages.filter((m) => m.tabId === tabId);
    const maxTs = Math.max(
      Number(upToTs) || 0,
      ...tabMessages.map((m) => Number(m.createdAt) || 0),
    );
    if (!maxTs) return false;
    const prev = Number(readCursors[tabId]) || 0;
    if (maxTs <= prev) return false;
    readCursors = { ...readCursors, [tabId]: maxTs };
    persistReadCursors();
    return true;
  }

  function notifyUnread() {
    const summary = computeUnread();
    options.onUnreadChange?.(summary);
    return summary;
  }

  function archivedTabIdSet() {
    return new Set((chatState.tabs || []).filter((t) => t.archived).map((t) => t.id));
  }

  function filteredTabs() {
    return (chatState.tabs || [])
      .filter((t) => (tabFilter === 'archived' ? Boolean(t.archived) : !t.archived))
      .slice()
      .sort((a, b) => {
        if (a.id === 'lab-general' && !a.archived) return -1;
        if (b.id === 'lab-general' && !b.archived) return 1;
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      });
  }

  function currentTab() {
    const all = chatState.tabs || [];
    const exact = all.find((t) => t.id === activeTabId);
    if (exact && (tabFilter === 'archived' ? Boolean(exact.archived) : !exact.archived)) {
      return exact;
    }
    const list = filteredTabs();
    if (list.length > 0) {
      activeTabId = list[0].id;
      return list[0];
    }
    return null;
  }

  function selectAgendaDate(iso) {
    if (!isValidIsoDate(iso)) return;
    agendaSelectedDate = iso;
    const parsed = parseIsoDateLocal(iso);
    if (parsed) {
      agendaCalYear = parsed.getFullYear();
      agendaCalMonth = parsed.getMonth();
    }
    const dateInput = q('chat-agenda-date');
    if (dateInput) dateInput.value = iso;
  }

  function openAgendaOnDate(iso = '') {
    workspaceMode = 'agenda';
    linkPickerOpen = false;
    schedulePopoverMsgId = '';
    agendaMoveMsgId = '';
    if (isValidIsoDate(iso)) selectAgendaDate(iso);
    if (typeof options.onSwitchWorkspaceMode === 'function') {
      options.onSwitchWorkspaceMode('agenda');
    } else {
      render();
    }
  }

  function activePendingLinks() {
    return workspaceMode === 'agenda' ? agendaPendingLinks : pendingLinks;
  }

  function setActivePendingLinks(next) {
    if (workspaceMode === 'agenda') agendaPendingLinks = next;
    else pendingLinks = next;
  }

  function buildSkeleton() {
    const en = isEn();
    container.replaceChildren();

    const shell = el('div', 'chat-workspace-shell');

    // Compact single-line header: View title + inline slim Author quick-switch strip
    const topbar = el('div', 'chat-workspace-topbar');
    const title = el('h2', 'chat-workspace-title', en ? 'Team chat' : 'Clavardage');
    title.id = 'chat-panel-title';

    const senderBar = el('div', 'chat-sender-bar');
    senderBar.id = 'chat-sender-bar';
    const senderPrefix = el('span', 'chat-sender-prefix small muted', en ? 'By:' : 'Par :');
    senderPrefix.id = 'chat-sender-prefix';
    const senderPills = el('div', 'chat-sender-pills');
    senderPills.id = 'chat-sender-pills';
    senderPills.setAttribute('role', 'group');
    senderPills.setAttribute('aria-label', en ? 'Quick-switch author' : 'Auteur sur ce poste');

    // Compact inline add-author / first-use form (single row, never a giant block)
    const identityForm = el('form', 'chat-identity-inline');
    identityForm.id = 'chat-identity-prompt';
    identityForm.hidden = true;
    const idName = el('input', 'chat-sender-inline-input');
    idName.type = 'text';
    idName.id = 'chat-sender-name-input';
    idName.maxLength = 120;
    idName.placeholder = en ? 'Name / initials…' : 'Prénom / initiales…';
    idName.autocomplete = 'off';
    const idRole = el('select', 'chat-sender-inline-role');
    idRole.id = 'chat-sender-role-select';
    idRole.setAttribute('aria-label', en ? 'Role (optional)' : 'Rôle (optionnel)');
    for (const [val, txt] of [['', 'Rôle'], ['pharmacist', 'Pharmacien'], ['atp', 'Tech / ATP']]) {
      const opt = el('option', '', txt);
      opt.value = val;
      idRole.append(opt);
    }
    const idSave = el('button', 'primary compact-btn', 'OK');
    idSave.type = 'submit';
    idSave.id = 'chat-sender-save-btn';
    const idCancel = el('button', 'ghost compact-btn', '×');
    idCancel.type = 'button';
    idCancel.id = 'chat-sender-cancel-btn';
    idCancel.setAttribute('aria-label', en ? 'Cancel' : 'Annuler');
    identityForm.append(idName, idRole, idSave, idCancel);

    senderBar.append(senderPrefix, senderPills, identityForm);
    topbar.append(title, senderBar);

    // Shared local record link picker
    const linkPicker = el('div', 'chat-link-picker');
    linkPicker.id = 'chat-link-picker';
    linkPicker.hidden = true;
    const lpHead = el('div', 'chat-link-picker-head');
    const lpFilters = el('div', 'chat-link-picker-filters');
    for (const [k, label] of [['all', 'Tous'], ['consultation', 'Consultations'], ['followup', 'Suivis'], ['vaccination', 'Vaccination']]) {
      const btn = el('button', 'secondary compact-btn chat-link-cat-btn', label);
      btn.type = 'button';
      btn.dataset.linkCat = k;
      btn.setAttribute('aria-pressed', String(k === 'all'));
      lpFilters.append(btn);
    }
    const lpSearch = el('input', 'chat-link-search');
    lpSearch.type = 'search';
    lpSearch.id = 'chat-link-search';
    lpSearch.placeholder = 'Rechercher un dossier local…';
    lpSearch.autocomplete = 'off';
    const lpClose = el('button', 'secondary compact-btn', 'Fermer');
    lpClose.type = 'button';
    lpClose.id = 'chat-link-picker-close';
    lpHead.append(lpFilters, lpSearch, lpClose);
    const lpResults = el('div', 'chat-link-results');
    lpResults.id = 'chat-link-results';
    linkPicker.append(lpHead, lpResults);

    // ---- VIEW 1: CLAVARDAGE (DISCUSSIONS) ----
    const layout = el('div', 'chat-layout');
    layout.id = 'chat-discussions-pane';

    const sidebar = el('aside', 'chat-sidebar');
    const filterBar = el('div', 'chat-filter-bar');
    filterBar.id = 'chat-filter-bar';
    filterBar.setAttribute('role', 'group');
    filterBar.setAttribute('aria-label', 'Filtre des discussions');
    const activeFilterBtn = el('button', 'secondary compact-btn chat-filter-btn', 'Actifs (1)');
    activeFilterBtn.type = 'button';
    activeFilterBtn.id = 'chat-filter-active';
    activeFilterBtn.setAttribute('aria-pressed', 'true');
    const archivedFilterBtn = el('button', 'secondary compact-btn chat-filter-btn', 'Archivés (0)');
    archivedFilterBtn.type = 'button';
    archivedFilterBtn.id = 'chat-filter-archived';
    archivedFilterBtn.setAttribute('aria-pressed', 'false');
    filterBar.append(activeFilterBtn, archivedFilterBtn);

    const newTabBtn = el('button', 'primary compact-btn chat-new-tab-btn', '+ Nouvel onglet');
    newTabBtn.type = 'button';
    newTabBtn.id = 'chat-new-tab-btn';

    const newTabForm = el('form', 'chat-inline-form');
    newTabForm.id = 'chat-new-tab-form';
    newTabForm.hidden = true;
    const newTabInput = el('input', '');
    newTabInput.type = 'text';
    newTabInput.id = 'chat-new-tab-input';
    newTabInput.maxLength = 80;
    newTabInput.placeholder = 'Ex. : Piluliers, Comptoir 2…';
    newTabInput.autocomplete = 'off';
    const newTabActions = el('div', 'chat-inline-actions');
    const newTabSubmit = el('button', 'primary compact-btn', 'Créer');
    newTabSubmit.type = 'submit';
    newTabSubmit.id = 'chat-new-tab-submit';
    const newTabCancel = el('button', 'secondary compact-btn', 'Annuler');
    newTabCancel.type = 'button';
    newTabCancel.id = 'chat-new-tab-cancel';
    newTabActions.append(newTabSubmit, newTabCancel);
    newTabForm.append(newTabInput, newTabActions);

    const tabsList = el('div', 'chat-tabs-list');
    tabsList.id = 'chat-tabs-list';
    tabsList.setAttribute('role', 'navigation');
    tabsList.setAttribute('aria-label', 'Conversations du laboratoire');

    sidebar.append(filterBar, newTabBtn, newTabForm, tabsList);

    const main = el('div', 'chat-main');
    const threadHead = el('div', 'chat-thread-head');
    const threadTitleWrap = el('div', 'chat-thread-title-wrap');
    const threadTitle = el('h3', '', 'Laboratoire');
    threadTitle.id = 'chat-active-tab-title';
    const archivedPill = el('span', 'chat-archived-pill', 'Archivé');
    archivedPill.id = 'chat-archived-pill';
    archivedPill.hidden = true;
    threadTitleWrap.append(threadTitle, archivedPill);

    const threadActions = el('div', 'chat-thread-actions');
    const msgFilterBar = el('div', 'chat-msg-filter-bar');
    msgFilterBar.id = 'chat-msg-filter-bar';
    msgFilterBar.setAttribute('role', 'group');
    msgFilterBar.setAttribute('aria-label', 'Filtrer les messages');
    for (const [k, lbl] of [['all', 'Tous'], ['tasks', 'À faire (0)'], ['urgent', 'Urgent']]) {
      const fBtn = el('button', 'secondary compact-btn chat-msg-filter-btn', lbl);
      fBtn.type = 'button';
      fBtn.dataset.msgFilter = k;
      fBtn.setAttribute('aria-pressed', String(k === 'all'));
      msgFilterBar.append(fBtn);
    }
    const stickyToggleBtn = el('button', 'secondary compact-btn', '+ Post-it');
    stickyToggleBtn.type = 'button';
    stickyToggleBtn.id = 'chat-sticky-toggle';
    const renameBtn = el('button', 'secondary compact-btn', 'Renommer');
    renameBtn.type = 'button';
    renameBtn.id = 'chat-rename-tab-btn';
    const archiveBtn = el('button', 'secondary compact-btn', 'Archiver');
    archiveBtn.type = 'button';
    archiveBtn.id = 'chat-archive-tab-btn';
    threadActions.append(msgFilterBar, stickyToggleBtn, renameBtn, archiveBtn);
    threadHead.append(threadTitleWrap, threadActions);

    const stickiesBar = el('div', 'chat-stickies-bar');
    stickiesBar.id = 'chat-stickies-bar';
    stickiesBar.hidden = true;
    const stickyForm = el('form', 'chat-sticky-form');
    stickyForm.id = 'chat-sticky-form';
    stickyForm.hidden = true;
    const stickyInput = el('input', 'chat-sticky-input');
    stickyInput.type = 'text';
    stickyInput.id = 'chat-sticky-input';
    stickyInput.maxLength = 400;
    stickyInput.autocomplete = 'off';
    stickyInput.placeholder = 'Note rapide d’équipe (rupture, frigo, quart de soir…)';
    const stickyColorsWrap = el('div', 'chat-sticky-colors');
    stickyColorsWrap.setAttribute('role', 'group');
    stickyColorsWrap.setAttribute('aria-label', 'Couleur du post-it');
    for (const col of STICKY_COLORS) {
      const dot = el('button', `chat-sticky-color-dot is-${col}`, '');
      dot.type = 'button';
      dot.dataset.stickyColor = col;
      dot.setAttribute('aria-label', col);
      dot.setAttribute('aria-pressed', String(col === stickyColor));
      stickyColorsWrap.append(dot);
    }
    const stickySaveBtn = el('button', 'primary compact-btn', 'Épingler');
    stickySaveBtn.type = 'submit';
    stickySaveBtn.id = 'chat-sticky-save';
    const stickyCancelBtn = el('button', 'ghost compact-btn', 'Annuler');
    stickyCancelBtn.type = 'button';
    stickyCancelBtn.id = 'chat-sticky-cancel';
    stickyForm.append(stickyInput, stickyColorsWrap, stickySaveBtn, stickyCancelBtn);
    const stickiesList = el('div', 'chat-stickies-list');
    stickiesList.id = 'chat-stickies-list';
    stickiesBar.append(stickyForm, stickiesList);

    const renameForm = el('form', 'chat-inline-form chat-rename-form');
    renameForm.id = 'chat-rename-tab-form';
    renameForm.hidden = true;
    const renameInput = el('input', '');
    renameInput.type = 'text';
    renameInput.id = 'chat-rename-tab-input';
    renameInput.maxLength = 80;
    renameInput.autocomplete = 'off';
    const renameSave = el('button', 'primary compact-btn', en ? 'Save' : 'Enregistrer');
    renameSave.type = 'submit';
    renameSave.id = 'chat-rename-tab-save';
    const renameCancel = el('button', 'secondary compact-btn', en ? 'Cancel' : 'Annuler');
    renameCancel.type = 'button';
    renameCancel.id = 'chat-rename-tab-cancel';
    renameForm.append(renameInput, renameSave, renameCancel);

    const pinnedBar = el('div', 'chat-pinned-bar');
    pinnedBar.id = 'chat-pinned-bar';
    pinnedBar.hidden = true;

    const messagesList = el('div', 'chat-messages-list');
    messagesList.id = 'chat-messages-list';
    messagesList.setAttribute('role', 'log');
    messagesList.setAttribute('aria-live', 'polite');

    const emptyState = el('p', 'small muted chat-empty-state', en ? 'No messages in this tab yet.' : 'Aucun message dans cet onglet pour le moment.');
    emptyState.id = 'chat-empty-state';
    emptyState.hidden = true;

    const archivedNotice = el('div', 'chat-archived-notice');
    archivedNotice.id = 'chat-archived-notice';
    archivedNotice.hidden = true;
    const archivedMsg = el('span', 'small', en ? 'This tab is archived. Restore it to write a new message.' : 'Cet onglet est archivé. Restaurez-le pour écrire un nouveau message.');
    archivedMsg.id = 'chat-archived-notice-text';
    const restoreInlineBtn = el('button', 'secondary compact-btn', en ? 'Restore' : 'Restaurer');
    restoreInlineBtn.type = 'button';
    restoreInlineBtn.id = 'chat-restore-inline-btn';
    archivedNotice.append(archivedMsg, restoreInlineBtn);

    const pendingStrip = el('div', 'chat-pending-links');
    pendingStrip.id = 'chat-pending-links';
    pendingStrip.hidden = true;

    const composerForm = el('form', 'chat-composer-form');
    composerForm.id = 'chat-composer-form';
    const composerInput = el('textarea', 'chat-composer-input');
    composerInput.id = 'chat-composer-input';
    composerInput.rows = 2;
    composerInput.maxLength = 2000;
    composerInput.placeholder = 'Écrire un message ou une tâche pour l’équipe… (Entrée pour envoyer)';
    const composerBar = el('div', 'chat-composer-actions');
    const attachBtn = el('button', 'secondary compact-btn', 'Lier un dossier');
    attachBtn.type = 'button';
    attachBtn.id = 'chat-attach-toggle';
    const taskToggleBtn = el('button', 'secondary compact-btn chat-mode-toggle', 'Tâche');
    taskToggleBtn.type = 'button';
    taskToggleBtn.id = 'chat-task-toggle';
    taskToggleBtn.setAttribute('aria-pressed', 'false');
    const assigneeSelect = el('select', 'chat-assignee-select');
    assigneeSelect.id = 'chat-assignee-select';
    assigneeSelect.setAttribute('aria-label', 'Destinataire de la tâche');
    assigneeSelect.hidden = true;
    for (const [val, txt] of [['comptoir', 'Comptoir'], ['atp', 'Tech / ATP'], ['pharmacist', 'Pharmacien']]) {
      const opt = el('option', '', txt);
      opt.value = val;
      assigneeSelect.append(opt);
    }
    const composerDueWrap = el('label', 'chat-composer-due-wrap');
    composerDueWrap.id = 'chat-composer-due-wrap';
    composerDueWrap.hidden = true;
    const composerDueLbl = el('span', 'visually-hidden', 'Date agenda');
    const composerDueInput = el('input', 'chat-composer-due-input');
    composerDueInput.type = 'date';
    composerDueInput.id = 'chat-composer-due-date';
    composerDueInput.setAttribute('aria-label', 'Date agenda (optionnelle)');
    composerDueWrap.append(composerDueLbl, composerDueInput);

    const urgentToggleBtn = el('button', 'secondary compact-btn chat-mode-toggle chat-urgent-toggle', 'Urgent');
    urgentToggleBtn.type = 'button';
    urgentToggleBtn.id = 'chat-urgent-toggle';
    urgentToggleBtn.setAttribute('aria-pressed', 'false');
    const statusLine = el('p', 'small status chat-status', '');
    statusLine.id = 'chat-status';
    statusLine.setAttribute('role', 'status');
    statusLine.setAttribute('aria-live', 'polite');
    const sendBtn = el('button', 'primary compact-btn', 'Envoyer');
    sendBtn.type = 'submit';
    sendBtn.id = 'chat-send-btn';
    composerBar.append(attachBtn, taskToggleBtn, assigneeSelect, composerDueWrap, urgentToggleBtn, statusLine, sendBtn);
    composerForm.append(composerInput, composerBar);

    main.append(
      threadHead,
      renameForm,
      stickiesBar,
      pinnedBar,
      messagesList,
      emptyState,
      archivedNotice,
      pendingStrip,
      composerForm,
    );
    layout.append(sidebar, main);

    // ---- VIEW 2: AGENDA D'ÉQUIPE (FAST, COLOR-CODED, SUIVI-STYLE CALENDAR) ----
    const agendaPane = el('div', 'chat-agenda-layout');
    agendaPane.id = 'chat-agenda-pane';
    agendaPane.hidden = true;

    // Main left/center board
    const agendaBoard = el('div', 'chat-agenda-board');
    agendaBoard.id = 'chat-agenda-board';

    // Top command bar: Date nav + Aujourd'hui | View switcher (Jour / Semaine / Mois / Liste) | Search | Print
    const boardHead = el('div', 'chat-agenda-board-head');

    const navCluster = el('div', 'chat-agenda-board-nav');
    const prevDateBtn = el('button', 'secondary compact-btn', '‹');
    prevDateBtn.type = 'button';
    prevDateBtn.id = 'chat-agenda-prev-step';
    prevDateBtn.setAttribute('aria-label', en ? 'Previous' : 'Précédent');
    const todayBtn = el('button', 'secondary compact-btn', en ? 'Today' : 'Aujourd’hui');
    todayBtn.type = 'button';
    todayBtn.id = 'chat-agenda-today-btn';
    const nextDateBtn = el('button', 'secondary compact-btn', '›');
    nextDateBtn.type = 'button';
    nextDateBtn.id = 'chat-agenda-next-step';
    nextDateBtn.setAttribute('aria-label', en ? 'Next' : 'Suivant');
    const headingWrap = el('div', 'chat-agenda-heading-wrap');
    const agendaHeading = el('h3', 'chat-agenda-heading', '');
    agendaHeading.id = 'chat-agenda-heading';
    const agendaRelPill = el('span', 'chat-agenda-rel-pill', '');
    agendaRelPill.id = 'chat-agenda-rel-pill';
    agendaRelPill.hidden = true;
    headingWrap.append(agendaHeading, agendaRelPill);
    navCluster.append(prevDateBtn, todayBtn, nextDateBtn, headingWrap);

    const viewSwitch = el('div', 'schedule-view-switch chat-agenda-view-switch');
    viewSwitch.id = 'chat-agenda-view-switch';
    viewSwitch.setAttribute('role', 'group');
    viewSwitch.setAttribute('aria-label', en ? 'Agenda view' : 'Affichage de l’agenda');
    for (const [k, fr, enStr] of [
      ['day', 'Jour', 'Day'],
      ['week', 'Semaine', 'Week'],
      ['month', 'Mois', 'Month'],
      ['list', 'Liste', 'List'],
    ]) {
      const btn = el('button', 'schedule-view-btn chat-agenda-view-btn', en ? enStr : fr);
      btn.type = 'button';
      btn.id = `chat-agenda-view-${k}`;
      btn.dataset.agendaView = k;
      btn.setAttribute('aria-pressed', String(k === agendaView));
      viewSwitch.append(btn);
    }

    const printAgendaBtn = el('button', 'secondary compact-btn chat-agenda-print-btn', en ? 'Print' : 'Imprimer');
    printAgendaBtn.type = 'button';
    printAgendaBtn.id = 'chat-agenda-print-btn';

    boardHead.append(navCluster, viewSwitch, printAgendaBtn);

    // Search + compact color-coded filter strip
    const queryBar = el('div', 'chat-agenda-query-bar');
    const searchWrap = el('div', 'chat-agenda-search-wrap');
    const searchInput = el('input', 'chat-agenda-search');
    searchInput.type = 'search';
    searchInput.id = 'chat-agenda-search';
    searchInput.autocomplete = 'off';
    searchInput.placeholder = en ? 'Search notes, author, patient…' : 'Rechercher une note, un auteur, un dossier…';
    searchInput.setAttribute('aria-label', searchInput.placeholder);
    searchWrap.append(searchInput);

    const roleFilterWrap = el('div', 'chat-agenda-filter-group chat-agenda-color-filters');
    roleFilterWrap.setAttribute('role', 'group');
    roleFilterWrap.setAttribute('aria-label', en ? 'Category color filter' : 'Filtre par couleur');
    for (const [key, lbl, dotCls] of [
      ['all', 'Tout', ''],
      ['pharmacist', 'Pharmacien', 'is-pharmacist'],
      ['atp', 'Tech / ATP', 'is-atp'],
      ['comptoir', 'Comptoir', 'is-comptoir'],
      ['urgent', 'Urgent', 'is-urgent'],
    ]) {
      const btn = el('button', 'chat-agenda-color-pill chat-agenda-role-btn');
      btn.type = 'button';
      btn.dataset.agendaRole = key;
      btn.setAttribute('aria-pressed', String(key === agendaRoleFilter));
      if (dotCls) btn.append(el('span', `chat-color-dot ${dotCls}`, ''));
      btn.append(el('span', 'chat-agenda-role-lbl', lbl));
      roleFilterWrap.append(btn);
    }

    const statusFilterWrap = el('div', 'chat-agenda-filter-group');
    statusFilterWrap.setAttribute('role', 'group');
    statusFilterWrap.setAttribute('aria-label', en ? 'Status filter' : 'Filtre par état');
    for (const [key, lbl] of [['open', 'À faire'], ['all', 'Toutes'], ['done', 'Faites']]) {
      const btn = el('button', 'secondary compact-btn chat-agenda-status-btn', lbl);
      btn.type = 'button';
      btn.dataset.agendaStatus = key;
      btn.setAttribute('aria-pressed', String(key === agendaStatusFilter));
      statusFilterWrap.append(btn);
    }

    queryBar.append(searchWrap, roleFilterWrap, statusFilterWrap);

    // Fast 1-line inline composer (zero template clutter — type & press Enter)
    const agendaForm = el('form', 'chat-agenda-form');
    agendaForm.id = 'chat-agenda-form';
    const agendaMainRow = el('div', 'chat-agenda-composer-main');
    const agendaInput = el('input', 'chat-agenda-input');
    agendaInput.type = 'text';
    agendaInput.id = 'chat-agenda-input';
    agendaInput.maxLength = 1000;
    agendaInput.autocomplete = 'off';
    agendaInput.placeholder = en
      ? 'Write a note for this date… (Enter to add)'
      : 'Écrire une note pour cette date… (Entrée pour ajouter)';
    const agendaSubmitBtn = el('button', 'primary compact-btn', en ? 'Add' : 'Ajouter');
    agendaSubmitBtn.type = 'submit';
    agendaSubmitBtn.id = 'chat-agenda-submit';
    agendaMainRow.append(agendaInput, agendaSubmitBtn);

    const agendaPendingStrip = el('div', 'chat-pending-links');
    agendaPendingStrip.id = 'chat-agenda-pending-links';
    agendaPendingStrip.hidden = true;

    const agendaControls = el('div', 'chat-agenda-controls');
    const agendaDateInput = el('input', 'chat-agenda-date-input');
    agendaDateInput.type = 'date';
    agendaDateInput.id = 'chat-agenda-date';
    agendaDateInput.value = agendaSelectedDate;
    agendaDateInput.setAttribute('aria-label', en ? 'Target date' : 'Date cible');

    const agendaAssigneeSel = el('select', 'chat-assignee-select chat-agenda-role-select');
    agendaAssigneeSel.id = 'chat-agenda-assignee';
    agendaAssigneeSel.setAttribute('aria-label', en ? 'Team color' : 'Équipe');
    for (const [val, txt] of [['comptoir', 'Comptoir'], ['atp', 'Tech / ATP'], ['pharmacist', 'Pharmacien']]) {
      const opt = el('option', '', txt);
      opt.value = val;
      agendaAssigneeSel.append(opt);
    }

    const agendaShiftSel = el('select', 'chat-assignee-select');
    agendaShiftSel.id = 'chat-agenda-shift';
    agendaShiftSel.setAttribute('aria-label', en ? 'Shift' : 'Quart');
    for (const [val, txt] of [['', 'Journée'], ['am', 'Matin'], ['pm', 'Après-midi'], ['evening', 'Soir']]) {
      const opt = el('option', '', txt);
      opt.value = val;
      agendaShiftSel.append(opt);
    }

    const agendaUrgentBtn = el('button', 'secondary compact-btn chat-mode-toggle chat-urgent-toggle', 'Urgent');
    agendaUrgentBtn.type = 'button';
    agendaUrgentBtn.id = 'chat-agenda-urgent';
    agendaUrgentBtn.setAttribute('aria-pressed', 'false');

    const agendaAttachBtn = el('button', 'secondary compact-btn', en ? 'Link record' : 'Lier');
    agendaAttachBtn.type = 'button';
    agendaAttachBtn.id = 'chat-agenda-attach';

    const agendaStatusLine = el('p', 'small status chat-status', '');
    agendaStatusLine.id = 'chat-agenda-status';
    agendaStatusLine.setAttribute('role', 'status');
    agendaStatusLine.setAttribute('aria-live', 'polite');

    agendaControls.append(
      agendaDateInput,
      agendaAssigneeSel,
      agendaShiftSel,
      agendaUrgentBtn,
      agendaAttachBtn,
      agendaStatusLine,
    );
    agendaForm.append(agendaMainRow, agendaPendingStrip, agendaControls);

    const searchBanner = el('div', 'chat-agenda-search-banner');
    searchBanner.id = 'chat-agenda-search-banner';
    searchBanner.hidden = true;
    const searchBannerText = el('span', 'small', '');
    searchBannerText.id = 'chat-agenda-search-banner-text';
    const searchClearBtn = el('button', 'ghost compact-btn', en ? 'Clear' : 'Effacer');
    searchClearBtn.type = 'button';
    searchClearBtn.id = 'chat-agenda-search-clear';
    searchBanner.append(searchBannerText, searchClearBtn);

    const agendaList = el('div', 'chat-agenda-list');
    agendaList.id = 'chat-agenda-list';

    agendaBoard.append(boardHead, queryBar, agendaForm, searchBanner, agendaList);

    // Right sidebar (mirrors Horaire layout: main content left, month calendar right!)
    const agendaRail = el('aside', 'chat-agenda-rail');

    const calBox = el('div', 'chat-agenda-cal');
    const calHead = el('div', 'chat-agenda-cal-head');
    const calPrevBtn = el('button', 'secondary compact-btn chat-agenda-cal-nav', '‹');
    calPrevBtn.type = 'button';
    calPrevBtn.id = 'chat-agenda-cal-prev';
    calPrevBtn.setAttribute('aria-label', en ? 'Previous month' : 'Mois précédent');
    const calTitle = el('strong', 'chat-agenda-cal-title', '');
    calTitle.id = 'chat-agenda-cal-title';
    const calNextBtn = el('button', 'secondary compact-btn chat-agenda-cal-nav', '›');
    calNextBtn.type = 'button';
    calNextBtn.id = 'chat-agenda-cal-next';
    calNextBtn.setAttribute('aria-label', en ? 'Next month' : 'Mois suivant');
    calHead.append(calPrevBtn, calTitle, calNextBtn);

    const calWeekdays = el('div', 'chat-agenda-cal-weekdays');
    calWeekdays.id = 'chat-agenda-cal-weekdays';
    const calGrid = el('div', 'chat-agenda-cal-grid');
    calGrid.id = 'chat-agenda-cal-grid';

    const calLegend = el('div', 'chat-agenda-cal-legend small muted');
    calLegend.id = 'chat-agenda-cal-legend';
    for (const [cls, lbl] of [
      ['is-urgent', 'Urgent'],
      ['is-pharmacist', 'Pharm.'],
      ['is-atp', 'Tech'],
      ['is-comptoir', 'Comptoir'],
    ]) {
      const item = el('span', 'chat-agenda-legend-item');
      item.append(el('span', `chat-color-dot ${cls}`, ''), el('span', '', lbl));
      calLegend.append(item);
    }

    calBox.append(calHead, calWeekdays, calGrid, calLegend);

    const overdueBox = el('section', 'chat-agenda-overdue-box');
    overdueBox.id = 'chat-agenda-overdue';
    overdueBox.hidden = true;
    const overdueHead = el('div', 'chat-agenda-overdue-head');
    const overdueTitle = el('h3', 'chat-agenda-overdue-title', en ? 'Overdue' : 'En retard');
    overdueTitle.id = 'chat-agenda-overdue-title';
    const overdueMoveAllBtn = el('button', 'secondary compact-btn', en ? 'All → Today' : 'Tout → Auj.');
    overdueMoveAllBtn.type = 'button';
    overdueMoveAllBtn.id = 'chat-agenda-overdue-move-all';
    overdueHead.append(overdueTitle, overdueMoveAllBtn);
    const overdueList = el('div', 'chat-agenda-overdue-list');
    overdueList.id = 'chat-agenda-overdue-list';
    overdueBox.append(overdueHead, overdueList);

    agendaRail.append(calBox, overdueBox);
    agendaPane.append(agendaBoard, agendaRail);

    shell.append(topbar, linkPicker, layout, agendaPane);
    container.append(shell);

    bindEvents();
  }

  const q = (id) => container.querySelector(`#${id}`);

  function setStatus(msg) {
    const id = workspaceMode === 'agenda' ? 'chat-agenda-status' : 'chat-status';
    const node = q(id);
    if (node) node.textContent = msg || '';
  }

  function applyStaticLang() {
    const en = isEn();
    const t = (id, fr, enStr) => {
      const node = q(id);
      if (node) node.textContent = en ? enStr : fr;
    };
    t(
      'chat-panel-title',
      workspaceMode === 'agenda' ? 'Agenda d’équipe' : 'Clavardage',
      workspaceMode === 'agenda' ? 'Team agenda' : 'Team chat',
    );
    t('chat-sender-prefix', 'Par :', 'By:');
    t('chat-new-tab-btn', '+ Nouvel onglet', '+ New tab');
    t('chat-new-tab-submit', 'Créer', 'Create');
    t('chat-new-tab-cancel', 'Annuler', 'Cancel');
    t('chat-rename-tab-btn', 'Renommer', 'Rename');
    t('chat-rename-tab-save', 'Enregistrer', 'Save');
    t('chat-rename-tab-cancel', 'Annuler', 'Cancel');
    t('chat-archived-pill', 'Archivé', 'Archived');
    t('chat-archived-notice-text',
      'Cet onglet est archivé. Restaurez-le pour écrire un nouveau message.',
      'This tab is archived. Restore it to send a new message.');
    t('chat-restore-inline-btn', 'Restaurer', 'Restore');
    t('chat-attach-toggle', 'Lier un dossier', 'Link record');
    t('chat-task-toggle', 'Tâche', 'Task');
    t('chat-urgent-toggle', 'Urgent', 'Urgent');
    t('chat-sticky-toggle', '+ Post-it', '+ Sticky');
    t('chat-sticky-save', 'Épingler', 'Pin');
    t('chat-sticky-cancel', 'Annuler', 'Cancel');
    t('chat-link-picker-close', 'Fermer', 'Close');
    t('chat-send-btn', 'Envoyer', 'Send');
    t('chat-agenda-today-btn', 'Aujourd’hui', 'Today');
    t('chat-agenda-view-day', 'Jour', 'Day');
    t('chat-agenda-view-week', 'Semaine', 'Week');
    t('chat-agenda-view-month', 'Mois', 'Month');
    t('chat-agenda-view-list', 'Liste', 'List');
    t('chat-agenda-overdue-move-all', 'Tout → Auj.', 'All → Today');
    t('chat-agenda-print-btn', 'Imprimer', 'Print');
    t('chat-agenda-urgent', 'Urgent', 'Urgent');
    t('chat-agenda-attach', 'Lier', 'Link');
    t('chat-agenda-submit', 'Ajouter', 'Add');
    t('chat-agenda-search-clear', 'Effacer', 'Clear');

    const stickyIn = q('chat-sticky-input');
    if (stickyIn) {
      stickyIn.placeholder = en
        ? 'Quick team note (backorder, fridge, evening shift…)'
        : 'Note rapide d’équipe (rupture, frigo, quart de soir…)';
    }
    for (const selId of ['chat-assignee-select', 'chat-agenda-assignee']) {
      const asSel = q(selId);
      if (asSel && asSel.options.length >= 3) {
        asSel.options[0].textContent = en ? 'Counter' : 'Comptoir';
        asSel.options[1].textContent = en ? 'Tech / PTA' : 'Tech / ATP';
        asSel.options[2].textContent = en ? 'Pharmacist' : 'Pharmacien';
      }
    }
    const shSel = q('chat-agenda-shift');
    if (shSel && shSel.options.length >= 4) {
      shSel.options[0].textContent = en ? 'All day' : 'Journée';
      shSel.options[1].textContent = en ? 'Morning' : 'Matin';
      shSel.options[2].textContent = en ? 'Afternoon' : 'Après-midi';
      shSel.options[3].textContent = en ? 'Evening' : 'Soir';
    }
    const newInput = q('chat-new-tab-input');
    if (newInput) newInput.placeholder = en ? 'e.g., Blister packs, Counter 2…' : 'Ex. : Piluliers, Comptoir 2…';
    const idName = q('chat-sender-name-input');
    if (idName) idName.placeholder = en ? 'Name / initials…' : 'Prénom / initiales…';
    const roleSel = q('chat-sender-role-select');
    if (roleSel && roleSel.options.length >= 3) {
      roleSel.options[0].textContent = en ? 'Role' : 'Rôle';
      roleSel.options[1].textContent = en ? 'Pharmacist' : 'Pharmacien';
      roleSel.options[2].textContent = en ? 'Tech / PTA' : 'Tech / ATP';
    }
    const lpSearch = q('chat-link-search');
    if (lpSearch) lpSearch.placeholder = en ? 'Search local records…' : 'Rechercher un dossier local…';
    const agSearch = q('chat-agenda-search');
    if (agSearch) agSearch.placeholder = en ? 'Search notes, author, patient…' : 'Rechercher une note, un auteur, un dossier…';
    const comp = q('chat-composer-input');
    if (comp) {
      comp.placeholder = en
        ? 'Write a message for the lab… (Enter to send)'
        : 'Écrire un message pour le laboratoire… (Entrée pour envoyer)';
    }
    const agIn = q('chat-agenda-input');
    if (agIn) {
      const targetLbl = formatShortAgendaDate(agendaSelectedDate, en);
      agIn.placeholder = en
        ? `Write a note for ${targetLbl}… (Enter to add)`
        : `Écrire une note pour le ${targetLbl}… (Entrée pour ajouter)`;
    }
    for (const btn of container.querySelectorAll('.chat-link-cat-btn')) {
      const cat = btn.dataset.linkCat;
      if (cat === 'all') btn.textContent = en ? 'All' : 'Tous';
      else if (cat === 'consultation') btn.textContent = 'Consultations';
      else if (cat === 'followup') btn.textContent = en ? 'Follow-ups' : 'Suivis';
      else if (cat === 'vaccination') btn.textContent = 'Vaccination';
    }
    for (const btn of container.querySelectorAll('.chat-agenda-status-btn')) {
      const st = btn.dataset.agendaStatus;
      if (st === 'open') btn.textContent = en ? 'To do' : 'À faire';
      else if (st === 'all') btn.textContent = en ? 'All' : 'Toutes';
      else if (st === 'done') btn.textContent = en ? 'Done' : 'Faites';
    }
    for (const btn of container.querySelectorAll('.chat-agenda-role-btn')) {
      const r = btn.dataset.agendaRole;
      const lbl = btn.querySelector('.chat-agenda-role-lbl');
      if (!lbl) continue;
      if (r === 'all') lbl.textContent = en ? 'All' : 'Tout';
      else if (r === 'pharmacist') lbl.textContent = en ? 'Pharmacist' : 'Pharmacien';
      else if (r === 'atp') lbl.textContent = en ? 'Tech / PTA' : 'Tech / ATP';
      else if (r === 'comptoir') lbl.textContent = en ? 'Counter' : 'Comptoir';
      else if (r === 'urgent') lbl.textContent = 'Urgent';
    }
  }

  function makeLinkCard(link, { showPinBtn = false, showUnpinBtn = false } = {}) {
    const card = el('div', `chat-link-card is-${link.kind}`);
    const openBtn = el('button', 'chat-link-open');
    openBtn.type = 'button';
    openBtn.dataset.recordKind = link.kind;
    openBtn.dataset.recordId = link.recordId;
    const badge = el('span', 'chat-link-kind', kindLabel(link.kind));
    const body = el('span', 'chat-link-body');
    body.append(el('strong', 'chat-link-title', link.label || kindLabel(link.kind)));
    if (link.meta) body.append(el('span', 'chat-link-meta small muted', link.meta));
    const arrow = el('span', 'chat-link-arrow', isEn() ? 'Open →' : 'Ouvrir →');
    openBtn.append(badge, body, arrow);
    openBtn.addEventListener('click', () => {
      void options.onOpenLinkedRecord?.(link);
    });
    card.append(openBtn);
    if (showPinBtn) {
      const pinBtn = el('button', 'secondary compact-btn chat-link-pin-btn', isEn() ? 'Pin' : 'Épingler');
      pinBtn.type = 'button';
      pinBtn.addEventListener('click', () => { void pinLinkToActiveTab(link); });
      card.append(pinBtn);
    }
    if (showUnpinBtn) {
      const unpinBtn = el('button', 'secondary compact-btn chat-link-unpin-btn', isEn() ? 'Unpin' : 'Désépingler');
      unpinBtn.type = 'button';
      unpinBtn.id = 'chat-unpin-btn';
      unpinBtn.addEventListener('click', () => { void unpinActiveTab(); });
      card.append(unpinBtn);
    }
    return card;
  }

  function renderTabs(unread) {
    const en = isEn();
    const activeCount = (chatState.tabs || []).filter((t) => !t.archived).length;
    const archivedCount = (chatState.tabs || []).filter((t) => t.archived).length;
    const af = q('chat-filter-active');
    const ar = q('chat-filter-archived');
    if (af) {
      af.textContent = en ? `Active (${activeCount})` : `Actifs (${activeCount})`;
      af.setAttribute('aria-pressed', String(tabFilter === 'active'));
    }
    if (ar) {
      ar.textContent = en ? `Archived (${archivedCount})` : `Archivés (${archivedCount})`;
      ar.setAttribute('aria-pressed', String(tabFilter === 'archived'));
    }
    const list = q('chat-tabs-list');
    if (!list) return;
    const tabs = filteredTabs();
    const tabButtons = [];
    for (const tab of tabs) {
      const btn = el('button', 'chat-thread-tab');
      btn.type = 'button';
      btn.dataset.tabId = tab.id;
      if (tab.id === activeTabId) btn.setAttribute('aria-current', 'true');
      const left = el('span', 'chat-thread-tab-main');
      left.append(el('span', 'chat-thread-tab-title', tab.title));
      const latestTs = unread.latestByTab?.[tab.id] || 0;
      const count = chatState.messages.filter((m) => m.tabId === tab.id).length;
      const metaText = latestTs ? `${formatMessageTime(latestTs)} · ${count}` : `${count} msg`;
      left.append(el('span', 'chat-thread-tab-meta small muted', metaText));
      const tabUnread = unread.byTab?.[tab.id] || 0;
      const badge = el('span', 'chat-tab-unread', tabUnread > 99 ? '99+' : String(tabUnread));
      badge.hidden = tabUnread <= 0;
      btn.append(left, badge);
      btn.addEventListener('click', () => {
        activeTabId = tab.id;
        renameOpen = false;
        markTabRead(tab.id);
        render();
        scrollMessagesToBottom();
      });
      tabButtons.push(btn);
    }
    if (!tabButtons.length) {
      tabButtons.push(el('p', 'small muted chat-no-tabs',
        tabFilter === 'archived'
          ? (en ? 'No archived chats.' : 'Aucune discussion archivée.')
          : (en ? 'No active chats.' : 'Aucune discussion active.')));
    }
    list.replaceChildren(...tabButtons);
  }

  // Slim 1-line author quick-switch bar reusing staffRoster ("Choisir un utilisateur")
  function renderSenders() {
    const en = isEn();
    const active = resolveActiveSender();
    const pillsHost = q('chat-sender-pills');
    const identityPrompt = q('chat-identity-prompt');

    if (pillsHost) {
      const seenKeys = new Set();
      const pills = [];
      const addPill = (sender) => {
        const key = `${sender.source}:${sender.id}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        const btn = el('button', 'chat-sender-pill');
        btn.type = 'button';
        btn.dataset.senderKey = key;
        const isCurrent = Boolean(
          active
          && ((active.source === sender.source && active.id === sender.id)
            || (active.name === sender.name && active.role === sender.role)),
        );
        btn.setAttribute('aria-pressed', String(isCurrent));
        if (sender.role === 'pharmacist' || sender.role === 'atp') {
          btn.append(el('span', `chat-color-dot is-${sender.role}`, ''));
        }
        btn.append(el('span', '', sender.name));
        if (sender.role) btn.title = `${sender.name} · ${roleLabel(sender.role)}`;
        btn.addEventListener('click', () => {
          selectSender(sender, { explicit: true });
          identityFormOpen = false;
          setStatus('');
          renderSenders();
          const focusTarget = workspaceMode === 'agenda' ? q('chat-agenda-input') : q('chat-composer-input');
          focusTarget?.focus?.();
        });
        pills.push(btn);
      };

      for (const m of staffRoster) {
        if (!m?.name || m.active === false) continue;
        addPill({ source: 'staff', id: m.id, name: m.name, role: m.role || '' });
      }
      const sortedLocal = [...senderStore.localSenders].sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
      for (const s of sortedLocal) {
        if (!s?.name) continue;
        // Skip local duplicate if same name already exists in staffRoster
        if (staffRoster.some((m) => m?.name?.toLowerCase() === s.name.toLowerCase())) continue;
        addPill({ source: 'local', id: s.id, name: s.name, role: s.role || '' });
      }

      const addBtn = el('button', 'chat-sender-pill chat-sender-add-btn', '+');
      addBtn.type = 'button';
      addBtn.id = 'chat-sender-add-btn';
      addBtn.title = en ? 'Add another name on this shared workstation' : 'Ajouter un autre nom sur ce poste partagé';
      addBtn.setAttribute('aria-label', addBtn.title);
      addBtn.addEventListener('click', () => {
        identityFormOpen = !identityFormOpen;
        renderSenders();
        if (identityFormOpen) q('chat-sender-name-input')?.focus?.();
      });
      pills.push(addBtn);

      if (staffRoster.length > 0 && typeof options.onOpenStaffSelector === 'function') {
        const switchStaffBtn = el('button', 'ghost compact-btn chat-sender-staff-btn', en ? 'Users' : 'Utilisateurs');
        switchStaffBtn.type = 'button';
        switchStaffBtn.title = en ? 'Switch Pharmasoins session user' : 'Changer l’utilisateur de la session';
        switchStaffBtn.addEventListener('click', () => options.onOpenStaffSelector());
        pills.push(switchStaffBtn);
      }

      pillsHost.replaceChildren(...pills);
    }

    const showInlineForm = identityFormOpen || !active;
    if (identityPrompt) identityPrompt.hidden = !showInlineForm;
    const cancelBtn = q('chat-sender-cancel-btn');
    if (cancelBtn) cancelBtn.hidden = !active;
  }

  function renderLinkPicker() {
    const picker = q('chat-link-picker');
    if (!picker) return;
    picker.hidden = !linkPickerOpen;
    if (!linkPickerOpen) return;
    const en = isEn();
    for (const btn of container.querySelectorAll('.chat-link-cat-btn')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.linkCat === linkCategory));
    }
    const term = linkSearch.trim().toLowerCase();
    const pool = [];
    if (linkCategory === 'all' || linkCategory === 'consultation') pool.push(...(linkOptions.consultations || []));
    if (linkCategory === 'all' || linkCategory === 'followup') pool.push(...(linkOptions.followups || []));
    if (linkCategory === 'all' || linkCategory === 'vaccination') pool.push(...(linkOptions.vaccinations || []));
    const filtered = term
      ? pool.filter((item) => `${item.label} ${item.meta} ${item.recordId}`.toLowerCase().includes(term))
      : pool;
    const host = q('chat-link-results');
    if (!host) return;
    if (!filtered.length) {
      host.replaceChildren(el('p', 'small muted', en ? 'No matching local records.' : 'Aucun dossier local correspondant.'));
      return;
    }
    const rows = filtered.slice(0, 40).map((item) => {
      const row = el('div', 'chat-link-result-row');
      const info = el('div', 'chat-link-result-info');
      info.append(
        el('span', 'chat-link-kind', kindLabel(item.kind)),
        el('strong', '', item.label),
      );
      if (item.meta) info.append(el('span', 'small muted', item.meta));
      const actions = el('div', 'chat-link-result-actions');
      const attach = el('button', 'secondary compact-btn', en ? 'Attach' : 'Joindre');
      attach.type = 'button';
      attach.addEventListener('click', () => {
        const list = activePendingLinks();
        const k = linkKey(item);
        if (list.some((p) => linkKey(p) === k)) return;
        if (list.length >= 5) {
          setStatus(en ? 'Maximum 5 linked records per note.' : 'Maximum de 5 dossiers liés par note.');
          return;
        }
        setActivePendingLinks([...list, item]);
        renderPendingLinks();
        setStatus('');
      });
      actions.append(attach);
      if (workspaceMode === 'chat') {
        const pin = el('button', 'secondary compact-btn', en ? 'Pin' : 'Épingler');
        pin.type = 'button';
        pin.addEventListener('click', () => { void pinLinkToActiveTab(item); });
        actions.append(pin);
      }
      row.append(info, actions);
      return row;
    });
    host.replaceChildren(...rows);
  }

  function renderPendingLinksFor(stripId, list, onRemove) {
    const strip = q(stripId);
    if (!strip) return;
    strip.hidden = list.length === 0;
    if (!list.length) {
      strip.replaceChildren();
      return;
    }
    const chips = list.map((item, idx) => {
      const chip = el('span', 'chat-pending-chip');
      chip.append(el('span', 'chat-link-kind', kindLabel(item.kind)));
      chip.append(el('span', '', item.label || item.recordId));
      const rm = el('button', 'chat-pending-remove', '×');
      rm.type = 'button';
      rm.setAttribute('aria-label', isEn() ? `Remove ${item.label}` : `Retirer ${item.label}`);
      rm.addEventListener('click', () => onRemove(idx));
      chip.append(rm);
      return chip;
    });
    strip.replaceChildren(...chips);
  }

  function renderPendingLinks() {
    renderPendingLinksFor('chat-pending-links', pendingLinks, (idx) => {
      pendingLinks = pendingLinks.filter((_, i) => i !== idx);
      renderPendingLinks();
    });
    renderPendingLinksFor('chat-agenda-pending-links', agendaPendingLinks, (idx) => {
      agendaPendingLinks = agendaPendingLinks.filter((_, i) => i !== idx);
      renderPendingLinks();
    });
  }

  function scrollMessagesToBottom() {
    const list = q('chat-messages-list');
    if (list) list.scrollTop = list.scrollHeight;
  }

  function renderStickies() {
    const en = isEn();
    const bar = q('chat-stickies-bar');
    const form = q('chat-sticky-form');
    const list = q('chat-stickies-list');
    if (!bar || !form || !list) return;
    const stickies = Array.isArray(chatState.stickies) ? chatState.stickies : [];
    form.hidden = !stickyFormOpen;
    bar.hidden = !stickyFormOpen && stickies.length === 0;
    for (const dot of form.querySelectorAll('.chat-sticky-color-dot')) {
      dot.setAttribute('aria-pressed', String(dot.dataset.stickyColor === stickyColor));
    }
    const cards = stickies.map((st) => {
      const card = el('div', `chat-sticky-card is-${st.color || 'amber'}`);
      card.dataset.stickyId = st.id;
      const textP = el('p', 'chat-sticky-text', st.text);
      const foot = el('div', 'chat-sticky-foot');
      const meta = [st.authorName, formatMessageTime(st.updatedAt || st.createdAt)].filter(Boolean).join(' · ');
      foot.append(el('span', 'small muted', meta));
      const del = el('button', 'ghost compact-btn chat-sticky-del', '×');
      del.type = 'button';
      del.setAttribute('aria-label', en ? 'Delete sticky note' : 'Supprimer le post-it');
      del.addEventListener('click', async () => {
        const reply = await options.api?.('pharmacy-chat-sticky-delete', { id: st.id });
        if (reply?.ok) {
          chatState = reply.chat;
          render();
        }
      });
      foot.append(del);
      card.append(textP, foot);
      return card;
    });
    list.replaceChildren(...cards);
  }

  function syncComposerModeUi() {
    const tBtn = q('chat-task-toggle');
    const uBtn = q('chat-urgent-toggle');
    const asSel = q('chat-assignee-select');
    const dueWrap = q('chat-composer-due-wrap');
    const dueInput = q('chat-composer-due-date');
    if (tBtn) tBtn.setAttribute('aria-pressed', String(composeIsTask));
    if (uBtn) uBtn.setAttribute('aria-pressed', String(composeUrgent));
    if (asSel) {
      asSel.hidden = !composeIsTask;
      asSel.value = composeAssignee;
    }
    if (dueWrap) dueWrap.hidden = !composeIsTask;
    if (dueInput && document.activeElement !== dueInput) dueInput.value = composeDueDate;

    const agUrg = q('chat-agenda-urgent');
    if (agUrg) agUrg.setAttribute('aria-pressed', String(agendaUrgent));
    const agShift = q('chat-agenda-shift');
    if (agShift) agShift.value = agendaShift;
    const agAss = q('chat-agenda-assignee');
    if (agAss) {
      agAss.value = agendaAssignee;
      agAss.dataset.roleColor = agendaAssignee || 'comptoir';
    }
    const agDate = q('chat-agenda-date');
    if (agDate && document.activeElement !== agDate) agDate.value = agendaSelectedDate;
  }

  function roleToneClass(m) {
    if (isAgendaItemDone(m)) return 'is-done';
    if (m.urgent) return 'is-urgent';
    const role = m.assigneeRole === 'pharmacist' || m.assigneeRole === 'atp' ? m.assigneeRole : 'comptoir';
    return `is-role-${role}`;
  }

  function buildAgendaCard(m, { todayIso, showDateChip = false } = {}) {
    const en = isEn();
    const done = isAgendaItemDone(m);
    const overdue = Boolean(m.dueDate && m.dueDate < todayIso && !done);
    const roleKey = m.assigneeRole === 'pharmacist' || m.assigneeRole === 'atp' ? m.assigneeRole : 'comptoir';
    const cls = [
      'chat-agenda-card',
      `is-role-${roleKey}`,
      m.urgent ? 'is-urgent' : '',
      done ? 'is-done' : '',
      overdue ? 'is-overdue' : '',
    ].filter(Boolean).join(' ');
    const card = el('article', cls);
    card.dataset.agendaId = m.id;

    const row = el('div', 'chat-agenda-card-row');

    // Left 1-click check button
    const checkBtn = el('button', `chat-agenda-check chat-task-done-btn${done ? ' is-checked' : ''}`, done ? '✓' : '');
    checkBtn.type = 'button';
    checkBtn.setAttribute('aria-pressed', String(done));
    checkBtn.setAttribute('aria-label', done ? (en ? 'Reopen note' : 'Rouvrir la note') : (en ? 'Mark note done' : 'Marquer fait'));
    checkBtn.addEventListener('click', () => {
      void updateTaskStatus(m.id, done ? 'todo' : 'done');
    });

    // Center content: note text + scannable Who / When written / When for metadata
    const body = el('div', 'chat-agenda-card-body');
    if (m.text) {
      body.append(el('p', 'chat-agenda-card-text', m.text));
    }

    const meta = el('div', 'chat-agenda-card-meta');
    if (showDateChip && m.dueDate) {
      const dLbl = formatShortAgendaDate(m.dueDate, en);
      const dPill = el('span', `chat-due-pill${overdue ? ' is-overdue' : ''}`, en ? `For ${dLbl}` : `Pour le ${dLbl}`);
      meta.append(dPill);
    }
    const sh = shiftLabel(m.shiftSlot);
    if (sh) meta.append(el('span', `chat-shift-pill is-${m.shiftSlot}`, sh));

    const rPill = el('span', `chat-agenda-role-tag is-${roleKey}`, assigneeLabel(roleKey));
    meta.append(rPill);

    if (m.urgent) meta.append(el('span', 'chat-urgent-pill', 'Urgent'));

    const writtenStamp = formatCreatedStamp(m.createdAt, en);
    const authorLine = [m.senderName, writtenStamp].filter(Boolean).join(' · ');
    if (authorLine) {
      meta.append(el('span', 'chat-agenda-author-meta small muted', en ? `by ${authorLine}` : `par ${authorLine}`));
    }
    if (done) {
      const doneStamp = m.taskCompletedAt ? formatCreatedStamp(m.taskCompletedAt, en) : '';
      const doneBy = [m.taskCompletedBy, doneStamp].filter(Boolean).join(' · ');
      meta.append(el('span', 'chat-agenda-done-meta small', en ? `✓ Done${doneBy ? ` (${doneBy})` : ''}` : `✓ Fait${doneBy ? ` (${doneBy})` : ''}`));
    }
    body.append(meta);

    if (Array.isArray(m.links) && m.links.length > 0) {
      const linksWrap = el('div', 'chat-message-links');
      for (const link of m.links) {
        linksWrap.append(makeLinkCard(link));
      }
      body.append(linksWrap);
    }

    // Quiet right actions
    const actions = el('div', 'chat-agenda-card-actions');
    if (!done) {
      const baseDate = m.dueDate && m.dueDate >= todayIso ? m.dueDate : todayIso;
      const nextDay = shiftIsoDate(baseDate, 1);
      const rollBtn = el('button', 'ghost compact-btn', en ? '+1d' : '→ Dem.');
      rollBtn.type = 'button';
      rollBtn.title = en ? `Move to ${nextDay}` : `Reporter au ${nextDay}`;
      rollBtn.addEventListener('click', () => { void updateMessageSchedule(m.id, { dueDate: nextDay }); });
      actions.append(rollBtn);
    }

    const moveBtn = el('button', 'ghost compact-btn', en ? 'Date' : 'Date');
    moveBtn.type = 'button';
    moveBtn.setAttribute('aria-expanded', String(agendaMoveMsgId === m.id));
    moveBtn.addEventListener('click', () => {
      agendaMoveMsgId = agendaMoveMsgId === m.id ? '' : m.id;
      renderAgendaView();
    });
    actions.append(moveBtn);

    const delBtn = el('button', 'ghost compact-btn chat-agenda-del-btn', '×');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', en ? 'Delete note' : 'Supprimer la note');
    delBtn.title = en ? 'Delete note' : 'Supprimer la note';
    delBtn.addEventListener('click', () => { void deleteChatMessage(m.id); });
    actions.append(delBtn);

    row.append(checkBtn, body, actions);
    card.append(row);

    if (agendaMoveMsgId === m.id) {
      const moveRow = el('form', 'chat-agenda-move-row');
      const dIn = el('input', 'chat-agenda-date-input');
      dIn.type = 'date';
      dIn.value = m.dueDate || agendaSelectedDate;
      dIn.setAttribute('aria-label', en ? 'New date' : 'Nouvelle date');
      const sIn = el('select', 'chat-assignee-select');
      sIn.setAttribute('aria-label', en ? 'Shift' : 'Quart');
      for (const [val, fr, enStr] of [['', 'Journée', 'All day'], ['am', 'Matin', 'Morning'], ['pm', 'Après-midi', 'Afternoon'], ['evening', 'Soir', 'Evening']]) {
        const opt = el('option', '', en ? enStr : fr);
        opt.value = val;
        if (val === (m.shiftSlot || '')) opt.selected = true;
        sIn.append(opt);
      }
      const saveBtn = el('button', 'primary compact-btn', 'OK');
      saveBtn.type = 'submit';
      const cancelBtn = el('button', 'ghost compact-btn', '×');
      cancelBtn.type = 'button';
      cancelBtn.addEventListener('click', () => {
        agendaMoveMsgId = '';
        renderAgendaView();
      });
      moveRow.addEventListener('submit', (ev) => {
        ev.preventDefault();
        if (!isValidIsoDate(dIn.value)) return;
        agendaMoveMsgId = '';
        void updateMessageSchedule(m.id, { dueDate: dIn.value, shiftSlot: sIn.value });
      });
      moveRow.append(dIn, sIn, saveBtn, cancelBtn);
      card.append(moveRow);
    }

    return card;
  }

  function renderAgendaMiniCalendar(summary, todayIso) {
    const en = isEn();
    const calTitle = q('chat-agenda-cal-title');
    if (calTitle) calTitle.textContent = formatMonthTitle(agendaCalYear, agendaCalMonth, en);
    const wdRow = q('chat-agenda-cal-weekdays');
    if (wdRow) {
      const names = en ? WEEKDAYS_EN : WEEKDAYS_FR;
      wdRow.replaceChildren(...names.map((w) => el('span', 'chat-agenda-cal-wd', w)));
    }
    const calGrid = q('chat-agenda-cal-grid');
    if (!calGrid) return;

    const cells = buildMonthCalendarCells(agendaCalYear, agendaCalMonth);
    const weekHighlight = agendaView === 'week' ? new Set(buildWeekDays(agendaSelectedDate)) : null;

    const cellNodes = cells.map((cell) => {
      const stats = summary.byDate.get(cell.iso);
      const hasOverdue = Boolean(stats?.overdue);
      const hasUrgent = Boolean(stats?.urgent);
      const cls = [
        'chat-agenda-cal-cell',
        cell.inMonth ? '' : 'is-outside',
        cell.iso === todayIso ? 'is-today' : '',
        cell.iso === agendaSelectedDate ? 'is-selected' : '',
        weekHighlight?.has(cell.iso) ? 'is-in-week' : '',
        stats?.open ? 'is-has-open' : '',
        hasUrgent || hasOverdue ? 'is-has-urgent' : '',
        stats && !stats.open && stats.done ? 'is-all-done' : '',
      ].filter(Boolean).join(' ');

      const btn = el('button', cls);
      btn.type = 'button';
      btn.dataset.agendaCell = cell.iso;
      btn.setAttribute('aria-pressed', String(cell.iso === agendaSelectedDate));
      const openCnt = stats?.open || 0;
      const doneCnt = stats?.done || 0;
      btn.setAttribute(
        'aria-label',
        en
          ? `${cell.iso}, ${openCnt} open, ${doneCnt} done`
          : `${cell.iso}, ${openCnt} à faire, ${doneCnt} fait(s)`,
      );

      btn.append(el('span', 'chat-agenda-cal-day', String(cell.day)));

      if (openCnt > 0) {
        btn.append(el('span', 'chat-agenda-cal-count', String(openCnt)));
      }

      // Color-coded indicator dots (mirrors Suivi calendar signifiers at a glance)
      if (stats) {
        const dots = el('span', 'chat-agenda-cal-dots');
        dots.setAttribute('aria-hidden', 'true');
        if (hasUrgent || hasOverdue) dots.append(el('span', 'chat-cal-sign is-urgent', ''));
        if (stats.roles?.pharmacist > 0) dots.append(el('span', 'chat-cal-sign is-pharmacist', ''));
        if (stats.roles?.atp > 0) dots.append(el('span', 'chat-cal-sign is-atp', ''));
        if (stats.roles?.comptoir > 0) dots.append(el('span', 'chat-cal-sign is-comptoir', ''));
        if (openCnt === 0 && doneCnt > 0) dots.append(el('span', 'chat-cal-sign is-done', ''));
        if (dots.childNodes.length > 0) btn.append(dots);
      }

      btn.addEventListener('click', () => {
        selectAgendaDate(cell.iso);
        if (agendaView === 'month') agendaView = 'day';
        applyStaticLang();
        renderAgendaView();
      });
      return btn;
    });

    calGrid.replaceChildren(...cellNodes);
  }

  function renderAgendaOverdue(summary, todayIso) {
    const en = isEn();
    const box = q('chat-agenda-overdue');
    const titleEl = q('chat-agenda-overdue-title');
    const listEl = q('chat-agenda-overdue-list');
    if (!box || !listEl) return;
    if (!summary.overdue.length) {
      box.hidden = true;
      listEl.replaceChildren();
      return;
    }
    box.hidden = false;
    if (titleEl) {
      titleEl.textContent = en ? `Overdue (${summary.overdue.length})` : `En retard (${summary.overdue.length})`;
    }
    const items = summary.overdue.slice(0, 10).map((item) => {
      const row = el('div', 'chat-agenda-overdue-item');
      const meta = el('div', 'chat-agenda-overdue-meta');
      meta.append(el('span', 'chat-due-pill is-overdue', formatShortAgendaDate(item.dueDate, en)));
      const aLbl = assigneeLabel(item.assigneeRole || 'comptoir');
      if (aLbl) meta.append(el('span', `chat-agenda-role-tag is-${item.assigneeRole || 'comptoir'}`, aLbl));
      const txt = el('p', 'chat-agenda-overdue-text', item.text || '—');
      const act = el('div', 'chat-agenda-overdue-actions');
      const toToday = el('button', 'secondary compact-btn', en ? '→ Today' : '→ Auj.');
      toToday.type = 'button';
      toToday.addEventListener('click', () => { void updateMessageSchedule(item.id, { dueDate: todayIso }); });
      const doneBtn = el('button', 'ghost compact-btn', '✓');
      doneBtn.type = 'button';
      doneBtn.setAttribute('aria-label', en ? 'Mark done' : 'Marquer fait');
      doneBtn.addEventListener('click', () => { void updateTaskStatus(item.id, 'done'); });
      act.append(toToday, doneBtn);
      row.append(meta, txt, act);
      return row;
    });
    listEl.replaceChildren(...items);
  }

  function renderAgendaMonthGrid(archivedIds, todayIso) {
    const en = isEn();
    const cells = buildMonthCalendarCells(agendaCalYear, agendaCalMonth);
    const cellSet = new Set(cells.map((c) => c.iso));
    const items = filterAgendaItems(chatState.messages, {
      dateSet: cellSet,
      archivedTabIds: archivedIds,
      roleFilter: agendaRoleFilter,
      statusFilter: agendaStatusFilter,
    });
    const byDate = new Map();
    for (const item of items) {
      const arr = byDate.get(item.dueDate) || [];
      arr.push(item);
      byDate.set(item.dueDate, arr);
    }

    const wrap = el('div', 'chat-agenda-month-board');
    const wdRow = el('div', 'chat-agenda-month-weekdays');
    for (const w of (en ? WEEKDAYS_EN : WEEKDAYS_FR)) {
      wdRow.append(el('span', 'chat-agenda-cal-wd', w));
    }
    const grid = el('div', 'chat-agenda-month-grid');
    for (const cell of cells) {
      const dayItems = byDate.get(cell.iso) || [];
      const box = el('div', [
        'chat-agenda-month-cell',
        cell.inMonth ? '' : 'is-outside',
        cell.iso === todayIso ? 'is-today' : '',
        cell.iso === agendaSelectedDate ? 'is-selected' : '',
      ].filter(Boolean).join(' '));
      box.dataset.monthDay = cell.iso;

      const head = el('div', 'chat-agenda-month-cell-head');
      const numBtn = el('button', 'chat-agenda-month-day-btn', String(cell.day));
      numBtn.type = 'button';
      numBtn.addEventListener('click', () => {
        selectAgendaDate(cell.iso);
        agendaView = 'day';
        applyStaticLang();
        renderAgendaView();
      });
      const addBtn = el('button', 'ghost compact-btn chat-agenda-month-add', '+');
      addBtn.type = 'button';
      addBtn.setAttribute('aria-label', en ? `Add note for ${cell.iso}` : `Ajouter une note pour le ${cell.iso}`);
      addBtn.addEventListener('click', () => {
        selectAgendaDate(cell.iso);
        applyStaticLang();
        renderAgendaView();
        q('chat-agenda-input')?.focus?.();
      });
      head.append(numBtn, addBtn);
      box.append(head);

      if (dayItems.length > 0) {
        const list = el('div', 'chat-agenda-month-items');
        for (const item of dayItems.slice(0, 3)) {
          const pill = el('button', `chat-agenda-month-pill ${roleToneClass(item)}`, item.text || '—');
          pill.type = 'button';
          pill.title = `${item.text || ''} (${item.senderName || ''})`;
          pill.addEventListener('click', () => {
            selectAgendaDate(cell.iso);
            agendaView = 'day';
            applyStaticLang();
            renderAgendaView();
          });
          list.append(pill);
        }
        if (dayItems.length > 3) {
          const more = el('button', 'chat-agenda-month-more', `+${dayItems.length - 3}`);
          more.type = 'button';
          more.addEventListener('click', () => {
            selectAgendaDate(cell.iso);
            agendaView = 'day';
            applyStaticLang();
            renderAgendaView();
          });
          list.append(more);
        }
        box.append(list);
      }
      grid.append(box);
    }
    wrap.append(wdRow, grid);
    return wrap;
  }

  function renderAgendaChronologicalList(items, todayIso) {
    const en = isEn();
    if (!items.length) {
      return [el('p', 'small muted chat-agenda-empty',
        agendaQuery.trim()
          ? (en ? 'No matching notes found.' : 'Aucune note ne correspond à cette recherche.')
          : (en ? 'No scheduled team notes yet.' : 'Aucune note planifiée pour le moment.'))];
    }
    const groups = new Map();
    for (const item of items) {
      const key = item.dueDate || 'undated';
      const arr = groups.get(key) || [];
      arr.push(item);
      groups.set(key, arr);
    }
    const sections = [];
    for (const [dateIso, groupItems] of groups.entries()) {
      const info = formatAgendaDateHeading(dateIso, { todayIso, en });
      const isOverdueGroup = dateIso < todayIso && groupItems.some((m) => !isAgendaItemDone(m));
      const sec = el('section', `chat-agenda-list-group${dateIso === todayIso ? ' is-today' : ''}${isOverdueGroup ? ' is-overdue' : ''}`);
      const head = el('div', 'chat-agenda-list-group-head');
      const titleBtn = el('button', 'chat-agenda-week-day-title', info.label);
      titleBtn.type = 'button';
      titleBtn.addEventListener('click', () => {
        selectAgendaDate(dateIso);
        agendaView = 'day';
        agendaQuery = '';
        const sIn = q('chat-agenda-search');
        if (sIn) sIn.value = '';
        applyStaticLang();
        renderAgendaView();
      });
      const meta = el('div', 'chat-agenda-week-day-meta');
      if (info.relative) {
        meta.append(el('span', `chat-agenda-rel-pill${isOverdueGroup ? ' is-overdue' : ''}`, info.relative));
      }
      meta.append(el('span', 'small muted', String(groupItems.length)));
      head.append(titleBtn, meta);
      sec.append(head);

      const stack = el('div', 'chat-agenda-cards-stack');
      for (const item of groupItems) {
        stack.append(buildAgendaCard(item, { todayIso, showDateChip: false }));
      }
      sec.append(stack);
      sections.push(sec);
    }
    return sections;
  }

  function renderAgendaView() {
    const en = isEn();
    const todayIso = localIsoDate();
    const archivedIds = archivedTabIdSet();
    const summary = summarizeAgendaByDate(chatState.messages, { archivedTabIds: archivedIds, todayIso });

    if (workspaceMode !== 'agenda') return;

    for (const btn of container.querySelectorAll('.chat-agenda-view-btn')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.agendaView === agendaView));
    }
    for (const btn of container.querySelectorAll('.chat-agenda-status-btn')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.agendaStatus === agendaStatusFilter));
    }
    for (const btn of container.querySelectorAll('.chat-agenda-role-btn')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.agendaRole === agendaRoleFilter));
    }

    renderAgendaMiniCalendar(summary, todayIso);
    renderAgendaOverdue(summary, todayIso);

    const headingEl = q('chat-agenda-heading');
    const relPill = q('chat-agenda-rel-pill');
    const listHost = q('chat-agenda-list');
    const searchBanner = q('chat-agenda-search-banner');
    const searchBannerText = q('chat-agenda-search-banner-text');
    if (!listHost) return;

    const trimmedQuery = agendaQuery.trim();
    if (trimmedQuery) {
      const matches = filterAgendaItems(chatState.messages, {
        archivedTabIds: archivedIds,
        roleFilter: agendaRoleFilter,
        statusFilter: agendaStatusFilter,
        query: trimmedQuery,
        chronological: true,
      });
      if (headingEl) headingEl.textContent = en ? 'Search results' : 'Résultats de recherche';
      if (relPill) relPill.hidden = true;
      if (searchBanner) searchBanner.hidden = false;
      if (searchBannerText) {
        searchBannerText.textContent = en
          ? `${matches.length} note(s) matching “${trimmedQuery}” across all dates`
          : `${matches.length} note(s) correspondant à « ${trimmedQuery} » (toutes les dates)`;
      }
      listHost.replaceChildren(...renderAgendaChronologicalList(matches, todayIso));
      return;
    }

    if (searchBanner) searchBanner.hidden = true;

    if (agendaView === 'list') {
      const allItems = filterAgendaItems(chatState.messages, {
        archivedTabIds: archivedIds,
        roleFilter: agendaRoleFilter,
        statusFilter: agendaStatusFilter,
        chronological: true,
      });
      if (headingEl) headingEl.textContent = en ? 'All notes (chronological)' : 'Toutes les notes (chronologique)';
      if (relPill) {
        relPill.hidden = false;
        relPill.textContent = String(allItems.length);
      }
      listHost.replaceChildren(...renderAgendaChronologicalList(allItems, todayIso));
      return;
    }

    if (agendaView === 'month') {
      if (headingEl) headingEl.textContent = formatMonthTitle(agendaCalYear, agendaCalMonth, en);
      if (relPill) relPill.hidden = true;
      listHost.replaceChildren(renderAgendaMonthGrid(archivedIds, todayIso));
      return;
    }

    if (agendaView === 'week') {
      const days = buildWeekDays(agendaSelectedDate);
      const firstLbl = formatShortAgendaDate(days[0], en);
      const lastLbl = formatShortAgendaDate(days[days.length - 1], en);
      if (headingEl) {
        headingEl.textContent = en ? `Week of ${firstLbl} – ${lastLbl}` : `Semaine du ${firstLbl} au ${lastLbl}`;
      }
      if (relPill) relPill.hidden = true;
      const sections = days.map((dayIso) => {
        const items = filterAgendaItems(chatState.messages, {
          dateIso: dayIso,
          archivedTabIds: archivedIds,
          roleFilter: agendaRoleFilter,
          statusFilter: agendaStatusFilter,
        });
        const sec = el('section', `chat-agenda-week-day${dayIso === todayIso ? ' is-today' : ''}${dayIso === agendaSelectedDate ? ' is-selected' : ''}`);
        const dHead = el('div', 'chat-agenda-week-day-head');
        const info = formatAgendaDateHeading(dayIso, { todayIso, en });
        const titleBtn = el('button', 'chat-agenda-week-day-title', info.label);
        titleBtn.type = 'button';
        titleBtn.addEventListener('click', () => {
          selectAgendaDate(dayIso);
          agendaView = 'day';
          applyStaticLang();
          renderAgendaView();
        });
        const right = el('div', 'chat-agenda-week-day-meta');
        if (info.relative) right.append(el('span', 'chat-agenda-rel-pill', info.relative));
        const addHereBtn = el('button', 'ghost compact-btn', '+');
        addHereBtn.type = 'button';
        addHereBtn.setAttribute('aria-label', en ? `Add note for ${dayIso}` : `Ajouter une note pour le ${dayIso}`);
        addHereBtn.addEventListener('click', () => {
          selectAgendaDate(dayIso);
          applyStaticLang();
          renderAgendaView();
          q('chat-agenda-input')?.focus?.();
        });
        right.append(addHereBtn);
        dHead.append(titleBtn, right);
        sec.append(dHead);

        if (items.length === 0) {
          sec.append(el('p', 'small muted chat-agenda-week-empty', en ? 'No notes' : 'Aucune note'));
        } else {
          const cardsWrap = el('div', 'chat-agenda-cards-stack');
          for (const item of items) {
            cardsWrap.append(buildAgendaCard(item, { todayIso }));
          }
          sec.append(cardsWrap);
        }
        return sec;
      });
      listHost.replaceChildren(...sections);
      return;
    }

    // Default: Day view
    const info = formatAgendaDateHeading(agendaSelectedDate, { todayIso, en });
    if (headingEl) headingEl.textContent = info.label;
    if (relPill) {
      relPill.hidden = !info.relative;
      relPill.textContent = info.relative;
    }
    const items = filterAgendaItems(chatState.messages, {
      dateIso: agendaSelectedDate,
      archivedTabIds: archivedIds,
      roleFilter: agendaRoleFilter,
      statusFilter: agendaStatusFilter,
    });
    if (items.length === 0) {
      const emptyText = agendaStatusFilter === 'done'
        ? (en ? 'No completed notes for this date.' : 'Aucune note complétée pour cette date.')
        : (en ? 'No notes for this date — type above and press Enter.' : 'Aucune note pour cette date — écrivez ci-dessus puis Entrée.');
      listHost.replaceChildren(el('p', 'small muted chat-agenda-empty', emptyText));
    } else {
      const cardsWrap = el('div', 'chat-agenda-cards-stack');
      for (const item of items) {
        cardsWrap.append(buildAgendaCard(item, { todayIso }));
      }
      listHost.replaceChildren(cardsWrap);
    }
  }

  function render() {
    ensureLocalScope();
    applyStaticLang();
    const en = isEn();
    const todayIso = localIsoDate();
    const unread = notifyUnread();

    const discussionsPane = q('chat-discussions-pane');
    const agendaPane = q('chat-agenda-pane');
    if (discussionsPane) discussionsPane.hidden = workspaceMode !== 'chat';
    if (agendaPane) agendaPane.hidden = workspaceMode !== 'agenda';

    renderSenders();
    renderAgendaView();
    renderTabs(unread);
    renderStickies();
    syncComposerModeUi();

    const tab = currentTab();
    const titleEl = q('chat-active-tab-title');
    const archivedPill = q('chat-archived-pill');
    const renameBtn = q('chat-rename-tab-btn');
    const archiveBtn = q('chat-archive-tab-btn');
    const renameForm = q('chat-rename-tab-form');
    const pinnedBar = q('chat-pinned-bar');
    const messagesList = q('chat-messages-list');
    const emptyState = q('chat-empty-state');
    const archivedNotice = q('chat-archived-notice');
    const composerForm = q('chat-composer-form');

    const tabAllMsgs = tab ? chatState.messages.filter((m) => m.tabId === tab.id) : [];
    const openTabTasks = tabAllMsgs.filter((m) => m.isTask && m.taskStatus !== 'done').length;
    const urgentTabCount = tabAllMsgs.filter((m) => m.urgent).length;
    for (const btn of container.querySelectorAll('.chat-msg-filter-btn')) {
      const fk = btn.dataset.msgFilter;
      btn.setAttribute('aria-pressed', String(fk === msgFilter));
      if (fk === 'all') btn.textContent = en ? 'All' : 'Tous';
      else if (fk === 'tasks') btn.textContent = en ? `To do (${openTabTasks})` : `À faire (${openTabTasks})`;
      else if (fk === 'urgent') btn.textContent = urgentTabCount ? `Urgent (${urgentTabCount})` : 'Urgent';
    }

    if (!tab) {
      if (titleEl) titleEl.textContent = en ? 'No chat selected' : 'Aucune discussion sélectionnée';
      if (archivedPill) archivedPill.hidden = true;
      if (renameBtn) renameBtn.disabled = true;
      if (archiveBtn) archiveBtn.hidden = true;
      if (renameForm) renameForm.hidden = true;
      if (pinnedBar) pinnedBar.hidden = true;
      if (messagesList) messagesList.replaceChildren();
      if (emptyState) {
        emptyState.hidden = false;
        emptyState.textContent = tabFilter === 'archived'
          ? (en ? 'No archived conversations.' : 'Aucune conversation archivée.')
          : (en ? 'Create a tab to start chatting.' : 'Créez un onglet pour commencer.');
      }
      if (archivedNotice) archivedNotice.hidden = true;
      if (composerForm) composerForm.hidden = true;
      renderLinkPicker();
      renderPendingLinks();
      return;
    }

    if (titleEl) titleEl.textContent = tab.title;
    if (archivedPill) archivedPill.hidden = !tab.archived;
    if (renameBtn) renameBtn.disabled = false;
    if (archiveBtn) {
      archiveBtn.hidden = false;
      archiveBtn.textContent = tab.archived ? (en ? 'Restore' : 'Restaurer') : (en ? 'Archive' : 'Archiver');
    }
    if (renameForm) {
      renameForm.hidden = !renameOpen;
      if (renameOpen) {
        const input = q('chat-rename-tab-input');
        if (input && document.activeElement !== input) input.value = tab.title;
      }
    }

    if (pinnedBar) {
      if (tab.pinnedLink) {
        pinnedBar.hidden = false;
        const lbl = el('span', 'chat-pinned-label small', en ? 'Pinned record' : 'Dossier épinglé');
        pinnedBar.replaceChildren(lbl, makeLinkCard(tab.pinnedLink, { showUnpinBtn: true }));
      } else {
        pinnedBar.hidden = true;
        pinnedBar.replaceChildren();
      }
    }

    const msgs = tabAllMsgs.filter((m) => {
      if (msgFilter === 'tasks') return m.isTask && m.taskStatus !== 'done';
      if (msgFilter === 'urgent') return Boolean(m.urgent);
      return true;
    });
    if (messagesList) {
      const nodes = msgs.map((m) => {
        const own = Boolean(m.senderSessionId && localSessionId && m.senderSessionId === localSessionId);
        const cls = [
          'chat-message',
          own ? 'is-own-session' : '',
          m.urgent ? 'is-urgent' : '',
          m.isTask ? `is-task is-task-${m.taskStatus || 'todo'}` : '',
        ].filter(Boolean).join(' ');
        const article = el('article', cls);
        article.dataset.messageId = m.id;
        const head = el('div', 'chat-message-head');
        head.append(el('strong', 'chat-message-sender', m.senderName));
        const rLabel = roleLabel(m.senderRole);
        if (rLabel) head.append(el('span', 'chat-role-pill', rLabel));
        if (m.urgent) head.append(el('span', 'chat-urgent-pill', 'Urgent'));
        if (m.isTask) {
          const aLabel = assigneeLabel(m.assigneeRole);
          if (aLabel) head.append(el('span', `chat-agenda-role-tag is-${m.assigneeRole || 'comptoir'}`, aLabel));
          const stText = m.taskStatus === 'done'
            ? (en ? `Done ✓${m.taskCompletedBy ? ` · ${m.taskCompletedBy}` : ''}` : `Fait ✓${m.taskCompletedBy ? ` · ${m.taskCompletedBy}` : ''}`)
            : (m.taskStatus === 'doing' ? (en ? 'In progress' : 'En cours') : (en ? 'To do' : 'À faire'));
          head.append(el('span', `chat-task-status-pill is-${m.taskStatus || 'todo'}`, stText));
        }
        if (m.dueDate) {
          const isOver = m.dueDate < todayIso && !isAgendaItemDone(m);
          const sh = shiftLabel(m.shiftSlot);
          const dueLbl = `Agenda · ${formatShortAgendaDate(m.dueDate, en)}${sh ? ` (${sh})` : ''}`;
          const dueBtn = el('button', `chat-due-pill${isOver ? ' is-overdue' : ''}`, dueLbl);
          dueBtn.type = 'button';
          dueBtn.addEventListener('click', () => openAgendaOnDate(m.dueDate));
          head.append(dueBtn);
        }
        head.append(el('time', 'chat-message-time small muted', formatMessageTime(m.createdAt)));
        article.append(head);
        if (m.text) {
          article.append(el('p', 'chat-message-text', m.text));
        }
        if (Array.isArray(m.links) && m.links.length > 0) {
          const linksWrap = el('div', 'chat-message-links');
          for (const link of m.links) {
            linksWrap.append(makeLinkCard(link, { showPinBtn: !tab.archived }));
          }
          article.append(linksWrap);
        }
        if (!tab.archived) {
          const actionBar = el('div', 'chat-task-actions');
          if (m.isTask) {
            if (m.taskStatus === 'todo') {
              const doingBtn = el('button', 'ghost compact-btn', en ? 'In progress' : 'En cours');
              doingBtn.type = 'button';
              doingBtn.addEventListener('click', () => { void updateTaskStatus(m.id, 'doing'); });
              actionBar.append(doingBtn);
            }
            const doneBtn = el(
              'button',
              m.taskStatus === 'done' ? 'ghost compact-btn' : 'primary compact-btn chat-task-done-btn',
              m.taskStatus === 'done' ? (en ? 'Reopen' : 'Rouvrir') : (en ? 'Done ✓' : 'Fait ✓'),
            );
            doneBtn.type = 'button';
            doneBtn.addEventListener('click', () => {
              void updateTaskStatus(m.id, m.taskStatus === 'done' ? 'todo' : 'done');
            });
            actionBar.append(doneBtn);
          }
          const schedBtn = el(
            'button',
            'ghost compact-btn chat-msg-agenda-btn',
            m.dueDate ? (en ? 'Reschedule' : 'Changer date') : '+ Agenda',
          );
          schedBtn.type = 'button';
          schedBtn.setAttribute('aria-expanded', String(schedulePopoverMsgId === m.id));
          schedBtn.addEventListener('click', () => {
            schedulePopoverMsgId = schedulePopoverMsgId === m.id ? '' : m.id;
            render();
          });
          actionBar.append(schedBtn);
          article.append(actionBar);

          if (schedulePopoverMsgId === m.id) {
            const schedForm = el('form', 'chat-agenda-move-row');
            const dIn = el('input', 'chat-agenda-date-input');
            dIn.type = 'date';
            dIn.value = m.dueDate || todayIso;
            dIn.setAttribute('aria-label', en ? 'Agenda date' : 'Date agenda');
            const todayQuick = el('button', 'secondary compact-btn', en ? 'Today' : 'Auj.');
            todayQuick.type = 'button';
            todayQuick.addEventListener('click', () => {
              schedulePopoverMsgId = '';
              void updateMessageSchedule(m.id, { dueDate: todayIso });
            });
            const tomQuick = el('button', 'secondary compact-btn', en ? 'Tomorrow' : 'Dem.');
            tomQuick.type = 'button';
            tomQuick.addEventListener('click', () => {
              schedulePopoverMsgId = '';
              void updateMessageSchedule(m.id, { dueDate: shiftIsoDate(todayIso, 1) });
            });
            const okBtn = el('button', 'primary compact-btn', 'OK');
            okBtn.type = 'submit';
            schedForm.append(todayQuick, tomQuick, dIn, okBtn);
            if (m.dueDate) {
              const clearBtn = el('button', 'ghost compact-btn', en ? 'Remove' : 'Retirer');
              clearBtn.type = 'button';
              clearBtn.addEventListener('click', () => {
                schedulePopoverMsgId = '';
                void updateMessageSchedule(m.id, { dueDate: '', shiftSlot: '' });
              });
              schedForm.append(clearBtn);
            }
            schedForm.addEventListener('submit', (ev) => {
              ev.preventDefault();
              if (!isValidIsoDate(dIn.value)) return;
              schedulePopoverMsgId = '';
              void updateMessageSchedule(m.id, { dueDate: dIn.value });
            });
            article.append(schedForm);
          }
        }
        return article;
      });
      messagesList.replaceChildren(...nodes);
      messagesList.hidden = msgs.length === 0;
    }
    if (emptyState) {
      emptyState.hidden = msgs.length > 0;
      emptyState.textContent = msgFilter === 'tasks'
        ? (en ? 'No open tasks in this tab.' : 'Aucune tâche en attente dans cet onglet.')
        : msgFilter === 'urgent'
          ? (en ? 'No urgent messages in this tab.' : 'Aucun message urgent dans cet onglet.')
          : (en ? 'No messages in this tab yet.' : 'Aucun message dans cet onglet pour le moment.');
    }
    if (archivedNotice) archivedNotice.hidden = !tab.archived;
    if (composerForm) composerForm.hidden = Boolean(tab.archived);

    renderLinkPicker();
    renderPendingLinks();
  }

  async function refreshLinkOptions() {
    const reply = await options.api?.('pharmacy-chat-link-options', {});
    if (reply?.ok && reply.items) {
      linkOptions = reply.items;
      renderLinkPicker();
    }
  }

  async function pinLinkToActiveTab(link) {
    const tab = currentTab();
    if (!tab) return;
    const sender = resolveActiveSender();
    const reply = await options.api?.('pharmacy-chat-tab-save', {
      id: tab.id,
      pinnedLink: link,
      pinnedBy: sender?.name || '',
    });
    if (reply?.ok) {
      chatState = reply.chat;
      setStatus(isEn() ? 'Record pinned to thread header.' : 'Dossier épinglé en en-tête.');
      render();
    }
  }

  async function unpinActiveTab() {
    const tab = currentTab();
    if (!tab) return;
    const reply = await options.api?.('pharmacy-chat-tab-save', {
      id: tab.id,
      clearPinnedLink: true,
    });
    if (reply?.ok) {
      chatState = reply.chat;
      setStatus('');
      render();
    }
  }

  async function updateTaskStatus(msgId, taskStatus) {
    const sender = resolveActiveSender();
    const reply = await options.api?.('pharmacy-chat-message-update', {
      id: msgId,
      taskStatus,
      completedBy: sender?.name || activeVaultActor?.name || '',
    });
    if (reply?.ok) {
      chatState = reply.chat;
      render();
    }
  }

  async function updateMessageSchedule(msgId, { dueDate, shiftSlot } = {}) {
    const payload = { id: msgId, dueDate: dueDate || '' };
    if (shiftSlot !== undefined) payload.shiftSlot = shiftSlot;
    const reply = await options.api?.('pharmacy-chat-message-update', payload);
    if (reply?.ok) {
      chatState = reply.chat;
      render();
    }
  }

  async function deleteChatMessage(msgId) {
    const reply = await options.api?.('pharmacy-chat-message-delete', { id: msgId });
    if (reply?.ok) {
      chatState = reply.chat;
      render();
    }
  }

  async function sendMessage() {
    const en = isEn();
    const tab = currentTab();
    if (!tab || tab.archived) return;
    const sender = resolveActiveSender();
    if (!sender) {
      identityFormOpen = true;
      renderSenders();
      setStatus(en ? 'Enter your name first.' : 'Indiquez votre prénom d’abord.');
      q('chat-sender-name-input')?.focus?.();
      return;
    }
    const input = q('chat-composer-input');
    const textVal = input?.value?.trim?.() ?? '';
    if (!textVal && pendingLinks.length === 0) {
      setStatus(en ? 'Write a message or link a record first.' : 'Écrivez un message ou liez un dossier.');
      input?.focus?.();
      return;
    }
    const sendBtn = q('chat-send-btn');
    if (sendBtn) sendBtn.disabled = true;
    try {
      ensureLocalScope();
      const dueDateVal = composeIsTask && isValidIsoDate(composeDueDate) ? composeDueDate : '';
      const reply = await options.api?.('pharmacy-chat-message-add', {
        tabId: tab.id,
        senderName: sender.name,
        senderRole: sender.role,
        senderStaffId: sender.source === 'staff' ? sender.id : '',
        senderSessionId: localSessionId,
        text: textVal,
        links: pendingLinks,
        isTask: composeIsTask || Boolean(dueDateVal),
        assigneeRole: composeIsTask ? composeAssignee : '',
        dueDate: dueDateVal,
        urgent: composeUrgent,
      });
      if (!reply?.ok) {
        setStatus(en ? 'Unable to send message.' : 'Impossible d’envoyer le message.');
        return;
      }
      chatState = reply.chat;
      if (reply.message?.createdAt) markTabRead(tab.id, reply.message.createdAt);
      if (input) input.value = '';
      pendingLinks = [];
      linkPickerOpen = false;
      composeIsTask = false;
      composeUrgent = false;
      composeDueDate = '';
      setStatus('');
      render();
      scrollMessagesToBottom();
      input?.focus?.();
    } finally {
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  async function addAgendaItem() {
    const en = isEn();
    const sender = resolveActiveSender();
    if (!sender) {
      identityFormOpen = true;
      renderSenders();
      setStatus(en ? 'Enter your name first.' : 'Indiquez votre prénom d’abord.');
      q('chat-sender-name-input')?.focus?.();
      return;
    }
    const input = q('chat-agenda-input');
    const textVal = input?.value?.trim?.() ?? '';
    if (!textVal && agendaPendingLinks.length === 0) {
      setStatus(en ? 'Write a note or link a record.' : 'Écrivez une note ou liez un dossier.');
      input?.focus?.();
      return;
    }
    const dateVal = q('chat-agenda-date')?.value || agendaSelectedDate;
    if (!isValidIsoDate(dateVal)) {
      setStatus(en ? 'Select a valid date.' : 'Choisissez une date valide.');
      q('chat-agenda-date')?.focus?.();
      return;
    }
    const submitBtn = q('chat-agenda-submit');
    if (submitBtn) submitBtn.disabled = true;
    try {
      ensureLocalScope();
      const targetTab = (chatState.tabs || []).find((t) => t.id === 'lab-general' && !t.archived)
        || filteredTabs()[0]
        || { id: 'lab-general' };
      const reply = await options.api?.('pharmacy-chat-message-add', {
        tabId: targetTab.id,
        senderName: sender.name,
        senderRole: sender.role,
        senderStaffId: sender.source === 'staff' ? sender.id : '',
        senderSessionId: localSessionId,
        text: textVal,
        links: agendaPendingLinks,
        isTask: true,
        assigneeRole: agendaAssignee || 'comptoir',
        dueDate: dateVal,
        shiftSlot: agendaShift,
        urgent: agendaUrgent,
      });
      if (!reply?.ok) {
        setStatus(en ? 'Unable to add note.' : 'Impossible d’ajouter la note.');
        return;
      }
      chatState = reply.chat;
      if (reply.message?.createdAt) markTabRead(targetTab.id, reply.message.createdAt);
      if (input) input.value = '';
      agendaPendingLinks = [];
      linkPickerOpen = false;
      agendaUrgent = false;
      selectAgendaDate(dateVal);
      setStatus('');
      render();
      input?.focus?.();
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function bindEvents() {
    q('chat-filter-active')?.addEventListener('click', () => {
      tabFilter = 'active';
      renameOpen = false;
      const list = filteredTabs();
      if (list.length && !list.some((t) => t.id === activeTabId)) activeTabId = list[0].id;
      if (options.isVisible?.()) markTabRead(activeTabId);
      render();
    });

    q('chat-filter-archived')?.addEventListener('click', () => {
      tabFilter = 'archived';
      renameOpen = false;
      const list = filteredTabs();
      if (list.length && !list.some((t) => t.id === activeTabId)) activeTabId = list[0].id;
      render();
    });

    q('chat-new-tab-btn')?.addEventListener('click', () => {
      newTabOpen = !newTabOpen;
      const form = q('chat-new-tab-form');
      if (form) form.hidden = !newTabOpen;
      if (newTabOpen) q('chat-new-tab-input')?.focus?.();
    });

    q('chat-new-tab-cancel')?.addEventListener('click', () => {
      newTabOpen = false;
      q('chat-new-tab-form').hidden = true;
      q('chat-new-tab-input').value = '';
    });

    q('chat-new-tab-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const titleVal = q('chat-new-tab-input')?.value?.trim?.() ?? '';
      if (!titleVal) return;
      const sender = resolveActiveSender();
      const reply = await options.api?.('pharmacy-chat-tab-save', {
        title: titleVal,
        archived: false,
        createdBy: sender?.name || '',
      });
      if (reply?.ok) {
        chatState = reply.chat;
        tabFilter = 'active';
        activeTabId = reply.tab.id;
        newTabOpen = false;
        q('chat-new-tab-form').hidden = true;
        q('chat-new-tab-input').value = '';
        setStatus('');
        render();
        q('chat-composer-input')?.focus?.();
      }
    });

    q('chat-rename-tab-btn')?.addEventListener('click', () => {
      const tab = currentTab();
      if (!tab) return;
      renameOpen = !renameOpen;
      const form = q('chat-rename-tab-form');
      if (form) form.hidden = !renameOpen;
      if (renameOpen) {
        const input = q('chat-rename-tab-input');
        if (input) {
          input.value = tab.title;
          input.focus?.();
        }
      }
    });

    q('chat-rename-tab-cancel')?.addEventListener('click', () => {
      renameOpen = false;
      q('chat-rename-tab-form').hidden = true;
    });

    q('chat-rename-tab-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const tab = currentTab();
      if (!tab) return;
      const nextTitle = q('chat-rename-tab-input')?.value?.trim?.() ?? '';
      if (!nextTitle) return;
      const reply = await options.api?.('pharmacy-chat-tab-save', {
        id: tab.id,
        title: nextTitle,
      });
      if (reply?.ok) {
        chatState = reply.chat;
        renameOpen = false;
        setStatus('');
        render();
      }
    });

    const toggleArchive = async () => {
      const tab = currentTab();
      if (!tab) return;
      const nextArchived = !tab.archived;
      const reply = await options.api?.('pharmacy-chat-tab-save', {
        id: tab.id,
        archived: nextArchived,
      });
      if (reply?.ok) {
        chatState = reply.chat;
        renameOpen = false;
        tabFilter = 'active';
        if (nextArchived) {
          const remaining = filteredTabs();
          activeTabId = remaining[0]?.id || '';
        } else {
          activeTabId = tab.id;
        }
        setStatus(nextArchived
          ? (isEn() ? 'Conversation archived.' : 'Conversation archivée.')
          : (isEn() ? 'Conversation restored.' : 'Conversation restaurée.'));
        render();
      }
    };
    q('chat-archive-tab-btn')?.addEventListener('click', () => { void toggleArchive(); });
    q('chat-restore-inline-btn')?.addEventListener('click', () => { void toggleArchive(); });

    q('chat-identity-prompt')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = q('chat-sender-name-input')?.value?.trim?.() ?? '';
      const role = q('chat-sender-role-select')?.value ?? '';
      if (!name) {
        setStatus(isEn() ? 'Enter your name.' : 'Entrez votre prénom.');
        q('chat-sender-name-input')?.focus?.();
        return;
      }
      selectSender({
        source: 'local',
        id: `local-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || Date.now()}`,
        name,
        role,
      }, { explicit: true });
      q('chat-sender-name-input').value = '';
      q('chat-sender-role-select').value = '';
      identityFormOpen = false;
      setStatus('');
      renderSenders();
      const focusTarget = workspaceMode === 'agenda' ? q('chat-agenda-input') : q('chat-composer-input');
      focusTarget?.focus?.();
    });

    q('chat-sender-cancel-btn')?.addEventListener('click', () => {
      identityFormOpen = false;
      q('chat-identity-prompt').hidden = true;
    });

    const toggleLinkPicker = () => {
      linkPickerOpen = !linkPickerOpen;
      renderLinkPicker();
      if (linkPickerOpen) {
        void refreshLinkOptions();
        q('chat-link-search')?.focus?.();
      }
    };
    q('chat-attach-toggle')?.addEventListener('click', toggleLinkPicker);
    q('chat-agenda-attach')?.addEventListener('click', toggleLinkPicker);

    q('chat-link-picker-close')?.addEventListener('click', () => {
      linkPickerOpen = false;
      renderLinkPicker();
    });

    q('chat-link-search')?.addEventListener('input', (ev) => {
      linkSearch = ev.target?.value ?? '';
      renderLinkPicker();
    });

    for (const btn of container.querySelectorAll('.chat-link-cat-btn')) {
      btn.addEventListener('click', () => {
        linkCategory = btn.dataset.linkCat || 'all';
        renderLinkPicker();
      });
    }

    for (const btn of container.querySelectorAll('.chat-msg-filter-btn')) {
      btn.addEventListener('click', () => {
        msgFilter = btn.dataset.msgFilter || 'all';
        render();
      });
    }

    q('chat-sticky-toggle')?.addEventListener('click', () => {
      stickyFormOpen = !stickyFormOpen;
      renderStickies();
      if (stickyFormOpen) q('chat-sticky-input')?.focus?.();
    });

    q('chat-sticky-cancel')?.addEventListener('click', () => {
      stickyFormOpen = false;
      const si = q('chat-sticky-input');
      if (si) si.value = '';
      renderStickies();
    });

    for (const dot of container.querySelectorAll('.chat-sticky-color-dot')) {
      dot.addEventListener('click', () => {
        stickyColor = dot.dataset.stickyColor || 'amber';
        renderStickies();
      });
    }

    q('chat-sticky-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const textVal = q('chat-sticky-input')?.value?.trim?.() ?? '';
      if (!textVal) return;
      const sender = resolveActiveSender();
      const reply = await options.api?.('pharmacy-chat-sticky-save', {
        text: textVal,
        color: stickyColor,
        authorName: sender?.name || activeVaultActor?.name || '',
        authorRole: sender?.role || activeVaultActor?.role || '',
      });
      if (reply?.ok) {
        chatState = reply.chat;
        stickyFormOpen = false;
        const si = q('chat-sticky-input');
        if (si) si.value = '';
        render();
      }
    });

    q('chat-task-toggle')?.addEventListener('click', () => {
      composeIsTask = !composeIsTask;
      syncComposerModeUi();
      q('chat-composer-input')?.focus?.();
    });

    q('chat-assignee-select')?.addEventListener('change', (ev) => {
      composeAssignee = ev.target?.value || 'comptoir';
    });

    q('chat-composer-due-date')?.addEventListener('change', (ev) => {
      composeDueDate = ev.target?.value || '';
    });

    q('chat-urgent-toggle')?.addEventListener('click', () => {
      composeUrgent = !composeUrgent;
      syncComposerModeUi();
      q('chat-composer-input')?.focus?.();
    });

    q('chat-composer-input')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        void sendMessage();
      }
    });

    q('chat-composer-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void sendMessage();
    });

    // ---- Agenda events ----
    q('chat-agenda-today-btn')?.addEventListener('click', () => {
      selectAgendaDate(localIsoDate());
      if (agendaView === 'list') agendaView = 'day';
      applyStaticLang();
      renderAgendaView();
    });

    for (const btn of container.querySelectorAll('.chat-agenda-view-btn')) {
      btn.addEventListener('click', () => {
        const nextView = btn.dataset.agendaView;
        if (['day', 'week', 'month', 'list'].includes(nextView)) {
          agendaView = nextView;
          renderAgendaView();
        }
      });
    }

    q('chat-agenda-search')?.addEventListener('input', (ev) => {
      agendaQuery = ev.target?.value ?? '';
      renderAgendaView();
    });

    q('chat-agenda-search-clear')?.addEventListener('click', () => {
      agendaQuery = '';
      const sIn = q('chat-agenda-search');
      if (sIn) sIn.value = '';
      renderAgendaView();
      sIn?.focus?.();
    });

    q('chat-agenda-cal-prev')?.addEventListener('click', () => {
      agendaCalMonth -= 1;
      if (agendaCalMonth < 0) {
        agendaCalMonth = 11;
        agendaCalYear -= 1;
      }
      renderAgendaView();
    });

    q('chat-agenda-cal-next')?.addEventListener('click', () => {
      agendaCalMonth += 1;
      if (agendaCalMonth > 11) {
        agendaCalMonth = 0;
        agendaCalYear += 1;
      }
      renderAgendaView();
    });

    q('chat-agenda-prev-step')?.addEventListener('click', () => {
      if (agendaView === 'month') {
        agendaCalMonth -= 1;
        if (agendaCalMonth < 0) { agendaCalMonth = 11; agendaCalYear -= 1; }
      } else {
        selectAgendaDate(shiftIsoDate(agendaSelectedDate, agendaView === 'week' ? -7 : -1));
      }
      applyStaticLang();
      renderAgendaView();
    });

    q('chat-agenda-next-step')?.addEventListener('click', () => {
      if (agendaView === 'month') {
        agendaCalMonth += 1;
        if (agendaCalMonth > 11) { agendaCalMonth = 0; agendaCalYear += 1; }
      } else {
        selectAgendaDate(shiftIsoDate(agendaSelectedDate, agendaView === 'week' ? 7 : 1));
      }
      applyStaticLang();
      renderAgendaView();
    });

    q('chat-agenda-overdue-move-all')?.addEventListener('click', async () => {
      const todayIso = localIsoDate();
      const summary = summarizeAgendaByDate(chatState.messages, {
        archivedTabIds: archivedTabIdSet(),
        todayIso,
      });
      for (const item of summary.overdue) {
        const reply = await options.api?.('pharmacy-chat-message-update', {
          id: item.id,
          dueDate: todayIso,
        });
        if (reply?.ok) chatState = reply.chat;
      }
      selectAgendaDate(todayIso);
      render();
    });

    q('chat-agenda-print-btn')?.addEventListener('click', () => {
      container.dataset.printAgenda = 'true';
      try {
        window.print?.();
      } finally {
        setTimeout(() => { delete container.dataset.printAgenda; }, 400);
      }
    });

    for (const btn of container.querySelectorAll('.chat-agenda-status-btn')) {
      btn.addEventListener('click', () => {
        agendaStatusFilter = btn.dataset.agendaStatus || 'open';
        renderAgendaView();
      });
    }

    for (const btn of container.querySelectorAll('.chat-agenda-role-btn')) {
      btn.addEventListener('click', () => {
        agendaRoleFilter = btn.dataset.agendaRole || 'all';
        renderAgendaView();
      });
    }

    q('chat-agenda-date')?.addEventListener('change', (ev) => {
      const val = ev.target?.value || '';
      if (isValidIsoDate(val)) {
        selectAgendaDate(val);
        applyStaticLang();
        renderAgendaView();
      }
    });

    q('chat-agenda-shift')?.addEventListener('change', (ev) => {
      agendaShift = ev.target?.value || '';
    });

    q('chat-agenda-assignee')?.addEventListener('change', (ev) => {
      agendaAssignee = ev.target?.value || 'comptoir';
      syncComposerModeUi();
    });

    q('chat-agenda-urgent')?.addEventListener('click', () => {
      agendaUrgent = !agendaUrgent;
      syncComposerModeUi();
      q('chat-agenda-input')?.focus?.();
    });

    q('chat-agenda-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void addAgendaItem();
    });
  }

  async function refresh({ markReadIfVisible = true } = {}) {
    const seq = ++loadSeq;
    ensureLocalScope();
    const reply = await options.api?.('pharmacy-chat-get', {});
    if (seq !== loadSeq || !reply?.ok) return;
    chatState = reply.chat;
    staffRoster = Array.isArray(reply.staffRoster) ? reply.staffRoster : [];
    activeVaultActor = reply.activeActor ?? null;
    if (markReadIfVisible && options.isVisible?.() && workspaceMode === 'chat') {
      const tab = currentTab();
      if (tab && !tab.archived) markTabRead(tab.id);
    }
    render();
  }

  async function activate(mode = '') {
    ensureLocalScope();
    if (mode === 'chat' || mode === 'agenda') {
      workspaceMode = mode;
      linkPickerOpen = false;
      schedulePopoverMsgId = '';
      agendaMoveMsgId = '';
    }
    await refresh({ markReadIfVisible: true });
    if (workspaceMode === 'chat') scrollMessagesToBottom();
    if (linkPickerOpen) void refreshLinkOptions();
  }

  function syncStaffActor(actor) {
    activeVaultActor = actor ?? null;
    if (actor?.name) {
      // Explicit switch via topbar "Choisir un utilisateur" updates the active author seamlessly
      userOverrodeStaff = false;
      selectSender({ source: 'staff', id: actor.id || '', name: actor.name, role: actor.role || '' }, { explicit: false });
    }
    renderSenders();
  }

  async function composeForRecord(link, { isTask = true, assigneeRole = 'comptoir', urgent = false, text = '', dueDate = '' } = {}) {
    if (isValidIsoDate(dueDate)) {
      await activate('agenda');
      selectAgendaDate(dueDate);
      if (link && link.kind && link.recordId) {
        const k = linkKey(link);
        if (!agendaPendingLinks.some((p) => linkKey(p) === k)) {
          agendaPendingLinks = [...agendaPendingLinks.slice(0, 4), link];
        }
      }
      agendaAssignee = assigneeRole || 'comptoir';
      agendaUrgent = Boolean(urgent);
      render();
      const input = q('chat-agenda-input');
      if (input) {
        if (text && !input.value.trim()) input.value = text;
        input.focus?.();
      }
      return;
    }
    await activate('chat');
    tabFilter = 'active';
    msgFilter = 'all';
    const activeTabs = filteredTabs();
    if (activeTabs.length && !activeTabs.some((t) => t.id === activeTabId)) {
      activeTabId = activeTabs[0].id;
    }
    if (link && link.kind && link.recordId) {
      const k = linkKey(link);
      if (!pendingLinks.some((p) => linkKey(p) === k)) {
        pendingLinks = [...pendingLinks.slice(0, 4), link];
      }
    }
    composeIsTask = Boolean(isTask);
    composeAssignee = assigneeRole || 'comptoir';
    composeUrgent = Boolean(urgent);
    render();
    const input = q('chat-composer-input');
    if (input) {
      if (text && !input.value.trim()) input.value = text;
      input.focus?.();
    }
    scrollMessagesToBottom();
  }

  function reset() {
    loadSeq += 1;
    chatState = { tabs: [], messages: [], stickies: [], updatedAt: 0 };
    staffRoster = [];
    activeVaultActor = null;
    workspaceMode = 'chat';
    pendingLinks = [];
    agendaPendingLinks = [];
    linkPickerOpen = false;
    linkSearch = '';
    linkCategory = 'all';
    linkOptions = { consultations: [], followups: [], vaccinations: [] };
    renameOpen = false;
    newTabOpen = false;
    identityFormOpen = false;
    stickyFormOpen = false;
    stickyColor = 'amber';
    composeIsTask = false;
    composeUrgent = false;
    composeAssignee = 'comptoir';
    composeDueDate = '';
    schedulePopoverMsgId = '';
    agendaMoveMsgId = '';
    agendaView = 'day';
    agendaStatusFilter = 'open';
    agendaRoleFilter = 'all';
    agendaQuery = '';
    agendaAssignee = 'comptoir';
    agendaShift = '';
    agendaUrgent = false;
    selectAgendaDate(localIsoDate());
    tabFilter = 'active';
    msgFilter = 'all';
    activeTabId = 'lab-general';
    scopePrefix = '';
    localSessionId = '';
    readCursors = {};
    senderStore = { activeId: '', activeSource: '', activeName: '', activeRole: '', localSenders: [] };
    userOverrodeStaff = false;
    const comp = q('chat-composer-input');
    if (comp) comp.value = '';
    const agIn = q('chat-agenda-input');
    if (agIn) agIn.value = '';
    const agSearch = q('chat-agenda-search');
    if (agSearch) agSearch.value = '';
    setStatus('');
    render();
  }

  buildSkeleton();
  window.addEventListener('pharmasoins:langchange', () => {
    render();
  });

  return { activate, refresh, syncStaffActor, reset, composeForRecord, openAgendaOnDate, getUnreadSummary: computeUnread };
}
