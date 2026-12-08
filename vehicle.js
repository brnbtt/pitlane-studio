import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { azureHeaders } from './azure-auth.js';
import { decisionAnswers, decisionRequest, decisionService, vehicleRecognitionModel } from './decision-models.js';

// Optional vehicle recognition gets typed answers from a decision model: the make, the model
// family and the body style.
// The choice lists come from the FIPE catalog (Brazil), which is free and needs no key.
const catalogBase = (process.env.VEHICLE_CATALOG_URL?.trim() || 'https://fipe.parallelum.com.br/api/v1/carros').replace(/\/+$/, '');
// A second, independent catalog service. The free FIPE endpoints throttle anonymous traffic; when
// the first one answers 429 the studio still gets the same brand codes and model names from here.
const fallbackSetting = process.env.VEHICLE_CATALOG_FALLBACK_URL?.trim();
const fallbackBase = fallbackSetting === 'off' ? '' : (fallbackSetting || 'https://brasilapi.com.br/api/fipe').replace(/\/+$/, '');
// A local snapshot of the catalog, written by `npm run refresh-catalog`. When it exists the studio
// never calls the catalog API, so rate limits and offline use stop mattering.
const catalogFileSetting = process.env.VEHICLE_CATALOG_FILE?.trim();
export const catalogFilePath = catalogFileSetting === 'off'
  ? ''
  : catalogFileSetting
    ? resolve(catalogFileSetting)
    : fileURLToPath(new URL('./.cache/fipe-catalog.json', import.meta.url));

// The decision API takes JPEG or PNG, 280 to 1568 pixels per side. Photos are resized here so a
// phone photo of any size is accepted.
const PHOTO_MAX = 1568;
const PHOTO_MIN = 280;
const MAKES_TTL = 12 * 60 * 60 * 1000;
const MODELS_TTL = 6 * 60 * 60 * 1000;
// Below these answers the studio says it could not recognize the car instead of filling a guess.
const MIN_CAR = 0.5;
const MIN_MAKE = 0.25;
const MIN_MODEL = 0.25;
const MIN_BODY = 0.7;
const MAX_OPTIONS = 255;

// Errors carry the HTTP status the route returns, the same way RequestError does in server.js.
class VehicleError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// FIPE names carry trim and engine words after the model ("GOL SPECIAL 1.0", "ONIX HATCH 100
// Anos 1.0"). The model is the first word, except for a letter code plus a bare number ("C 200",
// "RX 7"), where the number belongs to the name. Grouping by this base keeps every model in the
// question: a make can list 300 trims that collapse into a handful of families.
const TRIM_WORDS = new Set([
  'GLS', 'GLX', 'GLI', 'GL', 'GTI', 'GT', 'EX', 'EXL', 'LX', 'LE', 'SE', 'SEL', 'XLS', 'XEI', 'XLE', 'XLX',
  'LS', 'LT', 'LTZ', 'DLX', 'DL', 'CL', 'CD', 'CS', 'CE', 'DX', 'PREMIUM', 'AUT', 'AUTOMATICO', 'MEC',
  'SPECIAL', 'COMPLETE', 'COMFORT', 'COMFORTLINE', 'HIGHLINE', 'TRENDLINE', 'DRIVE', 'TREKKING',
  'ATTRACTIVE', 'AUDACE', 'IMPETUS', 'TRIBUTO', 'ENDURANCE', 'FREEDOM', 'LONGITUDE', 'S', 'SL', 'SLE',
  'ACTIV', 'EUV', 'PRO', 'LIMITED', 'SIGNATURE', 'CUSTOM', 'PRIME', 'STREET', 'XTREME', 'AWD', 'FLEX',
  'TURBO', 'SED', 'SEDAN', 'HATCH', 'COUPE', 'FURGAO', 'JIPE', 'PICKUP', 'CAB'
]);
// Names whose model is two or three words in the catalog ("Grand Siena", "Land Cruiser", "New
// Beetle"). Every other family is the first word alone, so trims never leak into the label.
const EXTENDED_GROUPS = new Set(['CLUB', 'DEL', 'GRAND', 'LAND', 'NEW', 'RANGE', 'SANTA', 'SPACE']);

function words(name) {
  return String(name).trim().toUpperCase().split(/\s+/).filter(Boolean)
    .map((word) => word.replace(/[/.]+$/u, ''));
}

export function modelGroup(name) {
  const tokens = words(name);
  if (!tokens.length) return '';
  const [first, second = ''] = tokens;
  const secondName = second.split(/[^\p{L}]+/u).find(Boolean) ?? '';
  let key = first;
  // "C 200", "RX 7", "A 10": the number completes the model name.
  if (/^\p{Lu}{1,3}$/u.test(first) && /^\d{1,3}$/.test(second)) key = `${first} ${second}`;
  // "Santa Fe" and "Santa Cruz" are different cars; keep the shared second word in the key so
  // they never collapse into a label like "Santa". A second word such as "FE/GLS" is read by its
  // first part, so a catalog quirk does not split the model.
  else if (EXTENDED_GROUPS.has(first) && secondName && !/\d/.test(second) && !isTrim(secondName)) {
    key = `${first} ${secondName}`;
  }
  return normalizeGroup(key);
}

// Land Rover's catalog abbreviates the same family several ways; fold them into one option.
const MODEL_ALIASES = {
  'RANGE R': 'RANGE ROVER',
  'RANGE.R': 'RANGE ROVER',
  'NEW RANGE': 'RANGE ROVER'
};

function normalizeGroup(key) {
  if (MODEL_ALIASES[key]) return MODEL_ALIASES[key];
  if (/^DISCOVERY\d*$/.test(key)) return 'DISCOVERY';
  if (/^DEF(?:E|ENDER| 90)?$/.test(key)) return 'DEFENDER';
  return key;
}

function isTrim(word) {
  return word.split(/[^\p{L}]+/u).some((part) => part && TRIM_WORDS.has(part));
}

// The label starts with the group key. Only a known multiword name may take one or two more
// words, and never a trim or an engine figure.
export function modelGroupLabel(group, names) {
  const key = words(group);
  const list = names.map(words).filter((tokens) => tokens.length);
  if (!list.length) return '';
  const kept = key.slice();
  if (EXTENDED_GROUPS.has(key[0])) {
    while (kept.length < 3) {
      const candidate = list[0][kept.length];
      if (!candidate || /\d/.test(candidate) || isTrim(candidate)) break;
      if (!list.every((tokens) => tokens[kept.length] === candidate)) break;
      kept.push(candidate);
    }
  }
  return prettyFamily(kept.join(' '));
}

function titlePart(part) {
  // Two-letter and single-letter segments are acronyms: CR-V stays CR-V, T-CROSS becomes T-Cross.
  if (part.length <= 2 && /^\p{Lu}+$/u.test(part)) return part;
  return part.charAt(0).toLocaleUpperCase('pt-BR') + part.slice(1).toLocaleLowerCase('pt-BR');
}

export function prettyModel(name) {
  return String(name).trim().split(/\s+/).filter(Boolean)
    .map((word) => (/\d/.test(word) ? word : word.split('-').map(titlePart).join('-')))
    .join(' ');
}

// FIPE writes "RX 7"; the manufacturer writes "RX-7". Only these two-letter sports codes use a
// hyphen; Mercedes writes "C 200" with a space, so that stays as it is.
const HYPHENATED_CODES = new Set(['RX', 'MX', 'MR']);

export function prettyFamily(family) {
  const pretty = prettyModel(family);
  const [code] = family.split(' ');
  return /^\p{Lu}{1,3} \d{1,3}$/u.test(family) && HYPHENATED_CODES.has(code) ? pretty.replace(' ', '-') : pretty;
}

const MAKE_OVERRIDES = {
  'GM - Chevrolet': 'Chevrolet',
  'VW - VolksWagen': 'Volkswagen',
  'Kia Motors': 'Kia',
  'Caoa Chery/Chery': 'Chery',
  'Caoa Chery': 'Chery',
  'Caoa Changan': 'Changan',
  Mclaren: 'McLaren'
};
const MAKE_ACRONYMS = {
  MG: 'MG', BYD: 'BYD', GWM: 'GWM', JAC: 'JAC', GAC: 'GAC', BMW: 'BMW', MINI: 'MINI', RAM: 'RAM',
  TAC: 'TAC', IVECO: 'IVECO', BAIC: 'BAIC', NETA: 'NETA', SERES: 'SERES', RELY: 'RELY', CHANA: 'CHANA',
  ZEEKR: 'ZEEKR', LIFAN: 'LIFAN', FOTON: 'FOTON', HAFEI: 'Hafei', JINBEI: 'Jinbei', DFSK: 'DFSK',
  'GREAT WALL': 'Great Wall'
};

export function prettyMake(name) {
  const trimmed = String(name).trim();
  if (MAKE_OVERRIDES[trimmed]) return MAKE_OVERRIDES[trimmed];
  const acronym = MAKE_ACRONYMS[trimmed.toUpperCase()];
  if (acronym) return acronym;
  return trimmed.split(/\s+/).map((word) => word.split('-').map(titlePart).join('-')).join(' ');
}

// Groups a make's raw FIPE names into model families. Every name lands in a group, and every
// group gets a label; a catalog with hundreds of trims collapses into a handful of options.
export function groupFamilies(names) {
  const groups = new Map();
  for (const name of names) {
    const value = String(name ?? '').trim();
    const group = modelGroup(value);
    if (!group) continue;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(value);
  }
  const labels = [];
  for (const [group, members] of groups) {
    const label = modelGroupLabel(group, members);
    if (label) labels.push(label);
  }
  if (labels.length !== groups.size) throw new Error('Two model groups produced the same label.');
  return labels.sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

async function getJson(url) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(10_000)
    });
  } catch {
    throw new VehicleError(502, 'Could not load the car catalog. Check the connection and try again.');
  }
  if (response.status === 429) throw new VehicleError(429, 'The car catalog rate limit was reached. Try again in a minute.');
  if (!response.ok) throw new VehicleError(502, `The car catalog answered ${response.status}. Try again in a moment.`);
  try {
    return await response.json();
  } catch {
    throw new VehicleError(502, 'The car catalog returned unreadable data. Try again.');
  }
}

let makesCache;
const familiesCache = new Map();
let localCatalog;

export function readVehicleCatalog(data) {
  const catalog = new Map();
  for (const entry of Array.isArray(data?.makes) ? data.makes : []) {
    const code = String(entry?.code ?? '');
    const name = prettyMake(entry?.name ?? '');
    const models = Array.isArray(entry?.models) ? entry.models.map((model) => String(model ?? '')).filter(Boolean) : [];
    if (/^\d+$/.test(code) && name && models.length) catalog.set(code, { code, name, models });
  }
  return catalog.size ? catalog : null;
}

// Read once per process. A missing, unreadable or partial file simply falls back to the API.
async function loadLocalCatalog() {
  if (localCatalog !== undefined) return localCatalog;
  if (!catalogFilePath) {
    localCatalog = null;
    return localCatalog;
  }
  try {
    localCatalog = readVehicleCatalog(JSON.parse(await readFile(catalogFilePath, 'utf8')));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Local car catalog ignored: ${error.message}`);
    localCatalog = null;
  }
  return localCatalog;
}

async function fetchMakesOnline() {
  const fromFipe = (rows) => rows.map((row) => ({ code: String(row?.codigo ?? ''), name: prettyMake(row?.nome ?? '') }))
    .filter((make) => /^\d+$/.test(make.code) && make.name);
  const fromBrasilApi = (rows) => rows.map((row) => ({ code: String(row?.valor ?? ''), name: prettyMake(row?.nome ?? '') }))
    .filter((make) => /^\d+$/.test(make.code) && make.name);
  let value = [];
  let failure;
  try {
    const rows = await getJson(`${catalogBase}/marcas`);
    if (Array.isArray(rows)) value = fromFipe(rows);
  } catch (error) {
    failure = error;
  }
  if (!value.length && fallbackBase) {
    try {
      const rows = await getJson(`${fallbackBase}/marcas/v1/carros`);
      if (Array.isArray(rows)) value = fromBrasilApi(rows);
    } catch (error) {
      failure = failure ?? error;
    }
  }
  if (!value.length) throw failure ?? new VehicleError(502, 'The car catalog returned no makes. Try again.');
  return value.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

async function fetchModelNames(code) {
  let names = [];
  let failure;
  try {
    const body = await getJson(`${catalogBase}/marcas/${encodeURIComponent(code)}/modelos`);
    if (Array.isArray(body?.modelos)) names = body.modelos.map((row) => row?.nome ?? '');
  } catch (error) {
    failure = error;
  }
  if (!names.length && fallbackBase) {
    try {
      const rows = await getJson(`${fallbackBase}/veiculos/v1/carros/${encodeURIComponent(code)}`);
      if (Array.isArray(rows)) names = rows.map((row) => row?.modelo ?? '');
    } catch (error) {
      failure = failure ?? error;
    }
  }
  if (!names.length) throw failure ?? new VehicleError(502, 'The car catalog returned no models for this make. Try again.');
  return names.filter(Boolean);
}

function familiesFor(names) {
  const value = groupFamilies(names);
  // The decision API takes at most 255 options. Grouping keeps every family; if a catalog ever
  // grows past that, stop with a clear message instead of dropping models in silence.
  if (!value.length) throw new VehicleError(502, 'The car catalog returned no models for this make. Try again.');
  if (value.length > MAX_OPTIONS - 1) {
    throw new VehicleError(422, 'The car catalog has too many model families for this make. Type the make and model instead.');
  }
  return value;
}

async function catalogMakes() {
  const local = await loadLocalCatalog();
  if (local) {
    return [...local.values()].map(({ code, name }) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  if (makesCache && Date.now() < makesCache.until) return makesCache.value;
  const value = await fetchMakesOnline();
  makesCache = { until: Date.now() + MAKES_TTL, value };
  return value;
}

async function catalogFamilies(code) {
  const cached = familiesCache.get(code);
  if (cached && Date.now() < cached.until) return cached.value;
  const local = await loadLocalCatalog();
  const entry = local?.get(String(code));
  const value = familiesFor(entry?.models ?? await fetchModelNames(code));
  familiesCache.set(code, { until: Date.now() + MODELS_TTL, value });
  return value;
}

// The make and model field searches the whole catalog, not only the make the decision model saw:
// the make names first, then one make's model families (the same labels recognition offers).
export async function catalogMakeNames() {
  return (await catalogMakes()).map(({ name }) => name);
}

export async function catalogMakeModels(makeName) {
  const wanted = String(makeName ?? '').trim().toLowerCase();
  const make = wanted && (await catalogMakes()).find(({ name }) => name.toLowerCase() === wanted);
  if (!make) throw new VehicleError(404, 'This make is not in the car catalog.');
  return { make: make.name, models: await catalogFamilies(make.code) };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function withRetry(run, tries = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= tries) throw error;
      await sleep(5000 * attempt);
    }
  }
}

// Used by `npm run refresh-catalog`: fetches every make and its raw model names. A make that keeps
// failing keeps the previous snapshot entry instead of disappearing from the local file.
export async function fetchCatalogSnapshot({ previous = null, onProgress, pause = 1200 } = {}) {
  const makes = await fetchMakesOnline();
  const kept = new Map(Array.isArray(previous?.makes) ? previous.makes.map((entry) => [String(entry?.code ?? ''), entry]) : []);
  const snapshot = { source: 'FIPE', fetchedAt: new Date().toISOString(), makes: [] };
  for (const [index, make] of makes.entries()) {
    let models = [];
    let failure;
    try {
      models = await withRetry(() => fetchModelNames(make.code));
    } catch (error) {
      failure = error;
      const saved = kept.get(make.code)?.models;
      models = Array.isArray(saved) ? saved : [];
    }
    snapshot.makes.push({ code: make.code, name: make.name, models });
    onProgress?.({ index: index + 1, total: makes.length, make, models: models.length, error: failure });
    if (pause && index < makes.length - 1) await sleep(pause);
  }
  return snapshot;
}

async function decisionJpeg(file) {
  let prepared;
  try {
    prepared = await sharp(Buffer.from(await file.arrayBuffer())).rotate()
      .resize({ width: PHOTO_MAX, height: PHOTO_MAX, fit: 'inside' })
      .jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new VehicleError(400, 'That photo could not be opened. Choose it again.');
  }
  // An extreme panorama can leave the short side under the API minimum; pad it with white instead
  // of scaling the car down, which would keep it under the minimum.
  if (Math.min(prepared.info.width, prepared.info.height) < PHOTO_MIN) {
    const padX = Math.max(0, PHOTO_MIN - prepared.info.width);
    const padY = Math.max(0, PHOTO_MIN - prepared.info.height);
    try {
      prepared = await sharp(prepared.data).extend({
        left: Math.floor(padX / 2), right: Math.ceil(padX / 2),
        top: Math.floor(padY / 2), bottom: Math.ceil(padY / 2),
        background: '#ffffff'
      }).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
    } catch {
      throw new VehicleError(400, 'That photo is too narrow for the decision model. Choose another photo.');
    }
  }
  return prepared.data;
}

async function decide({ service, headers, onDecision }, stateFor, questions, jpegs) {
  const body = decisionRequest(service, stateFor, questions, jpegs);
  let response;
  const started = performance.now();
  try {
    response = await (service.fetch ?? fetch)(service.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(service.protocol === 'ollama' ? 120_000 : 30_000)
    });
  } catch {
    if (service.protocol === 'ollama') throw new VehicleError(502, 'The local decision model did not respond. Try detecting again.');
    throw new VehicleError(502, 'Could not reach the decision model. Check the connection and try again.');
  }
  if (!response.ok) {
    if (service.protocol === 'ollama') throw new VehicleError(502, `The local decision model could not read this photo set (HTTP ${response.status}).`);
    if (service.relay && [401, 403].includes(response.status)) throw new VehicleError(403, 'Foundry access changed. Check this workstation’s approval status.');
    if ([401, 403].includes(response.status)) {
      throw new VehicleError(502, service.azure
        ? 'Azure denied the decision request. Check the resource key or the Azure CLI account’s inference access.'
        : 'OpenCode Go denied the decision request. Check OPENCODE_API_KEY in .env.');
    }
    if (response.status === 404 && service.azure) throw new VehicleError(502, `Azure could not find “${service.deployment}” at the configured decision endpoint.`);
    if (response.status === 429) throw new VehicleError(429, 'The decision model limit was reached. Try again later.');
    if (response.status === 413) throw new VehicleError(422, 'That photo is too large for the decision model. Choose a smaller photo.');
    if (response.status === 400) throw new VehicleError(422, 'The decision model declined this photo. Use a JPEG or PNG with the whole car in frame.');
    throw new VehicleError(502, 'The decision model is unavailable. Try again later.');
  }
  let result;
  try {
    result = await response.json();
  } catch {
    throw new VehicleError(502, 'The decision model returned unreadable data.');
  }
  const answers = decisionAnswers(service.protocol, result);
  if (!answers || typeof answers !== 'object') {
    throw new VehicleError(502, 'The decision model returned no answer.');
  }
  onDecision?.(result, performance.now() - started);
  // Photo angles are a bonus: a model that skips them still identifies the car. Every other answer
  // is required, in every protocol: a missing one would otherwise read as "no car in the photo".
  // The value is checked, not the `type` field, so a provider that renames its envelope still passes.
  const unanswered = Object.entries(questions).some(([name, question]) => {
    // Angles, the same-car question, the body style and the family are optional: each has a
    // designed "unknown" answer downstream (null body, null family, null sameModel), so a silent
    // model must not throw away a recognition the studio already paid for.
    if (name.startsWith('angle_') || ['same_model', 'body', 'model', 'plates', 'roof', 'tint'].includes(name)) return false;
    const answer = answers[name];
    return question.type === 'noul' ? !Number.isFinite(Number(answer?.noul)) : typeof answer?.choice !== 'string';
  });
  if (unanswered) {
    throw new VehicleError(422, 'The decision model did not answer all questions. Try a clearer photo or another model.');
  }
  return answers;
}

const round = (value) => Math.round(value * 100) / 100;

// The camera angle of each photo, so the studio stops guessing angles from file names. `angles` is
// the catalog's VIEW_ANGLES. It is its own decision call: the Foundry relay takes at most four
// questions per call, which the car questions already use. A failed angle call only loses the
// angles, never the car. Five choices make a 0.35 top pick worth applying, and the studio can still
// correct it by hand.
const MIN_ANGLE = 0.35;

// The catalog prompts describe the angle to draw; classification needs what the photo looks like.
// A real street photo of a car almost side-on with a sliver of headlight must read as side, not
// front34, which is why these are separate texts and the tie-break sits in the instructions.
const ANGLE_CRITERIA = {
  side: 'Seen from the side, roughly side-on. A small part of the front or rear may also show, but the side fills the view.',
  front34: 'The front face and one side are both clearly visible, the camera well off the nose (roughly 30 to 60 degrees).',
  rear34: 'The rear and one side are both clearly visible, the camera well off the tail (roughly 30 to 60 degrees).',
  front: 'Facing the front of the car head-on; the sides are barely visible.',
  rear: 'Facing the rear of the car head-on; the sides are barely visible.'
};
const angleQuestion = (index) => `From which camera angle is the car in \`photos[${index}]\` photographed? Judge the real photo, not an ideal studio shot. If the car is mostly side-on with only a sliver of the front or rear, answer side.`;
const angleLog = (answer) => `${answer?.choice ?? 'none'} ${round(Number(answer?.confidence) || 0)}`;

async function readPhotoAngles(request, angles, jpegs) {
  if (!angles?.length || !jpegs.length) return undefined;
  try {
    const answers = await decide(request, (references) => ({ market: 'Brazil', photos: references }), angleQuestions(angles, jpegs.length), jpegs);
    // One line per call so a wrong angle can be traced to the model's confidence.
    console.log(`Photo angles: ${jpegs.map((_, index) => angleLog(answers?.[`angle_${index}`])).join(', ')}`);
    return readAngles(answers, angles, jpegs.length);
  } catch (error) {
    // Message only: a failed angle call must never leak photo data or break car recognition.
    console.warn(`Photo angles unavailable: ${error.message}`);
    return undefined;
  }
}
function angleQuestions(angles, count) {
  if (!angles?.length) return {};
  // Keep the catalog ids exactly as passed in; an id with no classification text falls back to prompt.
  const criteria = Object.fromEntries(angles.map(({ id, prompt }) => [id, ANGLE_CRITERIA[id] ?? prompt]));
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`angle_${index}`, {
    type: 'choice',
    instructions: angleQuestion(index),
    criteria
  }]));
}
function readAngles(answers, angles, count) {
  if (!angles?.length) return undefined;
  const ids = new Set(angles.map(({ id }) => id));
  return Array.from({ length: count }, (_, index) => {
    const answer = answers?.[`angle_${index}`];
    return ids.has(answer?.choice) && Number(answer?.confidence) >= MIN_ANGLE ? answer.choice : null;
  });
}

// Two photos of the same model can be different units, angles or colors. The question asks about
// the model, never the physical car, or a legitimate front and rear of one up! reads as a mismatch.
const SAME_MODEL_QUESTION = 'Do all the photos in `photos` show the same car model (same make, model and generation), even if they are different units or photographed from different angles? Ignore color, trim and condition.';

// Whether the car carries a plate decides the whole plate paragraph in the prompt: describing a
// PITLANE plate is what makes a model paint one on a car that has none.
const PLATE_QUESTION = 'Which license plates are visible on the car in the photos? Look at the front bumper and the rear bumper.';
const PLATE_CRITERIA = {
  none: 'No plate is visible on either bumper, or there is only an empty mount, bracket or recess.',
  front: 'A plate is visible on the front bumper only.',
  rear: 'A plate is visible on the rear bumper only.',
  both: 'A plate is visible on both bumpers.'
};
const MIN_PLATE = 0.5;
function readPlates(answers) {
  return readChoice(answers, 'plates', PLATE_CRITERIA);
}

// The photographed roof and window film are the two things the model most often "improves": it
// paints a black roof in body color and lightens dark film. Naming what the photograph actually
// shows, in the build's own words, is the cheapest way to stop that.
const ROOF_CRITERIA = {
  body: 'The roof is the car\'s body color.',
  black: 'The roof is gloss black, two-tone or a black wrap, but still painted metal.',
  glass: 'The roof is glass: a panoramic or sliding glass panel over the cabin.',
  carbon: 'The roof is carbon fiber, matte black or another non-gloss material.'
};
const TINT_CRITERIA = {
  clear: 'The side and rear windows are clear factory glass.',
  light: 'The windows have a light smoke film, the interior still clearly visible.',
  dark: 'The windows have dark film that hides the seats and headrests.'
};
function readChoice(answers, name, criteria) {
  const answer = answers?.[name];
  return Object.hasOwn(criteria, answer?.choice) && Number(answer?.confidence) >= MIN_PLATE
    ? answer.choice : null;
}

// One photo is the same car as itself; with several, an answer the model did not give is null.
function sameModelOf(answers) {
  const score = answers?.same_model?.noul;
  return Number.isFinite(Number(score)) ? round(Number(score)) : null;
}

// The runner-up answers help the studio notice an ambiguous photo. Tiny probabilities are noise.
function alternatives(answer, options) {
  return Object.entries(answer?.probabilities ?? {})
    .filter(([key]) => key !== answer?.choice && options.has(key))
    .map(([key, probability]) => ({ label: options.get(key), probability: round(Number(probability) || 0) }))
    .filter(({ probability }) => probability >= 0.1)
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 2);
}

async function decisionHeaders(service) {
  let headers;
  try {
    headers = service.azure ? await azureHeaders(service.key) : service.key ? { Authorization: `Bearer ${service.key}` } : {};
  } catch (error) {
    throw new VehicleError(503, error.message);
  }
  headers['Content-Type'] = 'application/json';
  if (service.protocol === 'jev') headers['TypeSafe-Danger-Zone-Images'] = 'true';
  return headers;
}

// "Use my product": the body kit parts a product photo can be, keyed by the catalog's part ids.
// Wheels are left out on purpose: the wheel product has its own card and never needs a guess.
export const KIT_PART_CRITERIA = {
  front: 'A front lip, front splitter or chin spoiler that mounts along the bottom edge of the front bumper.',
  skirts: 'Side skirts or side sill extensions that run along the bottom of the car between the front and rear wheels.',
  diffuser: 'A rear diffuser: a panel with vertical fins or channels that mounts under the rear bumper.',
  spoiler: 'A rear spoiler or wing that mounts on the trunk lid, the tailgate or the rear edge of the roof.',
  fenders: 'Fender flares, wheel-arch extensions or widebody fenders that go around the wheels.',
  hood: 'A hood (bonnet), for example a vented, scooped or carbon fiber hood.',
  exhaust: 'Exhaust tips, tailpipes or a muffler with visible tips.'
};
// Below this the studio leaves the photo waiting for a part instead of guessing.
const MIN_PART = 0.5;

// The render check: a vision question set that looks for the defects a generative edit actually
// makes, judged against the build the studio asked for. The focus is the build itself: are the
// requested changes there and correct, and did the edit leave everything else alone. Four
// predicates at most, one call (the relay takes at most four questions).
const VERIFY_QUESTIONS = {
  parts: 'Is a change the build asks for missing, or does a requested part look different from the build in shape, color, placement, fit or finish? A part the body hides in this view, or that appears only as a thin edge or a sliver, is not missing: judge only the portion the camera should see. A rear diffuser or exhaust tip seen from the front three-quarter or side is a sliver under the bumper, and that is correct.',
  extra: 'Did the edit change anything the build does not ask for, such as a body panel, lamp, badge, glass, trim, wheel or tire size?',
  frame: 'Is the car smaller, farther away, moved or cropped differently than in the first image?'
};
// The plate is not a build option: it follows the photographs. The check asks what the studio
// expects there, so a replaced PITLANE plate is never called a defect.
function plateInstructions(plates) {
  if (plates === 'none') return 'The photographs show no plate. Does this image show a license plate, plate lettering or a plate holder that the studio did not ask for?';
  const ends = plates === 'both' ? 'both bumpers' : plates === 'front' ? 'the front bumper' : 'the rear bumper';
  return `The build replaces the photographed plates with the black PITLANE plate on ${ends}. Does this image show a plate that is not that black PITLANE plate, or a plate on an end where the photographs show none?`;
}
const MIN_DEFECT = 0.6;
// The follow-up descriptions map the model's choices to short phrases the studio can show.
const FAULT_TEXTS = {
  missing: 'is missing',
  wrong_option: 'is the wrong option',
  wrong_place: 'sits in the wrong place',
  wrong_finish: 'has the wrong color or finish',
  wrong_shape: 'has the wrong shape or size'
};
const BEYOND_TEXTS = {
  body: 'A body panel or the paint changed without the build asking.',
  lamp: 'A lamp or light changed without the build asking.',
  badge: 'A badge or lettering changed without the build asking.',
  glass: 'The glass or windows changed without the build asking.',
  trim: 'A trim piece or grille changed without the build asking.',
  wheel: 'A wheel or tire changed without the build asking.',
  plate: 'A plate or lettering appeared without the build asking.',
  background: 'The studio floor or background changed.'
};
export async function verifyRender({ file, build, parts = [], plates = null, model = vehicleRecognitionModel, service = decisionService(model), onDecision }) {
  if (!service) throw new VehicleError(503, 'Configure a decision model in .env and restart to check a render.');
  const jpeg = await decisionJpeg(file);
  const request = { service, headers: await decisionHeaders(service), onDecision };
  // The relay's single-image shape carries the build as the `make` text, so one image and a short
  // description travel together.
  const state = (references) => ({ market: 'Brazil', preview: references[0], make: (String(build ?? '').trim() || 'the build in the studio').slice(0, 160) });
  // An unknown plate answer is no question at all: the studio cannot tell a replaced plate from a
  // phantom one, so it must not report either.
  const questions = {
    ...Object.fromEntries(Object.entries(VERIFY_QUESTIONS).map(([name, instructions]) => [name, { type: 'noul', instructions }])),
    ...(plates === 'none' || plates === 'front' || plates === 'rear' || plates === 'both'
      ? { plate: { type: 'noul', instructions: plateInstructions(plates) } }
      : {})
  };
  const answers = await decide(request, state, questions, [jpeg]);
  const issues = Object.keys(questions).filter((name) => Number(answers?.[name]?.noul) >= MIN_DEFECT);
  const detail = { part: null, beyond: null };
  // The predicates say something is wrong; one short follow-up says which part and how, so the
  // studio can write what happened instead of repeating the build. Only for the two defects whose
  // label is not already specific (a plate is a plate; framing is framing).
  const askPart = issues.includes('parts') && parts.length > 0;
  const askBeyond = issues.includes('extra');
  if (askPart || askBeyond) {
    const questions = {};
    if (askPart) {
      questions.changed = {
        type: 'choice',
        instructions: 'Which requested change from the build is the one that looks wrong in the image? Pick the single part that is missing from the place this view should show it, different or badly fitted, or none. A part the body hides here, or that appears only as a thin edge, is not missing.',
        criteria: {
          none: 'Every requested change appears as the build describes, including parts this view only partly shows.',
          ...Object.fromEntries(parts.slice(0, 24).map((entry, index) => [`part-${index}`, String(entry.label).slice(0, 60)]))
        }
      };
      questions.fault = {
        type: 'choice',
        instructions: 'How is that requested change wrong?',
        criteria: {
          missing: 'The part is absent from the place this view should show it, not merely hidden or foreshortened.',
          wrong_option: 'The part is a different option from the one the build asks for.',
          wrong_place: 'The part sits in the wrong place.',
          wrong_finish: 'The part has the wrong color or finish.',
          wrong_shape: 'The part has the wrong shape, size or proportion.'
        }
      };
    }
    if (askBeyond) {
      questions.beyond = {
        type: 'choice',
        instructions: 'What did the edit change that the build does not ask for? Pick the most visible one.',
        criteria: {
          none: 'Nothing outside the build changed.',
          body: 'A body panel or the paint.',
          lamp: 'A lamp or light.',
          badge: 'A badge or lettering.',
          glass: 'The glass, windows or mirrors.',
          trim: 'A trim piece or grille.',
          wheel: 'A wheel or tire.',
          background: 'The studio floor or background.'
        }
      };
    }
    try {
      const follow = await decide(request, state, questions, [jpeg]);
      const changed = follow?.changed?.choice;
      if (typeof changed === 'string' && changed.startsWith('part-')) {
        const part = parts[Number(changed.slice(5))];
        if (part) detail.part = { label: String(part.label), fault: Object.hasOwn(FAULT_TEXTS, follow?.fault?.choice) ? follow.fault.choice : null };
      }
      const beyond = follow?.beyond?.choice;
      if (typeof beyond === 'string' && Object.hasOwn(BEYOND_TEXTS, beyond)) detail.beyond = beyond;
    } catch {
      // A failed description never fails the check itself: the generic note still names the defect.
    }
  }
  return { issues, detail };
}

export async function identifyPart({ file, model = vehicleRecognitionModel, service = decisionService(model), onDecision }) {
  if (!service) throw new VehicleError(503, 'Configure a decision model in .env and restart to identify the part from a photo.');
  const jpeg = await decisionJpeg(file);
  const request = { service, headers: await decisionHeaders(service), onDecision };
  // The shared relay validates the state and requires a market, as in vehicle recognition.
  const answers = await decide(request, (references) => ({ market: 'Brazil', photos: references }), {
    part: {
      type: 'choice',
      instructions: 'The image `photos[0]` is a product photo of an aftermarket car part, shown on its own or fitted to a car. Which body kit part is the product?',
      criteria: { ...KIT_PART_CRITERIA, other: 'Something else: a wheel, a whole car with no single part in focus, or not a car part.' }
    }
  }, [jpeg]);
  const choice = answers?.part?.choice;
  const confidence = round(Number(answers?.part?.confidence) || 0);
  const known = typeof choice === 'string' && Object.hasOwn(KIT_PART_CRITERIA, choice);
  return { part: known && confidence >= MIN_PART ? choice : null, confidence };
}

export async function identifyVehicle({ files, bodyStyles, viewAngles, checkPhotos = false, model = vehicleRecognitionModel, onDecision,
  service = decisionService(model), offlineCatalog }) {
  if (!service) throw new VehicleError(503, 'Configure a vehicle decision model in .env and restart to recognize the car from a photo.');
  const jpegs = await Promise.all(files.map((file) => decisionJpeg(file)));
  const headers = await decisionHeaders(service);
  const request = { service, headers, onDecision };

  // The photo check answers whether the set is one car, and whether the car carries plates: the
  // studio runs it when photos are added. A single photo is trivially one car, but it still decides
  // the plate rule, which otherwise has to describe a plate the car may not have.
  if (checkPhotos) {
    // At most four questions per call on the relay: the same-car question takes one, and the rest
    // fill what room is left, in this order.
    const questions = {
      ...(jpegs.length > 1 ? { same_model: { type: 'noul', instructions: SAME_MODEL_QUESTION } } : {}),
      plates: { type: 'choice', instructions: PLATE_QUESTION, criteria: PLATE_CRITERIA }
    };
    const extras = [
      ['roof', 'What does the roof of the car in the photos look like? Judge the material, not the color of the body around it.', ROOF_CRITERIA],
      ['tint', 'How dark is the window film on the car? Judge the side windows by what shows through them.', TINT_CRITERIA]
    ];
    for (const [name, instructions, criteria] of extras) {
      if (Object.keys(questions).length >= 4) break;
      questions[name] = { type: 'choice', instructions, criteria };
    }
    const answer = await decide(request, (references) => ({ market: 'Brazil', photos: references }), questions, jpegs);
    // A missing answer is "unknown", never "different cars": the studio blocks the render on a low
    // score, and a model that skipped the question must not look like a mismatch.
    return {
      sameModel: jpegs.length > 1 ? sameModelOf(answer) : 1,
      plates: readPlates(answer),
      roof: readChoice(answer, 'roof', ROOF_CRITERIA),
      tint: readChoice(answer, 'tint', TINT_CRITERIA),
      angles: await readPhotoAngles(request, viewAngles, jpegs)
    };
  }

  const makes = offlineCatalog ? [...offlineCatalog.values()] : await catalogMakes();

  const makeCriteria = {};
  const makeOptions = new Map();
  for (const make of makes) {
    const key = `make-${make.code}`;
    makeCriteria[key] = make.name;
    makeOptions.set(key, make);
  }
  makeCriteria.other = 'A manufacturer that is not in this list.';
  // The relay takes at most 256 criteria; the catalog is far smaller, but a broken catalog should
  // fail with advice, not with a request the model declines.
  if (Object.keys(makeCriteria).length > MAX_OPTIONS) {
    throw new VehicleError(422, 'The catalog has too many makes to choose from. Type the make and model instead.');
  }
  const bodyCriteria = {};
  for (const style of bodyStyles) {
    if (style.prompt && !style.hidden) bodyCriteria[style.id] = style.prompt;
  }
  // Without this, a wagon or an MPV is forced into the closest listed body and the spoiler and
  // rear-part wording follow the wrong rear.
  bodyCriteria.other = 'None of these, or the body style is not clear in the photos.';

  const firstQuestions = {
    clear_car: {
      type: 'noul',
      instructions: 'Do the photos in `photos` show one whole car clearly enough to recognize its make and model? Judge the clearest photo and ignore detail shots.'
    },
    make: {
      type: 'choice',
      instructions: 'Which manufacturer built the car shown in `photos`? Use the photo that shows the whole car best.',
      criteria: makeCriteria
    },
    body: {
      type: 'choice',
      instructions: 'Which body style does the car in `photos` have? Use the photo that shows the roofline and the rear best; answer other when it is not clear.',
      criteria: bodyCriteria
    }
  };
  if (jpegs.length > 1) {
    firstQuestions.same_model = { type: 'noul', instructions: SAME_MODEL_QUESTION };
  } else {
    // One photo leaves a slot free in the four-question call: use it for the plates, so a car
    // photographed without one never receives the plate replacement wording.
    firstQuestions.plates = { type: 'choice', instructions: PLATE_QUESTION, criteria: PLATE_CRITERIA };
  }
  const first = await decide(request, (references) => ({ market: 'Brazil', photos: references }), firstQuestions, jpegs);
  const sameModel = jpegs.length > 1 ? sameModelOf(first) : 1;

  const carScore = Number(first?.clear_car?.noul);
  if (!(carScore >= MIN_CAR)) {
    throw new VehicleError(422, 'The decision model could not see a whole car in this photo. Use a photo with the whole car in frame.');
  }
  const makeConfidence = Number(first?.make?.confidence) || 0;
  const make = makeOptions.get(first?.make?.choice);
  if (!make || makeConfidence < MIN_MAKE) {
    throw new VehicleError(422, 'The decision model could not match this car to a make in the FIPE catalog. Type the make and model instead.');
  }
  const style = bodyStyles.find((candidate) => candidate.id === first?.body?.choice);
  const bodyConfidence = Number(first?.body?.confidence) || 0;
  const body = style && !style.hidden && bodyConfidence >= MIN_BODY ? style.id : null;

  const families = offlineCatalog ? familiesFor(make.models) : await catalogFamilies(make.code);
  const modelCriteria = {};
  const modelOptions = new Map();
  for (const [index, label] of families.entries()) {
    const key = `model-${index}`;
    modelCriteria[key] = label;
    modelOptions.set(key, label);
  }
  modelCriteria.other = 'A model that is not in this list.';

  const second = await decide(request, (references) => ({ market: 'Brazil', make: make.name, preview: references[0] }), {
    model: {
      type: 'choice',
      instructions: `Which ${make.name} model family is the car shown in \`preview\`? ${body ? 'The body style has already been read from the photos: use it to tell family variants apart (a hatchback is not the sedan version of the same name).' : 'Read the body style from the photo to tell family variants apart.'} Ignore the color, the trim and the engine of the photographed car.`,
      criteria: modelCriteria
    }
  }, [jpegs[0]]);

  // Last, so a failed car answer never spends the angle call.
  const angles = await readPhotoAngles(request, viewAngles, jpegs);
  const modelConfidence = Number(second?.model?.confidence) || 0;
  const family = modelOptions.get(second?.model?.choice) && modelConfidence >= MIN_MODEL
    ? modelOptions.get(second?.model?.choice)
    : null;
  return {
    plates: readPlates(first),
    make: make.name,
    model: family,
    vehicle: family ? `${make.name} ${family}` : make.name,
    body,
    bodyConfidence: round(bodyConfidence),
    confidence: round(family ? modelConfidence : makeConfidence),
    // The make options carry a catalog record; the studio wants the name it can show and pick.
    alternatives: family ? alternatives(second?.model, modelOptions)
      : alternatives(first?.make, new Map([...makeOptions].map(([key, option]) => [key, option.name]))),
    options: families,
    sameModel,
    angles,
    catalog: 'FIPE',
    engine: model
  };
}
