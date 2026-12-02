import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createUserPack, deleteCustomAvatar, deleteUserPack, listPersonas, readPersonaAsset, saveCustomAvatar, swapCustomAvatars } from '../personas.mjs';

const tempDirs = [];
function makeDirs() {
  const root = mkdtempSync(join(tmpdir(), 'sb-pers-'));
  const builtinDir = join(root, 'builtin');
  const userDir = join(root, 'user');
  const starterDir = join(root, 'starter');
  mkdirSync(builtinDir, { recursive: true });
  mkdirSync(userDir, { recursive: true });
  mkdirSync(starterDir, { recursive: true });
  tempDirs.push(root);
  return { builtinDir, userDir, starterDir };
}

after(() => {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
});

// Minimal 1x1 PNG bytes
const VALID_PNG_B64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString('base64');

describe('personas', () => {
  it('orders built-in default first, seeds editable starter packs once without resurrection, and supports user pack CRUD', () => {
    const { builtinDir, userDir, starterDir } = makeDirs();
    mkdirSync(join(builtinDir, 'default'), { recursive: true });
    writeFileSync(join(builtinDir, 'default', 'persona.json'), JSON.stringify({ name: 'Default', fit: 'contain' }));
    writeFileSync(join(builtinDir, 'default', 'main.svg'), '<svg/>');

    mkdirSync(join(starterDir, 'gemini-chan'), { recursive: true });
    writeFileSync(join(starterDir, 'gemini-chan', 'persona.json'), JSON.stringify({ name: 'Gemini-chan', fit: 'cover' }));
    writeFileSync(join(starterDir, 'gemini-chan', 'main.webp'), 'RIFF');
    writeFileSync(join(starterDir, 'gemini-chan', 'NOTICE.md'), 'CC BY-NC-SA 4.0');

    const first = listPersonas({ builtinDir, userDir, starterDir });
    assert.deepEqual(first.packs.map((p) => [p.id, p.source]), [
      ['default', 'builtin'],
      ['gemini-chan', 'user'],
    ]);
    assert.equal(first.packs[1].slots.notice, undefined);

    const saved = saveCustomAvatar({
      packId: 'custom',
      packName: 'My Cats',
      slot: 'main',
      dataBase64: `data:image/png;base64,${VALID_PNG_B64}`,
      fit: 'contain',
    }, { userDir });
    assert.equal(saved.ok, true);
    assert.equal(saved.pack.name, 'My Cats');
    assert.ok(saved.pack.slots.main.includes('/api/persona-asset?pack=custom&file=main.png'));
    assert.equal(readPersonaAsset('custom', 'main.png', { builtinDir, userDir }).contentType, 'image/png');

    const delSlot = deleteCustomAvatar({ packId: 'custom', slot: 'main' }, { userDir });
    assert.equal(delSlot.pack.slots.main, undefined);

    const created = createUserPack({ packId: 'neko-team', packName: 'Neko Team', fit: 'contain' }, { userDir });
    assert.equal(created.ok, true);
    const listed = listPersonas({ builtinDir, userDir, starterDir });
    assert.equal(listed.packs[0].id, 'default');
    assert.equal(listed.packs.some((p) => p.id === 'neko-team'), true);

    deleteUserPack({ packId: 'neko-team' }, { userDir });
    deleteUserPack({ packId: 'gemini-chan' }, { userDir });
    const afterDelete = listPersonas({ builtinDir, userDir, starterDir });
    assert.equal(afterDelete.packs.some((p) => p.id === 'neko-team'), false);
    assert.equal(afterDelete.packs.some((p) => p.id === 'gemini-chan'), false);
  });

  it('swaps and moves custom avatar slots and migrates legacy done files', () => {
    const { builtinDir, userDir } = makeDirs();
    const validJpgB64 = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]).toString('base64');

    const savedW = saveCustomAvatar({ packId: 'custom', slot: 'working', dataBase64: VALID_PNG_B64 }, { userDir });
    const savedWait = saveCustomAvatar({ packId: 'custom', slot: 'waiting', dataBase64: validJpgB64 }, { userDir });
    assert.ok(savedW.pack.slots.working.includes('&v='));

    const swapped = swapCustomAvatars({ packId: 'custom', fromSlot: 'working', toSlot: 'waiting' }, { userDir });
    assert.equal(swapped.ok, true);
    assert.equal(swapped.swapped, true);
    assert.ok(swapped.pack.slots.working.includes('file=working.jpg'));
    assert.ok(swapped.pack.slots.waiting.includes('file=waiting.png'));
    assert.notEqual(swapped.pack.slots.working, savedW.pack.slots.working);
    assert.notEqual(swapped.pack.slots.waiting, savedWait.pack.slots.waiting);
    assert.equal(readPersonaAsset('custom', 'working.jpg', { builtinDir, userDir }).contentType, 'image/jpeg');
    assert.equal(readPersonaAsset('custom', 'waiting.png', { builtinDir, userDir }).contentType, 'image/png');

    const moved = swapCustomAvatars({ packId: 'custom', fromSlot: 'working', toSlot: 'error' }, { userDir });
    assert.equal(moved.moved, true);
    assert.equal(moved.pack.slots.working, undefined);
    assert.ok(moved.pack.slots.error.includes('file=error.jpg'));

    saveCustomAvatar({ packId: 'custom', slot: 'done', dataBase64: VALID_PNG_B64 }, { userDir });
    const legacySwapped = swapCustomAvatars({ packId: 'custom', fromSlot: 'killed', toSlot: 'working' }, { userDir });
    assert.equal(legacySwapped.moved, true);
    assert.equal(legacySwapped.pack.slots.done, undefined);
    assert.ok(legacySwapped.pack.slots.working.includes('file=working.png'));

    saveCustomAvatar({ packId: 'custom', slot: 'done', dataBase64: VALID_PNG_B64 }, { userDir });
    const delKilled = deleteCustomAvatar({ packId: 'custom', slot: 'killed' }, { userDir });
    assert.equal(delKilled.pack.slots.done, undefined);
    assert.equal(delKilled.pack.slots.killed, undefined);
  });

  it('blocks path traversal, non-raster uploads, invalid slots, and mutations on built-in default', () => {
    const { builtinDir, userDir } = makeDirs();
    assert.equal(readPersonaAsset('..', 'secret.png', { builtinDir, userDir }), null);
    assert.equal(readPersonaAsset('default', '../main.svg', { builtinDir, userDir }), null);

    assert.throws(() => saveCustomAvatar({ packId: 'custom', slot: '../evil', dataBase64: VALID_PNG_B64 }, { userDir }), /Invalid avatar slot/);
    assert.throws(() => saveCustomAvatar({
      packId: 'custom',
      slot: 'main',
      dataBase64: Buffer.from('<svg onload=alert(1)></svg>').toString('base64'),
    }, { userDir }), /Unsupported image format/);

    assert.throws(() => createUserPack({ packId: 'default', packName: 'Hijack' }, { userDir }), /Cannot modify built-in pack/);
    assert.throws(() => deleteUserPack({ packId: 'default' }, { userDir }), /Cannot modify built-in pack/);
    assert.throws(() => swapCustomAvatars({ packId: 'default', fromSlot: 'working', toSlot: 'waiting' }, { userDir }), /Cannot modify built-in pack/);
    assert.throws(() => swapCustomAvatars({ packId: 'custom', fromSlot: 'bad_slot', toSlot: 'waiting' }, { userDir }), /Invalid avatar slot/);
  });
});
