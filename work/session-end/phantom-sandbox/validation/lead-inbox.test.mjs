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
