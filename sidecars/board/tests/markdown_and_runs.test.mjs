import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../ui/markdown.js';
import '../ui/runs.js';

const { renderMarkdownSafe, sliceMarkdownPreview, buildRuns, filterBoardByRun, computeMessageTier } = globalThis.SubagentBoard;

describe('buildRuns & filterBoardByRun', () => {
  const sampleBoard = {
    agents: [
      { id: 'main', parentId: null, depth: 0, isMain: true, role: 'Main Agent', state: 'working', spawnStepIndex: 0 },
      { id: 'r1a', parentId: 'main', depth: 1, isMain: false, role: 'Research A', state: 'waiting', spawnStepIndex: 4 },
      { id: 'r1b', parentId: 'main', depth: 1, isMain: false, role: 'Research B', state: 'waiting', spawnStepIndex: 4 },
      { id: 'r1_sub', parentId: 'r1a', depth: 2, isMain: false, role: 'Worker 1', state: 'killed', spawnStepIndex: 1 },
      { id: 'r2', parentId: 'main', depth: 1, isMain: false, role: 'DeepCoder Lead', state: 'working', spawnStepIndex: 12 },
      { id: 'r2_sub', parentId: 'r2', depth: 2, isMain: false, role: 'Rust Worker', state: 'working', spawnStepIndex: 3 },
      { id: 'r2_leaf', parentId: 'r2_sub', depth: 3, isMain: false, role: 'Verifier', state: 'waiting', spawnStepIndex: 5 },
    ],
    messages: [
      { id: 'm0', from: 'main', to: 'main', depth: 0, content: 'self cron' },
      { id: 'm1', from: 'main', to: 'r1a', depth: 1, content: 'run 1 assign' },
      { id: 'm2', from: 'r1a', to: 'r1_sub', depth: 2, content: 'run 1 inner' },
      { id: 'm3', from: 'main', to: 'r2', depth: 1, content: 'run 2 assign' },
      { id: 'm4', from: 'r2', to: 'r2_sub', depth: 2, content: 'run 2 inner' },
      { id: 'm5', from: 'r2_sub', to: 'r2_leaf', depth: 3, content: 'run 2 deep' },
    ],
  };

  it('groups parallel spawns into runs, filters board by run, and computes capped message tiers', () => {
    const runs = buildRuns(sampleBoard.agents);
    assert.equal(runs.length, 2);
    assert.equal(runs[0].id, 'step:4');
    assert.equal(runs[0].label, '#1 Research A (+1)');
    assert.equal(runs[0].hasActive, false);
    assert.equal(runs[0].descendantIds.has('r1b'), true);
    assert.equal(runs[0].descendantIds.has('r1_sub'), true);
    assert.equal(runs[1].id, 'step:12');
    assert.equal(runs[1].label, '#2 DeepCoder Lead');
    assert.equal(runs[1].hasActive, true);
    assert.equal(runs[1].descendantIds.has('r2_leaf'), true);

    const latest = filterBoardByRun(sampleBoard, 'latest');
    assert.equal(latest.activeRunId, 'step:12');
    assert.deepEqual(latest.board.agents.map((a) => a.id), ['main', 'r2', 'r2_sub', 'r2_leaf']);
    assert.deepEqual(latest.board.messages.map((m) => m.id), ['m3', 'm4', 'm5']);

    const first = filterBoardByRun(sampleBoard, 'step:4');
    assert.equal(first.activeRunId, 'step:4');
    assert.deepEqual(first.board.agents.map((a) => a.id), ['main', 'r1a', 'r1b', 'r1_sub']);
    assert.deepEqual(first.board.messages.map((m) => m.id), ['m1', 'm2']);

    const all = filterBoardByRun(sampleBoard, 'all');
    assert.equal(all.activeRunId, 'all');
    assert.equal(all.board.agents.length, sampleBoard.agents.length);
    assert.equal(all.board.messages.length, sampleBoard.messages.length);

    const byId = new Map(sampleBoard.agents.map((a) => [a.id, a]));
    assert.equal(computeMessageTier({ from: 'main', to: 'r2', depth: 1 }, byId), 0);
    assert.equal(computeMessageTier({ from: 'r2', to: 'main', depth: 1 }, byId), 0);
    assert.equal(computeMessageTier({ from: 'r2', to: 'r2_sub', depth: 2 }, byId), 1);
    assert.equal(computeMessageTier({ from: 'r2_sub', to: 'r2_leaf', depth: 3 }, byId), 2);
    assert.equal(computeMessageTier({ from: 'missing1', to: 'missing2', depth: 4 }, byId), 2);
  });
});

describe('renderMarkdownSafe', () => {
  it('renders headings, lists, blockquotes, GFM alerts, tables, rules, code, and links', () => {
    const md = [
      '## Summary',
      '',
      '> [!WARNING] **Skepticism Disclaimer**',
      '> High confidence on `core.rs`.',
      '> - Item one',
      '',
      '1. First **bold** and *italic* and ~~old~~',
      '  - Nested item @LeadAgent',
      '',
      '| File | Status |',
      '| :--- | ---: |',
      '| [solver.rs](file:///C:/repo/solver.rs) | **OK** |',
      '| [Docs](https://example.com/docs?a=1&b=2) | `pass` |',
      '',
      '---',
      '```rust',
      'fn main() { println!("hi"); }',
      '```',
    ].join('\n');

    const html = renderMarkdownSafe(md);
    assert.match(html, /<div class="md-h md-h2">Summary<\/div>/);
    assert.match(html, /<blockquote class="md-bq md-alert md-alert-warning">/);
    assert.match(html, /<div class="md-alert-title"><strong>Skepticism Disclaimer<\/strong><\/div>/);
    assert.match(html, /<code class="md-code">core\.rs<\/code>/);
    assert.match(html, /<span class="md-num">1\.<\/span><span>First <strong>bold<\/strong> and <em>italic<\/em> and <del>old<\/del><\/span>/);
    assert.match(html, /style="--li-indent:1"><span class="md-bullet">•<\/span><span>Nested item <span class="md-mention">@LeadAgent<\/span><\/span>/);
    assert.match(html, /<table class="md-table"><thead><tr><th>File<\/th><th>Status<\/th><\/tr><\/thead><tbody>/);
    assert.match(html, /<span class="md-file-ref" title="file:\/\/\/C:\/repo\/solver\.rs">solver\.rs<\/span>/);
    assert.match(html, /<a class="md-link" href="https:\/\/example\.com\/docs\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Docs<\/a>/);
    assert.match(html, /<hr class="md-hr">/);
    assert.match(html, /<div class="md-pre-lang">rust<\/div><pre class="md-pre"><code>fn main\(\)/);
  });

  it('escapes raw HTML tags and strips unsafe URL protocols', () => {
    const evil = [
      '<original_task>',
      '<script>alert(1)</script>',
      '<img src=x onerror="alert(2)">',
      '[click](javascript:alert(3))',
      '[data](data:text/html,<script>alert(4)</script>)',
      '[vb](vbscript:msgbox(5))',
      '`[kept](javascript:bad)`',
    ].join('\n');

    const html = renderMarkdownSafe(evil);
    assert.doesNotMatch(html, /<script>/i);
    assert.doesNotMatch(html, /<img\b/i);
    assert.doesNotMatch(html, /href="javascript:/i);
    assert.doesNotMatch(html, /href="data:/i);
    assert.doesNotMatch(html, /href="vbscript:/i);
    assert.doesNotMatch(html, /<a\b/i);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(html, /<div class="md-p">click<\/div>/);
    assert.match(html, /<code class="md-code">\[kept\]\(javascript:bad\)<\/code>/);
  });

  it('slices long markdown into bounded previews that still render safely', () => {
    const manyLines = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\r\n');
    const previewLines = sliceMarkdownPreview(manyLines);
    assert.equal(previewLines.split('\n').length, 8);
    assert.match(previewLines, /^Line 1\n/);
    assert.doesNotMatch(previewLines, /Line 9/);

    const hugeSingleLine = 'a'.repeat(5000);
    assert.equal(sliceMarkdownPreview(hugeSingleLine).length, 600);

    const unclosedFence = ['## Code', '```js', 'const x = 1;', 'const y = 2;', 'const z = 3;', '```'].join('\n');
    const cut = sliceMarkdownPreview(unclosedFence, 4, 600);
    const html = renderMarkdownSafe(cut);
    assert.match(html, /<div class="md-pre-lang">js<\/div><pre class="md-pre"><code>const x = 1;\nconst y = 2;<\/code><\/pre>/);
  });
});
