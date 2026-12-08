// Semantic token tracking (swarm `tokens`, founder 2026-12-04: "what are they using their tokens
// for on a high level, like communications, arguing, coding and so on").
//
// SOURCES (real usage only; what a harness does not record is `unknown`, never estimated):
//  - Claude Code: the bird's transcript (hcom roster `transcript_path`). Every assistant line
//    carries `message.usage` for its API call; one call is written as several lines (thinking,
//    text, each tool_use) with the same `message.id`, so a call is counted once, by that id.
//    Native subagents: <transcript without .jsonl>/subagents/agent-*.jsonl, named by the
//    sibling agent-*.meta.json (description, agentType).
//  - Codex: the bird's rollout. Each model response ends with a `token_usage_record` (its
//    `response_id` and `usage`); older rollouts without records fall back to the growth of
//    `token_count.info.total_token_usage`. Native subagents are rollouts whose session_meta
//    says source.subagent.thread_spawn.parent_thread_id = the bird's session (any depth).
//  - Antigravity: ~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl.
//    Each PLANNER_RESPONSE records input_tokens (uncached), cache_read_tokens, output_tokens
//    (and optional thinking_tokens / cache_creation_tokens). Native subagents come from
//    readAntigravitySubagentSpecs(convId).
//  - Ad-hoc birds without a transcript on disk: unknown, with the reason.
//
// TOKENS of one call: Claude input + cache_creation + cache_read + output; Codex total_tokens
// (its input includes the cached part); Antigravity input + cache_read + cache_creation + output
// (+ thinking). `parts` keeps them apart: cache reads are usually most of the total (a late call
// re-reads the whole context), output is what the model generated.
//
// THE CATEGORY RULE (deterministic; one category per model call, from what that call did):
//  1. Each tool call the response made gets a category:
//     - shell commands (Claude Bash, Codex exec_command) by the command rule below;
//     - Edit/Write/MultiEdit/NotebookEdit, Codex apply_patch            -> coding
//     - Read of an image (.png/.jpg/.gif/.webp), Codex view_image        -> testing (a visual check)
//     - Read/Grep/Glob/LSP/WebFetch/WebSearch, Codex web,
//       MCP tools named search/read/get/list/query/fetch                 -> reading
//     - browser automation (claude-in-chrome, playwright)                -> testing
//     - Agent/Task/Workflow/TodoWrite/Task*/plan mode, Codex spawn_agent -> planning
//     - SendMessage/AskUserQuestion/PushNotification,
//       Codex send_message/followup_task                                 -> communication
//     - anything else                                                    -> other
//  2. Shell command rule, first match wins, over the command with heredoc bodies removed
//     (a heredoc body is file content or a script; it is checked only for file writes):
//     review        hcom send/ask whose text holds VERDICT:/OBJECTION:/[phase: judge],
//                   or `hcom transcript` (reading a peer's work to judge it)
//     communication hcom send/ask/handoff/bundle, hcom term inject
//     coding        git add/commit/apply/mv/rm, sed -i / perl -i on a project file, `cat > file <<`
//                   to a project file, a script that writes a file (open(...,'w'|'a'),
//                   write_text, writeFileSync) unless every file it writes is one it names
//                   under a temp folder or scratchpad (a target it does not name counts). Before testing: a call that patches and then
//                   runs the tests generated the patch. Temp/scratchpad files never count.
//     testing       ./starling verify, node --test / --check, a *.test.* file run by node (also
//                   from a loop), validate*.mjs, npm|pnpm|yarn|bun test, pytest, -m unittest,
//                   go|cargo test, playwright test, a script run from a temp folder/scratchpad
//     reading       cat/head/tail/sed -n/grep/rg/find/ls/wc/awk/jq/sqlite3/curl/git log|show|
//                   diff|status|blame, hcom list/events, an inline script that writes nothing
//     other         everything else (process control, sleep, installs, ...)
//  3. A call with several tools takes the first category in this order:
//     review, communication, coding, testing, reading, planning, other.
//  4. A call with no tool: text opening with VERDICT/OBJECTION/ACCEPT/REJECT -> review;
//     other text -> communication (a reply to whoever asked);
//     thinking/reasoning only -> planning. (Thinking before a tool is in the same call, so it
//     takes that tool's category.) Codex's automatic context compaction -> other.
//  Codex write_stdin with no input only polls a command still running -> other.
// Every turn records `rule` (which clause fired), so a hand-labelled sample can be adjudicated.
// Rule v2 (2026-12-04) after lana's 40 blind labels (#11107, 25/40, kappa 0.45): coding before
// testing, image views as testing, test loops and temp-folder probes as testing, verdict replies
// as review. A fresh blind sample measures v2; the first sample is not reused to judge it.

import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { readAntigravitySubagentSpecs } from './native-children-observer.mjs';

export const CATEGORIES = ['communication', 'review', 'coding', 'reading', 'testing', 'planning', 'other'];
// A call that changes project files is coding even when it then runs the tests (lana's hand
// labels, #11107: the patch is what the call generated; the test run checks it).
const PRIORITY = ['review', 'communication', 'coding', 'testing', 'reading', 'planning', 'other'];
// Files under a temp folder or a scratchpad are a harness, not project code.
const TEMP = String.raw`(?:/private)?/tmp/|/var/folders/|scratchpad`;

const HEREDOC = /<<-?\s*(['"]?)([A-Za-z_][\w]*)\1[^\n]*\n([\s\S]*?)\n\s*\2(?=\s|$|[;)|&])/g;
const WRITES = /\bopen\([^)\n]*,\s*(?:mode\s*=\s*)?['"][wax]b?\+?['"]|\.write_text\(|\.write_bytes\(|\bwriteFileSync\(|\bappendFileSync\(/;
const HCOM_SEND = /\bhcom\s+(?:send|ask)\b/;
const REVIEW_TEXT = /\bVERDICT\s*:|\bOBJECTION\s*:|\[phase:\s*judge\]/i;
const COMMUNICATION = /\bhcom\s+(?:send|ask|handoff|bundle|term\s+inject)\b/;
const TESTING = /\.\/starling\s+verify\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bpytest\b|-m\s+(?:unittest|pytest)\b|\bnode\s+(?:--test\b|--check\b|[^\s;|&]*validate[\w-]*\.[cm]?js\b)|\b(?:go|cargo)\s+test\b|\bplaywright\s+test\b/;
// A test file run by node anywhere in the command, also from a loop: `for t in *.test.mjs; do node $t`.
const TEST_FILE = /\.test\.[cm]?[jt]s\b/;
// A probe or harness run from a temp folder or scratchpad.
const RUNS_TEMP = new RegExp(String.raw`\b(?:node|python3?|bash|sh|bun|deno)\s+(?:-\S+\s+)*['"]?(?:${TEMP})`);
const GIT_CHANGE = /\bgit\s+(?:add|commit|apply|mv|rm)\b/;
const IN_PLACE = /\bsed\s+(?:\S+\s+)*?-i\b|\bperl\s+-[a-zA-Z]*i/;
const CAT_TO = /\bcat\s*>\s*(['"]?)([^\s&|;'"]+)\1\s*<</g;
const READING = /(?:^|[\s;|&(`$])(?:cat|head|tail|less|grep|egrep|rg|find|ls|wc|awk|jq|sqlite3|curl|wget|stat|file|strings|du|tree|diff|cmp)\b|\bsed\s+-n\b|\bgit\s+(?:log|show|diff|status|blame|grep)\b|\bhcom\s+(?:list|events|status)\b|\bqmd\s+(?:search|vsearch|query|get)\b/;
const INLINE_SCRIPT = /\b(?:python3?|node)\s+(?:-\s|-[ce]\s|--input-type)|\b(?:python3?|node)\s+-\s*<</;
const isTemp = path => new RegExp(String.raw`^(?:${TEMP})|scratchpad`).test(path);

// The clause that makes a command change project files (temp and scratchpad files do not count).
function projectWrite(outer, bodies) {
  if (GIT_CHANGE.test(outer)) return 'shell:git';
  for (const segment of outer.split(/&&|\|\||[;\n|]/)) {
    if (IN_PLACE.test(segment) && !new RegExp(TEMP).test(segment)) return 'shell:write';
  }
  for (const m of outer.matchAll(CAT_TO)) if (!isTemp(m[2]) && !m[2].startsWith('/dev/')) return 'shell:write';
  for (const script of [outer, ...bodies]) {
    if (!WRITES.test(script)) continue;
    // A script that writes only to temp or scratchpad files it names is a harness (lana #11207);
    // a target it does not name in this call (a variable from elsewhere) counts as project code.
    const targets = writeTargets(script);
    if (!targets.length || targets.some(t => t === null || !isTemp(t))) return 'shell:script-writes';
  }
  return null;
}

// The files a script writes, as far as the script itself names them: string literals, or
// variables assigned a literal (also through Path('...') and `dir / 'name'`). null = unknown.
function writeTargets(script) {
  const vars = new Map();
  for (const m of script.matchAll(/(?:^|[\s;(])(?:const\s+|let\s+|var\s+)?(\w+)\s*=\s*(?:Path\()?(['"])([^'"\n]+)\2/g)) vars.set(m[1], m[3]);
  const resolve = expr => {
    const e = expr.trim().replace(/^\(|\)$/g, '').trim();
    const lit = /^(?:Path\()?(['"])([^'"\n]+)\1\)?$/.exec(e);
    if (lit) return lit[2];
    const joined = /^(\w+)\s*\/\s*(['"])([^'"\n]+)\2$/.exec(e);
    if (joined) return vars.has(joined[1]) ? `${vars.get(joined[1])}/${joined[3]}` : null;
    return /^\w+$/.test(e) && vars.has(e) ? vars.get(e) : null;
  };
  const out = [];
  for (const m of script.matchAll(/((?:Path\([^()\n]*\)|\([^()\n]*\)|[\w.]+))\.write_(?:text|bytes)\(/g)) out.push(resolve(m[1]));
  for (const m of script.matchAll(/\bopen\(\s*([^,()\n]+?)\s*,\s*(?:mode\s*=\s*)?['"][wax]/g)) out.push(resolve(m[1]));
  for (const m of script.matchAll(/\b(?:writeFileSync|appendFileSync)\(\s*([^,()\n]+?)\s*,/g)) out.push(resolve(m[1].replace(/^`([^`$]*)`$/, "'$1'")));
  return out;
}

/** Category of one shell command. Returns { category, rule }. */
export function categorizeCommand(command) {
  const text = String(command || '');
  const bodies = [];
  const outer = text.replace(HEREDOC, (_m, _q, _tag, body) => { bodies.push(body); return '<<HEREDOC'; });
  if (HCOM_SEND.test(outer) && REVIEW_TEXT.test(outer)) return { category: 'review', rule: 'shell:hcom-verdict' };
  if (/\bhcom\s+transcript\b/.test(outer)) return { category: 'review', rule: 'shell:hcom-transcript' };
  if (COMMUNICATION.test(outer)) return { category: 'communication', rule: 'shell:hcom-send' };
  const write = projectWrite(outer, bodies);
  if (write) return { category: 'coding', rule: write };
  if (TESTING.test(outer) || RUNS_TEMP.test(outer) || (/\bnode\b/.test(outer) && TEST_FILE.test(outer))) return { category: 'testing', rule: 'shell:test' };
  if (READING.test(outer)) return { category: 'reading', rule: 'shell:read' };
  if (INLINE_SCRIPT.test(outer)) return { category: 'reading', rule: 'shell:inline-script' };
  return { category: 'other', rule: 'shell:other' };
}

const CLAUDE_TOOLS = {
  coding: /^(?:Edit|Write|MultiEdit|NotebookEdit|edit_file|write_file|replace_file_content|multi_replace_file_content|write_to_file)$/,
  reading: /^(?:Read|Grep|Glob|LSP|WebFetch|WebSearch|ListMcpResourcesTool|ReadMcpResourceTool|ReadMcpResourceDirTool|read_file|view_file|view_file_outline|view_code_item|grep_search|find_by_name|list_dir|read_url_content|search_web|read_board|read_terminal)$/,
  planning: /^(?:Agent|Task|Workflow|TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|EnterPlanMode|ExitPlanMode|Skill|update_focus|update_steps|manage_task|schedule|enter_plan_mode|exit_plan_mode|swarm|swarm_wait)$/,
  communication: /^(?:SendMessage|AskUserQuestion|PushNotification)$/,
};

const unquoteArg = val => {
  if (typeof val !== 'string') return '';
  const t = val.trim();
  if (t.startsWith('"') && t.endsWith('"')) {
    try { return JSON.parse(t); } catch {}
  }
  return t;
};

/** Category of one tool call {name, input}. Returns { category, rule }. */
export function categorizeTool(call) {
  const name = String(call?.name || '');
  const input = call?.input;
  if (name === 'Bash') return categorizeCommand(input?.command);
  if (name === 'run_command') return categorizeCommand(unquoteArg(input?.CommandLine ?? input?.command ?? ''));
  if (name === 'command_status' || name === 'send_command_input') return { category: 'other', rule: `tool:${name}` };
  // Looking at a picture is checking rendered output (a screenshot the bird just took).
  if (name === 'Read' && IMAGE.test(String(input?.file_path || ''))) return { category: 'testing', rule: 'tool:Read-image' };
  if (name === 'read_file' && IMAGE.test(unquoteArg(input?.Path ?? input?.path ?? input?.file_path ?? ''))) return { category: 'testing', rule: 'tool:read_file-image' };
  if (name === 'webview_browser' || name === 'browser_subagent') return { category: 'testing', rule: 'tool:browser' };
  if (name === 'exec' || name === 'js') return categorizeCodexScript(typeof input === 'string' ? input : JSON.stringify(input ?? ''));
  if (/^(?:spawn_agent|invoke_subagent|define_subagent|manage_subagents)$/.test(name)) return { category: 'planning', rule: 'tool:spawn' };
  if (/^(?:send_message|followup_task|post_message|ask_question|notify_user)$/.test(name)) return { category: 'communication', rule: 'tool:agent-message' };
  for (const [category, re] of Object.entries(CLAUDE_TOOLS)) if (re.test(name)) return { category, rule: `tool:${name}` };
  if (/^mcp__(?:claude-in-chrome|playwright)/.test(name)) return { category: 'testing', rule: 'tool:browser' };
  if (/^mcp__/.test(name) && /(?:search|read|get|list|query|fetch)/i.test(name.split('__').pop())) return { category: 'reading', rule: 'tool:mcp-read' };
  return { category: 'other', rule: `tool:${name || 'unknown'}` };
}

// Codex runs its tools from a small script: `tools.exec_command({cmd: ...})`, `tools.apply_patch(...)`.
function categorizeCodexScript(script) {
  const found = [];
  if (/\btools\.apply_patch\(/.test(script)) found.push({ category: 'coding', rule: 'codex:apply_patch' });
  if (/\btools\.exec_command\(/.test(script)) {
    const commands = [...script.matchAll(/\bcmd\s*:\s*(`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g)]
      .map(m => m[1].slice(1, -1).replace(/\\n/g, '\n').replace(/\\(["'`\\])/g, '$1'));
    for (const cmd of commands.length ? commands : [script]) found.push(categorizeCommand(cmd));
  }
  if (/\btools\.web__\w+\(/.test(script)) found.push({ category: 'reading', rule: 'codex:web' });
  if (/\btools\.view_image\(/.test(script)) found.push({ category: 'testing', rule: 'codex:view_image' });
  if (/\btools\.mcp__playwright__/.test(script)) found.push({ category: 'testing', rule: 'codex:browser' });
  return pick(found) || { category: 'other', rule: 'codex:other' };
}

const IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
const pick = list => list.length ? list.slice().sort((a, b) => PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category))[0] : null;

// A reply that opens with a judgement. PASS/FAIL are left out: coders open test reports that way.
const VERDICT_REPLY = /^[\s*#>_-]*(?:VERDICT|OBJECTION|ACCEPT(?:ED)?|REJECT(?:ED)?)\b/i;

/** Category of one model call: { calls: [{name,input}], hasText, textHead, hasThinking }. */
export function categorizeTurn(turn) {
  if (turn.compaction) return { category: 'other', rule: 'codex:compaction' };
  const chosen = pick((turn.calls || []).map(categorizeTool));
  if (chosen) return chosen;
  if (turn.hasText && VERDICT_REPLY.test(turn.textHead || '')) return { category: 'review', rule: 'text:verdict' };
  if (turn.hasText) return { category: 'communication', rule: 'text:reply' };
  return { category: 'planning', rule: 'text:thinking' };
}

// ---- Parsers: one record line at a time, so a file is read once and then only its new bytes.

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

function claudeParser({ sessionId }) {
  const turns = new Map();
  return {
    turns,
    sessionId,
    // Only assistant lines carry usage; the rest (tool output, attachments) is never parsed.
    wants: line => line.includes('"type":"assistant"'),
    line(entry) {
      if (entry?.type !== 'assistant' || !entry.message) return;
      const m = entry.message;
      const id = m.id || entry.requestId;
      const usage = m.usage;
      if (!id || !usage || m.model === '<synthetic>') return;
      let turn = turns.get(id);
      if (!turn) {
        turn = { id, ts: entry.timestamp || null, calls: [], hasText: false, hasThinking: false, parts: null };
        turns.set(id, turn);
      }
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (c?.type === 'tool_use') turn.calls.push({ name: c.name, input: c.input });
        else if (c?.type === 'text' && String(c.text || '').trim()) {
          if (!turn.hasText) turn.textHead = String(c.text).trim().slice(0, 80);
          turn.hasText = true;
        }
        else if (c?.type === 'thinking' || c?.type === 'redacted_thinking') turn.hasThinking = true;
      }
      turn.parts = {
        input: num(usage.input_tokens),
        cacheRead: num(usage.cache_read_input_tokens),
        cacheWrite: num(usage.cache_creation_input_tokens),
        output: num(usage.output_tokens),
      };
      turn.tokens = turn.parts.input + turn.parts.cacheRead + turn.parts.cacheWrite + turn.parts.output;
      turn.category = null;
    },
  };
}

function codexParser({ sessionId }) {
  const turns = new Map();
  let pending = { calls: [], hasText: false, hasThinking: false };
  let sawRecord = false;
  let lastTotal = null;
  let lineNo = 0;
  const parts = u => {
    const cached = num(u.cached_input_tokens);
    const write = num(u.cache_write_input_tokens);
    return { input: Math.max(0, num(u.input_tokens) - cached - write), cacheRead: cached, cacheWrite: write, output: num(u.output_tokens) };
  };
  const emit = (id, ts, usage) => {
    const p = parts(usage);
    const tokens = num(usage.total_tokens) || p.input + p.cacheRead + p.cacheWrite + p.output;
    lastTurn = { id, ts, ...pending, parts: p, tokens, category: null };
    turns.set(id, lastTurn);
    pending = { calls: [], hasText: false, hasThinking: false };
  };
  let lastTurn = null;
  const state = {
    turns,
    sessionId,
    // Tool output items are most of a rollout's bytes and carry nothing counted here.
    // A `compacted` line follows the record of the call that summarised the context (Codex's
    // automatic compaction: a real model call that its own token_count total leaves out).
    peek(line) {
      if (!/"type":"compacted"/.test(line.slice(0, 120))) return false;
      if (lastTurn && !lastTurn.calls.length && !lastTurn.hasText) Object.assign(lastTurn, { compaction: true, category: null });
      return true;
    },
    wants: line => /"type":"(?:session_meta|token_usage_record|response_item|event_msg)"/.test(line.slice(0, 120))
      && !/"type":"(?:custom_tool_call_output|function_call_output|item_completed|exec_command_end|agent_message)"/.test(line.slice(0, 200)),
    line(entry) {
      lineNo++;
      const p = entry?.payload || {};
      if (entry?.type === 'session_meta' && !state.sessionId) state.sessionId = p.id || p.session_id || null;
      if (entry?.type === 'response_item') {
        if (p.type === 'custom_tool_call' || p.type === 'function_call' || p.type === 'local_shell_call') {
          pending.calls.push({ name: p.name || p.type, input: p.input ?? p.arguments ?? p.action ?? '' });
        } else if (p.type === 'web_search_call') pending.calls.push({ name: 'WebSearch', input: '' });
        else if (p.type === 'message' && p.role === 'assistant') {
          const text = (Array.isArray(p.content) ? p.content : []).map(c => c?.text || '').join(' ').trim();
          if (!pending.hasText && text) pending.textHead = text.slice(0, 80);
          pending.hasText ||= Boolean(text) || !Array.isArray(p.content);
        }
        else if (p.type === 'reasoning') pending.hasThinking = true;
        return;
      }
      if (entry?.type === 'token_usage_record') {
        if (p.thread_id && state.sessionId && p.thread_id !== state.sessionId) return;
        sawRecord = true;
        if (p.usage) emit(p.response_id || `L${lineNo}`, entry.timestamp || null, p.usage);
        return;
      }
      if (entry?.type === 'event_msg' && p.type === 'token_count' && !sawRecord) {
        const total = p.info?.total_token_usage;
        if (!total) return;
        if (lastTotal) {
          const delta = {};
          for (const k of ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'total_tokens']) delta[k] = num(total[k]) - num(lastTotal[k]);
          if (delta.total_tokens > 0) emit(`L${lineNo}`, entry.timestamp || null, delta);
        } else if (num(total.total_tokens) > 0) emit(`L${lineNo}`, entry.timestamp || null, total);
        lastTotal = total;
      }
    },
  };
  return state;
}

function antigravityParser({ sessionId }) {
  const turns = new Map();
  let lineNo = 0;
  return {
    turns,
    sessionId,
    wants: line => line.includes('"PLANNER_RESPONSE"'),
    line(entry) {
      lineNo++;
      if (entry?.type !== 'PLANNER_RESPONSE') return;
      const hasUsage = entry.input_tokens !== undefined
        || entry.cache_read_tokens !== undefined
        || entry.cache_creation_tokens !== undefined
        || entry.output_tokens !== undefined
        || entry.thinking_tokens !== undefined;
      if (!hasUsage) return;
      const id = `L${lineNo}`;
      const calls = (Array.isArray(entry.tool_calls) ? entry.tool_calls : [])
        .filter(tc => tc && tc.name)
        .map(tc => ({ name: tc.name, input: tc.args ?? tc.input ?? {} }));
      const text = typeof entry.content === 'string' ? entry.content.trim() : '';
      const hasText = Boolean(text);
      const hasThinking = Boolean(entry.thinking || num(entry.thinking_tokens) > 0);
      const parts = {
        input: num(entry.input_tokens),
        cacheRead: num(entry.cache_read_tokens),
        cacheWrite: num(entry.cache_creation_tokens),
        output: num(entry.output_tokens) + num(entry.thinking_tokens),
      };
      const tokens = parts.input + parts.cacheRead + parts.cacheWrite + parts.output;
      turns.set(id, {
        id,
        ts: entry.created_at || null,
        calls,
        hasText,
        ...(hasText ? { textHead: text.slice(0, 80) } : {}),
        hasThinking,
        parts,
        tokens,
        category: null,
      });
    },
  };
}

// ---- Incremental file reading.

const CHUNK = 4 << 20;
/** Reads up to `budget.bytes` of the bytes appended since the last call (spending the budget);
 * returns true when anything was read. `tail.complete` says whether it reached the end. */
function readNew(tail, budget = { bytes: Infinity }) {
  let fd;
  try {
    fd = openSync(tail.path, 'r');
    const st = fstatSync(fd);
    if (tail.ino !== null && (st.ino !== tail.ino || st.size < tail.offset)) {
      tail.offset = 0; tail.remainder = ''; tail.parser = tail.reset(); // rotated or truncated
    }
    tail.ino = st.ino;
    tail.complete = st.size === tail.offset;
    if (tail.complete || budget.bytes <= 0) return false;
    const buf = Buffer.allocUnsafe(CHUNK);
    while (tail.offset < st.size && budget.bytes > 0) {
      const n = readSync(fd, buf, 0, Math.min(CHUNK, st.size - tail.offset, budget.bytes), tail.offset);
      if (n <= 0) break;
      tail.offset += n;
      budget.bytes -= n;
      const text = tail.remainder + buf.toString('utf8', 0, n);
      const lines = text.split('\n');
      tail.remainder = lines.pop();
      for (const line of lines) {
        if (!line || tail.parser.peek?.(line) || (tail.parser.wants && !tail.parser.wants(line))) continue;
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        tail.parser.line(entry);
      }
    }
    tail.size = st.size;
    tail.complete = tail.offset === st.size;
    return true;
  } catch {
    tail.complete = true; // gone or unreadable: nothing more to read, never hold the bird back
    return false;
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch {}
  }
}

// ---- Aggregation.

const zero = () => Object.fromEntries(CATEGORIES.map(c => [c, 0]));

function turnsOf(parser) {
  const list = [...parser.turns.values()];
  for (const t of list) if (!t.category) Object.assign(t, categorizeTurn(t));
  return list;
}

function summarize(list) {
  const byCategory = zero();
  const outputByCategory = zero();
  const parts = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  let total = 0;
  for (const t of list) {
    total += t.tokens;
    byCategory[t.category] += t.tokens;
    outputByCategory[t.category] += t.parts.output;
    for (const k of Object.keys(parts)) parts[k] += t.parts[k];
  }
  return { total, byCategory, outputByCategory, parts, turns: list.length };
}

function sessionDay(path) {
  const m = /(\d{4})[-/](\d{2})[-/](\d{2})/.exec(path || '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
}

const AGY_CONV_ID_RE = /^[a-z0-9][a-z0-9_-]{2,}$/i;
const agyTranscriptMemo = new Map(); // path -> { key, tail, summary }

function readAntigravityTranscriptSummary(p) {
  let st;
  try {
    st = statSync(p);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }
  const key = `${st.ino}:${st.dev}:${st.mtimeMs}:${st.size}`;
  const hit = agyTranscriptMemo.get(p);
  if (hit && hit.key === key) return hit.summary;

  let tail = hit?.tail;
  if (!tail) {
    const reset = () => antigravityParser({ sessionId: null });
    tail = { path: p, parser: reset(), reset, offset: 0, remainder: '', ino: null, size: 0, complete: false };
  }
  readNew(tail, { bytes: Infinity });
  const summary = summarize(turnsOf(tail.parser));
  if (agyTranscriptMemo.size > 256) agyTranscriptMemo.delete(agyTranscriptMemo.keys().next().value);
  agyTranscriptMemo.set(p, { key, tail, summary });
  return summary;
}

function antigravityChildSpecs(convId, baseBrainDir) {
  const specs = readAntigravitySubagentSpecs(convId, { brainDir: baseBrainDir });
  const out = [];
  for (const [cid, spec] of specs) {
    out.push({
      path: join(baseBrainDir, cid, '.system_generated', 'logs', 'transcript.jsonl'),
      id: cid,
      name: spec.role || `Subagent ${cid.slice(0, 8)}`,
      kind: spec.kind || 'antigravity-subagent',
    });
  }
  return out;
}

function formatAntigravityChild(k, summary) {
  if (!summary) return { id: k.id, name: k.name, kind: k.kind, total: null, byCategory: null, parts: null, turns: 0 };
  return {
    id: k.id,
    name: k.name,
    kind: k.kind,
    total: summary.total,
    byCategory: summary.byCategory,
    outputByCategory: summary.outputByCategory,
    parts: summary.parts,
    turns: summary.turns,
  };
}

/**
 * Read real Antigravity conversation + spawned subagent token telemetry from
 * `<brainDir>/<convId>/.system_generated/logs/transcript.jsonl`, memoized by `(ino, dev, mtimeMs, size)`.
 * Returns `null` when no transcript exists on disk.
 */
export function readAntigravityTranscriptTokens(convId, { brainDir, now = () => Date.now() } = {}) {
  if (!convId || !AGY_CONV_ID_RE.test(convId)) return null;
  const baseBrainDir = brainDir || join(homedir(), '.gemini', 'antigravity', 'brain');
  const p = join(baseBrainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
  const own = readAntigravityTranscriptSummary(p);
  if (!own) return null;

  const children = antigravityChildSpecs(convId, baseBrainDir)
    .map(k => formatAntigravityChild(k, readAntigravityTranscriptSummary(k.path)));
  return {
    ...own,
    children,
    source: 'antigravity-transcript',
    asOf: new Date(now()).toISOString(),
    unknown: false,
  };
}

/**
 * Token use of hcom birds, read from their harnesses' own records and kept up to date by
 * reading only appended bytes. `usageFor(row)` never touches the disk; `refresh(rows)` does.
 */
export function createTokenLedger({
  codexSessionsDir = join(homedir(), '.codex', 'sessions'),
  antigravityBrainDir = join(homedir(), '.gemini', 'antigravity', 'brain'),
  now = () => Date.now(),
} = {}) {
  const tails = new Map(); // path -> tail
  const codexMeta = new Map(); // rollout path -> { id, parent, name, kind } | null
  const results = new Map(); // row key -> tokens
  const kidsOf = new Map(); // codex parent session id -> [paths]

  let budget = { bytes: Infinity };
  const tailFor = (path, harness, sessionId) => {
    let tail = tails.get(path);
    if (!tail) {
      const reset = () => (
        harness === 'claude' ? claudeParser({ sessionId })
          : harness === 'antigravity' ? antigravityParser({ sessionId })
            : codexParser({ sessionId })
      );
      tail = { path, harness, parser: reset(), reset, offset: 0, remainder: '', ino: null, size: 0, changed: true };
      tails.set(path, tail);
    }
    if (readNew(tail, budget)) tail.changed = true;
    return tail;
  };

  const readCodexMeta = path => {
    if (codexMeta.has(path)) return codexMeta.get(path);
    let meta = null;
    let fd;
    try {
      fd = openSync(path, 'r');
      const buf = Buffer.alloc(256 * 1024);
      const n = readSync(fd, buf, 0, buf.length, 0);
      const first = buf.toString('utf8', 0, n).split('\n')[0];
      const p = JSON.parse(first)?.payload || {};
      const spawn = p.source?.subagent?.thread_spawn;
      meta = { id: p.id || p.session_id || null, parent: spawn?.parent_thread_id || null,
        name: spawn?.agent_nickname || (spawn?.agent_path ? basename(spawn.agent_path) : null), path: spawn?.agent_path || null };
    } catch {
      meta = null; // a rollout still being written: try again next time
    } finally {
      if (fd !== undefined) try { closeSync(fd); } catch {}
    }
    if (meta) codexMeta.set(path, meta);
    return meta;
  };

  // Index the day folders that can hold a bird's children (its first day to today).
  const scanCodex = fromMs => {
    if (!Number.isFinite(fromMs) || !existsSync(codexSessionsDir)) return;
    for (let day = fromMs; day <= now() + 86400000; day += 86400000) {
      const d = new Date(day);
      const dir = join(codexSessionsDir, String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'));
      let names;
      try { names = readdirSync(dir); } catch { continue; }
      for (const name of names) {
        if (!name.endsWith('.jsonl')) continue;
        const path = join(dir, name);
        if (codexMeta.has(path)) continue;
        const meta = readCodexMeta(path);
        if (meta?.parent) kidsOf.set(meta.parent, [...(kidsOf.get(meta.parent) || []), path]);
      }
    }
  };

  const claudeChildren = transcriptPath => {
    const dir = join(transcriptPath.replace(/\.jsonl$/, ''), 'subagents');
    let names;
    try { names = readdirSync(dir).filter(n => /^agent-.*\.jsonl$/.test(n)).sort(); } catch { return []; }
    return names.map(n => {
      const path = join(dir, n);
      let meta = {};
      try { meta = JSON.parse(readFileSync(path.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch {}
      return { path, id: n.replace(/^agent-|\.jsonl$/g, ''), name: meta.description || n.replace(/\.jsonl$/, ''), kind: meta.agentType || 'claude-subagent' };
    });
  };

  const codexChildren = sessionId => {
    const out = [];
    const walk = (parent, depth) => {
      for (const path of kidsOf.get(parent) || []) {
        const meta = codexMeta.get(path);
        out.push({ path, id: meta.id, name: meta.name || meta.id, kind: 'codex-subagent', depth });
        if (meta.id && depth < 8) walk(meta.id, depth + 1);
      }
    };
    walk(sessionId, 1);
    return out;
  };

  const antigravityChildren = convId => antigravityChildSpecs(convId, antigravityBrainDir);

  const resolveRowSource = row => {
    if (row?.tool === 'claude') {
      return { harness: 'claude', transcriptPath: row.transcript_path || null, sessionId: row.session_id || null };
    }
    if (row?.tool === 'codex') {
      return { harness: 'codex', transcriptPath: row.transcript_path || null, sessionId: row.session_id || null };
    }
    const agyCid = row?.antigravity_conversation_id
      || ((row?.tool === 'antigravity' || row?.tool === 'adhoc') ? row?.session_id : null);
    if (row?.tool === 'antigravity') {
      const transcriptPath = row.transcript_path
        || (agyCid && AGY_CONV_ID_RE.test(agyCid)
          ? join(antigravityBrainDir, agyCid, '.system_generated', 'logs', 'transcript.jsonl')
          : null);
      return { harness: 'antigravity', transcriptPath, sessionId: agyCid || null };
    }
    if (row?.tool === 'adhoc' && agyCid && AGY_CONV_ID_RE.test(agyCid)) {
      const p = join(antigravityBrainDir, agyCid, '.system_generated', 'logs', 'transcript.jsonl');
      if (existsSync(p)) return { harness: 'antigravity', transcriptPath: p, sessionId: agyCid };
    }
    return { harness: null, transcriptPath: row?.transcript_path || null, sessionId: row?.session_id || null };
  };

  const keyOf = row => `${row.name}|${row.session_id || ''}|${row.transcript_path || ''}`;

  return {
    /** Read new records for these roster rows (and their children), at most `budgetBytes` in
     * this call: a first read of a large transcript continues on the next call. A bird's result
     * is published only once its records and its children's are read to the end. */
    refresh(rows, { budgetBytes = Infinity } = {}) {
      budget = { bytes: budgetBytes };
      const codexRows = (rows || []).filter(r => r?.tool === 'codex' && r.transcript_path);
      if (codexRows.length) scanCodex(Math.min(...codexRows.map(r => sessionDay(r.transcript_path)).filter(Number.isFinite), now()) - 86400000);
      for (const row of rows || []) {
        if (!row?.name) continue;
        const key = keyOf(row);
        const { harness, transcriptPath, sessionId } = resolveRowSource(row);
        if (!harness || !transcriptPath) {
          results.set(key, { total: null, byCategory: null, children: [], source: null, asOf: new Date(now()).toISOString(), turns: 0, unknown: true,
            reason: harness ? 'no transcript on the hcom roster'
              : row.tool === 'adhoc' ? 'joined hcom ad hoc: hcom holds no transcript for it'
                : `${row.tool || 'this harness'} records no readable token usage` });
          continue;
        }
        if (!existsSync(transcriptPath)) {
          results.set(key, { total: null, byCategory: null, children: [], source: null, asOf: new Date(now()).toISOString(), turns: 0, unknown: true, reason: 'transcript file not found' });
          continue;
        }
        const own = tailFor(transcriptPath, harness, sessionId);
        const kids = harness === 'claude' ? claudeChildren(transcriptPath)
          : harness === 'antigravity' ? antigravityChildren(own.parser.sessionId || sessionId)
            : codexChildren(own.parser.sessionId || sessionId);
        const kidTails = kids.map(k => ({
          k,
          present: existsSync(k.path),
          tail: tailFor(k.path, harness, harness === 'claude' ? null : k.id),
        }));
        if (!own.complete || kidTails.some(x => !x.tail.complete)) continue;
        if (!own.changed && !kidTails.some(x => x.tail.changed) && results.has(key)) continue;
        own.changed = false;
        const children = kidTails.map(({ k, present, tail }) => {
          tail.changed = false;
          if (harness === 'antigravity') return formatAntigravityChild(k, present ? summarize(turnsOf(tail.parser)) : null);
          const s = summarize(turnsOf(tail.parser));
          return {
            name: k.name,
            kind: k.kind,
            ...(k.depth > 1 ? { depth: k.depth } : {}),
            total: s.total,
            byCategory: s.byCategory,
            parts: s.parts,
            turns: s.turns,
          };
        });
        const s = summarize(turnsOf(own.parser));
        const source = harness === 'claude' ? 'claude-transcript'
          : harness === 'antigravity' ? 'antigravity-transcript'
            : 'codex-rollout';
        results.set(key, { ...s, children, source, asOf: new Date(now()).toISOString(), unknown: false });
      }
    },
    /** The bird's token use as last read, or null when it has not been read yet. */
    usageFor(row) {
      return row?.name ? results.get(keyOf(row)) || null : null;
    },
    /** Every counted model call of a row and its children, for the dump. */
    turnsFor(row) {
      const out = [];
      const { harness, transcriptPath, sessionId: resolvedSid } = resolveRowSource(row);
      if (!harness || !transcriptPath || !tails.has(transcriptPath)) return out;
      const own = tails.get(transcriptPath);
      const sessionId = own.parser.sessionId || resolvedSid || basename(transcriptPath, '.jsonl');
      const push = (parser, child, sid) => {
        for (const t of turnsOf(parser)) out.push({ turnId: `${harness}:${sid}:${t.id}`, harness, sessionId: sid, agent: row.name, child, ts: t.ts,
          tokens: t.tokens, parts: t.parts, category: t.category, rule: t.rule, tools: t.calls.map(c => c.name) });
      };
      push(own.parser, null, sessionId);
      const kids = harness === 'claude' ? claudeChildren(transcriptPath)
        : harness === 'antigravity' ? antigravityChildren(sessionId)
          : codexChildren(sessionId);
      for (const k of kids) {
        const tail = tails.get(k.path);
        if (tail) push(tail.parser, k.name, harness === 'claude' || harness === 'antigravity' ? `${sessionId}/${k.id}` : k.id);
      }
      return out;
    },
  };
}

// ---- CLI: node bridge/token-usage.mjs dump [--swarm <tag>] [--blind] [--out <path>]
// Writes one JSON line per counted model call (runtime/tokens/turns.jsonl by default).
// --blind leaves out category and rule, for labelling a sample before seeing the rule's answer.
async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd !== 'dump') {
    console.error('usage: node bridge/token-usage.mjs dump [--swarm <tag>] [--blind] [--out <path>]');
    process.exit(2);
  }
  const opt = name => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const root = dirname(dirname(new URL(import.meta.url).pathname));
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(root, 'runtime', 'hcom-state', 'hcom.db'), { readOnly: true });
  const swarm = opt('--swarm');
  const rows = db.prepare('SELECT name, tool, tag, session_id, transcript_path FROM instances' + (swarm ? ' WHERE tag = ?' : '')).all(...(swarm ? [swarm] : []));
  db.close();
  const ledger = createTokenLedger();
  ledger.refresh(rows);
  const blind = rest.includes('--blind');
  const out = opt('--out') || join(root, 'runtime', 'tokens', 'turns.jsonl');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  mkdirSync(dirname(out), { recursive: true });
  const lines = [];
  for (const row of rows) {
    for (const t of ledger.turnsFor(row)) {
      if (blind) { delete t.category; delete t.rule; }
      lines.push(JSON.stringify({ ...t, agent: row.tag ? `${row.tag}-${row.name}` : row.name }));
    }
    const u = ledger.usageFor(row);
    console.error(`${row.tag ? row.tag + '-' : ''}${row.name}: ${u?.unknown ? 'unknown (' + u.reason + ')' : `${u?.total} tokens, ${u?.turns} calls, ${u?.children.length} children`}`);
  }
  writeFileSync(out, lines.join('\n') + (lines.length ? '\n' : ''));
  console.error(`wrote ${lines.length} turns to ${out}`);
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  main(process.argv.slice(2)).catch(err => { console.error(err?.stack || err); process.exit(1); });
}
