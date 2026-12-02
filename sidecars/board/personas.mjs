import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BUILTIN_PERSONAS_DIR = join(__dirname, '..', '..', 'assets', 'personas');
export const DEFAULT_STARTER_PERSONAS_DIR = join(__dirname, '..', '..', 'assets', 'starter-personas');

export const PACK_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
export const ASSET_FILE_RE = /^[a-z0-9][a-z0-9_.-]{0,63}\.(png|webp|gif|jpe?g|svg)$/i;

export const ALLOWED_SLOTS = new Set([
  'main', 'sub', 'avatar',
  'working', 'waiting', 'error', 'stuck', 'done', 'killed',
  'main_working', 'main_waiting', 'main_error', 'main_stuck', 'main_done', 'main_killed',
  'sub_working', 'sub_waiting', 'sub_error', 'sub_stuck', 'sub_done', 'sub_killed',
]);

const MIME_BY_EXT = {
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
};

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const BUILTIN_PACK_IDS = new Set(['default']);

function assertEditablePackId(rawId) {
  const packId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : 'custom';
  if (!PACK_ID_RE.test(packId)) {
    throw new Error('Invalid pack ID');
  }
  if (BUILTIN_PACK_IDS.has(packId.toLowerCase())) {
    throw new Error('Cannot modify built-in pack');
  }
  return packId;
}

export function getUserPersonasDir(overrideDir) {
  return overrideDir || process.env.SUBAGENT_BOARD_PERSONAS_DIR || join(homedir(), '.gemini', 'config', 'subagent-board-personas');
}

function safeReaddir(dir) {
  try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function parseMeta(dir, fallbackName) {
  const metaPath = join(dir, 'persona.json');
  let raw = {};
  try {
    if (existsSync(metaPath)) raw = JSON.parse(readFileSync(metaPath, 'utf-8')) || {};
  } catch {
    raw = {};
  }
  return {
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 48) : fallbackName,
    mode: raw.mode === 'initials' ? 'initials' : 'image',
    fit: raw.fit === 'cover' ? 'cover' : 'contain',
  };
}

function scanPack(packId, dir, source) {
  const meta = parseMeta(dir, packId);
  const slots = {};
  for (const entry of safeReaddir(dir)) {
    if (!entry.isFile()) continue;
    const m = ASSET_FILE_RE.exec(entry.name);
    if (!m) continue;
    const dot = entry.name.lastIndexOf('.');
    const slotName = entry.name.slice(0, dot).toLowerCase();
    let ver = '';
    try {
      const st = statSync(join(dir, entry.name));
      ver = `&v=${Math.round(st.mtimeMs)}-${st.size}-${st.ino}`;
    } catch {}
    slots[slotName] = `/api/persona-asset?pack=${encodeURIComponent(packId)}&file=${encodeURIComponent(entry.name)}${ver}`;
  }
  return {
    id: packId,
    source,
    ...meta,
    slots,
  };
}

function seedStarterPacks(userDir, starterDir) {
  if (!starterDir || !existsSync(starterDir)) return;
  const seedFile = join(userDir, '.seeded.json');
  let seededList = [];
  try {
    if (existsSync(seedFile)) {
      const parsed = JSON.parse(readFileSync(seedFile, 'utf-8'));
      if (Array.isArray(parsed)) seededList = parsed.filter((id) => typeof id === 'string');
    }
  } catch {
    seededList = [];
  }
  const seeded = new Set(seededList);
  let changed = false;

  for (const entry of safeReaddir(starterDir)) {
    if (!entry.isDirectory() || !PACK_ID_RE.test(entry.name)) continue;
    if (BUILTIN_PACK_IDS.has(entry.name.toLowerCase())) continue;
    if (seeded.has(entry.name)) continue;

    const srcDir = join(starterDir, entry.name);
    const destDir = join(userDir, entry.name);
    if (!existsSync(destDir)) {
      mkdirSync(destDir, { recursive: true });
      for (const f of safeReaddir(srcDir)) {
        if (!f.isFile()) continue;
        if (f.name === 'persona.json' || ASSET_FILE_RE.test(f.name)) {
          copyFileSync(join(srcDir, f.name), join(destDir, f.name));
        }
      }
    }
    seeded.add(entry.name);
    changed = true;
  }

  if (changed) {
    mkdirSync(userDir, { recursive: true });
    writeFileSync(seedFile, JSON.stringify([...seeded], null, 2) + '\n', 'utf-8');
  }
}

export function listPersonas(options = {}) {
  const builtinDir = options.builtinDir || DEFAULT_BUILTIN_PERSONAS_DIR;
  const starterDir = options.starterDir === undefined ? DEFAULT_STARTER_PERSONAS_DIR : options.starterDir;
  const userDir = getUserPersonasDir(options.userDir);
  seedStarterPacks(userDir, starterDir);
  const map = new Map();

  for (const entry of safeReaddir(builtinDir)) {
    if (!entry.isDirectory() || !PACK_ID_RE.test(entry.name)) continue;
    map.set(entry.name, scanPack(entry.name, join(builtinDir, entry.name), 'builtin'));
  }
  for (const entry of safeReaddir(userDir)) {
    if (!entry.isDirectory() || !PACK_ID_RE.test(entry.name)) continue;
    map.set(entry.name, scanPack(entry.name, join(userDir, entry.name), 'user'));
  }

  // Sort: built-in default first, then user packs alphabetically
  const rank = (p) => (p.source === 'builtin' ? (p.id === 'default' ? 0 : 1) : 2);
  const packs = [...map.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));

  return { userDir, packs };
}

function resolveContainedFile(baseDir, packId, fileName) {
  if (!PACK_ID_RE.test(packId) || !ASSET_FILE_RE.test(fileName)) return null;
  if (fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) return null;
  try {
    const baseReal = realpathSync(baseDir);
    const targetReal = realpathSync(join(baseReal, packId, fileName));
    const prefix = baseReal.endsWith(sep) ? baseReal : baseReal + sep;
    if (!targetReal.startsWith(prefix)) return null;
    return targetReal;
  } catch {
    return null;
  }
}

export function readPersonaAsset(packId, fileName, options = {}) {
  const builtinDir = options.builtinDir || DEFAULT_BUILTIN_PERSONAS_DIR;
  const userDir = getUserPersonasDir(options.userDir);

  const userHit = resolveContainedFile(userDir, packId, fileName);
  const target = userHit || resolveContainedFile(builtinDir, packId, fileName);
  if (!target) return null;

  const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) return null;

  try {
    const buf = readFileSync(target);
    return { buf, contentType };
  } catch {
    return null;
  }
}

function detectRasterExt(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // GIF
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
  // WEBP (RIFF....WEBP)
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function removeSlotFiles(packDir, slot) {
  for (const entry of safeReaddir(packDir)) {
    if (!entry.isFile()) continue;
    const dot = entry.name.lastIndexOf('.');
    if (dot > 0 && entry.name.slice(0, dot).toLowerCase() === slot) {
      rmSync(join(packDir, entry.name), { force: true });
    }
  }
}

function writePersonaMeta(packDir, packId, payload) {
  const existing = parseMeta(packDir, packId === 'custom' ? 'Custom Pack' : packId);
  const nextMeta = {
    name: typeof payload?.packName === 'string' && payload.packName.trim() ? payload.packName.trim().slice(0, 48) : existing.name,
    fit: payload?.fit === 'cover' ? 'cover' : (payload?.fit === 'contain' ? 'contain' : existing.fit),
  };
  writeFileSync(join(packDir, 'persona.json'), JSON.stringify(nextMeta, null, 2) + '\n', 'utf-8');
}

export function saveCustomAvatar(payload, options = {}) {
  const userDir = getUserPersonasDir(options.userDir);
  const packId = assertEditablePackId(payload?.packId);
  const slot = typeof payload?.slot === 'string' ? payload.slot.toLowerCase() : '';
  if (!ALLOWED_SLOTS.has(slot)) {
    throw new Error('Invalid avatar slot');
  }
  const b64 = typeof payload?.dataBase64 === 'string' ? payload.dataBase64.replace(/^data:[^;]+;base64,/, '') : '';
  if (!b64) throw new Error('Missing image data');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    throw new Error('Image size must be between 1 byte and 2 MB');
  }
  const ext = detectRasterExt(buf);
  if (!ext) {
    throw new Error('Unsupported image format (use PNG, JPG, GIF, or WebP)');
  }

  const packDir = join(userDir, packId);
  mkdirSync(packDir, { recursive: true });
  removeSlotFiles(packDir, slot);
  if (slot === 'killed') removeSlotFiles(packDir, 'done');
  writeFileSync(join(packDir, `${slot}.${ext}`), buf);
  writePersonaMeta(packDir, packId, payload);

  return {
    ok: true,
    pack: scanPack(packId, packDir, 'user'),
    userDir,
  };
}

export function createUserPack(payload, options = {}) {
  const userDir = getUserPersonasDir(options.userDir);
  const packId = assertEditablePackId(payload?.packId);
  const packDir = join(userDir, packId);
  mkdirSync(packDir, { recursive: true });
  writePersonaMeta(packDir, packId, payload);
  return { ok: true, pack: scanPack(packId, packDir, 'user'), userDir };
}

export function deleteUserPack(payload, options = {}) {
  const userDir = getUserPersonasDir(options.userDir);
  const packId = assertEditablePackId(payload?.packId);
  const packDir = join(userDir, packId);
  if (!existsSync(packDir)) return { ok: true, deleted: packId };
  const baseReal = realpathSync(userDir);
  const targetReal = realpathSync(packDir);
  const prefix = baseReal.endsWith(sep) ? baseReal : baseReal + sep;
  if (!targetReal.startsWith(prefix)) {
    throw new Error('Invalid pack path');
  }
  rmSync(targetReal, { recursive: true, force: true });
  return { ok: true, deleted: packId };
}

export function updatePersonaMeta(payload, options = {}) {
  const userDir = getUserPersonasDir(options.userDir);
  const packId = assertEditablePackId(payload?.packId);
  const packDir = join(userDir, packId);
  mkdirSync(packDir, { recursive: true });
  writePersonaMeta(packDir, packId, payload);
  return { ok: true, pack: scanPack(packId, packDir, 'user') };
}

export function deleteCustomAvatar(payload, options = {}) {
  const userDir = getUserPersonasDir(options.userDir);
  const packId = assertEditablePackId(payload?.packId);
  const slot = typeof payload?.slot === 'string' ? payload.slot.toLowerCase() : '';
  if (!ALLOWED_SLOTS.has(slot)) throw new Error('Invalid avatar slot');
  const packDir = join(userDir, packId);
  if (!existsSync(packDir)) return { ok: true, pack: null };
  removeSlotFiles(packDir, slot);
  if (slot === 'killed') removeSlotFiles(packDir, 'done');
  return { ok: true, pack: scanPack(packId, packDir, 'user') };
}

function findSlotFile(packDir, slot) {
  for (const entry of safeReaddir(packDir)) {
    if (!entry.isFile()) continue;
    const dot = entry.name.lastIndexOf('.');
    if (dot > 0 && entry.name.slice(0, dot).toLowerCase() === slot) {
      return { name: entry.name, ext: entry.name.slice(dot + 1).toLowerCase() };
    }
  }
  return null;
}

function findEffectiveSlotFile(packDir, slot) {
  return findSlotFile(packDir, slot) || (slot === 'killed' ? findSlotFile(packDir, 'done') : null);
}

export function swapCustomAvatars(payload, options = {}) {
  const userDir = getUserPersonasDir(options.userDir);
  const packId = assertEditablePackId(payload?.packId);
  const fromSlot = typeof payload?.fromSlot === 'string' ? payload.fromSlot.toLowerCase() : '';
  const toSlot = typeof payload?.toSlot === 'string' ? payload.toSlot.toLowerCase() : '';
  if (!ALLOWED_SLOTS.has(fromSlot) || !ALLOWED_SLOTS.has(toSlot)) {
    throw new Error('Invalid avatar slot');
  }
  const packDir = join(userDir, packId);
  if (!existsSync(packDir)) return { ok: true, swapped: false, moved: false, pack: null };
  if (fromSlot === toSlot) {
    return { ok: true, swapped: false, moved: false, pack: scanPack(packId, packDir, 'user') };
  }

  const fromHit = findEffectiveSlotFile(packDir, fromSlot);
  const toHit = findEffectiveSlotFile(packDir, toSlot);
  if (!fromHit && !toHit) {
    return { ok: true, swapped: false, moved: false, pack: scanPack(packId, packDir, 'user') };
  }

  const stamp = randomUUID();
  const tmpFrom = fromHit ? join(packDir, `.swap-a-${stamp}.${fromHit.ext}`) : null;
  const tmpTo = toHit ? join(packDir, `.swap-b-${stamp}.${toHit.ext}`) : null;

  if (fromHit && tmpFrom) renameSync(join(packDir, fromHit.name), tmpFrom);
  if (toHit && tmpTo) renameSync(join(packDir, toHit.name), tmpTo);
  if (fromSlot === 'killed' || toSlot === 'killed') removeSlotFiles(packDir, 'done');
  const now = new Date();
  if (tmpFrom) {
    const dest = join(packDir, `${toSlot}.${fromHit.ext}`);
    renameSync(tmpFrom, dest);
    try { utimesSync(dest, now, now); } catch {}
  }
  if (tmpTo) {
    const dest = join(packDir, `${fromSlot}.${toHit.ext}`);
    renameSync(tmpTo, dest);
    try { utimesSync(dest, now, now); } catch {}
  }

  return {
    ok: true,
    swapped: Boolean(fromHit && toHit),
    moved: Boolean((fromHit && !toHit) || (!fromHit && toHit)),
    pack: scanPack(packId, packDir, 'user'),
  };
}
