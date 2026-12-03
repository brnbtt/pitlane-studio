import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { HttpError } from './http.js';

const partitionKey = 'relay';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LIMITS = {
  render: { device: 12, global: 60 },
  decision: { device: 40, global: 200 }
};
const transitions = { approve: ['pending', 'approved'], deny: ['pending', 'denied'], revoke: ['approved', 'revoked'] };
const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const deviceKey = (id) => `device-${id}`;
const digest = (secret) => createHash('sha256').update(secret).digest();
const timestamp = (now) => new Date(now).toISOString();

function statusOf(device) {
  return { state: device.state, requestId: device.rowKey.slice('device-'.length) };
}

function ownerView(device) {
  const { name, requestedAt, updatedAt } = device;
  return { ...statusOf(device), name, requestedAt, updatedAt,
    renderLimit: device.renderLimit ?? LIMITS.render.device,
    decisionLimit: device.decisionLimit ?? LIMITS.decision.device };
}

function conditionalWrite(previous, changes) {
  if (!previous) return ['create', changes];
  if (!previous.etag) throw new Error('Table entity is missing its ETag.');
  return ['update', { partitionKey, rowKey: previous.rowKey, ...changes }, 'Merge', { etag: previous.etag }];
}

function increment(row, key, now, period, limit) {
  // Keep the current window if two instances disagree on the time at its boundary.
  const window = Math.max(row?.[`${key}Window`] ?? 0, Math.floor(now / period));
  const used = row?.[`${key}Window`] === window ? row[`${key}Used`] : 0;
  if (used >= limit) {
    const retryAfter = Math.max(1, Math.ceil(((window + 1) * period - now) / 1000));
    throw new HttpError(429, 'The relay reached its request limit. Try again later.', undefined, retryAfter);
  }
  return { [`${key}Window`]: window, [`${key}Used`]: used + 1 };
}

async function retryConflicts(run) {
  const abortSignal = AbortSignal.timeout(8_000);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await run({ abortSignal });
    } catch (error) {
      // These responses guarantee the conditional transaction did not commit.
      if (![409, 412].includes(error.statusCode)) throw error;
      await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 20 + Math.random() * 40));
    }
  }
  throw new HttpError(503, 'The relay is busy. Try again shortly.', undefined, 2);
}

export function createDeviceStore(table, clock = Date.now) {
  async function get(rowKey, options) {
    try {
      return await table.getEntity(partitionKey, rowKey, options);
    } catch (error) {
      if (error.statusCode !== 404 || error.code === 'TableNotFound') throw error;
      return null;
    }
  }

  async function authenticate(token, options) {
    const [requestId, secret, ...rest] = token.split('.');
    const invalid = () => new HttpError(401, 'Pair this studio to use the relay.');
    if (rest.length || !requestIdPattern.test(requestId) || !/^[a-zA-Z0-9_-]{43}$/.test(secret ?? '')) throw invalid();
    const device = await get(deviceKey(requestId), options);
    const storedHash = Buffer.from(device?.tokenHash ?? '', 'hex');
    if (storedHash.length !== 32 || !timingSafeEqual(storedHash, digest(secret))) throw invalid();
    return device;
  }

  return {
    async requestAccess(name) {
      return retryConflicts(async (options) => {
        const now = clock();
        const id = randomUUID();
        const secret = randomBytes(32).toString('base64url');
        const rowKey = 'limit-pairing';
        const counter = await get(rowKey, options);
        const used = {
          partitionKey, rowKey,
          ...increment(counter, 'hour', now, HOUR, 15),
          ...increment(counter, 'day', now, DAY, 50)
        };
        const device = {
          partitionKey, rowKey: deviceKey(id), name, state: 'pending', tokenHash: digest(secret).toString('hex'),
          requestedAt: timestamp(now), updatedAt: timestamp(now)
        };
        await table.submitTransaction([conditionalWrite(counter, used), ['create', device]], options);
        return { ...statusOf(device), token: `${id}.${secret}` };
      });
    },

    async status(token) {
      return statusOf(await authenticate(token, { abortSignal: AbortSignal.timeout(6_000) }));
    },

    async reserveInference(token, kind) {
      await retryConflicts(async (options) => {
        const device = await authenticate(token, options);
        if (device.state !== 'approved') {
          throw new HttpError(403, 'This studio is not approved to use the relay.', statusOf(device));
        }
        const now = clock();
        const limits = LIMITS[kind];
        const dailyLimit = device[`${kind}Limit`] ?? limits.device;
        const deviceUsage = increment(device, kind, now, DAY, dailyLimit);
        const writes = [conditionalWrite(device, deviceUsage)];
        // An increased allowance has its own pool; it cannot exhaust the default pool for other devices.
        if (dailyLimit <= limits.device) {
          const rowKey = `limit-${kind}`;
          const counter = await get(rowKey, options);
          const globalUsage = { partitionKey, rowKey, ...increment(counter, 'day', now, DAY, limits.global) };
          writes.push(conditionalWrite(counter, globalUsage));
        }
        // The device ETag also checks that the approval wasn't revoked while reserving the quota.
        await table.submitTransaction(writes, options);
      });
    },

    async list(continuationToken) {
      const { value = [] } = await table.listEntities({
        abortSignal: AbortSignal.timeout(6_000),
        queryOptions: {
          filter: "PartitionKey eq 'relay' and RowKey ge 'device-' and RowKey lt 'device.'",
          select: ['RowKey', 'name', 'state', 'requestedAt', 'updatedAt', 'renderLimit', 'decisionLimit']
        }
      }).byPage({ maxPageSize: 100, continuationToken }).next();
      return { devices: value.map(ownerView), nextCursor: value.continuationToken ?? null };
    },

    async setLimits(requestId, renderLimit, decisionLimit) {
      if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)
        || ![renderLimit, decisionLimit].every((value) => Number.isSafeInteger(value) && value >= 0)) {
        throw new HttpError(400, 'Send a request ID and two nonnegative daily limits.');
      }
      return retryConflicts(async (options) => {
        const device = await get(deviceKey(requestId), options);
        if (!device) throw new HttpError(404, 'Device request not found.');
        if (device.state !== 'approved') throw new HttpError(409, 'Only approved devices can have custom limits.');
        const changes = { renderLimit, decisionLimit, updatedAt: timestamp(clock()) };
        const [, update, mode, condition] = conditionalWrite(device, changes);
        await table.updateEntity(update, mode, { ...options, ...condition });
        return ownerView({ ...device, ...changes });
      });
    },

    async changeState(requestId, action) {
      if (typeof requestId !== 'string' || !requestIdPattern.test(requestId)
        || typeof action !== 'string' || !Object.hasOwn(transitions, action)) {
        throw new HttpError(400, 'Send a request ID and approve, deny or revoke.');
      }
      const [expected, state] = transitions[action];
      return retryConflicts(async (options) => {
        const device = await get(deviceKey(requestId), options);
        if (!device) throw new HttpError(404, 'Device request not found.');
        if (device.state === state) return ownerView(device);
        if (device.state !== expected) throw new HttpError(409, 'That action is not available in the device’s current state.');
        const updatedAt = timestamp(clock());
        const [, update, mode, condition] = conditionalWrite(device, { state, updatedAt });
        await table.updateEntity(update, mode, { ...options, ...condition });
        return ownerView({ ...device, state, updatedAt });
      });
    }
  };
}
