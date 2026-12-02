import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../ui/avatar_resolver.js';

const { inferSlotFromFileName, resolveAvatarUrl, slugifyPackId } = globalThis.SubagentBoard;

describe('avatar_resolver', () => {
  it('resolves main fixed/override and subagent state fallback priorities', () => {
    const pack = {
      id: 'gemini-chan',
      mode: 'image',
      slots: {
        main: '/api/persona-asset?pack=gemini-chan&file=main.webp',
        sub: '/api/persona-asset?pack=gemini-chan&file=sub.webp',
        working: '/api/persona-asset?pack=gemini-chan&file=working.webp',
        waiting: '/api/persona-asset?pack=gemini-chan&file=waiting.webp',
        error: '/api/persona-asset?pack=gemini-chan&file=error.webp',
        done: '/api/persona-asset?pack=gemini-chan&file=done.webp',
      },
    };

    assert.equal(resolveAvatarUrl(pack, { isMain: true, state: 'working' }), pack.slots.main);
    assert.equal(resolveAvatarUrl(pack, { isMain: true, state: 'waiting' }), pack.slots.main);
    assert.equal(resolveAvatarUrl(pack, { isMain: true, state: 'error' }), pack.slots.main);

    const withMainErr = {
      ...pack,
      slots: { ...pack.slots, main_error: '/api/persona-asset?pack=gemini-chan&file=main_error.png' },
    };
    assert.equal(resolveAvatarUrl(withMainErr, { isMain: true, state: 'error' }), withMainErr.slots.main_error);
    assert.equal(resolveAvatarUrl(withMainErr, { isMain: true, state: 'stuck' }), withMainErr.slots.main_error);

    assert.equal(resolveAvatarUrl(pack, { isMain: false, state: 'working' }), pack.slots.working);
    assert.equal(resolveAvatarUrl(pack, { isMain: false, state: 'stuck' }), pack.slots.error);
    assert.equal(resolveAvatarUrl(pack, { isMain: false, state: 'killed' }), pack.slots.done);

    const subOnly = { id: 'p', mode: 'image', slots: { sub: '/sub.png' } };
    assert.equal(resolveAvatarUrl(subOnly, { isMain: false, state: 'working' }), '/sub.png');
  });

  it('infers slots from English/Chinese filenames and normalizes pack IDs', () => {
    assert.equal(inferSlotFromFileName('cat_main.png'), 'main');
    assert.equal(inferSlotFromFileName('主代理頭像.webp'), 'main');
    assert.equal(inferSlotFromFileName('neko-working.png'), 'working');
    assert.equal(inferSlotFromFileName('貓貓工作中.png'), 'working');
    assert.equal(inferSlotFromFileName('哭哭報錯.png'), 'error');
    assert.equal(inferSlotFromFileName('sleeping_idle.png'), 'waiting');
    assert.equal(inferSlotFromFileName('happy_done.png'), 'done');
    assert.equal(inferSlotFromFileName('main_error.png'), 'main_error');
    assert.equal(inferSlotFromFileName('IMG_001.png', []), 'sub');
    assert.equal(inferSlotFromFileName('IMG_002.png', ['sub', 'main']), 'working');

    assert.equal(slugifyPackId('My Neko Pack'), 'my-neko-pack');
    assert.equal(slugifyPackId('Default'), 'default-custom');
    assert.match(slugifyPackId('技術貓貓'), /^pack-[a-z0-9]+$/);
  });
});
