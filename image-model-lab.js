// USD, Azure Global Standard list rates checked 2026-12-02. Token rates are per million.
// Providers report usage inconsistently, so the picker also shows a labeled baseline.
const tokenPrice = (text, image, output, squareOutput) => ({ text, image, output, squareOutput });
const gpt2Price = tokenPrice(5, 8, 30, 0.006);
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
  { id: 'FLUX-1.1-pro', family: 'flux', maxImages: 0, price: { flat: 0.04 }, note: 'Text-to-image only; cannot edit a client photo.' }
];

export const modelLabEnabled = process.env.PITLANE_MODEL_LAB === '1';
const enabledModels = new Set((process.env.PITLANE_LAB_MODELS ?? '').split(',').map((id) => id.trim()));
const maiResource = process.env.AZURE_MAI_RESOURCE?.trim();
const services = { mai: maiResource, flux: maiResource, gpt: process.env.AZURE_OPENAI_RESOURCE?.trim() };

function available(model) {
  return model.maxImages !== 0 && enabledModels.has(model.id) && /^[a-z0-9-]+$/i.test(services[model.family] ?? '');
}

export const sharedImageModels = ['MAI-Image-2.7-Flash', 'MAI-Image-2.7', 'MAI-Image-2.6-Flash', 'MAI-Image-2.6',
  'gpt-image-1-mini', 'gpt-image-1.5', 'gpt-image-2', 'gpt-image-2.5-flare', 'FLUX.2-pro', 'FLUX.2-flex'];

export function modelLabCatalog(shared = false) {
  return models.map((model) => {
    const { id, family, price, note, maxImages } = model;
    return { id, family, price, note, available: shared ? sharedImageModels.includes(id) : available(model), generationOnly: maxImages === 0 };
  });
}

export function sharedImageModel(id) {
  return sharedImageModels.includes(id) ? models.find((model) => model.id === id) : null;
}

export function modelLabService(id) {
  const model = models.find((entry) => entry.id === id);
  if (!model || !available(model)) return null;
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
