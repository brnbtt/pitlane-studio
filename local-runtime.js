import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rename, rm, stat, statfs } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import { createServer } from 'node:net';
import { constants, homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

export const localSupported = process.platform === 'win32' && process.arch === 'x64';
export const localHome = join(process.env.LOCALAPPDATA || homedir(), 'Pitlane Studio', 'local-ai');
export const localVisionModel = 'd3:2b';
export const localImageModels = { preview: 'FLUX.2 Klein 4B', sheet: 'FLUX.2 Klein Base 4B' };

const weights = (repository, revision, path, size, hash) => ({
  name: basename(path), size, hash, url: `https://huggingface.co/${repository}/resolve/${revision}/${path}?download=true`
});
const preview = weights('leejet/FLUX.2-klein-4B-GGUF', '3b1f5a9dc3abb32238b053aeb3d823c30afdacbd', 'flux-2-klein-4b-Q4_0.gguf', 2460378560, 'd1023499ef3f2f82ff7c50e6778495195c1b6cc34835741778868428111f9ff4');
const final = weights('leejet/FLUX.2-klein-base-4B-GGUF', 'd12671125306ca6b5f6db1b33ed4c80c8511a53f', 'flux-2-klein-base-4b-Q4_0.gguf', 2460378560, 'c3a2854510677b7aa37dd7547d908c54889a76c6d6aa3ffe902fcaa092d1328b');
const encoder = weights('unsloth/Qwen3-4B-GGUF', '22c9fc8a8c7700b76a1789366280a6a5a1ad1120', 'Qwen3-4B-Q4_K_M.gguf', 2497281312, 'f6f851777709861056efcdad3af01da38b31223a3ba26e61a4f8bf3a2195813a');
const vae = weights('Comfy-Org/flux2-klein-4B', '5b3abca5c0dc1ecd4eaf3340868d09063fc1c965', 'split_files/vae/flux2-vae.safetensors', 336211292, '868fe7b343cc8f3a19dbcfcafbc3d5f888802be3f89bd81b65b3621a066ce8f3');
const modelFiles = [preview, final, encoder, vae];

const release = (repo, version, name, size, hash, executable) => ({
  name, size, hash, executable, directory: version,
  url: `https://github.com/${repo}/releases/download/${version}/${name}`
});
const diffusion = release('leejet/stable-diffusion.cpp', 'master-1173-95bb623', 'sd-master-95bb623-bin-win-vulkan-x64.zip', 31164286, '0cd1da6fd75e941f0b7475a626b6dbd194a43f8509fee5faed23fc6faba4c21d', 'sd-cli.exe');
const ollama = release('ollama/ollama', 'v0.40.19', 'ollama-windows-amd64.zip', 1718318809, '0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308', 'ollama.exe');
// The Windows llama.cpp variant of d3:2b. Ollama verifies the downloaded blob hashes.
const decisionLayers = {
  'application/vnd.docker.container.image.v1+json': ['527d59e8ed9bc4225b3140aad46b111ec0c76df43b764f9fdf6c34d5e7e98cb8', 151],
  'application/vnd.ollama.image.projector': ['5f7f721bdcf4d1efcef3385a0cb3471918bc0ba8ad506fef5da41101e1a7015d', 671372928],
  'application/vnd.ollama.image.model': ['47d85eed4b76e2613d2b1496f6a106841fc605638f96acf46ef54ad1a9f45707', 2552358464],
  'application/vnd.ollama.image.license': ['cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30', 11358],
  'application/vnd.ollama.image.params': ['f908ca421904c5c6d9ba6f067b2ad763efc8981ced2a039904ceaf8b85353ba9', 34]
};
const decisionBytes = Object.values(decisionLayers).reduce((sum, [, size]) => sum + size, 0);
export const localDownloadBytes = [...modelFiles, diffusion, ollama].reduce((sum, item) => sum + item.size, decisionBytes);
const models = join(localHome, 'weights');
const runtime = join(localHome, 'runtime');
const runtimeFile = (asset) => join(runtime, asset.directory, asset.executable);
const ollamaModels = join(localHome, 'ollama-models');
const decisionManifest = join(ollamaModels, 'manifests', 'registry.ollama.ai', 'library', 'd3', '2b');
export const diffusionFiles = {
  executable: runtimeFile(diffusion), preview: join(models, preview.name), sheet: join(models, final.name),
  encoder: join(models, encoder.name), vae: join(models, vae.name)
};

const run = promisify(execFile);
const exists = (path) => access(path).then(() => true, () => false);
const rightSize = async (path, size) => {
  const file = await stat(path).catch(() => null);
  return Boolean(file?.isFile() && file.size === size);
};

async function decisionReady() {
  try {
    const manifest = JSON.parse(await readFile(decisionManifest, 'utf8'));
    const layers = new Map([manifest.config, ...manifest.layers].map((layer) => [layer.mediaType, layer]));
    const checks = await Promise.all(Object.entries(decisionLayers).map(([type, [hash, size]]) => {
      const layer = layers.get(type);
      return layer?.digest === `sha256:${hash}` && layer.size === size && rightSize(join(ollamaModels, 'blobs', `sha256-${hash}`), size);
    }));
    return manifest.runner === 'llamacpp' && checks.every(Boolean);
  } catch {
    return false;
  }
}

export async function localRuntimeReady() {
  if (!localSupported) return false;
  const checks = await Promise.all([
    ...modelFiles.map((file) => rightSize(join(models, file.name), file.size)),
    exists(runtimeFile(diffusion)), exists(runtimeFile(ollama)), decisionReady()
  ]);
  return checks.every(Boolean);
}

// Only verified, complete downloads are moved into the cache. Nothing downloaded runs as a shell command.
async function download(asset, path, report) {
  if (await rightSize(path, asset.size)) {
    report(asset.size);
    return;
  }
  const partial = `${path}.${randomUUID()}.part`;
  const hash = createHash('sha256');
  let downloaded = 0;
  try {
    const response = await fetch(asset.url, { signal: AbortSignal.timeout(60 * 60_000) });
    if (!response.ok || !response.body) throw new Error(`Could not download ${asset.name} (HTTP ${response.status}).`);
    const progress = new Transform({ transform(chunk, _, done) {
      downloaded += chunk.length;
      if (downloaded > asset.size) {
        done(new Error(`${asset.name} exceeded the expected download size.`));
        return;
      }
      hash.update(chunk);
      report(downloaded);
      done(null, chunk);
    } });
    await pipeline(response.body, progress, createWriteStream(partial, { flags: 'wx' }));
    if (downloaded !== asset.size || hash.digest('hex') !== asset.hash) throw new Error(`Download check failed for ${asset.name}. Try setup again.`);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true }).catch(() => {});
  }
}

async function installProgram(asset, report) {
  if (await exists(runtimeFile(asset))) {
    report(asset.size);
    return;
  }
  const staging = await mkdtemp(join(runtime, 'unpack-'));
  const archive = join(staging, asset.name);
  const folder = join(staging, 'runtime');
  try {
    await download(asset, archive, report);
    await mkdir(folder);
    await run(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', folder], { windowsHide: true, timeout: 600_000 });
    await access(join(folder, asset.executable));
    try {
      await rename(folder, dirname(runtimeFile(asset)));
    } catch (error) {
      if (!await exists(runtimeFile(asset))) throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

let visionProcess;
let visionEndpoint;
const stopSignals = ['SIGINT', 'SIGBREAK'];
const localAgent = new Agent();

// Some Node versions apply environment proxy settings to fetch, even for loopback.
export async function localFetch(url, { method, headers, body, signal } = {}) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1') {
    throw new Error('The local decision runtime must use loopback.');
  }
  return new Promise((resolve, reject) => {
    const req = request(endpoint, { method, headers, signal, agent: localAgent }, (res) => {
      const status = res.statusCode;
      if (status < 200 || status > 599) {
        res.resume();
        reject(new Error('The local decision runtime returned an invalid HTTP status.'));
        return;
      }
      if ([204, 205, 304].includes(status)) {
        res.resume();
        resolve(new Response(null, { status }));
        return;
      }
      resolve(new Response(Readable.toWeb(res), { status }));
    });
    req.once('error', reject);
    req.end(body);
  });
}

async function freePort() {
  const socket = createServer();
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function startVision() {
  const port = await freePort();
  const host = `127.0.0.1:${port}`;
  const child = spawn(runtimeFile(ollama), ['serve'], {
    cwd: dirname(runtimeFile(ollama)), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, OLLAMA_HOST: host, OLLAMA_MODELS: ollamaModels, OLLAMA_NO_CLOUD: '1', OLLAMA_ORIGINS: '',
      OLLAMA_NUM_PARALLEL: '1', OLLAMA_KEEP_ALIVE: '0' }
  });
  child.unref();
  visionProcess = child;
  let stopped = false;
  function onSignal(signal) {
    child.kill();
    if (process.listenerCount(signal) === 1) process.exit(128 + constants.signals[signal]);
  }
  function onStop() {
    stopped = true;
    for (const signal of stopSignals) process.off(signal, onSignal);
    if (visionProcess === child) visionProcess = visionEndpoint = undefined;
  }
  for (const signal of stopSignals) process.on(signal, onSignal);
  child.once('error', onStop);
  child.once('exit', onStop);
  const url = `http://${host}`;
  for (let attempt = 0; attempt < 80 && !stopped; attempt += 1) {
    const version = await localFetch(`${url}/api/version`, { signal: AbortSignal.timeout(500) })
      .then((response) => response.ok ? response.json() : null).catch(() => null);
    if (version?.version === ollama.directory.slice(1) && !stopped) return url;
    await delay(250);
  }
  child.kill();
  throw new Error('The local decision runtime could not start. Check the Windows GPU driver and try setup again.');
}

export function localVisionEndpoint() {
  if (!localSupported) return Promise.reject(new Error('The local decision runtime is available on Windows x64.'));
  if (!visionEndpoint) {
    const startup = startVision();
    visionEndpoint = startup;
    startup.catch(() => {
      if (visionEndpoint === startup) visionEndpoint = undefined;
    });
  }
  return visionEndpoint;
}

process.on('exit', () => visionProcess?.kill());

async function pullDecision(report) {
  if (await decisionReady()) {
    report(decisionBytes);
    return;
  }
  const url = await localVisionEndpoint();
  const response = await localFetch(`${url}/api/pull`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: localVisionModel, runner: 'llamacpp' }), signal: AbortSignal.timeout(60 * 60_000)
  });
  if (!response.ok || !response.body) throw new Error(`Could not download ${localVisionModel} (HTTP ${response.status}).`);
  const decoder = new TextDecoder();
  const blobs = new Map();
  let pending = '';
  let success = false;
  function readProgress(line) {
    if (!line.trim()) return;
    const event = JSON.parse(line);
    if (event.error) throw new Error(`Could not download ${localVisionModel}: ${event.error}`);
    if (event.digest && Number.isFinite(event.completed)) {
      blobs.set(event.digest, event.completed);
      report(Math.min(decisionBytes, [...blobs.values()].reduce((sum, size) => sum + size, 0)));
    }
    if (event.status === 'success') success = true;
  }
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) readProgress(line);
  }
  readProgress(pending + decoder.decode());
  if (!success) throw new Error(`The ${localVisionModel} download was interrupted. Try setup again.`);
  if (!await decisionReady()) throw new Error(`The downloaded ${localVisionModel} does not match the supported Windows model.`);
  report(decisionBytes);
}

export async function installLocalRuntime(onProgress) {
  if (!localSupported) throw new Error('Automatic local setup is available on Windows x64.');
  await Promise.all([mkdir(models, { recursive: true }), mkdir(runtime, { recursive: true })]);
  const drive = await statfs(localHome);
  // Count what is still missing, including archives and expanded programs during installation.
  const missingWeights = await Promise.all(modelFiles.map(async (asset) => await rightSize(join(models, asset.name), asset.size) ? 0 : asset.size));
  const missingRuntime = await Promise.all([diffusion, ollama].map(async (asset) => await exists(runtimeFile(asset)) ? 0 : asset.size * 3));
  const missingDecision = await decisionReady() ? 0 : decisionBytes;
  if (drive.bavail * drive.bsize < [...missingWeights, ...missingRuntime, missingDecision].reduce((sum, size) => sum + size, 0) + 1_000_000_000) {
    throw new Error('There is not enough free disk space to install local models. Free up space and try again.');
  }
  const progress = new Map();
  const report = (name) => (bytes) => {
    progress.set(name, bytes);
    onProgress?.([...progress.values()].reduce((sum, size) => sum + size, 0));
  };
  const jobs = await Promise.allSettled([
    ...modelFiles.map((asset) => download(asset, join(models, asset.name), report(asset.name))),
    installProgram(diffusion, report(diffusion.name)),
    installProgram(ollama, report(ollama.name)).then(() => pullDecision(report(localVisionModel)))
  ]);
  const blocked = jobs.find((job) => job.status === 'rejected');
  if (blocked) throw blocked.reason;
}
