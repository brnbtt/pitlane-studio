import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// The relay address is public. Device and owner credentials are never bundled with the app.
const defaultRelay = 'https://brnbtt-pitlane-relay.azurewebsites.net';
const relayUrl = new URL(process.env.PITLANE_FOUNDRY_RELAY?.trim() || defaultRelay);
if (relayUrl.protocol !== 'https:' && !(relayUrl.protocol === 'http:' && relayUrl.hostname === '127.0.0.1')) {
  throw new Error('The Foundry relay must use HTTPS. HTTP is allowed for loopback testing only.');
}
export const foundryRelay = relayUrl.href.replace(/\/+$/, '');
const accessFile = process.env.PITLANE_ACCESS_FILE || join(process.env.LOCALAPPDATA || homedir(), 'Pitlane Studio', 'foundry-access.json');
const knownStates = new Set(['pending', 'approved', 'denied', 'revoked']);
let requesting;

async function savedAccess() {
  try {
    const stored = JSON.parse(await readFile(accessFile, 'utf8'));
    if (stored.relay === foundryRelay && typeof stored.token === 'string') return stored;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Could not read the Foundry approval record.');
  }
  return null;
}

async function relayStatus(stored) {
  if (!stored) return { state: 'unrequested' };
  try {
    const response = await fetch(`${foundryRelay}/api/access/status`, {
      headers: { Authorization: `Bearer ${stored.token}` }, redirect: 'error', signal: AbortSignal.timeout(6000)
    });
    if (response.status === 401 || response.status === 404) return { state: 'revoked', requestId: stored.requestId };
    if (response.ok) {
      const { state, requestId } = await response.json();
      if (knownStates.has(state)) return { state, requestId };
    }
  } catch {
    // Keep the pairing token. A transient network issue must not create another request.
  }
  return { state: 'offline', requestId: stored.requestId };
}

export async function foundryAccessStatus() {
  return relayStatus(await savedAccess());
}

// Errors carry the HTTP status the studio answers with, so the reason reaches the user.
function accessError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function sendAccessRequest(name) {
  const status = await foundryAccessStatus();
  if (['approved', 'pending', 'offline'].includes(status.state)) return status;
  let response;
  try {
    response = await fetch(`${foundryRelay}/api/access/request`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      redirect: 'error', signal: AbortSignal.timeout(15_000)
    });
  } catch {
    throw accessError(502, 'The Foundry approval service could not be reached. Check the connection and try again.');
  }
  if (response.status === 429) throw accessError(429, 'Too many approval requests. Try again later.');
  if (response.status === 400) throw accessError(400, 'The Foundry approval service did not accept this name. Try another one.');
  if (!response.ok) throw accessError(502, 'The Foundry approval service could not accept this request. Try again later.');
  const { token, state, requestId } = await response.json().catch(() => ({}));
  if (typeof token !== 'string' || typeof requestId !== 'string' || state !== 'pending') throw accessError(502, 'The approval service returned an invalid response.');
  await mkdir(dirname(accessFile), { recursive: true });
  const temporary = `${accessFile}.${randomUUID()}.part`;
  try {
    await writeFile(temporary, JSON.stringify({ relay: foundryRelay, token, requestId }), { flag: 'wx', mode: 0o600 });
    await rename(temporary, accessFile);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
  return { state, requestId };
}

export function requestFoundryAccess(name) {
  requesting ??= sendAccessRequest(name).finally(() => { requesting = undefined; });
  return requesting;
}

export async function approvedFoundryToken() {
  const stored = await savedAccess();
  const { state } = await relayStatus(stored);
  if (state === 'approved') return stored.token;
  // The caller reports the difference: an unreachable relay is a network problem, not a device
  // that lost its approval, and telling the user otherwise sends them to re-request access.
  const error = new Error(state === 'offline' ? 'offline' : state);
  error.state = state;
  throw error;
}
