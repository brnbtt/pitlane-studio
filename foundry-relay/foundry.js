import { boundedText, HttpError, mediaType, MiB, objectWith, readBytes, readJson } from './http.js';

const west = 'https://brnbtt-pitlane-wus.services.ai.azure.com';
const westOpenAI = 'https://brnbtt-pitlane-wus.openai.azure.com';
const west3OpenAI = 'https://brnbtt-pitlane-test-wus3.openai.azure.com';
const imageModels = new Map([
  ...['MAI-Image-2.7', 'MAI-Image-2.7-Flash', 'MAI-Image-2.6', 'MAI-Image-2.6-Flash']
    .map((id) => [id, { family: 'mai', url: `${west}/mai/v1/images/edits` }]),
  ...['gpt-image-2', 'gpt-image-1-mini', 'gpt-image-1.5', 'gpt-image-2.5-flare']
    .map((id) => [id, { family: 'gpt', url: `${west3OpenAI}/openai/v1/images/edits` }]),
  ...[['FLUX.2-pro', 'flux-2-pro'], ['FLUX.2-flex', 'flux-2-flex']].map(([id, path]) => [id, {
    family: 'flux', url: `${west}/providers/blackforestlabs/v1/${path}?api-version=preview`
  }])
]);
const decisionModels = new Map([
  ['Microsoft-Decision-1.1', {
    protocol: 'systemone', deployment: 'pitlane-decision-1-1', url: `${west}/providers/microsoft/v1/systemone`
  }],
  ['gpt-6-luna', {
    protocol: 'luna', deployment: 'gpt-6-luna', url: `${westOpenAI}/openai/v1/decisions`
  }]
]);

const MAX_IMAGES = 5;
const MAX_GPT_IMAGES = 16;
const MAX_IMAGE_BYTES = 8 * MiB;
// The deployed Functions host accepts up to 56 MiB per request, including multipart overhead.
const MAX_MULTIPART_BYTES = 56 * MiB;
const MAX_FLUX_BYTES = Math.ceil(MAX_IMAGES * Math.ceil(MAX_IMAGE_BYTES / 3) * 4) + 128 * 1024;
const MAX_DECISION_BYTES = 16 * MiB + 128 * 1024;
const MAX_PROMPT = 32_000;
const PHOTO_TYPES = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const FLUX_FIELDS = Array.from({ length: MAX_IMAGES }, (_, index) => index ? `input_image_${index + 1}` : 'input_image');

function imageType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function base64Image(value, maxBytes) {
  if (typeof value !== 'string' || value.length < 16 || value.length > Math.ceil(maxBytes / 3) * 4
    || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const padding = value.endsWith('==') ? 2 : Number(value.endsWith('='));
  if (value.length / 4 * 3 - padding > maxBytes) return null;
  return imageType(Buffer.from(value.slice(0, 16), 'base64'));
}

function fluxBody(model, prompt, encodedImages) {
  return { model, prompt, output_format: 'png', ...Object.fromEntries(encodedImages.map((image, i) => [FLUX_FIELDS[i], image])) };
}

async function fluxJson(request) {
  const body = await readJson(request, MAX_FLUX_BYTES);
  const service = imageModels.get(body?.model);
  if (service?.family !== 'flux') throw new HttpError(400, 'Choose an allowlisted FLUX model. MAI and GPT use multipart.');
  if (!objectWith(body, ['model', 'prompt', 'output_format', ...FLUX_FIELDS]) || !boundedText(body.prompt, MAX_PROMPT)
    || ![undefined, 'png'].includes(body.output_format)) throw new HttpError(400, 'Invalid FLUX edit options.');
  const images = FLUX_FIELDS.filter((field) => Object.hasOwn(body, field)).map((field) => body[field]);
  if (!images.length || images.some((image, i) => !Object.hasOwn(body, FLUX_FIELDS[i])
    || !['image/png', 'image/jpeg'].includes(base64Image(image, MAX_IMAGE_BYTES)))) {
    throw new HttpError(400, 'Send up to five inline JPEG or PNG images in order.');
  }
  return { service, body: JSON.stringify(fluxBody(body.model, body.prompt, images)), type: 'application/json' };
}

async function multipartEdit(request) {
  const bytes = await readBytes(request, MAX_MULTIPART_BYTES);
  let form;
  try {
    form = await new Response(bytes, { headers: { 'Content-Type': request.headers.get('content-type') } }).formData();
  } catch {
    throw new HttpError(400, 'Could not read the multipart edit.');
  }
  const model = form.get('model');
  const service = imageModels.get(model);
  if (!service) throw new HttpError(400, 'Choose an allowlisted image model.');
  const options = service.family === 'gpt' ? ['n', 'size', 'quality', 'output_format'] : [];
  const fields = ['model', 'prompt', 'image', ...options];
  if (service.family === 'gpt') fields.push('image[]');
  if ([...form.keys()].some((field) => !fields.includes(field))
    || ['model', 'prompt', ...options].some((field) => form.getAll(field).length > 1)) {
    throw new HttpError(400, 'Invalid image edit fields.');
  }
  const prompt = form.get('prompt');
  if (!boundedText(prompt, MAX_PROMPT)) throw new HttpError(400, 'Send an edit prompt.');
  const images = form.getAll('image');
  const arrayImages = form.getAll('image[]');
  if (images.length && arrayImages.length) throw new HttpError(400, 'Use one image field format.');
  const photos = images.length ? images : arrayImages;
  const limit = service.family === 'gpt' ? MAX_GPT_IMAGES : MAX_IMAGES;
  if (!photos.length || photos.length > limit) throw new HttpError(400, `Send between 1 and ${limit} image files.`);
  for (const photo of photos) {
    if (!(photo instanceof File) || !photo.size || !PHOTO_TYPES.has(photo.type)
      || (photo.type === 'image/webp' && service.family !== 'gpt')) throw new HttpError(400, 'Send supported image files.');
    if (photo.size > MAX_IMAGE_BYTES) throw new HttpError(413, 'Each edit image must be no larger than 8 MB.');
    if (imageType(Buffer.from(await photo.slice(0, 12).arrayBuffer())) !== photo.type) {
      throw new HttpError(400, 'An uploaded file does not match its image format.');
    }
  }
  if (service.family === 'flux') {
    const encoded = [];
    for (const photo of photos) encoded.push(Buffer.from(await photo.arrayBuffer()).toString('base64'));
    return { service, body: JSON.stringify(fluxBody(model, prompt, encoded)), type: 'application/json' };
  }
  const edit = new FormData();
  edit.set('model', model);
  edit.set('prompt', prompt);
  const field = service.family === 'gpt' && photos.length > 1 ? 'image[]' : 'image';
  photos.forEach((photo, i) => edit.append(field, photo, `photo-${i + 1}.${PHOTO_TYPES.get(photo.type)}`));
  if (service.family === 'gpt') {
    const quality = form.get('quality') ?? 'low';
    // The model answers in 3:2, 2:3 or 1:1; a photo letterboxed into 16:9 would otherwise make it
    // pull the camera back. "auto" stays the default for older studios.
    const size = form.get('size') ?? 'auto';
    if ((form.has('n') && form.get('n') !== '1') || !['auto', '1536x1024', '1024x1536', '1024x1024'].includes(size)
      || (form.has('output_format') && form.get('output_format') !== 'png') || !['low', 'medium', 'high'].includes(quality)) {
      throw new HttpError(400, 'Invalid GPT edit options.');
    }
    edit.set('n', '1');
    edit.set('size', size);
    edit.set('quality', quality);
    edit.set('output_format', 'png');
  }
  return { service, body: edit };
}

async function renderRequest(request) {
  switch (mediaType(request)) {
    case 'application/json': return fluxJson(request);
    case 'multipart/form-data': return multipartEdit(request);
    default: throw new HttpError(415, 'Send a multipart image edit.');
  }
}

function validateSystemOne(body) {
  if (!objectWith(body, ['model', 'state', 'questions', 'assets']) || !objectWith(body.state, ['market', 'photos', 'make', 'preview'])
    || !boundedText(body.state.market, 64) || !body.assets || typeof body.assets !== 'object' || Array.isArray(body.assets)) return false;
  const assets = Object.entries(body.assets);
  if (!assets.length || assets.length > 4 || !assets.every(([name, asset]) => /^photo-[1-4]\.jpg$/.test(name)
    && objectWith(asset, ['type', 'format', 'data_base64']) && asset.type === 'image' && asset.format === 'jpg'
    && base64Image(asset.data_base64, 3 * MiB) === 'image/jpeg')) return false;
  const refs = new Set(assets.map(([name]) => `image:${name}`));
  const { photos, preview, make } = body.state;
  if (photos === undefined ? !refs.has(preview) || !boundedText(make, 160)
    : preview !== undefined || make !== undefined || !Array.isArray(photos)
      || photos.length !== assets.length || !photos.every((photo) => refs.has(photo))) return false;

  if (!body.questions || typeof body.questions !== 'object' || Array.isArray(body.questions)) return false;
  const questions = Object.entries(body.questions);
  return questions.length >= 1 && questions.length <= 4 && questions.every(([name, question]) => {
    if (!boundedText(name, 64) || !objectWith(question, ['type', 'instructions', 'criteria']) || !boundedText(question.instructions, 2_000)) return false;
    if (question.type === 'noul') return !Object.hasOwn(question, 'criteria');
    if (question.type !== 'choice' || !question.criteria || typeof question.criteria !== 'object' || Array.isArray(question.criteria)) return false;
    const criteria = Object.entries(question.criteria);
    return criteria.length >= 1 && criteria.length <= 256
      && criteria.every(([value, description]) => boundedText(value, 80) && boundedText(description, 256));
  });
}

function validateLuna(body) {
  if (!objectWith(body, ['model', 'input', 'questions']) || !Array.isArray(body.input) || body.input.length !== 1) return false;
  const message = body.input[0];
  if (!objectWith(message, ['role', 'content']) || message.role !== 'user' || !Array.isArray(message.content)
    || message.content.length > 9) return false;
  const imagePrefix = 'data:image/jpeg;base64,';
  const images = message.content.filter((part) => part?.type === 'input_image');
  if (images.length < 1 || images.length > 4 || !message.content.every((part) => {
    if (part?.type === 'input_text') return objectWith(part, ['type', 'text']) && boundedText(part.text, 4_096);
    return objectWith(part, ['type', 'image_url']) && part.type === 'input_image' && typeof part.image_url === 'string'
      && part.image_url.startsWith(imagePrefix) && base64Image(part.image_url.slice(imagePrefix.length), 3 * MiB) === 'image/jpeg';
  })) return false;
  return Array.isArray(body.questions) && body.questions.length >= 1 && body.questions.length <= 4 && body.questions.every((question) => {
    if (!objectWith(question, ['name', 'type', 'instructions', 'choices']) || !boundedText(question.name, 64)
      || !boundedText(question.instructions, 2_000)) return false;
    if (question.type === 'predicate') return !Object.hasOwn(question, 'choices');
    return question.type === 'choice' && Array.isArray(question.choices) && question.choices.length >= 1 && question.choices.length <= 256
      && question.choices.every((choice) => objectWith(choice, ['value', 'description'])
        && boundedText(choice.value, 80) && boundedText(choice.description, 256));
  });
}

async function decisionRequest(request) {
  const body = await readJson(request, MAX_DECISION_BYTES);
  const service = decisionModels.get(body?.model);
  if (!service) throw new HttpError(400, 'Choose an allowlisted decision model.');
  if (!(service.protocol === 'systemone' ? validateSystemOne(body) : validateLuna(body))) {
    throw new HttpError(400, 'Send the model’s decision JSON with inline JPEG photos and bounded questions.');
  }
  return { service, body: JSON.stringify({ ...body, model: service.deployment }), type: 'application/json' };
}

export function createFoundryClient(credential, send = fetch) {
  return async (kind, request) => {
    const { service, body, type } = await (kind === 'render' ? renderRequest(request) : decisionRequest(request));
    const signal = AbortSignal.timeout(kind === 'render' ? 185_000 : 30_000);
    try {
      const { token } = await credential.getToken('https://cognitiveservices.azure.com/.default', { abortSignal: signal });
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      if (type) headers['Content-Type'] = type;
      const response = await send(service.url, { method: 'POST', headers, body, redirect: 'error', signal });
      if (!response.ok || mediaType(response) !== 'application/json') {
        void response.body?.cancel().catch(() => {});
        if (response.status === 429) throw new HttpError(429, 'Foundry reached its inference limit. Try again later.');
        if ([400, 413, 422].includes(response.status)) throw new HttpError(422, 'Foundry declined the inference input.');
        throw new HttpError(502, 'Foundry could not complete the request.');
      }
      return { status: response.status, body: await readBytes(response, 32 * MiB, { response: true }) };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (signal.aborted) throw new HttpError(504, 'Foundry inference timed out. Try again later.');
      throw new HttpError(502, 'Foundry is unavailable. Try again later.');
    }
  };
}
