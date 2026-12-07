// R17: every Starling command and flag in README.md and docs/guides/ exists, so the pages cannot drift.
// Run: node --test validation/docs-commands.test.mjs
//
// A command is a line of a fenced block, or an inline code span, that starts with `starling` or `./starling`
// (and `./install.sh` for the installer's flags). Each is checked against the CLI's own usage:
// `./starling <command> --help`, which prints the usage line and starts nothing. A flag that a page shows must
// be in that line; a command or action that a page shows must have one. Nothing here runs a command.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['README.md', ...readdirSync(join(root, 'docs', 'guides')).filter(name => name.endsWith('.md')).sort().map(name => `docs/guides/${name}`)];
const STARTS = /^(?:\$\s+)?((?:\.\/)?starling|\.\/install\.sh)(?=\s|$)/;

// Shell words: quotes keep their spaces, and an unquoted " # " starts a comment.
function words(line) {
  const out = [];
  let word = '', quote = '', open = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) { if (ch === quote) quote = ''; else word += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; open = true; continue; }
    if (/\s/.test(ch)) {
      if (open || word) out.push(word);
      word = ''; open = false;
      if (line.slice(i).match(/^\s+#(\s|$)/)) break;
      continue;
    }
    word += ch; open = true;
  }
  if (open || word) out.push(word);
  return out;
}

/** The commands a page shows: [{ tool: 'starling' | 'install', args, text }]. */
export function commandsIn(markdown) {
  const found = [];
  const add = text => {
    const line = text.trim();
    const start = STARTS.exec(line);
    if (!start) return;
    const args = words(line.slice(start[0].length));
    found.push({ tool: start[1].endsWith('install.sh') ? 'install' : 'starling', args, text: line });
  };
  let fenced = false, held = '';
  for (const raw of markdown.split('\n')) {
    if (/^\s*```/.test(raw)) { fenced = !fenced; held = ''; continue; }
    if (fenced) {
      // A line that ends with a backslash goes on with the next one.
      if (/\\\s*$/.test(raw)) { held += raw.replace(/\\\s*$/, ' '); continue; }
      add(held + raw);
      held = '';
    } else for (const span of raw.matchAll(/`([^`]+)`/g)) add(span[1]);
  }
  return found;
}

const usages = new Map();
function usage(...command) {
  const key = command.join(' ');
  if (!usages.has(key)) {
    let text = null;
    try {
      text = execFileSync(process.execPath, [join(root, 'starling'), ...command, '--help'],
        { cwd: root, encoding: 'utf-8', stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, STARLING_PORT: '1' }, timeout: 20000 });
    } catch { /* an unknown command or action: no usage */ }
    usages.set(key, text);
  }
  return usages.get(key);
}
const installer = readFileSync(join(root, 'install.sh'), 'utf-8');
const has = (text, flag) => new RegExp(`(^|[\\s\\[|(])${flag}(?=[\\s\\]|)=]|$)`, 'm').test(text);

/** What is wrong with one command a page shows: a sentence, or null. */
export function problemOf({ tool, args }) {
  const end = args.indexOf('--');
  const before = end < 0 ? args : args.slice(0, end);
  // Every command takes --help; that one is not in a usage line.
  const flags = before.filter(arg => /^--[a-z]/.test(arg) && arg !== '--help');
  if (tool === 'install') {
    const unknown = flags.filter(flag => !new RegExp(`^\\s*${flag}(?:\\|[\\w|-]+)?\\)`, 'm').test(installer));
    return unknown.length ? `install.sh has no ${unknown.join(', ')}` : null;
  }
  const [command, action] = before;
  if (!command || command.startsWith('-')) return null; // `starling` alone, or `./starling --help`
  let text = usage(command);
  if (text === null) return `no command "${command}"`;
  if (/^Usage:\n/.test(text)) {
    // A command with actions of its own (ams, git, swarm, work): the usage line is the action's.
    if (!action || action.startsWith('-')) return flags.length ? `"${command}" needs an action before ${flags[0]}` : null;
    text = usage(command, action);
    if (text === null || /^Usage:\n/.test(text)) return `"${command}" has no action "${action}"`;
  }
  const unknown = flags.filter(flag => !has(text, flag));
  return unknown.length ? `"${[command, /^Usage: \S+ \S+ \S+/.test(text) && action && !action.startsWith('-') && text.includes(` ${command} ${action}`) ? action : ''].filter(Boolean).join(' ')}" has no ${unknown.join(', ')} in its usage` : null;
}

test('every starling command and flag in the README and the guides exists', () => {
  assert.deepEqual(PAGES, ['README.md', 'docs/guides/antigravity.md', 'docs/guides/claude-code.md', 'docs/guides/codex.md', 'docs/guides/terminal.md']);
  const problems = [];
  for (const page of PAGES) {
    const commands = commandsIn(readFileSync(join(root, page), 'utf-8'));
    // A page that shows no command would pass with nothing checked.
    assert.ok(commands.filter(c => c.tool === 'starling' && c.args.length).length >= 8, `${page} shows ${commands.length} commands`);
    for (const command of commands) {
      const problem = problemOf(command);
      if (problem) problems.push(`${page}: \`${command.text}\`: ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('COUNTERFACTUAL: a flag, a command, an action or an installer flag that does not exist is reported', () => {
  const page = [
    'Give `starling dispatch @soda --swarm myapp -- "hi"` a try, or `starling frobnicate`.',
    '```bash',
    '$ starling work remove 3eb72468 --swarm myapp   # no such action',
    'starling up --goal "Dark mode" \\',
    '  --birds 3',
    './install.sh --fast',
    '```',
  ].join('\n');
  assert.deepEqual(commandsIn(page).map(problemOf), [
    '"dispatch" has no --swarm in its usage',
    'no command "frobnicate"',
    '"work" has no action "remove"',
    '"up" has no --birds in its usage',
    'install.sh has no --fast',
  ]);
  // The same lines with what exists pass, and so does everything after "--" and inside quotes.
  const good = [
    'Give `starling dispatch @soda --thread t --wait -- "use --swarm here"` a try, or `./starling doctor`. `starling git merge --help` shows one usage line.',
    '```bash',
    'starling work done 3eb72468 --swarm myapp   # closes the card',
    'starling up --goal "Dark mode --not-a-flag" \\',
    '  --claude 1',
    './install.sh --verify',
    'Starling selected the current directory ~/code/myapp for swarm "myapp".',
    '```',
    'The word `starling` alone, a path `~/.local/bin/starling` and a prompt `/starling-swarm add a toggle` are no commands.',
  ].join('\n');
  const commands = commandsIn(good);
  assert.deepEqual(commands.map(c => c.args[0] ?? ''), ['dispatch', 'doctor', 'git', 'work', 'up', '--verify', '']);
  assert.deepEqual(commands.map(problemOf), [null, null, null, null, null, null, null]);
  // --help does not hide an action that does not exist.
  assert.equal(problemOf(commandsIn('`starling git mergee --help`')[0]), '"git" has no action "mergee"');
});
