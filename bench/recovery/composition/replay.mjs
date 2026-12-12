// With a private RUN, pass actual source through production recovery. In public mode
// substitute its SHA-256 as the file content. Both modes look up identical test results.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { recover } from '../../../bridge/recovery.mjs';

const here = import.meta.dirname;
const read = file => JSON.parse(readFileSync(file));
const hash = data => createHash('sha256').update(data).digest('hex');
const protocol = hash(readFileSync(join(here, 'PROTOCOL.md')));
assert.equal(protocol, 'b693ce6faa83a2b8d444b8ae06992b5aa847ee4e23a4ca1b95f84353f1e44854');
const cohort = read(join(here, '../cohort.json'));
const original = read(join(here, '../results.json')).tasks;
const ledger = read(join(here, 'ledger.json'));
const run = process.argv[2] && resolve(process.argv[2]);
const packet = run && read(join(run, 'packet.json'));
const arms = ['baseline', 'fresh', 'switch', 'continue'];
const errors = [];
const range = n => Array.from({length: n}, (_, i) => i);
function failures(score, n, id, arm, phase) {
  if (score.error) {
    assert(['wall', 'killed'].includes(score.error));
    errors.push({id, arm, phase, error: score.error});
    return range(n);
  }
  const bad = score.failed;
  assert(bad.every((j, k) => Number.isInteger(j) && j >= 0 && j < n && (!k || bad[k - 1] < j)));
  return bad;
}

assert.equal(cohort.length, 50);
assert.equal(ledger.length, 50);
const rows = cohort.map((row, i) => {
  const { id, base_tests: base, extra_tests: extra } = row;
  const { block } = original[i];
  assert.deepEqual([original[i].id, ledger[i].id, block], [id, id, i % 2]);
  assert.equal(original[i].baseline.sha256, row.sha256);
  const full = range(base + extra);
  const visible = full.filter(j => j < base || ((j - base) % 4 === 0 && j - base < 4 * 192));
  const reserved = full.filter(j => !visible.includes(j));
  assert(reserved.length);
  const ids = visible.map(j => j < base ? 'base/' + j : 'extra/' + (j - base));
  const name = id + '.py';
  const grades = {}, scores = {}, source = {}, hashes = {};
  const baseline = new Set([...row.failed_base, ...row.failed_extra.map(j => j + base)]);
  assert(baseline.size);
  for (const arm of arms) {
    const sha = hashes[arm] = original[i][arm].sha256;
    assert.match(sha, /^[a-f0-9]{64}$/);
    source[arm] = !run ? sha : arm === 'baseline' ? packet[i].code : readFileSync(join(run, arm, name), 'utf8');
    if (run) assert.equal(hash(source[arm]), sha);
    const initial = sha === row.sha256;
    const score = ledger[i].scores[sha];
    const bad = initial ? baseline : new Set(failures(score.full, full.length, id, arm, 'full'));
    grades[sha] = initial ? range(visible.length).filter(k => baseline.has(visible[k])) :
      failures(score.visible, visible.length, id, arm, 'visible');
    scores[sha] = { full: bad, visible: new Set(grades[sha].map(k => visible[k])) };
  }
  return { id, name, block, source, hashes, full, visible, reserved, scores, baseline, checks: {name, ids, grades} };
});

function summarize(selected) {
  const result = {};
  for (const split of ['full', 'reserved', 'visible']) {
    const stats = { solved: 0, byBlock: [0, 0], passed: 0, total: 0, regressions: 0, unsolved: [] };
    for (const row of rows) {
      const bad = row.scores[selected[row.id]][split === 'visible' ? 'visible' : 'full'];
      const cases = row[split];
      const failures = cases.filter(j => bad.has(j));
      stats.total += cases.length;
      stats.passed += cases.length - failures.length;
      stats.regressions += failures.filter(j => !row.baseline.has(j)).length;
      if (failures.length) stats.unsolved.push(row.id);
      else {
        stats.solved++;
        stats.byBlock[row.block]++;
      }
    }
    result[split] = stats;
  }
  return result;
}

async function replay(order, salvageFiles) {
  const selected = {}, attempts = [];
  for (const block of [0, 1]) {
    const group = rows.filter(r => r.block === block);
    const folder = mkdtempSync(join(tmpdir(), 'starling-replay-'));
    try {
      const plan = join(folder, 'plan.json');
      const verify = [process.execPath, join(here, 'verify.mjs'), run ? 'source' : 'hash'];
      writeFileSync(plan, JSON.stringify({ files: group.map(r => r.name), spec: 'spec.txt',
        verify, attempts: order.length, first: order[0] === 'switch' ? 'claude' : 'codex', salvageFiles }));
      writeFileSync(join(folder, 'visible.json'), JSON.stringify(group.map(r => r.checks)));
      writeFileSync(join(folder, 'spec.txt'), 'Replay the frozen repairs in order.');
      for (const r of group) writeFileSync(join(folder, r.name), r.source.baseline);
      let next = 0;
      // Supply the archived whole proposals in fixed order regardless of provider routing.
      const worker = async () => {
        const arm = order[next++];
        return { text: JSON.stringify({ replacements: group.map((r, index) => ({index, content: r.source[arm]})) }) };
      };
      const report = await recover(plan, {runtime: folder, worker});
      assert(report.solved || report.attempts.length === order.length);
      attempts.push(report.attempts.map(({status, salvage}, k) => {
        assert(['regressed', 'stalled', 'improved', 'solved'].includes(status), status);
        if (salvage) assert(['improved', 'solved'].includes(salvage.status));
        return {arm: order[k], status, salvage: salvage && {status: salvage.status, files: salvage.files}};
      }));
      let passed = 0;
      for (const r of group) {
        const content = readFileSync(join(report.best, r.name), 'utf8');
        const sha = selected[r.id] = run ? hash(content) : content;
        assert([r.hashes.baseline, ...order.slice(0, next).map(arm => r.hashes[arm])].includes(sha));
        passed += r.visible.length - r.scores[sha].visible.size;
      }
      assert.equal(report.passed, passed);
    } finally {
      rmSync(folder, {recursive: true, force: true});
    }
  }
  const stats = summarize(selected);
  assert.equal(stats.visible.regressions, 0);
  return { ...stats, attempts, selected };
}

const result = {protocol, ledger: hash(readFileSync(join(here, 'ledger.json'))), errors, individual: {}, gates: {}};
for (const arm of arms) result.individual[arm] = summarize(Object.fromEntries(rows.map(r => [r.id, r.hashes[arm]])));
for (const order of [['fresh', 'switch'], ['switch', 'fresh'], ['fresh', 'continue']]) {
  result.gates[order.join('-')] = {whole: await replay(order, false), salvage: await replay(order, true)};
}
// Post hoc diagnostics only. The prior trial's SHA-matched exact-solve flags
// isolate changes due to fresh grading. The simple selectors compare file by
// file and assume there are no cross-file dependencies in this corpus.
function previous(selected) {
  return original.filter(task => arms.some(arm => selected[task.id] === task[arm].sha256 &&
    task[arm].status === 'solved')).length;
}
const prior = {};
for (const [order, gates] of Object.entries(result.gates)) prior[order] = previous(gates.salvage.selected);
const diagnostics = { originalFullSolvesOfSalvagedFiles: prior };
for (const mode of ['mostVisiblePasses', 'allowEqualCoverage']) {
  const chosen = {};
  for (const row of rows) {
    const {fresh, switch: claude, baseline} = row.hashes;
    const failed = sha => row.scores[sha].visible;
    // Stable tie priority is fresh, then Claude, then the original source.
    const choices = [fresh, claude, baseline].filter(sha => mode === 'mostVisiblePasses' ||
      [...failed(sha)].every(j => row.baseline.has(j)));
    chosen[row.id] = choices.sort((a,b) => failed(a).size - failed(b).size)[0];
  }
  diagnostics[mode] = { ...summarize(chosen), originalFullSolves: previous(chosen), selected: chosen };
}
result.postHoc = diagnostics;
console.log(JSON.stringify(result, null, 2));
