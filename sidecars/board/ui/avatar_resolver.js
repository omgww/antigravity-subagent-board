(() => {
  const SB = (globalThis.SubagentBoard ??= {});

  const CORE_FALLBACK_SLOTS = ['sub', 'main', 'working', 'waiting', 'error', 'done'];
  const KNOWN_COMBINED_SLOTS = new Set([
    'main', 'sub', 'avatar',
    'working', 'waiting', 'error', 'stuck', 'done', 'killed',
    'main_working', 'main_waiting', 'main_error', 'main_stuck', 'main_done', 'main_killed',
    'sub_working', 'sub_waiting', 'sub_error', 'sub_stuck', 'sub_done', 'sub_killed',
  ]);
  const RESERVED_PACK_IDS = new Set(['default']);

  function resolveAvatarUrl(pack, agent) {
    if (!pack || pack.mode === 'initials' || !pack.slots) return null;
    const slots = pack.slots;
    const st = agent?.state || 'working';
    const order = [];

    if (agent?.isMain) {
      order.push(`main_${st}`);
      if (st === 'stuck') order.push('main_error');
      if (st === 'killed') order.push('main_done');
      order.push('main', st);
      if (st === 'stuck') order.push('error');
      if (st === 'killed') order.push('done');
      order.push('avatar');
    } else {
      order.push(`sub_${st}`, st);
      if (st === 'stuck') order.push('sub_error', 'error');
      if (st === 'killed') order.push('sub_done', 'done');
      order.push('sub', 'avatar');
    }

    for (const key of order) {
      if (slots[key]) return slots[key];
    }
    return slots.sub || slots.main || null;
  }

  function inferSlotFromFileName(fileName, occupiedSlots = []) {
    const base = String(fileName || '')
      .replace(/\.[^.]+$/, '')
      .trim()
      .toLowerCase();

    const normalized = base.replace(/[\s-]+/g, '_');
    if (KNOWN_COMBINED_SLOTS.has(normalized)) return normalized;

    const isMain = /(^|[_\-\s])(main|master|boss|lead)($|[_\-\s])|主代理|主控|^主$/i.test(base);
    const isSub = /(^|[_\-\s])(sub|worker|default)($|[_\-\s])|子代理|預設|通用|^子$/i.test(base);

    let state = '';
    if (/(^|[_\-\s])(work|working|busy|code|coding|run)($|[_\-\s])|工作|執行|寫碼|忙/i.test(base)) {
      state = 'working';
    } else if (/(^|[_\-\s])(wait|waiting|idle|rest|sleep)($|[_\-\s])|待機|等待|休息/i.test(base)) {
      state = 'waiting';
    } else if (/(^|[_\-\s])(err|error|fail|bug|cry|stuck)($|[_\-\s])|報錯|錯誤|崩|哭|卡住|異常/i.test(base)) {
      state = 'error';
    } else if (/(^|[_\-\s])(done|ok|pass|happy|finish|complete)($|[_\-\s])|完成|結案|搞定|笑/i.test(base)) {
      state = 'done';
    }

    if (isMain && state) return `main_${state}`;
    if (isSub && state) return `sub_${state}`;
    if (state) return state;
    if (isMain) return 'main';
    if (isSub) return 'sub';

    const used = new Set(occupiedSlots);
    for (const slot of CORE_FALLBACK_SLOTS) {
      if (!used.has(slot)) return slot;
    }
    return 'sub';
  }

  function slugifyPackId(displayName) {
    const slug = String(displayName || '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);

    if (!slug || !/^[a-z0-9]/.test(slug)) {
      return `pack-${Date.now().toString(36)}`;
    }
    if (RESERVED_PACK_IDS.has(slug)) {
      return `${slug}-custom`.slice(0, 40);
    }
    return slug;
  }

  SB.resolveAvatarUrl = resolveAvatarUrl;
  SB.inferSlotFromFileName = inferSlotFromFileName;
  SB.slugifyPackId = slugifyPackId;
})();
