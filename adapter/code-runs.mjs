// What counts as code when a submission is blinded (`ams review`, `ams judge --panel`).
// Code is never rewritten: a reviewer is told to open the file and run the command, and a renamed path or
// identifier does not exist. Names are removed from prose only, so a handle inside code can still give its
// author away (docs/blind-review.md, Known limits).
//
// Code is:
//   - a fenced block (``` or ~~~), fences included;
//   - a unified diff: its file header lines (`diff --git`, `index`, `--- a/…`, `+++ b/…`, …) and each hunk
//     from its `@@ -n,n +n,n @@` line for exactly as many lines as that header counts;
//   - a diff pasted without those header lines: a line that starts with + or - directly followed by text
//     ("+const x = 1;", excluding list markers, "@handles", "--flags" and "-> arrows"), and the +, - and
//     context lines right after it. A list item ("- text", "-  text", "+ text"), "+1", and a rule of dashes are prose;
//   - an inline `code span` inside a prose line.
// Pure module: no I/O.

const DIFF_START = /^(?:diff --git |--- (?:a\/|\/dev\/null)|\+\+\+ (?:b\/|\/dev\/null))/;
const DIFF_HEADER = /^(?:diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|similarity |rename |copy |old mode|new mode|Binary files|GIT binary patch)/;
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
const RULE = /^[-+]{3,}\s*$/;
const BARE_DIFF_START = /^[+-](?![\s\d@>-])/;
const BARE_DIFF_LINE = /^(?:[+-](?:(?![\s\d])|\s{2,}\S)|[+-]$| \S| {2,}|\\ No newline)/;

/** Split text into runs of whole lines: { code: boolean, text }. Joining the texts with "\n" gives the input back. */
export function* codeRuns(text) {
  // diff: '' | 'head' (file header lines) | 'hunk' (inside a hunk, counted by its header) | 'bare' (no header).
  let fence = '', diff = '', oldLeft = 0, newLeft = 0, buf = [], code = false;
  const flush = function* (nextCode) { if (buf.length) yield { code, text: buf.join('\n') }; buf = []; code = nextCode; };
  const classify = rawLine => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
      return true;
    }
    if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) { fence = marker[1]; diff = ''; return true; }
    if (diff === 'hunk' && (oldLeft > 0 || newLeft > 0)) {
      // A hunk is as long as its header says: the lines after it are prose again, even a "- list item".
      const c = line[0];
      if (c === ' ' || line === '') { oldLeft--; newLeft--; return true; }
      if (c === '-') { oldLeft--; return true; }
      if (c === '+') { newLeft--; return true; }
      if (c === '\\') return true;
      diff = '';
    }
    const hunk = HUNK.exec(line);
    if (hunk) { diff = 'hunk'; oldLeft = Number(hunk[1] ?? 1); newLeft = Number(hunk[2] ?? 1); return true; }
    if (DIFF_START.test(line)) { diff = 'head'; return true; }
    if ((diff === 'head' || diff === 'hunk') && (DIFF_HEADER.test(line) || line.startsWith('\\'))) { diff = 'head'; return true; }
    if (diff === 'bare' && BARE_DIFF_LINE.test(line)) return true;
    if (BARE_DIFF_START.test(line) && !RULE.test(line)) { diff = 'bare'; return true; }
    diff = '';
    return false;
  };
  for (const line of String(text ?? '').split('\n')) {
    const isCode = classify(line);
    if (isCode !== code) yield* flush(isCode);
    buf.push(line);
  }
  yield* flush(false);
}

// CommonMark matching-backtick inline code spans (may span lines within one prose run).
// Uses a nonce guaranteed absent from `text` so raw sentinel bytes in input never collide.
function holdInlineSpans(text) {
  const spans = [];
  let tag = 0;
  let nonce = '\u0000S0\u0000';
  while (text.includes(nonce)) nonce = `\u0000S${++tag}\u0000`;
  let held = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      const next = text.indexOf('`', i);
      held += next < 0 ? text.slice(i) : text.slice(i, next);
      if (next < 0) break;
      i = next;
    }
    let openEnd = i;
    while (openEnd < text.length && text[openEnd] === '`') openEnd++;
    const ticks = openEnd - i;
    let j = openEnd;
    let closeEnd = -1;
    while (j < text.length) {
      if (text[j] !== '`') { j++; continue; }
      let runEnd = j;
      while (runEnd < text.length && text[runEnd] === '`') runEnd++;
      if (runEnd - j === ticks) { closeEnd = runEnd; break; }
      j = runEnd;
    }
    if (closeEnd >= 0) {
      held += `${nonce}${spans.length}${nonce}`;
      spans.push(text.slice(i, closeEnd));
      i = closeEnd;
    } else {
      held += text.slice(i, openEnd);
      i = openEnd;
    }
  }
  return { held, spans, nonce };
}

/**
 * Apply `fn` to the prose of `text` and return the whole text. Code runs and inline code spans come back
 * byte for byte. `fn` sees a prose run with each inline span replaced by a placeholder it cannot match.
 */
export function mapProse(text, fn) {
  const out = [];
  for (const run of codeRuns(text)) {
    if (run.code) { out.push(run.text); continue; }
    if (!run.text.includes('`')) { out.push(String(fn(run.text))); continue; }
    const { held, spans, nonce } = holdInlineSpans(run.text);
    const restore = new RegExp(`${nonce}(\\d+)${nonce}`, 'g');
    out.push(String(fn(held)).replace(restore, (match, i) => {
      const idx = Number(i);
      return idx < spans.length ? spans[idx] : match;
    }));
  }
  return out.join('\n');
}
