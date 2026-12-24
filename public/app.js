import { groupIcons, partIcons } from './part-art.js';
import { kitArt, vehicleMini, vehicleSide, vehicleSidePart, vehicleTop } from './vehicle-art.js';
import { assignDefaultAngles, buildViewPlan, finalModes, layoutColumns, studioViewPlan } from './views.js';
import { saveRender } from './render-history.js';
import { createEngineMode } from './engine-mode.js';
import { createGeneratingEffect } from './generating-effect.js';
import {
  BODY_STYLES,
  categories,
  groups,
  MAX_CAR_PHOTOS,
  MAX_DECISION_PHOTOS,
  MAX_EDIT_IMAGES,
  MAX_GPT_EDIT_IMAGES,
  MAX_VEHICLE_NAME,
  VIEW_ANGLES
} from './catalog.js';
import {
  createSourceLayout,
  imageForEdit,
  prepareSourceTile,
  readPhoto,
  shortName,
  wireCarPhotoDrop
} from './photo-intake.js';
import { createStageZoom } from './stage-zoom.js';
import { createProductUploads } from './product-uploads.js';
import { createVehicleCombobox } from './vehicle-combobox.js';
import { createRenderInspection } from './render-inspection.js';
import { createStageChrome } from './stage-chrome.js';

const byId = (id) => document.getElementById(id);
// Form field of a category toggle, for example "spoiler-black".
const toggleName = (category) => `${category.id}-${category.toggle.id}`;

const options = byId('options');
const photoInput = byId('photo');
const angleOptions = byId('angle-options');
const renderButton = byId('render');
const build = byId('build');
const viewport = byId('viewport');
const vehicle = byId('vehicle');
const beforeImage = byId('before');
const sourceViews = byId('source-views');
const bodyStyle = byId('body-style');
const vehicleName = byId('vehicle-name');
const viewButtons = document.querySelectorAll('[data-view]');
const generatingEffect = createGeneratingEffect(viewport, vehicle);

let photo;
let references = [];
let sourceUrl;
const resultUrls = new Map();
// Each render keeps the image it was made from (main photo or composed source sheet) and which
// photos those were, so it stays viewable and comparable after the photo set changes.
const renderSources = new Map();
const renderPhotos = new Map();
const renderBuilds = new Map();

let photos = [];
let mainIndex = 0;
const photoUrls = new Map();
const photoDetails = new Map();

function release(url) {
  if (!url) return;
  const used = [...photoUrls.values(), ...resultUrls.values(), ...renderSources.values()];
  if (!used.includes(url)) URL.revokeObjectURL(url);
}

let engine = {
  ready: false,
  recognition: false,
  acceptsWebp: true,
  labRecognition: false,
  labAllowed: false,
  label: 'Checking…',
  message: ''
};
let detectingVehicle = false;
// The read to run once the current one ends: '' (none), 'check' (the photo set) or 'full' (the car).
let nextDetection = '';
// Photos loaded before the studio knew it could read them: they are read as soon as it can.
let unreadPhotos = false;
let vehicleDetected = false;
// Set while the name on screen was typed by hand, even over a detected one.
let vehicleTyped = false;
let vehicleExpanded = false;
let bodyTouched = false;
let photosMismatch = false;
let platesSeen = null;
let roofSeen = null;
let tintSeen = null;
// Whether mirrors, handles and sills share the body color, so a repaint treats them as this car does.
let mirrorsSeen = null;
let sillsSeen = null;
let photosOverride = false;
const SAME_MODEL_MIN = 0.35;
const sameModelVerdict = (score) => Number.isFinite(score) && score < SAME_MODEL_MIN && !photosOverride;
let rendering = false;
let loadingPhoto = false;
let currentView = 'original';
let renderedParts = null;
let lastModCount = -1;
let lastVehicleArtStyle = null;
let cachedLayout = null;
let layoutRequest = 0;
let renderStarts = 0;

const foundryLab = () => (engine.labAllowed ? byId('model-lab') : null);
const recognitionAvailable = () => engine.recognition || Boolean(foundryLab() && engine.labRecognition);
// Edit photo is the only final that keeps the photographed scene; every other final is a studio render.
const isOriginalScene = () => planMode() === 'edit';

// ---- Customize menu & profile drawings --------------------------------------------------

const PROFILE_PARTS = {
  'livery.original': (profile) => vehicleSide(profile),
  'livery.stripes': (profile) => vehicleTop(profile, 'stripes'),
  'livery.side': (profile) => vehicleSide(profile, { stripe: true }),
  'livery.roof': (profile) => vehicleTop(profile, 'roof'),
  ...Object.fromEntries([
    ['original', 0], ['lifted', 40], ['street', -20], ['track', -35], ['slammed', -60]
  ].map(([option, deltaMm]) => [`stance.${option}`, (profile) => vehicleSide(profile, { heightDelta: deltaMm })])),
  ...Object.fromEntries([
    ['skirts', 'original'], ['skirts', 'street'], ['skirts', 'blades'],
    ['fenders', 'original'], ['fenders', 'flares'], ['fenders', 'widebody'],
    ['spoiler', 'original'], ['spoiler', 'lip'], ['spoiler', 'ducktail'],
    ['spoiler', 'roof'], ['spoiler', 'wing']
  ].map(([group, kind]) => [`${group}.${kind}`, (profile) => vehicleSidePart(profile, group, kind)]))
};

const profileCards = [];
function updateProfileArt() {
  const profile = bodyStyle.value || 'sedan';
  for (const { art, draw } of profileCards) art.innerHTML = draw(profile);
  updateRearOptions();
}

function updateRearOptions() {
  const style = bodyStyle.value && bodyStyle.value !== 'auto' ? bodyStyle.value : 'sedan';
  for (const category of categories) {
    for (const option of category.options.filter((choice) => choice.bodies)) {
      const input = options.querySelector(`input[name="${category.id}"][value="${option.id}"]`);
      if (!input) continue;
      const fits = option.bodies.includes(style);
      input.closest('.choice').hidden = !fits;
      if (!fits && input.checked) {
        options.querySelector(`input[name="${category.id}"][value="original"]`).checked = true;
        const toggle = category.toggle && options.querySelector(`input[name="${toggleName(category)}"]`);
        if (toggle) toggle.checked = false;
        options.dispatchEvent(new Event('change'));
      }
    }
  }
}

const WIDE_ICONS = new Set(['livery', 'tint', 'stance', 'camber', 'fitment']);
const lineIcon = (body) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;

const groupBar = document.createElement('div');
groupBar.className = 'menu-groups';
groupBar.setAttribute('role', 'group');
groupBar.setAttribute('aria-label', 'Part groups');
const sectionHead = document.createElement('div');
sectionHead.className = 'section-head';
const sectionTitle = document.createElement('h3');
const resetGroup = document.createElement('button');
resetGroup.type = 'button';
resetGroup.className = 'link-button';
resetGroup.innerHTML = `${lineIcon('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/>')}<span></span>`;
sectionHead.append(sectionTitle, resetGroup);
const panels = document.createElement('div');
panels.className = 'menu-panels';
options.append(groupBar, sectionHead, panels);

for (const group of groups) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.group = group.id;
  button.innerHTML = groupIcons[group.id] ?? '';
  const name = document.createElement('span');
  name.textContent = group.label;
  const count = document.createElement('i');
  count.className = 'group-dot';
  count.hidden = true;
  const label = document.createElement('span');
  label.className = 'visually-hidden group-count';
  button.append(name, count, label);
  button.addEventListener('click', () => showGroup(group.id));
  groupBar.append(button);
}

const partRows = new Map();
for (const category of categories) {
  const panel = document.createElement('details');
  panel.id = `panel-${category.id}`;
  panel.className = `part menu-panel ${category.id}`;
  panel.dataset.category = category.id;
  panel.dataset.group = category.group;
  panel.setAttribute('name', `parts-${category.group}`);
  panel.hidden = category.group !== groups[0].id;

  const summary = document.createElement('summary');
  summary.id = `tab-${category.id}`;
  const icon = document.createElement('span');
  icon.className = 'part-icon';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'part-text';
  const title = document.createElement('span');
  title.className = 'part-name';
  title.textContent = category.id === 'wheels' ? 'Browse wheel library' : category.label;
  const pick = document.createElement('span');
  pick.className = 'part-pick';
  const badge = document.createElement('span');
  badge.className = 'part-badge';
  badge.textContent = 'Your product';
  badge.hidden = true;
  text.append(title, pick, badge);
  const value = document.createElement('span');
  value.className = 'part-value';
  summary.append(icon, text, value);
  summary.insertAdjacentHTML('beforeend', '<span class="part-check" aria-hidden="true"><svg class="icon"><use href="#i-check"/></svg></span><svg class="icon chevron" aria-hidden="true"><use href="#i-chevron"/></svg>');
  partRows.set(category.id, { panel, icon, value, pick, badge, lastArtKey: '' });

  const body = document.createElement('div');
  body.className = 'part-body';
  const field = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.className = 'visually-hidden';
  legend.textContent = category.label;
  const choices = document.createElement('div');
  const kit = category.group === 'kit';
  choices.className = `choices${kit || WIDE_ICONS.has(category.id) ? ' wide' : ''}${kit ? ' kit' : ''}`;
  for (const option of category.options) {
    const label = document.createElement('label');
    label.className = 'choice';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = category.id;
    input.value = option.id;
    input.checked = option.id === 'original';
    const art = document.createElement('span');
    art.className = 'card-art';
    const key = `${category.id}.${option.id}`;
    const draw = PROFILE_PARTS[key];
    const svg = kitArt[key] ?? partIcons[key];
    if (draw) profileCards.push({ art, draw });
    else if (svg) art.innerHTML = svg;
    else if (category.swatches) {
      const swatch = document.createElement('i');
      swatch.className = 'swatch';
      if (option.hex) swatch.style.backgroundColor = option.hex;
      art.append(swatch);
    }
    const name = document.createElement('span');
    name.className = 'card-name';
    name.textContent = option.label;
    label.append(input, art, name);
    choices.append(label);
  }
  field.append(legend, choices);
  if (category.toggle) {
    const toggle = document.createElement('label');
    toggle.className = 'choice-toggle';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.name = toggleName(category);
    box.value = 'on';
    toggle.append(box, category.toggle.label);
    field.append(toggle);
  }
  body.append(field);
  panel.append(summary, body);
  panels.append(panel);
}

// ---- Extracted feature controllers ------------------------------------------------------

const productUploads = createProductUploads({
  panelsContainer: panels,
  categories,
  options,
  partRows,
  toggleName,
  isRendering: () => rendering,
  canIdentifyPart: () => recognitionAvailable(),
  getLab: foundryLab,
  onChange: () => options.dispatchEvent(new Event('change'))
});

const stageZoom = createStageZoom({
  viewport,
  vehicle,
  beforeImage,
  compareBox: byId('compare'),
  splitInput: byId('split'),
  zoomControls: byId('zoom-controls'),
  zoomOutButton: byId('zoom-out'),
  zoomInButton: byId('zoom-in'),
  zoomResetButton: byId('zoom-reset'),
  canZoom: () => Boolean(sourceUrl) && !rendering && !vehicle.hidden && currentView !== 'sources',
  isComparing: () => currentView === 'compare' && !rendering
});

const chrome = createStageChrome({
  viewport,
  getFittedParts: () => fittedParts(),
  onFitChange: () => stageZoom.syncCompareAlignment()
});
chrome.initSegmentedIndicator(document.querySelector('.view-switch'));

const vehicleCombobox = createVehicleCombobox({
  input: vehicleName,
  list: byId('vehicle-options'),
  suggestionsBox: byId('vehicle-suggestions'),
  dialog: byId('model-dialog'),
  onPickVehicle: (label) => pickVehicle(label),
  onTypeMyself: () => {
    byId('vehicle-panel').open = true;
    vehicleExpanded = true;
    updateControls();
    vehicleName.focus();
  }
});

const partKey = (category) => {
  const product = productUploads.productOf(category);
  return `${build.elements[category.id].value}${category.toggle && build.elements[toggleName(category)]?.checked ? '+' : ''}`
    + (product ? `#${productUploads.productEntryKey(product)}` : '');
};
const currentParts = () => Object.fromEntries(categories.map((category) => [category.id, partKey(category)]));

const inspection = createRenderInspection({
  getRecognitionAvailable: () => recognitionAvailable(),
  getLab: foundryLab,
  isRendering: () => rendering,
  triggerCorrectionRender: () => {
    if (renderButton.disabled) return false;
    renderButton.click();
    return true;
  }
});

// ---- Group navigation & guided build ----------------------------------------------------

let activeGroup = categories[0].group;
function showGroup(id, { advance = false } = {}) {
  activeGroup = id;
  const group = groups.find((candidate) => candidate.id === id);
  for (const button of groupBar.children) button.setAttribute('aria-pressed', String(button.dataset.group === id));
  for (const panel of panels.children) {
    panel.hidden = panel.dataset.productGroup ? panel.dataset.productGroup !== id : panel.dataset.group !== id;
  }
  sectionTitle.textContent = group.label;
  resetGroup.querySelector('span').textContent = `Reset ${group.label.toLowerCase()}`;
  const rows = [...panels.children].filter((panel) => panel.dataset.group === id);
  const settled = rows.some((panel) => panel.classList.contains('fitted'));
  if (advance) {
    for (const panel of rows) panel.open = panel === rows[0];
  } else if (settled) {
    for (const panel of rows) panel.open = false;
  } else if (!rows.some((panel) => panel.open)) {
    rows[0].open = true;
  }
  updateResetButton();
}

function showCategory(id, focus = false) {
  const { group } = categories.find((category) => category.id === id);
  showGroup(group);
  const { panel } = partRows.get(id);
  panel.open = true;
  if (focus) {
    panel.querySelector('summary').focus();
    panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function fittedParts() {
  return categories.map((category) => {
    const value = build.elements[category.id].value;
    const option = category.options.find(({ id }) => id === value);
    const toggled = category.toggle && build.elements[toggleName(category)]?.checked;
    if (productUploads.productOf(category)) {
      return { category, option: { id: 'product', label: toggled ? `Your product · ${category.toggle.label}` : 'Your product' } };
    }
    if (!toggled) return { category, option };
    return { category, option: { ...option, id: `${option.id}+${category.toggle.id}`, label: `${option.label} · ${category.toggle.label}` } };
  }).filter(({ option }) => option && option.id !== 'original');
}

function updateResetButton(fitted = fittedParts()) {
  resetGroup.disabled = Boolean(rendering) || !fitted.some(({ category }) => category.group === activeGroup);
}

resetGroup.addEventListener('click', () => {
  for (const category of categories.filter(({ group }) => group === activeGroup)) {
    const original = options.querySelector(`input[name="${category.id}"][value="original"]`);
    if (original) original.checked = true;
    if (category.toggle) options.querySelector(`input[name="${toggleName(category)}"]`).checked = false;
  }
  productUploads.resetGroupProducts(activeGroup);
  options.dispatchEvent(new Event('change'));
});

function advanceFrom(panel, { focus = false } = {}) {
  panel.open = false;
  const rows = [...panels.querySelectorAll(`details.part[data-group="${panel.dataset.group}"]`)];
  const next = rows[rows.indexOf(panel) + 1];
  if (next) {
    next.open = true;
    if (focus) next.querySelector('summary').focus({ preventScroll: true });
    requestAnimationFrame(() => next.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    return;
  }
  const nextGroup = groups[groups.findIndex(({ id }) => id === panel.dataset.group) + 1];
  if (!nextGroup) return;
  showGroup(nextGroup.id, { advance: true });
  if (focus) panels.querySelector(`details.part[data-group="${nextGroup.id}"] summary`)?.focus({ preventScroll: true });
  requestAnimationFrame(() => panels.scrollTo({ top: 0 }));
}

// A pick by pointer moves on to the next part. Arrow keys also pick every option they pass, so a
// keyboard moves on with Enter instead; Enter would otherwise submit the form and start a render.
let pickedByPointer = false;
let choiceWasChosen = false;
panels.addEventListener('pointerdown', (event) => {
  const input = event.target.closest?.('.choice')?.querySelector('input[type=radio]');
  pickedByPointer = true;
  choiceWasChosen = Boolean(input?.checked);
});
panels.addEventListener('keydown', (event) => {
  pickedByPointer = choiceWasChosen = false;
  if (event.key !== 'Enter' || !event.target.matches('input[type=radio], input[type=checkbox]')) return;
  event.preventDefault();
  const panel = event.target.closest('details.part');
  if (panel) advanceFrom(panel, { focus: true });
});
panels.addEventListener('change', (event) => {
  if (!event.isTrusted || !pickedByPointer || event.target.type !== 'radio') return;
  const panel = event.target.closest('details.part');
  // A part with an extra checkbox (the spoiler's Gloss black) stays open so it can be ticked.
  if (panel && !panel.querySelector('.choice-toggle')) advanceFrom(panel);
});
panels.addEventListener('click', (event) => {
  if (!event.isTrusted || !choiceWasChosen) return;
  const input = event.target.closest?.('.choice')?.querySelector('input[type=radio]');
  if (!input?.checked) return;
  const panel = input.closest('details.part');
  if (panel) advanceFrom(panel);
});

function updatePartRow(category, option) {
  const row = partRows.get(category.id);
  const { panel, icon, value, pick, badge } = row;
  const product = productUploads.productOf(category);
  const mine = Boolean(product);
  const checkedValue = build.elements[category.id].value;
  const profileKey = `${category.id}.${checkedValue}`;
  const artKey = mine
    ? `product:${product.url}`
    : PROFILE_PARTS[profileKey]
      ? `profile:${bodyStyle.value || 'sedan'}:${checkedValue}`
      : `opt:${checkedValue}`;

  // Only replace the row icon DOM when the art actually changed.
  if (row.lastArtKey !== artKey) {
    row.lastArtKey = artKey;
    if (mine) {
      icon.innerHTML = `<img src="${product.url}" alt="">`;
    } else {
      const checked = options.querySelector(`input[name="${category.id}"]:checked`);
      const art = checked?.closest('.choice')?.querySelector('.card-art');
      icon.innerHTML = art ? art.innerHTML : '';
      icon.querySelector('.swatch')?.classList.toggle('rim', category.id === 'rim');
    }
  }

  const designs = category.options.length - 1;
  value.textContent = option?.label ?? (category.id === 'wheels' ? `${designs} designs` : 'Original');
  pick.textContent = mine ? shortName(product.file.name) : option?.label ?? '';
  pick.title = mine ? product.file.name : '';
  badge.hidden = !mine;
  panel.classList.toggle('fitted', Boolean(option));
  panel.classList.toggle('mine', mine);
  for (const choice of panel.querySelectorAll('.choice')) choice.classList.toggle('locked', mine);
}

function updateMenu(fitted) {
  const fittedByCategory = new Map(fitted.map((entry) => [entry.category, entry.option]));
  for (const category of categories) updatePartRow(category, fittedByCategory.get(category));
  for (const button of groupBar.children) {
    const count = fitted.filter(({ category }) => category.group === button.dataset.group).length;
    button.querySelector('.group-dot').hidden = !count;
    button.querySelector('.group-count').textContent = count ? `, ${count} fitted` : '';
  }
  updateResetButton(fitted);
  const current = currentParts();
  byId('build-summary').replaceChildren(...fitted.map(({ category, option }) => {
    const item = document.createElement('li');
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.dataset.category = category.id;
    const part = document.createElement('span');
    part.textContent = category.label;
    jump.append(part, option.label);
    const unrendered = Boolean(photo) && renderedParts?.[category.id] !== current[category.id];
    jump.classList.toggle('unrendered', unrendered);
    jump.title = unrendered ? 'Not in a render yet' : 'In the last render';
    jump.addEventListener('click', () => showCategory(category.id, true));
    item.append(jump);
    return item;
  }));
  byId('summary-empty').hidden = fitted.length > 0;
  byId('copy-build').hidden = !fitted.length;
  chrome.updateSummaryOverflow();
}

new ResizeObserver(() => fitVehicleArt()).observe(document.querySelector('.vehicle-card'));
showGroup(activeGroup);

// ---- Vehicle card & summary -------------------------------------------------------------

function updateVehicleSummary() {
  const name = vehicleName.value.trim();
  const style = BODY_STYLES.find(({ id }) => id === bodyStyle.value);
  byId('vehicle-title').textContent = name || (photo ? 'Make and model not set' : 'No car loaded');
  const bodyLabel = style && style.id !== 'auto' ? style.label : '';
  byId('vehicle-body').hidden = !bodyLabel;
  byId('vehicle-body').textContent = bodyLabel;
  const artStyle = bodyStyle.value || 'sedan';
  if (artStyle !== lastVehicleArtStyle) {
    lastVehicleArtStyle = artStyle;
    byId('vehicle-art').innerHTML = vehicleMini(artStyle);
  }
  fitVehicleArt();
}

const ART_MAX = 64;
const ART_MIN = 26;
function fitVehicleArt() {
  const card = document.querySelector('.vehicle-card');
  const art = byId('vehicle-art');
  if (!card || !art) return;
  const title = byId('vehicle-title');
  const body = byId('vehicle-body');
  const edit = byId('vehicle-edit');
  const style = getComputedStyle(card);
  const inner = card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (inner <= 0) return;
  const gap = parseFloat(style.columnGap) || 12;
  const button = edit.hidden ? 0 : edit.getBoundingClientRect().width;
  const context = (fitVehicleArt.context ??= document.createElement('canvas').getContext('2d'));
  const titleStyle = getComputedStyle(title);
  context.font = `${titleStyle.fontWeight} ${titleStyle.fontSize} ${titleStyle.fontFamily}`;
  const text = Math.max(context.measureText(title.textContent).width, body.hidden ? 0 : body.scrollWidth);
  const room = inner - button - gap * (edit.hidden ? 1 : 2) - text;
  const size = Math.max(ART_MIN, Math.min(ART_MAX, Math.round(room)));
  card.style.setProperty('--art-size', `${size}px`);
}

function updateVehicleTools() {
  const named = Boolean(vehicleName.value.trim());
  const collapsed = !vehicleExpanded && !photosMismatch && !detectingVehicle && (!photo || named);
  byId('vehicle-tools').hidden = collapsed;
  const edit = byId('vehicle-edit');
  edit.hidden = photosMismatch || detectingVehicle;
  const label = collapsed ? 'Edit the car' : 'Done editing';
  edit.setAttribute('aria-label', label);
  edit.title = label;
  edit.setAttribute('aria-expanded', String(!collapsed));
  const card = document.querySelector('.vehicle-card');
  card.classList.toggle('folded', collapsed);
  card.classList.toggle('named', named);
  card.classList.toggle('editable', !edit.hidden);
  byId('vehicle-name-field').hidden = false;
  const canDetect = recognitionAvailable();
  byId('detect-vehicle').hidden = !canDetect;
  byId('vehicle-detect').hidden = !photo || (!canDetect && !photosMismatch);
  if (!photo) vehicleCombobox.hideSuggestions();
}

// ---- Render state & controls ------------------------------------------------------------

const buildSignature = () => [...options.querySelectorAll('input:checked')].map(({ name, value }) => `${name}=${value}`).join('&')
  + `|${bodyStyle.value}|${vehicleName.value.trim()}|${productUploads.productKey()}|${planKey()}`;

const planKey = () => {
  const mode = planMode();
  // A three-photo sheet draws the missing angle, so the photo angles are part of the request and
  // of what a render was made from.
  if (!(mode === 'sheet' && photos.length === 3)) return mode;
  return `${mode}:${[photo, ...references].map((file) => angleChoice.get(file) ?? '').join(',')}`;
};

// Which photos, main one first. The final belongs to the build, so changing it never reads as other photos.
const photoKey = () => [photo, ...references].map((file) => photoUrls.get(file)).join(',');

const otherPhotos = (view) => renderPhotos.has(view) && renderPhotos.get(view) !== photoKey();
const outdated = (view) => renderBuilds.has(view) && (renderBuilds.get(view) !== buildSignature() || otherPhotos(view));
const renderLabel = (view, name) => (otherPhotos(view) ? `${name}, other photos` : outdated(view) ? `${name}, earlier build` : name);
const refreshView = () => { if (sourceUrl) showView(currentView); };

function updateRenderState(changes) {
  const state = byId('render-state');
  const text = byId('render-state-text');
  // The progress line and the render button already say the render is running; this line would
  // be a third copy of the same sentence.
  state.hidden = rendering;
  let mode = '';
  if (rendering) {
    mode = 'busy';
    text.textContent = 'Generating render…';
  } else if (!photo) {
    text.textContent = 'Load a photo to start';
  } else if (!changes) {
    text.textContent = 'Stock build. Pick a part to render';
  } else if (renderBuilds.has('sheet') && !outdated('sheet')) {
    mode = 'current';
    text.textContent = 'Render matches this build';
  } else {
    mode = 'pending';
    text.textContent = 'Changes not rendered';
  }
  state.className = `render-state ${mode}`;
  text.classList.toggle('text-shimmer', mode === 'busy');
}

function updateControls(message) {
  const fitted = fittedParts();
  const changes = fitted.length;
  const modCount = byId('mod-count');
  modCount.textContent = `${changes} ${changes === 1 ? 'mod' : 'mods'}`;
  modCount.classList.toggle('has-mods', changes > 0);
  if (lastModCount >= 0 && changes !== lastModCount) {
    modCount.classList.remove('bump');
    void modCount.offsetWidth;
    modCount.classList.add('bump');
  }
  lastModCount = changes;

  updateMenu(fitted);
  updateVehicleSummary();
  updateVehicleTools();
  updateRenderState(changes);
  updateHistoryButtons();

  const busy = rendering || loadingPhoto;
  const originalScene = isOriginalScene();
  byId('rail').classList.toggle('busy', busy);
  byId('start-fresh').disabled = busy || (!photos.length && !changes && !resultUrls.size && !vehicleName.value.trim() && !bodyStyle.value);

  const locked = productUploads.lockedCategoryIds();
  for (const input of options.querySelectorAll('input')) {
    input.disabled = rendering || (input.type === 'radio' && locked.has(input.name));
  }
  productUploads.setBusy(rendering);
  photoInput.disabled = byId('more-photos').disabled = busy;
  byId('final-views').disabled = busy || !photos.length;
  for (const control of angleOptions.querySelectorAll('input, select, button')) control.disabled = busy;
  bodyStyle.disabled = vehicleName.disabled = rendering;
  byId('detect-vehicle').disabled = busy || detectingVehicle || !photo || !recognitionAvailable();
  byId('keep-photos').hidden = !photosMismatch;

  const anglesKnown = !anglesPending() && !anglesUnread();
  const plan = originalScene ? null : viewPlan();
  const unseen = photo ? fitted.filter(({ category }) => hiddenInView(category, shownAngles(plan))).map(({ category }) => category) : [];
  const sheetHidden = changes > 0 && unseen.length === changes;

  const baseBlocked = busy || !engine.ready || !photo || !changes || photosMismatch || sheetHidden;
  renderButton.disabled = baseBlocked || Boolean(plan?.error) || (!originalScene && !anglesKnown);

  const labelEl = byId('render-label');
  labelEl.textContent = rendering ? 'Generating…' : outdated('sheet') ? 'Update render' : 'Generate render';
  renderButton.classList.toggle('is-rendering', rendering);
  labelEl.classList.toggle('text-shimmer', rendering);

  const angleGateOnly = !baseBlocked && !plan?.error && !originalScene;
  if (!message) {
    if (rendering) message = '';
    else if (!engine.ready) message = engine.message;
    else if (!photo) message = '';
    else if (photosMismatch) message = 'Different car models in the photos. Fix the set or use "They are the same car".';
    else if (sheetHidden) message = `No view here shows the ${unseen.map(({ label }) => label.toLowerCase()).join(' or the ')}. Use a photo of the rear for this render.`;
    else if (angleGateOnly && anglesPending()) message = 'Reading photo angles…';
    else if (angleGateOnly && anglesUnread()) message = 'Choose the angle of each photo.';
    else message = '';
  }
  byId('render-help').textContent = message;

  const rearMissing = new Set(unseen.map(({ id }) => id));
  for (const [id, { panel }] of partRows) panel.classList.toggle('needs-rear', rearMissing.has(id));
  for (const chip of byId('build-summary').querySelectorAll('button[data-category]')) {
    const missing = rearMissing.has(chip.dataset.category);
    chip.classList.toggle('needs-rear', missing);
    if (missing) chip.title = 'Needs a photo that shows the rear';
  }
}

// ---- Stage views ------------------------------------------------------------------------

const compareSource = () => (resultUrls.has('sheet') ? 'sheet' : null);
const viewExists = (view) => view === 'original' || (view === 'compare' ? Boolean(compareSource()) : resultUrls.has(view));

function showView(view) {
  const previousView = currentView;
  currentView = view;
  const target = view === 'compare' ? compareSource() : null;
  const comparing = Boolean(target);
  const result = resultUrls.get(target ?? view);
  const showingSources = view === 'sources' && Boolean(result);
  // Keep vehicle.src set to the composed source sheet on `sources` so Copy log can read it.
  const media = result || sourceUrl;
  if (media) vehicle.src = media;
  else vehicle.removeAttribute('src');

  vehicle.hidden = byId('fit').hidden = showingSources || !media;
  byId('viewport-empty').hidden = Boolean(media) || showingSources;
  sourceViews.hidden = !showingSources;
  if (showingSources || !media) stageZoom.resetZoom();

  if (view !== previousView && !comparing && !rendering) {
    const revealEl = showingSources ? sourceViews : vehicle;
    revealEl.classList.remove('stage-reveal');
    void revealEl.offsetWidth;
    revealEl.classList.add('stage-reveal');
  } else {
    vehicle.classList.remove('stage-reveal');
    sourceViews.classList.remove('stage-reveal');
  }

  beforeImage.hidden = !comparing;
  byId('compare').hidden = !comparing;
  byId('view-stamp').hidden = comparing || showingSources || !media;
  if (comparing) {
    const source = renderSources.get(target) ?? sourceUrl;
    beforeImage.src = source;
    byId('compare').querySelector('.before-tag').textContent = source && source !== sourceUrl ? 'Source sheet' : 'Original photo';
    byId('compare').querySelector('.after-tag').textContent = renderLabel(target, 'Render');
  } else {
    beforeImage.removeAttribute('src');
  }

  byId('result-tools').dataset.outdated = outdated('sheet') ? 'sheet' : '';
  const downloadable = Boolean(result) && view !== 'sources';
  byId('download').setAttribute('aria-disabled', String(!downloadable));
  if (!downloadable) byId('download').removeAttribute('href');

  if (comparing) {
    vehicle.alt = 'Studio render of the customized client car, compared with the original photo';
    byId('download').href = result;
    byId('download').download = 'pitlane-studio-render.png';
  } else if (view === 'sources') {
    vehicle.alt = 'Unedited source photos in the same layout as the render';
    chrome.setViewStamp('Source views');
  } else if (result) {
    vehicle.alt = 'Studio render of the customized client car';
    chrome.setViewStamp(renderLabel(view, 'Render'));
    byId('download').href = result;
    byId('download').download = 'pitlane-studio-render.png';
  } else {
    vehicle.alt = 'Original client car photo';
    chrome.setViewStamp('Original');
  }

  for (const button of viewButtons) {
    const viewName = button.dataset.view;
    if (viewName === 'sources') button.hidden = !viewExists(viewName);
    else button.disabled = !sourceUrl || !viewExists(viewName);
    button.setAttribute('aria-pressed', String(viewName === view));
  }
  chrome.syncSegmentedIndicators();
  stageZoom.syncCompareAlignment();
}

function clearRenders(views = resultUrls.keys()) {
  for (const view of [...views]) {
    const url = resultUrls.get(view);
    const source = renderSources.get(view);
    resultUrls.delete(view);
    renderBuilds.delete(view);
    renderSources.delete(view);
    renderPhotos.delete(view);
    release(url);
    release(source);
  }
  if (!resultUrls.has('sheet')) renderedParts = null;
  byId('download').removeAttribute('href');
  if (sourceUrl) showView(viewExists(currentView) ? currentView : resultUrls.has('sheet') ? 'sheet' : 'original');
  else {
    currentView = 'original';
    vehicle.hidden = byId('fit').hidden = byId('view-stamp').hidden = true;
    chrome.setViewStamp('');
    sourceViews.hidden = true;
    byId('download').setAttribute('aria-disabled', 'true');
    for (const button of viewButtons) {
      if (button.dataset.view === 'sources') button.hidden = true;
      else button.disabled = button.dataset.view !== 'original';
      button.setAttribute('aria-pressed', String(button.dataset.view === 'original'));
    }
    stageZoom.resetZoom();
    chrome.syncSegmentedIndicators();
  }
}

for (const button of viewButtons) button.addEventListener('click', () => showView(button.dataset.view));

// ---- Photos, angles, and multi-view layout ----------------------------------------------

function selectPhotos() {
  photo = photos[mainIndex];
  references = photos.filter((_, index) => index !== mainIndex);
  sourceUrl = photo ? photoUrls.get(photo) : undefined;
  viewport.classList.toggle('has-photo', Boolean(photo));
  byId('viewport-empty').hidden = Boolean(photo);
  if (!photo) {
    vehicle.removeAttribute('src');
    vehicle.alt = '';
    chrome.setViewStamp('');
    byId('view-stamp').hidden = true;
    byId('fit').hidden = true;
    stageZoom.syncZoomControls();
  }
  const limit = MAX_CAR_PHOTOS;
  byId('photo-count').textContent = `${photos.length} / ${limit}`;
  const detail = byId('photo-detail');
  detail.classList.toggle('file-line', photos.length === 1);
  detail.title = photos.length === 1 ? photo.name : '';
  if (photos.length === 1) {
    const name = document.createElement('span');
    name.textContent = shortName(photo.name, 18);
    const size = document.createElement('span');
    size.textContent = `, ${photoDetails.get(photo).size}`;
    detail.replaceChildren(name, size);
  } else {
    detail.textContent = photos.length > 1 ? 'Pick the main view' : 'Photos of the same car.';
  }
  byId('load-label').hidden = !photos.length;
  byId('add-photos').hidden = !photos.length || photos.length >= limit;
}

function selectedAngles() {
  return photos.length > 1 && !viewPlan()?.studio ? references : [];
}

function updateReferenceList() {
  byId('final-views').hidden = false;
  const tiles = photos.map((file, index) => {
    const tile = document.createElement('div');
    tile.className = `photo-tile${index === mainIndex ? ' main' : ''}`;
    tile.title = `${file.name} · ${photoDetails.get(file).size}`;
    const pick = document.createElement('label');
    pick.className = 'tile-pick';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'main-photo';
    radio.setAttribute('aria-label', `Use ${file.name} as the main view`);
    radio.checked = index === mainIndex;
    radio.addEventListener('change', () => {
      mainIndex = index;
      photosChanged({ mainChanged: true });
    });
    const image = document.createElement('img');
    image.alt = '';
    image.src = photoUrls.get(file);
    const dot = document.createElement('i');
    dot.className = 'tile-radio';
    pick.append(radio, image, dot);
    tile.append(pick);
    if (index === mainIndex) {
      const badge = document.createElement('span');
      badge.className = 'tile-badge';
      badge.textContent = 'Main';
      tile.append(badge);
    }
    const select = document.createElement('select');
    select.className = 'tile-angle';
    select.setAttribute('aria-label', `Camera angle of ${file.name}`);
    for (const angle of VIEW_ANGLES) select.add(new Option(angle.label, angle.id));
    select.dataset.file = String(index);
    syncAngleSelect(select, file);
    select.addEventListener('change', () => {
      if (!select.value) return;
      anglePending.delete(file);
      angleUnread.delete(file);
      angleChoice.set(file, select.value);
      angleTouched.add(file);
      void previewLayout({ show: true });
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'tile-remove';
    remove.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-close"/></svg>';
    remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.title = 'Remove photo';
    remove.addEventListener('click', () => removePhoto(index));
    tile.append(select, remove);
    return tile;
  });
  const [add, spare] = photos.length ? [byId('add-photos'), byId('first-photo')] : [byId('first-photo'), byId('add-photos')];
  angleOptions.replaceChildren(...tiles, add);
  byId('rail').querySelector('.photo-links').before(spare);
  spare.hidden = true;
  byId('first-photo').hidden = photos.length > 0;
}

const angleChoice = new Map();
const anglePending = new Set();
const angleRead = new Set();
const angleUnread = new Set();
const angleTouched = new WeakSet();
const angleSent = (file) => anglePending.has(file) || angleUnread.has(file);
const anglesPending = () => photos.some((file) => anglePending.has(file));
const anglesUnread = () => photos.some((file) => angleUnread.has(file) && !angleChoice.has(file));

function syncAngleSelect(select, file) {
  select.querySelector('option[data-placeholder]')?.remove();
  const chosen = angleChoice.get(file);
  const placeholder = anglePending.has(file) ? 'Reading' : !chosen && angleUnread.has(file) ? 'Choose' : null;
  select.classList.toggle('unset', Boolean(placeholder));
  if (!placeholder) {
    if (chosen) select.value = chosen;
    return;
  }
  const option = new Option(placeholder, '');
  option.disabled = true;
  option.dataset.placeholder = 'true';
  select.insertBefore(option, select.firstChild);
  select.value = '';
}
function syncAngleSelects() {
  for (const select of angleOptions.querySelectorAll('select')) {
    const file = photos[Number(select.dataset.file)];
    if (file) syncAngleSelect(select, file);
  }
}

function applyDetectedAngles(sent, angles) {
  const answers = Array.isArray(angles) ? angles : [];
  let changed = false;
  let set = false;
  sent.forEach(({ index, file }, position) => {
    if (anglePending.delete(file)) changed = true;
    if (photos[index] !== file) return;
    const angle = answers[position];
    const takenElsewhere = () => photos.some((other) => other !== file && angleChoice.get(other) === angle);
    if (angle && !angleTouched.has(file) && !takenElsewhere()) {
      if (angleUnread.delete(file)) changed = true;
      angleRead.add(file);
      if (angleChoice.get(file) === angle) return;
      angleChoice.set(file, angle);
      changed = set = true;
      return;
    }
    if (!angleRead.has(file) && !angleUnread.has(file) && !angleTouched.has(file) && !angleChoice.has(file)) {
      angleUnread.add(file);
      changed = true;
    }
  });
  if (!changed) return;
  syncAngleSelects();
  if (set) void previewLayout();
  else updateControls();
}

function releaseDetectedAngles(sent) {
  let changed = false;
  for (const { file } of sent) {
    if (anglePending.delete(file)) changed = true;
    if (!photos.includes(file) || angleRead.has(file) || angleUnread.has(file) || angleTouched.has(file)) continue;
    angleUnread.add(file);
    changed = true;
  }
  if (!changed) return;
  syncAngleSelects();
  updateControls();
}

function planMode() {
  return document.querySelector('input[name=final]:checked')?.value || 'edit';
}

const FINAL_CAPTIONS = {
  edit: () => 'Keeps your main photo and its background. Only the mods change.',
  single: (count) => count > 1 ? 'Your main photo in a clean studio. The other photos guide the details.' : 'Your photo in a clean studio.',
  sheet: (count) => count === 3 ? 'Your three photos plus the missing angle, in one studio sheet.' : `Your ${count} photos in one studio sheet. Nothing is drawn.`,
  shoot: () => 'A new four-angle studio shoot, redrawn from your photos.'
};
const finalCaption = (mode, count) => FINAL_CAPTIONS[mode]?.(count) ?? '';

function syncPlanModes() {
  const modes = finalModes(Math.max(1, photos.length));
  for (const input of document.querySelectorAll('input[name=final]')) {
    const offered = modes.includes(input.value);
    input.disabled = !offered;
    input.closest('label').hidden = !offered;
  }
  // The two rows split the choice by which photos appear; with one photo only the main row is
  // offered, so its heading would just repeat the word "photo".
  const mainOffered = modes.some((mode) => mode === 'edit' || mode === 'single');
  const setOffered = modes.some((mode) => mode === 'sheet' || mode === 'shoot');
  byId('final-main').hidden = !mainOffered;
  byId('final-set').hidden = !setOffered;
  for (const label of document.querySelectorAll('.final-group-label')) label.hidden = !(mainOffered && setOffered);
  // Keep the chosen final while the new photo count still offers it; otherwise fall back to the
  // default, which is Edit photo for every count.
  if (!modes.includes(planMode()) && modes.length) {
    document.querySelector(`input[name=final][value=${modes[0]}]`).checked = true;
  }
}

function viewPlan() {
  const mode = planMode();
  if (!finalModes(photos.length).includes(mode)) return null;
  if (mode === 'shoot') return studioViewPlan();
  // A three-photo sheet keeps the three photographed angles and draws the missing one, so the
  // sheet still has four panels. Two and four photos fill their sheet without drawing anything.
  if (mode === 'sheet' && photos.length === 3) {
    const files = [photo, ...references];
    assignDefaultAngles(files, angleChoice, angleSent);
    return buildViewPlan(files, angleChoice, false);
  }
  return null;
}

const REAR_ANGLES = new Set(['rear', 'rear34']);
// Exhaust tips need a view of the rear; a diffuser still shows as a sliver from the front quarter and
// the side, but never from straight ahead. With an angle still unknown nothing is called hidden.
function hiddenInView(category, shown) {
  if (!shown?.length) return false;
  if (category.rearFaceOnly) return !shown.some((id) => REAR_ANGLES.has(id));
  return Boolean(category.rearOnly) && shown.every((id) => id === 'front');
}
function shownAngles(plan) {
  if (plan?.panels?.length) return plan.panels.map(({ angle }) => angle?.id).filter(Boolean);
  // Only a sheet shows every photo; Edit photo and Studio show the main photo alone.
  const files = (planMode() === 'sheet' ? [photo, ...references] : [photo]).filter(Boolean);
  if (!files.length) return null;
  assignDefaultAngles(files, angleChoice, angleSent);
  const chosen = files.map((file) => angleChoice.get(file)).filter(Boolean);
  return chosen.length === files.length ? chosen : null;
}

function sourcePanels(plan = viewPlan()) {
  if (planMode() !== 'sheet' || photos.length < 2) return null;
  if (plan?.error) return null;
  if (plan) return plan.panels;
  return [photo, ...references].map((file) => ({ file }));
}

const layoutPanelsKey = (panelsList) => panelsList
  .map(({ file, angle }) => `${file ? photoUrls.get(file) : ''}:${angle?.id ?? ''}`)
  .join('|');

function showSourcePanels(panelsList) {
  const columns = Math.max(2, layoutColumns(panelsList.length));
  sourceViews.dataset.rows = Math.ceil(panelsList.length / columns);
  sourceViews.style.setProperty('--source-columns', columns * 2);
  sourceViews.classList.toggle('three-photos', panelsList.length === 3);
  sourceViews.replaceChildren(...panelsList.map(({ angle, file }, index) => {
    const card = document.createElement('figure');
    card.className = 'source-panel';
    const caption = document.createElement('figcaption');
    caption.textContent = angle?.label ?? `Photo ${index + 1}`;
    card.append(caption);
    if (file) {
      card.title = file.name;
      const image = new Image();
      image.alt = `Uploaded photo: ${file.name}`;
      image.src = photoUrls.get(file);
      card.append(image);
      if (file === photo) {
        const main = document.createElement('span');
        main.className = 'source-main';
        main.textContent = 'Main';
        caption.append(' ', main);
      }
    } else {
      card.classList.add('source-panel-empty');
      const placeholder = document.createElement('div');
      placeholder.className = 'source-placeholder';
      placeholder.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-sparkle"/></svg><span>To be generated</span>';
      card.append(placeholder);
    }
    return card;
  }));
}

function renderPanelPlan() {
  syncPlanModes();
  const count = photos.length;
  const originalScene = isOriginalScene();
  const plan = originalScene ? null : viewPlan();
  angleOptions.classList.toggle('four', !originalScene && Boolean(plan) && !plan.studio);
  assignDefaultAngles([photo, ...references].filter(Boolean), angleChoice, angleSent);
  for (const select of angleOptions.querySelectorAll('select')) {
    const file = photos[Number(select.dataset.file)];
    select.hidden = false;
    if (file) syncAngleSelect(select, file);
  }
  const drawn = plan?.panels?.filter(({ kind }) => kind === 'generate').map(({ angle }) => angle.label) ?? [];
  const listed = drawn.length > 1 ? `${drawn.slice(0, -1).join(', ')} and ${drawn.at(-1)}` : drawn[0];
  const fillNotice = `${listed} ${drawn.length > 1 ? 'are' : 'is'} generated by AI.`;
  byId('final-caption').textContent = finalCaption(planMode(), count);
  const summary = byId('panel-plan');
  const notice = originalScene ? null
    : plan?.error ? ['error', plan.error]
      : plan?.studio ? ['warn', 'All four views are generated by AI.']
        : drawn.length ? ['warn', fillNotice]
          : null;
  summary.hidden = !notice;
  summary.textContent = notice?.[1] ?? '';
  summary.className = `plan-summary ${notice?.[0] ?? ''}`;
}

// The plates, roof and film belong to the car: they are forgotten with it, not when the main photo or
// the size of the set changes.
function forgetCarFacts() {
  platesSeen = roofSeen = tintSeen = mirrorsSeen = sillsSeen = null;
}

// Not every read has room to ask about the trim, so a missing answer keeps the last one.
function rememberTrim(result) {
  if (typeof result?.mirrors === 'string') mirrorsSeen = result.mirrors;
  if (typeof result?.sills === 'string') sillsSeen = result.sills;
}

function photosChanged({ reset = false, showSheet = false, mainChanged = false } = {}) {
  cachedLayout = null;
  stageZoom.resetZoom();
  selectPhotos();
  updateReferenceList();
  if (reset) clearRenders();
  else if (mainChanged && sourceUrl) showView('original');
  else refreshView();
  void previewLayout({ show: showSheet });
}

function removePhoto(index) {
  const [file] = photos.splice(index, 1);
  const url = photoUrls.get(file);
  photoUrls.delete(file);
  release(url);
  photoDetails.delete(file);
  angleChoice.delete(file);
  anglePending.delete(file);
  angleRead.delete(file);
  angleUnread.delete(file);
  const mainChanged = index === mainIndex;
  if (mainIndex >= photos.length || index < mainIndex) mainIndex = Math.max(0, mainIndex - 1);
  photosOverride = false;
  // After a set with two different cars, whatever was read may belong to the one just removed.
  const mixed = photosMismatch;
  const reread = mixed && needsFullRead();
  if (mixed || !photos.length) forgetCarFacts();
  if (!photos.length) inspection.resetCheck();
  // One photo cannot disagree with itself, whatever the next read answers.
  if (mixed && photos.length === 1) {
    photosMismatch = false;
    byId('vehicle-help').classList.remove('error');
    byId('vehicle-help').textContent = '';
  }
  // The detected name was the removed car's: do not leave it on the one that stays.
  if (reread && mainChanged && vehicleDetected) {
    vehicleName.value = '';
    vehicleDetected = false;
    if (!bodyTouched) bodyStyle.value = '';
    updateProfileArt();
  }
  photosChanged({ mainChanged });
  if ((photos.length > 1 || (photos.length && mixed)) && recognitionAvailable()) void detectVehicle({ checkPhotos: !reread });
  else {
    photosMismatch = false;
    byId('photo-error').textContent = '';
    updateControls();
  }
}

async function loadPhotoFiles(files, { adding = false } = {}) {
  if (!files.length || loadingPhoto || rendering) return;
  const replaced = !adding;
  byId('photo-error').textContent = '';
  loadingPhoto = true;
  updateControls();
  let loaded = false;
  try {
    const limit = MAX_CAR_PHOTOS;
    if ((adding ? photos.length : 0) + files.length > limit) {
      const room = limit - photos.length;
      throw new Error(adding
        ? (room > 0 ? `Up to ${limit} photos per car: add at most ${room} more.` : `Up to ${limit} photos per car. Remove one to add another.`)
        : `Choose at most ${limit} photos of the same car.`);
    }
    const prepared = [];
    for (const upload of files) {
      const { file, image, size } = await readPhoto(upload);
      prepared.push({ file, size, tile: prepareSourceTile(image), width: image.naturalWidth, height: image.naturalHeight });
    }
    const newPhotos = prepared.map(({ file }) => file);
    const replacedUrls = adding ? [] : [...photoUrls.values()];
    photosOverride = false;
    if (adding) photos = [...photos, ...newPhotos];
    else {
      photosMismatch = false;
      forgetCarFacts();
      inspection.resetCheck();
      photoUrls.clear();
      photoDetails.clear();
      angleChoice.clear();
      anglePending.clear();
      angleRead.clear();
      angleUnread.clear();
      photos = newPhotos;
      mainIndex = 0;
      byId('vehicle-help').textContent = '';
      vehicleCombobox.hideSuggestions();
      vehicleCombobox.clearDetectedOptions();
      if (vehicleDetected) vehicleName.value = '';
      vehicleDetected = false;
      if (replacedUrls.length) {
        bodyStyle.value = '';
        bodyTouched = false;
      }
      if (!vehicleName.value.trim()) vehicleExpanded = true;
      updateProfileArt();
    }
    prepared.forEach(({ file, ...details }) => {
      photoUrls.set(file, URL.createObjectURL(file));
      photoDetails.set(file, details);
    });
    photosChanged({ reset: replaced, showSheet: true });
    replacedUrls.forEach(release);
    loaded = true;
  } catch (error) {
    byId('photo-error').textContent = error.message;
  } finally {
    loadingPhoto = false;
    updateControls();
  }
  if (!loaded || !photo) return;
  if (!recognitionAvailable()) {
    unreadPhotos = true;
    return;
  }
  if (!replaced) void detectVehicle({ checkPhotos: true });
  else if (!vehicleName.value.trim()) void detectVehicle();
  else void detectVehicle({ checkPhotos: true });
}

async function loadPhotos(event) {
  const input = event.currentTarget;
  const files = Array.from(input.files);
  if (!files.length) return;
  input.value = '';
  await loadPhotoFiles(files, { adding: input === byId('more-photos') });
}

photoInput.addEventListener('change', loadPhotos);
byId('more-photos').addEventListener('change', loadPhotos);

wireCarPhotoDrop(viewport, {
  isBusy: () => rendering || loadingPhoto,
  getPhotoCount: () => photos.length,
  onCue: () => {
    const cue = byId('drop-cue-text');
    if (!cue) return;
    cue.textContent = !photos.length ? 'Drop car photos to load'
      : photos.length < MAX_CAR_PHOTOS ? 'Drop to add car photo'
        : 'Drop to replace car photos';
  },
  onDropFiles: loadPhotoFiles
});
wireCarPhotoDrop(document.querySelector('.photos-panel'), {
  isBusy: () => rendering || loadingPhoto,
  getPhotoCount: () => photos.length,
  onDropFiles: loadPhotoFiles
});

async function previewLayout({ show = false } = {}) {
  const request = ++layoutRequest;
  const rendersBefore = renderStarts;
  const layoutError = byId('layout-error');
  layoutError.textContent = '';
  renderPanelPlan();
  updateControls();
  const panelsList = sourcePanels();
  showSourcePanels(panelsList ?? []);
  if (!panelsList) {
    cachedLayout = null;
    clearRenders(['sources']);
    return;
  }
  try {
    const key = layoutPanelsKey(panelsList);
    const layout = cachedLayout?.key === key
      ? cachedLayout.file
      : await createSourceLayout(panelsList, photoDetails);
    if (request !== layoutRequest) return;
    cachedLayout = { key, file: layout };
    const previous = resultUrls.get('sources');
    resultUrls.set('sources', URL.createObjectURL(layout));
    release(previous);
    const hasRender = resultUrls.has('sheet');
    if (show && rendersBefore === renderStarts && !rendering && !hasRender) showView('sources');
    else showView(currentView);
  } catch (error) {
    if (request === layoutRequest) layoutError.textContent = error.message;
  }
}

for (const input of document.querySelectorAll('input[name=final]')) {
  input.addEventListener('change', () => {
    void previewLayout({ show: planMode() === 'sheet' });
    refreshView();
  });
}

// ---- Vehicle identity & detection -------------------------------------------------------

const stylePlaceholder = new Option('Select body style', '');
bodyStyle.add(stylePlaceholder);
for (const { id, label, hidden } of BODY_STYLES) {
  if (id !== 'auto' && !hidden) bodyStyle.add(new Option(label, id));
}
bodyStyle.value = '';
updateProfileArt();
bodyStyle.addEventListener('change', updateProfileArt);
vehicleName.maxLength = MAX_VEHICLE_NAME;
for (const control of [bodyStyle, vehicleName]) {
  control.addEventListener('change', () => {
    if (control === bodyStyle) bodyTouched = true;
    refreshView();
    updateControls();
  });
}

function pickVehicle(label) {
  vehicleName.value = label.slice(0, MAX_VEHICLE_NAME);
  vehicleDetected = true;
  vehicleExpanded = false;
  vehicleCombobox.hideSuggestions();
  const help = byId('vehicle-help');
  help.classList.remove('error');
  help.textContent = '';
  refreshView();
  updateControls();
}

// A name the client typed is never read over; an empty or detected one can be.
const needsFullRead = () => !vehicleName.value.trim() || (vehicleDetected && !vehicleTyped);

async function detectVehicle({ checkPhotos = false } = {}) {
  if (!photo || !recognitionAvailable()) return;
  unreadPhotos = false;
  if (detectingVehicle) {
    if (!checkPhotos) nextDetection = 'full';
    else nextDetection ||= 'check';
    return;
  }
  const target = photo;
  const bodyTouchedBefore = bodyTouched;
  const nameBefore = vehicleName.value.trim();
  const photoSet = () => photos.map((file) => photoUrls.get(file)).join(',');
  const setBefore = photoSet();
  const readCurrentPhotos = () => {
    if (!photo) return;
    if (needsFullRead()) nextDetection = 'full';
    else nextDetection ||= 'check';
  };
  const button = byId('detect-vehicle');
  const help = byId('vehicle-help');
  const rendersBefore = renderStarts;
  const lab = foundryLab();
  const model = lab?.querySelector('#lab-decision-model')?.value;
  const endpoint = lab ? '/api/dev/identify-vehicle' : '/api/identify-vehicle';
  const order = [mainIndex, ...photos.map((_, index) => index).filter((index) => index !== mainIndex)].slice(0, MAX_DECISION_PHOTOS);
  const sent = order.map((index) => ({ index, file: photos[index] }));

  detectingVehicle = true;
  const buttonLabel = byId('detect-vehicle-label');
  try {
    button.classList.add('is-busy');
    if (buttonLabel) {
      buttonLabel.textContent = checkPhotos ? 'Checking photos…' : 'Reading the car…';
      buttonLabel.classList.add('text-shimmer');
    }
    vehicleCombobox.hideSuggestions();
    if (!checkPhotos) {
      help.classList.remove('error');
      help.classList.add('text-shimmer');
      help.textContent = model ? `Reading the car with ${model}…` : 'Reading the car…';
    }
    for (const { file } of sent) {
      if (angleTouched.has(file) || angleRead.has(file)) continue;
      angleChoice.delete(file);
      angleUnread.delete(file);
      anglePending.add(file);
    }
    syncAngleSelects();
    updateControls();

    const request = new FormData();
    for (const { file } of sent) request.append('photo', file);
    if (checkPhotos) request.set('check', 'photos');
    if (model) request.set('decision-model', model);
    const response = await fetch(endpoint, { method: 'POST', body: request });
    const result = await response.json().catch(() => null);
    if (result) lab?.dispatchEvent(new CustomEvent('decision-run', { detail: { ...result, checkPhotos } }));
    if ([401, 403].includes(response.status)) void engineMode.refresh();
    if (!response.ok || !result) throw Object.assign(new Error(result?.error || 'The car could not be recognized.'), { status: response.status });

    applyDetectedAngles(sent, result.angles);
    if (checkPhotos) {
      if (setBefore !== photoSet()) return;
      const wasMismatch = photosMismatch;
      photosMismatch = sameModelVerdict(result?.sameModel);
      platesSeen = typeof result?.plates === 'string' ? result.plates : null;
      roofSeen = typeof result?.roof === 'string' ? result.roof : null;
      tintSeen = typeof result?.tint === 'string' ? result.tint : null;
      rememberTrim(result);
      if (photosMismatch) {
        vehicleCombobox.hideSuggestions();
        help.classList.add('error');
        help.textContent = 'Different car models in the photo set. Fix the set, or keep the photos if they show the same car.';
      } else if (wasMismatch && help.classList.contains('error')) {
        help.classList.remove('error');
        help.textContent = '';
      }
      return;
    }

    // The photo this answer came from is gone: read the current ones instead. Another main photo of the
    // same set is still the same car.
    if (!photos.includes(target)) {
      help.textContent = '';
      readCurrentPhotos();
      return;
    }
    if (renderStarts !== rendersBefore) {
      help.textContent = '';
      return;
    }
    if (typeof result?.vehicle !== 'string' || !result.vehicle) throw new Error('The car could not be recognized.');

    const confidence = Number.isFinite(result.confidence) ? result.confidence : 0;
    if (result.body && !bodyTouchedBefore && !bodyTouched) {
      bodyStyle.value = result.body;
      updateProfileArt();
    }
    vehicleCombobox.setDetectedOptions(result);
    // A verdict on another set says nothing about this one; the change already queued its own check.
    if (setBefore === photoSet()) photosMismatch = sameModelVerdict(result.sameModel);
    if (typeof result.plates === 'string') platesSeen = result.plates;
    if (typeof result.roof === 'string') roofSeen = result.roof;
    if (typeof result.tint === 'string') tintSeen = result.tint;
    rememberTrim(result);

    const rival = Array.isArray(result.alternatives) && result.alternatives.length ? Number(result.alternatives[0].probability) || 0 : 0;
    const mismatchNote = 'Different car models in the photo set. Fix the set, or keep the photos if they show the same car.';
    if (confidence < 0.6 || confidence - rival < 0.15) {
      vehicleDetected = false;
      vehicleExpanded = true;
      if (photosMismatch) {
        vehicleCombobox.hideSuggestions();
        help.classList.add('error');
        help.textContent = mismatchNote;
      } else {
        help.classList.remove('error');
        help.textContent = 'The model match is uncertain. Pick the closest one:';
        vehicleCombobox.showSuggestions(result);
        vehicleCombobox.askForModel(result);
      }
    } else {
      if (vehicleName.value.trim() === nameBefore) {
        vehicleName.value = result.vehicle.slice(0, MAX_VEHICLE_NAME);
        vehicleTyped = false;
      }
      vehicleDetected = true;
      vehicleExpanded = photosMismatch || !result.model;
      refreshView();
      if (photosMismatch) {
        help.classList.add('error');
        help.textContent = mismatchNote;
      } else {
        help.classList.remove('error');
        const percent = Math.round(confidence * 100);
        help.textContent = result.model
          ? `Detected ${result.vehicle} (${percent}% sure). Not right? Search another model in the field above.`
          : `Detected the make, ${result.make} (${percent}% sure), but not the model. Pick it in the field above.`;
        if (!result.model) vehicleCombobox.askForModel(result, { makeOnly: true });
      }
    }
  } catch (error) {
    releaseDetectedAngles(sent);
    if (checkPhotos || !photos.includes(target)) {
      if (!checkPhotos) {
        help.textContent = '';
        readCurrentPhotos();
      }
      return;
    }
    vehicleExpanded = true;
    // An unknown make says nothing about the angle, the plates or the trim: read those on their own.
    if (error.status === 422) nextDetection ||= 'check';
    vehicleCombobox.hideSuggestions();
    help.classList.add('error');
    help.textContent = error instanceof TypeError ? 'Connection lost. Check the studio server and try again.' : error.message;
  } finally {
    detectingVehicle = false;
    button.classList.remove('is-busy');
    if (buttonLabel) {
      buttonLabel.textContent = 'Detect from photo';
      buttonLabel.classList.remove('text-shimmer');
    }
    help.classList.remove('text-shimmer');
    updateControls();
    const next = nextDetection;
    nextDetection = '';
    if (next) void detectVehicle({ checkPhotos: next === 'check' });
  }
}

byId('detect-vehicle').addEventListener('click', () => void detectVehicle());
build.addEventListener('model-lab-change', () => updateControls());
byId('keep-photos').addEventListener('click', () => {
  photosOverride = true;
  photosMismatch = false;
  const help = byId('vehicle-help');
  help.classList.remove('error');
  help.textContent = '';
  updateControls();
});
vehicleName.addEventListener('input', () => {
  vehicleTyped = Boolean(vehicleName.value.trim());
  vehicleCombobox.hideSuggestions();
  updateVehicleSummary();
  updateVehicleTools();
});
byId('vehicle-edit').addEventListener('click', () => {
  vehicleExpanded = byId('vehicle-tools').hidden;
  updateControls();
});
document.querySelector('.vehicle-card').addEventListener('click', (event) => {
  const edit = byId('vehicle-edit');
  if (edit.hidden || edit.contains(event.target)) return;
  edit.click();
});

// ---- Undo / Redo & History restore ------------------------------------------------------

options.addEventListener('change', () => {
  recordHistory();
  refreshView();
  updateControls();
});

const partsState = () => [...options.querySelectorAll('input:checked')].map(({ name, value }) => `${name}=${value}`);
const buildHistory = [partsState()];
let historyIndex = 0;
let restoring = false;

function restoreBuild(apply) {
  restoring = true;
  try {
    apply();
    productUploads.lockProductParts();
    updateRearOptions();
  } finally {
    restoring = false;
  }
  options.dispatchEvent(new Event('change'));
}
function recordHistory() {
  if (restoring) return;
  const state = partsState();
  if (state.join('&') === buildHistory[historyIndex].join('&')) return;
  buildHistory.splice(historyIndex + 1, Infinity, state);
  if (buildHistory.length > 100) buildHistory.shift();
  historyIndex = buildHistory.length - 1;
}
function updateHistoryButtons() {
  byId('undo').disabled = rendering || historyIndex === 0;
  byId('redo').disabled = rendering || historyIndex >= buildHistory.length - 1;
}
function stepHistory(step) {
  const index = historyIndex + step;
  if (rendering || index < 0 || index >= buildHistory.length) return;
  historyIndex = index;
  const checked = new Set(buildHistory[index]);
  restoreBuild(() => {
    for (const input of options.querySelectorAll('input[type=radio], input[type=checkbox]')) {
      input.checked = checked.has(`${input.name}=${input.value}`);
    }
  });
}
byId('undo').addEventListener('click', () => stepHistory(-1));
byId('redo').addEventListener('click', () => stepHistory(1));

function startFromScratch() {
  if (rendering || loadingPhoto) return;
  // Release uploaded photos and angle state.
  const oldUrls = [...photoUrls.values()];
  photos = [];
  mainIndex = 0;
  photoUrls.clear();
  photoDetails.clear();
  angleChoice.clear();
  anglePending.clear();
  angleRead.clear();
  angleUnread.clear();
  photosMismatch = false;
  photosOverride = false;
  nextDetection = '';
  unreadPhotos = false;
  forgetCarFacts();
  cachedLayout = null;
  photoInput.value = '';
  byId('more-photos').value = '';
  byId('photo-error').textContent = '';
  byId('layout-error').textContent = '';
  byId('render-help').textContent = '';
  // Reset vehicle identity and any open suggestions.
  bodyStyle.value = '';
  bodyTouched = false;
  vehicleName.value = '';
  vehicleDetected = false;
  vehicleExpanded = false;
  vehicleCombobox.hideSuggestions();
  vehicleCombobox.clearDetectedOptions();
  byId('vehicle-help').textContent = '';
  byId('vehicle-help').classList.remove('error');
  // Reset products, parts, scene, layout plan, renders, inspection, and undo history.
  for (const { id } of groups) productUploads.resetGroupProducts(id);
  const defaultFinal = document.querySelector('input[name=final][value=edit]');
  if (defaultFinal) defaultFinal.checked = true;
  restoreBuild(() => {
    for (const input of options.querySelectorAll('input[type=radio][value=original]')) input.checked = true;
    for (const box of options.querySelectorAll('input[type=checkbox]')) box.checked = false;
  });
  buildHistory.splice(0, Infinity, partsState());
  historyIndex = 0;
  inspection.resetCheck();
  clearRenders();
  selectPhotos();
  for (const url of oldUrls) release(url);
  updateReferenceList();
  updateProfileArt();
  stageZoom.resetZoom();
  showGroup(groups[0].id);
  showView('original');
  chrome.syncSegmentedIndicators();
  updateControls();
  chrome.showToast('Started from scratch');
}
byId('start-fresh').addEventListener('click', startFromScratch);
document.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.target.matches('input[type=text], select')) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  stepHistory(key === 'y' || event.shiftKey ? 1 : -1);
});

document.addEventListener('history-apply-build', (event) => {
  const parts = event.detail?.parts;
  if (!parts) return;
  if (rendering) {
    event.detail.result = 'busy';
    return;
  }
  let applied = true;
  restoreBuild(() => {
    for (const category of categories) {
      const key = parts[category.id];
      if (key === undefined) continue;
      const plain = String(key).replace(/#.*$/, '');
      const toggled = plain.endsWith('+');
      const input = options.querySelector(`input[name="${category.id}"][value="${plain.replace(/\+$/, '')}"]`);
      if (input) input.checked = true;
      else applied = false;
      if (category.toggle) {
        const box = options.querySelector(`input[name="${toggleName(category)}"]`);
        if (box) box.checked = toggled;
      }
    }
  });
  event.detail.result = applied ? 'applied' : 'partial';
});

// ---- Render progress & submission -------------------------------------------------------

function trackRenderProgress(id) {
  const panel = byId('render-progress');
  const status = byId('render-progress-message');
  const elapsed = byId('render-elapsed');
  const bar = byId('render-progress-bar');
  const started = performance.now();
  const controller = new AbortController();

  function show(message) {
    if (status.textContent !== message) status.textContent = message;
    bar.removeAttribute('value');
    bar.removeAttribute('max');
  }

  panel.hidden = false;
  status.classList.add('text-shimmer');
  show('Preparing source photos…');
  elapsed.textContent = '0 s elapsed';
  const url = `/api/render-progress?id=${encodeURIComponent(id)}`;
  let checking = false;
  const timer = setInterval(async () => {
    elapsed.textContent = `${Math.floor((performance.now() - started) / 1000)} s elapsed`;
    if (checking || controller.signal.aborted) return;
    checking = true;
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (!response.ok) return;
      const progress = await response.json();
      if (!controller.signal.aborted && typeof progress?.message === 'string') show(progress.message);
    } catch {
      // Progress is informational; the render request itself reports failures.
    } finally {
      checking = false;
    }
  }, 1000);

  return {
    saving() {
      controller.abort();
      show('Saving render…');
    },
    stop() {
      clearInterval(timer);
      controller.abort();
      panel.hidden = true;
      status.classList.remove('text-shimmer');
      show('');
      elapsed.textContent = '';
    }
  };
}

build.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (renderButton.disabled) return;
  const output = 'sheet';
  const originalScene = isOriginalScene();
  const lab = foundryLab();
  const endpoint = lab ? '/api/dev/render' : '/api/render';
  const model = lab?.querySelector('#lab-model-final')?.selectedOptions[0];
  const supportsWebp = model?.value ? model.dataset.family === 'gpt' : engine.acceptsWebp;
  const request = new FormData(build);
  request.set('scene', originalScene ? 'original' : 'studio');
  if (model?.value) request.set('image-model', model.value);
  const quality = lab?.querySelector('#lab-quality-final');
  if (quality?.value && !quality.disabled) request.set('image-quality', quality.value);
  for (const category of categories) request.set(category.id, build.elements[category.id].value);
  request.set('output', output);
  request.set('body', bodyStyle.value);
  for (const [field, value] of [['plates', platesSeen], ['roof', roofSeen], ['tint-seen', tintSeen], ['mirrors', mirrorsSeen], ['sills', sillsSeen]]) {
    if (value) request.set(field, value);
  }
  request.set('vehicle', vehicleName.value);

  const pendingFixes = inspection.consumePendingFixes();
  const applyingFixes = pendingFixes.length > 0;
  if (applyingFixes) request.set('fixes', pendingFixes.join(','));

  const signature = buildSignature();
  const parts = currentParts();
  const fitted = fittedParts();
  const final = planMode();
  const madeFrom = { url: sourceUrl, key: photoKey() };
  rendering = true;
  if (!applyingFixes) inspection.resetCheck();

  let message;
  let progress;
  let corrected = false;
  let renderedBlob = null;
  let checkContext = null;

  try {
    const id = crypto.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    request.set('progress-id', id);
    progress = trackRenderProgress(id);
    stageZoom.resetZoom();
    stageZoom.syncCompareAlignment();
    generatingEffect.start();
    updateControls();

    const plan = originalScene ? null : viewPlan();
    if (plan?.error) throw new Error(plan.error);
    const shown = shownAngles(plan);
    if (shown) {
      request.set('rear-visible', shown.some((angleId) => REAR_ANGLES.has(angleId)) ? 'on' : 'off');
      if (shown.every((angleId) => angleId === 'front')) request.set('front-only', 'on');
    }
    const panelsList = originalScene ? null : sourcePanels(plan);
    const angles = panelsList ? selectedAngles() : [];

    let layout = null;
    if (panelsList) {
      const key = layoutPanelsKey(panelsList);
      layout = cachedLayout?.key === key
        ? cachedLayout.file
        : await createSourceLayout(panelsList, photoDetails);
      cachedLayout = { key, file: layout };
      request.set('layout', layout);
    }

    for (const { kind, angle } of plan?.panels ?? []) if (angle) request.append('panel', `${kind}:${angle.id}`);
    if (plan?.studio) request.set('plan', 'studio');
    request.set('photo', await imageForEdit(photo, supportsWebp));
    for (const reference of references) {
      request.append(angles.includes(reference) ? 'angle' : 'reference', await imageForEdit(reference, supportsWebp));
    }

    const visible = fitted.filter(({ category }) => !hiddenInView(category, shown));
    checkContext = {
      source: layout ?? photo,
      final,
      plates: platesSeen,
      // Studio names such as Alpine or Rosso mean nothing to the decision model: send the plain color.
      build: visible.map(({ category, option }) => `${category.label}: ${option.brief ?? option.label.replace('Your product', 'the client\'s own product')}`).join(', '),
      parts: visible.map(({ category }) => ({ label: category.label }))
    };

    const imageCount = (layout ? 1 : 0) + 1 + references.length;
    const sent = productUploads.getAssignedProducts();
    const editLimit = supportsWebp ? MAX_GPT_EDIT_IMAGES : MAX_EDIT_IMAGES;
    const room = editLimit - (layout ? 1 : 0) - 2;
    if (imageCount + sent.length > editLimit && sent.length > room) {
      throw new Error(`This engine takes ${editLimit} images per edit: with these car photos, use at most ${Math.max(0, room)} product photos.`);
    }
    for (const entry of sent) {
      request.append('product', await imageForEdit(entry.file, supportsWebp));
      request.append('product-part', entry.part);
    }

    renderStarts += 1;
    const response = await fetch(endpoint, { method: 'POST', body: request });
    if (!response.ok) {
      if ([401, 403].includes(response.status)) void engineMode.refresh();
      const detail = await response.json().catch(() => null);
      throw new Error(detail?.error || 'The concept could not be rendered.');
    }
    progress.saving();
    const blob = await response.blob();
    if (!blob.type.startsWith('image/') || !blob.size) {
      throw new Error('The studio received something other than an image. Try again.');
    }
    corrected = applyingFixes;
    void saveRender(blob, response.headers, {
      output,
      final,
      vehicle: String(request.get('vehicle')).trim(),
      parts: { ...parts }
    }).catch(() => {
      byId('render-help').textContent = 'Could not save this render in history. Download it to keep a copy.';
    });

    const previous = resultUrls.get(output);
    const previousSource = renderSources.get(output);
    resultUrls.set(output, URL.createObjectURL(blob));
    renderBuilds.set(output, signature);
    renderPhotos.set(output, madeFrom.key);
    renderedParts = parts;
    if (layout) {
      const previousLayout = resultUrls.get('sources');
      const layoutUrl = URL.createObjectURL(layout);
      resultUrls.set('sources', layoutUrl);
      renderSources.set(output, layoutUrl);
      release(previousLayout);
    } else {
      renderSources.set(output, madeFrom.url);
    }
    release(previous);
    release(previousSource);

    showView(output);
    lab?.dispatchEvent(new CustomEvent('image-run', { detail: { output, headers: response.headers }, bubbles: true }));
    message = '';
    renderedBlob = blob;
  } catch (error) {
    message = error instanceof TypeError ? 'Connection lost. Check the studio server and try again.' : error.message;
  } finally {
    progress?.stop();
    generatingEffect.stop();
    rendering = false;
    stageZoom.syncCompareAlignment();
    if (applyingFixes) inspection.finishCorrection(corrected);
    updateControls(message);
    if (renderedBlob) void inspection.checkRender(renderedBlob, checkContext);
  }
});

// ---- Studio status & access -------------------------------------------------------------

const engineMode = createEngineMode((status) => {
  engine = status;
  chrome.syncSegmentedIndicators();
  const labAllowed = String(Boolean(status.labAllowed));
  const labRecognition = String(Boolean(status.labRecognition));
  if (build.dataset.modelLabAllowed !== labAllowed || build.dataset.modelLabRecognition !== labRecognition) {
    build.dataset.modelLabAllowed = labAllowed;
    build.dataset.modelLabRecognition = labRecognition;
    build.dispatchEvent(new Event('engine-mode-change'));
  }
  updateControls();
  if (unreadPhotos && recognitionAvailable() && !rendering) void detectVehicle({ checkPhotos: !needsFullRead() });
});
