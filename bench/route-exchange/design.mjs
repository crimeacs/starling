// Generate schedules once, before exposing workers to any instances or results.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { propose, providers } from '../../bridge/recovery-worker.mjs';
const roles = {
  solo: 'Design all four complementary lanes together. This portfolio must be highly competitive both as one serial solver using the best solution after every lane and with simultaneous rounds. Feel free to diversify as you judge best.',
  A: 'Design one competitive lane focusing on intensification and savings-based grouping.',
  B: 'Design one competitive lane focusing on breaking up expensive or badly grouped routes.',
  C: 'Design one competitive lane focusing on geometric or contiguous removals and diversification.',
  D: 'Design one competitive lane as a wildcard. Invent a complementary strategy to a conservative savings solver.',
};
const [dir,key] = process.argv.slice(2);
if (!dir || !Object.hasOwn(roles,key)) throw new Error('Provide destination and solo|A|B|C|D');
const cwd = resolve(dir,key);
const path = join(cwd, 'design.json');
if (existsSync(path)) throw new Error('Use a new destination');
mkdirSync(cwd, { recursive:true, mode:0o700 });
const prompt = [
  'Design a search strategy for the capacitated vehicle routing problem. Aim for minimum total rounded Euclidean distance with unlimited trucks. Each customer served exactly once, each route starts and ends at one central or off-center depot. Hidden varied instances around 200-300 nodes with short and long routes.',
  'The shared engine has four lanes and three rounds. Each lane runs 32 iterated local search proposals per round, with local optimization including relocate, swap and 2-opt after ruin and recreate. A route set partitioner periodically tries to combine whole vehicle routes into cheaper solutions. The next round can build on a validated incumbent. More restarts within a round means less time refining that incumbent.',
  roles[key],
  'For EACH lane supply three numeric arrays, one per round. Each array must have precisely these seven numbers in this order:',
  'initialization 0=savings 1=angular sweep 2=regret insertion 3=nearest, destroy 0=random 1=geographic neighborhood 2=costly 3=whole routes 4=contiguous string, fraction removed 0.05 to 0.45, reinsertion regret integer 1 to 3, relative insertion noise 0 to 0.30, relative acceptance temperature 0 to 0.08, restarts integer 1 to 8. Strict ranges inclusive.',
  'Use no tools or outside sources. Return raw JSON only. Object with "lanes" containing ' + (key === 'solo' ? 'four' : 'one') + ' lane arrays, each a list of three arrays of seven numbers, and "idea" a concise explanation under 70 words. No code.',
].join('\n');
const provider = ['C','D'].includes(key) ? 'claude' : 'codex';
const start = Date.now();
const { text, costUsd, tokens } = await propose({provider, prompt, cwd, timeoutMs:180000});
const data = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*\n([\s\S]*?)\n\x60{3}$/, '$1'));
const ranges = [[0,3],[0,4],[.05,.45],[1,3],[0,.30],[0,.08],[1,8]];
if (!Array.isArray(data.lanes) || data.lanes.length !== (key==='solo'?4:1) ||
    data.lanes.some(lane => !Array.isArray(lane) || lane.length!==3 || lane.some(row =>
      !Array.isArray(row) || row.length!==7 || row.some((v,i) =>
        !Number.isFinite(v) || v<ranges[i][0] || v>ranges[i][1] || ([0,1,3,6].includes(i)&&!Number.isInteger(v)))))) {
  throw new Error('Invalid design');
}
const hash = s => createHash('sha256').update(s).digest('hex');
const record = { key, model:providers[provider], lanes:data.lanes, idea:data.idea, tokens, costUsd,
  elapsedMs: Date.now()-start, promptSha256:hash(prompt), responseSha256:hash(text) };
writeFileSync(path,JSON.stringify(record,null,2)+'\n',{flag:'wx'});
console.log(key, record.elapsedMs, tokens.output);
