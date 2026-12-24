import { compileMai } from './profiles/mai.js';
import { compileGpt } from './profiles/gpt.js';
import { compileFlux } from './profiles/flux.js';
import { compileIdeogram, IDEOGRAM_MAX_CHARS } from './profiles/ideogram.js';

export { createBuildIR, loadSpecs, sanitizeVehicleName, validateSpecsCoverage } from './build-ir.js';
export { IDEOGRAM_MAX_CHARS };

const UNRESOLVED_TOKEN = /\{\{[^}]*\}\}|\{(?:brief|hex|label|absDelta|quote|index|imageRef|finish|finishOrOriginal|centerCaps|kept|viewCount|sceneReflections)\}/;

export function resolveProfile(service, { originalScene = false } = {}) {
  if (!service) return 'mai';

  if (typeof service === 'string') {
    const id = service.trim();
    const lower = id.toLowerCase();
    if (['mai', 'gpt', 'flux', 'flux-compact', 'ideogram-precise', 'ideogram-generate', 'ideogram-remix'].includes(lower)) {
      return lower;
    }
    if (lower.startsWith('mai')) return 'mai';
    if (lower.startsWith('gpt')) return 'gpt';
    if (lower.includes('kontext')) return 'flux-compact';
    if (lower.startsWith('flux')) return 'flux';
    if (lower.startsWith('ideogram')) {
      if (/ideogram-(4\.0|3\.0|2a)/i.test(id)) return 'ideogram-remix';
      return originalScene ? 'ideogram-precise' : 'ideogram-generate';
    }
    return 'mai';
  }

  const family = String(service.family ?? '').toLowerCase();
  const id = String(service.id ?? '');
  const route = String(service.route ?? '');

  if (family === 'mai') return 'mai';
  if (family === 'gpt') return 'gpt';
  if (family === 'flux') {
    if (service.maxImages === 1 || route === 'flux-kontext-pro' || /kontext/i.test(id)) {
      return 'flux-compact';
    }
    return 'flux';
  }
  if (family === 'ideogram') {
    if (service.endpoint === 'remix' || service.maxImages === 1 || /ideogram-(4\.0|3\.0|2a)/i.test(id)) {
      return 'ideogram-remix';
    }
    if (originalScene && (service.preciseEndpoint || service.preciseUrl || /ideogram-4\.[56]/i.test(id))) {
      return 'ideogram-precise';
    }
    return 'ideogram-generate';
  }

  return 'mai';
}

function assertCleanOutput(result, profileName) {
  if (!result || typeof result.prompt !== 'string' || !result.prompt.trim()) {
    const err = new Error(`Prompt compiler produced an empty prompt for profile "${profileName}".`);
    err.status = 500;
    throw err;
  }
  const match = UNRESOLVED_TOKEN.exec(result.prompt);
  if (match) {
    const err = new Error(`Unresolved template token ${match[0]} in compiled prompt for profile "${profileName}".`);
    err.status = 500;
    throw err;
  }
  if (result.negativePrompt) {
    const negMatch = UNRESOLVED_TOKEN.exec(result.negativePrompt);
    if (negMatch) {
      const err = new Error(`Unresolved template token ${negMatch[0]} in negativePrompt for profile "${profileName}".`);
      err.status = 500;
      throw err;
    }
  }
  return result;
}

export function compilePrompt(ir, profile = 'mai', options = {}) {
  const resolved = typeof profile === 'object' && profile !== null
    ? resolveProfile(profile, { originalScene: ir?.scene === 'original' })
    : String(profile || 'mai').toLowerCase();

  let result;
  switch (resolved) {
    case 'mai':
      result = compileMai(ir);
      break;
    case 'gpt':
      result = compileGpt(ir);
      break;
    case 'flux':
      result = compileFlux(ir, { compact: false });
      break;
    case 'flux-compact':
      result = compileFlux(ir, { compact: true });
      break;
    case 'ideogram':
    case 'ideogram-generate':
      result = compileIdeogram(ir, 'ideogram-generate', options);
      break;
    case 'ideogram-precise':
      result = compileIdeogram(ir, 'ideogram-precise', options);
      break;
    case 'ideogram-remix':
      result = compileIdeogram(ir, 'ideogram-remix', options);
      break;
    default: {
      const err = new Error(`Unknown prompt profile: "${resolved}".`);
      err.status = 500;
      throw err;
    }
  }

  return assertCleanOutput(result, resolved);
}
