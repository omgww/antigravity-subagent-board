(() => {
  const SB = (globalThis.SubagentBoard ??= {});

  function renderLayeredGraph(svgEl, { agents, messages, selectedId, viewState, avatarHtmlFn, edgeCountLabelFn, stateLabelFn }) {
    const escHtml = SB.escHtml;
    if (!svgEl) return;
    if (!agents.length) {
      svgEl.innerHTML = '';
      return;
    }

    const levels = new Map();
    for (const a of agents) {
      if (!levels.has(a.depth)) levels.set(a.depth, []);
      levels.get(a.depth).push(a);
    }

    const width = Math.max(280, svgEl.clientWidth || 280);
    const pos = new Map();
    for (const [depth, list] of levels) {
      const gap = Math.max(96, width / (list.length + 1));
      const totalW = (list.length - 1) * gap;
      const startX = width / 2 - totalW / 2;
      list.forEach((a, i) => {
        pos.set(a.id, { x: startX + i * gap, y: 62 + depth * 136 });
      });
    }

    const pairCount = new Map();
    for (const m of messages) {
      if (m.kind === 'task') continue;
      const key = [m.from, m.to].sort().join('|');
      pairCount.set(key, (pairCount.get(key) || 0) + 1);
    }

    const edgesHtml = agents
      .filter((a) => a.parentId && pos.has(a.parentId) && pos.has(a.id))
      .map((a) => {
        const p = pos.get(a.parentId);
        const c = pos.get(a.id);
        const midY = (p.y + c.y) / 2;
        const key = [a.parentId, a.id].sort().join('|');
        const cnt = pairCount.get(key) || 0;
        const strokeW = Math.min(3.5, 1.3 + cnt * 0.35);
        const edgeTip = edgeCountLabelFn ? edgeCountLabelFn(cnt) : `${cnt}`;
        return `<g>
          <path d="M ${p.x} ${p.y + 29} C ${p.x} ${midY}, ${c.x} ${midY}, ${c.x} ${c.y - 29}" fill="none" stroke="var(--sb-border)" stroke-width="${strokeW}" marker-end="url(#sb-arrow)"/>
          ${cnt ? `<g><title>${escHtml(edgeTip)}</title><circle cx="${(p.x + c.x) / 2}" cy="${midY}" r="9" fill="var(--sb-card)" stroke="var(--sb-border)"/><text x="${(p.x + c.x) / 2}" y="${midY + 3.5}" text-anchor="middle" font-size="10" fill="var(--sb-muted)">${cnt}</text></g>` : ''}
        </g>`;
      })
      .join('');

    const nodesHtml = agents
      .map((a) => {
        const { x, y } = pos.get(a.id);
        const sel = selectedId === a.id;
        const ring = a.state === 'working'
          ? 'var(--sb-success)'
          : (a.state === 'error' || a.state === 'stuck')
            ? 'var(--sb-error)'
            : (a.isMain || sel) ? 'var(--sb-primary)' : 'var(--sb-border)';
        const shortRole = a.role.length > 14 ? `${a.role.slice(0, 13)}…` : a.role;
        const box = a.isMain ? 56 : 54;
        const half = box / 2;
        const stateText = stateLabelFn ? stateLabelFn(a.state) : a.state;
        const nodeTip = `${a.role} · ${stateText}${a.model ? ` · ${a.model}` : ''}`;
        return `<g data-inspect-agent="${escHtml(a.id)}" transform="translate(${x},${y})" class="graph-node">
          <title>${escHtml(nodeTip)}</title>
          <rect x="${-half}" y="${-half}" width="${box}" height="${box}" rx="${a.isMain ? 14 : 13}" fill="var(--sb-card)" stroke="${ring}" stroke-width="${a.isMain || sel ? 2.4 : 1.6}"/>
          <foreignObject x="-23" y="-23" width="46" height="46">
            <div xmlns="http://www.w3.org/1999/xhtml">${avatarHtmlFn(a, 46)}</div>
          </foreignObject>
          <text y="43" text-anchor="middle" font-size="11" font-weight="${a.isMain ? 600 : 400}" fill="var(--sb-fg)">${escHtml(shortRole)}</text>
          ${a.model ? `<text y="55" text-anchor="middle" font-size="9.5" fill="var(--sb-muted)">${escHtml(a.model)}</text>` : ''}
        </g>`;
      })
      .join('');

    svgEl.innerHTML = `<defs>
        <marker id="sb-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--sb-muted)"/>
        </marker>
      </defs>
      <g id="graph-vp" transform="translate(${viewState.tx},${viewState.ty}) scale(${viewState.scale})">
        ${edgesHtml}
        ${nodesHtml}
      </g>`;
  }

  SB.renderLayeredGraph = renderLayeredGraph;
})();
