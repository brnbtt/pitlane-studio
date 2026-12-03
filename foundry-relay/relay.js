import { boundedText, HttpError, objectWith, readJson } from './http.js';

const responseHeaders = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff'
};

function bearer(request) {
  const header = request.headers.get('authorization');
  const match = header?.length <= 128 && /^Bearer ([^\s]+)$/i.exec(header);
  if (!match) throw new HttpError(401, 'Pair this studio to use the relay.');
  return match[1];
}

function guarded(handler, requestsPerMinute = Infinity) {
  let window = 0;
  let requests = 0;
  return async (request, context) => {
    try {
      // An inexpensive worker-level ceiling before touching Storage. Paid inference and pairing
      // writes also have durable, atomic cross-instance limits. The admin function has its own key.
      const now = Math.floor(Date.now() / 60_000);
      if (now !== window) {
        window = now;
        requests = 0;
      }
      if (++requests > requestsPerMinute) throw new HttpError(429, 'The relay is busy. Try again shortly.', undefined, 60);
      return { headers: responseHeaders, ...await handler(request) };
    } catch (error) {
      const expected = error instanceof HttpError;
      if (!expected) context.error('A relay dependency request failed.');
      const headers = { ...responseHeaders };
      if (error.retryAfter) headers['Retry-After'] = String(error.retryAfter);
      if (error.status === 401) headers['WWW-Authenticate'] = 'Bearer';
      return {
        headers, status: expected ? error.status : 503,
        jsonBody: { error: expected ? error.message : 'The relay is unavailable. Try again later.', ...(expected && error.details) }
      };
    }
  };
}

export function relayHandlers(store, foundry) {
  function inference(kind) {
    return guarded(async (request) => {
      await store.reserveInference(bearer(request), kind);
      return foundry(kind, request);
    }, 60);
  }

  return {
    requestAccess: guarded(async (request) => {
      const data = await readJson(request, 1024);
      if (!objectWith(data, ['name']) || !boundedText(data.name, 80) || /[\p{Cc}\p{Cf}]/u.test(data.name)) {
        throw new HttpError(400, 'Send a device name of 1–80 characters.');
      }
      return { status: 201, jsonBody: await store.requestAccess(data.name.trim()) };
    }, 60),
    status: guarded(async (request) => ({ jsonBody: await store.status(bearer(request)) }), 300),
    render: inference('render'),
    decision: inference('decision'),
    // Azure Functions authLevel must be `function` for this handler. No public registration.
    admin: guarded(async (request) => {
      if (request.method === 'GET') {
        const cursor = new URL(request.url).searchParams.get('cursor') ?? undefined;
        if (cursor && cursor.length > 1024) throw new HttpError(400, 'The page cursor is too long.');
        return { jsonBody: await store.list(cursor) };
      }
      const data = await readJson(request, 1024);
      if (data?.action === 'limits' && objectWith(data, ['action', 'requestId', 'renderLimit', 'decisionLimit'])) {
        return { jsonBody: await store.setLimits(data.requestId, data.renderLimit, data.decisionLimit) };
      }
      if (!objectWith(data, ['requestId', 'action'])) throw new HttpError(400, 'Send a request ID and action.');
      return { jsonBody: await store.changeState(data.requestId, data.action) };
    })
  };
}
