// M1: `./starling finding` (evidence vs guess), `./starling who` (whom to ask, from what birds did),
// and discoveries that traveled. Each rule has a counterfactual that must fail it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatFinding, formatGraveyard, formatGraveyardEntry, formatRawMetricsLibrary, formatVettedLibrary, graveyardEntries, parseFinding, parseGraveyardEntry, traveledDiscoveries, vettedLibrary, whoKnows } from './findings.mjs';
import { distillBoardCards } from './visual-beats.mjs';
import { flightCommits } from '../git/flight.mjs';
import { renderSwarmMarkup, normalizeModel } from '../ui/swarm-ui.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let n = 0;
const ts = i => new Date(Date.UTC(2026, 11, 5, 12, 0, i)).toISOString();
const msg = (id, from, text, { thread = 'storage', to = ['lead'], intent = 'inform', replyTo } = {}) => ({
  id, type: 'message', instance: from, ts: ts(id),
  data: { from, text, thread, intent, delivered_to: to, mentions: to, sender_kind: 'instance', ...(replyTo ? { reply_to: String(replyTo) } : {}) },
});

// ---- (a) A finding without evidence is labelled GUESS ----
{
  const proven = formatFinding({ claim: 'persist() keeps IndexedDB in Safari 17', evidence: 'test/storage.spec.ts passes', doubt: 'plain tabs may still be evicted' });
  assert.equal(proven, 'FINDING: persist() keeps IndexedDB in Safari 17 [evidence: test/storage.spec.ts passes] [doubt: plain tabs may still be evicted]');
  assert.deepEqual(parseFinding(proven), { kind: 'finding', claim: 'persist() keeps IndexedDB in Safari 17', evidence: 'test/storage.spec.ts passes', doubt: 'plain tabs may still be evicted' });
  // Counterfactual: the same claim with no evidence, empty evidence or "none" is a GUESS.
  for (const evidence of ['', '   ', 'none', 'N/A', 'tbd']) {
    const posted = formatFinding({ claim: 'persist() keeps IndexedDB in Safari 17', evidence });
    assert.match(posted, /^GUESS: /, `evidence ${JSON.stringify(evidence)} must post a GUESS`);
    assert.equal(parseFinding(posted).kind, 'guess');
  }
  // A bird that types FINDING by hand without an evidence tag still gets a GUESS.
  assert.equal(parseFinding('FINDING: the queue drops edits').kind, 'guess');
  assert.equal(parseFinding('FINDING: the queue drops edits [evidence: ]').kind, 'guess');
  assert.equal(parseFinding('FINDING: the queue drops edits [evidence: none]').evidence, '');
  assert.equal(parseFinding('finding: lowercase is prose, not a post'), null);
  assert.equal(parseFinding('Findings: 3 bugs remain'), null, 'an objection in prose is not a shared finding');
  assert.throws(() => formatFinding({ claim: '  ', evidence: 'x' }), /needs a claim/);
  n++;
}

// The CLI posts exactly that text (dry run: nothing is sent).
{
  const run = (...args) => spawnSync(process.execPath, [join(ROOT, 'starling'), 'finding', '--dry-run', ...args], { encoding: 'utf8', cwd: ROOT, timeout: 20000 });
  const guess = run('--thread', 'storage', '--', 'persist() keeps IndexedDB');
  assert.equal(guess.status, 0, guess.stderr);
  assert.equal(JSON.parse(guess.stdout).posted, 'GUESS');
  assert.match(JSON.parse(guess.stdout).text, /^GUESS: persist\(\) keeps IndexedDB$/);
  const found = run('--thread', 'storage', '--evidence', 'test/storage.spec.ts', '--doubt', 'plain tabs', '--', 'persist() keeps IndexedDB');
  assert.equal(JSON.parse(found.stdout).posted, 'FINDING');
  assert.equal(JSON.parse(found.stdout).text, 'FINDING: persist() keeps IndexedDB [evidence: test/storage.spec.ts] [doubt: plain tabs]');
  assert.notEqual(run('--', 'no thread').status, 0, 'a finding needs the thread whose card it belongs on');
  n++;
}

// ---- A finding rides on its thread's card and never moves it ----
{
  const dispatch = msg(1, 'lead', '[task: Offline cache] [artifact: src/store/cache.ts] Keep the last 500 notes readable offline.', { thread: 'cache', to: ['tula'], intent: 'request' });
  const agents = [{ id: 's/lead', name: 'Lead', _rawName: 'lead', isLead: true }, { id: 's/tula', name: 'Tula', _rawName: 'tula' }, { id: 's/kavi', name: 'Kavi', _rawName: 'kavi' }];
  const idByHandle = new Map([['lead', 's/lead'], ['tula', 's/tula'], ['kavi', 's/kavi']]);
  const board = events => distillBoardCards({ events, agents, idByHandle, maxCards: 6 });
  const before = board([dispatch]);
  // Words like "fails" and "bug" inside a FINDING are evidence, not an objection to the card.
  const finding = msg(2, 'tula', formatFinding({ claim: 'Safari evicts the cache after 7 days, a real bug that fails offline', evidence: 'test/cache.spec.ts case 3 fails on main' }), { thread: 'cache', to: ['lead', 'kavi'] });
  const guess = msg(3, 'tula', formatFinding({ claim: 'the export fallback might be enough' }), { thread: 'cache', to: ['lead', 'kavi'] });
  const after = board([dispatch, finding, guess]);
  assert.equal(after.length, before.length, 'a finding creates no card');
  const card = after.find(c => c.thread === 'cache');
  assert.deepEqual([card.lane, card.badge ?? null, card.retiredAs ?? null], [before[0].lane, before[0].badge ?? null, before[0].retiredAs ?? null], 'the card does not move');
  assert.deepEqual(card.findings.map(f => [f.id, f.kind, f.by]), [[3, 'guess', 'tula'], [2, 'finding', 'tula']]);
  assert.equal(card.findings[1].evidence, 'test/cache.spec.ts case 3 fails on main');
  // Counterfactual: the assignee's same words as a plain note answer the request, and the card is
  // retired ("Answered · nothing left") while the work has not started. The GUESS label prevents that.
  const plain = msg(3, 'tula', 'The export fallback might be enough.', { thread: 'cache', to: ['lead', 'kavi'] });
  const moved = board([dispatch, plain]).find(c => c.thread === 'cache');
  assert.deepEqual([moved.lane, moved.retiredAs], ['cancelled', 'answered']);
  n++;
}

// ---- (c) Discoveries that traveled ----
{
  const found = msg(10, 'kavi', formatFinding({ claim: 'persist() keeps IndexedDB', evidence: 'test/storage.spec.ts' }));
  const guess = msg(11, 'remo', formatFinding({ claim: 'diff3 beats a CRDT here' }), { thread: 'conflicts' });
  const early = msg(9, 'tula', 'Does anyone know about #10 yet?');
  const self = msg(12, 'kavi', 'Following up on #10 and #storage myself.', { thread: 'sync' });
  const selfCommit = { sha: 'aaaaaaa1', by: 'kavi', at: ts(30), subject: 'S1 persist storage (#10)', body: '', files: ['src/store/persist.ts'] };
  // Counterfactual: a finding cited only by its own author (message or commit), or cited before it
  // existed, has not traveled.
  let d = traveledDiscoveries([early, found, guess, self], [selfCommit]);
  assert.deepEqual([d.findings, d.traveled, d.guesses, d.guessesTraveled], [1, 0, 1, 0]);
  // Another bird's later message citing the event id, a reply, or its own commit citing it all count.
  for (const [later, commits, how] of [
    [[msg(20, 'tula', "Cache now relies on kavi's finding #10.", { thread: 'cache' })], [], 'event id'],
    [[msg(20, 'tula', 'VERDICT: ACCEPT, using it.', { replyTo: 10 })], [], 'reply'],
    [[], [{ sha: 'bbbbbbb2', by: 'tula', at: ts(40), subject: 'C1 cache keeps notes', body: 'Uses persist() per #10.', files: ['src/store/cache.ts'], kind: 'commit' }], 'event id'],
  ]) {
    d = traveledDiscoveries([early, found, guess, self, ...later], [selfCommit, ...commits]);
    assert.equal(d.traveled, 1, how);
    const item = d.items.find(i => i.id === 10);
    assert.deepEqual(item.traveledTo, ['tula'], how);
    assert.ok(item.references.every(r => r.who === 'tula') && item.references.some(r => r.how === how), how);
  }
  // #100 is not #10, and a commit before the finding does not cite it.
  d = traveledDiscoveries([found, msg(20, 'tula', 'see #100', { thread: 'cache' })],
    [{ sha: 'c', by: 'tula', at: ts(5), subject: 'about #10', body: '', files: [] }]);
  assert.equal(d.traveled, 0);
  // A guess another bird builds on is counted, but as a guess.
  d = traveledDiscoveries([found, guess, msg(21, 'jori', 'Trying the idea in #11.', { thread: 'conflicts' })]);
  assert.deepEqual([d.traveled, d.guessesTraveled], [0, 1]);
  // lark #15217 counterfactuals: none of these is another bird building on #10.
  for (const [why, later, commits = [], leads = []] of [
    ['a bare #thread mention', [msg(20, 'tula', 'HANDOFF: cache done, built on #storage.', { thread: 'cache' })]],
    ['the work queue', [msg(20, 'starling-work', 'Help request: see #10', { thread: 'work-1' })]],
    ['the operator', [msg(20, 'operator', 'Nice, #10')]],
    ['an outside sender', [{ ...msg(20, 'someone', 'Read #10'), data: { ...msg(20, 'someone', 'Read #10').data, sender_kind: 'external' } }]],
    ['the swarm lead', [msg(20, 'mira', 'Routing #10 to @tula')], [], ['mira']],
    ['a default lead handle', [msg(20, 'claudelead', 'Assigning #10')]],
    ['a rejecting reply', [msg(20, 'tula', 'VERDICT: REJECT: #10 does not hold on iOS 17.2', { replyTo: 10 })]],
    ['an objection', [msg(20, 'tula', 'OBJECTION: #10 only tested an installed app', { thread: 'storage' })]],
    ['a tagged rejection', [msg(20, 'tula', '[phase: judge] REJECT #10, the test never ran')]],
    ['a revert commit', [], [{ sha: 'r', by: 'tula', at: ts(40), subject: 'Revert "S1 persist"', body: 'It broke #10.', files: [], kind: 'commit' }]],
  ]) {
    d = traveledDiscoveries([early, found, self, ...later], [selfCommit, ...commits], { leads });
    assert.equal(d.traveled, 0, why);
  }
  n++;
}

// ---- (b) Whom to ask: from what birds did, never titles; never a file a bird did not commit ----
{
  const events = [
    msg(1, 'kavi', 'Working on persistent storage now.'),
    msg(2, 'kavi', formatFinding({ claim: 'persist() keeps IndexedDB in Safari', evidence: 'test/storage.spec.ts' })),
    // A self-declared title and a file path in a message credit nothing.
    msg(3, 'remo', 'I am the storage expert on this team; I own src/store/persist.ts.', { thread: 'conflicts' }),
    msg(4, 'jori', 'VERDICT: ACCEPT - persist() holds after 8 days.', { thread: 'storage', replyTo: 2 }),
    msg(5, 'operator', 'storage please', { thread: 'storage' }),
  ];
  const commits = [
    { sha: '1111111aaaa', by: 'kavi', files: ['src/store/persist.ts'], kind: 'commit' },
    { sha: '2222222bbbb', by: 'tula', files: ['src/store/cache.ts'], kind: 'commit' },
  ];
  const rows = whoKnows({ events, commits, word: 'storage' });
  assert.deepEqual(rows.map(r => r.handle), ['kavi', 'jori'], 'remo claims a title but did no storage work');
  assert.deepEqual(rows[0].files.map(f => f.path), [], '"storage" is not in src/store/persist.ts');
  const persist = whoKnows({ events, commits, word: 'persist' });
  assert.deepEqual(persist.map(r => r.handle), ['kavi', 'jori']);
  assert.deepEqual(persist[0].files.map(f => [f.path, f.sha]), [['src/store/persist.ts', '1111111aa']]);
  // Counterfactual: credit follows the commit, not the words. remo named the file; tula committed elsewhere.
  for (const row of whoKnows({ events, commits })) {
    for (const f of row.files) assert.ok(commits.some(c => c.by === row.handle && c.files.includes(f.path)), `@${row.handle} credited for ${f.path}`);
  }
  assert.equal(whoKnows({ events, commits }).find(r => r.handle === 'remo')?.files.length ?? 0, 0);
  assert.ok(!whoKnows({ events, commits }).some(r => r.handle === 'operator'), 'the operator is not a bird');
  assert.deepEqual(whoKnows({ events, commits, word: 'stall' }), [], 'a word starts a word: "stall" is not in "install"');
  n++;
}

// git flight attribution in a real repository: who committed what.
{
  const root = mkdtempSync(join(tmpdir(), 'starling-who-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'A Person');
    git('config', 'user.email', 'person@example.test');
    const commit = (file, message, extra = []) => {
      writeFileSync(join(root, file), `${file}\n${Math.random()}\n`);
      git('add', '--', file);
      git('commit', '-q', '-m', message, ...extra);
    };
    commit('README.md', 'baseline');
    // kavi commits in its own tree, as a person's git identity (Claude Code birds commit directly).
    git('checkout', '-q', '-b', 'bird/kavi');
    commit('persist.ts', 'S1 persist');
    git('checkout', '-q', 'main');
    // A person's commit that names kavi credits nobody.
    commit('notes.md', 'notes for @kavi', ['-m', 'Co-Authored-By: kavi <kavi@starling.local>']);
    git('merge', '-q', '--no-ff', '-m', 'merge bird/kavi: 1 commit(s) from @kavi', 'bird/kavi');
    // tula: a steward commit for a sandboxed bird, then main (with kavi's file) merged into its branch.
    git('checkout', '-q', '-b', 'bird/tula');
    commit('cache.ts', 'C1 cache\n\nCommitted-for: @tula by the flight steward (request x)', ['--author', 'tula (Codex) <tula@starling.local>']);
    git('checkout', '-q', 'main');
    commit('later.md', 'later main work');
    // kavi keeps working (not merged yet); tula pulls main and kavi's unmerged branch into its own.
    git('checkout', '-q', 'bird/kavi');
    commit('kavi2.ts', 'S2 more persist');
    git('checkout', '-q', 'bird/tula');
    git('merge', '-q', '--no-ff', '-m', "Merge branch 'main' into bird/tula", 'main');
    git('merge', '-q', '--no-ff', '-m', "Merge branch 'bird/kavi' into bird/tula", 'bird/kavi');
    git('checkout', '-q', 'main');
    // A retrospective reviewer's tree is not a bird.
    git('checkout', '-q', '-b', 'bird/retro-x-123');
    commit('retro.md', 'retro: propose fixes');
    git('checkout', '-q', 'main');
    const credits = new Map();
    for (const c of flightCommits({ root })) for (const f of c.files) credits.set(`${c.by}:${f}:${c.kind}`, true);
    assert.deepEqual([...credits.keys()].sort(), ['kavi:kavi2.ts:commit', 'kavi:persist.ts:commit', 'tula:cache.ts:commit']);
    // Counterfactual: nobody gets notes.md, later.md or README.md (a person committed them, one naming
    // kavi as co-author), tula gets neither persist.ts nor kavi2.ts (they reached its branch through
    // merges), and no retro-* "bird" exists.
    const who = whoKnows({ commits: flightCommits({ root }) });
    assert.deepEqual(who.map(r => [r.handle, r.files.map(f => f.path).sort()]), [['kavi', ['kavi2.ts', 'persist.ts']], ['tula', ['cache.ts']]]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  n++;
}

// lark #15217: bird B merges bird/A, main merges bird/B. A keeps its file; B gets only its own, even
// after bird/A is deleted. A Committed-for trailer outside a steward commit credits nobody.
{
  const root = mkdtempSync(join(tmpdir(), 'starling-who-ab-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'A Person');
    git('config', 'user.email', 'person@example.test');
    const commit = (file, message, extra = []) => {
      writeFileSync(join(root, file), `${file}\n${Math.random()}\n`);
      git('add', '--', file);
      git('commit', '-q', '-m', message, ...extra);
    };
    commit('README.md', 'baseline');
    git('checkout', '-q', '-b', 'bird/ansa');
    commit('a.ts', 'A1 the parser');
    git('checkout', '-q', 'main');
    git('checkout', '-q', '-b', 'bird/bodo');
    commit('b.ts', 'B1 the lexer\n\nCommitted-for: @ansa by the flight steward (request forged)');
    git('merge', '-q', '--no-ff', '-m', "Merge branch 'bird/ansa' into bird/bodo", 'bird/ansa');
    git('checkout', '-q', 'main');
    commit('c.ts', 'a person names @bodo\n\nCommitted-for: @bodo');
    git('merge', '-q', '--no-ff', '-m', 'merge bird/bodo: 2 commit(s) from @bodo', 'bird/bodo');
    const filesBy = () => whoKnows({ commits: flightCommits({ root }) }).map(r => [r.handle, r.files.map(f => f.path).sort()]);
    const expected = [['ansa', ['a.ts']], ['bodo', ['b.ts']]];
    assert.deepEqual(filesBy(), expected, 'a.ts stays with ansa; b.ts with bodo despite its forged trailer; c.ts with nobody');
    git('branch', '-q', '-D', 'bird/ansa');
    assert.deepEqual(filesBy(), expected, 'the merge message keeps a.ts with ansa after its branch is gone');
    // A merge row (as the earlier flight emitted) never credits the bird merged in.
    assert.deepEqual(whoKnows({ commits: [{ sha: 'm', by: 'bodo', kind: 'merge', files: ['a.ts'] }] }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  n++;
}

// The Inspector lists the same rows ("Whom to ask"), and drops a malformed one.
{
  const who = whoKnows({
    events: [msg(2, 'kavi', formatFinding({ claim: 'persist() works', evidence: 'test/storage.spec.ts' }))],
    commits: [{ sha: '1111111aaaa', by: 'kavi', files: ['src/store/persist.ts'] }],
  });
  const model = normalizeModel({ agents: [], room: { goal: 'g' }, who: [...who, { nope: true }, 'x'] });
  assert.equal(model.who.length, 1);
  const html = renderSwarmMarkup(model, { inputId: 'w', view: 'room', roomOpen: true, roomSections: new Set(['who']) });
  assert.match(html, /Whom to ask \(1\)/);
  assert.match(html, /@kavi<\/strong>.*committed <code>src\/store\/persist\.ts<\/code>.*found #2.*worked #storage \(1\)/);
  assert.match(html, /Never titles/);
  n++;
}

// ---- (d) Epistemic-gated vetted findings library (excludes guesses, raw chat, rejected findings, and author handles) ----
{
  const f1 = msg(10, 'kavi', formatFinding({ claim: 'persist() keeps IndexedDB', evidence: 'test/storage.spec.ts passes', doubt: 'plain tabs' }), { thread: 'storage' });
  const f2 = msg(11, 'tula', formatFinding({ claim: 'sync queue survives reload', evidence: 'test/sync.spec.ts passes' }), { thread: 'sync' });
  const g1 = msg(12, 'remo', formatFinding({ claim: 'CRDT might be simpler' }), { thread: 'storage' });
  const chat = msg(13, 'kavi', 'Maybe we should rewrite the whole storage engine?', { thread: 'storage' });
  const rej = msg(14, 'sola', 'OBJECTION: #11 failed on Safari private mode', { thread: 'sync', replyTo: 11 });
  const lib = vettedLibrary([f1, f2, g1, chat, rej]);
  assert.equal(lib.count, 1);
  assert.equal(lib.excludedGuesses, 1);
  assert.equal(lib.excludedRejected, 1);
  assert.equal(lib.items[0].id, 10);
  assert.equal('by' in lib.items[0], false, 'author handle is stripped to avoid herding bias');
  const formatted = formatVettedLibrary(lib);
  assert.match(formatted, /1 evidence-backed finding/);
  assert.match(formatted, /#10 \[thread: storage\] Claim: persist\(\) keeps IndexedDB \| Evidence: test\/storage\.spec\.ts passes \| Doubt: plain tabs/);
  assert.doesNotMatch(formatted, /kavi|CRDT|rewrite|sync queue/);
  const cliOut = spawnSync(process.execPath, [join(ROOT, 'starling'), 'finding', '--library', '--json'], { encoding: 'utf8', cwd: ROOT, timeout: 20000 });
  assert.equal(cliOut.status, 0, cliOut.stderr);
  assert.ok(Array.isArray(JSON.parse(cliOut.stdout).items));
  n++;
}

// ---- (e) Persistent Graveyard & negative-belief stripping (Starling v0.5.0) ----
{
  const g1 = msg(20, 'builder-2', formatGraveyardEntry({ idea: 'Binary mux tree for D=4', reason: '2150 cycles unpolished', score: 2150, seedId: 's-1', artifact: 'mux.py' }), { thread: 'opt' });
  const g2 = msg(21, 'builder-3', formatGraveyardEntry({ idea: 'Scalar ALU hash offload', reason: '2200 cycles', score: 2200 }), { thread: 'opt' });
  const res = msg(22, 'grave-digger', 'GRAVEYARD_RESURRECTED: #20 combined with pipelining', { thread: 'opt' });
  assert.equal(parseGraveyardEntry(g1.data.text).idea, 'Binary mux tree for D=4');
  const open = graveyardEntries([g1, g2, res], { thread: 'opt' });
  assert.equal(open.count, 1);
  assert.equal(open.items[0].id, 21);
  assert.equal(open.resurrectedCount, 1);
  assert.match(formatGraveyard(open), /#21 Idea: Scalar ALU hash offload/);

  const fPos = msg(23, 'b1', formatFinding({ claim: 'Vectorized hash cuts valu ops to 12', evidence: '1995 cycles' }), { thread: 'opt' });
  const fNeg = msg(24, 'b2', formatFinding({ claim: 'D>=4 select exceeds gather and does not work', evidence: '2100 cycles naive' }), { thread: 'opt' });
  const rawLib = formatRawMetricsLibrary(vettedLibrary([fPos, fNeg]));
  assert.match(rawLib, /#23 Evidence: 1995 cycles/);
  assert.doesNotMatch(rawLib, /#24/);
  n++;
}

console.log(`FINDINGS_OK (${n} groups)`);
