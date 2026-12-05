// lana #9886: a bird spawned with --worktree runs in "<checkout>/.worktrees/<handle>". Its untagged
// roster row joins the swarm of <checkout>; it never founds a swarm named after its worktree.
// Run: node bridge/worktree-partition.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerCheckout, partitionSwarmSessions } from './multi-swarm.mjs';
import { ownerCheckout as flightOwnerCheckout } from '../git/flight.mjs';

// The bridge's copy of the rule agrees with git/flight.mjs on every shape.
for (const dir of ['/a/starling/.worktrees/nova', '/a/starling/.worktrees/nova/src/x', '/a/starling', '/a/.worktrees',
  '/a/.worktrees/', 'C:\\a\\.worktrees\\nova', '/a/b.worktrees/nova', '/a/.worktrees/x/.worktrees/y', '', null]) {
  assert.equal(ownerCheckout(dir), flightOwnerCheckout(dir), `same owner for ${dir}`);
}

const root = mkdtempSync(join(tmpdir(), 'worktree-part-'));
const runtime = join(root, 'runtime');
mkdirSync(runtime);
const prev = process.env.STARLING_SWARM_ENDS_FILE;
delete process.env.STARLING_SWARM_ENDS_FILE;
try {
  const proj = join(root, 'proj');
  const part = roster => partitionSwarmSessions({ rootDir: root, runtimeDir: runtime, roster, sessions: {}, events: [] }).descriptors;
  const member = (descs, handle) => descs.find(d => (d.roster || []).some(r => (r.base_name || r.name) === handle))?.id;
  const rows = [
    { name: 'kiri', base_name: 'kiri', directory: proj },
    { name: 'nova', base_name: 'nova', directory: join(proj, '.worktrees', 'nova') },
    { name: 'vela', base_name: 'vela', directory: join(proj, '.worktrees', 'vela', 'src', 'deep') },
    { name: 'zed', base_name: 'zed', directory: join(root, '.worktrees', 'zed') },
  ];
  const descs = part(rows);
  assert.deepEqual(descs.map(d => d.id).sort(), ['proj', 'starling'], 'no swarm named "nova", "vela", "deep" or "zed"');
  assert.equal(member(descs, 'nova'), 'proj', 'a worktree bird joins its checkout\'s swarm');
  assert.equal(member(descs, 'vela'), 'proj', 'a path inside the worktree too');
  assert.equal(member(descs, 'kiri'), 'proj', 'control: the checkout\'s own bird');
  assert.notEqual(member(descs, 'zed'), 'zed', 'a worktree of the Starling root stays with the root');
  assert.equal(descs.find(d => d.id === 'proj').directory, proj, 'the swarm\'s directory is the checkout');
  // Control: a tagged row keeps its tag even from a worktree.
  const tagged = part([{ name: 'orbit-sora', base_name: 'sora', tag: 'orbit', directory: join(proj, '.worktrees', 'sora') }]);
  assert.equal(member(tagged, 'sora'), 'orbit');
} finally {
  if (prev !== undefined) process.env.STARLING_SWARM_ENDS_FILE = prev;
  rmSync(root, { recursive: true, force: true });
}
console.log('WORKTREE_PARTITION_OK');
