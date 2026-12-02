import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { NO_TRANSCRIPT, readTranscriptSummary } from './tail_cache.mjs';

export const ID_RE = /^[0-9a-f-]{8,}$/i;

const MAX_TREE_DEPTH = 8;
const STEP_ERROR_SETTLE_MS = 60 * 1000;
const STUCK_MS = 10 * 60 * 1000;
const REVERSE_SCAN_TTL_MS = 5000;

const jsonCache = new Map();
const reverseParentCache = { at: 0, appData: '', map: new Map() };

function safeReaddir(dir) {
  try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function statMtime(path) {
  try {
    const s = statSync(path);
    return { mtime: s.mtimeMs, size: s.size };
  } catch {
    return { mtime: 0, size: -1 };
  }
}

function readJsonCached(path) {
  const s = statMtime(path);
  if (s.size < 0) {
    jsonCache.delete(path);
    return null;
  }
  const key = `${s.mtime}:${s.size}`;
  const hit = jsonCache.get(path);
  if (hit && hit.key === key) {
    jsonCache.delete(path);
    jsonCache.set(path, hit);
    return hit.data;
  }
  let data = null;
  try {
    data = JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return null;
  }
  jsonCache.delete(path);
  jsonCache.set(path, { key, data });
  if (jsonCache.size > 2048) jsonCache.delete(jsonCache.keys().next().value);
  return data;
}

export function findAppDataDirs(overrideDirs) {
  if (Array.isArray(overrideDirs) && overrideDirs.length) return overrideDirs;
  const direct = process.env.ANTIGRAVITY_APP_DATA_DIR;
  if (direct && existsSync(join(direct, 'brain'))) return [direct];

  const execData = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (execData) {
    for (let d = execData; d !== dirname(d); d = dirname(d)) {
      if (basename(d) !== 'sidecar_data') continue;
      const appData = dirname(d);
      return existsSync(join(appData, 'brain')) ? [appData] : [];
    }
    return [];
  }

  const root = join(homedir(), '.gemini');
  return safeReaddir(root)
    .filter((e) => e.isDirectory())
    .map((e) => join(root, e.name))
    .filter((dir) => existsSync(join(dir, 'brain')))
    .sort();
}

function convDir(appData, convId) {
  return join(appData, 'brain', convId);
}

function resolveAppDataForConv(appDataDirs, convId) {
  for (const appData of appDataDirs) {
    if (existsSync(convDir(appData, convId))) return appData;
  }
  return null;
}

function findSpawnParentFromInbox(appData, convId) {
  const msgDir = join(convDir(appData, convId), '.system_generated', 'messages');
  let earliest = null;
  for (const entry of safeReaddir(msgDir)) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'read.json') continue;
    const msg = readJsonCached(join(msgDir, entry.name));
    if (!msg || typeof msg !== 'object') continue;
    const toolName = msg.sourceMetadata?.tool?.toolCall?.name;
    if (toolName !== 'invoke_subagent') continue;
    const sender = typeof msg.sender === 'string' ? msg.sender.split('/')[0] : '';
    if (!ID_RE.test(sender) || sender === convId) continue;
    const ts = Date.parse(msg.timestamp || '') || 0;
    if (!earliest || ts < earliest.ts) earliest = { sender, ts };
  }
  return earliest?.sender || null;
}

function buildReverseParentIndex(appData, now) {
  if (reverseParentCache.appData === appData && now - reverseParentCache.at < REVERSE_SCAN_TTL_MS) {
    return reverseParentCache.map;
  }
  const map = new Map();
  const brainDir = join(appData, 'brain');
  const dirs = safeReaddir(brainDir)
    .filter((e) => e.isDirectory() && ID_RE.test(e.name))
    .map((e) => ({ id: e.name, mtime: statMtime(join(brainDir, e.name)).mtime }))
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 60);

  for (const d of dirs) {
    const subDir = join(brainDir, d.id, '.system_generated', 'subagents');
    for (const f of safeReaddir(subDir)) {
      if (!f.isFile() || !f.name.endsWith('.json')) continue;
      const childId = f.name.slice(0, -5);
      if (ID_RE.test(childId) && !map.has(childId)) map.set(childId, d.id);
    }
  }
  reverseParentCache.at = now;
  reverseParentCache.appData = appData;
  reverseParentCache.map = map;
  return map;
}

function resolveTeamRoot(appData, convId, now) {
  let cur = convId;
  const seen = new Set([cur]);
  for (let i = 0; i < MAX_TREE_DEPTH; i++) {
    let parent = findSpawnParentFromInbox(appData, cur);
    if (!parent) {
      const idx = buildReverseParentIndex(appData, now);
      parent = idx.get(cur) || null;
    }
    if (!parent || seen.has(parent) || !existsSync(convDir(appData, parent))) break;
    seen.add(parent);
    cur = parent;
  }
  return cur;
}

function deterministicTint(convId, isMain) {
  if (isMain) return 0;
  let h = 2166136261;
  for (let i = 0; i < convId.length; i++) {
    h ^= convId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 1 + (Math.abs(h) % 6);
}

function deriveAgentState(stateRaw, tr, now) {
  if (stateRaw === 'SUBAGENT_STATE_KILLED') return 'killed';
  const last = tr?.last;
  if (last) {
    const isModelError = last.type === 'ERROR_MESSAGE';
    const isToolError = last.type === 'GENERIC' && last.status === 'ERROR' && (now - tr.mtime >= STEP_ERROR_SETTLE_MS);
    if (isModelError || isToolError) return 'error';
  }
  if (tr && tr.mtime > 0 && !tr.idle && (now - tr.mtime >= STUCK_MS)) {
    return 'stuck';
  }
  if (tr?.idle) return 'waiting';
  return 'working';
}

function buildSubagentTree(appData, rootId, now) {
  const nodes = [];
  const visited = new Set();

  function visit(convId, parentId, depth, meta) {
    if (visited.has(convId) || depth > MAX_TREE_DEPTH) return;
    visited.add(convId);

    const isMain = depth === 0;
    const typeName = meta?.subagentDescriptor?.typeName || (isMain ? 'main' : 'subagent');
    const role = meta?.subagentDescriptor?.role || (isMain ? 'Main Agent' : typeName || convId.slice(0, 8));
    const stateRaw = meta?.state || 'SUBAGENT_STATE_ALIVE';
    const trPath = join(convDir(appData, convId), '.system_generated', 'logs', 'transcript.jsonl');
    const { key: trKey, summary: tr } = existsSync(trPath) ? readTranscriptSummary(trPath) : { key: '-', summary: NO_TRANSCRIPT };
    const runtimeState = deriveAgentState(stateRaw, tr, now);

    nodes.push({
      id: convId,
      parentId,
      depth,
      isMain,
      role,
      typeName,
      stateRaw,
      state: runtimeState,
      tint: deterministicTint(convId, isMain),
      spawnStepIndex: Number.isFinite(meta?.spawnStepIndex) ? meta.spawnStepIndex : 0,
      steps: tr.steps || 0,
      activity: tr.activity || '',
      activityKind: tr.activityKind || '',
      model: tr.model || '',
      error: tr.last?.error || '',
      lastActiveMs: tr.mtime || 0,
      _trKey: trKey,
    });

    const subDir = join(convDir(appData, convId), '.system_generated', 'subagents');
    const children = [];
    for (const entry of safeReaddir(subDir)) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const data = readJsonCached(join(subDir, entry.name));
      if (!data || !ID_RE.test(data.conversationId || '')) continue;
      children.push(data);
    }
    children.sort((a, b) => (a.spawnStepIndex || 0) - (b.spawnStepIndex || 0) || String(a.conversationId).localeCompare(String(b.conversationId)));
    for (const child of children) {
      visit(child.conversationId, convId, depth + 1, child);
    }
  }

  visit(rootId, null, 0, null);
  return nodes;
}

function classifyMessage(rawMsg) {
  const toolName = String(rawMsg.sourceMetadata?.tool?.toolCall?.name || '');
  const senderRaw = String(rawMsg.sender || '');
  const title = String(rawMsg.renderDetails?.messageTitle || '');
  if (
    toolName === 'run_command'
    || senderRaw.includes('/task-')
    || senderRaw === 'system'
    || Boolean(rawMsg.hideFromUser)
    || /^cron\s*\(/i.test(title)
  ) {
    return 'task';
  }
  if (toolName === 'invoke_subagent') return 'dispatch';
  return 'chat';
}

function collectMailboxMessages(appData, nodes) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const byId = new Map();

  for (const node of nodes) {
    const msgDir = join(convDir(appData, node.id), '.system_generated', 'messages');
    if (!existsSync(msgDir)) continue;
    const readMap = readJsonCached(join(msgDir, 'read.json')) || {};

    for (const entry of safeReaddir(msgDir)) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name === 'read.json') continue;
      const raw = readJsonCached(join(msgDir, entry.name));
      if (!raw || typeof raw !== 'object') continue;

      const senderId = String(raw.sender || '').split('/')[0];
      const content = String(raw.content || '');
      if (senderId === 'user' && !content.trim()) continue;

      const id = String(raw.id || entry.name.slice(0, -5));
      const recipientId = String(raw.recipient || '').split('/')[0];
      const kind = classifyMessage(raw);

      const fromNode = nodeMap.get(senderId);
      const toNode = nodeMap.get(recipientId);
      const fromDepth = fromNode ? fromNode.depth : 0;
      const toDepth = toNode ? toNode.depth : 1;

      let direction = 'message';
      if (kind === 'task') direction = 'task';
      else if (kind === 'dispatch' || fromDepth < toDepth) direction = 'assign';
      else if (fromDepth > toDepth) direction = 'report';

      const tsMs = Date.parse(raw.timestamp || '') || 0;
      const msg = {
        id,
        kind,
        direction,
        depth: Math.max(fromDepth, toDepth),
        from: senderId,
        fromRole: fromNode?.role || raw.renderDetails?.messageTitle?.replace(/^Message from\s+/i, '') || senderId.slice(0, 8),
        to: recipientId,
        toRole: toNode?.role || recipientId.slice(0, 8),
        timestamp: raw.timestamp || '',
        tsMs,
        read: Boolean(readMap[id]),
        title: String(raw.renderDetails?.messageTitle || ''),
        content,
      };

      const prev = byId.get(id);
      if (!prev || (!prev.read && msg.read)) {
        byId.set(id, msg);
      }
    }
  }

  return [...byId.values()].sort((a, b) => a.tsMs - b.tsMs || a.id.localeCompare(b.id));
}

function collectNativeSwarmFallback(appData, rootId, viewerId, now) {
  const swarmPath = join(convDir(appData, rootId), '.system_generated', 'swarm');
  const roster = readJsonCached(join(swarmPath, 'members.json'));
  if (!roster || typeof roster.members !== 'object') return null;

  const agents = [];
  const nameToId = new Map();
  const entries = Object.entries(roster.members);
  entries.sort(([, a], [, b]) => ((a?.role === 'coordinator' ? 0 : 1) - (b?.role === 'coordinator' ? 0 : 1)));

  let coordId = rootId;
  for (const [name, m] of entries) {
    if (m?.role === 'coordinator' && ID_RE.test(m.conversation_id || '')) {
      coordId = m.conversation_id;
      break;
    }
  }

  for (const [name, m] of entries) {
    const cid = ID_RE.test(m?.conversation_id || '') ? m.conversation_id : `${rootId}:${name}`;
    nameToId.set(name, cid);
    const isMain = m?.role === 'coordinator' || cid === coordId;
    const trPath = ID_RE.test(m?.conversation_id || '')
      ? join(convDir(appData, m.conversation_id), '.system_generated', 'logs', 'transcript.jsonl')
      : '';
    const { summary: tr } = trPath && existsSync(trPath) ? readTranscriptSummary(trPath) : { summary: NO_TRANSCRIPT };
    const state = m?.killed ? 'killed' : deriveAgentState('SUBAGENT_STATE_ALIVE', tr, now);

    agents.push({
      id: cid,
      parentId: isMain ? null : coordId,
      depth: isMain ? 0 : 1,
      isMain,
      role: name,
      typeName: m?.role || 'worker',
      stateRaw: m?.killed ? 'SUBAGENT_STATE_KILLED' : 'SUBAGENT_STATE_ALIVE',
      state,
      tint: deterministicTint(cid, isMain),
      spawnStepIndex: 0,
      steps: tr.steps || 0,
      activity: tr.activity || '',
      activityKind: tr.activityKind || '',
      model: m?.model || tr.model || '',
      error: tr.last?.error || '',
      lastActiveMs: tr.mtime || 0,
      _trKey: tr.mtime || 0,
    });
  }

  const boardPath = join(swarmPath, 'board.jsonl');
  const messages = [];
  try {
    if (existsSync(boardPath)) {
      const lines = readFileSync(boardPath, 'utf-8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const post = JSON.parse(line);
          const fromId = nameToId.get(post.agent) || post.agent || coordId;
          const mentionMatch = /@([a-z0-9_-]+)/i.exec(String(post.text || ''));
          const toName = mentionMatch?.[1];
          const toId = (toName && nameToId.get(toName)) || coordId;
          const tsMs = post.time ? (Date.parse(String(post.time).replace(' ', 'T')) || 0) : 0;
          messages.push({
            id: `swarm-${post.seq}`,
            kind: 'chat',
            direction: fromId === coordId ? 'assign' : (toId === coordId ? 'report' : 'message'),
            depth: 1,
            from: fromId,
            fromRole: String(post.agent || ''),
            to: toId,
            toRole: toName || 'all',
            timestamp: post.time || '',
            tsMs,
            read: true,
            title: '',
            content: String(post.text || ''),
          });
        } catch {}
      }
    }
  } catch {}

  const cleanAgents = agents.map(({ _trKey, ...rest }) => rest);
  const etag = createHash('sha256')
    .update(JSON.stringify({ agents: cleanAgents.map((a) => [a.id, a.state, a.steps, a.activity]), n: messages.length }))
    .digest('hex')
    .slice(0, 16);

  return {
    conversationId: viewerId,
    rootId: coordId,
    viewerId,
    title: roster.title || 'Swarm',
    agents: cleanAgents,
    messages,
    etag,
  };
}

export function listRecentTeamConversations(appDataDirs, limit = 20) {
  const dirs = findAppDataDirs(appDataDirs);
  const candidates = [];

  for (const appData of dirs) {
    const brainDir = join(appData, 'brain');
    for (const entry of safeReaddir(brainDir)) {
      if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
      const sysDir = join(brainDir, entry.name, '.system_generated');
      const subDir = join(sysDir, 'subagents');
      const swarmMembers = join(sysDir, 'swarm', 'members.json');
      const subFiles = safeReaddir(subDir).filter((f) => f.isFile() && f.name.endsWith('.json'));
      const hasSwarm = existsSync(swarmMembers);
      if (!subFiles.length && !hasSwarm) continue;

      const mtimeMs = statMtime(join(brainDir, entry.name)).mtime;
      candidates.push({
        conversationId: entry.name,
        directSubagents: subFiles.length,
        mtimeMs,
      });
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.slice(0, limit);
}

export function collectBoardSnapshot(conversationId, options = {}) {
  if (!conversationId || !ID_RE.test(conversationId)) {
    return { conversationId: conversationId || null, rootId: null, agents: [], messages: [], etag: 'empty' };
  }

  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const appDataDirs = findAppDataDirs(options.appDataDirs);
  const appData = resolveAppDataForConv(appDataDirs, conversationId);
  if (!appData) {
    return { conversationId, rootId: null, agents: [], messages: [], etag: 'none' };
  }

  const rootId = resolveTeamRoot(appData, conversationId, now);
  const nodes = buildSubagentTree(appData, rootId, now);

  // If this conversation only has root (no subagent children), check native Swarm
  if (nodes.length <= 1) {
    const swarmSnap = collectNativeSwarmFallback(appData, rootId, conversationId, now);
    if (swarmSnap) {
      if (options.etag && options.etag === swarmSnap.etag) {
        return { conversationId, rootId: swarmSnap.rootId, viewerId: conversationId, unchanged: true, etag: swarmSnap.etag };
      }
      return swarmSnap;
    }
  }

  const messages = collectMailboxMessages(appData, nodes);
  const cleanAgents = nodes.map(({ _trKey, ...rest }) => rest);

  const hashInput = JSON.stringify({
    rootId,
    viewerId: conversationId,
    agents: nodes.map((n) => [n.id, n.state, n.steps, n.activity, n.model, n._trKey]),
    msgCount: messages.length,
    lastMsg: messages.length ? [messages.at(-1).id, messages.at(-1).read] : null,
    readCount: messages.reduce((acc, m) => acc + (m.read ? 1 : 0), 0),
  });
  const etag = createHash('sha256').update(hashInput).digest('hex').slice(0, 16);

  if (options.etag && options.etag === etag) {
    return { conversationId, rootId, viewerId: conversationId, unchanged: true, etag };
  }

  return {
    conversationId,
    rootId,
    viewerId: conversationId,
    agents: cleanAgents,
    messages,
    etag,
  };
}
