import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/**
 * Resolve Antigravity's built-in sidecar_sdk.
 * Returns null when running outside an Antigravity host (standalone preview).
 */
export async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch (err) {
    if (err?.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    // On Windows hosts, sidecar_sdk can be injected via NODE_PATH for CJS
    // resolution without an ESM package export entry.
    try {
      const resolved = createRequire(import.meta.url).resolve('sidecar_sdk');
      return await import(pathToFileURL(resolved).href);
    } catch (resolveErr) {
      if (resolveErr?.code === 'MODULE_NOT_FOUND') return null;
      throw resolveErr;
    }
  }
}

export function isSidecarHostEnv() {
  return Boolean(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT);
}
