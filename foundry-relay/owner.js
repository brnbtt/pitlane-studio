import { spawnSync } from 'node:child_process';

const resourceGroup = 'rg-pitlane-studio';
const appName = process.env.PITLANE_RELAY_FUNCTION_APP || 'brnbtt-pitlane-relay';
const [action, requestId, ...extra] = process.argv.slice(2);

function az(args, query) {
  // On Windows az.cmd needs a shell. The only variable argument is the validated Azure app name.
  const command = [...args, '--resource-group', resourceGroup, '--name', appName, '--query', query, '-o', 'tsv', '--only-show-errors'];
  const options = { encoding: 'utf8', windowsHide: true, timeout: 30_000 };
  const result = process.platform === 'win32' ? spawnSync(`az ${command.join(' ')}`, { ...options, shell: true }) : spawnSync('az', command, options);
  const value = result.stdout?.trim();
  if (result.status !== 0 || !value || value === 'None') {
    throw new Error('Azure CLI did not return the relay host or owner key. Check az login and Function App access.');
  }
  return value;
}

async function main() {
  if (!/^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$/.test(appName)) throw new Error('Invalid Azure Function App name.');
  const validId = requestId && /^[a-f0-9-]{36}$/.test(requestId);
  const validLimits = extra.length === 2 && extra.every((value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
  const valid = action === 'limits' ? validId && validLimits
    : !extra.length && (action === 'list' ? requestId === undefined : validId && ['approve', 'deny', 'revoke'].includes(action));
  if (!valid) throw new Error('Usage: node owner.js list | approve <requestId> | deny <requestId> | revoke <requestId> | limits <requestId> <renders> <decisions>');
  const update = action === 'limits' ? { action, requestId, renderLimit: Number(extra[0]), decisionLimit: Number(extra[1]) } : { action, requestId };

  const host = az(['resource', 'show', '--resource-type', 'Microsoft.Web/sites'], 'properties.defaultHostName');
  if (!/^(?:[a-z0-9-]+\.)+azurewebsites\.net$/.test(host)) throw new Error('Azure returned an unexpected relay hostname.');
  const key = az(['functionapp', 'function', 'keys', 'list', '--function-name', 'ownerDevices'], 'default');
  const url = new URL(`https://${host}/api/owner/devices`);
  const headers = { 'x-functions-key': key };
  const devices = [];
  do {
    const options = action === 'list' ? { headers } : {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(update)
    };
    const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`The relay rejected the owner request (HTTP ${response.status}).`);
    const result = await response.json();
    if (action !== 'list') {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    devices.push(...result.devices);
    if (!result.nextCursor) break;
    url.searchParams.set('cursor', result.nextCursor);
  } while (true);
  console.log(JSON.stringify(devices, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
