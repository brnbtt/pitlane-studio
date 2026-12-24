function lowerImageRefs(text) {
  return String(text ?? '').replace(/\bImage (\d+)\b/g, 'image $1');
}

function applyQuotes(text, quote) {
  return lowerImageRefs(text).replaceAll('{quote}', quote);
}

function sortByPriority(edits) {
  return [...edits].sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
}

function formatImageRoles(ir) {
  if (ir.images.length <= 1) return 'Edit the vehicle in image 1.';
  const refs = ir.images.map((img) => `image ${img.index} (${lowerImageRefs(img.label)})`);
  const base = `Using ${refs.join(', ')}`;
  return ir.preserve.shared.detailSheet
    ? `${base}. ${lowerImageRefs(ir.preserve.shared.detailSheet)}`
    : `${base}.`;
}

function formatPanelsFlux(layout) {
  if (!layout.panels?.length) return '';
  const source = layout.redrawsAllPanels ? 'the input photos' : 'the photographed panels';
  return layout.panels
    .map((p) => (p.kind === 'photo'
      ? `${p.position}: keep the photographed ${p.angleLabel.toLowerCase()} view framed as shown`
      : `${p.position}: render the same customized car in a ${p.anglePrompt} matching ${source}`))
    .join('; ') + '.';
}

function formatVehicleFlux(ir) {
  const parts = [];
  if (ir.vehicle.name) {
    parts.push(`The vehicle is a ${ir.vehicle.name}`);
  }
  if (ir.vehicle.bodyStyleId === 'auto') {
    parts.push(ir.vehicle.bodyStylePositive);
  } else {
    parts.push(`Keep its exact ${ir.vehicle.bodyStylePositive} silhouette and door count.`);
  }
  return parts.join('. ').replace(/\.\./g, '.');
}

export function compileFlux(ir, { compact = false } = {}) {
  const quote = '"';
  const prioritized = sortByPriority([...ir.edits, ...ir.rearEdits]);

  if (compact) {
    // FLUX.1-Kontext single-image compact profile (~450-1,800 chars): strictly positive, front-loaded.
    const rearIds = new Set(ir.rearEdits.map(({ id }) => id));
    const editClauses = prioritized.map((e) => lowerImageRefs(rearIds.has(e.id) ? `${e.short} on the rear bumper` : e.short));
    const opener = ir.scene === 'original'
      ? `Edit the car in image 1 in place with these exact customizations: ${editClauses.join('; ')}.`
      : `Transform the car from image 1 with these exact customizations: ${editClauses.join('; ')}.`;

    const plateLine = applyQuotes(ir.plates.positiveTemplate, quote);
    const sceneLine = ir.scene === 'studio'
      ? `Set the car inside a ${ir.sceneSpec.short}. ${plateLine}`
      : `${lowerImageRefs(ir.sceneSpec.positive)} ${plateLine}`;

    const vehicleLine = formatVehicleFlux(ir);
    const preserveBits = [
      ir.preserve.wheelSizeLocked ? 'Keep the photographed rim diameter and tire sidewall size exact.' : '',
      ir.preserve.roofLock ? lowerImageRefs(ir.preserve.roofLock.positive) : '',
      ir.preserve.tintLock ? lowerImageRefs(ir.preserve.tintLock.positive) : '',
      'Keep factory paint, trim, badges, glass shapes, and authentic proportions on all untouched panels.'
    ].filter(Boolean);

    const fixLine = ir.fixes.length
      ? `Refinements: ${ir.fixes.map((f) => applyQuotes(f.positive, quote)).join(' ')}`
      : '';

    // Fuller wording for the high-impact edits, as far as it fits. Kontext reads about 512 tokens, and
    // the preservation and correction lines come last, so extra detail must never push them out.
    const fixedLength = [opener, sceneLine, vehicleLine, preserveBits.join(' '), fixLine].join(' ').length;
    const detailCap = Math.min(520, 1800 - fixedLength);
    const details = [];
    let detailLen = 0;
    for (const edit of prioritized) {
      const sentence = lowerImageRefs(edit.positive);
      if (detailLen + sentence.length <= detailCap) {
        details.push(sentence);
        detailLen += sentence.length + 1;
      }
    }

    const prompt = [opener, details.join(' '), sceneLine, vehicleLine, preserveBits.join(' '), fixLine]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    return { prompt };
  }

  // Standard multi-image FLUX.2 Pro / Flex profile (~900-2,400 chars): strictly positive, front-loaded.
  const blocks = [];

  // 1. Front-loaded edits + image manifest
  const editLines = prioritized.map((edit) => lowerImageRefs(edit.positive));
  blocks.push([
    formatImageRoles(ir),
    `Apply these exact customizations to the car: ${editLines.join(' ')}`
  ].join(' '));

  // 2. Layout & Scene & Plates (positive-only)
  const sceneParts = [
    lowerImageRefs(ir.layout.positive),
    formatPanelsFlux(ir.layout),
    lowerImageRefs(ir.sceneSpec.positive),
    ir.sceneSpec.lighting ? lowerImageRefs(ir.sceneSpec.lighting) : '',
    applyQuotes(ir.plates.positiveTemplate, quote)
  ].filter(Boolean);
  blocks.push(sceneParts.join(' '));

  // 3. Subject & concise positive preservation
  const preserveParts = [
    formatVehicleFlux(ir),
    'Preserve exact vehicle identity, real-world proportions, badges, roof antenna, sharp round rims, and factory appearance on untouched panels.',
    ir.preserve.wheelSizeLocked ? 'Keep the photographed tire outer diameter, sidewall height, and rim diameter exact across every wheel.' : '',
    ir.preserve.roofLock ? lowerImageRefs(ir.preserve.roofLock.positive) : '',
    ir.preserve.tintLock ? lowerImageRefs(ir.preserve.tintLock.positive) : ''
  ].filter(Boolean);
  blocks.push(preserveParts.join(' '));

  // 4. Positive corrections (if any)
  if (ir.fixes.length > 0) {
    const fixText = ir.fixes.map((f) => applyQuotes(f.positive, quote)).join(' ');
    blocks.push(`Focus refinements: ${fixText}`);
  }

  return { prompt: blocks.join('\n\n') };
}
