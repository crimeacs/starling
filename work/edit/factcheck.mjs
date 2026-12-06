#!/usr/bin/env node
/**
 * Fact-check diff tool for Starling copy-editing reviews.
 *
 * Usage:
 *   node work/edit/factcheck.mjs <base-sha> <head-sha> <file...>
 *
 * Run from the repository root (reads file contents via `git show`).
 * Extracts and compares from base vs head:
 *   - inline code spans (and `<code>...</code>` tags)
 *   - fenced code lines (``` / ~~~ blocks)
 *   - URLs and markdown/HTML link targets
 *   - numbers with units (percentages, multipliers, currencies, durations, sizes, versions, counts)
 *   - sentences containing limitation/safety words:
 *     alpha, macOS, official app, privacy, security, never, no benchmark
 *   - heading anchors in <file> linked to by other markdown files at <base-sha>
 *
 * Prints any added, removed, or changed items per file and exits 1 if any
 * invariant changed, 0 if all checked files are fact-invariant, or 2 on bad CLI args.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';

const LIMITATION_RE = /\b(?:alpha|macos|official\s+app|privacy|security|never|no\s+benchmarks?)\b/i;

const NON_UNIT_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'nor', 'but', 'yet', 'so', 'for', 'of', 'in',
  'on', 'at', 'to', 'from', 'by', 'with', 'as', 'than', 'then', 'that', 'this',
  'these', 'those', 'which', 'who', 'whom', 'whose', 'what', 'where', 'when',
  'why', 'how', 'if', 'unless', 'until', 'while', 'into', 'onto', 'upon',
  'about', 'above', 'below', 'between', 'among', 'through', 'during', 'before',
  'after', 'out', 'up', 'down', 'off', 'over', 'under', 'again', 'further',
  'once', 'here', 'there', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'am', 'has', 'have', 'had', 'do', 'does', 'did', 'can', 'could', 'will',
  'would', 'shall', 'should', 'may', 'might', 'must', 'it', 'its', 'they',
  'their', 'them', 'we', 'our', 'you', 'your', 'he', 'she', 'his', 'her',
  'not', 'no', 'only', 'also', 'just', 'even', 'still', 'already', 'too',
  'very', 'such', 'same', 'own', 'all', 'each', 'any', 'both', 'more', 'most',
  'other', 'or', 'vs', 'versus',
]);

function usage() {
  console.error('Usage: node work/edit/factcheck.mjs <base-sha> <head-sha> <file...>');
  process.exit(2);
}

function normalizeText(raw) {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function gitShow(sha, filePath) {
  try {
    const out = execFileSync('git', ['show', `${sha}:${filePath}`], {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exists: true, content: normalizeText(out) };
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr) : '';
    if (
      stderr.includes('does not exist in') ||
      stderr.includes('exists on disk, but not in') ||
      stderr.includes('Path ') ||
      stderr.includes('fatal: invalid object name')
    ) {
      if (stderr.includes('fatal: invalid object name')) {
        throw new Error(`Invalid git revision '${sha}': ${stderr.trim()}`);
      }
      return { exists: false, content: '' };
    }
    throw new Error(`git show ${sha}:${filePath} failed: ${stderr.trim() || err.message}`);
  }
}

function listMarkdownFiles(sha) {
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', sha, '--', '*.md'], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Compute 1-based line number for a character index in `text`.
 */
function lineOfIndex(lineStarts, idx) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= idx) lo = mid + 1;
    else hi = mid - 1;
  }
  return lo; // 1-based because lineStarts[0] === 0
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/**
 * Split lines into fenced code lines vs masked prose text (keeping newlines so
 * character offsets map 1:1 to original 1-based line numbers).
 */
function separateFences(text) {
  const lines = text.split('\n');
  const fencedLines = [];
  const proseLines = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;
    if (!inFence) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open) {
        const marker = open[1];
        const info = open[2];
        if (!(marker[0] === '`' && info.includes('`'))) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
          proseLines.push('');
          continue;
        }
      }
      proseLines.push(line);
    } else {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(line)) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
        proseLines.push('');
      } else {
        const trimmed = line.trimEnd();
        if (trimmed.length > 0) {
          fencedLines.push({ value: trimmed, line: lineNum });
        }
        proseLines.push('');
      }
    }
  }

  return { fencedLines, proseText: proseLines.join('\n') };
}

function isEscaped(str, idx) {
  let backslashes = 0;
  for (let i = idx - 1; i >= 0 && str.charCodeAt(i) === 92; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

/**
 * Extract CommonMark inline code spans and HTML <code>...</code> tags from
 * proseText (outside fenced code blocks), returning both extracted items and
 * a copy of proseText with code span internals masked by spaces.
 */
function extractInlineCodeSpans(proseText, lineStarts) {
  const spans = [];
  const chars = proseText.split('');
  let i = 0;

  while (i < proseText.length) {
    if (proseText.charCodeAt(i) === 96 && !isEscaped(proseText, i)) {
      let tickLen = 0;
      while (i + tickLen < proseText.length && proseText.charCodeAt(i + tickLen) === 96) {
        tickLen++;
      }
      let j = i + tickLen;
      let foundClose = -1;
      while (j < proseText.length) {
        // Inline code spans cannot cross a blank line.
        if (proseText[j] === '\n' && proseText[j + 1] === '\n') {
          break;
        }
        if (proseText.charCodeAt(j) === 96) {
          let closeLen = 0;
          while (j + closeLen < proseText.length && proseText.charCodeAt(j + closeLen) === 96) {
            closeLen++;
          }
          if (closeLen === tickLen) {
            foundClose = j;
            break;
          }
          j += closeLen;
          continue;
        }
        j++;
      }

      if (foundClose !== -1) {
        let raw = proseText.slice(i + tickLen, foundClose);
        raw = raw.replace(/\n/g, ' ');
        if (
          raw.length >= 2 &&
          raw.startsWith(' ') &&
          raw.endsWith(' ') &&
          /[^ ]/.test(raw)
        ) {
          raw = raw.slice(1, -1);
        }
        const line = lineOfIndex(lineStarts, i);
        spans.push({ value: raw, line });
        for (let k = i; k < foundClose + tickLen; k++) {
          if (chars[k] !== '\n') chars[k] = ' ';
        }
        i = foundClose + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }
    i++;
  }

  let masked = chars.join('');

  // Also capture HTML <code>...</code> spans (used inside <p>/<em> blocks like README).
  const htmlCodeRe = /<code\b[^>]*>([\s\S]*?)<\/code>/gi;
  let m;
  while ((m = htmlCodeRe.exec(masked)) !== null) {
    const val = m[1].replace(/\s+/g, ' ').trim();
    if (val) {
      spans.push({ value: val, line: lineOfIndex(lineStarts, m.index) });
    }
    const start = m.index;
    const end = start + m[0].length;
    masked =
      masked.slice(0, start) +
      masked.slice(start, end).replace(/[^\n]/g, ' ') +
      masked.slice(end);
  }

  return { spans, textWithoutInlineCode: masked };
}

/**
 * Scan balanced markdown inline link destination starting right after "](".
 * Returns { target, endIdx } or null if malformed.
 */
function parseParenDestination(text, startIdx) {
  let i = startIdx;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
  if (i >= text.length) return null;

  if (text[i] === '<') {
    const close = text.indexOf('>', i + 1);
    if (close === -1) return null;
    const target = text.slice(i + 1, close).trim();
    let j = close + 1;
    while (j < text.length && text[j] !== ')' && text[j] !== '\n') j++;
    if (text[j] !== ')') return null;
    return { target, endIdx: j + 1 };
  }

  let depth = 0;
  let targetEnd = -1;
  for (let j = i; j < text.length; j++) {
    const ch = text[j];
    if (ch === '\n') return null;
    if (ch === '\\' && j + 1 < text.length) {
      j++;
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (depth === 0) {
        targetEnd = j;
        return { target: text.slice(i, targetEnd).trim(), endIdx: j + 1 };
      }
      depth--;
    } else if ((ch === ' ' || ch === '\t') && depth === 0) {
      targetEnd = j;
      // Skip optional title until closing ')'
      let k = j;
      while (k < text.length && text[k] !== '\n') {
        if (text[k] === '\\' && k + 1 < text.length) {
          k += 2;
          continue;
        }
        if (text[k] === ')') {
          return { target: text.slice(i, targetEnd).trim(), endIdx: k + 1 };
        }
        k++;
      }
      return null;
    }
  }
  return null;
}

function findClosingBracket(text, openBracketIdx) {
  let depth = 0;
  for (let i = openBracketIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < text.length) {
      i++;
      continue;
    }
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    } else if (ch === '\n' && text[i + 1] === '\n') {
      return -1;
    }
  }
  return -1;
}

function cleanBareUrl(raw) {
  let url = raw;
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?' || last === '\'' || last === '"') {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

/**
 * Extract all URLs and markdown/HTML link targets from proseText (and also scan
 * inline-code-free text for bare URLs, while resolving link labels that may
 * contain inline code like [`README`](README.md)).
 */
function extractUrlsAndLinks(proseText, textWithoutInlineCode, lineStarts) {
  const links = [];
  const maskChars = textWithoutInlineCode.split('');

  function maskRange(start, end) {
    for (let k = start; k < end; k++) {
      if (maskChars[k] !== '\n') maskChars[k] = ' ';
    }
  }

  // 1. Markdown inline links/images: [label](target) / ![alt](target)
  for (let i = 0; i < proseText.length; i++) {
    if (proseText[i] === '[' && !isEscaped(proseText, i)) {
      const closeBracket = findClosingBracket(proseText, i);
      if (closeBracket !== -1 && proseText[closeBracket + 1] === '(') {
        const parsed = parseParenDestination(proseText, closeBracket + 2);
        if (parsed && parsed.target) {
          links.push({
            value: parsed.target,
            line: lineOfIndex(lineStarts, i),
          });
          maskRange(closeBracket + 1, parsed.endIdx);
          i = parsed.endIdx - 1;
        }
      }
    }
  }

  // 2. Markdown reference definitions: [id]: target
  const refDefRe = /^ {0,3}\[([^\]]+)\]:[ \t]*<?([^\s>]+)>?/gm;
  let m;
  while ((m = refDefRe.exec(textWithoutInlineCode)) !== null) {
    if (m[2]) {
      links.push({ value: m[2], line: lineOfIndex(lineStarts, m.index) });
      maskRange(m.index, m.index + m[0].length);
    }
  }

  // 3. HTML href="..." / src="..."
  const htmlAttrRe = /\b(?:href|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  while ((m = htmlAttrRe.exec(textWithoutInlineCode)) !== null) {
    const target = (m[1] ?? m[2] ?? '').trim();
    if (target) {
      links.push({ value: target, line: lineOfIndex(lineStarts, m.index) });
      maskRange(m.index, m.index + m[0].length);
    }
  }

  // 4. Autolinks <https://...> and bare http(s):// URLs remaining outside code spans & link targets
  const remaining = maskChars.join('');
  const bareUrlRe = /\bhttps?:\/\/[^\s<>'"]+/gi;
  while ((m = bareUrlRe.exec(remaining)) !== null) {
    const cleaned = cleanBareUrl(m[0]);
    if (cleaned) {
      links.push({ value: cleaned, line: lineOfIndex(lineStarts, m.index) });
      maskRange(m.index, m.index + cleaned.length);
    }
  }

  return { links, textWithoutLinks: maskChars.join('') };
}

/**
 * Extract numbers with units from prose (excluding fenced code, inline code,
 * URLs/link targets, HTML tags, and leading list/heading ordinals).
 */
function extractNumbersWithUnits(textWithoutLinks, lineStarts) {
  let clean = textWithoutLinks;

  // Mask HTML tags (e.g. <img width="800">) so attribute values don't pollute prose units.
  clean = clean.replace(/<[^>]+>/g, (m) => m.replace(/[^\n]/g, ' '));

  // Mask leading ordered list ordinals and numbered section prefixes (e.g. "1. Give...", "## 1. Give...")
  clean = clean.replace(/^([ \t]*(?:#{1,6}[ \t]+)?)\d+\.(?=[ \t])/gm, (m, prefix) =>
    prefix + ' '.repeat(m.length - prefix.length)
  );

  // Mask markdown heading hashes while preserving heading text.
  clean = clean.replace(/^([ \t]*)#{1,6}(?=[ \t])/gm, (m, ws) => ws + ' '.repeat(m.length - ws.length));

  const results = [];
  const occupied = new Uint8Array(clean.length);

  function addMatch(start, end, raw) {
    for (let i = start; i < end; i++) {
      if (occupied[i]) return false;
    }
    for (let i = start; i < end; i++) occupied[i] = 1;
    results.push({
      value: raw.replace(/\s+/g, ' ').trim(),
      line: lineOfIndex(lineStarts, start),
    });
    return true;
  }

  const patterns = [
    // Currency amounts: $50, $1,200, $2.5M
    /[$€£]\s*\d[\d,]*(?:\.\d+)?(?:\s*[kKmMbB](?:illion)?)?\b/g,
    // Timestamps: 00:04:30, 14:30
    /\b\d{1,2}:\d{2}(?::\d{2})?\b/g,
    // ISO dates: 2026-12-04
    /\b\d{4}-\d{2}-\d{2}\b/g,
    // Percentages (including slashes and arrows): 35/57/78%, 52.5%->27.5%, 11% -> 33%, 95%
    /\b\d[\d,]*(?:\.\d+)?(?:\/\d[\d,]*(?:\.\d+)?)*(?:\s*(?:->|→|–|-|to)\s*\d[\d,]*(?:\.\d+)?)?\s*%/g,
    // Multipliers: 1.5×, 0.85x, 8×, 30-55 px
    /\b\d[\d,]*(?:\.\d+)?(?:[–-]\d[\d,]*(?:\.\d+)?)?\s*(?:×|x(?=\b))/gi,
    // Version strings / dotted specs with +: 22.13+, 2.38+, v0.1.0
    /\bv?\d+\.\d+(?:\.\d+)*\+?/g,
    // Plus-suffixed integer specs: 18+
    /\b\d+\+/g,
    // Ratios / counts: 14/18, 6.5-7.7:1, #506
    /\b\d+(?:\.\d+)?(?:[–-]\d+(?:\.\d+)?)?:\d+\b/g,
    /\b\d+\/\d+\b/g,
    /#\d+\b/g,
    // Month + Day/Year: July 11, July 2026, Dec 2026
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,4}\b/g,
    // Approximate/bounded quantities: >50, ~700, >= 2
    /(?:>=|<=|≈|~|>|<)\s*\d[\d,]*(?:\.\d+)?\b/g,
  ];

  for (const re of patterns) {
    let m;
    while ((m = re.exec(clean)) !== null) {
      addMatch(m.index, m.index + m[0].length, m[0]);
    }
  }

  // Number or range followed by a unit / counted noun (hyphen, spaces, or single soft line-wrap separated),
  // e.g. "11 minutes", "760 MB", "58 s", "28 px", "3 to 6 cases", "20-second", "4-5 agents", "50\nagents".
  const numUnitRe =
    /\b\d[\d,]*(?:\.\d+)?(?:\s*(?:->|→|–|-|to)\s*\d[\d,]*(?:\.\d+)?)?(?:-|[ \t]+|[ \t]*\n(?![ \t]*(?:\n|#{1,6}[ \t]|[-*+][ \t]|\d+\.[ \t]|>|\|))[ \t]*)([A-Za-z][A-Za-z0-9_/-]*)\b/g;
  let m;
  while ((m = numUnitRe.exec(clean)) !== null) {
    const unitWord = m[1].toLowerCase();
    // Skip ordinary grammar words unless hyphenated (e.g. "2-way", "3-tier")
    const isHyphenated = clean.slice(m.index, m.index + m[0].length).includes('-') && !m[0].includes('->');
    if (!isHyphenated && NON_UNIT_WORDS.has(unitWord)) continue;
    addMatch(m.index, m.index + m[0].length, m[0]);
  }

  // Sort by source appearance order
  results.sort((a, b) => a.line - b.line);
  return results;
}

function stripHtmlTagsOutsideCode(line) {
  return line.replace(/`[^`]+`|<[^>]+>/g, (tok) => (tok.startsWith('`') ? tok : ' '));
}

/**
 * Split prose into logical sentences/items while preserving exact inline code
 * spans, URLs, filenames (e.g. demo.html), and decimal numbers intact.
 */
function extractLimitationSentences(proseText, lineStarts) {
  const results = [];
  const lines = proseText.split('\n');

  // Group into contiguous structural units (paragraphs, list items, headings, table rows)
  const units = [];
  let currentText = '';
  let currentStartLine = 1;

  function flush() {
    const collapsed = currentText.replace(/\s+/g, ' ').trim();
    if (collapsed) units.push({ text: collapsed, line: currentStartLine });
    currentText = '';
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNum = i + 1;
    const trimmed = raw.trim();

    if (!trimmed) {
      flush();
      continue;
    }
    // Table divider row or horizontal rule
    if (/^\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/.test(trimmed) || /^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      flush();
      continue;
    }
    // HTML block boundary
    if (/^<\/?(?:p|div|em|br|table|tr|td|th|ul|ol|li|blockquote)\b/i.test(trimmed)) {
      const stripped = stripHtmlTagsOutsideCode(trimmed).trim();
      flush();
      if (stripped) units.push({ text: stripped.replace(/\s+/g, ' '), line: lineNum });
      continue;
    }
    // Heading or list item or blockquote or table row starts a fresh unit
    const isBlockStart =
      /^#{1,6}\s/.test(trimmed) ||
      /^(?:[-*+]|\d+\.)\s+/.test(trimmed) ||
      /^>\s?/.test(trimmed) ||
      /^\|.*\|$/.test(trimmed);

    const cleanedLine = stripHtmlTagsOutsideCode(
      trimmed
        .replace(/^#{1,6}\s+/, '')
        .replace(/^(?:[-*+]|\d+\.)\s+/, '')
        .replace(/^>\s?/, '')
    );

    if (isBlockStart) {
      flush();
      currentStartLine = lineNum;
      currentText = cleanedLine;
      if (/^#{1,6}\s/.test(trimmed) || /^\|.*\|$/.test(trimmed)) {
        flush();
      }
    } else {
      if (!currentText) currentStartLine = lineNum;
      currentText = currentText ? `${currentText} ${cleanedLine}` : cleanedLine;
    }
  }
  flush();

  for (const unit of units) {
    // Protect inline code spans, URLs, decimals, and filename dots while splitting sentences.
    const placeholders = [];
    const protectedText = unit.text.replace(
      /`[^`]+`|https?:\/\/\S+|\b[A-Za-z0-9_-]+\.(?:md|mjs|js|ts|html|css|json|sh|txt|svg|png|gif|py|rs|toml)\b|\b\d+\.\d+\b/g,
      (tok) => {
        const id = `\u0000${placeholders.length}\u0000`;
        placeholders.push(tok);
        return id;
      }
    );

    const sentences = protectedText.split(/(?<=[.!?])\s+(?=[A-Z0-9"'\u0000`(*])|(?<=[.!?])$/);
    for (const s of sentences) {
      const restored = s
        .replace(/\u0000(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)])
        .replace(/\s+/g, ' ')
        .trim();
      if (!restored) continue;
      if (LIMITATION_RE.test(restored)) {
        results.push({ value: restored, line: unit.line });
      }
    }
  }

  return results;
}

/**
 * Extract GitHub-style heading anchors + explicit HTML anchors from proseText.
 */
function extractHeadingAnchors(proseText) {
  const anchors = new Set();
  const slugCounts = new Map();
  const lines = proseText.split('\n');

  function addHeadingText(rawHeading) {
    // Strip markdown links [text](url) -> text, inline code backticks, emphasis, HTML tags
    const plain = rawHeading
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/[*_~]/g, '')
      .trim()
      .toLowerCase();

    const base = plain
      .replace(/[^\p{L}\p{N} _-]/gu, '')
      .replace(/ /g, '-');
    if (!base) return;

    const count = slugCounts.get(base) || 0;
    slugCounts.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const atx = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (atx) {
      addHeadingText(atx[1]);
      continue;
    }
    if (i + 1 < lines.length && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1])) {
      const prev = line.trim();
      if (prev && !/^[-*+]\s/.test(prev) && !/^\|/.test(prev)) {
        addHeadingText(prev);
      }
    }
  }

  // Explicit HTML anchors: <a id="...">, <a name="...">, id="..."
  const htmlIdRe = /\b(?:id|name)\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = htmlIdRe.exec(proseText)) !== null) {
    anchors.add(m[1]);
  }

  return anchors;
}

function resolveRelativeTarget(fromFile, target) {
  const hashIdx = target.indexOf('#');
  if (hashIdx === -1) return null;
  const filePart = target.slice(0, hashIdx);
  const fragment = target.slice(hashIdx + 1);
  if (!fragment) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(filePart)) return null; // external URL

  if (!filePart) {
    return { resolvedPath: fromFile, fragment };
  }
  const dir = path.posix.dirname(fromFile);
  const resolved = path.posix.normalize(path.posix.join(dir, filePart));
  return { resolvedPath: resolved, fragment };
}

/**
 * Find heading anchors on `targetFile` linked to by OTHER markdown files in `baseSha`.
 */
function findIncomingLinkedAnchors(baseSha, targetFile, cachedRepoDocs) {
  const mdFiles = cachedRepoDocs.mdFiles;
  if (mdFiles.length === 0) return [];

  const linked = new Map(); // fragment -> first referencing "otherFile:line"
  const normTarget = path.posix.normalize(targetFile);

  for (const other of mdFiles) {
    if (path.posix.normalize(other) === normTarget) continue;
    let doc = cachedRepoDocs.parsed.get(other);
    if (!doc) {
      const res = gitShow(baseSha, other);
      if (!res.exists) continue;
      const { proseText } = separateFences(res.content);
      const ls = buildLineStarts(proseText);
      const { textWithoutInlineCode } = extractInlineCodeSpans(proseText, ls);
      const { links } = extractUrlsAndLinks(proseText, textWithoutInlineCode, ls);
      doc = { links };
      cachedRepoDocs.parsed.set(other, doc);
    }
    for (const l of doc.links) {
      const resolved = resolveRelativeTarget(other, l.value);
      if (resolved && resolved.resolvedPath === normTarget) {
        if (!linked.has(resolved.fragment)) {
          linked.set(resolved.fragment, `${other}:${l.line}`);
        }
      }
    }
  }

  return Array.from(linked.entries()).map(([fragment, source]) => ({
    value: `#${fragment} (linked from ${source})`,
    fragment,
    line: 0,
  }));
}

function analyzeFile(content, incomingAnchors = []) {
  const lineStarts = buildLineStarts(content);
  const { fencedLines, proseText } = separateFences(content);
  const { spans, textWithoutInlineCode } = extractInlineCodeSpans(proseText, lineStarts);
  const { links, textWithoutLinks } = extractUrlsAndLinks(
    proseText,
    textWithoutInlineCode,
    lineStarts
  );
  const numbersWithUnits = extractNumbersWithUnits(textWithoutLinks, lineStarts);
  const limitationSentences = extractLimitationSentences(proseText, lineStarts);
  const anchors = extractHeadingAnchors(proseText);

  const presentLinkedAnchors = incomingAnchors
    .filter((a) => anchors.has(a.fragment))
    .map((a) => ({ value: a.value, line: 0 }));

  return {
    inlineCodeSpans: spans,
    fencedCodeLines: fencedLines,
    urlsAndLinks: links,
    numbersWithUnits,
    limitationSentences,
    linkedAnchors: presentLinkedAnchors,
  };
}

function diffItems(baseItems, headItems) {
  const baseMap = new Map();
  for (const item of baseItems) {
    if (!baseMap.has(item.value)) baseMap.set(item.value, []);
    baseMap.get(item.value).push(item.line);
  }
  const headMap = new Map();
  for (const item of headItems) {
    if (!headMap.has(item.value)) headMap.set(item.value, []);
    headMap.get(item.value).push(item.line);
  }

  const allValues = new Set([...baseMap.keys(), ...headMap.keys()]);
  const removed = [];
  const added = [];

  for (const val of allValues) {
    const bLines = baseMap.get(val) || [];
    const hLines = headMap.get(val) || [];
    if (bLines.length > hLines.length) {
      removed.push({
        value: val,
        baseCount: bLines.length,
        headCount: hLines.length,
        lines: bLines,
      });
    } else if (hLines.length > bLines.length) {
      added.push({
        value: val,
        baseCount: bLines.length,
        headCount: hLines.length,
        lines: hLines,
      });
    }
  }

  return { removed, added };
}

function formatLines(lines) {
  const nonzero = lines.filter((n) => n > 0);
  if (nonzero.length === 0) return '';
  return ` [L${nonzero.join(',L')}]`;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length < 3 || args[0] === '--help' || args[0] === '-h') {
    usage();
  }

  const [baseSha, headSha, ...files] = args;
  const cachedRepoDocs = {
    mdFiles: listMarkdownFiles(baseSha),
    parsed: new Map(),
  };

  const categories = [
    ['inlineCodeSpans', 'Inline code spans'],
    ['fencedCodeLines', 'Fenced code lines'],
    ['urlsAndLinks', 'URLs & link targets'],
    ['numbersWithUnits', 'Numbers with units'],
    ['limitationSentences', 'Limitation/safety sentences'],
    ['linkedAnchors', 'Linked heading anchors'],
  ];

  let anyChanges = false;

  for (const file of files) {
    const baseRes = gitShow(baseSha, file);
    const headRes = gitShow(headSha, file);

    if (!baseRes.exists && !headRes.exists) {
      console.log(`ERROR ${file}: missing in both ${baseSha} and ${headSha}`);
      anyChanges = true;
      continue;
    }
    if (!baseRes.exists) {
      console.log(`CHANGED ${file}: file added in ${headSha} (not in ${baseSha})`);
      anyChanges = true;
      continue;
    }
    if (!headRes.exists) {
      console.log(`CHANGED ${file}: file deleted in ${headSha} (present in ${baseSha})`);
      anyChanges = true;
      continue;
    }

    const incomingAnchors = findIncomingLinkedAnchors(baseSha, file, cachedRepoDocs);
    const baseData = analyzeFile(baseRes.content, incomingAnchors);
    const headData = analyzeFile(headRes.content, incomingAnchors);

    const fileDiffs = [];
    for (const [key, label] of categories) {
      const { removed, added } = diffItems(baseData[key], headData[key]);
      if (removed.length > 0 || added.length > 0) {
        fileDiffs.push({ label, removed, added });
      }
    }

    if (fileDiffs.length === 0) {
      console.log(`PASS ${file}: 0 invariant changes`);
    } else {
      anyChanges = true;
      console.log(`CHANGED ${file}:`);
      for (const section of fileDiffs) {
        console.log(`  [${section.label}]`);
        for (const r of section.removed) {
          const countTag = r.headCount > 0 ? ` (${r.baseCount}->${r.headCount})` : r.baseCount > 1 ? ` (x${r.baseCount}->0)` : '';
          console.log(`    - ${r.value}${countTag}${formatLines(r.lines)}`);
        }
        for (const a of section.added) {
          const countTag = a.baseCount > 0 ? ` (${a.baseCount}->${a.headCount})` : a.headCount > 1 ? ` (0->x${a.headCount})` : '';
          console.log(`    + ${a.value}${countTag}${formatLines(a.lines)}`);
        }
      }
    }
  }

  process.exit(anyChanges ? 1 : 0);
}

main();
