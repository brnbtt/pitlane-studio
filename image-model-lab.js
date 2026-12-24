// USD, Azure Global Standard list rates checked 2026-12-02 and Ideogram API v2 rates checked 2026-12-09.
// Token rates are per million. Providers report usage inconsistently, so the picker also shows a labeled baseline.
const tokenPrice = (text, image, output, squareOutput) => ({ text, image, output, squareOutput });
// Square output is the low-quality 1024² benchmark: 272 output tokens at the per-token rate, so
// the displayed low price and the quality multipliers (272/1056/4160 tokens) agree.
const gpt2Price = tokenPrice(5, 8, 30, 0.0082);
const gpt26Price = tokenPrice(5, 8, 30, 0.025);
const models = [
  { id: 'MAI-Image-2.7-Flash', family: 'mai', price: tokenPrice(1.75, 2.5, 10, 0.0102), note: 'Fast iterations and paint variations.' },
  { id: 'MAI-Image-2.7', family: 'mai', price: tokenPrice(5, 8, 34, 0.0348), note: 'Detailed edits and finals.' },
  { id: 'MAI-Image-2.6-Flash', family: 'mai', price: tokenPrice(1.75, 2.5, 19, 0.0195), note: 'Earlier Flash baseline for quick previews.' },
  { id: 'MAI-Image-2.6', family: 'mai', price: tokenPrice(5, 8, 38, 0.0389), note: 'Earlier MAI baseline for final fidelity.' },
  { id: 'gpt-image-1-mini', family: 'gpt', price: tokenPrice(2, 2.5, 8, 0.005), note: 'Lower-cost GPT draft baseline.' },
  { id: 'gpt-image-1.5', family: 'gpt', price: tokenPrice(5, 8, 32, 0.009), note: 'Earlier GPT baseline for part changes.' },
  { id: 'gpt-image-2', family: 'gpt', price: gpt2Price, note: 'GPT baseline for detailed edits and multi-view finals.' },
  { id: 'gpt-image-2.5-flare', family: 'gpt', price: gpt2Price, note: 'Compare turnaround on the same build.' },
  { id: 'gpt-image-2.5-sunburst', family: 'gpt', price: gpt2Price, note: 'Compare fine details against Flare.' },
  { id: 'gpt-image-2.6-flare', family: 'gpt', price: gpt26Price, note: 'Compare faster drafts with 2.5 Flare.' },
  { id: 'gpt-image-2.6-sunburst', family: 'gpt', price: gpt26Price, note: 'Compare detail and consistency on finals.' },
  { id: 'FLUX.2-pro', family: 'flux', route: 'flux-2-pro', price: { first: 0.03, extra: 0.015, ref: 0.015 }, note: 'Photorealism with multiple reference photos.' },
  { id: 'FLUX.2-flex', family: 'flux', route: 'flux-2-flex', price: { first: 0.05, extra: 0.05, ref: 0.05 }, note: 'Try complex edits and fine details.' },
  { id: 'FLUX.1-Kontext-pro', family: 'flux', route: 'flux-kontext-pro', maxImages: 1, price: { flat: 0.04 }, note: 'Single-photo edits only; no extra or product photos.' },
  { id: 'FLUX-1.1-pro', family: 'flux', maxImages: 0, price: { flat: 0.04 }, note: 'Text-to-image only; cannot edit a client photo.' },
  // Ideogram 4.6 & 4.5 accept up to 5 images (matching Pitlane's 5-image budget). Inputs are capped
  // at 2K so phone photos never trigger 4K billing ($0.20-$0.60); Original scene routes to Precise Edit.
  { id: 'Ideogram-4.6-Very-Low', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-6', quality: 'very_low', cap2k: true, price: { flat: 0.008 }, note: 'Cheapest Ideogram 4.6 drafts (up to 5 photos, 2K cap).' },
  { id: 'Ideogram-4.6-Low', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-6', quality: 'low', cap2k: true, price: { flat: 0.03 }, note: 'Fast Ideogram 4.6 edits with reference photos (2K cap).' },
  { id: 'Ideogram-4.6-Medium', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-6', quality: 'medium', cap2k: true, price: { flat: 0.06 }, note: 'Balanced Ideogram 4.6 finals with reference photos (2K cap).' },
  { id: 'Ideogram-4.6-High', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-6', quality: 'high', cap2k: true, price: { flat: 0.22 }, note: 'Multi-candidate Ideogram 4.6 finals (expensive; opt-in via PITLANE_LAB_MODELS).' },
  { id: 'Ideogram-4.5-Very-Low', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-5', quality: 'very_low', cap2k: true, price: { flat: 0.008 }, note: 'Ultra-low-cost Ideogram 4.5 drafts (up to 5 photos, 2K).' },
  { id: 'Ideogram-4.5-Low', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-5', quality: 'low', cap2k: true, price: { flat: 0.03 }, note: 'Fast Ideogram 4.5 edits with reference photos (2K).' },
  { id: 'Ideogram-4.5-Medium', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit', route: 'ideogram-4-5', quality: 'medium', cap2k: true, price: { flat: 0.06 }, note: 'Balanced Ideogram 4.5 finals with reference photos (2K).' },
  { id: 'Ideogram-4.0-Turbo', family: 'ideogram', endpoint: 'remix', route: 'ideogram-4', renderingSpeed: 'turbo', maxImages: 1, price: { flat: 0.03 }, note: 'Single-photo Ideogram 4.0 Turbo remix; no extra or product photos.' },
  { id: 'Ideogram-4.0-Default', family: 'ideogram', endpoint: 'remix', route: 'ideogram-4', renderingSpeed: 'default', maxImages: 1, price: { flat: 0.06 }, note: 'Single-photo Ideogram 4.0 Default remix; no extra or product photos.' },
  { id: 'Ideogram-3.0-Turbo', family: 'ideogram', endpoint: 'remix', route: 'ideogram-3', renderingSpeed: 'turbo', magicPromptOff: true, styleType: 'realistic', maxImages: 1, price: { flat: 0.03 }, note: 'Single-photo Ideogram 3.0 Turbo remix (realistic, magic_prompt off).' },
  { id: 'Ideogram-3.0-Default', family: 'ideogram', endpoint: 'remix', route: 'ideogram-3', renderingSpeed: 'default', magicPromptOff: true, styleType: 'realistic', maxImages: 1, price: { flat: 0.06 }, note: 'Single-photo Ideogram 3.0 Default remix (realistic, magic_prompt off).' },
  { id: 'Ideogram-3.0-Quality', family: 'ideogram', endpoint: 'remix', route: 'ideogram-3', renderingSpeed: 'quality', magicPromptOff: true, styleType: 'realistic', maxImages: 1, price: { flat: 0.09 }, note: 'Single-photo Ideogram 3.0 Quality remix; opt-in via PITLANE_LAB_MODELS.' },
  { id: 'Ideogram-2a-Turbo', family: 'ideogram', endpoint: 'remix', route: 'ideogram-2a', renderingSpeed: 'turbo', magicPromptOff: true, styleType: 'realistic', maxImages: 1, price: { flat: 0.025 }, note: 'Legacy single-photo Ideogram 2a Turbo remix; opt-in via PITLANE_LAB_MODELS.' },
  { id: 'P-Image-Ideogram', family: 'ideogram', maxImages: 0, price: { flat: 0.01 }, note: 'Text-to-image only; cannot edit a client photo.' }
];

export const modelLabEnabled = process.env.PITLANE_MODEL_LAB === '1';
const enabledModels = new Set((process.env.PITLANE_LAB_MODELS ?? '').split(',').map((id) => id.trim()));
const maiResource = process.env.AZURE_MAI_RESOURCE?.trim();
const ideogramKey = process.env.IDEOGRAM_API_KEY?.trim();
const services = { mai: maiResource, flux: maiResource, gpt: process.env.AZURE_OPENAI_RESOURCE?.trim() };

function available(model) {
  if (model.maxImages === 0 || !enabledModels.has(model.id)) return false;
  if (model.family === 'ideogram') return Boolean(ideogramKey);
  return /^[a-z0-9-]+$/i.test(services[model.family] ?? '');
}

const sharedImageModels = ['MAI-Image-2.7-Flash', 'MAI-Image-2.7', 'MAI-Image-2.6-Flash', 'MAI-Image-2.6',
  'gpt-image-1-mini', 'gpt-image-1.5', 'gpt-image-2', 'gpt-image-2.5-flare', 'FLUX.2-pro', 'FLUX.2-flex'];

export function modelLabCatalog(shared = false) {
  return models.map((model) => {
    const { id, family, price, note, maxImages } = model;
    return { id, family, price, note, available: available(model) || (shared && sharedImageModels.includes(id)), generationOnly: maxImages === 0 };
  });
}

export function sharedImageModel(id) {
  return sharedImageModels.includes(id) ? models.find((model) => model.id === id) : null;
}

export function modelLabService(id) {
  const model = models.find((entry) => entry.id === id);
  if (!model || !available(model)) return null;
  if (model.family === 'ideogram') {
    const base = 'https://api.ideogram.ai/v2/image';
    return {
      ...model,
      azure: false,
      key: ideogramKey,
      url: `${base}/${model.endpoint}/${model.route}`,
      preciseUrl: model.preciseEndpoint ? `${base}/${model.preciseEndpoint}/${model.route}` : undefined
    };
  }
  const resource = services[model.family];
  const prefix = model.family === 'gpt' ? 'AZURE_OPENAI' : 'AZURE_MAI';
  const url = model.family === 'flux'
    ? `https://${resource}.services.ai.azure.com/providers/blackforestlabs/v1/${model.route}?api-version=preview`
    : model.family === 'gpt'
      ? `https://${resource}.openai.azure.com/openai/v1/images/edits`
      : `https://${resource}.services.ai.azure.com/mai/v1/images/edits`;
  return { ...model, azure: true, prefix, key: process.env[`${prefix}_API_KEY`]?.trim(), url };
}

export async function fluxEditBody(model, prompt, photos) {
  const edit = { model, prompt, output_format: 'png' };
  for (const [index, photo] of photos.entries()) {
    const field = index === 0 ? 'input_image' : `input_image_${index + 1}`;
    edit[field] = Buffer.from(await photo.arrayBuffer()).toString('base64');
  }
  return JSON.stringify(edit);
}

const IDEOGRAM_MAX_PROMPT = 9800;

export function ideogramEditRequest(service, prompt, photos, { primaryName = 'car', designs = [], products = [], detailFile, originalScene = false, negativePrompt = '' } = {}) {
  const form = new FormData();
  const text = String(prompt ?? '').trim();
  form.set('prompt', text.length <= IDEOGRAM_MAX_PROMPT ? text : text.slice(0, IDEOGRAM_MAX_PROMPT).replace(/\s+\S*$/, '').trim());
  form.set('num_images', '1');
  const fileName = (photo, index) => {
    const ext = (photo.type || 'image/png').split('/')[1] || 'png';
    const base = index === 0 ? primaryName : designs.includes(photo) ? 'wheel-design' : products.includes(photo) ? 'product'
      : photo === detailFile ? 'detail-references' : `reference-${index}`;
    return `${base}.${ext}`;
  };
  if (service.preciseUrl && originalScene) {
    form.append('image', photos[0], fileName(photos[0], 0));
    photos.slice(1).forEach((photo, index) => form.append('reference_images', photo, fileName(photo, index + 1)));
    if (service.quality) form.set('quality', service.quality);
    return { url: service.preciseUrl, body: form };
  }
  if (service.endpoint === 'generate') {
    form.set('magic_prompt', 'off');
    form.set('size', 'source');
    if (service.quality) form.set('quality', service.quality);
    photos.forEach((photo, index) => form.append('images', photo, fileName(photo, index)));
    return { url: service.url, body: form };
  }
  // Ideogram 4.0 / 3.0 / 2a Remix: single source image, preserve aspect ratio, keep car faithful.
  form.append('image', photos[0], fileName(photos[0], 0));
  form.set('image_weight', String(originalScene ? 80 : 70));
  if (service.renderingSpeed) form.set('rendering_speed', service.renderingSpeed);
  if (service.magicPromptOff) form.set('magic_prompt', 'off');
  if (service.styleType) form.set('style_type', service.styleType);
  if (negativePrompt && service.route === 'ideogram-3') form.set('negative_prompt', negativePrompt);
  return { url: service.url, body: form };
}

function megapixels({ width, height }) {
  return Math.min(4, Math.ceil(width * height / (1024 * 1024)));
}

export function estimateImageCost(model, usage, outputSize, referenceSizes) {
  const entry = models.find(({ id }) => id === model);
  if (!entry) return null;
  const { price } = entry;
  if (price.flat) return { usd: price.flat };
  if (price.first) {
    const refs = referenceSizes.length > 1 ? referenceSizes.length : megapixels(referenceSizes[0]);
    return { usd: price.first + (megapixels(outputSize) - 1) * price.extra + refs * price.ref };
  }
  const { text_tokens: text, image_tokens: image } = usage?.input_tokens_details ?? {};
  const output = usage?.output_tokens_details?.image_tokens ?? usage?.output_tokens;
  if ([text, image, output].every((count) => Number.isFinite(count) && count >= 0)) {
    return { usd: (text * price.text + image * price.image + output * price.output) / 1_000_000 };
  }
  if (entry.family !== 'mai') return null;
  // MAI edits can omit usage. Use the square-output benchmark scaled by native pixel count,
  // and label it as output-only because the input meters cannot be reconstructed reliably.
  return { usd: price.squareOutput * outputSize.width * outputSize.height / (1024 * 1024), outputOnly: true };
}
