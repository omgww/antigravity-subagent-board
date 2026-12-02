import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const LANG_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;
const PACK_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const BOOL_KEYS = ['hideKilled', 'showTasks', 'showLeft', 'showRight'];

export function getUserPrefsPath(options = {}) {
  return options.prefsPath || join(homedir(), '.gemini', 'config', 'subagent-board-prefs.json');
}

function clampInt(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function sanitizePrefs(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};

  if (typeof raw.lang === 'string' && LANG_RE.test(raw.lang)) {
    out.lang = raw.lang;
  }
  if (typeof raw.personaId === 'string' && PACK_ID_RE.test(raw.personaId)) {
    out.personaId = raw.personaId;
  }
  if (typeof raw.editPackId === 'string' && PACK_ID_RE.test(raw.editPackId)) {
    out.editPackId = raw.editPackId;
  }
  if (raw.channel === 'main' || raw.channel === 'all') {
    out.channel = raw.channel;
  }

  for (const key of BOOL_KEYS) {
    if (typeof raw[key] === 'boolean') {
      out[key] = raw[key];
    }
  }

  const leftWidth = clampInt(raw.leftWidth, 180, 460);
  if (leftWidth !== undefined) out.leftWidth = leftWidth;

  const rightWidth = clampInt(raw.rightWidth, 220, 480);
  if (rightWidth !== undefined) out.rightWidth = rightWidth;

  return out;
}

export function readUserPrefs(options = {}) {
  const filePath = getUserPrefsPath(options);
  if (!existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
    return sanitizePrefs(parsed);
  } catch {
    return {};
  }
}

export function writeUserPrefs(patch, options = {}) {
  const filePath = getUserPrefsPath(options);
  const current = readUserPrefs(options);
  const next = { ...current, ...sanitizePrefs(patch) };
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(next, null, 2) + '\n', 'utf-8');
  return next;
}
