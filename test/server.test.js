'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'br-'));
const PORT = 4571;
const base = `http://127.0.0.1:${PORT}`;
const key = 'a'.repeat(32);
let proc;

async function start() {
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: dir } });
  await new Promise(r => proc.stdout.once('data', r));
}
async function stop() { const done = new Promise(r => proc.once('exit', r)); proc.kill(); await done; }
const post = (url, body, headers = { 'Content-Type': 'application/json' }) =>
  fetch(base + url, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('leaderboard server', async t => {
  await start();
  t.after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  await t.test('serves page, health and 404', async () => {
    const page = await fetch(base + '/');
    assert.match(await page.text(), /Basket Rush/);
    assert.ok(page.headers.get('content-security-policy'));
    assert.equal((await fetch(base + '/health')).status, 200);
    assert.equal((await fetch(base + '/server.js')).status, 404);
  });
  await t.test('keeps the best score and latest name, never exposes the key', async () => {
    await post('/api/scores', { key, name: 'One', score: 500 });
    const r = await (await post('/api/scores', { key, name: 'Two', score: 100 })).json();
    assert.deepEqual(r.scores.map(s => [s.name, s.best]), [['Two', 500]]);
    assert.ok(!JSON.stringify(r).includes(key));
  });
  await t.test('rejects bad input', async () => {
    for (const body of [{ key: 'x', name: 'a', score: 1 }, { key, name: 'a', score: -1 }, { key, name: 'a', score: 1.5 }, { key, name: 5, score: 1 }, 'null', '{']) {
      assert.equal((await post('/api/scores', body)).status, 400);
    }
    assert.equal((await post('/api/scores', '{}', { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post('/api/scores', 'x'.repeat(5000))).status, 413);
  });
  await t.test('scores survive a restart', async () => {
    await stop(); await start();
    const r = await (await fetch(base + '/api/scores')).json();
    assert.equal(r.scores[0].best, 500);
  });
  await t.test('rate limits writes', async () => {
    let last;
    for (let i = 0; i < 31; i++) last = (await post('/api/scores', { key, name: 'Two', score: 1 })).status;
    assert.equal(last, 429);
  });
});
