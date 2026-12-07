import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execHcomFastSync, initFastSqliteTailer, readSqliteEventsFromPathSync } from '../bridge/hcom-fast.mjs';
import { sendWithLeadInbox, upsertSwarmSession } from '../bridge/multi-swarm.mjs';

// Use a private hcom database. Unregistered recipients must still fail, and
// recovery must write exactly one original reply to a recorded lead.
{
  const runtime = mkdtempSync(join(tmpdir(), 'starling-lead-inbox-'));
  try {
    const env = { PATH: process.env.PATH, HCOM_DIR: join(runtime, 'hcom-state') };
    const hcom = args => execHcomFastSync(args, { env, input: '', stdio: 'pipe' });
    upsertSwarmSession(runtime, { id: 'film', lead: { handle: 'filmlead' } });
    hcom(['start', '--as', 'labe', '--name', 'labe']);
    const parent = JSON.parse(hcom([
      'send', '--from', 'fixture-operator', '--intent', 'request', '--thread', 'starling-fix',
      '--json', '@labe', '--', 'Check the lead inbox.',
    ]));
    const reply = ['send', '--name', 'labe', '--intent', 'inform', '--reply-to', String(parent.event_id),
      '--thread', 'starling-fix', '--json'];
    const direct = [...reply, '@filmlead', '--', 'Inbox recovery check.'];
    assert.throws(() => hcom(direct), err => /No active agent for @filmlead\b/.test(err.stderr));
    await assert.rejects(sendWithLeadInbox(runtime, [...reply, '@filmlead', '@unregistered', '--', 'Undeliverable.'], { env }),
      err => /No active agent for @filmlead, @unregistered\b/.test(err.stderr));
    const { stdout } = await sendWithLeadInbox(runtime, direct, { env });
    const receipt = JSON.parse(stdout);
    assert.deepEqual(receipt.delivered_to, ['filmlead']);
    await initFastSqliteTailer();
    const journal = readSqliteEventsFromPathSync(join(env.HCOM_DIR, 'hcom.db'));
    assert.equal(journal.status, 'ok');
    const messages = journal.events.filter(event => event.type === 'message');
    assert.deepEqual(messages.map(event => event.id), [parent.event_id, receipt.event_id]);
    const { data: delivered } = messages.at(-1);
    assert.deepEqual([delivered.from, delivered.delivered_to, delivered.thread, delivered.reply_to_local, delivered.text],
      ['labe', ['filmlead'], 'starling-fix', parent.event_id, 'Inbox recovery check.']);
  } finally {
    rmSync(runtime, { recursive: true, force: true });
  }
  console.log('LEAD_INBOX_RECOVERY_OK');
}

// A registered Antigravity peer (antigravity-sessions.json) is re-claimed like a recorded lead.
{
  const { writeFileSync } = await import('node:fs');
  const runtime = mkdtempSync(join(tmpdir(), 'starling-agy-inbox-'));
  try {
    const env = { PATH: process.env.PATH, HCOM_DIR: join(runtime, 'hcom-state') };
    const hcom = args => execHcomFastSync(args, { env, input: '', stdio: 'pipe' });
    writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({ filmjudge: { conversationId: 'x' } }));
    hcom(['start', '--as', 'lead', '--name', 'lead']);
    const args = ['send', '--name', 'lead', '--intent', 'request', '--thread', 'film-cut', '--json', '@filmjudge', '--', 'Judge this.'];
    assert.throws(() => hcom(args), err => /No active agent for @filmjudge\b/.test(err.stderr));
    const { stdout } = await sendWithLeadInbox(runtime, args, { env });
    assert.deepEqual(JSON.parse(stdout).delivered_to, ['filmjudge']);
  } finally {
    rmSync(runtime, { recursive: true, force: true });
  }
  console.log('AGY_PEER_INBOX_RECOVERY_OK');
}

// A bird of a swarm with its own folder (lead #41521: "Refusing to reclaim 'plover': latest identity used
// directory '…/work/release' but current session is '…/starling'"). `./starling spawn antigravity --swarm x`
// makes the bird's hcom name from the swarm's folder; hcom lets a name be claimed again only from the folder
// that made it; Starling claimed it from its own. The claim goes to the folder hcom names.
{
  const { mkdirSync, realpathSync, writeFileSync } = await import('node:fs');
  const { claimInboxAsync, reclaimFolder } = await import('../bridge/multi-swarm.mjs');
  const { execHcomFastAsync } = await import('../bridge/hcom-fast.mjs');
  const runtime = realpathSync(mkdtempSync(join(tmpdir(), 'starling-agy-folder-')));
  try {
    const env = { PATH: process.env.PATH, HCOM_DIR: join(runtime, 'hcom-state') };
    const room = join(runtime, 'room');
    mkdirSync(room);
    const hcom = (args, cwd = runtime) => execHcomFastSync(args, { env, input: '', stdio: 'pipe', cwd });
    writeFileSync(join(runtime, 'antigravity-sessions.json'), JSON.stringify({ plover: { conversationId: 'x' }, gone: { conversationId: 'y' } }));
    hcom(['start', '--as', 'lead', '--name', 'lead']);
    // The spawn, from the swarm's folder; then the name lapses (stopped here: the same state, without the wait).
    hcom(['start', '--as', 'plover'], room);
    hcom(['stop', 'plover', '--name', 'lead']);
    const args = ['send', '--name', 'lead', '--intent', 'request', '--thread', 'release-readme', '--json', '@plover', '--', 'Read the guide.'];
    assert.throws(() => hcom(args), err => /No active agent for @plover\b/.test(err.stderr));
    // hcom's refusal, as it is: this is what the lead was shown.
    let refusal = null;
    try { hcom(['start', '--as', 'plover']); } catch (err) { refusal = err; }
    assert.match(String(refusal?.stderr), /^Error: Refusing to reclaim 'plover': latest identity used directory '/m);
    assert.equal(reclaimFolder(refusal), room, 'the folder hcom names');
    assert.equal(reclaimFolder(new Error('No active agent for @plover')), null);
    const says = folder => `Error: Refusing to reclaim 'x': latest identity used directory '${folder}' but current session is '/y'`;
    assert.equal(reclaimFolder({ stderr: says(join(runtime, 'no-such-folder')) }), null, 'a folder that is not there');
    assert.equal(reclaimFolder({ stderr: says(join(runtime, 'antigravity-sessions.json')) }), null, 'a file is not a folder');
    // hcom's line is found wherever the failed command carries it: a non-blocking call puts it in the message too.
    assert.equal(reclaimFolder({ stdout: says(room) }), room, 'on stdout');
    assert.equal(reclaimFolder(new Error(`Command failed: hcom start --as x\n${says(room)}`)), room, 'in the message');

    // Starling runs in another folder than the swarm's (the CLI in the checkout, the bridge in its own).
    const here = process.cwd();
    process.chdir(runtime);
    const { stdout } = await sendWithLeadInbox(runtime, args, { env }).finally(() => process.chdir(here));
    assert.deepEqual(JSON.parse(stdout).delivered_to, ['plover'], 'the dispatch goes out from another folder than the swarm\'s');

    // The bridge's re-join of a bound name is the same claim, without blocking: from another folder it succeeds.
    hcom(['stop', 'plover', '--name', 'lead']);
    await assert.rejects(execHcomFastAsync(['start', '--as', 'plover'], { env, cwd: runtime }), err => reclaimFolder(err) === room);
    await claimInboxAsync('plover', { env, cwd: runtime, timeout: 5000 });
    assert.deepEqual(JSON.parse(hcom(args)).delivered_to, ['plover'], 'the name is back');

    // COUNTERFACTUAL: a name whose folder is gone cannot be claimed. The lead reads what happened, and nothing is sent.
    const lost = join(runtime, 'lost');
    mkdirSync(lost);
    hcom(['start', '--as', 'gone'], lost);
    hcom(['stop', 'gone', '--name', 'lead']);
    rmSync(lost, { recursive: true });
    await initFastSqliteTailer();
    const before = readSqliteEventsFromPathSync(join(env.HCOM_DIR, 'hcom.db')).events.filter(event => event.type === 'message').length;
    process.chdir(runtime);
    await assert.rejects(sendWithLeadInbox(runtime, args.map(arg => arg === '@plover' ? '@gone' : arg), { env }).finally(() => process.chdir(here)), err => {
      assert.match(err.message, /^@gone's hcom inbox has lapsed and could not be claimed again: Refusing to reclaim 'gone': latest identity used directory '.*' but current session is '.*'\. Nothing was sent\.$/);
      assert.equal(err.stderr, `Error: ${err.message}\n`, 'the CLI prints stderr');
      assert.equal(err.code, 1, 'it fails like the hcom command it stands for');
      return true;
    });
    assert.equal(readSqliteEventsFromPathSync(join(env.HCOM_DIR, 'hcom.db')).events.filter(event => event.type === 'message').length, before, 'nothing was sent');
    await assert.rejects(claimInboxAsync('gone', { env, cwd: runtime, timeout: 5000 }), /Refusing to reclaim 'gone'/);
  } finally {
    rmSync(runtime, { recursive: true, force: true });
  }
  // The bridge's own re-join of a bound Antigravity name that is gone from the roster is the same claim.
  const { readFileSync } = await import('node:fs');
  const server = readFileSync(new URL('../bridge/live-starling-server.mjs', import.meta.url), 'utf-8');
  assert.match(server, /missing\.map\(h => claimInboxAsync\(h, \{ timeout: 5000, env \}\)\)/);
  console.log('AGY_PEER_OWN_FOLDER_RECOVERY_OK');
}
