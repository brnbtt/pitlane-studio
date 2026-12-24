import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { categories } from '../public/catalog.js';
import { fetchCatalogSnapshot } from '../vehicle.js';

// The studio on the shared relay, with the relay failing in each way it can: every failure has to
// reach the user as what it is, not as a lost approval or an unexpected error.
let folder;
let relay;
let studio;
let base;
let sample;
let state = 'approved';
let access = { status: 200, body: {} };
let inference = { status: 200, body: {} };

before(async () => {
  sample = await sharp({ create: { width: 32, height: 24, channels: 3, background: '#8c7c40' } }).webp().toBuffer();
  relay = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    const [status, body] = req.url === '/api/access/status'
      ? state === 'offline' ? [500, {}] : [200, { state, requestId: 'fixture' }]
      : req.url === '/api/access/request' ? [access.status, access.body] : [inference.status, inference.body];
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve));
  const relayUrl = `http://127.0.0.1:${relay.address().port}`;
  folder = await mkdtemp(join(tmpdir(), 'pitlane-relay-'));
  const file = join(folder, 'device.json');
  await writeFile(file, JSON.stringify({ relay: relayUrl, token: 'fixture-token', requestId: 'fixture' }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AZURE_|OPENAI_|OPENCODE_|PITLANE_|IDEOGRAM_|IMAGE_QUALITY$)/i.test(key)));
  studio = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: { ...env, PORT: '0', PITLANE_ACCESS_FILE: file, PITLANE_FOUNDRY_RELAY: relayUrl, PITLANE_SHARED_FINAL: 'gpt-image-2.5-flare' },
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const lines = createInterface({ input: studio.stdout });
  const [ready] = await once(lines, 'line');
  lines.close();
  studio.stdout.resume();
  base = ready.replace('Pitlane Studio: ', '');
});

after(async () => {
  if (studio?.exitCode === null) {
    const exited = once(studio, 'exit');
    studio.kill();
    await exited;
  }
  await new Promise((resolve) => relay.close(resolve));
  await rm(folder, { recursive: true, force: true });
});

const answer = async (response) => `${response.status} ${(await response.json()).error}`;
const photo = () => new File([sample], 'car.webp', { type: 'image/webp' });
function render() {
  const form = new FormData();
  for (const { id } of categories) form.set(id, id === 'paint' ? 'blue' : 'original');
  form.set('photo', photo());
  return fetch(`${base}/api/render`, { method: 'POST', body: form });
}
function identify() {
  const form = new FormData();
  form.set('photo', photo());
  form.set('check', 'photos');
  return fetch(`${base}/api/identify-vehicle`, { method: 'POST', body: form });
}
const requestAccess = () => fetch(`${base}/api/access/request`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Test' })
});

test('a relay that cannot be reached is a connection problem, not a lost approval', async () => {
  state = 'offline';
  for (const send of [render, identify]) {
    assert.equal(await answer(await send()), '503 The Foundry relay could not be reached. Check the connection and try again.');
  }
  state = 'revoked';
  assert.match(await answer(await render()), /^403 This workstation needs approval/);
  state = 'approved';
});

test('input the relay declines and a used-up allowance keep their own reason', async () => {
  inference = { status: 422, body: { error: 'Foundry declined the inference input.' } };
  assert.equal(await answer(await render()), '422 The image service declined the edit: Foundry declined the inference input.');
  assert.match(await answer(await identify()), /^422 The decision model declined this photo/);
  inference = { status: 429, body: { error: 'Daily render limit reached.' } };
  assert.equal(await answer(await render()), '429 Daily render limit reached.');
  inference = { status: 502, body: { error: 'Foundry could not complete the request.' } };
  assert.equal(await answer(await render()), '502 The image service is unavailable (502): Foundry could not complete the request.');
});

test('a refused access request says why', async () => {
  state = 'revoked';
  access = { status: 429, body: {} };
  assert.equal(await answer(await requestAccess()), '429 Too many approval requests. Try again later.');
  access = { status: 400, body: {} };
  assert.match(await answer(await requestAccess()), /^400 The Foundry approval service did not accept this name/);
  access = { status: 503, body: {} };
  assert.match(await answer(await requestAccess()), /^502 The Foundry approval service could not accept/);
  state = 'approved';
});

test('a shared GPT final takes WebP photos and the wide image limit', async () => {
  assert.equal((await (await fetch(`${base}/api/status`)).json()).acceptsWebp, true);
  inference = { status: 200, body: { data: [{ b64_json: (await sharp(sample).png().toBuffer()).toString('base64') }] } };
  assert.equal((await render()).status, 200);
});

test('a make with no models and no earlier snapshot is left out instead of saved empty', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (address) => {
    if (String(address).endsWith('/marcas')) return Response.json([{ codigo: 1, nome: 'Fiat' }, { codigo: 2, nome: 'Ford' }]);
    if (String(address).includes('/marcas/1/')) return Response.json({ modelos: [{ nome: 'UNO 1.0' }] });
    return Response.json({ modelos: [] });
  };
  const timer = globalThis.setTimeout;
  globalThis.setTimeout = (run, _delay, ...rest) => timer(run, 0, ...rest);
  try {
    const failures = [];
    const { makes } = await fetchCatalogSnapshot({ pause: 0, onProgress: ({ make, error }) => { if (error) failures.push(make.name); } });
    assert.deepEqual(makes.map(({ name }) => name), ['Fiat']);
    assert.deepEqual(failures, ['Ford']);
  } finally {
    globalThis.fetch = real;
    globalThis.setTimeout = timer;
  }
});
