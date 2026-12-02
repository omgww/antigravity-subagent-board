(() => {
  const SB = (globalThis.SubagentBoard ??= {});

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function applyInlineStyles(escaped) {
    return escaped
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>')
      .replace(/(^|[^\w*])\*([^\s*\n](?:[^*\n]*[^\s*\n])?)\*(?=[^\w*]|$)/g, '$1<em>$2</em>')
      .replace(/(^|[\s(])@([a-zA-Z0-9_-]{2,40})/g, '$1<span class="md-mention">@$2</span>');
  }

  function formatInline(raw) {
    const codeTokens = [];
    const linkTokens = [];

    const withCodeTokens = String(raw || '').replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code class="md-code">${escHtml(code)}</code>`);
      return `\x00C${idx}\x00`;
    });

    const withLinkTokens = withCodeTokens.replace(/\[([^\]\n]+)\]\(((?:[^()\s\n]|\([^()\s\n]*\))+)\)/g, (_, label, url) => {
      const idx = linkTokens.length;
      const safeLabel = applyInlineStyles(escHtml(label));
      if (/^https?:\/\//i.test(url)) {
        linkTokens.push(
          `<a class="md-link" href="${escHtml(url)}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`,
        );
      } else if (/^file:\/\//i.test(url)) {
        linkTokens.push(
          `<span class="md-file-ref" title="${escHtml(url)}">${safeLabel}</span>`,
        );
      } else {
        linkTokens.push(safeLabel);
      }
      return `\x00L${idx}\x00`;
    });

    const styled = applyInlineStyles(escHtml(withLinkTokens));
    return styled
      .replace(/\x00L(\d+)\x00/g, (_, i) => linkTokens[Number(i)] || '')
      .replace(/\x00C(\d+)\x00/g, (_, i) => codeTokens[Number(i)] || '');
  }

  function splitTableRow(line) {
    let s = String(line || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map((c) => c.trim());
  }

  const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?::?-{3,}:?\s*\|?)?\s*$/;
  const ALERT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*(.*))?$/i;

  function renderSimpleLine(line) {
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      return '<hr class="md-hr">';
    }
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h) {
      return `<div class="md-h md-h${h[1].length}">${formatInline(h[2])}</div>`;
    }
    const oli = /^(\s*)(\d+)\.\s+(.+)$/.exec(line);
    if (oli) {
      const indent = Math.min(Math.floor(oli[1].length / 2), 4);
      return `<div class="md-li md-oli" style="--li-indent:${indent}"><span class="md-num">${oli[2]}.</span><span>${formatInline(oli[3])}</span></div>`;
    }
    const uli = /^(\s*)[-*+]\s+(.+)$/.exec(line);
    if (uli) {
      const indent = Math.min(Math.floor(uli[1].length / 2), 4);
      return `<div class="md-li" style="--li-indent:${indent}"><span class="md-bullet">•</span><span>${formatInline(uli[2])}</span></div>`;
    }
    return `<div class="md-p">${formatInline(line)}</div>`;
  }

  function renderLinesSlice(lines) {
    const out = [];
    for (const line of lines) {
      if (!line.trim()) {
        if (out.length && out.at(-1) !== '<div class="md-gap"></div>') out.push('<div class="md-gap"></div>');
        continue;
      }
      out.push(renderSimpleLine(line));
    }
    while (out.at(-1) === '<div class="md-gap"></div>') out.pop();
    return out.join('');
  }

  function renderMarkdownSafe(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inCode = false;
    let codeLang = '';
    let codeLines = [];

    const pushGap = () => {
      if (out.length && out.at(-1) !== '<div class="md-gap"></div>') {
        out.push('<div class="md-gap"></div>');
      }
    };

    const flushCode = () => {
      const langHtml = codeLang ? `<div class="md-pre-lang">${escHtml(codeLang)}</div>` : '';
      out.push(`<div class="md-pre-wrap">${langHtml}<pre class="md-pre"><code>${escHtml(codeLines.join('\n'))}</code></pre></div>`);
      inCode = false;
      codeLang = '';
      codeLines = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('```')) {
        if (!inCode) {
          inCode = true;
          codeLang = trimmed.slice(3).trim().split(/\s+/)[0] || '';
          codeLines = [];
        } else {
          flushCode();
        }
        continue;
      }
      if (inCode) {
        codeLines.push(line);
        continue;
      }

      if (!trimmed) {
        pushGap();
        continue;
      }

      // Blockquote & GFM Alerts
      if (/^\s*>/.test(line)) {
        const bqLines = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          bqLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        i--;
        const alertMatch = bqLines.length ? ALERT_RE.exec(bqLines[0].trim()) : null;
        if (alertMatch) {
          const kind = alertMatch[1].toLowerCase();
          const restTitle = (alertMatch[2] || '').trim();
          const titleHtml = restTitle ? formatInline(restTitle) : escHtml(alertMatch[1].toUpperCase());
          const bodyHtml = renderLinesSlice(bqLines.slice(1));
          out.push(`<blockquote class="md-bq md-alert md-alert-${kind}"><div class="md-alert-title">${titleHtml}</div>${bodyHtml}</blockquote>`);
        } else {
          out.push(`<blockquote class="md-bq">${renderLinesSlice(bqLines)}</blockquote>`);
        }
        continue;
      }

      // Markdown Table
      if (i + 1 < lines.length && line.includes('|') && TABLE_SEP_RE.test(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        i--;
        const ths = headers.map((c) => `<th>${formatInline(c)}</th>`).join('');
        const trs = rows
          .map((cells) => `<tr>${headers.map((_, idx) => `<td>${formatInline(cells[idx] ?? '')}</td>`).join('')}</tr>`)
          .join('');
        out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${ths}</tr></thead>${rows.length ? `<tbody>${trs}</tbody>` : ''}</table></div>`);
        continue;
      }

      out.push(renderSimpleLine(line));
    }

    if (inCode && codeLines.length) {
      flushCode();
    }
    while (out.at(-1) === '<div class="md-gap"></div>') out.pop();
    return out.join('');
  }

  function sliceMarkdownPreview(text, maxLines = 8, maxChars = 600) {
    const raw = String(text || '');
    const cap = Math.max(1, maxChars);
    const limit = Math.max(1, maxLines);
    const rough = raw.length > cap + limit ? raw.slice(0, cap + limit) : raw;
    const normalized = rough.replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    const head = lines.length > limit ? lines.slice(0, limit).join('\n') : normalized;
    return head.length > cap ? head.slice(0, cap) : head;
  }

  SB.escHtml = escHtml;
  SB.renderMarkdownSafe = renderMarkdownSafe;
  SB.sliceMarkdownPreview = sliceMarkdownPreview;
})();
