import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { readUserPrefs, sanitizePrefs, writeUserPrefs } from '../prefs.mjs';

describe('prefs', () => {
  it('reads empty missing prefs, persists partial merges, and sanitizes/clamps values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sb-prefs-test-'));
    const prefsPath = join(dir, 'nested', 'subagent-board-prefs.json');
    try {
      assert.deepEqual(readUserPrefs({ prefsPath }), {});

      const first = writeUserPrefs({ lang: 'zh-TW', personaId: 'default', hideKilled: false }, { prefsPath });
      assert.deepEqual(first, { lang: 'zh-TW', personaId: 'default', hideKilled: false });

      const second = writeUserPrefs({ leftWidth: 310, showTasks: true, channel: 'main' }, { prefsPath });
      assert.deepEqual(second, {
        lang: 'zh-TW',
        personaId: 'default',
        hideKilled: false,
        leftWidth: 310,
        showTasks: true,
        channel: 'main',
      });
      assert.deepEqual(readUserPrefs({ prefsPath }), second);

      assert.deepEqual(sanitizePrefs({
        lang: 'bad_locale',
        personaId: '../escape',
        editPackId: 'custom-pack_1',
        channel: 'invalid',
        hideKilled: 'yes',
        showTasks: true,
        showLeft: false,
        showRight: true,
        leftWidth: 999.4,
        rightWidth: 100,
        unexpectedKey: 'ignored',
      }), {
        editPackId: 'custom-pack_1',
        showTasks: true,
        showLeft: false,
        showRight: true,
        leftWidth: 460,
        rightWidth: 220,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
