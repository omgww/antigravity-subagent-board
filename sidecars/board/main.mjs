import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectBoardSnapshot, listRecentTeamConversations } from './collector.mjs';
import { createUserPack, deleteCustomAvatar, deleteUserPack, listPersonas, readPersonaAsset, saveCustomAvatar, swapCustomAvatars, updatePersonaMeta } from './personas.mjs';
import { readUserPrefs, writeUserPrefs } from './prefs.mjs';
import { isSidecarHostEnv, loadSidecarSdk } from './sdk.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(__dirname, 'ui');
const LOCALES_DIR = join(UI_DIR, 'locales');

const STATIC_UI = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/avatar_resolver.js': ['avatar_resolver.js', 'application/javascript; charset=utf-8'],
  '/avatar_modal.js': ['avatar_modal.js', 'application/javascript; charset=utf-8'],
  '/i18n.js': ['i18n.js', 'application/javascript; charset=utf-8'],
  '/markdown.js': ['markdown.js', 'application/javascript; charset=utf-8'],
  '/runs.js': ['runs.js', 'application/javascript; charset=utf-8'],
  '/graph.js': ['graph.js', 'application/javascript; charset=utf-8'],
};

const LOCALE_CODE_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;

function listLocales() {
  const out = [];
  try {
    for (const entry of readdirSync(LOCALES_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const code = entry.name.slice(0, -5);
      if (!LOCALE_CODE_RE.test(code)) continue;
      try {
        const raw = JSON.parse(readFileSync(join(LOCALES_DIR, entry.name), 'utf-8'));
        out.push({
          code: raw?._meta?.code || code,
          label: raw?._meta?.label || code,
        });
      } catch {}
    }
  } catch {}
  out.sort((a, b) => a.code.localeCompare(b.code));
  return out;
}

function readLocaleFile(code) {
  if (!LOCALE_CODE_RE.test(code)) return null;
  const target = join(LOCALES_DIR, `${code}.json`);
  if (!existsSync(target)) return null;
  try {
    return readFileSync(target, 'utf-8');
  } catch {
    return null;
  }
}

export function createBoardApp(options = {}) {
  const hostMode = isSidecarHostEnv();
  return {
    hostMode,
    getBoard(query) {
      const conv = query.conversationId || options.defaultConversationId || '';
      return collectBoardSnapshot(conv, {
        etag: query.etag || '',
        appDataDirs: options.appDataDirs,
      });
    },
    getConversations() {
      return { conversations: listRecentTeamConversations(options.appDataDirs, 25) };
    },
    getLocales() {
      return { locales: listLocales() };
    },
    getLocale(code) {
      return readLocaleFile(code);
    },
    getPersonas() {
      return listPersonas(options.personaOptions);
    },
    getPersonaAsset(packId, fileName) {
      return readPersonaAsset(packId, fileName, options.personaOptions);
    },
    uploadAvatar(payload) {
      return saveCustomAvatar(payload, options.personaOptions);
    },
    createPack(payload) {
      return createUserPack(payload, options.personaOptions);
    },
    deletePack(payload) {
      return deleteUserPack(payload, options.personaOptions);
    },
    updatePersona(payload) {
      return updatePersonaMeta(payload, options.personaOptions);
    },
    deleteAvatar(payload) {
      return deleteCustomAvatar(payload, options.personaOptions);
    },
    swapAvatars(payload) {
      return swapCustomAvatars(payload, options.personaOptions);
    },
    getPrefs() {
      return readUserPrefs(options.prefsOptions);
    },
    savePrefs(payload) {
      return writeUserPrefs(payload, options.prefsOptions);
    },
  };
}

function runHostSidecar(sdk, boardApp) {
  const { SidecarApp, Response } = sdk;
  const app = new SidecarApp();

  app.page('/', () => readFileSync(join(UI_DIR, 'index.html'), 'utf-8'));
  for (const [route, [file, contentType]] of Object.entries(STATIC_UI)) {
    if (route === '/') continue;
    app.api(route, () => new Response(readFileSync(join(UI_DIR, file), 'utf-8'), {
      contentType,
      headers: { 'Cache-Control': 'no-store' },
    }), 'GET');
  }

  app.api('/api/locales', () => boardApp.getLocales(), 'GET');
  app.api('/api/locale', (data) => {
    const json = boardApp.getLocale(data.code || '');
    return json
      ? new Response(json, { contentType: 'application/json; charset=utf-8', headers: { 'Cache-Control': 'no-store' } })
      : new Response('not found', { status: 404 });
  }, 'GET');

  app.api('/api/board', (data) => boardApp.getBoard({
    conversationId: data.conversationId || app.config?.conversationId || '',
    etag: data.etag || '',
  }), 'GET');

  app.api('/api/conversations', () => boardApp.getConversations(), 'GET');
  app.api('/api/personas', () => boardApp.getPersonas(), 'GET');
  app.api('/api/persona-asset', (data) => {
    const asset = boardApp.getPersonaAsset(data.pack || '', data.file || '');
    return asset
      ? new Response(asset.buf, { contentType: asset.contentType, headers: { 'Cache-Control': 'no-store' } })
      : new Response('not found', { status: 404 });
  }, 'GET');

  app.api('/api/personas/upload', (data) => {
    try { return boardApp.uploadAvatar(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');
  app.api('/api/personas/create', (data) => {
    try { return boardApp.createPack(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');
  app.api('/api/personas/delete-pack', (data) => {
    try { return boardApp.deletePack(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');
  app.api('/api/personas/meta', (data) => {
    try { return boardApp.updatePersona(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');
  app.api('/api/personas/delete', (data) => {
    try { return boardApp.deleteAvatar(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');
  app.api('/api/personas/swap', (data) => {
    try { return boardApp.swapAvatars(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');
  app.api('/api/prefs', () => boardApp.getPrefs(), 'GET');
  app.api('/api/prefs', (data) => {
    try { return boardApp.savePrefs(data); }
    catch (err) { return new Response(JSON.stringify({ error: err.message }), { status: 400, contentType: 'application/json' }); }
  }, 'POST');

  app.run();
}

export function startStandaloneServer(boardApp, port = Number(process.env.SUBAGENT_BOARD_PORT || 17920)) {
  const MAX_BODY = 3 * 1024 * 1024;
  const server = createServer(async (req, res) => {
    const host = req.headers.host || '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const url = new URL(req.url || '/', `http://${host}`);
    const pathname = url.pathname;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'POST') {
      if (req.headers.origin && req.headers.origin !== `http://${host}`) {
        res.writeHead(403);
        res.end();
        return;
      }
      let raw = '';
      try {
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > MAX_BODY) {
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Payload too large' }));
            return;
          }
        }
        const payload = JSON.parse(raw || '{}');
        let result;
        if (pathname === '/api/personas/upload') result = boardApp.uploadAvatar(payload);
        else if (pathname === '/api/personas/create') result = boardApp.createPack(payload);
        else if (pathname === '/api/personas/delete-pack') result = boardApp.deletePack(payload);
        else if (pathname === '/api/personas/meta') result = boardApp.updatePersona(payload);
        else if (pathname === '/api/personas/delete') result = boardApp.deleteAvatar(payload);
        else if (pathname === '/api/personas/swap') result = boardApp.swapAvatars(payload);
        else if (pathname === '/api/prefs') result = boardApp.savePrefs(payload);
        else { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err?.message || 'Bad request' }));
      }
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405);
      res.end();
      return;
    }

    if (pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end('// Standalone preview stub');
      return;
    }

    if (pathname === '/api/board') {
      const snap = boardApp.getBoard({
        conversationId: url.searchParams.get('conversationId') || '',
        etag: url.searchParams.get('etag') || '',
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(snap));
      return;
    }

    if (pathname === '/api/conversations') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(boardApp.getConversations()));
      return;
    }

    if (pathname === '/api/locales') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(boardApp.getLocales()));
      return;
    }

    if (pathname === '/api/locale') {
      const code = url.searchParams.get('code') || '';
      const json = boardApp.getLocale(code);
      if (!json) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(json);
      return;
    }

    if (pathname === '/api/personas') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(boardApp.getPersonas()));
      return;
    }

    if (pathname === '/api/prefs') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(boardApp.getPrefs()));
      return;
    }

    if (pathname === '/api/persona-asset') {
      const pack = url.searchParams.get('pack') || '';
      const file = url.searchParams.get('file') || '';
      const asset = boardApp.getPersonaAsset(pack, file);
      if (!asset) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': asset.contentType });
      res.end(asset.buf);
      return;
    }

    const staticHit = STATIC_UI[pathname];
    if (staticHit) {
      res.writeHead(200, { 'Content-Type': staticHit[1] });
      res.end(readFileSync(join(UI_DIR, staticHit[0]), 'utf-8'));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : port });
    });
  });
}

async function main() {
  const boardApp = createBoardApp();
  if (isSidecarHostEnv()) {
    const sdk = await loadSidecarSdk();
    if (sdk) {
      runHostSidecar(sdk, boardApp);
      return;
    }
  }
  const { server, port } = await startStandaloneServer(boardApp);
  console.log(`Subagent Board standalone preview: http://127.0.0.1:${port}`);
  const stop = () => server.close(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

const isEntry = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isEntry) {
  main().catch((err) => {
    console.error('[subagent-board] fatal:', err);
    process.exit(1);
  });
}
