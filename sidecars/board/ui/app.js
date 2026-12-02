(() => {
const {
  getAvailableLocales,
  getLocale,
  initI18n,
  setLocale,
  t,
  escHtml,
  renderMarkdownSafe,
  sliceMarkdownPreview,
  renderLayeredGraph,
  resolveAvatarUrl,
  createAvatarModalController,
  filterBoardByRun,
  computeMessageTier,
} = globalThis.SubagentBoard;

const STORAGE_KEY = 'subagent_board_prefs_v1';

function clampWidth(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

let pendingPrefsPatch = {};
let prefsSaveTimer = null;
let prefsFlushing = false;

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

async function flushPrefsSave() {
  if (prefsFlushing) return;
  prefsFlushing = true;
  try {
    while (Object.keys(pendingPrefsPatch).length) {
      const batch = pendingPrefsPatch;
      pendingPrefsPatch = {};
      try {
        await apiFetch('/api/prefs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(batch),
        });
      } catch {
        break;
      }
    }
  } finally {
    prefsFlushing = false;
    if (Object.keys(pendingPrefsPatch).length && !prefsSaveTimer) {
      prefsSaveTimer = setTimeout(() => {
        prefsSaveTimer = null;
        flushPrefsSave();
      }, 120);
    }
  }
}

function savePrefs(patch) {
  if (!patch || typeof patch !== 'object') return;
  try {
    const next = { ...loadPrefs(), ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {}
  Object.assign(pendingPrefsPatch, patch);
  clearTimeout(prefsSaveTimer);
  prefsSaveTimer = setTimeout(() => {
    prefsSaveTimer = null;
    flushPrefsSave();
  }, 120);
}

function apiFetch(url, opts) {
  const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  return f(url, opts);
}

function syncThemeScheme() {
  try {
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
    if (!bg) return;
    const m = /^#([0-9a-f]{6})$/i.exec(bg);
    if (!m) return;
    const n = parseInt(m[1], 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    document.documentElement.dataset.theme = lum > 0.55 ? 'light' : 'dark';
  } catch {}
}

const prefs = loadPrefs();
const params = new URLSearchParams(location.search);

const state = {
  convOverride: params.get('conversationId') || '',
  board: null,
  etag: '',
  personas: [],
  userPersonasDir: '',
  personaId: prefs.personaId || 'default',
  editPackId: prefs.editPackId || 'custom',
  channel: prefs.channel === 'main' ? 'main' : 'all',
  runFilter: 'latest',
  leftWidth: clampWidth(prefs.leftWidth, 180, 460, 240),
  rightWidth: clampWidth(prefs.rightWidth, 220, 480, 290),
  memberFilter: '',
  selectedAgentId: '',
  hideKilled: Boolean(prefs.hideKilled),
  showTasks: Boolean(prefs.showTasks),
  search: '',
  searchOpen: false,
  showLeft: prefs.showLeft !== false,
  showRight: window.innerWidth >= 1100 ? (prefs.showRight !== false) : false,
  narrowTab: 'chat',
  rightTab: 'map',
  collapsedTree: new Set(),
  expandedMsgs: new Set(),
  autoFollow: true,
  unreadNew: 0,
  feedInitialized: false,
  lastFilterKey: '',
  lastFeedSig: '',
  lastFeedBannerHtml: '',
  lastFeedNoticeHtml: '',
  lastTreeSig: '',
  lastActiveSig: '',
  lastGraphSig: '',
  lastFocusSig: '',
  lastPersonaSig: '',
  lastRunSig: '',
  graph: { scale: 1, tx: 0, ty: 0, dragging: false, sx: 0, sy: 0 },
};

const MD_CACHE_CAP = 400;
const mdCache = new Map();
const feedMsgNodes = new Map();
const msgElSig = new WeakMap();

function renderMarkdownCached(body, isPreview) {
  const input = isPreview ? sliceMarkdownPreview(body) : String(body || '');
  const hit = mdCache.get(input);
  if (hit !== undefined) {
    mdCache.delete(input);
    mdCache.set(input, hit);
    return hit;
  }
  const html = renderMarkdownSafe(input);
  mdCache.set(input, html);
  if (mdCache.size > MD_CACHE_CAP) mdCache.delete(mdCache.keys().next().value);
  return html;
}

function htmlToElement(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild;
}

function isLongMessage(body) {
  if (!body) return false;
  if (body.length > 280) return true;
  let lines = 1;
  for (let i = 0; i < body.length; i++) {
    if (body.charCodeAt(i) === 10 && ++lines > 5) return true;
  }
  return false;
}

const $ = (id) => document.getElementById(id);

function applyPrefsToState(p) {
  if (!p || typeof p !== 'object') return;
  if (typeof p.personaId === 'string' && p.personaId) state.personaId = p.personaId;
  if (typeof p.editPackId === 'string' && p.editPackId) state.editPackId = p.editPackId;
  if (p.channel === 'main' || p.channel === 'all') state.channel = p.channel;
  if (p.leftWidth !== undefined) state.leftWidth = clampWidth(p.leftWidth, 180, 460, state.leftWidth);
  if (p.rightWidth !== undefined) state.rightWidth = clampWidth(p.rightWidth, 220, 480, state.rightWidth);
  if (typeof p.hideKilled === 'boolean') state.hideKilled = p.hideKilled;
  if (typeof p.showTasks === 'boolean') state.showTasks = p.showTasks;
  if (typeof p.showLeft === 'boolean') state.showLeft = p.showLeft;
  if (typeof p.showRight === 'boolean') {
    state.showRight = window.innerWidth >= 1100 ? p.showRight : false;
  }
  const hk = $('toggle-hide-killed');
  if (hk) hk.checked = state.hideKilled;
  const st = $('toggle-tasks');
  if (st) st.checked = state.showTasks;
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 2400);
}

function activeConvId() {
  return window.sidecar?.conversationId || state.convOverride || '';
}

function packDisplayName(p) {
  if (p?.id === 'default' && p?.source === 'builtin') return t('packDefaultName');
  return p?.name || p?.id || '';
}

function activePack() {
  return state.personas.find((p) => p.id === state.personaId)
    || state.personas.find((p) => p.id === 'default')
    || state.personas[0]
    || { id: 'default', mode: 'initials', fit: 'contain', slots: {} };
}

function activePackSig() {
  const p = activePack();
  return p ? `${p.id}|${p.mode}|${p.fit}|${JSON.stringify(p.slots || {})}` : '';
}

function avatarHtmlForPack(pack, agent, px = 32) {
  const tint = Number.isInteger(agent.tint) ? agent.tint : 0;
  const cls = `avatar-box tint-${tint}`;
  const style = `width:${px}px;height:${px}px;`;
  const url = resolveAvatarUrl(pack, agent);
  if (url) {
    const fitCls = pack?.fit === 'cover' ? 'fit-cover' : 'fit-contain';
    return `<div class="${cls}" data-main="${Boolean(agent.isMain)}" data-state="${escHtml(agent.state)}" style="${style}">
      <img src="${escHtml(url)}" alt="" decoding="async" class="${fitCls}">
    </div>`;
  }
  const code = String(agent.role || 'AG').split(/[\s(]/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'AG';
  return `<div class="${cls}" data-main="${Boolean(agent.isMain)}" data-state="${escHtml(agent.state)}" style="${style}">
    <span class="avatar-initials">${escHtml(code)}</span>
  </div>`;
}

function avatarHtml(agent, px = 32) {
  return avatarHtmlForPack(activePack(), agent, px);
}

function miniAvatarHtml(agent) {
  const pack = activePack();
  const tint = Number.isInteger(agent.tint) ? agent.tint : 0;
  const url = resolveAvatarUrl(pack, agent);
  if (url) {
    const fitCls = pack?.fit === 'cover' ? 'fit-cover' : 'fit-contain';
    return `<span class="avatar-box avatar-mini tint-${tint}"><img src="${escHtml(url)}" alt="" decoding="async" class="${fitCls}"></span>`;
  }
  const code = String(agent.role || 'AG').split(/[\s(]/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'AG';
  return `<span class="avatar-box avatar-mini tint-${tint}"><span class="avatar-initials">${escHtml(code)}</span></span>`;
}

function formatTime(isoOrStr) {
  if (!isoOrStr) return '';
  const d = new Date(String(isoOrStr).includes('T') ? isoOrStr : String(isoOrStr).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatAgo(ms) {
  if (!ms) return '';
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  return `${hr}h`;
}

function applyStaticLabels() {
  $('hdr-title').textContent = t('title');
  $('btn-toggle-left').setAttribute('aria-label', t('ariaToggleLeft'));
  $('conv-select').setAttribute('aria-label', t('ariaConversation'));
  $('lang-select').setAttribute('aria-label', t('ariaLanguage'));
  $('persona-select').setAttribute('aria-label', t('ariaPersona'));
  $('run-select').setAttribute('aria-label', t('ariaRun'));
  $('resizer-left').title = t('resizerHint');
  $('resizer-right').title = t('resizerHint');
  $('btn-toggle-search').setAttribute('aria-label', t('ariaSearch'));
  $('btn-close-right').setAttribute('aria-label', t('ariaClose'));
  $('btn-close-modal').setAttribute('aria-label', t('ariaClose'));
  $('pack-tabs').setAttribute('aria-label', t('ariaCustomPack'));
  $('btn-refresh').setAttribute('aria-label', t('ariaRefresh'));
  $('btn-refresh').title = t('ariaRefresh');
  $('mod-readonly-badge').textContent = t('packReadonlyBadge');
  $('lbl-btn-avatars').textContent = t('btnAvatars');
  $('lbl-btn-graph').textContent = t('btnGraph');
  $('ch-main').textContent = t('chMain');
  $('ch-all').textContent = t('chAll');
  $('lbl-squad').textContent = t('squad');
  $('lbl-active-only').textContent = t('activeOnly');
  if ($('toggle-hide-killed')?.parentElement) {
    $('toggle-hide-killed').parentElement.title = t('activeOnlyHint');
  }
  $('search-input').placeholder = t('searchPlaceholder');
  $('lbl-show-tasks').textContent = t('showTasks');
  $('rtab-map').textContent = t('rtabMap');
  $('rtab-focus').textContent = t('rtabFocus');
  $('lbl-graph-hint').textContent = t('graphHint');
  $('empty-title').textContent = t('emptyTitle');
  $('empty-body').textContent = t('emptyBody');
  $('mod-title').textContent = t('modTitle');
  $('mod-sub').textContent = t('modSub');
  $('lbl-new-pack').textContent = t('modNewPack');
  $('btn-create-pack').textContent = t('modCreate');
  $('btn-cancel-pack').textContent = t('modCancel');
  $('btn-del-pack').textContent = t('modDelPack');
  $('mod-preview-lbl').textContent = t('modPreviewLbl');
  $('mod-core-lbl').textContent = t('modCoreLbl');
  $('mod-state-lbl').textContent = t('modStateLbl');
  $('mod-fit-lbl').textContent = t('modFitLbl');
  $('fit-contain').textContent = t('fitContain');
  $('fit-cover').textContent = t('fitCover');
  $('btn-copy-path').textContent = t('modCopyPath');
  $('btn-rescan').textContent = t('modRescan');

  const ntabs = $('narrow-tabs').querySelectorAll('button');
  ntabs[0].textContent = t('ntabChat');
  ntabs[1].textContent = t('ntabSquad');
  ntabs[2].textContent = t('ntabGraph');

  const langSel = $('lang-select');
  langSel.innerHTML = getAvailableLocales()
    .map((l) => `<option value="${escHtml(l.code)}">${escHtml(l.label)}</option>`)
    .join('');
  langSel.value = getLocale();
}

function renderPersonaSelect() {
  const sel = $('persona-select');
  const sig = JSON.stringify([getLocale(), state.personas.map((p) => [p.id, p.name, p.source])]);
  if (sig !== state.lastPersonaSig) {
    state.lastPersonaSig = sig;
    const userPacks = state.personas.filter((p) => p.source === 'user');
    const builtinPacks = state.personas.filter((p) => p.source !== 'user');
    const renderOpts = (list) => list
      .map((p) => `<option value="${escHtml(p.id)}">${escHtml(packDisplayName(p))}</option>`)
      .join('');
    const groups = [];
    if (builtinPacks.length) {
      groups.push(`<optgroup label="${escHtml(t('packGroupBuiltin'))}">${renderOpts(builtinPacks)}</optgroup>`);
    }
    if (userPacks.length) {
      groups.push(`<optgroup label="${escHtml(t('packGroupUser'))}">${renderOpts(userPacks)}</optgroup>`);
    }
    sel.innerHTML = groups.join('');
  }
  if (state.personas.some((p) => p.id === state.personaId)) {
    sel.value = state.personaId;
  } else if (state.personas.length) {
    state.personaId = (state.personas.find((p) => p.id === 'default') || state.personas[0]).id;
    sel.value = state.personaId;
  }
}

function applyLayout() {
  const narrow = window.innerWidth < 680;
  $('btn-toggle-left').classList.toggle('hidden', narrow);
  $('btn-toggle-right').classList.toggle('hidden', narrow);
  $('btn-toggle-right').classList.toggle('active', state.showRight);
  $('narrow-tabs').classList.toggle('hidden', !narrow);

  const left = $('col-left');
  const center = $('col-center');
  const right = $('col-right');
  const resLeft = $('resizer-left');
  const resRight = $('resizer-right');

  left.classList.remove('hidden', 'full');
  center.classList.remove('hidden');
  right.classList.remove('hidden', 'full');

  if (narrow) {
    left.style.width = '';
    right.style.width = '';
    resLeft.classList.add('hidden');
    resRight.classList.add('hidden');
    $('narrow-tabs').querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.ntab === state.narrowTab);
    });
    if (state.narrowTab === 'chat') {
      left.classList.add('hidden');
      right.classList.add('hidden');
    } else if (state.narrowTab === 'squad') {
      left.classList.add('full');
      center.classList.add('hidden');
      right.classList.add('hidden');
    } else {
      right.classList.add('full');
      left.classList.add('hidden');
      center.classList.add('hidden');
    }
  } else {
    left.style.width = `${state.leftWidth}px`;
    right.style.width = `${state.rightWidth}px`;
    if (!state.showLeft) left.classList.add('hidden');
    if (!state.showRight) right.classList.add('hidden');
    resLeft.classList.toggle('hidden', !state.showLeft);
    resRight.classList.toggle('hidden', !state.showRight);
  }

  $('rpane-map').classList.toggle('hidden', state.rightTab !== 'map');
  $('rpane-focus').classList.toggle('hidden', state.rightTab !== 'focus');
  $('rtab-map').classList.toggle('active', state.rightTab === 'map');
  $('rtab-focus').classList.toggle('active', state.rightTab === 'focus');
}

function renderOrgTree(board) {
  const agents = board.agents || [];

  $('ch-main').classList.toggle('active', state.channel === 'main' && !state.memberFilter);
  $('ch-all').classList.toggle('active', state.channel === 'all' && !state.memberFilter);

  const visible = agents.filter((a) => !state.hideKilled || a.state !== 'killed');
  const childrenByParent = new Map();
  for (const a of visible) {
    if (!a.parentId) continue;
    if (!childrenByParent.has(a.parentId)) childrenByParent.set(a.parentId, []);
    childrenByParent.get(a.parentId).push(a);
  }
  const childrenOf = (pid) => childrenByParent.get(pid) || [];
  const canOpen = Boolean(window.sidecar?.ui?.toggleConversation);

  const foldableIds = visible.filter((a) => !a.isMain && childrenOf(a.id).length > 0).map((a) => a.id);
  const foldBtn = $('btn-toggle-tree-all');
  if (foldableIds.length > 0) {
    const allCollapsed = foldableIds.every((id) => state.collapsedTree.has(id));
    foldBtn.textContent = allCollapsed ? t('treeUnfoldAll') : t('treeFoldAll');
    foldBtn.classList.remove('hidden');
  } else {
    foldBtn.classList.add('hidden');
  }

  const treeSig = JSON.stringify([
    activePackSig(),
    getLocale(),
    state.hideKilled,
    state.memberFilter,
    board.viewerId || '',
    canOpen,
    [...state.collapsedTree].sort(),
    visible.map((a) => [a.id, a.parentId, a.depth, a.role, a.state, a.model, a.tint]),
  ]);
  if (treeSig === state.lastTreeSig) return;
  state.lastTreeSig = treeSig;

  function renderNode(a, isRoot) {
    const kids = childrenOf(a.id);
    const collapsed = state.collapsedTree.has(a.id);
    const selected = state.memberFilter === a.id;
    const isViewer = board.viewerId && a.id === board.viewerId;
    const modelLabel = a.model;
    const stateLabel = t(`states.${a.state}`);
    const depthTier = Math.min(a.depth || 0, 4);
    const avatarPx = isRoot ? 42 : (depthTier === 1 ? 36 : 30);

    const tierBadge = a.isMain
      ? `<span class="tier-pill main">${escHtml(t('mainTag'))}</span>`
      : (kids.length > 0 ? `<span class="tier-pill coord">${escHtml(t('coordTag'))}</span>` : '');
    const youBadge = isViewer && !a.isMain
      ? `<span class="tier-pill coord">${escHtml(t('youTag'))}</span>`
      : '';

    return `<div class="tree-node ${kids.length ? 'has-kids' : 'is-leaf'}" data-depth="${depthTier}">
      <div data-pick-member="${escHtml(a.id)}" title="${escHtml(a.role)} · ${escHtml(stateLabel)}${modelLabel ? ` · ${escHtml(modelLabel)}` : ''}" class="tree-row ${isRoot ? 'is-root' : 'is-child'} ${kids.length && !collapsed ? 'is-open' : ''} ${a.state === 'killed' ? 'is-killed' : ''} ${selected ? 'selected' : ''}">
        ${kids.length
          ? `<button type="button" data-collapse-tree="${escHtml(a.id)}" class="tree-collapse">${collapsed ? '▸' : '▾'}</button>`
          : ''}
        ${avatarHtml(a, avatarPx)}
        <div class="tree-meta">
          <div class="tree-name-line">
            <span class="tree-role ${isRoot || kids.length ? 'strong' : ''}">${escHtml(a.role)}</span>
            ${tierBadge}${youBadge}
          </div>
          <div class="tree-state-line" data-state="${escHtml(a.state)}">
            <span class="status-dot" data-state="${escHtml(a.state)}"></span>
            <span>${escHtml(stateLabel)}</span>
          </div>
          ${modelLabel ? `<div class="tree-model" title="${escHtml(modelLabel)}">${escHtml(modelLabel)}</div>` : ''}
        </div>
        ${canOpen ? `<button type="button" data-open-conv="${escHtml(a.id)}" class="row-jump" title="${escHtml(t('openConv'))}">↗</button>` : ''}
      </div>
      ${kids.length && !collapsed ? `<div class="tree-children">${kids.map((k) => renderNode(k, false)).join('')}</div>` : ''}
    </div>`;
  }

  const roots = visible.filter((a) => !a.parentId);
  $('squad-tree').innerHTML = roots.map((r) => renderNode(r, true)).join('');
}

function renderRunBar(scoped) {
  const runs = scoped?.runs || [];
  const bar = $('run-bar');
  const sel = $('run-select');
  if (runs.length <= 1) {
    bar.classList.add('hidden');
    if (state.lastRunSig !== 'single') {
      state.lastRunSig = 'single';
      sel.innerHTML = '';
    }
    return;
  }
  bar.classList.remove('hidden');
  const sig = JSON.stringify([getLocale(), runs.map((r) => [r.id, r.label, r.hasActive])]);
  if (sig !== state.lastRunSig) {
    state.lastRunSig = sig;
    const options = [
      `<option value="latest">${escHtml(t('runLatest'))}</option>`,
      `<option value="all">${escHtml(t('runAll'))} (${runs.length})</option>`,
      ...[...runs].reverse().map((r) =>
        `<option value="${escHtml(r.id)}">${escHtml(r.label)}${r.hasActive ? ' ●' : ''}</option>`
      ),
    ];
    sel.innerHTML = options.join('');
  }
  const valid = state.runFilter === 'latest' || state.runFilter === 'all' || runs.some((r) => r.id === state.runFilter);
  if (!valid) state.runFilter = 'latest';
  sel.value = state.runFilter;
}

function renderActiveRow(board) {
  const active = (board.agents || []).filter((a) => a.state === 'working' || a.state === 'error' || a.state === 'stuck');
  const activeSig = JSON.stringify([
    activePackSig(),
    getLocale(),
    active.map((a) => [a.id, a.role, a.state, a.model, a.activity, a.tint, formatAgo(a.lastActiveMs)]),
  ]);
  if (activeSig === state.lastActiveSig) return;
  state.lastActiveSig = activeSig;

  const row = $('active-row');
  if (!active.length) {
    row.innerHTML = `<div class="sb-idle-line"><span class="status-dot" data-state="done"></span><span>${escHtml(t('allIdle'))}</span></div>`;
    return;
  }

  row.innerHTML = active.map((a) => {
    const modelLabel = a.model;
    return `
    <div data-inspect-agent="${escHtml(a.id)}" class="sb-active-pill tint-${a.tint}">
      ${avatarHtml(a, 36)}
      <div class="sb-active-info">
        <div class="sb-active-top">
          <span class="status-dot" data-state="${escHtml(a.state)}"></span>
          <span class="sb-active-role">${escHtml(a.role)}</span>
          ${modelLabel ? `<span class="sb-model-chip">${escHtml(modelLabel)}</span>` : ''}
        </div>
        <div class="sb-active-sub ${a.state === 'working' ? '' : 'err'}">
          ${escHtml(a.activity || t(`states.${a.state}`))}${a.lastActiveMs ? ` · ${formatAgo(a.lastActiveMs)}` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

function filteredMessages(board) {
  const agentsById = new Map((board.agents || []).map((a) => [a.id, a]));
  const q = state.search.trim().toLowerCase();
  return (board.messages || []).filter((m) => {
    if (!state.showTasks && m.kind === 'task') return false;
    if (state.memberFilter) {
      if (m.from !== state.memberFilter && m.to !== state.memberFilter) return false;
    } else if (state.channel === 'main' && m.depth > 1) {
      return false;
    }
    if (q) {
      const fa = agentsById.get(m.from);
      const ta = agentsById.get(m.to);
      const hay = `${m.content} ${m.fromRole} ${m.toRole} ${fa?.model || ''} ${ta?.model || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function countHiddenDeepMessages(board) {
  if (state.memberFilter || state.channel !== 'main') return 0;
  const agentsById = new Map((board.agents || []).map((a) => [a.id, a]));
  const q = state.search.trim().toLowerCase();
  let count = 0;
  for (const m of board.messages || []) {
    if (!state.showTasks && m.kind === 'task') continue;
    if (m.depth <= 1) continue;
    if (q) {
      const fa = agentsById.get(m.from);
      const ta = agentsById.get(m.to);
      const hay = `${m.content} ${m.fromRole} ${m.toRole} ${fa?.model || ''} ${ta?.model || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    count++;
  }
  return count;
}

function updateCollapseAllBtn() {
  const collapseBtn = $('btn-collapse-all');
  if (state.expandedMsgs.size > 0) {
    collapseBtn.textContent = t('collapseAll', { n: state.expandedMsgs.size });
    collapseBtn.classList.remove('hidden');
  } else {
    collapseBtn.classList.add('hidden');
  }
}

function buildMessageItem(m, agentsById, packSig, locale) {
  const from = agentsById.get(m.from) || { id: m.from, role: m.fromRole || m.from, state: 'waiting', tint: 0, isMain: false, model: '' };
  const to = agentsById.get(m.to) || { id: m.to, role: m.toRole || m.to, state: 'waiting', tint: 1, isMain: false, model: '' };
  const tier = computeMessageTier(m, agentsById);
  const avatarPx = tier === 0 ? (from.isMain ? 56 : 50) : 44;

  const dir = m.direction || 'message';
  const body = m.content || '';
  const isLong = isLongMessage(body);
  const expanded = state.expandedMsgs.has(m.id);

  const sig = JSON.stringify([
    packSig,
    locale,
    m.id,
    m.read,
    dir,
    tier,
    expanded,
    m.timestamp,
    body.length,
    body.slice(0, 48),
    body.slice(-24),
    from.role,
    from.state,
    from.tint,
    from.model,
    from.isMain,
    to.role,
    to.state,
    to.tint,
  ]);

  const renderHtml = () => {
    const dirLabel = dir === 'assign' ? t('dirAssign')
      : dir === 'report' ? t('dirReport')
      : dir === 'task' ? t('dirTask')
      : t('dirMessage');
    const readHtml = m.read
      ? `<span title="${escHtml(t('readDone'))}">✓</span>`
      : `<span class="sb-unread-tag">${escHtml(t('unread'))}</span>`;
    const bodyHtml = renderMarkdownCached(body, isLong && !expanded);

    return `<article class="sb-msg depth-tier-${tier} ${isLong ? (expanded ? 'is-expanded' : 'is-collapsed') : ''}" data-msg-id="${escHtml(m.id)}">
      <div class="sb-msg-rail-col">
        <button type="button" data-inspect-agent="${escHtml(from.id)}" title="${escHtml(from.role)}${from.model ? ` (${escHtml(from.model)})` : ''}" class="sb-msg-avatar-btn">
          ${avatarHtml(from, avatarPx)}
        </button>
        ${isLong ? `<button type="button" data-toggle-expand="${escHtml(m.id)}" class="sb-msg-rail rail-${escHtml(dir)}" title="${escHtml(expanded ? t('railCollapseHint') : t('railExpandHint'))}" aria-label="${escHtml(expanded ? t('collapse') : t('expand'))}"><span class="sb-msg-rail-line"></span></button>` : ''}
      </div>
      <div class="sb-msg-body-wrap">
        <div class="sb-msg-hdr">
          <div class="sb-msg-route">
            <button type="button" data-inspect-agent="${escHtml(from.id)}" class="sb-actor-btn sender">${escHtml(from.role)}</button>
            <span class="dir-badge dir-${escHtml(dir)}">${escHtml(dirLabel)}</span>
            <button type="button" data-inspect-agent="${escHtml(to.id)}" class="sb-actor-btn target">${miniAvatarHtml(to)}<span>@${escHtml(to.role)}</span></button>
          </div>
          <div class="sb-msg-meta">
            <span>${escHtml(formatTime(m.timestamp))}</span>
            ${readHtml}
          </div>
        </div>
        <div class="sb-msg-box box-${escHtml(dir)}">
          <div class="sb-msg-content ${isLong && !expanded ? 'is-clamped' : ''}">${bodyHtml}</div>
          ${isLong && !expanded ? `<button type="button" data-toggle-expand="${escHtml(m.id)}" class="sb-clamp-fade" title="${escHtml(t('railExpandHint'))}" aria-label="${escHtml(t('expand'))}"></button>` : ''}
        </div>
      </div>
    </article>`;
  };

  return { sig, renderHtml };
}

function patchSingleMessage(board, msgId) {
  updateCollapseAllBtn();
  const feed = $('feed-list');
  const existing = feedMsgNodes.get(msgId);
  const m = (board.messages || []).find((item) => item.id === msgId);
  if (!existing || existing.parentElement !== feed || !m) {
    renderChat(board, true);
    return feedMsgNodes.get(msgId) || null;
  }

  const agentsById = new Map((board.agents || []).map((a) => [a.id, a]));
  const item = buildMessageItem(m, agentsById, activePackSig(), getLocale());
  const nextEl = htmlToElement(item.renderHtml());
  msgElSig.set(nextEl, item.sig);
  feed.replaceChild(nextEl, existing);
  feedMsgNodes.set(msgId, nextEl);
  state.lastFeedSig = '';
  return nextEl;
}

function renderChat(board, forceFeed = false) {
  const agentsById = new Map((board.agents || []).map((a) => [a.id, a]));
  const hasSearch = Boolean(state.search.trim() || state.showTasks);
  $('search-dot').classList.toggle('hidden', !hasSearch);
  $('search-drawer').classList.toggle('hidden', !state.searchOpen);

  updateCollapseAllBtn();

  const focusMember = state.memberFilter ? agentsById.get(state.memberFilter) : null;
  if (state.memberFilter) {
    $('clear-member-text').textContent = focusMember?.role || state.memberFilter;
    $('clear-member-pill').classList.remove('hidden');
  } else {
    $('clear-member-pill').classList.add('hidden');
  }

  const msgs = filteredMessages(board);
  const hiddenDeepCount = countHiddenDeepMessages(board);
  const packSig = activePackSig();
  const locale = getLocale();
  const sig = JSON.stringify([
    packSig,
    locale,
    state.channel,
    state.runFilter,
    state.memberFilter,
    state.search,
    state.showTasks,
    hiddenDeepCount,
    focusMember ? [focusMember.state, focusMember.steps, focusMember.activity, focusMember.error, focusMember.lastActiveMs] : null,
    [...state.expandedMsgs],
    msgs.map((m) => [m.id, m.read, m.direction, agentsById.get(m.from)?.state || '', agentsById.get(m.to)?.state || '']),
  ]);
  if (!forceFeed && sig === state.lastFeedSig) return;
  const filterKey = JSON.stringify([state.channel, state.runFilter, state.memberFilter, state.search, state.showTasks]);
  const filterChanged = state.feedInitialized && filterKey !== state.lastFilterKey;
  const prevCount = state.feedInitialized ? (state._lastMsgCount || 0) : msgs.length;
  state.feedInitialized = true;
  state.lastFilterKey = filterKey;
  state.lastFeedSig = sig;
  state._lastMsgCount = msgs.length;

  const canOpen = Boolean(window.sidecar?.ui?.toggleConversation);
  const focusBannerHtml = focusMember ? `
    <div data-feed-slot="banner" class="sb-member-focus-banner">
      ${avatarHtml(focusMember, 42)}
      <div class="sb-member-focus-main">
        <div class="sb-member-focus-top">
          <span class="sb-member-focus-role">${escHtml(focusMember.role)}</span>
          <span class="sb-member-focus-state">
            <span class="status-dot" data-state="${escHtml(focusMember.state)}"></span>
            <span>${escHtml(t(`states.${focusMember.state}`))}</span>
            <span>·</span>
            <span>${escHtml(t('stepsLabel', { n: focusMember.steps || 0 }))}</span>
          </span>
          ${focusMember.model ? `<span class="sb-member-focus-model">${escHtml(focusMember.model)}</span>` : ''}
        </div>
        <div class="sb-member-focus-act ${focusMember.state === 'error' || focusMember.state === 'stuck' ? 'err' : ''}">
          ${escHtml(focusMember.activity || focusMember.error || t('noActivity'))}${focusMember.lastActiveMs ? ` · ${formatAgo(focusMember.lastActiveMs)}` : ''}
        </div>
      </div>
      <div class="sb-member-focus-actions">
        ${canOpen ? `<button type="button" data-open-conv="${escHtml(focusMember.id)}" class="sb-btn">${escHtml(t('openConv'))}</button>` : ''}
        <button type="button" data-clear-member-filter="1" class="sb-btn">${escHtml(t('clearFilter'))}</button>
      </div>
    </div>` : '';

  const hiddenNoticeHtml = hiddenDeepCount > 0 ? `
    <div data-feed-slot="notice" class="sb-channel-notice">
      <span>${escHtml(t('hiddenDeepNotice', { n: hiddenDeepCount }))}</span>
      <button type="button" data-switch-channel="all" class="sb-mini-text-btn">${escHtml(t('switchToAll'))}</button>
    </div>` : '';

  const feed = $('feed-list');
  let bannerEl = feed.querySelector('[data-feed-slot="banner"]');
  let emptyEl = feed.querySelector('[data-feed-slot="empty"]');
  let noticeEl = feed.querySelector('[data-feed-slot="notice"]');

  if (!focusBannerHtml) {
    if (bannerEl) {
      bannerEl.remove();
      bannerEl = null;
    }
    state.lastFeedBannerHtml = '';
  } else if (!bannerEl || focusBannerHtml !== state.lastFeedBannerHtml) {
    const nextBanner = htmlToElement(focusBannerHtml);
    if (bannerEl) feed.replaceChild(nextBanner, bannerEl);
    else feed.insertBefore(nextBanner, feed.firstElementChild);
    bannerEl = nextBanner;
    state.lastFeedBannerHtml = focusBannerHtml;
  }

  if (!msgs.length) {
    for (const el of feedMsgNodes.values()) el.remove();
    feedMsgNodes.clear();
    const emptyText = t('emptyFeed');
    if (!emptyEl) {
      emptyEl = htmlToElement(`<div data-feed-slot="empty" class="sb-empty-body sb-feed-empty">${escHtml(emptyText)}</div>`);
      feed.insertBefore(emptyEl, noticeEl || null);
    } else if (emptyEl.textContent !== emptyText) {
      emptyEl.textContent = emptyText;
    }
  } else {
    if (emptyEl) {
      emptyEl.remove();
      emptyEl = null;
    }

    const desiredIds = new Set(msgs.map((m) => m.id));
    for (const [id, el] of feedMsgNodes) {
      if (!desiredIds.has(id)) {
        el.remove();
        feedMsgNodes.delete(id);
      }
    }

    if (feedMsgNodes.size === 0) {
      const frag = document.createDocumentFragment();
      for (const m of msgs) {
        const item = buildMessageItem(m, agentsById, packSig, locale);
        const nextEl = htmlToElement(item.renderHtml());
        msgElSig.set(nextEl, item.sig);
        feedMsgNodes.set(m.id, nextEl);
        frag.appendChild(nextEl);
      }
      feed.insertBefore(frag, noticeEl || null);
    } else {
      let cursor = bannerEl ? bannerEl.nextElementSibling : feed.firstElementChild;
      for (const m of msgs) {
        const item = buildMessageItem(m, agentsById, packSig, locale);
        let el = feedMsgNodes.get(m.id);
        if (el && el.parentElement === feed) {
          if (msgElSig.get(el) !== item.sig) {
            const nextEl = htmlToElement(item.renderHtml());
            msgElSig.set(nextEl, item.sig);
            feed.replaceChild(nextEl, el);
            if (cursor === el) cursor = nextEl;
            el = nextEl;
            feedMsgNodes.set(m.id, el);
          }
          if (el === cursor) {
            cursor = cursor.nextElementSibling;
          } else {
            feed.insertBefore(el, cursor);
          }
        } else {
          const nextEl = htmlToElement(item.renderHtml());
          msgElSig.set(nextEl, item.sig);
          feed.insertBefore(nextEl, cursor);
          feedMsgNodes.set(m.id, nextEl);
        }
      }
    }
  }

  if (!hiddenNoticeHtml) {
    if (noticeEl) {
      noticeEl.remove();
      noticeEl = null;
    }
    state.lastFeedNoticeHtml = '';
  } else if (!noticeEl || hiddenNoticeHtml !== state.lastFeedNoticeHtml) {
    const nextNotice = htmlToElement(hiddenNoticeHtml);
    if (noticeEl) feed.replaceChild(nextNotice, noticeEl);
    else feed.appendChild(nextNotice);
    noticeEl = nextNotice;
    state.lastFeedNoticeHtml = hiddenNoticeHtml;
  } else if (noticeEl !== feed.lastElementChild) {
    feed.appendChild(noticeEl);
  }

  if (!msgs.length) return;

  if (state.autoFollow) {
    feed.scrollTop = feed.scrollHeight;
    state.unreadNew = 0;
    $('jump-latest').classList.add('hidden');
  } else if (filterChanged) {
    state.unreadNew = 0;
    $('jump-latest').classList.add('hidden');
  } else if (msgs.length > prevCount) {
    state.unreadNew += msgs.length - prevCount;
    $('jump-label').textContent = t('newMsgs', { n: state.unreadNew });
    $('jump-latest').classList.remove('hidden');
  }
}

function isRightDrawerVisible() {
  return window.innerWidth < 680 ? state.narrowTab === 'graph' : state.showRight;
}

function renderRightDrawer(board) {
  if (!isRightDrawerVisible()) return;

  const agents = board.agents || [];
  if (!state.selectedAgentId || !agents.some((a) => a.id === state.selectedAgentId)) {
    state.selectedAgentId = agents[0]?.id || '';
  }

  const packSig = activePackSig();
  const locale = getLocale();

  if (state.rightTab === 'map') {
    const svgEl = $('graph-svg');
    const graphWidth = Math.round(svgEl?.clientWidth || 0);
    const graphSig = JSON.stringify([
      packSig,
      locale,
      graphWidth,
      state.selectedAgentId,
      state.graph.scale,
      state.graph.tx,
      state.graph.ty,
      agents.map((a) => [a.id, a.parentId, a.depth, a.role, a.state, a.model, a.tint]),
      (board.messages || []).length,
    ]);
    if (graphSig !== state.lastGraphSig) {
      state.lastGraphSig = graphSig;
      renderLayeredGraph(svgEl, {
        agents,
        messages: board.messages || [],
        selectedId: state.selectedAgentId,
        viewState: state.graph,
        avatarHtmlFn: avatarHtml,
        edgeCountLabelFn: (n) => t('graphEdgeCount', { n }),
        stateLabelFn: (st) => t(`states.${st}`),
      });
    }
    return;
  }

  const focusAg = agents.find((a) => a.id === state.selectedAgentId) || agents[0];
  if (!focusAg) {
    if (state.lastFocusSig !== 'empty') {
      state.lastFocusSig = 'empty';
      $('rpane-focus').innerHTML = '';
    }
    return;
  }

  const agentsById = new Map(agents.map((a) => [a.id, a]));
  const related = (board.messages || [])
    .filter((m) => (m.from === focusAg.id || m.to === focusAg.id) && m.kind !== 'task')
    .slice(-4)
    .reverse();
  const canOpen = Boolean(window.sidecar?.ui?.toggleConversation);
  const focusSig = JSON.stringify([
    packSig,
    locale,
    canOpen,
    focusAg.id,
    focusAg.role,
    focusAg.state,
    focusAg.steps,
    focusAg.model,
    focusAg.activity,
    focusAg.error,
    focusAg.tint,
    related.map((m) => [m.id, m.timestamp, m.content.length]),
  ]);
  if (focusSig === state.lastFocusSig) return;
  state.lastFocusSig = focusSig;

  $('rpane-focus').innerHTML = `
    <div class="sb-focus-card">
      <div class="sb-focus-head">
        ${avatarHtml(focusAg, 68)}
        <div style="min-width:0;flex:1">
          <div class="sb-focus-role">${escHtml(focusAg.role)}</div>
          <div class="sb-focus-status">
            <span class="status-dot" data-state="${escHtml(focusAg.state)}"></span>
            <span>${escHtml(t(`states.${focusAg.state}`))}</span>
            <span>·</span>
            <span>${escHtml(t('stepsLabel', { n: focusAg.steps || 0 }))}</span>
          </div>
        </div>
      </div>
      <div class="sb-focus-kv">
        <span class="sb-muted">${escHtml(t('focusModel'))}</span>
        <span style="font-family:monospace;font-weight:600">${escHtml(focusAg.model || t('unknownModel'))}</span>
      </div>
      <div>
        <div class="sb-muted" style="font-size:12px;margin-bottom:4px">${escHtml(t('focusActivity'))}</div>
        <div class="sb-focus-act">${escHtml(focusAg.activity || focusAg.error || t('noActivity'))}</div>
      </div>
      <div class="sb-focus-actions">
        <button type="button" data-pick-member="${escHtml(focusAg.id)}" class="sb-action-btn">${escHtml(t('filterOnly'))}</button>
        ${canOpen ? `<button type="button" data-open-conv="${escHtml(focusAg.id)}" class="sb-action-btn primary">${escHtml(t('openConv'))}</button>` : ''}
      </div>
    </div>
    <div>
      <div class="sb-section-lbl" style="margin-bottom:6px">${escHtml(t('focusRecent'))}</div>
      <div style="display:flex;flex-direction:column;gap:6px">
        ${related.map((m) => {
          const fn = agentsById.get(m.from)?.role || m.fromRole || m.from.slice(0, 8);
          const tn = agentsById.get(m.to)?.role || m.toRole || m.to.slice(0, 8);
          return `<div class="sb-recent-item">
            <div class="sb-recent-meta">${escHtml(fn)} → @${escHtml(tn)} · ${escHtml(formatTime(m.timestamp))}</div>
            <div>${escHtml(m.content.slice(0, 110))}${m.content.length > 110 ? '…' : ''}</div>
          </div>`;
        }).join('')}
      </div>
    </div>
  `;
}

function scopedBoard() {
  if (!state.board) return null;
  return filterBoardByRun(state.board, state.runFilter);
}

function renderAll(forceFeed = false) {
  applyLayout();

  const b = state.board;
  const hasAgents = Boolean(b && Array.isArray(b.agents) && b.agents.length > 0);
  $('empty-state').classList.toggle('hidden', hasAgents);
  $('workspace').classList.toggle('hidden', !hasAgents);

  if (!hasAgents) return;

  const scoped = filterBoardByRun(b, state.runFilter);
  renderRunBar(scoped);
  const viewBoard = scoped.board;
  if (state.memberFilter && !(viewBoard.agents || []).some((a) => a.id === state.memberFilter)) {
    state.memberFilter = '';
  }

  renderOrgTree(viewBoard);
  renderActiveRow(viewBoard);
  renderChat(viewBoard, forceFeed);
  renderRightDrawer(viewBoard);
}

async function refreshPersonas() {
  try {
    const res = await apiFetch('/api/personas');
    const data = await res.json();
    state.personas = Array.isArray(data?.packs) ? data.packs : [];
    state.userPersonasDir = data?.userDir || '';
    renderPersonaSelect();
  } catch {}
}

async function refreshStandaloneConvs() {
  if (window.sidecar?.conversationId) return;
  try {
    const res = await apiFetch('/api/conversations');
    const data = await res.json();
    const list = Array.isArray(data?.conversations) ? data.conversations : [];
    const sel = $('conv-select');
    if (!list.length) return;
    sel.classList.remove('hidden');
    sel.innerHTML = list.map((c) =>
      `<option value="${escHtml(c.conversationId)}">${escHtml(c.conversationId.slice(0, 8))} (${c.directSubagents})</option>`
    ).join('');
    if (!state.convOverride) {
      state.convOverride = list[0].conversationId;
    }
    sel.value = state.convOverride;
  } catch {}
}

async function pollBoard(force = false) {
  const conv = activeConvId();
  if (!conv) {
    renderAll();
    return;
  }
  const qs = new URLSearchParams({ conversationId: conv });
  if (!force && state.etag) qs.set('etag', state.etag);
  try {
    const res = await apiFetch(`/api/board?${qs.toString()}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.unchanged) return;
    state.board = data;
    state.etag = data.etag || '';
    renderAll();
  } catch {}
}

function wireEvents() {
  const avatarModal = createAvatarModalController({
    $,
    state,
    apiFetch,
    savePrefs,
    refreshPersonas,
    renderAll,
    avatarHtmlForPack,
    activePack,
    packDisplayName,
    showToast,
  });

  $('btn-refresh').addEventListener('click', async () => {
    const btn = $('btn-refresh');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.classList.add('is-spinning');
    state.etag = '';
    try {
      await Promise.all([
        refreshPersonas(),
        refreshStandaloneConvs(),
        pollBoard(true),
        new Promise((r) => setTimeout(r, 350)),
      ]);
      showToast(t('toastRefreshed'));
    } finally {
      btn.classList.remove('is-spinning');
      btn.disabled = false;
    }
  });

  $('lang-select').addEventListener('change', async (e) => {
    const code = e.target.value;
    await setLocale(code);
    savePrefs({ lang: code });
    applyStaticLabels();
    renderPersonaSelect();
    renderAll(true);
    if (avatarModal.isOpen()) avatarModal.render();
  });

  $('persona-select').addEventListener('change', (e) => {
    state.personaId = e.target.value;
    savePrefs({ personaId: state.personaId });
    renderAll(true);
  });

  let searchTimer = null;

  $('conv-select').addEventListener('change', (e) => {
    clearTimeout(searchTimer);
    state.convOverride = e.target.value;
    state.etag = '';
    state.runFilter = 'latest';
    state.memberFilter = '';
    state.selectedAgentId = '';
    state.feedInitialized = false;
    state.expandedMsgs.clear();
    pollBoard(true);
  });

  $('run-select').addEventListener('change', (e) => {
    state.runFilter = e.target.value;
    state.memberFilter = '';
    state.feedInitialized = false;
    renderAll(true);
  });

  $('btn-collapse-all').addEventListener('click', () => {
    if (!state.expandedMsgs.size) return;
    state.expandedMsgs.clear();
    const vb = scopedBoard()?.board;
    if (vb) renderChat(vb, true);
  });

  $('btn-toggle-tree-all').addEventListener('click', () => {
    const viewBoard = scopedBoard()?.board;
    if (!viewBoard) return;
    const visible = (viewBoard.agents || []).filter((a) => !state.hideKilled || a.state !== 'killed');
    const hasChild = new Set(visible.map((a) => a.parentId).filter(Boolean));
    const foldableIds = visible.filter((a) => !a.isMain && hasChild.has(a.id)).map((a) => a.id);
    if (!foldableIds.length) return;
    const allCollapsed = foldableIds.every((id) => state.collapsedTree.has(id));
    for (const id of foldableIds) {
      if (allCollapsed) state.collapsedTree.delete(id);
      else state.collapsedTree.add(id);
    }
    renderOrgTree(viewBoard);
  });

  $('btn-toggle-left').addEventListener('click', () => {
    state.showLeft = !state.showLeft;
    savePrefs({ showLeft: state.showLeft });
    applyLayout();
  });
  $('btn-toggle-right').addEventListener('click', () => {
    state.showRight = !state.showRight;
    savePrefs({ showRight: state.showRight });
    applyLayout();
    const vb = scopedBoard()?.board;
    if (state.showRight && vb) renderRightDrawer(vb);
  });
  $('btn-close-right').addEventListener('click', () => {
    state.showRight = false;
    savePrefs({ showRight: false });
    applyLayout();
  });

  $('narrow-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ntab]');
    if (!b) return;
    state.narrowTab = b.dataset.ntab;
    applyLayout();
    const vb = scopedBoard()?.board;
    if (state.narrowTab === 'graph' && vb) renderRightDrawer(vb);
  });

  $('ch-main').addEventListener('click', () => {
    state.channel = 'main';
    state.memberFilter = '';
    savePrefs({ channel: 'main' });
    renderAll(true);
  });
  $('ch-all').addEventListener('click', () => {
    state.channel = 'all';
    state.memberFilter = '';
    savePrefs({ channel: 'all' });
    renderAll(true);
  });
  $('toggle-hide-killed').addEventListener('change', (e) => {
    state.hideKilled = e.target.checked;
    savePrefs({ hideKilled: state.hideKilled });
    const vb = scopedBoard()?.board;
    if (vb) renderOrgTree(vb);
  });

  $('btn-toggle-search').addEventListener('click', () => {
    state.searchOpen = !state.searchOpen;
    $('search-drawer').classList.toggle('hidden', !state.searchOpen);
    if (state.searchOpen) $('search-input').focus();
  });
  $('search-input').addEventListener('input', (e) => {
    const nextVal = e.target.value;
    clearTimeout(searchTimer);
    const applySearch = () => {
      state.search = nextVal;
      const vb = scopedBoard()?.board;
      if (vb) renderChat(vb, true);
    };
    if (!nextVal) applySearch();
    else searchTimer = setTimeout(applySearch, 120);
  });
  $('toggle-tasks').addEventListener('change', (e) => {
    state.showTasks = e.target.checked;
    savePrefs({ showTasks: state.showTasks });
    const vb = scopedBoard()?.board;
    if (vb) renderChat(vb, true);
  });
  $('clear-member-pill').addEventListener('click', () => {
    state.memberFilter = '';
    renderAll(true);
  });

  $('rtab-map').addEventListener('click', () => {
    state.rightTab = 'map';
    applyLayout();
    const vb = scopedBoard()?.board;
    if (vb) renderRightDrawer(vb);
  });
  $('rtab-focus').addEventListener('click', () => {
    state.rightTab = 'focus';
    applyLayout();
    const vb = scopedBoard()?.board;
    if (vb) renderRightDrawer(vb);
  });

  $('feed-list').addEventListener('scroll', () => {
    const el = $('feed-list');
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
    state.autoFollow = atBottom;
    if (atBottom) {
      state.unreadNew = 0;
      $('jump-latest').classList.add('hidden');
    }
  }, { passive: true });
  $('jump-latest').addEventListener('click', () => {
    const el = $('feed-list');
    state.autoFollow = true;
    state.unreadNew = 0;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    $('jump-latest').classList.add('hidden');
  });

  // Delegated workspace interactions
  $('workspace').addEventListener('click', (e) => {
    const oc = e.target.closest('[data-open-conv]');
    if (oc) {
      e.stopPropagation();
      const cid = oc.dataset.openConv;
      if (window.sidecar?.ui?.toggleConversation) window.sidecar.ui.toggleConversation(cid);
      return;
    }
    const ct = e.target.closest('[data-collapse-tree]');
    if (ct) {
      e.stopPropagation();
      const id = ct.dataset.collapseTree;
      if (state.collapsedTree.has(id)) state.collapsedTree.delete(id);
      else state.collapsedTree.add(id);
      const vb = scopedBoard()?.board;
      if (vb) renderOrgTree(vb);
      return;
    }
    const exp = e.target.closest('[data-toggle-expand]');
    if (exp) {
      const id = exp.dataset.toggleExpand;
      const wasExpanded = state.expandedMsgs.has(id);
      if (wasExpanded) state.expandedMsgs.delete(id);
      else state.expandedMsgs.add(id);
      const vb = scopedBoard()?.board;
      const el = vb ? patchSingleMessage(vb, id) : null;
      if (wasExpanded && el) {
        const feed = $('feed-list');
        if (el.getBoundingClientRect().top < feed.getBoundingClientRect().top) {
          el.scrollIntoView({ block: 'nearest' });
        }
      }
      return;
    }
    const sc = e.target.closest('[data-switch-channel]');
    if (sc) {
      state.channel = sc.dataset.switchChannel === 'main' ? 'main' : 'all';
      state.memberFilter = '';
      savePrefs({ channel: state.channel });
      renderAll(true);
      return;
    }
    const cf = e.target.closest('[data-clear-member-filter]');
    if (cf) {
      state.memberFilter = '';
      renderAll(true);
      return;
    }
    const pm = e.target.closest('[data-pick-member]');
    if (pm) {
      const id = pm.dataset.pickMember;
      state.selectedAgentId = id;
      state.memberFilter = state.memberFilter === id ? '' : id;
      if (window.innerWidth < 680) state.narrowTab = 'chat';
      renderAll(true);
      return;
    }
    const insp = e.target.closest('[data-inspect-agent]');
    if (insp) {
      state.selectedAgentId = insp.dataset.inspectAgent;
      state.rightTab = 'focus';
      if (window.innerWidth < 680) state.narrowTab = 'graph';
      else state.showRight = true;
      renderAll();
      return;
    }
  });

  // Column drag resizing via Pointer Events (double-click to reset)
  const setupResizer = (el, side, minW, maxW, defW) => {
    let drag = null;
    const endDrag = () => {
      if (!drag) return;
      el.classList.remove('active');
      document.body.classList.remove('sb-resizing');
      savePrefs({ leftWidth: state.leftWidth, rightWidth: state.rightWidth });
      drag = null;
      if (side === 'right') {
        const vb = scopedBoard()?.board;
        if (vb) renderRightDrawer(vb);
      }
    };
    el.addEventListener('pointerdown', (e) => {
      if (window.innerWidth < 680 || e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      drag = {
        startX: e.clientX,
        startW: side === 'left' ? state.leftWidth : state.rightWidth,
      };
      el.classList.add('active');
      document.body.classList.add('sb-resizing');
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.startX;
      const next = side === 'left'
        ? clampWidth(drag.startW + dx, minW, maxW, defW)
        : clampWidth(drag.startW - dx, minW, maxW, defW);
      if (side === 'left') {
        state.leftWidth = next;
        $('col-left').style.width = `${next}px`;
      } else {
        state.rightWidth = next;
        $('col-right').style.width = `${next}px`;
      }
    });
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('dblclick', () => {
      if (side === 'left') state.leftWidth = defW;
      else state.rightWidth = defW;
      savePrefs({ leftWidth: state.leftWidth, rightWidth: state.rightWidth });
      applyLayout();
      if (side === 'right') {
        const vb = scopedBoard()?.board;
        if (vb) renderRightDrawer(vb);
      }
    });
  };
  setupResizer($('resizer-left'), 'left', 180, 460, 240);
  setupResizer($('resizer-right'), 'right', 220, 480, 290);

  // Graph pan/zoom via Pointer Events
  const graphWrap = $('graph-wrap');
  graphWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('[data-inspect-agent]')) return;
    graphWrap.setPointerCapture(e.pointerId);
    state.graph.dragging = true;
    state.graph.sx = e.clientX - state.graph.tx;
    state.graph.sy = e.clientY - state.graph.ty;
  });
  graphWrap.addEventListener('pointermove', (e) => {
    if (!state.graph.dragging) return;
    state.graph.tx = e.clientX - state.graph.sx;
    state.graph.ty = e.clientY - state.graph.sy;
    const vp = $('graph-vp');
    if (vp) vp.setAttribute('transform', `translate(${state.graph.tx},${state.graph.ty}) scale(${state.graph.scale})`);
  });
  const endPan = () => { state.graph.dragging = false; };
  graphWrap.addEventListener('pointerup', endPan);
  graphWrap.addEventListener('pointercancel', endPan);
  $('g-in').addEventListener('click', () => { state.graph.scale = Math.min(1.8, state.graph.scale + 0.15); const vb = scopedBoard()?.board; if (vb) renderRightDrawer(vb); });
  $('g-out').addEventListener('click', () => { state.graph.scale = Math.max(0.55, state.graph.scale - 0.15); const vb = scopedBoard()?.board; if (vb) renderRightDrawer(vb); });
  $('g-reset').addEventListener('click', () => { state.graph.scale = 1; state.graph.tx = 0; state.graph.ty = 0; const vb = scopedBoard()?.board; if (vb) renderRightDrawer(vb); });

  window.addEventListener('resize', () => {
    applyLayout();
    const vb = scopedBoard()?.board;
    if (vb) renderRightDrawer(vb);
  });
}

async function boot() {
  syncThemeScheme();
  let serverPrefs = {};
  try {
    const res = await apiFetch('/api/prefs');
    if (res.ok) serverPrefs = await res.json();
  } catch {}
  const mergedPrefs = { ...prefs, ...serverPrefs };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(mergedPrefs)); } catch {}
  applyPrefsToState(mergedPrefs);
  await initI18n(mergedPrefs.lang);
  applyStaticLabels();
  applyLayout();
  await refreshPersonas();
  await refreshStandaloneConvs();
  wireEvents();
  renderAll(true);
  await pollBoard(true);

  let timer = null;
  const schedulePoll = () => {
    clearTimeout(timer);
    const delay = document.hidden ? 30000 : 1500;
    timer = setTimeout(async () => {
      await pollBoard(false);
      schedulePoll();
    }, delay);
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollBoard(false);
    schedulePoll();
  });
  schedulePoll();
}

boot().catch((err) => {
  console.error('[subagent-board] boot failed:', err);
  const empty = document.getElementById('empty-state');
  const title = document.getElementById('empty-title');
  const body = document.getElementById('empty-body');
  if (empty && title && body) {
    empty.classList.remove('hidden');
    title.textContent = 'Subagent Board failed to initialize';
    body.textContent = String(err?.message || err);
  }
});
})();
