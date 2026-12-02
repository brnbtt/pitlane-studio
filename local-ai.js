import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { diffusionFiles, installLocalRuntime, localDownloadBytes, localFetch, localHome, localImageModels, localRuntimeReady,
  localSupported, localVisionEndpoint, localVisionModel } from './local-runtime.js';
import { catalogFilePath, fetchCatalogSnapshot, readVehicleCatalog } from './vehicle.js';

const run = promisify(execFile);
const localCatalogFile = join(localHome, 'fipe-catalog.json');
let catalog;
let setup;
let setupError;
let downloaded = 0;
let catalogProgress = '';

async function snapshot(path) {
  if (!path) return null;
  try {
    const data = JSON.parse(await readFile(path, 'utf8'));
    return data?.makes?.length ? data : null;
  } catch {
    return null;
  }
}

async function prepareCatalog() {
  if (catalog) return;
  const saved = await snapshot(localCatalogFile);
  catalog = readVehicleCatalog(saved);
  if (catalog) return;
  const supplied = await snapshot(catalogFilePath);
  let data = supplied;
  if (!readVehicleCatalog(supplied)) {
    data = await fetchCatalogSnapshot({
      onProgress: ({ index, total }) => { catalogProgress = `Car catalog: ${index} of ${total} makes checked.`; }
    });
  }
  const prepared = readVehicleCatalog(data);
  if (!prepared) throw new Error('Could not prepare the offline car catalog. Check the connection and try again.');
  await mkdir(localHome, { recursive: true });
  const pending = `${localCatalogFile}.${randomUUID()}.part`;
  try {
    await writeFile(pending, JSON.stringify(data));
    await rename(pending, localCatalogFile);
  } finally {
    await rm(pending, { force: true }).catch(() => {});
  }
  catalog = prepared;
}

export async function localStatus() {
  const ready = !setup && localSupported && await localRuntimeReady();
  if (ready && !catalog) catalog = readVehicleCatalog(await snapshot(localCatalogFile));
  return {
    supported: localSupported,
    state: setup ? 'installing' : ready && catalog ? 'ready' : setupError ? 'error' : 'missing',
    message: setupError, downloaded: ready ? localDownloadBytes : downloaded, total: localDownloadBytes,
    catalogProgress: setup ? catalogProgress : '',
    models: { ...localImageModels, decision: 'D3 Vision 2B' }
  };
}

export async function beginLocalSetup() {
  const status = await localStatus();
  if (!localSupported || status.state === 'ready') return status;
  if (setup) return localStatus();
  setupError = undefined;
  downloaded = 0;
  catalogProgress = 'Preparing the offline car catalog…';
  setup = Promise.allSettled([
    installLocalRuntime((bytes) => { downloaded = bytes; }),
    prepareCatalog()
  ]).then((results) => {
    const blocked = results.find((result) => result.status === 'rejected');
    if (blocked) {
      console.error('Local setup failed:', blocked.reason.message);
      setupError = blocked.reason.message;
    }
  }).finally(() => { setup = undefined; });
  return localStatus();
}

// Rendering and recognition share one device. The vision runner unloads between requests.
let queued = Promise.resolve();
export function withLocalDevice(work) {
  const next = queued.then(work);
  queued = next.catch(() => {});
  return next;
}

export async function localDecisionService() {
  const url = `${await localVisionEndpoint()}/v1/systemone`;
  return { catalog, service: { protocol: 'ollama', deployment: localVisionModel, url, fetch: localFetch } };
}

function followImageProgress(stdout, report) {
  let pending = '';
  let phase = 'loading';
  let step = 0;
  let steps = 0;
  function finalize() {
    if (phase === 'finalizing') return;
    phase = 'finalizing';
    report({ message: 'Finalizing image…' });
  }
  function readLine(line) {
    if (phase === 'loading' && line.startsWith('[I] loading ') && line.includes(diffusionFiles.encoder)) {
      phase = 'conditioning';
      report({ message: 'Conditioning on your photos and edits…' });
    }
    const start = /^\[I\] sampling started: .*\bsteps=(\d+)\b/.exec(line);
    if (start) {
      phase = 'sampling';
      step = 0;
      steps = Number(start[1]);
      report({ message: 'Sampling image…', step, steps });
    } else if (phase === 'sampling') {
      if (line.startsWith('[I] sampling completed')) {
        finalize();
        return;
      }
      // Weight loading also shows fractions, but the sampling bar uses time per step or steps per second.
      const progress = /^\s*\|[=> ]+\|\s*(\d+)\/(\d+)\s+-\s+\d+(?:\.\d+)?(?:s\/it|it\/s)\b/.exec(line);
      const completed = Number(progress?.[1]);
      if (Number(progress?.[2]) === steps && completed > step && completed <= steps) {
        step = completed;
        report({ message: 'Sampling image…', step, steps });
      }
    }
  }
  stdout.setEncoding('utf8').on('data', (text) => {
    const lines = (pending + text).split(/\r\n?|\n|\x1b\[K/);
    pending = lines.pop();
    for (const line of lines) readLine(line);
  });
  return finalize;
}

export async function renderLocally(prompt, photos, output, report) {
  if (!Object.hasOwn(localImageModels, output) || photos.length === 0) throw new Error('Choose a local preview or final and a photo to edit.');
  function publish(progress) {
    try { report?.(progress); } catch { /* A progress observer must not interrupt a render. */ }
  }
  publish({ message: 'Preparing reference photos…' });
  const folder = await mkdtemp(join(localHome, 'edit-'));
  try {
    const promptFile = join(folder, 'prompt.txt');
    await writeFile(promptFile, prompt, { flag: 'wx' });
    const references = [];
    for (const [index, photo] of photos.entries()) {
      const path = join(folder, `reference-${index + 1}.png`);
      const edge = index === 0 ? 1280 : 768;
      await sharp(Buffer.from(await photo.arrayBuffer())).autoOrient()
        .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#e6e6e6' }).png().toFile(path);
      references.push(path);
    }
    const final = output === 'sheet';
    const source = await sharp(references[0]).metadata();
    const scale = Math.min(1, 896 / Math.max(source.width, source.height));
    const aligned = (pixels) => Math.max(64, Math.round(pixels * scale / 16) * 16);
    const image = join(folder, 'edit.png');
    const args = [
      '--diffusion-model', diffusionFiles[output], '--llm', diffusionFiles.encoder, '--vae', diffusionFiles.vae,
      '--prompt-file', promptFile, '-W', String(final ? 1280 : aligned(source.width)), '-H', String(final ? 720 : aligned(source.height)),
      '--sampling-method', 'euler', '--cfg-scale', final ? '4.0' : '1.0', '--steps', final ? '20' : '4',
      '--offload-to-cpu', '--flash-attn', 'off,diffusion=on', '-o', image,
      ...references.flatMap((path) => ['-r', path])
    ];
    try {
      publish({ message: 'Loading local image model…' });
      const execution = run(diffusionFiles.executable, args, { cwd: dirname(diffusionFiles.executable), windowsHide: true, timeout: 600_000, maxBuffer: 2 * 1024 * 1024 });
      const finalize = report && followImageProgress(execution.child.stdout, publish);
      await execution;
      finalize?.();
      // The CLI embeds the prompt in the PNG; remove that metadata from the studio export.
      return await sharp(image).png().toBuffer();
    } catch (error) {
      console.warn('Local image runtime failed:', error.signal || error.code || 'No readable image returned');
      throw new Error('The local image model did not finish. Check the GPU driver or try with fewer photos.');
    }
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}
