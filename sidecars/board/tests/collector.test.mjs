import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { collectBoardSnapshot, listRecentTeamConversations } from '../collector.mjs';

const tempDirs = [];
function makeAppData() {
  const dir = mkdtempSync(join(tmpdir(), 'sb-col-'));
  mkdirSync(join(dir, 'brain'), { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function writeConv(appData, id, { subagents = [], messages = [], read = {}, transcript = [] } = {}) {
  const base = join(appData, 'brain', id, '.system_generated');
  mkdirSync(join(base, 'subagents'), { recursive: true });
  mkdirSync(join(base, 'messages'), { recursive: true });
  mkdirSync(join(base, 'logs'), { recursive: true });
  for (const s of subagents) {
    writeFileSync(join(base, 'subagents', `${s.conversationId}.json`), JSON.stringify(s), 'utf-8');
  }
  for (const m of messages) {
    writeFileSync(join(base, 'messages', `${m.id}.json`), JSON.stringify(m), 'utf-8');
  }
  writeFileSync(join(base, 'messages', 'read.json'), JSON.stringify(read), 'utf-8');
  if (transcript.length) {
    writeFileSync(join(base, 'logs', 'transcript.jsonl'), transcript.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf-8');
  }
}

after(() => {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
});

describe('collectBoardSnapshot', () => {
  const ROOT = '11111111-1111-4111-8111-111111111111';
  const ORCH = '22222222-2222-4222-8222-222222222222';
  const WORKER = '33333333-3333-4333-8333-333333333333';
  const REV = '44444444-4444-4444-8444-444444444444';

  it('builds 3-level tree, resolves root from child, classifies directions, and checks etag', () => {
    const appData = makeAppData();
    const now = Date.now();

    writeConv(appData, ROOT, {
      subagents: [
        { conversationId: ORCH, subagentDescriptor: { typeName: 'teamwork_orchestrator', role: 'Project Orchestrator' }, state: 'SUBAGENT_STATE_ALIVE', spawnStepIndex: 5 },
      ],
      messages: [
        { id: 'r1', sender: ORCH, recipient: ROOT, timestamp: '2026-12-01T10:05:00Z', content: 'Milestone done', sourceMetadata: { tool: { toolCall: { name: 'send_message' } } } },
        { id: 'c1', sender: ROOT, recipient: ROOT, timestamp: '2026-12-01T10:06:00Z', renderDetails: { messageTitle: 'cron (every 20 minutes): tick' }, content: 'cron', sourceMetadata: {} },
        { id: 'u1', sender: 'user', recipient: ROOT, timestamp: '2026-12-01T10:07:00Z', stepPayload: { 0: 1 } },
        { id: 's1', sender: 'system', recipient: ROOT, timestamp: '2026-12-01T10:08:00Z', hideFromUser: true, content: '[Notice] Server restarted' },
      ],
      read: { r1: true },
      transcript: [
        { step_index: 0, type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-neon-high', tool_calls: [] },
      ],
    });

    writeConv(appData, ORCH, {
      subagents: [
        { conversationId: WORKER, subagentDescriptor: { typeName: 'teamwork_worker', role: 'Engine Worker' }, state: 'SUBAGENT_STATE_ALIVE', spawnStepIndex: 1 },
        { conversationId: REV, subagentDescriptor: { typeName: 'teamwork_reviewer', role: 'Code Reviewer' }, state: 'SUBAGENT_STATE_KILLED', spawnStepIndex: 2 },
      ],
      messages: [
        { id: 'd1', sender: ROOT, recipient: ORCH, timestamp: '2026-12-01T10:00:00Z', content: 'Start teamwork', sourceMetadata: { tool: { toolCall: { name: 'invoke_subagent' } } } },
      ],
      read: { d1: true },
      transcript: [
        { step_index: 0, type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-neon-xhigh', tool_calls: [{ name: 'send_message' }] },
      ],
    });

    writeConv(appData, WORKER, {
      messages: [
        { id: 'd2', sender: ORCH, recipient: WORKER, timestamp: '2026-12-01T10:01:00Z', content: 'Edit file', sourceMetadata: { tool: { toolCall: { name: 'invoke_subagent' } } } },
        { id: 'p1', sender: REV, recipient: WORKER, timestamp: '2026-12-01T10:03:00Z', content: 'Check line 42', sourceMetadata: { tool: { toolCall: { name: 'send_message' } } } },
      ],
      read: { d2: true },
      transcript: [
        { step_index: 0, type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-flash', tool_calls: [{ name: 'edit_file', args: { Path: 'a.rs' } }] },
      ],
    });

    writeConv(appData, REV, { messages: [], transcript: [] });

    // Querying from leaf WORKER must trace up to ROOT
    const snap = collectBoardSnapshot(WORKER, { appDataDirs: [appData], now });
    assert.equal(snap.rootId, ROOT);
    assert.equal(snap.viewerId, WORKER);
    assert.equal(snap.agents.length, 4);

    const wNode = snap.agents.find((a) => a.id === WORKER);
    const revNode = snap.agents.find((a) => a.id === REV);
    assert.equal(wNode.depth, 2);
    assert.equal(wNode.state, 'working');
    assert.equal(wNode.model, 'gemini-4-flash');
    assert.equal(revNode.state, 'killed');

    const dirById = new Map(snap.messages.map((m) => [m.id, m]));
    assert.equal(dirById.get('d1').direction, 'assign');
    assert.equal(dirById.get('r1').direction, 'report');
    assert.equal(dirById.get('p1').direction, 'message');
    assert.equal(dirById.get('c1').kind, 'task');
    assert.equal(dirById.has('u1'), false);
    assert.equal(dirById.get('s1').kind, 'task');
    assert.equal(dirById.get('s1').direction, 'task');
    assert.equal(dirById.get('p1').read, false);
    assert.equal(dirById.get('r1').read, true);

    const unchanged = collectBoardSnapshot(WORKER, { appDataDirs: [appData], now, etag: snap.etag });
    assert.equal(unchanged.unchanged, true);

    const stuckSnap = collectBoardSnapshot(WORKER, { appDataDirs: [appData], now: now + 11 * 60 * 1000 });
    assert.equal(stuckSnap.agents.find((a) => a.id === WORKER).state, 'stuck');

    const recent = listRecentTeamConversations([appData], 10);
    assert.ok(recent.some((c) => c.conversationId === ROOT && c.directSubagents === 1));
  });

  it('supports native swarm fallback when no subagents dir exists', () => {
    const appData = makeAppData();
    const swarmRoot = '55555555-5555-4555-8555-555555555555';
    const swarmDir = join(appData, 'brain', swarmRoot, '.system_generated', 'swarm');
    mkdirSync(swarmDir, { recursive: true });
    writeFileSync(join(swarmDir, 'members.json'), JSON.stringify({
      title: 'Swarm Run',
      members: {
        coordinator: { conversation_id: swarmRoot, role: 'coordinator' },
        worker1: { conversation_id: '66666666-6666-4666-8666-666666666666', role: 'worker' },
      },
    }), 'utf-8');
    writeFileSync(join(swarmDir, 'board.jsonl'), JSON.stringify({ seq: 1, agent: 'coordinator', text: '@worker1 please start', time: '2026-12-01 12:00:00' }) + '\n', 'utf-8');

    const snap = collectBoardSnapshot(swarmRoot, { appDataDirs: [appData] });
    assert.equal(snap.title, 'Swarm Run');
    assert.equal(snap.agents.length, 2);
    assert.equal(snap.messages.length, 1);
    assert.equal(snap.messages[0].direction, 'assign');
  });
});
