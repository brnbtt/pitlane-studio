import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createDeviceStore } from '../devices.js';
import { createFoundryClient } from '../foundry.js';
import { relayHandlers } from '../relay.js';

const context = { error: () => assert.fail('Unexpected server error') };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mMAAQAABQABDQottAAAAABJRU5ErkJggg==', 'base64');
const jpeg = Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64');
const json = (body, headers) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const relayRequest = (path, options) => new Request(`https://relay.example/api/${path}`, options);

function fakeTable() {
  const rows = new Map();
  let version = 0;
  function apply(actions) {
    const writes = actions.map(([type, changes, , options]) => {
      const { rowKey } = changes;
      const row = rows.get(rowKey);
      if (type === 'create' ? row : row?.etag !== options.etag) {
        throw Object.assign(new Error('Conflict'), { statusCode: type === 'create' ? 409 : 412 });
      }
      return [rowKey, { ...row, ...changes, etag: `${++version}` }];
    });
    for (const [key, row] of writes) rows.set(key, row);
  }
  return {
    rows,
    async getEntity(partition, key) {
      assert.equal(partition, 'relay');
      const row = rows.get(key);
      if (!row) throw Object.assign(new Error('Not found'), { statusCode: 404 });
      return { ...row };
    },
    async submitTransaction(actions) { apply(actions); },
    async updateEntity(changes, mode, options) { apply([['update', changes, mode, options]]); },
    listEntities() {
      return { byPage: async function* () { yield [...rows.values()].filter((row) => row.rowKey.startsWith('device-')); } };
    }
  };
}

function imageEdit(model, token, count = 1) {
  const form = new FormData();
  form.set('model', model);
  form.set('prompt', 'Paint this car blue.');
  for (let i = 0; i < count; i++) form.append('image', new Blob([png], { type: 'image/png' }), 'car.png');
  return relayRequest('render', { method: 'POST', headers: bearer(token), body: form });
}

test('only approved devices can call Foundry; approval and revocation survive new store instances', async () => {
  const table = fakeTable();
  let calls = 0;
  const foundryResult = '{"data": [ {"b64_json":"example"} ], "usage": {"image_tokens":1}}';
  const service = createFoundryClient({ getToken: async () => ({ token: 'test-azure-token' }) }, async (url, options) => {
    calls++;
    assert.equal(url, 'https://brnbtt-pitlane-wus.services.ai.azure.com/mai/v1/images/edits');
    assert.equal(options.headers.Authorization, 'Bearer test-azure-token');
    assert.equal(options.redirect, 'error');
    return new Response(foundryResult, { headers: { 'Content-Type': 'application/json' } });
  });
  let handlers = relayHandlers(createDeviceStore(table), service);
  assert.equal((await handlers.render(imageEdit('MAI-Image-2.7', 'missing'), context)).status, 401);
  const { status, jsonBody: pending } = await handlers.requestAccess(relayRequest('access/request', json({ name: 'Design bay' })), context);
  assert.equal(status, 201);
  assert.equal(pending.state, 'pending');
  assert.equal((await handlers.render(imageEdit('MAI-Image-2.7', pending.token), context)).status, 403);
  assert.equal((await handlers.decision(relayRequest('decision', json({}, bearer(pending.token))), context)).status, 403);
  assert.equal(calls, 0);
  const stored = table.rows.get(`device-${pending.requestId}`);
  assert.equal(stored.tokenHash.length, 64);
  assert.equal(JSON.stringify(stored).includes(pending.token.split('.')[1]), false);

  const change = (action) => handlers.admin(relayRequest('owner/devices', json({ action, requestId: pending.requestId })), context);
  assert.equal((await change('approve')).jsonBody.state, 'approved');
  handlers = relayHandlers(createDeviceStore(table), service);
  const state = await handlers.status(relayRequest('access/status', { headers: bearer(pending.token) }), context);
  assert.deepEqual(state.jsonBody, { state: 'approved', requestId: pending.requestId });
  const result = await handlers.render(imageEdit('MAI-Image-2.7', pending.token), context);
  assert.equal(result.status, 200);
  assert.equal(result.body.toString(), foundryResult);
  assert.equal(calls, 1);
  assert.equal((await change('revoke')).jsonBody.state, 'revoked');
  assert.equal((await change('approve')).status, 409);
  assert.equal((await handlers.render(imageEdit('MAI-Image-2.7', pending.token), context)).status, 403);
  assert.equal(calls, 1);
  const list = await handlers.admin(relayRequest('owner/devices'), context);
  assert.deepEqual(Object.keys(list.jsonBody.devices[0]).sort(), ['decisionLimit', 'name', 'renderLimit', 'requestId', 'requestedAt', 'state', 'updatedAt']);
});

test('the relay forwards all sixteen GPT images and retains the five-input MAI limit', async () => {
  const service = createFoundryClient({ getToken: async () => ({ token: 'test-azure-token' }) }, async (_url, options) => {
    assert.equal(options.body.getAll('image[]').length, 16);
    return Response.json({ data: [] });
  });
  await service('render', imageEdit('gpt-image-2.5-flare', 'none', 16));
  await assert.rejects(() => service('render', imageEdit('gpt-image-2.5-flare', 'none', 17)), { status: 400 });
  await assert.rejects(() => service('render', imageEdit('MAI-Image-2.7', 'none', 6)), { status: 400 });
});

test('the owner can give one device higher limits without consuming the default pool or resetting today’s use', async () => {
  const table = fakeTable();
  let now = Date.parse('2026-12-02T18:00:00Z');
  const store = createDeviceStore(table, () => now);
  const handlers = relayHandlers(store);
  const custom = await store.requestAccess('Custom limits');
  const standard = await store.requestAccess('Default limits');
  const apply = (renderLimit) => handlers.admin(relayRequest('owner/devices', json({ action: 'limits', requestId: custom.requestId, renderLimit, decisionLimit: 400 })), context);
  assert.equal((await apply(120)).status, 409);
  await store.changeState(custom.requestId, 'approve');
  await store.changeState(standard.requestId, 'approve');
  await store.reserveInference(custom.token, 'render');
  assert.equal((await apply(-1)).status, 400);
  const changed = (await apply(120)).jsonBody;
  assert.deepEqual([changed.name, changed.state, changed.renderLimit, changed.decisionLimit], ['Custom limits', 'approved', 120, 400]);

  const reloaded = createDeviceStore(table, () => now);
  for (let i = 1; i < 120; i++) await reloaded.reserveInference(custom.token, 'render');
  for (let i = 0; i < 400; i++) await reloaded.reserveInference(custom.token, 'decision');
  await assert.rejects(() => reloaded.reserveInference(custom.token, 'render'), { status: 429 });
  await assert.rejects(() => reloaded.reserveInference(custom.token, 'decision'), { status: 429 });
  assert.equal(table.rows.get('limit-render').dayUsed, 1);
  assert.equal(table.rows.has('limit-decision'), false);
  for (let i = 0; i < 12; i++) await reloaded.reserveInference(standard.token, 'render');
  await assert.rejects(() => reloaded.reserveInference(standard.token, 'render'), { status: 429 });
  now += 24 * 60 * 60 * 1000;
  await reloaded.reserveInference(custom.token, 'render');
});

test('quota is shared by workers and a concurrent revoke invalidates an inference reservation', async () => {
  const table = fakeTable();
  const store = createDeviceStore(table);
  const token = await store.requestAccess('Quota test');
  await store.changeState(token.requestId, 'approve');
  for (let i = 0; i < 12; i++) await createDeviceStore(table).reserveInference(token.token, 'render');
  await assert.rejects(() => store.reserveInference(token.token, 'render'), { status: 429 });

  const submit = table.submitTransaction;
  table.submitTransaction = async (actions) => {
    await setImmediate();
    await store.changeState(token.requestId, 'revoke');
    return submit(actions);
  };
  await assert.rejects(() => store.reserveInference(token.token, 'decision'), { status: 403 });
  assert.equal(table.rows.has('limit-decision'), false);
});

test('denial is persistent and pairing limits reset at UTC window boundaries', async () => {
  const table = fakeTable();
  let now = Date.parse('2026-12-02T03:59:59Z');
  const store = createDeviceStore(table, () => now);
  const pending = await store.requestAccess('Deny this device');
  await store.changeState(pending.requestId, 'deny');
  const devices = createDeviceStore(table, () => now);
  assert.deepEqual(await devices.status(pending.token), { state: 'denied', requestId: pending.requestId });
  await assert.rejects(() => devices.changeState(pending.requestId, 'approve'), { status: 409 });
  await assert.rejects(() => devices.reserveInference(pending.token, 'render'), { status: 403 });
  for (let i = 0; i < 14; i++) await devices.requestAccess('Pairing quota test');
  await assert.rejects(() => store.requestAccess('Above quota'), { status: 429, retryAfter: 1 });
  now += 1_000;
  assert.equal((await store.requestAccess('New window')).state, 'pending');
});

test('fixed provider routing validates bodies and rewrites the canonical Microsoft decision model', async () => {
  const calls = [];
  const service = createFoundryClient({ getToken: async () => ({ token: 'test-azure-token' }) }, async (...args) => {
    calls.push(args);
    return Response.json({ data: [] });
  });
  await service('render', imageEdit('FLUX.2-pro', 'irrelevant'));
  assert.match(calls[0][0], /\/blackforestlabs\/v1\/flux-2-pro\?api-version=preview$/);
  assert.equal(JSON.parse(calls[0][1].body).input_image, png.toString('base64'));
  const flux = { model: 'FLUX.2-flex', prompt: 'Paint blue', output_format: 'png', input_image: png.toString('base64') };
  await service('render', relayRequest('render', json(flux)));
  assert.deepEqual(JSON.parse(calls[1][1].body), flux);
  await assert.rejects(() => service('render', relayRequest('render', json({ ...flux, input_image: 'https://example.com' }))), { status: 400 });
  await assert.rejects(() => service('render', imageEdit('gpt-image-2.6-flare', 'none')), { status: 400 });
  await service('render', imageEdit('gpt-image-2.5-flare', 'none'));
  assert.match(calls[2][0], /^https:\/\/brnbtt-pitlane-test-wus3\.openai\.azure\.com\//);

  const ms = {
    model: 'Microsoft-Decision-1.1', state: { market: 'Brazil', photos: ['image:photo-1.jpg'] },
    assets: { 'photo-1.jpg': { data_base64: jpeg, type: 'image', format: 'jpg' } },
    questions: { clear_car: { type: 'noul', instructions: 'Is there a car?' } }
  };
  await service('decision', relayRequest('decision', json(ms)));
  assert.match(calls[3][0], /\/providers\/microsoft\/v1\/systemone$/);
  assert.deepEqual(JSON.parse(calls[3][1].body), { ...ms, model: 'pitlane-decision-1-1' });
  const luna = {
    model: 'gpt-6-luna', input: [{ role: 'user', content: [{ type: 'input_image', image_url: `data:image/jpeg;base64,${jpeg}` }] }],
    questions: [{ name: 'clear_car', type: 'predicate', instructions: 'Is there a car?' }]
  };
  await service('decision', relayRequest('decision', json(luna)));
  assert.match(calls[4][0], /\/openai\/v1\/decisions$/);
  assert.deepEqual(JSON.parse(calls[4][1].body), luna);
  luna.input[0].content[0].image_url = 'https://example.com/photo.jpg';
  await assert.rejects(() => service('decision', relayRequest('decision', json(luna))), { status: 400 });
  assert.equal(calls.length, 5);
});

test('oversized pairing bodies are rejected and upstream errors stay private', async () => {
  const table = fakeTable();
  const service = createFoundryClient({ getToken: async () => ({ token: 'test-azure-token' }) }, async () =>
    new Response('private provider error and internal URL', { status: 403 }));
  const store = createDeviceStore(table);
  const handlers = relayHandlers(store, service);
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(1025)); controller.close(); } });
  const tooLarge = relayRequest('access/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' });
  assert.equal((await handlers.requestAccess(tooLarge, context)).status, 413);
  assert.equal(table.rows.size, 0);

  const pending = await store.requestAccess('Error test');
  await store.changeState(pending.requestId, 'approve');
  const result = await handlers.render(imageEdit('MAI-Image-2.7', pending.token), context);
  assert.equal(result.status, 502);
  assert.deepEqual(result.jsonBody, { error: 'Foundry could not complete the request.' });
  assert.equal(JSON.stringify(result).includes('private provider error'), false);
});
