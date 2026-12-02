import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { clearTranscriptCache, readTranscriptSummary } from '../tail_cache.mjs';

const tempDirs = [];
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'sb-tail-'));
  tempDirs.push(dir);
  return dir;
}

after(() => {
  clearTranscriptCache();
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
});

describe('readTranscriptSummary', () => {
  it('tracks incremental appends, idle transitions, ERROR_MESSAGE, and file truncation resets', () => {
    const dir = makeTempDir();
    const trPath = join(dir, 'transcript.jsonl');
    const lines = [
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', status: 'DONE', content: 'start' }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        model: 'gemini-4-neon-xhigh',
        thinking: '**Inspecting engine**\nchecking files',
        tool_calls: [{ name: 'edit_file', args: { Path: 'c:\\repo\\src\\solver.rs' } }],
      }),
    ];
    writeFileSync(trPath, lines.join('\n') + '\n', 'utf-8');

    const r1 = readTranscriptSummary(trPath);
    assert.equal(r1.summary.steps, 2);
    assert.equal(r1.summary.model, 'gemini-4-neon-xhigh');
    assert.equal(r1.summary.activity, 'Edit solver.rs');
    assert.equal(r1.summary.idle, false);

    appendFileSync(
      trPath,
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        model: 'gemini-4-neon-xhigh',
        content: 'All done.',
        tool_calls: [],
      }) + '\n',
      'utf-8',
    );
    const r2 = readTranscriptSummary(trPath);
    assert.equal(r2.summary.steps, 3);
    assert.equal(r2.summary.idle, true);

    const errPath = join(dir, 'err.jsonl');
    writeFileSync(errPath, JSON.stringify({ step_index: 0, type: 'ERROR_MESSAGE', status: 'ERROR', error: 'Rate limit 429' }) + '\n', 'utf-8');
    const e1 = readTranscriptSummary(errPath);
    assert.equal(e1.summary.last?.type, 'ERROR_MESSAGE');
    assert.equal(e1.summary.last?.error, 'Rate limit 429');

    writeFileSync(errPath, JSON.stringify({ step_index: 0, type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-neon-high', tool_calls: [] }) + '\n', 'utf-8');
    const e2 = readTranscriptSummary(errPath);
    assert.equal(e2.summary.steps, 1);
    assert.equal(e2.summary.idle, true);
    assert.equal(e2.summary.model, 'gemini-4-neon-high');

    const posixPath = join(dir, 'posix.jsonl');
    writeFileSync(
      posixPath,
      JSON.stringify({
        step_index: 0,
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        model: 'gemini-4-flash',
        tool_calls: [{ name: 'read_file', args: { Path: '/repo/src/engine.mjs' } }],
      }) + '\n',
      'utf-8',
    );
    const p1 = readTranscriptSummary(posixPath);
    assert.equal(p1.summary.activity, 'Read engine.mjs');
  });

  it('handles cold-start EOF tail reading for files larger than 256 KB', () => {
    const dir = makeTempDir();
    const trPath = join(dir, 'large.jsonl');
    const pad = 'x'.repeat(2000);
    const rows = [];
    for (let i = 0; i < 160; i++) {
      rows.push(JSON.stringify({ step_index: i, type: 'GENERIC', status: 'DONE', content: pad }));
    }
    rows.push(JSON.stringify({ step_index: 160, type: 'USER_INPUT', status: 'DONE', content: 'next' }));
    rows.push(JSON.stringify({
      step_index: 161,
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      model: 'gemini-4-flash',
      tool_calls: [{ name: 'run_command', args: { toolSummary: 'Unit test run' } }],
    }));
    writeFileSync(trPath, rows.join('\n') + '\n', 'utf-8');

    const res = readTranscriptSummary(trPath);
    assert.equal(res.summary.steps, 162);
    assert.equal(res.summary.model, 'gemini-4-flash');
    assert.equal(res.summary.activity, 'Unit test run');
    assert.equal(res.summary.idle, false);
  });
});
