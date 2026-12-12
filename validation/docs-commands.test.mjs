// Check the Starling commands in the operator, agent and contributor guides against CLI help.
// Run: node --test validation/docs-commands.test.mjs
//
// What is checked, and against what:
//   - A command: a line of a fenced block, or an inline code span, that starts with `starling` or `./starling`
//     (also `node starling`, a STARLING_PORT override, and `./install.sh` for the installer's flags).
//     Checked against the CLI's own usage,
//     `./starling <command> --help`, which prints the usage line and starts nothing. The command or action must
//     have a usage line and each flag must be in it. Where the usage names a fixed list for the first word after
//     the command (`spawn <claude|codex|antigravity>`), the page's word must be one of the list.
//   - A flag named alone: an inline code span that starts with `--` (`--codex 0`, `--no-link`). The page does not
//     say which command it belongs to, so it must be in some usage line of the CLI or be a flag of install.sh.
// What is not checked: prose, a flag's value, other positional words, and whether a command does what the page
// says. We query CLI help and check Bash syntax without running any examples.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['README.md', ...readdirSync(join(root, 'docs', 'guides')).filter(name => name.endsWith('.md')).sort().map(name => `docs/guides/${name}`)];
const STARTS = /^(?:\$\s+)?(?:STARLING_PORT=\d+\s+)?((?:\.\/|node\s+)?starling|\.\/install\.sh)(?=\s|$)/;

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

/** The commands and lone flags a page shows: [{ tool: 'starling' | 'install' | 'flag', args, text }]. */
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
    } else for (const span of raw.matchAll(/`([^`]+)`/g)) {
      const text = span[1].trim();
      if (/^--[a-z]/.test(text)) found.push({ tool: 'flag', args: words(text), text });
      else add(text);
    }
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
const installerHas = flag => new RegExp(`^\\s*${flag}(?:\\|[\\w|-]+)?\\)`, 'm').test(installer);
// Every usage line of the CLI: the top-level help, and the actions of each command that has its own.
let everyUsage = null;
function allUsages() {
  if (everyUsage === null) {
    const top = usage() || '';
    const names = [...top.matchAll(/^\s*\.\/starling ([a-z-]+)/gm)].map(m => m[1]);
    everyUsage = [top, ...names.map(name => usage(name) || '').filter(text => /^Usage:\n/.test(text))].join('\n');
  }
  return everyUsage;
}
const has = (text, flag) => new RegExp(`(^|[\\s\\[|(])${flag}(?=[\\s\\]|)=]|$)`, 'm').test(text);

/** What is wrong with one command a page shows: a sentence, or null. */
export function problemOf({ tool, args }) {
  const end = args.indexOf('--');
  const before = end < 0 ? args : args.slice(0, end);
  // Every command takes --help; that one is not in a usage line.
  const flags = before.filter(arg => /^--[a-z]/.test(arg) && arg !== '--help');
  if (tool === 'install') {
    const unknown = flags.filter(flag => !installerHas(flag));
    return unknown.length ? `install.sh has no ${unknown.join(', ')}` : null;
  }
  if (tool === 'flag') {
    const unknown = flags.filter(flag => !has(allUsages(), flag) && !installerHas(flag));
    return unknown.length ? `no starling command and no install.sh flag is ${unknown.join(', ')}` : null;
  }
  const [command, action] = before;
  if (!command || command.startsWith('-')) return null; // `starling` alone, or `./starling --help`
  let text = usage(command);
  if (text === null) return `no command "${command}"`;
  const grouped = /^Usage:\n/.test(text);
  if (grouped) {
    // A command with actions of its own (ams, git, swarm, work): the usage line is the action's.
    if (!action || action.startsWith('-')) return flags.length ? `"${command}" needs an action before ${flags[0]}` : null;
    text = usage(command, action);
    if (text === null || /^Usage:\n/.test(text)) return `"${command}" has no action "${action}"`;
  }
  // A first word from a fixed list: `spawn <claude|codex|antigravity>`.
  const listed = new RegExp(`starling ${command}${grouped ? ` ${action}` : ''} <([a-z-]+(?:\\|[a-z-]+)+)>`).exec(text);
  const word = before[grouped ? 2 : 1];
  if (listed && word && /^[a-z]/.test(word) && !listed[1].split('|').includes(word)) return `"${command}" takes ${listed[1].split('|').join(', ')}, not "${word}"`;
  const unknown = flags.filter(flag => !has(text, flag));
  return unknown.length ? `"${[command, /^Usage: \S+ \S+ \S+/.test(text) && action && !action.startsWith('-') && text.includes(` ${command} ${action}`) ? action : ''].filter(Boolean).join(' ')}" has no ${unknown.join(', ')} in its usage` : null;
}

test('the starling commands and flags the README and the guides show exist', () => {
  assert.deepEqual(PAGES, ['README.md', 'docs/guides/antigravity.md', 'docs/guides/claude-code.md', 'docs/guides/codex.md', 'docs/guides/terminal.md']);
  const problems = [];
  for (const page of PAGES) {
    const commands = commandsIn(readFileSync(join(root, page), 'utf-8'));
    // A page that shows no command would pass with nothing checked.
    assert.ok(commands.filter(c => c.tool === 'starling' && c.args.length).length >= 8, `${page} shows ${commands.length} commands`);
    assert.ok(page !== 'README.md' || commands.filter(c => c.tool === 'flag').length >= 5, 'the README names flags alone, and they are read');
    for (const command of commands) {
      const problem = problemOf(command);
      if (problem) problems.push(`${page}: \`${command.text}\`: ${problem}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('COUNTERFACTUAL: a flag (on a command or alone), a command, an action, a harness or an installer flag that does not exist is reported', () => {
  const page = [
    'Give `starling dispatch @soda --room myapp -- "hi"` a try, or `starling frobnicate`.',
    '```bash',
    '$ starling work remove 3eb72468 --swarm myapp   # no such action',
    'starling up --goal "Dark mode" \\',
    '  --birds 3',
    './install.sh --fast',
    '```',
  ].join('\n');
  assert.deepEqual(commandsIn(page).map(problemOf), [
    '"dispatch" has no --room in its usage',
    'no command "frobnicate"',
    '"work" has no action "remove"',
    '"up" has no --birds in its usage',
    'install.sh has no --fast',
  ]);
  // The same lines with what exists pass, and so does everything after "--" and inside quotes.
  const good = [
    'Give `starling dispatch @soda --swarm myapp --thread t --wait -- "use --room here"` a try, or `./starling doctor`. `starling git merge --help` shows one usage line.',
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
  // Judge merlin's five (R17 round 1): a flag named alone in a code span, and the harness word of spawn.
  const alone = 'Leave one out with `--no-codex`; `--nolink` skips the link; `--work-tree` gives a branch; pass `--trusted`. `starling spawn claud --swarm myapp`';
  assert.deepEqual(commandsIn(alone).map(problemOf), [
    'no starling command and no install.sh flag is --no-codex',
    'no starling command and no install.sh flag is --nolink',
    'no starling command and no install.sh flag is --work-tree',
    'no starling command and no install.sh flag is --trusted',
    '"spawn" takes claude, codex, antigravity, not "claud"',
  ]);
  const real = 'Leave one out with `--codex 0`; `--no-link` skips the link; `--worktree` gives a branch; pass `--trust`. `starling spawn claude --swarm myapp`, `starling spawn <claude|codex|antigravity> --swarm myapp`';
  assert.deepEqual(commandsIn(real).map(problemOf), [null, null, null, null, null, null]);
  const checkout = 'Use `node starling verify --quick` or `STARLING_PORT=1 ./starling verify --typo`.';
  assert.deepEqual(commandsIn(checkout).map(problemOf), [null, '"verify" has no --typo in its usage']);
});

function bashBlocksIn(markdown) {
  const blocks = [];
  let current = null;
  for (const raw of markdown.split('\n')) {
    const fence = /^\s*```(.*)$/.exec(raw);
    if (fence) {
      if (current === null) current = /^(?:bash|sh)$/.test(fence[1].trim()) ? [] : false;
      else {
        if (Array.isArray(current)) blocks.push(current.join('\n'));
        current = null;
      }
      continue;
    }
    if (Array.isArray(current)) current.push(raw);
  }
  return blocks;
}

test('agent, contributor and security instructions show valid commands and copyable bash blocks', () => {
  for (const page of ['AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md']) {
    const markdown = readFileSync(join(root, page), 'utf-8');
    const problems = [];
    for (const command of commandsIn(markdown)) {
      const problem = problemOf(command);
      if (problem) problems.push(`${page}: \`${command.text}\`: ${problem}`);
    }
    assert.deepEqual(problems, []);
  }

  const contrib = readFileSync(join(root, 'CONTRIBUTING.md'), 'utf-8');
  const blocks = bashBlocksIn(contrib);
  assert.ok(blocks.length >= 4, `CONTRIBUTING.md has ${blocks.length} bash blocks`);
  for (const block of blocks) {
    execFileSync('bash', ['-n', '-c', block], { encoding: 'utf8', stdio: 'pipe' });
    for (const line of block.split('\n')) {
      const code = line.replace(/(^|\s)#.*$/, '');
      assert.doesNotMatch(code, /(^|[\s@=])<[^>]+>/, `unquoted placeholder in CONTRIBUTING.md bash block: ${line}`);
    }
  }
  // COUNTERFACTUAL: unquoted angle-bracket placeholders fail bash -n.
  assert.throws(() => execFileSync('bash', ['-n', '-c', './starling git review @<your-handle>'], { stdio: 'pipe' }));
});

test('Claude imports the shared instructions and the focused Node checks point to real files', () => {
  assert.match(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), /^@AGENTS\.md\s*$/m);
  for (const page of ['AGENTS.md', 'CONTRIBUTING.md']) {
    const markdown = readFileSync(join(root, page), 'utf8');
    // Inspect paths only. Never execute a command copied from Markdown.
    const files = [...markdown.matchAll(/`node (?:--test )?([^`\n]+)`/g)]
      .flatMap(([, args]) => words(args)).filter(arg => arg.endsWith('.mjs'));
    assert.ok(files.length, `${page}: expected a focused Node check`);
    for (const file of files) {
      assert.ok(statSync(join(root, file), { throwIfNoEntry: false })?.isFile(), `${page}: missing ${file}`);
    }
  }
});
