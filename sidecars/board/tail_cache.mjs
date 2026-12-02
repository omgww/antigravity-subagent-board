import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { win32 } from 'node:path';

const ANCHOR_BYTES = 64;
const TAIL_LINES_CAP = 1024;
const INITIAL_TAIL_BYTES = 256 * 1024;
const MAX_TAIL_BYTES = 2 * 1024 * 1024;
const CACHE_CAP = 256;

const cache = new Map();

export const NO_TRANSCRIPT = Object.freeze({
  steps: 0,
  activity: '',
  activityKind: '',
  model: '',
  last: null,
  idle: false,
  mtime: 0,
});

function statOf(path) {
  try {
    const s = statSync(path);
    return { mtime: s.mtimeMs, size: s.size, ino: s.ino };
  } catch {
    return { mtime: 0, size: -1, ino: 0 };
  }
}

function unquote(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try { return String(JSON.parse(s)); } catch { return s.slice(1, -1); }
  }
  return s;
}

function oneLine(s, maxLen = 96) {
  const out = String(s || '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > maxLen ? `${out.slice(0, maxLen - 1).trimEnd()}…` : out;
}

function describeToolCall(tc) {
  const name = tc?.name || '';
  if (!name) return '';
  const args = tc.args && typeof tc.args === 'object' ? tc.args : {};
  const summary = unquote(args.toolSummary) || unquote(args.toolAction);
  if (summary) return oneLine(summary);
  const path = unquote(args.Path || args.AbsolutePath || args.TargetFile);
  if (path) {
    const verb = { read_file: 'Read', write_file: 'Write', edit_file: 'Edit' }[name];
    if (verb) return `${verb} ${win32.basename(path)}`;
  }
  if (name === 'code_search' && args.Query) return oneLine(`Search ${unquote(args.Query)}`);
  if (name === 'invoke_subagent' && args.Role) return oneLine(`Spawn ${unquote(args.Role)}`);
  if (name === 'send_message') return 'Send message';
  if (name === 'swarm' && args.action) return oneLine(`swarm ${unquote(args.action)} ${unquote(args.name)}`);
  return name;
}

function thinkingHeading(thinking) {
  if (typeof thinking !== 'string') return '';
  const hs = [...thinking.matchAll(/(?:^|\n)\s*\*\*([^*\n]{3,96})\*\*\s*(?=\n|$)/g)];
  return hs.length ? oneLine(hs.at(-1)[1]) : '';
}

function turnEnded(lines) {
  const results = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    let step;
    try { step = JSON.parse(lines[i]); } catch { return false; }
    if (!step || typeof step !== 'object') return false;
    if (step.type === 'GENERIC') {
      results.unshift(step);
      continue;
    }
    if (step.type !== 'PLANNER_RESPONSE') return false;
    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    if (calls.length === 0) return results.length === 0;
    const waitIdx = calls.findIndex((c) => c?.name === 'swarm_wait');
    return waitIdx >= 0 && results.length >= calls.length && results[waitIdx]?.status === 'DONE';
  }
  return false;
}

export function summarizeLines(lines, totalLines, mtime, isPartial = false) {
  let steps = totalLines;
  let activity = '';
  let activityKind = '';
  let model = '';
  let last = null;
  let bounded = !isPartial;

  for (let i = lines.length - 1; i >= 0; i--) {
    let step;
    try { step = JSON.parse(lines[i]); } catch { continue; }
    if (!step || typeof step !== 'object') continue;

    if (!last && Number.isFinite(step.step_index) && step.step_index >= 0) {
      steps = Math.max(steps, Math.floor(step.step_index) + 1 + (lines.length - 1 - i));
    }
    if (!last) {
      last = {
        type: String(step.type || ''),
        status: String(step.status || ''),
        error: typeof step.error === 'string' ? oneLine(step.error, 240) : '',
      };
    }
    if (!model && step.type === 'PLANNER_RESPONSE' && typeof step.model === 'string' && step.model) {
      model = step.model;
    }
    if (step.type === 'USER_INPUT') {
      bounded = true;
      break;
    }
    if (step.type !== 'PLANNER_RESPONSE') continue;

    const calls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    if (calls.some((tc) => tc?.name === 'swarm_wait')) {
      bounded = true;
      break;
    }
    if (!activity) {
      let label = '';
      for (let j = calls.length - 1; j >= 0; j--) {
        label = describeToolCall(calls[j]);
        if (label) break;
      }
      const heading = thinkingHeading(step.thinking);
      if (label) {
        activity = label;
        activityKind = 'tool';
      } else if (heading) {
        activity = heading;
        activityKind = 'thinking';
      }
    }
    if (activity && model) {
      bounded = true;
      break;
    }
  }

  if (!bounded) return null;
  return {
    steps,
    activity,
    activityKind,
    model: model.trim(),
    last,
    idle: turnEnded(lines),
    mtime,
  };
}

function nonEmptyLines(buf) {
  const out = [];
  let start = 0;
  while (start < buf.length) {
    const nl = buf.indexOf(0x0a, start);
    const end = nl < 0 ? buf.length : nl;
    let line = buf.toString('utf-8', start, end);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (line.trim()) out.push(line);
    if (nl < 0) break;
    start = nl + 1;
  }
  return out;
}

function readExact(fd, length, position) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  let total = 0;
  while (total < length) {
    const n = readSync(fd, buf, total, length - total, position + total);
    if (n <= 0) return null;
    total += n;
  }
  return buf;
}

function inferStepCount(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    let step;
    try { step = JSON.parse(lines[i]); } catch { continue; }
    if (!step || typeof step !== 'object') continue;
    if (!Number.isFinite(step.step_index) || step.step_index < 0) {
      return { ok: false, missingIndex: true };
    }
    const count = Math.floor(step.step_index) + 1 + (lines.length - 1 - i);
    if (count < lines.length) return { ok: false, missingIndex: true };
    return { ok: true, count };
  }
  return { ok: false, missingIndex: false };
}

function readColdTail(path) {
  let fd = -1;
  try {
    fd = openSync(path, 'r');
    const fs = fstatSync(fd);
    if (fs.size <= INITIAL_TAIL_BYTES) return null;
    for (let win = INITIAL_TAIL_BYTES; win < fs.size && win <= MAX_TAIL_BYTES; win *= 2) {
      const startPos = fs.size - win;
      const buf = readExact(fd, win, startPos);
      if (!buf) return null;
      const firstNl = buf.indexOf(0x0a);
      if (firstNl < 0) continue;
      const tailBuf = buf.subarray(firstNl + 1);
      const lastNl = tailBuf.lastIndexOf(0x0a);
      if (lastNl < 0) continue;
      const completeBuf = tailBuf.subarray(0, lastNl + 1);
      const remBuf = tailBuf.subarray(lastNl + 1);
      const completeLines = nonEmptyLines(completeBuf);
      if (!completeLines.length) continue;
      const rem = remBuf.toString('utf-8');
      const hasRem = Boolean(rem.trim());
      const workLines = hasRem ? completeLines.concat([rem]) : completeLines;
      const inferred = inferStepCount(workLines);
      if (!inferred.ok) {
        if (inferred.missingIndex) return null;
        continue;
      }
      const summary = summarizeLines(workLines, inferred.count, fs.mtimeMs, true);
      if (!summary) continue;

      const readOffset = startPos + firstNl + 1 + lastNl + 1;
      const inBufEnd = firstNl + 1 + lastNl + 1;
      const anchor = inBufEnd >= ANCHOR_BYTES
        ? Buffer.from(buf.subarray(inBufEnd - ANCHOR_BYTES, inBufEnd))
        : readExact(fd, Math.min(ANCHOR_BYTES, readOffset), Math.max(0, readOffset - ANCHOR_BYTES));
      const headAnchor = readExact(fd, Math.min(ANCHOR_BYTES, readOffset), 0);
      if (!anchor || !headAnchor) return null;

      return {
        key: `${fs.mtimeMs}:${fs.size}:${fs.ino}`,
        size: fs.size,
        mtime: fs.mtimeMs,
        ino: fs.ino,
        readOffset,
        anchor,
        headAnchor,
        rem: Buffer.from(remBuf),
        completeCount: inferred.count - (hasRem ? 1 : 0),
        tailLines: completeLines.slice(-TAIL_LINES_CAP),
        isPartial: true,
        summary,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd >= 0) try { closeSync(fd); } catch {}
  }
}

function readAppendedTail(path, hit) {
  let fd = -1;
  try {
    fd = openSync(path, 'r');
    const fs = fstatSync(fd);
    if (fs.ino !== hit.ino || fs.size < hit.size || hit.readOffset > fs.size) return null;
    if (hit.headAnchor.length > 0) {
      const head = readExact(fd, hit.headAnchor.length, 0);
      if (!head || !head.equals(hit.headAnchor)) return null;
    }
    if (hit.anchor.length > 0) {
      const tail = readExact(fd, hit.anchor.length, hit.readOffset - hit.anchor.length);
      if (!tail || !tail.equals(hit.anchor)) return null;
    }
    const slice = readExact(fd, fs.size - hit.readOffset, hit.readOffset);
    if (!slice) return null;
    if (hit.rem.length > 0 && (slice.length < hit.rem.length || !slice.subarray(0, hit.rem.length).equals(hit.rem))) {
      return null;
    }
    const lastNl = slice.lastIndexOf(0x0a);
    let readOffset = hit.readOffset;
    let anchor = hit.anchor;
    let headAnchor = hit.headAnchor;
    let completeBuf = null;
    if (lastNl >= 0) {
      const completeLen = lastNl + 1;
      completeBuf = slice.subarray(0, completeLen);
      readOffset = hit.readOffset + completeLen;
      if (completeLen >= ANCHOR_BYTES) {
        anchor = Buffer.from(slice.subarray(completeLen - ANCHOR_BYTES, completeLen));
      } else {
        const keep = Buffer.concat([hit.anchor, slice.subarray(0, completeLen)]);
        anchor = Buffer.from(keep.subarray(Math.max(0, keep.length - ANCHOR_BYTES)));
      }
      if (headAnchor.length < ANCHOR_BYTES) {
        const keepH = Buffer.concat([headAnchor, slice.subarray(0, completeLen)]);
        headAnchor = Buffer.from(keepH.subarray(0, Math.min(ANCHOR_BYTES, keepH.length)));
      }
    }
    return {
      size: fs.size,
      mtime: fs.mtimeMs,
      ino: fs.ino,
      readOffset,
      anchor,
      headAnchor,
      completeBuf,
      remBuf: Buffer.from(slice.subarray(lastNl + 1)),
    };
  } catch {
    return null;
  } finally {
    if (fd >= 0) try { closeSync(fd); } catch {}
  }
}

function putCache(key, entry) {
  cache.delete(key);
  cache.set(key, entry);
  if (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value);
}

export function readTranscriptSummary(path) {
  const s = statOf(path);
  if (s.size < 0) {
    cache.delete(path);
    return { key: '-', summary: NO_TRANSCRIPT };
  }
  const key = `${s.mtime}:${s.size}:${s.ino}`;
  const hit = cache.get(path);
  if (hit && hit.key === key) {
    putCache(path, hit);
    return { key, summary: hit.summary };
  }

  if (hit) {
    const app = readAppendedTail(path, hit);
    if (app) {
      let { completeCount, tailLines, isPartial } = hit;
      if (app.completeBuf) {
        const added = nonEmptyLines(app.completeBuf);
        if (added.length) {
          completeCount += added.length;
          tailLines = tailLines.concat(added);
          if (tailLines.length > TAIL_LINES_CAP) {
            tailLines = tailLines.slice(-TAIL_LINES_CAP);
            isPartial = true;
          }
        }
      }
      const rem = app.remBuf.toString('utf-8');
      const hasRem = Boolean(rem.trim());
      const workLines = hasRem ? tailLines.concat([rem]) : tailLines;
      const summary = summarizeLines(workLines, completeCount + (hasRem ? 1 : 0), app.mtime, isPartial);
      if (summary) {
        const entry = {
          key: `${app.mtime}:${app.size}:${app.ino}`,
          size: app.size,
          mtime: app.mtime,
          ino: app.ino,
          readOffset: app.readOffset,
          anchor: app.anchor,
          headAnchor: app.headAnchor,
          rem: app.remBuf,
          completeCount,
          tailLines,
          isPartial,
          summary,
        };
        putCache(path, entry);
        return { key: entry.key, summary };
      }
    }
  }

  if (!hit && s.size > INITIAL_TAIL_BYTES) {
    const cold = readColdTail(path);
    if (cold) {
      putCache(path, cold);
      return { key: cold.key, summary: cold.summary };
    }
  }

  try {
    const raw = readFileSync(path);
    const fs = statOf(path);
    const lastNl = raw.lastIndexOf(0x0a);
    const completeBuf = lastNl >= 0 ? raw.subarray(0, lastNl + 1) : Buffer.alloc(0);
    const remBuf = raw.subarray(lastNl + 1);
    const completeLines = nonEmptyLines(completeBuf);
    const rem = remBuf.toString('utf-8');
    const hasRem = Boolean(rem.trim());
    const workLines = hasRem ? completeLines.concat([rem]) : completeLines;
    const summary = summarizeLines(workLines, workLines.length, fs.mtime, false) || NO_TRANSCRIPT;
    const readOffset = completeBuf.length;
    const entry = {
      key: `${fs.mtime}:${fs.size}:${fs.ino}`,
      size: fs.size,
      mtime: fs.mtime,
      ino: fs.ino,
      readOffset,
      anchor: Buffer.from(completeBuf.subarray(Math.max(0, readOffset - ANCHOR_BYTES), readOffset)),
      headAnchor: Buffer.from(completeBuf.subarray(0, Math.min(ANCHOR_BYTES, readOffset))),
      rem: Buffer.from(remBuf),
      completeCount: completeLines.length,
      tailLines: completeLines.slice(-TAIL_LINES_CAP),
      isPartial: completeLines.length > TAIL_LINES_CAP,
      summary,
    };
    putCache(path, entry);
    return { key: entry.key, summary };
  } catch {
    cache.delete(path);
    return { key: '-', summary: NO_TRANSCRIPT };
  }
}

export function clearTranscriptCache() {
  cache.clear();
}
