(() => {
  const SB = (globalThis.SubagentBoard ??= {});
  const dicts = new Map();
  let available = [];
  let activeCode = 'en';

  function fetcher() {
    return window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
  }

  async function setLocale(code) {
    if (!dicts.has(code)) {
      const f = fetcher();
      const res = await f(`/api/locale?code=${encodeURIComponent(code)}`);
      if (res.ok) {
        dicts.set(code, await res.json());
      }
    }
    if (dicts.has(code)) {
      activeCode = code;
      if (typeof document !== 'undefined' && document.documentElement) {
        document.documentElement.lang = code;
      }
    }
    return activeCode;
  }

  async function initI18n(preferred) {
    const f = fetcher();
    try {
      const res = await f('/api/locales');
      const data = await res.json();
      available = Array.isArray(data?.locales) ? data.locales : [];
    } catch {
      available = [
        { code: 'zh-TW', label: '繁體中文' },
        { code: 'zh-CN', label: '简体中文' },
        { code: 'en', label: 'English' },
      ];
    }

    const codes = new Set(available.map((l) => l.code));
    const nav = (navigator.language || '').toLowerCase();
    let fallback = codes.has('en') ? 'en' : (available[0]?.code || 'en');
    if (nav.startsWith('zh')) {
      const isSimplified = nav.includes('cn') || nav.includes('sg') || nav.includes('hans');
      if (isSimplified && codes.has('zh-CN')) fallback = 'zh-CN';
      else if (codes.has('zh-TW')) fallback = 'zh-TW';
      else if (codes.has('zh-CN')) fallback = 'zh-CN';
    }
    const target = preferred && codes.has(preferred) ? preferred : fallback;
    if (codes.has('en') && target !== 'en' && !dicts.has('en')) {
      try {
        const res = await f('/api/locale?code=en');
        if (res.ok) dicts.set('en', await res.json());
      } catch {}
    }
    await setLocale(target);
    return { available, activeCode };
  }

  function getAvailableLocales() {
    return available;
  }

  function getLocale() {
    return activeCode;
  }

  function lookupKey(dict, key) {
    return key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), dict);
  }

  function t(key, vars = {}) {
    const activeDict = dicts.get(activeCode) || {};
    const fallbackDict = dicts.get('en') || dicts.values().next().value || {};
    let val = lookupKey(activeDict, key);
    if (typeof val !== 'string') val = lookupKey(fallbackDict, key);
    if (typeof val !== 'string') return key;
    for (const [k, v] of Object.entries(vars)) {
      val = val.replaceAll(`{${k}}`, String(v));
    }
    return val;
  }

  SB.initI18n = initI18n;
  SB.setLocale = setLocale;
  SB.getAvailableLocales = getAvailableLocales;
  SB.getLocale = getLocale;
  SB.t = t;
})();
