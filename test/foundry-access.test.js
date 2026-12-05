import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import sharp from 'sharp';
import { categories } from '../public/catalog.js';

test('a clone without .env uses its device approval for Foundry and never sends an unapproved edit', { timeout: 15_000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pitlane-access-'));
  const file = join(folder, 'device.json');
  const sample = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#8c7c40' } }).png().toBuffer();
  const edits = [];
  const decisions = [];
  const { promise: editing, resolve: editStarted } = Promise.withResolvers();
  const { promise: finishEdit, resolve: completeEdit } = Promise.withResolvers();
  const token = 'fixture-token-private-to-the-workstation';
  let state = 'pending';
  const relay = createServer(async (req, res) => {
    function send(data, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    if (req.url === '/api/access/request') {
      await new Response(await readAll(req)).json();
      return send({ requestId: 'fixture-device', token, state: 'pending' });
    }
    if (req.headers.authorization !== `Bearer ${token}`) return send({}, 401);
    if (req.url === '/api/access/status') return send({ state, requestId: 'fixture-device' });
    if (state !== 'approved') return send({}, 403);
    if (req.url === '/api/decision') {
      const { model } = await new Response(await readAll(req)).json();
      decisions.push(model);
      if (model === 'gpt-6-luna') return send({ answers: [{ name: 'same_model', type: 'predicate', probability: 0.92 }] });
      return send({ answers: { same_model: { type: 'noul', noul: 0.92 } } });
    }
    const form = await new Response(await readAll(req), { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
    edits.push(form.get('model'));
    editStarted();
    await finishEdit;
    send({ data: [{ b64_json: sample.toString('base64') }] });
  });
  await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AZURE_|OPENAI_|OPENCODE_|PITLANE_|IMAGE_QUALITY$)/i.test(key)));
  const studioEnv = { ...env, PORT: '0', PITLANE_ACCESS_FILE: file, PITLANE_FOUNDRY_RELAY: `http://127.0.0.1:${relay.address().port}` };
  const studio = spawn(process.execPath, ['server.js'], {
    cwd: new URL('../', import.meta.url),
    env: studioEnv,
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const lines = createInterface({ input: studio.stdout });
  let mixed;
  try {
    const [ready] = await once(lines, 'line');
    const base = ready.replace('Pitlane Studio: ', '');
    const getStatus = async () => (await fetch(`${base}/api/status`)).json();
    const form = new FormData();
    for (const { id } of categories) form.set(id, id === 'paint' ? 'blue' : 'original');
    form.set('photo', new File([sample], 'photo.png', { type: 'image/png' }));
    const progressId = randomUUID();
    form.set('progress-id', progressId);
    const progress = () => fetch(`${base}/api/render-progress?id=${progressId}`);
    const edit = () => fetch(`${base}/api/render`, { method: 'POST', body: form });
    assert.deepEqual((await getStatus()).access, { state: 'unrequested' });
    for (const route of ['/api/access/request', '/api/local/setup']) {
      assert.equal((await fetch(`${base}${route}`, { method: 'POST', headers: { Origin: 'https://other.invalid' } })).status, 403);
    }
    assert.equal((await edit()).status, 403);
    assert.equal((await progress()).status, 404);
    const request = await fetch(`${base}/api/access/request`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ name: 'Test studio' })
    });
    assert.deepEqual(await request.json(), { requestId: 'fixture-device', state: 'pending' });
    assert.equal(JSON.parse(await readFile(file, 'utf8')).token, token);
    assert.equal((await edit()).status, 403);
    assert.equal(edits.length, 0);

    // Older tester configs supply an image key only. They should still use the same approval for recognition.
    mixed = spawn(process.execPath, ['server.js'], {
      cwd: new URL('../', import.meta.url),
      env: { ...studioEnv, AZURE_MAI_RESOURCE: 'fixture-image-only', AZURE_MAI_API_KEY: 'test', PITLANE_MODEL_LAB: '1' },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    const mixedLines = createInterface({ input: mixed.stdout });
    const [mixedReady] = await once(mixedLines, 'line');
    mixedLines.close();
    const mixedUrl = mixedReady.replace('Pitlane Studio: ', '');
    const mixedStatus = async () => (await fetch(`${mixedUrl}/api/status`)).json();
    assert.equal((await mixedStatus()).renderingEnabled, true);
    assert.equal((await mixedStatus()).vehicleRecognition, false);

    state = 'approved';
    const status = await getStatus();
    assert.equal(status.renderingEnabled, true);
    assert.equal(status.vehicleRecognition, true);
    assert.equal((await mixedStatus()).vehicleRecognition, true);
    assert.equal((await mixedStatus()).labDecisionEnabled, true);
    const { decisionModels } = await (await fetch(`${mixedUrl}/api/dev/models`)).json();
    assert.deepEqual(decisionModels.filter(({ available }) => available).map(({ id }) => id), ['Microsoft-Decision-1.1', 'gpt-6-luna']);
    const recognition = new FormData();
    recognition.append('photo', new File([sample], 'photo.png', { type: 'image/png' }));
    recognition.append('photo', new File([sample], 'reference.png', { type: 'image/png' }));
    recognition.set('check', 'photos');
    const identify = () => fetch(`${mixedUrl}/api/dev/identify-vehicle`, { method: 'POST', body: recognition });
    for (const model of ['Microsoft-Decision-1.1', 'gpt-6-luna']) {
      recognition.set('decision-model', model);
      const result = await identify();
      assert.equal(result.status, 200);
      assert.equal((await result.json()).sameModel, 0.92);
    }
    // Each photo check is the same-car question, then the photo angles.
    assert.deepEqual(decisions, ['Microsoft-Decision-1.1', 'Microsoft-Decision-1.1', 'gpt-6-luna', 'gpt-6-luna']);
    const pending = edit();
    await editing;
    assert.deepEqual(await (await progress()).json(), { message: 'Waiting for the image service…' });
    completeEdit();
    const response = await pending;
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-pitlane-model'), 'MAI-Image-2.7-Flash');
    assert.deepEqual(await (await progress()).json(), { message: 'Render complete.' });
    assert.deepEqual(edits, ['MAI-Image-2.7-Flash']);
    state = 'revoked';
    assert.equal((await getStatus()).renderingEnabled, false);
    assert.equal((await edit()).status, 403);
    assert.equal(edits.length, 1);
    assert.equal((await mixedStatus()).renderingEnabled, true);
    assert.equal((await mixedStatus()).labDecisionEnabled, false);
    assert.equal((await identify()).status, 403);
    assert.equal(decisions.length, 4, 'a revoked device sends no further decision');
  } finally {
    completeEdit();
    lines.close();
    for (const child of [studio, mixed]) {
      if (child?.exitCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
    }
    await new Promise((resolve) => relay.close(resolve));
    await rm(folder, { recursive: true, force: true });
  }
});

async function readAll(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}
