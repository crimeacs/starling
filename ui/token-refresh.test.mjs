// A board page left open across a bridge restart holds the old token. The page must fetch the current
// one and send the request again, once, and must not loop when the token it finds is no better.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('./cockpit-client.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function refreshToken()');
const end = source.indexOf('// The adapter owns card progress.');
assert.ok(start > 0 && end > start, 'the token helpers are where this test reads them');
const helpers = source.slice(start, end);

function page({ pageToken, serverToken, served = serverToken }) {
  const calls = [];
  const fetch = async (path, init = {}) => {
    calls.push([init.method || 'GET', path, init.headers?.['x-starling-token']]);
    if ((init.method || 'GET') === 'GET') return { text: async () => `<meta name="starling-token" content="${served}">` };
    const ok = init.headers['x-starling-token'] === serverToken;
    return { ok, status: ok ? 200 : 403, json: async () => (ok ? { ok: true } : { error: 'Missing or invalid X-Starling-Token' }) };
  };
  const make = new Function('fetch', 'location', `let TOKEN = ${JSON.stringify(pageToken)};\n${helpers}\nreturn { apiPost, postJson };`);
  return { ...make(fetch, { pathname: '/' }), calls };
}

// The bridge restarted: the first POST is refused, the page reads the new token and the second goes through.
let p = page({ pageToken: 'aa11', serverToken: 'bb22' });
assert.deepEqual(await p.apiPost('/api/swarm-tabs', { hide: 'x' }), { ok: true });
assert.deepEqual(p.calls.map(c => c[0] + ' ' + c[2]), ['POST aa11', 'GET undefined', 'POST bb22']);
assert.deepEqual(await p.apiPost('/api/swarm-tabs', { hide: 'y' }), { ok: true });
assert.equal(p.calls.length, 4, 'the new token is kept: no second refresh');

// A current token: one request, no page fetch.
p = page({ pageToken: 'bb22', serverToken: 'bb22' });
await p.apiPost('/api/swarm-tabs', {});
assert.equal(p.calls.length, 1);

// The page it fetches has the same stale token (or none): the error is reported, once, with no loop.
p = page({ pageToken: 'aa11', serverToken: 'bb22', served: 'aa11' });
await assert.rejects(p.apiPost('/api/swarm-tabs', {}), /X-Starling-Token/);
assert.equal(p.calls.filter(c => c[0] === 'POST').length, 1);

// Any other refusal is not retried.
p = page({ pageToken: 'bb22', serverToken: 'bb22' });
const { res } = await p.postJson('/api/swarms/x/stop', {});
assert.equal(res.ok, true);

console.log('TOKEN_REFRESH_OK');
