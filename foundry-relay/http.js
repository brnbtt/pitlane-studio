export const MiB = 1024 * 1024;

export class HttpError extends Error {
  constructor(status, message, details, retryAfter) {
    super(message);
    this.status = status;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export function mediaType(message) {
  return message.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
}

export async function readBytes(message, maxBytes, { response = false } = {}) {
  const tooLarge = () => response
    ? new HttpError(502, 'Foundry returned a response above the relay size limit.')
    : new HttpError(413, 'The request exceeds the relay size limit.');
  if (Number(message.headers.get('content-length')) > maxBytes) {
    throw tooLarge();
  }
  if (!message.body) return Buffer.alloc(0);
  const reader = message.body.getReader();
  const deadline = AbortSignal.timeout(response ? 200_000 : 25_000);
  const stop = () => { void reader.cancel().catch(() => {}); };
  deadline.addEventListener('abort', stop, { once: true });
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (deadline.aborted) throw new HttpError(response ? 504 : 408, 'The request timed out.');
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      if (total > maxBytes) throw tooLarge();
      chunks.push(value);
    }
  } catch (error) {
    stop();
    if (error instanceof HttpError) throw error;
    if (response) throw error; // Preserve fetch's timeout so the Foundry client can map it.
    throw new HttpError(400, 'Could not read the request.');
  } finally {
    deadline.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

export async function readJson(request, maxBytes) {
  if (mediaType(request) !== 'application/json') throw new HttpError(415, 'Send an application/json request.');
  const body = await readBytes(request, maxBytes);
  try {
    return JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Could not read the JSON request.');
  }
}

export function objectWith(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every((key) => fields.includes(key));
}

export function boundedText(value, maxLength) {
  return typeof value === 'string' && value.length <= maxLength && Boolean(value.trim());
}
