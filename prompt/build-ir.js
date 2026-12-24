import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as defaultCatalog from '../public/catalog.js';

const DATA_DRIVEN_CATEGORIES = new Set(['paint', 'rim', 'calipers', 'stance']);
const VALID_FIX_IDS = new Set(['plate', 'wheels', 'frame', 'parts', 'extra']);

// Front-loading order for diffusion models (major visual geometry/color first, finer details after).
const EDIT_PRIORITY = {
  paint: 10,
  finish: 15,
  livery: 20,
  fenders: 25,
  hood: 30,
  front: 35,
  skirts: 40,
  spoiler: 45,
  wheels: 50,
  tyres: 55,
  calipers: 60,
  stance: 65,
  fitment: 70,
  camber: 75,
  tint: 80,
  diffuser: 85,
  exhaust: 90
};

function makeError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function getField(form, key) {
  if (!form) return null;
  if (typeof form.get === 'function') return form.get(key);
  return Object.prototype.hasOwnProperty.call(form, key) ? form[key] : null;
}

function fill(template, vars) {
  let out = String(template ?? '');
  for (const [key, value] of Object.entries(vars)) {
    out = out.replaceAll(`{${key}}`, String(value ?? ''));
  }
  return out;
}

function lowercaseFirst(str) {
  if (!str) return '';
  // "GT wing" is an acronym, not a capitalized word.
  if (/^\p{Lu}{2}/u.test(str)) return str;
  return str[0].toLowerCase() + str.slice(1);
}

function asSpec(entry) {
  if (typeof entry === 'string') return { positive: entry };
  return entry ?? {};
}

export function sanitizeVehicleName(raw, maxLen = 60) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw !== 'string') throw makeError(400, 'Send the vehicle name as text.');
  return raw
    .replace(/[\p{Cc}\p{Cf}"'`“”‘’]/gu, ' ')
    .replace(/[^\p{L}\p{N} .,!&+()/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function validateSpecsCoverage(specs, catalog = defaultCatalog) {
  if (!specs || typeof specs !== 'object') {
    throw makeError(500, 'Prompt specs must be a valid JSON object.');
  }
  const dataDriven = specs.dataDriven ?? {};
  const categorySpecs = specs.categories ?? {};
  for (const category of catalog.categories ?? []) {
    if (DATA_DRIVEN_CATEGORIES.has(category.id)) {
      if (!dataDriven[category.id]) {
        throw makeError(500, `Prompt specs missing dataDriven rule for "${category.id}".`);
      }
      for (const opt of category.options) {
        if (opt.id === 'original') continue;
        if ((category.id === 'paint' || category.id === 'rim' || category.id === 'calipers') && !opt.hex) {
          throw makeError(500, `Catalog option "${category.id}.${opt.id}" is missing hex color.`);
        }
        if (category.id === 'stance' && !Number.isFinite(opt.deltaMm)) {
          throw makeError(500, `Catalog option "stance.${opt.id}" is missing deltaMm.`);
        }
      }
      continue;
    }
    const specMap = categorySpecs[category.id];
    if (!specMap) {
      throw makeError(500, `Prompt specs missing category "${category.id}".`);
    }
    for (const opt of category.options) {
      if (opt.id === 'original') continue;
      const entry = specMap[opt.id];
      if (!entry) {
        throw makeError(500, `Prompt specs missing wording for "${category.id}.${opt.id}".`);
      }
      if (category.id === 'spoiler') {
        if (!asSpec(entry.trunk).positive && !asSpec(entry.tailgate).positive) {
          throw makeError(500, `Prompt specs missing trunk/tailgate wording for "spoiler.${opt.id}".`);
        }
      } else if (!asSpec(entry).positive) {
        throw makeError(500, `Prompt specs missing positive wording for "${category.id}.${opt.id}".`);
      }
    }
  }
  for (const part of catalog.PRODUCT_PARTS ?? []) {
    const entry = specs.product?.[part.id];
    const positive = typeof entry === 'string' ? entry : entry?.positive;
    if (!positive) {
      throw makeError(500, `Prompt specs missing product wording for "product.${part.id}".`);
    }
  }
}

let specsCache = { key: '', data: null };

function resolveSpecsPath() {
  const override = process.env.PITLANE_PROMPT_SPECS?.trim();
  if (override) {
    return override.startsWith('file://') ? fileURLToPath(override) : override;
  }
  return fileURLToPath(new URL('./specs.json', import.meta.url));
}

export async function loadSpecs(catalog = defaultCatalog) {
  const filePath = resolveSpecsPath();
  let info;
  try {
    info = await stat(filePath);
  } catch (err) {
    throw makeError(500, `Could not read prompt specs at ${filePath}: ${err.message}`);
  }
  const cacheKey = `${filePath}|${info.mtimeMs}:${info.size}`;
  let data;
  if (cacheKey === specsCache.key && specsCache.data) {
    data = specsCache.data;
  } else {
    try {
      data = JSON.parse(await readFile(filePath, 'utf8'));
    } catch (err) {
      specsCache = { key: '', data: null };
      throw makeError(500, `Could not parse prompt specs at ${filePath}: ${err.message}`);
    }
    specsCache = { key: cacheKey, data };
  }
  validateSpecsCoverage(data, catalog);
  return data;
}

function normalizeImages(images) {
  if (!Array.isArray(images) || images.length === 0) {
    return [{ index: 1, role: 'primary', label: 'Primary car photo' }];
  }
  return images.map((entry, idx) => {
    const index = Number.isInteger(entry.index) && entry.index >= 1 ? entry.index : idx + 1;
    const role = String(entry.role || (idx === 0 ? 'primary' : 'reference'));
    const label = String(entry.label || (idx === 0 ? 'Primary car photo' : `Reference image ${index}`));
    const normalized = { index, role, label };
    if (entry.partId) normalized.partId = String(entry.partId);
    return normalized;
  });
}

function normalizeProducts(products, normalizedImages, catalog) {
  const partList = catalog.PRODUCT_PARTS ?? [];
  const byPartId = new Map();
  const rawList = Array.isArray(products) && products.length > 0
    ? products
    : normalizedImages.filter((img) => img.role === 'product' && img.partId).map((img) => ({
      partId: img.partId,
      imageIndex: img.index
    }));

  for (const item of rawList) {
    const partId = item?.partId ?? item?.part?.id ?? item?.id;
    const part = partList.find((p) => p.id === partId);
    if (!part) throw makeError(400, 'Choose which part your product replaces.');
    if (byPartId.has(part.id)) {
      throw makeError(400, `Send only one photo for the ${part.label.toLowerCase()}.`);
    }
    const matchedImage = normalizedImages.find((img) => img.role === 'product' && img.partId === part.id);
    const imageIndex = Number.isInteger(item.imageIndex) && item.imageIndex >= 1
      ? item.imageIndex
      : matchedImage?.index;
    if (!imageIndex) {
      throw makeError(400, `Missing image reference for product ${part.label.toLowerCase()}.`);
    }
    byPartId.set(part.id, { part, imageIndex });
  }
  return byPartId;
}

function productPositive(specs, partId) {
  const entry = specs.product[partId];
  return typeof entry === 'string' ? entry : entry.positive;
}

function productShort(specs, label, imageRef) {
  return fill(specs.product._short ?? "client's {label} from {imageRef}", {
    label: lowercaseFirst(label),
    imageRef
  });
}

function shortForOption(category, option) {
  const name = lowercaseFirst(option.brief ?? option.label);
  switch (category.id) {
    case 'finish': return `${name} paint finish`;
    case 'livery': return option.id === 'roof' ? 'gloss black roof panel only' : option.id === 'stripes' ? 'twin racing stripes' : name;
    case 'tint': return option.id === 'dark' ? '15% dark limousine tint on side and rear windows' : '35% smoke tint on side and rear windows';
    case 'wheels': return `${name} wheels`;
    case 'size': return `${option.label} tires`;
    case 'diameter': return `${option.brief ?? option.label}s`;
    case 'tyres': return `${name} tire sidewalls`;
    case 'front': return option.id === 'splitter' ? 'carbon-fiber front track splitter' : 'black front lip';
    case 'skirts': return option.id === 'blades' ? 'gloss black side skirt blades' : 'gloss black street side skirts';
    case 'diffuser': return option.id === 'race' ? 'carbon-fiber race diffuser' : 'subtle black rear diffuser';
    case 'fenders': return option.id === 'widebody' ? 'body-color widebody fenders' : 'body-color fender flares';
    case 'hood': return option.id === 'carbon' ? 'carbon-fiber hood' : 'body-color vented hood';
    case 'camber': return `${name} negative camber`;
    case 'fitment': return `${name} wheel fitment`;
    case 'exhaust': return `${name} exhaust tips`;
    default: return name;
  }
}

function buildSpoilerEdit({ spoilerOpt, spoilerBlack, product, rearType, specs }) {
  const finish = spoilerBlack ? 'gloss black' : null;
  if (product) {
    const imageRef = `Image ${product.imageIndex}`;
    const finishOrOriginal = finish ? `${finish} finish` : 'original finish and material';
    const positive = fill(productPositive(specs, 'spoiler'), { imageRef, finishOrOriginal });
    const shortBase = productShort(specs, product.part.label, imageRef);
    const short = finish ? `${shortBase} in ${finish}` : shortBase;
    return {
      id: 'spoiler',
      category: 'Rear spoiler',
      summary: finish ? `client's product (${imageRef}) in gloss black` : `client's product (${imageRef})`,
      positive,
      short,
      guard: specs.product._isolateGuard,
      priority: EDIT_PRIORITY.spoiler,
      imageIndex: product.imageIndex
    };
  }
  if (spoilerOpt.id === 'original' && spoilerBlack) {
    const entry = specs.categories.spoiler.blackOnly;
    return {
      id: 'spoiler',
      category: 'Rear spoiler',
      summary: 'gloss black finish on existing spoiler',
      positive: entry.positive,
      short: 'gloss black rear spoiler',
      guard: entry.guard,
      priority: EDIT_PRIORITY.spoiler
    };
  }
  const spec = specs.categories.spoiler[spoilerOpt.id];
  const defaultFinish = (variant) => (spoilerOpt.id === 'wing' && variant !== 'tailgate' ? 'carbon-fiber' : 'body-color');
  const spoilerLabel = lowercaseFirst(spoilerOpt.brief ?? spoilerOpt.label);

  const resolveVariant = (variant) => {
    const vSpec = asSpec(spec[variant]);
    const effectiveFinish = finish ?? defaultFinish(variant);
    const shortLabel = variant === 'tailgate' && spoilerOpt.id === 'wing'
      ? `${effectiveFinish} tailgate sport spoiler`
      : `${effectiveFinish} ${spoilerLabel} spoiler`;
    return {
      positive: fill(vSpec.positive, { finish: effectiveFinish }),
      short: vSpec.short ? fill(vSpec.short, { finish: effectiveFinish }) : shortLabel,
      guard: vSpec.guard
    };
  };

  let positive;
  let short;
  let guard;
  const mount = rearType === 'bed' && !spec.bed ? 'trunk' : rearType;
  if (mount && spec[mount]) {
    ({ positive, short, guard } = resolveVariant(mount));
  } else if (spec.trunk && spec.tailgate) {
    const trunk = resolveVariant('trunk');
    const tailgate = resolveVariant('tailgate');
    positive = `On a trunk-lid rear: ${trunk.positive} On a tailgate rear carrying the rear glass: ${tailgate.positive}`;
    short = `${trunk.short} (or ${tailgate.short} on a tailgate)`;
    // Each guard only holds for its own rear: "no endplates" would otherwise cancel the GT wing's.
    guard = [
      trunk.guard && `On a trunk-lid rear: ${trunk.guard}`,
      tailgate.guard && `On a tailgate rear: ${tailgate.guard}`
    ].filter(Boolean).join(' ') || undefined;
  } else {
    const only = spec.trunk ? 'trunk' : 'tailgate';
    ({ positive, short, guard } = resolveVariant(only));
  }

  const label = spoilerOpt.brief ?? spoilerOpt.label;
  return {
    id: 'spoiler',
    category: 'Rear spoiler',
    summary: finish ? `${label} in gloss black` : label,
    positive,
    short,
    guard,
    priority: EDIT_PRIORITY.spoiler
  };
}

function buildWheelEdit({ wheelsOpt, rimOpt, sizeOpt, diameterOpt, tyresOpt, product, wheelDesignIndex, specs }) {
  const hasNewDesign = wheelsOpt.id !== 'original' || Boolean(product);
  const hasNewRim = rimOpt.id !== 'original';
  const hasNewSize = sizeOpt.id !== 'original';
  const hasNewDiameter = diameterOpt.id !== 'original';
  if (!hasNewDesign && !hasNewRim && !hasNewSize && !hasNewDiameter) return null;

  const positiveParts = [];
  const shortParts = [];
  const guardParts = [];
  const summaryParts = [];
  let imageIndex;

  // 1. Design (product photo, catalog design + optional drawing, or keep photographed design)
  if (product) {
    const imageRef = `Image ${product.imageIndex}`;
    imageIndex = product.imageIndex;
    positiveParts.push(fill(productPositive(specs, 'wheels'), { imageRef, finishOrOriginal: hasNewRim ? 'the finish requested here' : 'its original finish' }));
    shortParts.push(productShort(specs, product.part.label, imageRef));
    guardParts.push(specs.product._isolateGuard);
    summaryParts.push(`client's wheel (${imageRef})`);
  } else if (wheelsOpt.id !== 'original') {
    const wSpec = asSpec(specs.categories.wheels[wheelsOpt.id]);
    positiveParts.push(wSpec.positive);
    shortParts.push(wSpec.short ?? `${wheelsOpt.id} wheels`);
    if (wSpec.guard) guardParts.push(wSpec.guard);
    summaryParts.push(wheelsOpt.brief ?? wheelsOpt.label);
    if (wheelDesignIndex) {
      const imageRef = `Image ${wheelDesignIndex}`;
      imageIndex = wheelDesignIndex;
      positiveParts.push(fill(specs.wheelsMeta.designDrawing.positive, { imageRef }));
      guardParts.push(fill(specs.wheelsMeta.designDrawing.guard, { imageRef }));
      summaryParts.push(`design ref ${imageRef}`);
    }
  } else {
    const keepText = asSpec(specs.wheelsMeta.keepDesign).positive;
    positiveParts.push(keepText);
    shortParts.push('photographed wheel design');
  }

  // 2. Finish (merged cleanly into the same wheel edit)
  if (hasNewRim) {
    const rimLabel = lowercaseFirst(rimOpt.brief ?? rimOpt.label);
    positiveParts.push(fill(specs.dataDriven.rim.positive, { label: rimLabel, hex: rimOpt.hex }));
    shortParts.push(fill(specs.dataDriven.rim.short, { label: rimLabel, hex: rimOpt.hex }));
    if (specs.dataDriven.rim.guard) guardParts.push(specs.dataDriven.rim.guard);
    summaryParts.push(`${rimLabel} (${rimOpt.hex})`);
  }

  // 3. Exact per-dimension size lock (stated cleanly ONCE)
  const sizeSpec = asSpec(specs.categories.size[sizeOpt.id]);
  const diamSpec = asSpec(specs.categories.diameter[diameterOpt.id]);
  positiveParts.push(`Dimensions: ${sizeSpec.positive}; ${diamSpec.positive}.`);
  if (hasNewSize) {
    shortParts.push(`${sizeOpt.label} tires`);
    summaryParts.push(`tires ${sizeOpt.brief ?? sizeOpt.label}`);
  }
  if (hasNewDiameter) {
    shortParts.push(`${diameterOpt.brief ?? diameterOpt.label}s`);
    summaryParts.push(diameterOpt.brief ?? diameterOpt.label);
  }

  // 4. Face-only lock when design changes on original tire size & rim diameter
  if (hasNewDesign && !hasNewSize && !hasNewDiameter) {
    const face = tyresOpt.id === 'original' ? specs.wheelsMeta.faceOnly : specs.wheelsMeta.faceOnlyStyledTire;
    positiveParts.push(face.positive);
    guardParts.push(face.guard);
  } else if (hasNewDesign) {
    guardParts.push(specs.wheelsMeta.allWheelsGuard);
  }

  const edit = {
    id: 'wheels',
    category: 'Wheels & tires',
    summary: summaryParts.join(', '),
    positive: positiveParts.join(' '),
    short: shortParts.join(', '),
    guard: guardParts.length ? guardParts.join(' ') : undefined,
    priority: EDIT_PRIORITY.wheels
  };
  if (imageIndex) edit.imageIndex = imageIndex;
  return edit;
}

export function createBuildIR({
  form,
  output = 'preview',
  viewCount = 1,
  plan = null,
  catalog = defaultCatalog,
  specs,
  images = [],
  products = [],
  fixes = null
} = {}) {
  if (!specs) throw makeError(500, 'Prompt specs are required to build prompt IR.');

  // 1. Vehicle & body style validation
  const bodyId = String(getField(form, 'body') || 'auto');
  const style = (catalog.BODY_STYLES ?? []).find(({ id }) => id === bodyId);
  if (!style) throw makeError(400, 'Choose a valid body style.');

  const vehicleName = sanitizeVehicleName(getField(form, 'vehicle'), catalog.MAX_VEHICLE_NAME ?? 60);

  // 2. Normalize forward 1-based image manifest & products
  const normalizedImages = normalizeImages(images);
  const detailSheet = normalizedImages.find((img) => img.role === 'detail-sheet') ?? null;
  const wheelDesign = normalizedImages.find((img) => img.role === 'wheel-design') ?? null;
  const productMap = normalizeProducts(products, normalizedImages, catalog);

  if (wheelDesign && productMap.size > 0) {
    throw makeError(400, 'Send either a wheel design drawing or a product image, not both.');
  }

  // 3. Scene & layout resolution
  const scene = getField(form, 'scene') === 'original' ? 'original' : 'studio';
  const redrawsAllPanels = Boolean(plan?.studio);
  const layoutId = scene === 'original'
    ? 'original'
    : redrawsAllPanels
      ? 'studio-views'
      : plan
        ? 'four-views'
        : output === 'sheet' && Number(viewCount) > 1
          ? 'sheet'
          : 'preview';
  const layoutSpecKey = layoutId === 'studio-views' ? 'studioViews' : layoutId === 'four-views' ? 'fourViews' : layoutId;
  const layoutSpec = specs.layouts[layoutSpecKey];
  const effectiveViewCount = plan ? plan.length : Math.max(1, Number(viewCount) || 1);

  const panels = Array.isArray(plan)
    ? plan.map((p, idx) => ({
      index: idx + 1,
      position: p.position,
      kind: p.kind,
      angleId: p.angle.id,
      angleLabel: p.angle.label,
      anglePrompt: p.angle.prompt
    }))
    : null;

  // 4. Validate all catalog categories
  const rearHidden = getField(form, 'rear-visible') === 'off';
  // Straight front views hide even the diffuser, which a front three-quarter still shows as a sliver.
  const frontOnly = getField(form, 'front-only') === 'on';
  const selectedOptions = new Map();
  const droppedRear = [];

  for (const category of catalog.categories) {
    const rawVal = getField(form, category.id);
    const option = category.options.find(({ id }) => id === rawVal);
    if (!option) {
      throw makeError(400, `Choose a valid ${category.label.toLowerCase()}.`);
    }
    if (option.bodies && style.id !== 'auto' && !option.bodies.includes(style.id)) {
      throw makeError(400, `${option.label} does not fit this body style. Choose another ${category.label.toLowerCase()}.`);
    }
    const product = productMap.get(category.id) ?? null;
    if (product && option.id !== 'original') {
      throw makeError(400, `Your product replaces the ${category.label.toLowerCase()}. Set it to Original.`);
    }
    selectedOptions.set(category.id, option);
  }

  // Wheel design drawing validation
  const wheelsOpt = selectedOptions.get('wheels');
  if (wheelDesign && wheelsOpt.id === 'original') {
    throw makeError(400, 'A wheel design drawing needs a new wheel design.');
  }

  // 5. Build cohesive edits & rearEdits
  const edits = [];
  const rearEdits = [];
  const unchangedLabels = [];
  const paintOpt = selectedOptions.get('paint');
  const liveryOpt = selectedOptions.get('livery');
  const tintOpt = selectedOptions.get('tint');
  const rimOpt = selectedOptions.get('rim');
  const sizeOpt = selectedOptions.get('size');
  const diameterOpt = selectedOptions.get('diameter');
  const spoilerOpt = selectedOptions.get('spoiler');
  const spoilerBlack = getField(form, 'spoiler-black') === 'on';

  const wheelCategoryIds = new Set(['wheels', 'rim', 'size', 'diameter']);
  let wheelEditPlaced = false;

  for (const category of catalog.categories) {
    const option = selectedOptions.get(category.id);
    const product = productMap.get(category.id) ?? null;

    // Cohesive Wheel group (wheels + rim + size + diameter + product.wheels + design drawing)
    if (wheelCategoryIds.has(category.id)) {
      if (!wheelEditPlaced) {
        const wheelEdit = buildWheelEdit({
          wheelsOpt,
          rimOpt,
          sizeOpt,
          diameterOpt,
          tyresOpt: selectedOptions.get('tyres'),
          product: productMap.get('wheels') ?? null,
          wheelDesignIndex: wheelDesign?.index ?? null,
          specs
        });
        if (wheelEdit) {
          edits.push(wheelEdit);
          wheelEditPlaced = true;
        }
      }
      // A client's wheel brings its own finish, so the photographed one is not kept.
      const replaced = product || (category.id === 'rim' && productMap.has('wheels'));
      if (option.id === 'original' && !replaced) {
        unchangedLabels.push(category.label);
      }
      continue;
    }

    // Cohesive Spoiler group (spoiler + spoiler-black + product.spoiler)
    if (category.id === 'spoiler') {
      if (option.id !== 'original' || spoilerBlack || product) {
        edits.push(buildSpoilerEdit({
          spoilerOpt: option,
          spoilerBlack,
          product,
          rearType: style.rear ?? null,
          specs
        }));
      } else {
        unchangedLabels.push(category.label);
      }
      continue;
    }

    // Rear-face-only parts hidden when rear-visible=off (drops exhaust, keeps diffuser)
    const hiddenHere = (category.rearFaceOnly && rearHidden) || (category.rearOnly && frontOnly);
    if (hiddenHere && (option.id !== 'original' || product)) {
      droppedRear.push(category.label.toLowerCase());
      continue;
    }

    // Unchanged category
    if (option.id === 'original' && !product) {
      if (category.id !== 'tint') unchangedLabels.push(category.label);
      continue;
    }

    // Product edit for non-wheel, non-spoiler categories
    if (product) {
      const imageRef = `Image ${product.imageIndex}`;
      const posRaw = fill(productPositive(specs, product.part.id), { imageRef });
      const rearGuard = category.rearOnly ? specs.rearGuards[category.id] : null;
      const item = {
        id: category.id,
        category: category.label,
        summary: `client's product (${imageRef})`,
        positive: rearGuard ? `${posRaw} ${rearGuard.positive}` : posRaw,
        short: productShort(specs, product.part.label, imageRef),
        guard: [specs.product._isolateGuard, rearGuard?.guard].filter(Boolean).join(' '),
        priority: EDIT_PRIORITY[category.id] ?? 50,
        imageIndex: product.imageIndex
      };
      (category.rearOnly ? rearEdits : edits).push(item);
      continue;
    }

    // Data-driven categories: paint, calipers, stance (rim handled in wheel group)
    if (category.id === 'paint') {
      const brief = option.brief ?? option.label;
      const rule = specs.dataDriven.paint;
      const { mirrors, sills, decals } = specs.observed;
      const seen = (rules, field) => (Object.hasOwn(rules, getField(form, field) ?? '') ? rules[getField(form, field)] : undefined);
      const trim = [
        seen(mirrors, 'mirrors') ?? mirrors.unknown,
        selectedOptions.get('skirts').id === 'original' && !productMap.has('skirts') && seen(sills, 'sills'),
        selectedOptions.get('livery').id === 'original' && decals
      ].filter(Boolean).join(' ');
      edits.push({
        id: 'paint',
        category: category.label,
        summary: `${brief} (${option.hex})`,
        positive: `${fill(rule.positive, { brief, hex: option.hex })} ${trim}`,
        short: fill(rule.short, { brief, hex: option.hex }),
        guard: rule.guard,
        priority: EDIT_PRIORITY.paint
      });
      continue;
    }
    if (category.id === 'calipers') {
      const label = lowercaseFirst(option.brief ?? option.label);
      const rule = specs.dataDriven.calipers;
      edits.push({
        id: 'calipers',
        category: category.label,
        summary: `gloss ${label} (${option.hex})`,
        positive: fill(rule.positive, { label, hex: option.hex }),
        short: fill(rule.short, { label, hex: option.hex }),
        guard: rule.guard,
        priority: EDIT_PRIORITY.calipers
      });
      continue;
    }
    if (category.id === 'stance') {
      const rule = specs.dataDriven.stance;
      const absDelta = Math.abs(option.deltaMm);
      const isLifted = option.deltaMm > 0;
      const isSlammed = option.deltaMm <= -60;
      const posTpl = isLifted ? rule.lifted : isSlammed ? rule.slammed : rule.lowered;
      const shortText = isLifted ? `lifted +${absDelta} mm stance` : isSlammed ? `slammed -${absDelta} mm stance` : `lowered -${absDelta} mm stance`;
      edits.push({
        id: 'stance',
        category: category.label,
        summary: option.brief ?? option.label,
        positive: fill(posTpl, { absDelta }),
        short: shortText,
        guard: rule.guard,
        priority: EDIT_PRIORITY.stance
      });
      continue;
    }

    // Shape-specific categories
    const spec = asSpec(specs.categories[category.id][option.id]);
    const sceneReflections = scene === 'studio'
      ? 'soft studio reflections on the glass'
      : 'ambient reflections matching the photographed scene';
    let positive = fill(spec.positive, { sceneReflections });
    const guardParts = [];
    if (spec.guard) guardParts.push(spec.guard);
    if (category.rearOnly && specs.rearGuards[category.id]) {
      positive = `${positive} ${specs.rearGuards[category.id].positive}`;
      guardParts.push(specs.rearGuards[category.id].guard);
    }
    const item = {
      id: category.id,
      category: category.label,
      summary: option.brief ?? option.label,
      positive,
      short: spec.short ?? shortForOption(category, option),
      guard: guardParts.length ? guardParts.join(' ') : undefined,
      priority: EDIT_PRIORITY[category.id] ?? 50
    };
    (category.rearOnly ? rearEdits : edits).push(item);
  }

  // Validate non-empty visible build
  if (edits.length === 0 && rearEdits.length === 0) {
    if (droppedRear.length > 0) {
      throw makeError(400, `No visible change: ${droppedRear.join(' and ')} sit on the rear, and no view in this render shows it.`);
    }
    throw makeError(400, 'Choose at least one change to render.');
  }

  // 6. Contradiction-free roof preservation lock
  const roofSeen = getField(form, 'roof');
  let roofLock = null;
  if (liveryOpt.id !== 'roof') {
    if (roofSeen === 'body') {
      if (paintOpt.id !== 'original') {
        const brief = paintOpt.brief ?? paintOpt.label;
        const rSpec = asSpec(specs.observed.roof.bodyRepainted);
        roofLock = {
          positive: fill(rSpec.positive, { brief, hex: paintOpt.hex }),
          guard: rSpec.guard
        };
      } else {
        roofLock = { ...asSpec(specs.observed.roof.bodySame) };
      }
    } else if (roofSeen === 'black' || roofSeen === 'glass' || roofSeen === 'carbon') {
      roofLock = { ...asSpec(specs.observed.roof[roofSeen]) };
    } else if (paintOpt.id !== 'original') {
      const brief = paintOpt.brief ?? paintOpt.label;
      const rSpec = asSpec(specs.observed.roof.generalRepaint);
      roofLock = {
        positive: fill(rSpec.positive, { brief, hex: paintOpt.hex }),
        guard: rSpec.guard
      };
    }
  }

  if (roofLock && liveryOpt.id === 'stripes' && roofSeen !== 'glass') {
    roofLock = {
      positive: `${roofLock.positive.replace(/\.$/, '')}, with the requested racing stripes crossing any painted or carbon roof.`,
      guard: roofLock.guard ? 'Leave the roof finish around the stripes unchanged.' : undefined
    };
  }

  // 7. Contradiction-free tint preservation lock (ONLY when tint === 'original')
  const tintSeen = getField(form, 'tint-seen');
  let tintLock = null;
  if (tintOpt.id === 'original') {
    if (tintSeen === 'clear' || tintSeen === 'light' || tintSeen === 'dark') {
      tintLock = { ...asSpec(specs.observed.tint[tintSeen]) };
    } else {
      tintLock = { ...asSpec(specs.categories.tint.keep) };
    }
  }

  // 8. Contradiction-free plate mode
  const platesField = getField(form, 'plates');
  const platesMode = scene === 'original'
    ? 'original'
    : ['front', 'rear', 'both'].includes(platesField)
      ? 'present'
      : platesField === 'none' ? 'none' : 'unknown';
  const plateSpec = specs.plates[platesMode];

  // 9. Corrections / fixes (branched on plate mode and redrawsAllPanels)
  const rawFixes = fixes !== null && fixes !== undefined
    ? (Array.isArray(fixes) ? fixes : String(fixes).split(','))
    : String(getField(form, 'fixes') ?? '').split(',');
  const fixIds = [...new Set(rawFixes.map((id) => String(id).trim()).filter((id) => VALID_FIX_IDS.has(id)))];
  const resolvedFixes = fixIds.map((id) => {
    if (id === 'plate') {
      const key = platesMode === 'present' ? 'platePresent' : platesMode === 'none' ? 'plateNone' : 'plateOriginal';
      return { id, ...asSpec(specs.fixes[key]) };
    }
    if (id === 'extra' && scene === 'studio') {
      return { id, ...asSpec(specs.fixes.extraStudio) };
    }
    if (id === 'frame' && redrawsAllPanels) {
      return { id, ...asSpec(specs.fixes.frameStudio) };
    }
    return { id, ...asSpec(specs.fixes[id]) };
  });

  // 10. Body style spec (custom body styles hot-reloaded from catalog.js fall back to style.prompt)
  const rawBodySpec = specs.bodyStyles[style.id] ?? (style.prompt ? { positive: style.prompt } : specs.bodyStyles.auto);
  const bodyStylePositive = typeof rawBodySpec === 'string' ? rawBodySpec : rawBodySpec.positive;
  const bodyStyleGuard = typeof rawBodySpec === 'string' ? (specs.bodyStyles._guard ?? '') : (rawBodySpec.guard ?? '');

  // 11. Wheel size lock flag (true whenever neither size nor diameter changed)
  const wheelSizeLocked = sizeOpt.id === 'original' && diameterOpt.id === 'original';

  // Identity and proportion locks leave out whatever a selected edit changes on purpose.
  const widened = productMap.has('fenders') || selectedOptions.get('fenders').id === 'widebody' || selectedOptions.get('fitment').id !== 'original';
  const keptProportions = [
    'length',
    selectedOptions.get('stance').id === 'original' && 'height',
    'wheelbase', 'overhangs',
    wheelSizeLocked && 'wheel-to-body ratio',
    !widened && 'track width'
  ].filter(Boolean).join(', ');
  const { identity, proportions } = specs.shared;

  // 12. Scene spec
  const sceneSpec = scene === 'studio'
    ? {
      positive: specs.scene.studio.positive,
      lighting: specs.scene.studio.lighting,
      short: specs.scene.studio.short,
      guard: specs.scene.studio.guard
    }
    : {
      positive: specs.scene.original.positive,
      lighting: null,
      short: specs.scene.original.short,
      guard: specs.scene.original.guard
    };

  return {
    scene,
    layout: {
      id: layoutId,
      viewCount: effectiveViewCount,
      redrawsAllPanels,
      preservesFraming: !redrawsAllPanels,
      panels,
      positive: fill(layoutSpec.positive, { viewCount: effectiveViewCount }),
      short: fill(layoutSpec.short, { viewCount: effectiveViewCount }),
      guard: layoutSpec.guard
    },
    vehicle: {
      name: vehicleName,
      bodyStyleId: style.id,
      bodyStyleLabel: style.label ?? style.id,
      bodyStylePositive,
      bodyStyleGuard,
      rearType: style.rear ?? null
    },
    plates: {
      mode: platesMode,
      positiveTemplate: plateSpec.positive,
      shortTemplate: plateSpec.short,
      guard: plateSpec.guard
    },
    images: normalizedImages,
    detailSheetIndex: detailSheet?.index ?? null,
    wheelDesignIndex: wheelDesign?.index ?? null,
    edits,
    rearEdits,
    preserve: {
      unchangedLabels,
      roofLock,
      tintLock,
      wheelSizeLocked,
      shared: {
        identity: { ...identity, positive: fill(identity.positive, { centerCaps: productMap.has('wheels') ? '' : ' center caps,' }) },
        proportions: { ...proportions, positive: fill(proportions.positive, { kept: keptProportions }) },
        sharpness: specs.shared.sharpness,
        detailSheet: detailSheet ? fill(specs.shared.detailSheet, { index: detailSheet.index }) : null
      }
    },
    sceneSpec,
    fixes: resolvedFixes,
    meta: {
      hasRearExhaust: rearEdits.some((e) => e.id === 'exhaust'),
      hasRearDiffuser: rearEdits.some((e) => e.id === 'diffuser'),
      rearHidden,
      droppedRear,
      editCount: edits.length + rearEdits.length
    }
  };
}
