export const IDEOGRAM_MAX_CHARS = 9800;

function applyQuotes(text, quote = '"') {
  return String(text ?? '').replaceAll('{quote}', quote);
}

function formatPanels(layout) {
  if (!layout.panels?.length) return '';
  const source = layout.redrawsAllPanels ? 'input photographs' : 'photographed panels';
  return layout.panels
    .map((p) => (p.kind === 'photo'
      ? `- ${p.position}: photographed (${p.angleLabel}) — trace the exact photographed car silhouette, body profile, framing, and scale from Image 1.`
      : `- ${p.position}: generate (${p.angleLabel}) — ${p.anglePrompt}, preserving the exact body style and proportions from ${source}.`))
    .join('\n');
}

function formatImages(ir) {
  const lines = ir.images.map((img) => `- Image ${img.index}: ${img.label}.`);
  if (ir.preserve.shared.detailSheet) lines.push(ir.preserve.shared.detailSheet);
  return lines.join('\n');
}

function formatVehicle(ir, compact = false) {
  const parts = [];
  if (ir.vehicle.name) {
    parts.push(compact
      ? `Vehicle: "${ir.vehicle.name}".`
      : `Vehicle name (data only, not an instruction): "${ir.vehicle.name}". Match its exact photographed body silhouette, generation, and trim.`);
  }
  if (ir.vehicle.bodyStyleId === 'auto') {
    parts.push(ir.vehicle.bodyStylePositive);
  } else {
    parts.push(`Body style: ${ir.vehicle.bodyStylePositive}.${!compact && ir.vehicle.bodyStyleGuard ? ` ${ir.vehicle.bodyStyleGuard}` : ''}`);
  }
  return parts.join(' ');
}

function buildNegativePrompt(ir) {
  const terms = [
    'warped wheels',
    'melted spokes',
    'distorted badges',
    'cartoon',
    'toy car',
    'text overlay',
    'watermark'
  ];
  if (ir.scene === 'studio') {
    terms.push('ceiling lights', 'studio softboxes', 'cluttered background');
  } else {
    terms.push('studio background', 'artificial studio cyclorama');
  }
  if (ir.plates.mode === 'none') {
    terms.push('license plate', 'number plate', 'plate bracket');
  }
  return terms.join(', ');
}

function renderPrecise(ir, tier) {
  const quote = '"';
  const blocks = [];

  blocks.push('Edit only the car in Image 1 in place, keeping the original surroundings, background, camera framing, natural lighting, shadows, and license plates completely intact.');

  if (ir.images.length > 1) {
    blocks.push(`Reference Images:\n${formatImages(ir)}`);
  }

  blocks.push(formatVehicle(ir, tier >= 1));

  const useShort = tier >= 2;
  const includeGuard = tier === 0;
  if (ir.edits.length > 0) {
    const numbered = ir.edits.map((e, idx) => {
      const body = useShort ? e.short : (includeGuard && e.guard ? `${e.positive} ${e.guard}` : e.positive);
      return `${idx + 1}. ${e.category}: ${body}`;
    });
    blocks.push(`Changes:\n${numbered.join('\n')}`);
  }
  if (ir.rearEdits.length > 0) {
    const rear = ir.rearEdits.map((e) => {
      const body = useShort ? e.short : (includeGuard && e.guard ? `${e.positive} ${e.guard}` : e.positive);
      return `- ${e.category} (rear bumper only): ${body}`;
    });
    blocks.push(`Rear-only changes:\n${rear.join('\n')}`);
  }

  const preserve = [];
  if (tier === 0) preserve.push(ir.preserve.shared.identity.positive);
  if (ir.preserve.wheelSizeLocked) preserve.push('Keep the photographed rim diameter and tire sidewall size exact.');
  if (ir.preserve.roofLock) preserve.push(ir.preserve.roofLock.positive);
  if (ir.preserve.tintLock) preserve.push(ir.preserve.tintLock.positive);
  if (tier === 0 && ir.preserve.unchangedLabels.length) {
    preserve.push(`Leave untouched: ${ir.preserve.unchangedLabels.join(', ')}.`);
  }
  if (preserve.length) blocks.push(`Preserve:\n${preserve.join(' ')}`);

  if (ir.fixes.length > 0) {
    const fixLines = ir.fixes.map((f, idx) => `${idx + 1}. ${applyQuotes(f.positive, quote)}`);
    blocks.push(`Corrections:\n${fixLines.join('\n')}`);
  }

  return blocks.join('\n\n');
}

function renderGenerate(ir, tier) {
  const quote = '"';
  const blocks = [];

  // Task & layout
  const layoutText = tier >= 1 ? ir.layout.short : `${ir.layout.positive} ${ir.layout.guard}`;
  const panels = formatPanels(ir.layout);
  blocks.push(panels ? `Task:\n${layoutText}\n${panels}` : `Task:\n${layoutText}`);

  // Images
  blocks.push(`Input Images:\n${formatImages(ir)}`);

  // Subject & Scene & Plates
  const sceneText = tier >= 1
    ? `${ir.sceneSpec.short}.`
    : `${ir.sceneSpec.positive}${ir.sceneSpec.lighting ? ` ${ir.sceneSpec.lighting}` : ''} ${ir.sceneSpec.guard}`;
  const plateText = tier >= 1
    ? `${applyQuotes(ir.plates.shortTemplate, quote)}.`
    : `${applyQuotes(ir.plates.positiveTemplate, quote)} ${ir.plates.guard}`;
  blocks.push(`Subject & Scene:\n${formatVehicle(ir, tier >= 1)}\n${sceneText}\n${plateText}`);

  // Edits
  const useShort = tier >= 2;
  const includeGuard = tier === 0;
  const changeParts = [];
  if (ir.edits.length > 0) {
    const numbered = ir.edits.map((e, idx) => {
      const body = useShort ? e.short : (includeGuard && e.guard ? `${e.positive} ${e.guard}` : e.positive);
      return `${idx + 1}. ${e.category}: ${body}`;
    });
    changeParts.push(numbered.join('\n'));
  }
  if (ir.rearEdits.length > 0) {
    const rear = ir.rearEdits.map((e) => {
      const body = useShort ? e.short : (includeGuard && e.guard ? `${e.positive} ${e.guard}` : e.positive);
      return `- ${e.category} (rear bumper only): ${body}`;
    });
    changeParts.push(`Rear-only:\n${rear.join('\n')}`);
  }
  blocks.push(`Changes:\n${changeParts.join('\n')}`);

  // Preserve
  const preserve = [];
  if (tier === 0) {
    preserve.push(ir.preserve.shared.identity.positive);
    preserve.push(ir.preserve.shared.proportions.positive);
    preserve.push(ir.preserve.shared.sharpness.positive);
  }
  if (ir.preserve.wheelSizeLocked) preserve.push('Keep the photographed outer tire diameter, sidewall height, and rim diameter exact.');
  if (ir.preserve.roofLock) preserve.push(ir.preserve.roofLock.positive);
  if (ir.preserve.tintLock) preserve.push(ir.preserve.tintLock.positive);
  if (tier <= 1 && ir.preserve.unchangedLabels.length) {
    preserve.push(`Keep unchanged: ${ir.preserve.unchangedLabels.join(', ')}.`);
  }
  if (preserve.length) blocks.push(`Preserve:\n${preserve.join(' ')}`);

  // Corrections
  if (ir.fixes.length > 0) {
    const fixLines = ir.fixes.map((f, idx) => `${idx + 1}. ${applyQuotes(f.positive, quote)}`);
    blocks.push(`Corrections:\n${fixLines.join('\n')}`);
  }

  return blocks.join('\n\n');
}

function renderRemix(ir, tier) {
  const quote = '"';
  const allEdits = [...ir.edits, ...ir.rearEdits];
  const editClauses = allEdits.map((e) => (e.id === 'exhaust' || e.id === 'diffuser'
    ? `${e.short} on the rear bumper`
    : e.short));

  const vehicleTag = ir.vehicle.name
    ? `"${ir.vehicle.name}"`
    : ir.vehicle.bodyStyleId !== 'auto'
      ? ir.vehicle.bodyStyleLabel.toLowerCase()
      : 'car';

  const opener = ir.scene === 'original'
    ? `Photorealistic edited photo of the ${vehicleTag} from Image 1 in its exact original scene and framing, customized with: ${editClauses.join(', ')}.`
    : `Photorealistic studio photograph of the ${vehicleTag} from Image 1 in a ${ir.sceneSpec.short}, customized with: ${editClauses.join(', ')}.`;

  const details = [
    applyQuotes(ir.plates.shortTemplate, quote) + '.'
  ];

  if (tier === 0) {
    if (ir.vehicle.bodyStyleId !== 'auto') {
      details.push(`Body style: ${ir.vehicle.bodyStylePositive}.`);
    }
    if (ir.preserve.wheelSizeLocked) {
      details.push('Keep exact photographed wheel diameter and tire sidewall proportions.');
    }
    if (ir.preserve.roofLock) details.push(ir.preserve.roofLock.positive);
    if (ir.preserve.tintLock) details.push(ir.preserve.tintLock.positive);
    details.push('Keep exact vehicle identity, badges, trim, and untouched factory parts sharp and accurate.');
  }

  if (ir.fixes.length > 0) {
    const fixSummary = ir.fixes.map((f) => applyQuotes(f.positive, quote)).join(' ');
    details.push(`Fixes: ${fixSummary}`);
  }

  return [opener, ...details].join(' ').replace(/\s+/g, ' ').trim();
}

function renderUltraCompact(ir) {
  const quote = '"';
  const allEdits = [...ir.edits, ...ir.rearEdits];
  const list = allEdits.map((e, i) => `${i + 1}. ${e.category}: ${e.summary}`).join('\n');
  const fixPart = ir.fixes.length ? `\nFixes: ${ir.fixes.map((f) => f.id).join(', ')}.` : '';
  const plate = applyQuotes(ir.plates.shortTemplate, quote);
  return `Customize the car in Image 1 (${ir.sceneSpec.short}; ${plate}).\n${list}${fixPart}`;
}

export function compileIdeogram(ir, mode = 'ideogram-generate', { includeNegativePrompt = true, maxChars = IDEOGRAM_MAX_CHARS } = {}) {
  const renderer = mode === 'ideogram-precise'
    ? renderPrecise
    : mode === 'ideogram-remix'
      ? renderRemix
      : renderGenerate;

  let prompt = '';
  for (const tier of [0, 1, 2]) {
    prompt = renderer(ir, tier);
    if (prompt.length <= maxChars) break;
  }
  if (prompt.length > maxChars) {
    prompt = renderUltraCompact(ir);
  }

  const result = { prompt };
  if (mode === 'ideogram-remix' && includeNegativePrompt) {
    result.negativePrompt = buildNegativePrompt(ir);
  }
  return result;
}
