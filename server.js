import { createServer } from 'node:http';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
// iPhone photos arrive as HEIC (HEVC inside), which neither the browser nor the sharp build decodes.
import decodeHeic from 'heic-decode';
// Upload limits and the final frame are read once at startup; changing them needs a restart.
import { FINAL_FRAME, MAX_DECISION_PHOTOS, MAX_EDIT_IMAGES, MAX_GPT_EDIT_IMAGES, MAX_PHOTO_BYTES, MAX_REFERENCE_PHOTOS, PHOTO_TYPES } from './public/catalog.js';
import { finalModes, layoutCells } from './public/views.js';
import { azureHeaders } from './azure-auth.js';
import { decisionLabCatalog, decisionListCost, decisionService, labDecisionConfigured, labDecisionModel, vehicleRecognitionConfigured, vehicleRecognitionModel } from './decision-models.js';
import { catalogMakeModels, catalogMakeNames, identifyPart, identifyVehicle, verifyRender } from './vehicle.js';
import { estimateImageCost, fluxEditBody, ideogramEditRequest, modelLabCatalog, modelLabEnabled, modelLabService, sharedImageModel } from './image-model-lab.js';
import { approvedFoundryToken, foundryAccessStatus, foundryRelay, requestFoundryAccess } from './foundry-access.js';
import { compilePrompt, createBuildIR, loadSpecs, resolveProfile } from './prompt/compile.js';

// The browser always loads the current catalog, so the server validates every choice (parts,
// body styles, view angles) against the same file, reloaded whenever catalog.js changes.
// PITLANE_CATALOG lets the tests point the server at a scratch copy they can edit safely.
const catalogUrl = process.env.PITLANE_CATALOG ? pathToFileURL(process.env.PITLANE_CATALOG) : new URL('./public/catalog.js', import.meta.url);
let catalogCache = { version: '', module: null };
async function currentCatalog() {
  let version;
  try {
    const info = await stat(catalogUrl);
    version = `${info.mtimeMs}:${info.size}`;
  } catch (error) {
    console.error(`${catalogUrl.pathname} could not be read:`, error.message);
    throw new RequestError(500, 'The catalog file could not be read. Check PITLANE_CATALOG or public/catalog.js.');
  }
  if (version !== catalogCache.version) {
    try {
      catalogCache = { version, module: await import(`${catalogUrl.href}?v=${encodeURIComponent(version)}`) };
    } catch (error) {
      catalogCache = { version, module: null };
      console.error(`${catalogUrl.pathname} failed to load:`, error);
      throw new RequestError(500, 'The catalog failed to load. Fix public/catalog.js; the studio log has the error.');
    }
  }
  if (!catalogCache.module) throw new RequestError(500, 'The catalog failed to load. Fix public/catalog.js; the studio log has the error.');
  return catalogCache.module;
}

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`PORT must be a number between 0 and 65535, got "${process.env.PORT}".`);
  process.exit(1);
}
const apiKey = process.env.OPENAI_API_KEY?.trim();
const useMai = Boolean(process.env.AZURE_MAI_RESOURCE?.trim());
const prefix = useMai ? 'AZURE_MAI' : 'AZURE_OPENAI';
const azureApiKey = process.env[`${prefix}_API_KEY`]?.trim();
const azureResource = process.env[`${prefix}_RESOURCE`]?.trim() || '';
const azureDeployment = process.env[`${prefix}_DEPLOYMENT`]?.trim() || (useMai ? 'MAI-Image-2.7' : '');
// An AZURE_OPENAI_RESOURCE without a deployment can serve the model lab alone, so it does not take the
// studio away from a direct OpenAI key.
const useAzure = useMai || Boolean(azureDeployment || (!apiKey && (azureResource || azureApiKey)));
const provider = useAzure ? 'Azure AI Foundry' : 'OpenAI';
const finalModel = useAzure ? azureDeployment : process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const imageQuality = process.env.IMAGE_QUALITY?.trim() || 'low';
const azureApi = useMai ? `${azureResource}.services.ai.azure.com/mai` : `${azureResource}.openai.azure.com/openai`;
const editsUrl = useAzure ? `https://${azureApi}/v1/images/edits` : 'https://api.openai.com/v1/images/edits';
const defaultImageService = { azure: useAzure, prefix, key: useAzure ? azureApiKey : apiKey, family: useMai ? 'mai' : 'gpt', url: editsUrl };
const sharedFoundry = !useAzure && !apiKey;
const devModelsEnabled = modelLabEnabled || sharedFoundry;
// Approval also covers recognition on workstations that have their own image-only credentials.
const sharedRecognition = !vehicleRecognitionConfigured;
const sharedLabRecognition = !labDecisionConfigured;
const usesSharedAccess = sharedFoundry || sharedRecognition || (devModelsEnabled && sharedLabRecognition);
const sharedFinal = process.env.PITLANE_SHARED_FINAL?.trim() || 'MAI-Image-2.7';
const sharedDecision = 'Microsoft-Decision-1.1';
const sharedDecisionIds = [sharedDecision, 'gpt-6-luna'];

const FINAL_MODES = finalModes(MAX_DECISION_PHOTOS);

// Any flat kebab-case file directly inside public/ with one of these extensions is served.
const assetTypes = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['svg', 'image/svg+xml'],
  ['webp', 'image/webp']
]);
function assetFor(pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  const match = /^([a-z0-9][a-z0-9-]*)\.([a-z]+)$/i.exec(name);
  const type = match && assetTypes.get(match[2].toLowerCase());
  return type ? [name, type] : null;
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function configurationIssue(service = defaultImageService) {
  if (service.family === 'gpt' && !['low', 'medium', 'high'].includes(imageQuality)) {
    return 'Set IMAGE_QUALITY to low, medium or high in .env, then restart.';
  }
  if (service !== defaultImageService) return null;
  if (useAzure) {
    if (!/^[a-z0-9-]+$/i.test(azureResource) || !azureDeployment) {
      return `Set ${prefix}_RESOURCE to the resource subdomain and ${prefix}_DEPLOYMENT to the deployment name in .env, then restart.`;
    }
  } else if (!apiKey) {
    return 'Preview mode. Configure Azure AI Foundry or an OpenAI API key in .env and restart to enable rendering.';
  }
  return null;
}

async function imageServiceHeaders({ azure, key, family }) {
  if (family === 'ideogram') return { 'Api-Key': key };
  if (!azure) return { Authorization: `Bearer ${key}` };
  try {
    return await azureHeaders(key, family === 'flux');
  } catch (error) {
    throw new RequestError(503, error.message);
  }
}

function sendJson(res, status, data) {
  if (res.writableEnded) return;
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

// POST routes only accept requests made by the studio page itself (or local non-browser scripts/tests).
function assertSameOrigin(req) {
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}`) {
    throw new RequestError(403, 'Request must come from this studio.');
  }
  const site = req.headers['sec-fetch-site'];
  if (!origin && site && site !== 'same-origin' && site !== 'none') {
    throw new RequestError(403, 'Request must come from this studio.');
  }
}

async function readForm(req, limit = (2 + MAX_REFERENCE_PHOTOS + 8) * MAX_PHOTO_BYTES + 32 * 1024, tooLarge = 'The upload exceeds the limit for the photos, product images and layout.', wrongType = 'Send a car photo with the build sheet.') {
  const contentType = req.headers['content-type'] || '';
  if (!/^multipart\/form-data\b/i.test(contentType)) throw new RequestError(415, wrongType);
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) {
    req.resume();
    throw new RequestError(413, tooLarge);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      req.resume();
      throw new RequestError(413, tooLarge);
    }
    chunks.push(chunk);
  }
  try {
    return await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': contentType } }).formData();
  } catch {
    throw new RequestError(400, 'Could not read the upload. Choose the photo again.');
  }
}

function assertValidPhotos(files, { invalidMessage = 'Choose a JPEG, PNG or WebP car photo.', tooLargeMessage = 'Each photo must be no larger than 8 MB.' } = {}) {
  for (const photo of files) {
    if (!(photo instanceof File) || !PHOTO_TYPES.includes(photo.type) || !photo.size) {
      throw new RequestError(400, invalidMessage);
    }
    if (photo.size > MAX_PHOTO_BYTES) throw new RequestError(413, tooLargeMessage);
  }
}

// A four-view plan lists the 2×2 panels in sheet order as `photo:<angle>` or `generate:<angle>`.
// Studio views (`plan=studio`) redraws all four panels at studio angles from the photos.
function readViewPlan(form, photoCount, { FOUR_VIEW_PANELS, VIEW_ANGLES }) {
  const entries = form.getAll('panel');
  const studio = form.get('plan') === 'studio';
  if (studio && !entries.length) throw new RequestError(400, 'Studio views need four panels.');
  if (!entries.length) return null;
  if (entries.length !== FOUR_VIEW_PANELS.length) throw new RequestError(400, 'A four-view final needs exactly four panels.');
  const plan = entries.map((entry, index) => {
    const match = /^(photo|generate):([a-z0-9]+)$/.exec(String(entry));
    const angle = match && VIEW_ANGLES.find((candidate) => candidate.id === match[2]);
    if (!angle) throw new RequestError(400, 'Choose a valid angle for every panel.');
    return { kind: match[1], angle, position: FOUR_VIEW_PANELS[index] };
  });
  if (new Set(plan.map(({ angle }) => angle.id)).size !== plan.length) throw new RequestError(400, 'Each panel needs a different angle.');
  if (studio) {
    if (plan.some(({ kind }) => kind !== 'generate')) throw new RequestError(400, 'Studio views generate every panel.');
    plan.studio = true;
    return plan;
  }
  if (plan.filter(({ kind }) => kind === 'photo').length !== photoCount) {
    throw new RequestError(400, 'The four-view plan must place every selected photo exactly once.');
  }
  if (!plan.some(({ kind }) => kind === 'generate')) throw new RequestError(400, 'A four-view plan needs at least one generated panel.');
  return plan;
}

async function frameFinalPng(bytes, background = FINAL_FRAME.background) {
  const image = sharp(bytes);
  const { format, width, height, orientation } = await image.metadata();
  if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('Unsupported raster image.');
  if (format === 'png' && width === FINAL_FRAME.width && height === FINAL_FRAME.height && (!orientation || orientation === 1)) return bytes;
  return image.autoOrient().resize(FINAL_FRAME.width, FINAL_FRAME.height, {
    fit: 'contain', background
  }).png().toBuffer();
}

async function normalizeFinalPng(bytes) {
  const image = sharp(bytes);
  const { format, orientation } = await image.metadata();
  if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('Unsupported raster image.');
  if (format === 'png' && (!orientation || orientation === 1)) return bytes;
  return image.autoOrient().png().toBuffer();
}

// Drops the EXIF, XMP and IPTC segments of a JPEG without touching its pixels or its color profile.
function withoutPhotoTags(bytes) {
  const kept = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    // A marker may be padded with any number of extra 0xff bytes.
    if (bytes[at + 1] === 0xff) {
      at += 1;
      continue;
    }
    if (bytes[at + 1] === 0xda) break;
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    if (bytes[at + 1] !== 0xe1 && bytes[at + 1] !== 0xed) kept.push(bytes.subarray(at, end));
    at = end;
  }
  kept.push(bytes.subarray(at));
  return Buffer.concat(kept);
}

// An in-place edit comes back at the model's own size, a few pixels off the photo's aspect ratio.
// Snap it to that ratio so Compare lines up, at the resolution the model delivered. A result in
// another ratio is left alone: forcing it to fit would stretch the car.
const ASPECT_TOLERANCE = 0.02;
async function matchPhotoAspect(bytes, { width, height }, photoSize) {
  const ratio = photoSize.width / photoSize.height;
  const drift = Math.abs(width / height / ratio - 1);
  const target = Math.max(1, Math.round(width / ratio));
  if (drift > ASPECT_TOLERANCE || target === height) return normalizeFinalPng(bytes);
  return sharp(bytes).resize(width, target, { fit: 'fill' }).png().toBuffer();
}

async function bundleReferencePhotos(photos, readBuffer) {
  const width = 2304;
  const height = 1296;
  const { background } = FINAL_FRAME;
  const cells = layoutCells(photos.length, width, height, 12);
  const tiles = [];
  for (const [index, photo] of photos.entries()) {
    const { x, y, w, h } = cells[index];
    const input = await sharp(await readBuffer(photo)).autoOrient().flatten({ background })
      .resize(Math.floor(w), Math.floor(h), { fit: 'contain', background }).jpeg().toBuffer();
    tiles.push({ input, left: Math.floor(x), top: Math.floor(y) });
  }
  const sheet = await sharp({ create: { width, height, channels: 3, background } }).composite(tiles).jpeg({ quality: 92 }).toBuffer();
  return { file: new File([sheet], 'detail-references.jpg', { type: 'image/jpeg' }), width, height, buffer: sheet };
}

// Render progress keyed by client UUID, kept briefly after completion so the final poll reads cleanly.
const renderProgress = new Map();
const progressIdPattern = /^[a-z0-9-]{8,64}$/i;
function progressReporter(id, res) {
  if (typeof id !== 'string' || !progressIdPattern.test(id)) return () => {};
  const entry = { progress: { message: 'Preparing the render…' }, timer: null };
  renderProgress.set(id, entry);
  const drop = () => {
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (renderProgress.get(id) === entry) renderProgress.delete(id);
    }, 30_000);
    entry.timer.unref?.();
  };
  res.once('close', drop);
  return (progress) => { entry.progress = progress; };
}

async function requestAccess(req, res) {
  if (!usesSharedAccess) throw new RequestError(400, 'This workstation already has its own cloud credentials.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024) throw new RequestError(413, 'The approval request is too large.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Send your name to request Foundry access.');
  }
  try {
    sendJson(res, 200, await requestFoundryAccess(body?.name));
  } catch (error) {
    if (error.status) throw new RequestError(error.status, error.message);
    throw error;
  }
}

async function requireFoundryApproval() {
  try {
    return await approvedFoundryToken();
  } catch (error) {
    if (error.state === 'offline') throw new RequestError(503, 'The Foundry relay could not be reached. Check the connection and try again.');
    throw new RequestError(403, 'This workstation needs approval for Foundry. Check access status in the sidebar.');
  }
}

async function renderCar(req, res, mode) {
  const lab = mode === 'lab';
  let relayKey;
  if (sharedFoundry && !lab) relayKey = await requireFoundryApproval();
  else if (!lab) {
    const issue = configurationIssue();
    if (issue) throw new RequestError(503, issue);
  }
  const form = await readForm(req);
  const report = progressReporter(form.get('progress-id'), res);
  const output = form.get('output') ?? 'sheet';
  if (!['preview', 'sheet'].includes(output)) throw new RequestError(400, 'Choose a valid render mode.');
  const override = lab && form.has('image-model');
  // A lab model with its own credentials (Ideogram, for example) works even when the studio itself
  // renders through the shared relay.
  let service = override ? modelLabService(form.get('image-model')) : defaultImageService;
  if (sharedFoundry && (!override || !service)) {
    relayKey ??= await requireFoundryApproval();
    const selected = sharedImageModel(override ? form.get('image-model') : sharedFinal);
    service = selected && { ...selected, relay: true, key: relayKey, url: `${foundryRelay}/api/render` };
  }
  if (!service) throw new RequestError(400, 'Choose an available image editing model in the lab.');
  if (lab) {
    const issue = configurationIssue(service);
    if (issue) throw new RequestError(503, issue);
  }
  const labQuality = lab ? form.get('image-quality') : null;
  if (labQuality && !['low', 'medium', 'high'].includes(labQuality)) throw new RequestError(400, 'Choose low, medium or high quality.');
  const quality = labQuality || imageQuality;
  const model = service.id ?? finalModel;

  const references = form.getAll('reference');
  const angles = form.getAll('angle');
  const layouts = form.getAll('layout');
  if (angles.length + references.length > MAX_REFERENCE_PHOTOS) {
    throw new RequestError(400, `Choose at most ${MAX_REFERENCE_PHOTOS} additional car photos.`);
  }
  const catalog = await currentCatalog();
  const plan = readViewPlan(form, 1 + angles.length, catalog);
  if (plan?.studio && (output !== 'sheet' || angles.length || layouts.length)) {
    throw new RequestError(400, 'Studio views are made from the photos as references, without a source layout.');
  }
  const originalScene = form.get('scene') === 'original';
  if (originalScene && (plan || angles.length || layouts.length)) {
    throw new RequestError(400, 'Original photo edits a single photo. Turn off extra views for this render.');
  }
  const multiView = angles.length > 0 || (Boolean(plan) && !plan.studio);
  if (multiView && output !== 'sheet') throw new RequestError(400, 'Select additional output angles only for a final.');
  if (layouts.length !== (multiView ? 1 : 0)) {
    throw new RequestError(400, 'A multi-view final requires one source layout and its photographed angles.');
  }

  let designs = form.getAll('design');
  if (designs.length > 1) throw new RequestError(400, 'Send at most one wheel design drawing.');
  let products = form.getAll('product');
  let productParts = form.getAll('product-part');
  // A product the view cannot show has no edit in the prompt, so its photo stays home too.
  const rearHidden = form.get('rear-visible') === 'off';
  const frontOnly = form.get('front-only') === 'on';
  if (rearHidden || frontOnly) {
    const kept = productParts.map((id, index) => ({ id, file: products[index] })).filter(({ id }) => {
      const category = catalog.categories.find((entry) => entry.id === id);
      return !((rearHidden && category?.rearFaceOnly) || (frontOnly && category?.rearOnly));
    });
    productParts = kept.map(({ id }) => id);
    products = kept.map(({ file }) => file);
  }
  if (products.length && designs.length) throw new RequestError(400, 'Send either a wheel design drawing or a product image, not both.');
  if (products.length !== productParts.length) throw new RequestError(400, 'Choose which part each product replaces.');
  const productList = productParts.map((value) => {
    const part = (catalog.PRODUCT_PARTS ?? []).find(({ id }) => id === value);
    if (!part) throw new RequestError(400, 'Choose which part your product replaces.');
    return { part };
  });
  for (const [index, { part }] of productList.entries()) {
    if (productList.findIndex((other) => other.part === part) !== index) {
      throw new RequestError(400, `Send only one photo for the ${part.label.toLowerCase()}.`);
    }
  }

  const photos = [...layouts, form.get('photo'), ...angles, ...references, ...designs, ...products];
  if (service.maxImages && photos.length > service.maxImages) {
    throw new RequestError(400, `${model} edits only one image. Try one photo without product or wheel references.`);
  }
  assertValidPhotos(photos, { invalidMessage: 'Choose JPEG, PNG or WebP car photos.' });
  for (const photo of photos) {
    if (service.family !== 'gpt' && service.family !== 'ideogram' && photo.type === 'image/webp') {
      const family = service.family === 'mai' ? 'MAI' : 'FLUX';
      throw new RequestError(415, `${family} requires JPEG or PNG. Load the WebP in the design bay to convert it.`);
    }
  }

  // Decode each uploaded photo once and reuse its Buffer across metadata checks, rotation, and bundling.
  const bufferCache = new WeakMap();
  const readBuffer = async (file) => {
    if (!bufferCache.has(file)) bufferCache.set(file, Buffer.from(await file.arrayBuffer()));
    return bufferCache.get(file);
  };
  const referenceSizes = [];
  for (const photo of photos) {
    let metadata;
    try {
      metadata = await sharp(await readBuffer(photo)).metadata();
    } catch {
      metadata = null;
    }
    if (`image/${metadata?.format}` !== photo.type) throw new RequestError(400, 'One of the photos could not be opened. Choose it again.');
    referenceSizes.push(metadata);
  }

  // Rotate every photo whose EXIF carries an orientation (a model that ignores EXIF would see a phone
  // portrait lying on its side) and take the camera and GPS tags out of the rest, so the place a
  // client's car was photographed never leaves this machine.
  const mainIndex = layouts.length;
  for (const [index, original] of photos.entries()) {
    const { orientation, exif, xmp, iptc, width, height } = referenceSizes[index];
    const turned = orientation > 1;
    if (!turned && !(original.type === 'image/jpeg' && (exif || xmp || iptc))) continue;
    try {
      const bytes = await readBuffer(original);
      const type = original.type === 'image/png' ? 'image/png' : 'image/jpeg';
      let data;
      let size = { width, height };
      if (turned) {
        const upright = sharp(bytes).autoOrient().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true });
        ({ data, info: size } = await (type === 'image/png' ? upright.png() : upright.jpeg({ quality: 92 })).toBuffer({ resolveWithObject: true }));
      } else {
        data = withoutPhotoTags(bytes);
      }
      const prepared = new File([data], `${original.name.replace(/\.\w+$/, '')}.${type === 'image/png' ? 'png' : 'jpg'}`, { type });
      bufferCache.set(prepared, data);
      photos[index] = prepared;
      designs = designs.map((file) => (file === original ? prepared : file));
      products = products.map((file) => (file === original ? prepared : file));
      referenceSizes[index] = { width: size.width, height: size.height, orientation: 1 };
    } catch {
      throw new RequestError(400, 'Could not read one of the photos. Load it again.');
    }
  }

  // Bundle excess reference photos into one detail-only sheet so everything fits the model's cap.
  let detailFile;
  const imageLimit = service.family === 'gpt' ? MAX_GPT_EDIT_IMAGES : MAX_EDIT_IMAGES;
  if (photos.length > imageLimit) {
    const partImages = designs.length + products.length;
    const room = imageLimit - layouts.length - 2 - designs.length;
    if (products.length > room) {
      throw new RequestError(400, `${model} takes ${imageLimit} images per edit: with these car photos, send at most ${Math.max(0, room)} product photos.`);
    }
    const firstBundled = imageLimit - partImages - 1;
    const bundledCount = photos.length - partImages - firstBundled;
    try {
      const { file, width, height, buffer } = await bundleReferencePhotos(photos.slice(firstBundled, firstBundled + bundledCount), readBuffer);
      detailFile = file;
      bufferCache.set(file, buffer);
      photos.splice(firstBundled, bundledCount, file);
      referenceSizes.splice(firstBundled, bundledCount, { width, height });
    } catch {
      throw new RequestError(400, 'Could not open one of the detail reference photos. Choose the photos again.');
    }
  }

  // Build exact 1-based forward image manifest matching the final `photos` array sent to the model.
  const images = photos.map((file, idx) => {
    const index = idx + 1;
    if (idx < layouts.length) return { index, role: 'layout', label: plan ? '2×2 source sheet to edit in place' : `Source sheet with ${1 + angles.length} photographed panels to edit in place` };
    if (idx === mainIndex) return { index, role: 'primary', label: 'Primary car photo' };
    if (file === detailFile) return { index, role: 'detail-sheet', label: 'Detail reference sheet, for vehicle details only' };
    if (designs.includes(file)) return { index, role: 'wheel-design', label: 'Wheel spoke design drawing' };
    const prodIdx = products.indexOf(file);
    if (prodIdx >= 0) {
      const { part } = productList[prodIdx];
      return { index, role: 'product', partId: part.id, label: `Client product photo for ${part.label.toLowerCase()}` };
    }
    return { index, role: 'reference', label: 'Additional photo of the same car' };
  });

  // Compile model-tailored prompt from single-source-of-truth specs + conflict-free Build IR.
  let compiled;
  try {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form,
      output,
      viewCount: plan ? plan.length : 1 + angles.length,
      plan,
      catalog,
      specs,
      images
    });
    const profile = resolveProfile(service, { originalScene });
    compiled = compilePrompt(ir, profile);
    console.log(`Prompt [${profile}] (${compiled.prompt.length} chars) · Plates: ${ir.plates.mode}`);
  } catch (error) {
    if (error.status) throw new RequestError(error.status, error.message);
    throw error;
  }

  // Single-photo renders keep the photo's natural aspect ratio (no letterbox bars on input or
  // black pillarbox bars on output). Four-view and studio-view sheets still frame a 16:9 layout.
  const gptSingle = service.family === 'gpt' && output === 'sheet' && !originalScene && !plan && !multiView;
  const gptOriginal = service.family === 'gpt' && originalScene;
  const wideSheet = service.family === 'gpt' && output === 'sheet' && Boolean(plan || multiView);
  if (output === 'sheet' && !originalScene && (plan || multiView)) {
    try {
      const source = await frameFinalPng(await readBuffer(photos[0]));
      const framed = new Blob([source], { type: 'image/png' });
      bufferCache.set(framed, source);
      photos[0] = framed;
      referenceSizes[0] = FINAL_FRAME;
    } catch {
      throw new RequestError(400, 'Could not open the main image for the 16:9 final. Choose it again.');
    }
  }
  const photoSize = referenceSizes[mainIndex];
  // Ideogram 4.6 bills inputs above 2048x2048 pixels at the 4K tier ($0.06-$0.60 instead of $0.03-$0.22).
  const primarySize = referenceSizes[0];
  const primaryPixels = (primarySize?.width ?? 0) * (primarySize?.height ?? 0);
  if (service.family === 'ideogram' && service.cap2k && (primaryPixels > 2048 * 2048 || Math.max(primarySize?.width ?? 0, primarySize?.height ?? 0) > 4608)) {
    try {
      const pipeline = sharp(await readBuffer(photos[0])).autoOrient()
        .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true });
      const isPng = photos[0].type === 'image/png';
      const { data, info } = await (isPng ? pipeline.png() : pipeline.jpeg({ quality: 92 })).toBuffer({ resolveWithObject: true });
      const capped = new Blob([data], { type: isPng ? 'image/png' : 'image/jpeg' });
      bufferCache.set(capped, data);
      photos[0] = capped;
      referenceSizes[0] = { width: info.width, height: info.height, orientation: 1 };
    } catch {
      throw new RequestError(400, 'Could not prepare the main photo for Ideogram. Choose it again.');
    }
  }

  const primaryName = multiView ? 'source-layout' : 'car';
  report({ message: 'Waiting for the image service…' });
  // The deployed relay only accepts its own size list, so shared renders stay on "auto".
  const size = service.relay ? undefined
    : gptSingle || gptOriginal ? gptSizeFor(referenceSizes[mainIndex], model)
      : wideSheet && gptTakesAnySize(model) ? '1536x864' : undefined;
  let { png, usage, seconds } = await renderInCloud({
    service,
    prompt: compiled.prompt,
    negativePrompt: compiled.negativePrompt,
    photos,
    model,
    primaryName,
    designs,
    products,
    detailFile,
    quality,
    size,
    originalScene,
    readBuffer
  });

  report({ message: 'Preparing the finished image…' });
  let nativeSize;
  try {
    nativeSize = await sharp(png).metadata();
  } catch {
    throw new RequestError(502, 'The image service returned an unreadable image.');
  }
  const cost = estimateImageCost(model, usage, nativeSize, referenceSizes);
  if (originalScene) {
    try {
      png = await matchPhotoAspect(png, nativeSize, photoSize);
    } catch {
      throw new RequestError(502, 'The image service returned an unreadable image.');
    }
  } else if (output === 'sheet') {
    try {
      png = await normalizeFinalPng(png);
    } catch {
      throw new RequestError(502, 'The image service returned an unreadable final image.');
    }
  }
  if (cost) {
    res.setHeader('X-Pitlane-Cost-Usd', cost.usd.toFixed(5));
    if (cost.outputOnly) res.setHeader('X-Pitlane-Cost-Basis', 'output-only');
  }
  res.setHeader('X-Pitlane-Model', encodeURIComponent(model));
  if (service.family === 'gpt') res.setHeader('X-Pitlane-Quality', quality);
  res.setHeader('X-Pitlane-Seconds', seconds.toFixed(1));
  report({ message: 'Render complete.' });
  res.writeHead(200, { 'Content-Type': 'image/png' });
  res.end(png);
}

async function photosForSharedGpt(photos, readBuffer) {
  const maxBytes = 55 * 1024 * 1024;
  if (photos.reduce((sum, photo) => sum + photo.size, 0) <= maxBytes) return photos;
  const perPhoto = Math.floor(maxBytes / photos.length);
  const ready = [];
  for (const photo of photos) {
    if (photo.size <= perPhoto) {
      ready.push(photo);
      continue;
    }
    const original = await readBuffer(photo);
    const encode = (edge, quality) => sharp(original).autoOrient().resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: FINAL_FRAME.background }).jpeg({ quality }).toBuffer();
    let bytes;
    try {
      bytes = await encode(1920, 90);
      if (bytes.length > perPhoto) bytes = await encode(1024, 82);
    } catch {
      throw new RequestError(400, 'Could not prepare an image for the shared Foundry upload. Choose the photos again.');
    }
    if (bytes.length > perPhoto) throw new RequestError(413, 'The photos exceed the shared Foundry upload size. Try smaller files.');
    ready.push(new Blob([bytes], { type: 'image/jpeg' }));
  }
  return ready;
}

// gpt-image-2 and newer take any size in multiples of 16 with a ratio up to 3:1; the earlier models
// only know 3:2, 2:3 and 1:1. https://developers.openai.com/api/docs/guides/image-generation
const gptTakesAnySize = (model) => /gpt-image-(?:[2-9]|\d{2})/i.test(model);
const GPT_PIXELS = 1536 * 1024;
const multipleOf16 = (value) => Math.round(value / 16) * 16;
function gptSizeFor({ width, height } = {}, model = '') {
  if (!width || !height) return 'auto';
  const ratio = width / height;
  if (gptTakesAnySize(model)) {
    const safe = Math.min(2.9, Math.max(1 / 2.9, ratio));
    return `${multipleOf16(Math.sqrt(GPT_PIXELS * safe))}x${multipleOf16(Math.sqrt(GPT_PIXELS / safe))}`;
  }
  if (ratio >= 1.2) return '1536x1024';
  if (ratio <= 1 / 1.2) return '1024x1536';
  return '1024x1024';
}

// A failed service call explains itself in the body. Keep the status and the reason, so a 502 says
// whether it was a deployment, an unsupported size or a quota instead of a bare "unavailable".
async function upstreamFailure(response) {
  const raw = await response.text().catch(() => '');
  let reason = '';
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    reason = parsed?.error?.message ?? parsed?.error ?? parsed?.message ?? '';
  } catch { reason = ''; }
  if (typeof reason !== 'string') reason = '';
  return { status: response.status, reason: reason.replace(/\s+/g, ' ').trim().slice(0, 160), raw };
}

function upstreamError(name, { status, reason, raw }) {
  console.error(`${name} failed (${status}):`, raw.slice(0, 300));
  return reason
    ? new RequestError(502, `${name} is unavailable (${status}): ${reason}`)
    : new RequestError(502, `${name} is unavailable (${status}). Try again later.`);
}

async function renderInCloud({ service, prompt, negativePrompt, photos, model, primaryName, designs, products, detailFile, quality = imageQuality, size = 'auto', originalScene = false, readBuffer }) {
  let edit;
  let requestUrl = service.url;
  if (service.family === 'flux') {
    edit = await fluxEditBody(model, prompt, photos);
  } else if (service.family === 'ideogram') {
    ({ url: requestUrl, body: edit } = ideogramEditRequest(service, prompt, photos, { primaryName, designs, products, detailFile, originalScene, negativePrompt }));
  } else {
    edit = new FormData();
    edit.set('prompt', prompt);
    edit.set('model', model);
    const imageField = service.family === 'mai' || photos.length === 1 ? 'image' : 'image[]';
    const ready = service.relay && service.family === 'gpt' ? await photosForSharedGpt(photos, readBuffer) : photos;
    photos.forEach((photo, index) => {
      const name = index === 0 ? primaryName : designs.includes(photo) ? 'wheel-design' : products.includes(photo) ? 'product'
        : photo === detailFile ? 'detail-references' : `reference-${index}`;
      edit.append(imageField, ready[index], `${name}.${ready[index].type.split('/')[1]}`);
    });
    if (service.family === 'gpt') {
      edit.set('n', '1');
      edit.set('size', size);
      edit.set('quality', quality);
      edit.set('output_format', 'png');
    }
  }

  let result;
  let apiStarted;
  try {
    const headers = await imageServiceHeaders(service);
    if (service.family === 'flux') headers['Content-Type'] = 'application/json';
    apiStarted = performance.now();
    const response = await fetch(requestUrl, {
      method: 'POST', headers, body: edit, redirect: 'error',
      signal: AbortSignal.timeout(240_000)
    });
    if (!response.ok) {
      if (service.family === 'ideogram') {
        const raw = await response.text().catch(() => '');
        let detail = null;
        try { detail = raw ? JSON.parse(raw) : null; } catch {}
        console.error(`Ideogram ${model} failed (${response.status}):`, raw.slice(0, 500));
        if ([401, 403].includes(response.status)) throw new RequestError(502, 'Ideogram denied the edit. Check IDEOGRAM_API_KEY in .env and restart.');
        if (response.status === 402) throw new RequestError(402, 'Ideogram balance is too low for this edit. Add credits in your Ideogram account.');
        if (response.status === 422) throw new RequestError(422, 'Ideogram declined the edit for safety. Try adjusting the build or photo.');
        if (response.status === 429) throw new RequestError(429, 'Ideogram is at its rate limit. Wait a moment and try again.');
        if (response.status === 400) {
          const rawReason = detail?.error || detail?.message || detail?.detail;
          const reason = typeof rawReason === 'string' && rawReason.length > 200
            ? rawReason.slice(Math.max(0, rawReason.lastIndexOf(' - ') - 40)).trim()
            : rawReason;
          if (typeof reason === 'string' && reason && reason.length <= 200) throw new RequestError(422, `Ideogram declined the edit: ${reason}`);
          throw new RequestError(422, 'Ideogram declined the edit. Check the photo and selected model.');
        }
        const rawReason = detail?.error?.message ?? detail?.error ?? detail?.message ?? detail?.detail;
        const reason = typeof rawReason === 'string' ? rawReason.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
        throw reason
          ? new RequestError(502, `Ideogram is unavailable (${response.status}): ${reason}`)
          : new RequestError(502, `Ideogram is unavailable (${response.status}). Try again later.`);
      }
      if (service.relay && [401, 403].includes(response.status)) throw new RequestError(403, 'Foundry access changed. Check this workstation’s approval status.');
      if (service.azure && [401, 403].includes(response.status)) {
        if (service.key) throw new RequestError(502, `Azure denied the edit. Check that ${service.prefix}_API_KEY belongs to the configured resource and key access is enabled.`);
        throw new RequestError(502, 'Azure denied the edit. Check the az login account and its inference access to this Foundry resource.');
      }
      if (service.azure && response.status === 404) throw new RequestError(502, `Azure could not find the image deployment “${model}”. Check the resource and deployment names in .env.`);
      if ([401, 403].includes(response.status)) throw new RequestError(502, 'Check the studio API key and its image model access.');
      const failure = await upstreamFailure(response);
      if (response.status === 429) {
        // The relay answers 429 both for a busy minute and for a used-up daily allowance.
        throw new RequestError(429, (service.relay && failure.reason) || 'The image service is at its limit. Wait a minute and try again.');
      }
      if ([400, 413, 422].includes(response.status)) {
        throw new RequestError(422, failure.reason
          ? `The image service declined the edit: ${failure.reason}`
          : 'The image service declined the edit. Check the photo and configured model.');
      }
      throw upstreamError('The image service', failure);
    }
    result = await response.json();
  } catch (error) {
    if (error instanceof RequestError) throw error;
    if (error.name === 'TimeoutError') throw new RequestError(504, 'The render timed out. Try again later.');
    throw new RequestError(502, 'Could not reach the image service. Check the connection and try again.');
  }
  if (service.family === 'ideogram') {
    const item = result?.data?.[0];
    if (!item) throw new RequestError(502, 'Ideogram returned no concept. Try again.');
    if (item.is_image_safe === false) throw new RequestError(422, 'Ideogram withheld the edited image after its safety check.');
    if (typeof item.url !== 'string' || !/^https:\/\//i.test(item.url)) {
      throw new RequestError(502, 'Ideogram returned no downloadable image. Try again.');
    }
    let bytes;
    try {
      const download = await fetch(item.url, { signal: AbortSignal.timeout(60_000) });
      if (!download.ok) throw new Error(`Ideogram download answered ${download.status}`);
      bytes = Buffer.from(await download.arrayBuffer());
    } catch (error) {
      if (error.name === 'TimeoutError') throw new RequestError(504, 'Downloading the Ideogram image timed out. Try again.');
      throw new RequestError(502, 'Could not download the edited image from Ideogram.');
    }
    try {
      const meta = await sharp(bytes).metadata();
      if (meta.format !== 'png') bytes = await sharp(bytes).png().toBuffer();
    } catch {
      throw new RequestError(502, 'Ideogram returned an unreadable image.');
    }
    return { png: bytes, usage: result.usage, seconds: (performance.now() - apiStarted) / 1000 };
  }
  const seconds = (performance.now() - apiStarted) / 1000;
  const image = result?.data?.[0]?.b64_json;
  if (!image) throw new RequestError(502, 'The image service returned no concept. Try again.');
  return { png: Buffer.from(image, 'base64'), usage: result.usage, seconds };
}

// Shared setup for the three decision routes (vehicle recognition, render check, part classification).
async function resolveDecisionContext(mode, form, missingMessage) {
  const lab = mode === 'lab';
  const shared = lab ? sharedLabRecognition : sharedRecognition;
  let relayKey;
  if (shared) relayKey = await requireFoundryApproval();
  else if (!(lab ? labDecisionConfigured : vehicleRecognitionConfigured)) {
    throw new RequestError(503, missingMessage);
  }
  const defaultModel = shared ? sharedDecision : lab ? labDecisionModel : vehicleRecognitionModel;
  const model = lab && form.has('decision-model') ? form.get('decision-model') : defaultModel;
  const availableModels = shared ? sharedDecisionIds : decisionLabCatalog().filter(({ available }) => available).map(({ id }) => id);
  if (model !== defaultModel && !availableModels.includes(model)) {
    throw new RequestError(400, 'Choose an available decision model in the lab.');
  }
  const service = shared
    ? { relay: true, key: relayKey, protocol: model === sharedDecision ? 'microsoft' : 'luna', deployment: model, url: `${foundryRelay}/api/decision` }
    : decisionService(model);
  if (!service) throw new RequestError(503, missingMessage);
  const stats = { model, calls: 0, milliseconds: 0, cost: 0 };
  const onDecision = lab ? (response, milliseconds) => {
    const cost = decisionListCost(model, response);
    stats.calls += 1;
    stats.milliseconds += milliseconds;
    stats.cost = stats.cost === null || cost === null ? null : stats.cost + cost;
  } : undefined;
  return { lab, shared, model, service, stats, onDecision };
}

async function recognizeVehicle(req, res, mode) {
  const form = await readForm(
    req,
    MAX_DECISION_PHOTOS * MAX_PHOTO_BYTES + 16 * 1024,
    'The upload exceeds the limit for the photos.',
    'Send a car photo to recognize.'
  );
  const { lab, shared, model, service, stats, onDecision } = await resolveDecisionContext(
    mode, form, 'Configure a vehicle decision model in .env and restart to recognize the car from a photo.'
  );
  const photos = form.getAll('photo');
  if (!photos.length) throw new RequestError(400, 'Choose a JPEG, PNG or WebP car photo.');
  if (photos.length > MAX_DECISION_PHOTOS) {
    throw new RequestError(400, `Choose at most ${MAX_DECISION_PHOTOS} photos of the same car for recognition.`);
  }
  assertValidPhotos(photos);
  const { BODY_STYLES, VIEW_ANGLES } = await currentCatalog();
  const checkPhotos = form.get('check') === 'photos';
  let result;
  try {
    result = await identifyVehicle({
      files: photos, bodyStyles: BODY_STYLES, viewAngles: VIEW_ANGLES, checkPhotos, model, onDecision,
      service: shared ? service : undefined
    });
  } catch (error) {
    if (lab && error.status) {
      sendJson(res, error.status, { error: error.message, decisionLab: stats });
      return;
    }
    if (error.status) throw new RequestError(error.status, error.message);
    throw error;
  }
  if (lab) result.decisionLab = stats;
  sendJson(res, 200, result);
}

async function checkRender(req, res, mode) {
  const form = await readForm(req, 2 * MAX_PHOTO_BYTES + 64 * 1024, 'The render and its source photo exceed 16 MB.', 'Send the rendered image.');
  const { lab, service, stats, onDecision } = await resolveDecisionContext(
    mode, form, 'Configure a decision model in .env and restart to check a render.'
  );
  const photo = form.get('photo');
  const source = form.get('source');
  assertValidPhotos([photo], { invalidMessage: 'Send the rendered JPEG, PNG or WebP image.', tooLargeMessage: 'The render image exceeds 8 MB.' });
  assertValidPhotos([source], { invalidMessage: 'Send the photo or source sheet the render was made from.', tooLargeMessage: 'The source photo exceeds 8 MB.' });
  const final = String(form.get('final') ?? 'edit');
  if (!FINAL_MODES.includes(final)) throw new RequestError(400, 'Choose a valid final render.');
  let result;
  try {
    let parts = [];
    try {
      const list = JSON.parse(String(form.get('build-parts') ?? '[]'));
      if (Array.isArray(list)) parts = list
        .filter((entry) => entry && typeof entry.label === 'string' && entry.label.trim())
        .slice(0, 24)
        .map((entry) => ({ label: entry.label.trim().slice(0, 60) }));
    } catch { parts = []; }
    const plateAnswer = String(form.get('plates') ?? '');
    const plates = ['front', 'rear', 'both', 'none'].includes(plateAnswer) ? plateAnswer : null;
    result = await verifyRender({ file: photo, source, final, build: form.get('build') ?? '', parts, plates, service, onDecision });
  } catch (error) {
    if (error.status) throw new RequestError(error.status, error.message);
    console.error('Render check failed:', error);
    throw new RequestError(502, 'The decision model could not check this render.');
  }
  sendJson(res, 200, { ...result, decisionLab: lab ? stats : undefined });
}

async function recognizePart(req, res, mode) {
  const form = await readForm(req, MAX_PHOTO_BYTES + 16 * 1024, 'The product photo exceeds 8 MB.', 'Send a product photo to identify.');
  const { lab, shared, model, service, stats, onDecision } = await resolveDecisionContext(
    mode, form, 'Configure a decision model in .env and restart to identify the part from a photo.'
  );
  const photos = form.getAll('photo');
  if (photos.length !== 1) throw new RequestError(400, 'Choose one JPEG, PNG or WebP product photo.');
  assertValidPhotos(photos, { invalidMessage: 'Choose one JPEG, PNG or WebP product photo.', tooLargeMessage: 'The product photo exceeds 8 MB.' });
  let result;
  try {
    result = await identifyPart({ file: photos[0], model, service: shared ? service : undefined, onDecision });
  } catch (error) {
    if (lab && error.status) {
      sendJson(res, error.status, { error: error.message, decisionLab: stats });
      return;
    }
    if (error.status) throw new RequestError(error.status, error.message);
    throw error;
  }
  if (lab) result.decisionLab = stats;
  sendJson(res, 200, result);
}

// HEIC to JPEG for the design bay.
const MAX_HEIC_BYTES = 40_000_000;
const HEIC_NAME = /\.(heic|heif)$/i;
const HEIC_TYPES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];
async function convertPhoto(req, res) {
  const form = await readForm(req, MAX_HEIC_BYTES + 16 * 1024, 'This HEIC photo exceeds 40 MB.', 'Send a HEIC photo to convert.');
  const photo = form.get('photo');
  if (!(photo instanceof File) || !photo.size || !(HEIC_TYPES.includes(photo.type) || HEIC_NAME.test(photo.name))) {
    throw new RequestError(400, 'Choose one HEIC or HEIF photo to convert.');
  }
  if (photo.size > MAX_HEIC_BYTES) throw new RequestError(413, 'This HEIC photo exceeds 40 MB.');
  let jpeg;
  try {
    const { width, height, data } = await decodeHeic({ buffer: Buffer.from(await photo.arrayBuffer()) });
    const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    let side = 3200;
    do {
      jpeg = await sharp(pixels, { raw: { width, height, channels: 4 } })
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 92 }).toBuffer();
      side = Math.round(side * 0.75);
    } while (jpeg.length > MAX_PHOTO_BYTES && side >= 1200);
  } catch {
    throw new RequestError(422, `Could not open “${photo.name}”. Export it as JPG and try again.`);
  }
  res.writeHead(200, { 'Content-Type': 'image/jpeg' });
  res.end(jpeg);
}

const compress = promisify(gzip);
const acceptsGzip = (header) => {
  const value = String(header || '');
  const entry = value.split(',').map((part) => part.trim()).find((part) => /^gzip\b/i.test(part));
  return Boolean(entry) && !/;\s*q=0(?:\.0*)?\s*$/i.test(entry);
};
const TEXT_TYPES = /^(text\/|application\/javascript|image\/svg\+xml)/;
const assetCache = new Map();

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  try {
    const portSuffix = server.address().port === 80 ? '' : `:${server.address().port}`;
    const allowedHosts = [`127.0.0.1${portSuffix}`, `localhost${portSuffix}`];
    if (!allowedHosts.includes(String(req.headers.host || '').toLowerCase())) throw new RequestError(403, 'Use the local studio address.');
    if (!URL.canParse(req.url, 'http://localhost')) throw new RequestError(400, 'That address is not valid.');
    const url = new URL(req.url, 'http://localhost');
    const { pathname } = url;
    if (req.method === 'HEAD') req.method = 'GET';
    if (req.method === 'POST') assertSameOrigin(req);
    const mode = pathname.startsWith('/api/dev/') ? 'lab' : 'default';

    if (req.method === 'GET' && pathname === '/api/render-progress') {
      const progress = renderProgress.get(url.searchParams.get('id'))?.progress;
      if (!progress) throw new RequestError(404, 'No progress is available yet.');
      sendJson(res, 200, progress);
      return;
    }
    if (req.method === 'POST' && pathname === '/api/access/request') {
      await requestAccess(req, res);
      return;
    }
    if (req.method === 'POST' && (pathname === '/api/render' || (devModelsEnabled && pathname === '/api/dev/render'))) {
      await renderCar(req, res, mode);
      return;
    }
    if (req.method === 'GET' && devModelsEnabled && pathname === '/api/dev/models') {
      const decisionModels = sharedLabRecognition ? decisionLabCatalog().map((entry) => ({ ...entry, available: sharedDecisionIds.includes(entry.id) })) : decisionLabCatalog();
      sendJson(res, 200, {
        models: modelLabCatalog(sharedFoundry), imageQuality,
        finalModel: sharedFoundry ? sharedFinal : finalModel, decisionModels,
        decisionModel: sharedLabRecognition ? sharedDecision : labDecisionModel,
        decisionEnabled: sharedLabRecognition ? (await foundryAccessStatus()).state === 'approved' : labDecisionConfigured,
        decisionUsesApproval: sharedLabRecognition
      });
      return;
    }
    if (req.method === 'POST' && (pathname === '/api/identify-vehicle' || (devModelsEnabled && pathname === '/api/dev/identify-vehicle'))) {
      await recognizeVehicle(req, res, mode);
      return;
    }
    if (req.method === 'POST' && (pathname === '/api/identify-part' || (devModelsEnabled && pathname === '/api/dev/identify-part'))) {
      await recognizePart(req, res, mode);
      return;
    }
    if (req.method === 'POST' && (pathname === '/api/verify-render' || (devModelsEnabled && pathname === '/api/dev/verify-render'))) {
      await checkRender(req, res, mode);
      return;
    }
    if (req.method === 'GET' && (pathname === '/api/vehicle-makes' || pathname === '/api/vehicle-models')) {
      try {
        sendJson(res, 200, pathname === '/api/vehicle-makes'
          ? { makes: await catalogMakeNames() }
          : await catalogMakeModels(url.searchParams.get('make')));
      } catch (error) {
        if (error.status) throw new RequestError(error.status, error.message);
        throw error;
      }
      return;
    }
    if (req.method === 'POST' && pathname === '/api/convert-photo') {
      await convertPhoto(req, res);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/status') {
      const access = usesSharedAccess ? await foundryAccessStatus() : undefined;
      const approved = access?.state === 'approved';
      const setupMessage = sharedFoundry ? (approved ? null : 'Request approval to use Foundry.') : configurationIssue();
      sendJson(res, 200, {
        renderingEnabled: !setupMessage,
        vehicleRecognition: sharedRecognition ? approved : vehicleRecognitionConfigured,
        vehicleModel: sharedRecognition ? sharedDecision : vehicleRecognitionModel,
        labDecisionEnabled: devModelsEnabled && (sharedLabRecognition ? approved : labDecisionConfigured),
        provider: sharedFoundry ? 'Azure AI Foundry' : provider,
        model: sharedFoundry ? sharedFinal : finalModel,
        acceptsWebp: sharedFoundry ? sharedImageModel(sharedFinal)?.family === 'gpt' : !useMai,
        setupMessage,
        access,
        approvalRequiredForImages: sharedFoundry
      });
      return;
    }
    const asset = assetFor(pathname);
    if (req.method !== 'GET' || !asset) throw new RequestError(404, 'Not found.');
    const [file, type] = asset;
    const path = new URL(`./public/${file}`, import.meta.url);
    let info;
    try {
      info = await stat(path);
    } catch {
      throw new RequestError(404, 'Not found.');
    }
    const etag = `"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    res.setHeader('Cache-Control', /\.(?:html|js|css)$/i.test(file) ? 'no-cache' : 'public, max-age=3600');
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', info.mtime.toUTCString());
    res.setHeader('Vary', 'Accept-Encoding');
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304);
      res.end();
      return;
    }
    let entry = assetCache.get(file);
    if (!entry || entry.etag !== etag) {
      const raw = await readFile(path);
      const zipped = TEXT_TYPES.test(type) ? await compress(raw) : null;
      entry = { etag, raw, zipped };
      assetCache.set(file, entry);
    }
    if (entry.zipped && acceptsGzip(req.headers['accept-encoding'])) {
      res.writeHead(200, { 'Content-Type': type, 'Content-Encoding': 'gzip', 'Content-Length': entry.zipped.length });
      res.end(entry.zipped);
      return;
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': entry.raw.length });
    res.end(entry.raw);
  } catch (error) {
    if (error instanceof RequestError) {
      sendJson(res, error.status, { error: error.message });
      return;
    }
    console.error(error);
    sendJson(res, 500, { error: 'Unexpected studio error.' });
  }
});

server.on('clientError', (error, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set PORT to another port or stop the other server.` : error.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Pitlane Studio: http://localhost:${server.address().port}`);
});
