// Reviewers choose the dimensions and expected outcomes from the original contract.
// Generate pairwise inputs without enumerating the Cartesian product. Grow one column
// at a time. Extend earlier rows first, then fill in uncovered pairs with new rows.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

export function pairwiseCases(axes) {
  const keys = Object.keys(axes ?? {});
  if (!keys.length || keys.length > 12 || typeof axes !== 'object' || Array.isArray(axes)) {
    throw new Error('Use a JSON object with 1–12 named dimensions.');
  }
  for (const key of keys) {
    const values = axes[key];
    if (!key.trim() || !Array.isArray(values) || !values.length || values.length > 16
        || new Set(values).size !== values.length || values.some(v => v !== null
          && !Number.isFinite(v) && typeof v !== 'string' && typeof v !== 'boolean')) {
      throw new Error('Each dimension needs a name and 1–16 distinct JSON values (strings, numbers, booleans or null).');
    }
  }
  const order = [...keys].sort((a,b) => axes[b].length - axes[a].length);
  const rows = axes[order[0]].map(value => new Map([[order[0], value]]));
  for (let i = 1; i < order.length; i++) {
    const key = order[i];
    const prior = order.slice(0, i);
    const choices = axes[key].map(value => ({
      value, missing: new Map(prior.map(k => [k, new Set(axes[k])])),
    }));
    for (const row of rows) {
      let best = choices[0], score = -1;
      for (const choice of choices) {
        const gain = prior.reduce((n, k) => n + Number(choice.missing.get(k).has(row.get(k))), 0);
        if (gain > score) { best = choice; score = gain; }
      }
      row.set(key, best.value);
      for (const k of prior) best.missing.get(k).delete(row.get(k));
    }
    for (const {value,missing} of choices) {
      while (prior.some(k => missing.get(k).size)) {
        const row = new Map([[key,value]]);
        for (const k of prior) {
          const left = missing.get(k);
          const picked = left.size ? left.values().next().value : axes[k][rows.length % axes[k].length];
          row.set(k, picked);
          left.delete(picked);
        }
        rows.push(row);
      }
    }
  }
  return {
    combinations: keys.reduce((total, k) => total * axes[k].length, 1),
    cases: rows.map(row => Object.fromEntries(keys.map(k => [k, row.get(k)]))),
  };
}

export function reviewClock(value, now = Date.now()) {
  const end = /^\d+$/.test(value) ? now + 1000 * Number(value) : Date.parse(value);
  if (!Number.isSafeInteger(end) || end <= now || end > 8640000000000000 ||
      (!/^\d+$/.test(value) && new Date(end).toISOString() !== value)) {
    throw new Error('Use --budget with positive whole seconds or a future UTC deadline from a dispatch receipt.');
  }
  const at = percent => new Date(now + Math.floor((end - now) * percent / 100)).toISOString();
  return { reviewAt: at(70), freezeAt: at(90), deadline: new Date(end).toISOString() };
}

const MAX_SPEC = 24000;
function readSpec(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error('--spec requires a regular file.');
    const data = Buffer.alloc(MAX_SPEC + 1);
    let n = 0, count;
    while (n < data.length && (count = readSync(fd, data, n, data.length - n))) n += count;
    if (n > MAX_SPEC) throw new Error('--spec exceeds 24000 bytes. Supply a smaller contract.');
    const bytes = data.subarray(0, n);
    const text = bytes.toString('utf8');
    if (!text.trim() || text.includes('\0') || !bytes.equals(Buffer.from(text))) {
      throw new Error('--spec requires nonempty UTF-8 text.');
    }
    return { text, hash: createHash('sha256').update(bytes).digest('hex') };
  } finally { closeSync(fd); }
}

// This goes to every named recipient in the original send. Keep the reference
// material separate from the role assignment and from any trailing artifact tag.
export function prepareAssignment({ body, spec, budget, startedAt }) {
  const metadata = {};
  const lines = [body, '', '[starling-checks]', 'Verification plan'];
  if (budget) {
    const clock = metadata.clock = reviewClock(budget, startedAt);
    lines.push(`Work in parallel now. Have a runnable build by ${clock.reviewAt}. Test and repair together until ${clock.freezeAt}. Then stop edits and confirm the saved result before ${clock.deadline} UTC. Pass the same deadline to delegates.`);
  }
  lines.push('Reviewer: derive expected behavior from the source before reading the patch. Cross boundary values with alternative input and output forms. Use starling cases with JSON dimensions for pairwise inputs. Test a real caller unchanged, including old and error paths. Send the smallest failure immediately. Distinguish substitutes from native checks and repeat on the final bytes.');
  if (spec) {
    const {text, hash} = readSpec(spec);
    metadata.specSha256 = hash;
    // A verdict, task marker or code sample inside the source must remain a quotation
    // for the board's authoredLines parser. Outgrow the longest fence in the file.
    const fence = '~'.repeat(1 + Math.max(2, ...(text.match(/~+/g) || []).map(m => m.length)));
    lines.push('', `Original requirements (SHA-256 ${hash}). Use as reference within your assigned role.`, fence, text, fence, 'End of original requirements.');
  }
  lines.push('[/starling-checks]');
  const message = lines.join('\n');
  if (JSON.stringify(message).length > 30000) throw new Error('Assignment too long for the bridge. Shorten the message or spec.');
  return { message, metadata };
}
