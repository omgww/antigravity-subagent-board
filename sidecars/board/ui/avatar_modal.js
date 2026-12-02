(() => {
  const SB = (globalThis.SubagentBoard ??= {});

  function createAvatarModalController(ctx) {
    const {
      $,
      state,
      apiFetch,
      savePrefs,
      refreshPersonas,
      renderAll,
      avatarHtmlForPack,
      activePack,
      packDisplayName = (p) => p?.name || p?.id || '',
      showToast,
    } = ctx;

    const t = (...args) => SB.t(...args);
    const escHtml = (s) => SB.escHtml(s);
    const isReadonlyPack = (pack) => pack?.source === 'builtin';
    let draggedSlot = '';
    let creatingNew = false;
    let draftName = '';
    let draftFit = 'cover';
    let prevEditPackId = '';

    function slotLabel(slot) {
      const map = {
        main: t('slotMain'),
        sub: t('slotSub'),
        working: t('slotWorking'),
        waiting: t('slotWaiting'),
        error: t('slotError'),
        killed: t('slotKilled'),
      };
      return map[slot] || slot;
    }

    function activeEditPack() {
      const hit = state.personas.find((p) => p.id === state.editPackId);
      if (hit) return hit;
      const userPacks = state.personas.filter((p) => p.source === 'user');
      if (userPacks.length) {
        state.editPackId = userPacks[0].id;
        return userPacks[0];
      }
      state.editPackId = 'custom';
      return { id: 'custom', name: t('defaultCustomPack'), fit: 'cover', slots: {}, source: 'user', _virtual: true };
    }

    function renderLivePreviewStrip(pack) {
      const samples = [
        { id: 'prev-main', role: t('slotMain'), isMain: true, state: 'working', tint: 0 },
        { id: 'prev-w', role: t('slotWorking'), isMain: false, state: 'working', tint: 1 },
        { id: 'prev-wait', role: t('slotWaiting'), isMain: false, state: 'waiting', tint: 2 },
        { id: 'prev-e', role: t('slotError'), isMain: false, state: 'error', tint: 3 },
        { id: 'prev-k', role: t('slotKilled'), isMain: false, state: 'killed', tint: 4 },
      ];
      $('avatar-live-preview').innerHTML = samples.map((ag) => `
        <div class="sb-preview-item">
          ${avatarHtmlForPack(pack, ag, 44)}
          <span>${escHtml(ag.role)}</span>
        </div>
      `).join('');
    }

    function renderAvatarModal() {
      const userPacks = state.personas.filter((p) => p.source === 'user');
      const builtinPacks = state.personas.filter((p) => p.source === 'builtin');
      const currentPack = activeEditPack();
      const pack = creatingNew
        ? { id: '', name: draftName, fit: draftFit, slots: {}, source: 'user', _draft: true }
        : currentPack;
      const readonly = !creatingNew && isReadonlyPack(pack);

      const orderedPacks = [...builtinPacks, ...userPacks];
      const tabsEl = $('pack-tabs');
      if (orderedPacks.length) {
        tabsEl.innerHTML = orderedPacks.map((p) => {
          const isAct = !creatingNew && p.id === currentPack.id;
          return `<button type="button" role="tab" aria-selected="${isAct}" data-select-pack="${escHtml(p.id)}" class="sb-pack-tab ${isAct ? 'active' : ''}">${escHtml(packDisplayName(p))}</button>`;
        }).join('');
      } else {
        tabsEl.innerHTML = '';
      }
      $('btn-new-pack-toggle').classList.toggle('active', creatingNew);

      $('btn-create-pack').classList.toggle('hidden', !creatingNew);
      $('btn-cancel-pack').classList.toggle('hidden', !creatingNew);
      $('btn-del-pack').classList.toggle('hidden', creatingNew || readonly || Boolean(pack._virtual) || userPacks.length === 0);
      $('mod-readonly-badge').classList.toggle('hidden', creatingNew || !readonly);

      const nameInput = $('pack-name-input');
      nameInput.value = creatingNew ? draftName : (packDisplayName(pack) || t('defaultCustomPack'));
      nameInput.placeholder = creatingNew ? t('modNewPackPh') : t('modPackNamePh');
      nameInput.disabled = readonly;

      $('fit-contain').classList.toggle('active', pack.fit !== 'cover');
      $('fit-cover').classList.toggle('active', pack.fit === 'cover');
      $('fit-contain').disabled = readonly;
      $('fit-cover').disabled = readonly;

      $('btn-copy-path').classList.toggle('hidden', creatingNew || readonly);
      $('mod-path-hint').classList.toggle('hidden', creatingNew);
      $('mod-path-hint').classList.toggle('is-readonly', !creatingNew && readonly);
      const pathSep = state.userPersonasDir.includes('/') ? '/' : '\\';
      $('mod-path-hint').textContent = readonly ? t('modBuiltinPathHint') : `${state.userPersonasDir}${pathSep}${pack.id}${pathSep}`;

      renderLivePreviewStrip(pack);

      const renderSlotGroup = (containerId, items) => {
        $(containerId).innerHTML = items.map(([slot, label]) => {
          const url = pack.slots?.[slot] || (slot === 'killed' ? pack.slots?.done : '');
          const emptyGlyph = readonly ? '—' : '+';
          const thumb = url
            ? `<div class="avatar-box avatar-slot-thumb tint-1"><img src="${escHtml(url)}" alt="" class="${pack.fit === 'cover' ? 'fit-cover' : 'fit-contain'}" draggable="false"></div>`
            : `<div class="avatar-box avatar-slot-thumb tint-0"><span class="avatar-initials">${emptyGlyph}</span></div>`;
          const metaAndThumb = `
            ${thumb}
            <div class="sb-slot-meta">
              <div class="sb-slot-name">${escHtml(label)}</div>
              <div class="sb-slot-file">${escHtml(slot)}.*</div>
            </div>`;
          if (readonly) {
            return `<div class="sb-slot-card is-readonly">${metaAndThumb}</div>`;
          }
          return `<label class="sb-slot-card" data-drop-slot="${escHtml(slot)}"${url ? ` draggable="true" title="${escHtml(t('slotDragHint'))}"` : ''}>
            ${metaAndThumb}
            ${url ? `<button type="button" data-del-slot="${escHtml(slot)}" class="sb-slot-del">${escHtml(t('removeSlot'))}</button>` : ''}
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-upload-slot="${escHtml(slot)}" class="hidden">
          </label>`;
        }).join('');
      };

      renderSlotGroup('slots-core', [
        ['main', t('slotMain')],
        ['sub', t('slotSub')],
      ]);
      renderSlotGroup('slots-state', [
        ['working', t('slotWorking')],
        ['waiting', t('slotWaiting')],
        ['error', t('slotError')],
        ['killed', t('slotKilled')],
      ]);
    }

    function readAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(t('errReadFile')));
        reader.readAsDataURL(file);
      });
    }

    async function postUploadFile(packId, packName, slot, file, fit) {
      const dataBase64 = await readAsDataUrl(file);
      const res = await apiFetch('/api/personas/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packId,
          packName,
          slot,
          fileName: file.name,
          dataBase64,
          ...(fit ? { fit } : {}),
        }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out?.error || t('errUpload'));
      return out;
    }

    function resolveUploadTarget() {
      if (creatingNew) {
        const packName = $('pack-name-input').value.trim() || t('defaultCustomPack');
        return { packId: SB.slugifyPackId(packName), packName, fit: draftFit, slots: {} };
      }
      const pack = activeEditPack();
      return {
        packId: pack.id,
        packName: $('pack-name-input').value.trim() || pack.name || t('defaultCustomPack'),
        fit: undefined,
        slots: pack.slots || {},
      };
    }

    async function uploadSlotFile(slot, file) {
      if (!creatingNew && isReadonlyPack(activeEditPack())) return;
      const target = resolveUploadTarget();
      try {
        await postUploadFile(target.packId, target.packName, slot, file, target.fit);
        creatingNew = false;
        await refreshPersonas();
        state.editPackId = target.packId;
        state.personaId = target.packId;
        savePrefs({ personaId: target.packId, editPackId: target.packId });
        renderAvatarModal();
        renderAll(true);
        showToast(t('toastSaved', { slot: slotLabel(slot) }));
      } catch (err) {
        showToast(t('toastError', { err: err.message }));
      }
    }

    async function uploadDroppedFiles(targetSlot, files) {
      if (!creatingNew && isReadonlyPack(activeEditPack())) return;
      const images = [...files].filter((f) => f.type.startsWith('image/'));
      if (!images.length) return;
      if (images.length === 1) {
        await uploadSlotFile(targetSlot, images[0]);
        return;
      }
      const target = resolveUploadTarget();
      const occupied = new Set(Object.keys(target.slots));
      if (occupied.has('done')) occupied.add('killed');
      const allowed = new Set(['main', 'sub', 'working', 'waiting', 'error', 'killed']);
      try {
        for (const file of images) {
          let slot = SB.inferSlotFromFileName(file.name, [...occupied]);
          if (slot === 'done') slot = 'killed';
          if (!allowed.has(slot)) {
            slot = ['sub', 'main', 'working', 'waiting', 'error', 'killed'].find((s) => !occupied.has(s)) || targetSlot;
          }
          occupied.add(slot);
          await postUploadFile(target.packId, target.packName, slot, file, target.fit);
        }
        creatingNew = false;
        await refreshPersonas();
        state.editPackId = target.packId;
        state.personaId = target.packId;
        savePrefs({ personaId: target.packId, editPackId: target.packId });
        renderAvatarModal();
        renderAll(true);
        showToast(t('toastBatchSaved', { n: images.length }));
      } catch (err) {
        showToast(t('toastError', { err: err.message }));
      }
    }

    async function swapSlots(fromSlot, toSlot) {
      if (!fromSlot || !toSlot || fromSlot === toSlot) return;
      const pack = activeEditPack();
      if (pack._virtual || isReadonlyPack(pack)) return;
      try {
        const res = await apiFetch('/api/personas/swap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: pack.id, fromSlot, toSlot }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out?.error || t('errUpload'));
        await refreshPersonas();
        renderAvatarModal();
        renderAll(true);
        if (out.swapped) {
          showToast(t('toastSwapped', { from: slotLabel(fromSlot), to: slotLabel(toSlot) }));
        } else if (out.moved) {
          showToast(t('toastMoved', { to: slotLabel(toSlot) }));
        }
      } catch (err) {
        showToast(t('toastError', { err: err.message }));
      }
    }

    const closeAvatarModal = () => {
      draggedSlot = '';
      creatingNew = false;
      $('avatar-modal').classList.add('hidden');
    };

    $('btn-open-avatars').addEventListener('click', () => {
      creatingNew = false;
      state.editPackId = activePack().id;
      renderAvatarModal();
      $('avatar-modal').classList.remove('hidden');
    });
    $('btn-close-modal').addEventListener('click', closeAvatarModal);
    $('avatar-modal').addEventListener('click', (e) => {
      if (e.target === $('avatar-modal')) closeAvatarModal();
    });

    $('pack-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-select-pack]');
      if (!btn) return;
      creatingNew = false;
      state.editPackId = btn.dataset.selectPack;
      savePrefs({ editPackId: state.editPackId });
      renderAvatarModal();
    });

    $('btn-new-pack-toggle').addEventListener('click', () => {
      if (!creatingNew) prevEditPackId = state.editPackId || activePack().id;
      creatingNew = true;
      draftName = '';
      draftFit = 'cover';
      renderAvatarModal();
      $('pack-name-input').focus();
    });
    $('btn-cancel-pack').addEventListener('click', () => {
      creatingNew = false;
      state.editPackId = prevEditPackId || activePack().id;
      renderAvatarModal();
    });
    async function submitCreatePack() {
      const packName = $('pack-name-input').value.trim();
      if (!packName) {
        $('pack-name-input').focus();
        return;
      }
      const packId = SB.slugifyPackId(packName);
      try {
        const res = await apiFetch('/api/personas/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId, packName, fit: draftFit }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out?.error || t('errCreate'));
        creatingNew = false;
        await refreshPersonas();
        state.editPackId = packId;
        state.personaId = packId;
        savePrefs({ editPackId: packId, personaId: packId });
        renderAvatarModal();
        renderAll(true);
        showToast(t('toastPackCreated', { name: packName }));
      } catch (err) {
        showToast(t('toastError', { err: err.message }));
      }
    }
    $('btn-create-pack').addEventListener('click', submitCreatePack);

    $('btn-del-pack').addEventListener('click', async () => {
      const pack = activeEditPack();
      if (isReadonlyPack(pack)) return;
      try {
        const res = await apiFetch('/api/personas/delete-pack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: pack.id }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out?.error || t('errDelete'));
        await refreshPersonas();
        const nextUser = state.personas.find((p) => p.source === 'user');
        state.editPackId = nextUser ? nextUser.id : 'custom';
        if (state.personaId === pack.id) {
          state.personaId = state.personas.find((p) => p.id === 'default')?.id || state.personas[0]?.id || 'default';
        }
        savePrefs({ editPackId: state.editPackId, personaId: state.personaId });
        renderAvatarModal();
        renderAll(true);
        showToast(t('toastPackDeleted', { name: pack.name }));
      } catch (err) {
        showToast(t('toastError', { err: err.message }));
      }
    });

    $('avatar-modal').addEventListener('dragstart', (e) => {
      if (creatingNew || isReadonlyPack(activeEditPack())) return;
      const card = e.target.closest('[data-drop-slot][draggable="true"]');
      if (!card) return;
      draggedSlot = card.dataset.dropSlot;
      card.classList.add('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/x-sb-slot', draggedSlot);
      }
    });
    $('avatar-modal').addEventListener('dragend', () => {
      draggedSlot = '';
      for (const el of $('avatar-modal').querySelectorAll('.is-dragging, .drag-over')) {
        el.classList.remove('is-dragging', 'drag-over');
      }
    });
    $('avatar-modal').addEventListener('dragover', (e) => {
      if (!creatingNew && isReadonlyPack(activeEditPack())) return;
      const card = e.target.closest('[data-drop-slot]');
      if (!card) return;
      if (draggedSlot && card.dataset.dropSlot === draggedSlot) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = draggedSlot ? 'move' : 'copy';
      card.classList.add('drag-over');
    });
    $('avatar-modal').addEventListener('dragleave', (e) => {
      const card = e.target.closest('[data-drop-slot]');
      if (card && !card.contains(e.relatedTarget)) card.classList.remove('drag-over');
    });
    $('avatar-modal').addEventListener('drop', (e) => {
      if (!creatingNew && isReadonlyPack(activeEditPack())) return;
      const card = e.target.closest('[data-drop-slot]');
      if (!card) return;
      e.preventDefault();
      card.classList.remove('drag-over');
      const targetSlot = card.dataset.dropSlot;
      const fromSlot = draggedSlot || e.dataTransfer?.getData('text/x-sb-slot') || '';
      draggedSlot = '';
      if (fromSlot) {
        swapSlots(fromSlot, targetSlot);
        return;
      }
      if (e.dataTransfer?.files?.length) {
        uploadDroppedFiles(targetSlot, e.dataTransfer.files);
      }
    });
    $('avatar-modal').addEventListener('change', (e) => {
      const inp = e.target.closest('input[data-upload-slot]');
      if (inp?.files?.[0]) uploadSlotFile(inp.dataset.uploadSlot, inp.files[0]);
    });
    $('avatar-modal').addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del-slot]');
      if (!del) return;
      e.preventDefault();
      const pack = activeEditPack();
      if (isReadonlyPack(pack)) return;
      const slot = del.dataset.delSlot;
      const res = await apiFetch('/api/personas/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packId: pack.id, slot }),
      });
      if (res.ok) {
        await refreshPersonas();
        renderAvatarModal();
        renderAll(true);
        showToast(t('toastDeleted', { slot: slotLabel(slot) }));
      }
    });

    const updateFitOrName = async (fit) => {
      const pack = activeEditPack();
      if (isReadonlyPack(pack)) return;
      const res = await apiFetch('/api/personas/meta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packId: pack.id,
          packName: $('pack-name-input').value.trim() || pack.name || t('defaultCustomPack'),
          ...(fit ? { fit } : {}),
        }),
      });
      if (res.ok) {
        await refreshPersonas();
        renderAvatarModal();
        renderAll(true);
      }
    };
    $('fit-contain').addEventListener('click', () => {
      if (creatingNew) { draftFit = 'contain'; renderAvatarModal(); return; }
      updateFitOrName('contain');
    });
    $('fit-cover').addEventListener('click', () => {
      if (creatingNew) { draftFit = 'cover'; renderAvatarModal(); return; }
      updateFitOrName('cover');
    });
    $('pack-name-input').addEventListener('input', (e) => {
      if (creatingNew) draftName = e.target.value;
    });
    $('pack-name-input').addEventListener('change', () => {
      if (!creatingNew) updateFitOrName();
    });
    $('pack-name-input').addEventListener('keydown', (e) => {
      if (creatingNew && e.key === 'Enter') {
        e.preventDefault();
        submitCreatePack();
      }
    });

    $('btn-copy-path').addEventListener('click', async () => {
      const pathText = $('mod-path-hint').textContent;
      try {
        await navigator.clipboard.writeText(pathText);
        showToast(t('toastCopied'));
      } catch {
        showToast(pathText);
      }
    });
    $('btn-rescan').addEventListener('click', async () => {
      await refreshPersonas();
      renderAvatarModal();
      renderAll(true);
      showToast(t('toastRescanned'));
    });

    return {
      render: renderAvatarModal,
      isOpen: () => !$('avatar-modal').classList.contains('hidden'),
    };
  }

  SB.createAvatarModalController = createAvatarModalController;
})();
