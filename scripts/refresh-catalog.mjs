import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { catalogFilePath, fetchCatalogSnapshot } from '../vehicle.js';

// Writes a local snapshot of the FIPE makes and model names. The studio reads this file first, so
// after one refresh the catalog works offline and never depends on the public API's rate limit.
if (!catalogFilePath) {
  console.error('VEHICLE_CATALOG_FILE is off; enable it to write a local snapshot.');
  process.exit(1);
}

let previous = null;
try {
  previous = JSON.parse(await readFile(catalogFilePath, 'utf8'));
} catch {
  previous = null;
}

console.log(`Refreshing the FIPE catalog into ${catalogFilePath}`);

let failed = 0;
const missing = [];
try {
  const snapshot = await fetchCatalogSnapshot({
    previous,
    onProgress: ({ index, total, make, models, error }) => {
      if (error) failed += 1;
      const label = !error ? `${models} model names`
        : models ? `kept the previous list (${error.message})`
          : `left out, no previous list to keep (${error.message})`;
      if (error && !models) missing.push(make.name);
      console.log(`[${String(index).padStart(3, ' ')}/${total}] ${make.name}: ${label}`);
    }
  });
  await mkdir(dirname(catalogFilePath), { recursive: true });
  await writeFile(catalogFilePath, JSON.stringify(snapshot, null, 1));
  const total = snapshot.makes.reduce((sum, make) => sum + make.models.length, 0);
  console.log(`Saved ${snapshot.makes.length} makes and ${total} model names${failed ? ` (${failed - missing.length} kept from the previous snapshot)` : ''}.`);
  if (missing.length) {
    console.error(`No models could be read for ${missing.join(', ')}. Run this again to add them.`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Could not refresh the catalog: ${error.message}`);
  process.exitCode = 1;
}
