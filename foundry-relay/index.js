import { app } from '@azure/functions';
import { TableClient } from '@azure/data-tables';
import { ManagedIdentityCredential } from '@azure/identity';
import { createDeviceStore } from './devices.js';
import { createFoundryClient } from './foundry.js';
import { relayHandlers } from './relay.js';

app.setup({ enableHttpStream: true });

const storage = process.env.PITLANE_RELAY_STORAGE;
if (!/^[a-z0-9]{3,24}$/.test(storage ?? '')) throw new Error('Configure PITLANE_RELAY_STORAGE with the relay storage account name.');

const credential = new ManagedIdentityCredential();
const table = new TableClient(`https://${storage}.table.core.windows.net`, 'PitlaneRelay', credential, {
  retryOptions: { maxRetries: 0 }
});
const handlers = relayHandlers(createDeviceStore(table), createFoundryClient(credential));

app.http('requestAccess', { route: 'access/request', methods: ['POST'], authLevel: 'anonymous', handler: handlers.requestAccess });
app.http('accessStatus', { route: 'access/status', methods: ['GET'], authLevel: 'anonymous', handler: handlers.status });
app.http('render', { route: 'render', methods: ['POST'], authLevel: 'anonymous', handler: handlers.render });
app.http('decision', { route: 'decision', methods: ['POST'], authLevel: 'anonymous', handler: handlers.decision });
app.http('ownerDevices', { route: 'owner/devices', methods: ['GET', 'POST'], authLevel: 'function', handler: handlers.admin });
