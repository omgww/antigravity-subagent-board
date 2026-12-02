(() => {
  const SB = (globalThis.SubagentBoard ??= {});

  function collectDescendants(agents, roots) {
    const byParent = new Map();
    for (const a of agents) {
      if (!a.parentId) continue;
      if (!byParent.has(a.parentId)) byParent.set(a.parentId, []);
      byParent.get(a.parentId).push(a.id);
    }
    const visited = new Set();
    const queue = roots.map((r) => r.id);
    while (queue.length) {
      const id = queue.shift();
      if (visited.has(id)) continue;
      visited.add(id);
      for (const childId of byParent.get(id) || []) {
        if (!visited.has(childId)) queue.push(childId);
      }
    }
    return visited;
  }

  function buildRuns(agents = []) {
    const list = Array.isArray(agents) ? agents : [];
    const mainIds = new Set(list.filter((a) => a.isMain || a.depth === 0).map((a) => a.id));
    const topLevel = list.filter((a) => !a.isMain && a.depth === 1);
    if (!topLevel.length) return [];

    const byStep = new Map();
    for (const a of topLevel) {
      const step = Number.isFinite(a.spawnStepIndex) ? a.spawnStepIndex : 0;
      if (!byStep.has(step)) byStep.set(step, []);
      byStep.get(step).push(a);
    }

    const steps = [...byStep.keys()].sort((a, b) => a - b);
    const agentById = new Map(list.map((a) => [a.id, a]));

    return steps.map((step, i) => {
      const index = i + 1;
      const topAgents = byStep.get(step);
      const descendantIds = collectDescendants(list, topAgents);
      const agentIds = new Set([...mainIds, ...descendantIds]);
      const primary = topAgents[0]?.role || topAgents[0]?.typeName || `Run ${index}`;
      const label = topAgents.length === 1
        ? `#${index} ${primary}`
        : `#${index} ${primary} (+${topAgents.length - 1})`;
      const hasActive = [...descendantIds].some((id) => {
        const st = agentById.get(id)?.state;
        return st === 'working' || st === 'error' || st === 'stuck';
      });
      return {
        id: `step:${step}`,
        index,
        spawnStepIndex: step,
        topAgents,
        agentIds,
        descendantIds,
        label,
        hasActive,
      };
    });
  }

  function filterBoardByRun(board, runSelection = 'latest') {
    const agents = Array.isArray(board?.agents) ? board.agents : [];
    const runs = buildRuns(agents);
    if (runs.length <= 1 || runSelection === 'all') {
      return {
        board,
        runs,
        activeRunId: runSelection === 'all' ? 'all' : (runs[0]?.id || 'all'),
      };
    }

    const target = runSelection === 'latest'
      ? runs.at(-1)
      : (runs.find((r) => r.id === runSelection) || runs.at(-1));

    const mainIds = new Set(agents.filter((a) => a.isMain || a.depth === 0).map((a) => a.id));
    const filteredAgents = agents.filter((a) => a.isMain || target.agentIds.has(a.id));
    const filteredMessages = (Array.isArray(board?.messages) ? board.messages : []).filter((m) => {
      if (!target.agentIds.has(m.from) || !target.agentIds.has(m.to)) return false;
      if (mainIds.has(m.from) && mainIds.has(m.to)) return false;
      return true;
    });

    return {
      board: { ...board, agents: filteredAgents, messages: filteredMessages },
      runs,
      activeRunId: target.id,
    };
  }

  function computeMessageTier(msg, agentsById) {
    const fromAgent = agentsById?.get ? agentsById.get(msg?.from) : agentsById?.[msg?.from];
    const toAgent = agentsById?.get ? agentsById.get(msg?.to) : agentsById?.[msg?.to];
    const fromDepth = Number.isFinite(fromAgent?.depth)
      ? fromAgent.depth
      : (msg?.depth > 0 ? Math.max(0, msg.depth - 1) : 0);
    const toDepth = Number.isFinite(toAgent?.depth)
      ? toAgent.depth
      : (Number.isFinite(msg?.depth) ? msg.depth : 1);
    return Math.min(Math.min(fromDepth, toDepth), 2);
  }

  SB.buildRuns = buildRuns;
  SB.filterBoardByRun = filterBoardByRun;
  SB.computeMessageTier = computeMessageTier;
})();
