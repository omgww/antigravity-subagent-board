import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(__dirname, '..', 'ui');
const LOCALES_DIR = join(UI_DIR, 'locales');

function flattenKeys(obj, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(obj)) {
    if (k === '_meta') continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out.push(...flattenKeys(v, key));
    } else {
      out.push(key);
    }
  }
  return out.sort();
}

describe('i18n locales & coverage', () => {
  it('keeps identical locale key sets across en/zh-TW/zh-CN with zero missing or dead UI keys', () => {
    const files = readdirSync(LOCALES_DIR).filter((f) => f.endsWith('.json')).sort();
    assert.ok(files.includes('en.json') && files.includes('zh-TW.json') && files.includes('zh-CN.json'));

    const parsed = new Map(
      files.map((f) => [f, JSON.parse(readFileSync(join(LOCALES_DIR, f), 'utf-8'))]),
    );
    const baseKeys = flattenKeys(parsed.get('en.json'));

    const uiSrc = ['app.js', 'avatar_modal.js']
      .map((f) => readFileSync(join(UI_DIR, f), 'utf-8'))
      .join('\n');
    const used = new Set();
    for (const m of uiSrc.matchAll(/\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)) {
      used.add(m[1]);
    }
    assert.ok(used.size > 30, 'expected static t() calls across UI scripts');

    for (const [name, dict] of parsed) {
      assert.ok(dict._meta?.code && dict._meta?.label, `${name} must declare _meta`);
      const flat = flattenKeys(dict);
      assert.deepEqual(flat, baseKeys, `${name} key mismatch with en.json`);
      const keySet = new Set(flat);
      for (const k of used) {
        assert.ok(keySet.has(k), `${name} is missing key '${k}' referenced in UI`);
      }
      for (const s of ['working', 'waiting', 'error', 'stuck', 'done', 'killed']) {
        assert.ok(keySet.has(`states.${s}`), `${name} is missing states.${s}`);
      }
      for (const k of keySet) {
        if (k.startsWith('states.')) continue;
        assert.ok(used.has(k), `${name} has unused dead key '${k}'`);
      }
    }
  });
});
