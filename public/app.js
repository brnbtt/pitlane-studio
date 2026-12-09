import { groupIcons, partIcons } from './part-art.js';
import { kitArt, vehicleMini, vehicleSide, vehicleSidePart, vehicleTop } from './vehicle-art.js';
import { assignDefaultAngles, buildViewPlan, finalModes, layoutCells, layoutColumns, studioViewPlan } from './views.js';
import { saveRender } from './render-history.js';
import { createEngineMode } from './engine-mode.js';
import { createGeneratingEffect } from './generating-effect.js';
import { BODY_STYLES, categories, groups, FINAL_FRAME, PRODUCT_PARTS, MAX_DECISION_PHOTOS, MAX_EDIT_IMAGES, MAX_GPT_EDIT_IMAGES, MAX_VEHICLE_NAME, VIEW_ANGLES, MAX_PHOTO_BYTES, MAX_CAR_PHOTOS, PHOTO_TYPES } from './catalog.js';

const byId = (id) => document.getElementById(id);
const shortName = (name, max = 26) => {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  return base.length <= max ? base : `${base.slice(0, max - 9).trimEnd()}…${base.slice(-8).trimStart()}`;
};
// Form field of a category toggle, for example "spoiler-black".
const toggleName = (category) => `${category.id}-${category.toggle.id}`;
const options = byId('options');
const photoInput = byId('photo');
const angleOptions = byId('angle-options');
const renderButton = byId('render');
const sheetButton = byId('render-sheet');
const engineButtons = document.querySelectorAll('[data-engine]');
const build = byId('build');
const vehicle = byId('vehicle');
const generatingEffect = createGeneratingEffect(byId('viewport'), vehicle);
const sourceViews = byId('source-views');
const bodyStyle = byId('body-style');
const vehicleName = byId('vehicle-name');
let photo;
let references = [];
let sourceUrl;
const resultUrls = new Map();
// Each render keeps the image it was made from (the main photo, or the source sheet of a final) and
// which photos those were, so it stays viewable and comparable after the photo set changes.
const renderSources = new Map();
const renderPhotos = new Map();
// Object URLs are shared between photos, renders and their sources; one is revoked only when
// nothing on the page uses it anymore.
function release(url) {
  if (!url) return;
  const used = [...photoUrls.values(), ...resultUrls.values(), ...renderSources.values(), previousPreview];
  if (!used.includes(url)) URL.revokeObjectURL(url);
}
const viewButtons = document.querySelectorAll('[data-view]');
let engine;
let detectingVehicle = false;
// A photo check asked for while the model was already reading runs once that read ends, so photos
// added mid-read still get their own answer instead of the tile defaults.
let photoCheckPending = false;
let vehicleDetected = false;
// Vehicle details shows its fields (true) or only the summary card with Edit (false). It starts
// folded: with no photo there is nothing to recognise, so the body style and make and model are the
// studio's own choice and open only when asked for.
let vehicleExpanded = false;
let bodyTouched = false;
let photosMismatch = false;
// What the photo check saw on the bumpers: none | front | rear | both, or null until it answers.
// It decides which plate paragraph the model receives.
let platesSeen = null;
// What the photo check saw of the roof and the window film, in the build's own words.
let roofSeen = null;
let tintSeen = null;
let photosOverride = false;
// A conservative gate: a false block is worse than a missed warning, so only a strong answer flips it.
const SAME_MODEL_MIN = 0.35;
// null is "the model did not answer", never "different cars": Number(null) is 0, which used to
// block every render with a mismatch the user could not fix.
const sameModelVerdict = (score) => Number.isFinite(score) && score < SAME_MODEL_MIN && !photosOverride;
let rendering = null;
let loadingPhoto = false;

// Parts that show the whole car are drawn on the same side and top views Vehicle details uses, so
// the card and the little car in the rail are the same car. The body kit parts sit on that car.
const PROFILE_PARTS = {
  'livery.original': (profile) => vehicleSide(profile),
  'livery.stripes': (profile) => vehicleTop(profile, 'stripes'),
  'livery.side': (profile) => vehicleSide(profile, { stripe: true }),
  'livery.roof': (profile) => vehicleTop(profile, 'roof'),
  ...Object.fromEntries([
    ['original', 0], ['lifted', 40], ['street', -20], ['track', -35], ['slammed', -60],
  ].map(([option, deltaMm]) => [`stance.${option}`, (profile) => vehicleSide(profile, { heightDelta: deltaMm })])),
  ...Object.fromEntries([['skirts', 'original'], ['skirts', 'street'], ['skirts', 'blades'], ['fenders', 'original'],
    ['fenders', 'flares'], ['fenders', 'widebody'], ['spoiler', 'original'], ['spoiler', 'lip'], ['spoiler', 'ducktail'],
    ['spoiler', 'roof'], ['spoiler', 'wing']]
    .map(([group, kind]) => [`${group}.${kind}`, (profile) => vehicleSidePart(profile, group, kind)])),
};
const profileCards = [];
function updateProfileArt() {
  // The empty default shows sedan diagrams until the user picks a body style.
  const profile = bodyStyle.value || 'sedan';
  for (const { art, draw } of profileCards) art.innerHTML = draw(profile);
  updateRearOptions();
}

// Options offered on some body styles only (a ducktail needs a trunk lid, an SUV takes a roof
// spoiler) hide on the others; a hidden choice that was selected falls back to Original.
function updateRearOptions() {
  // With no body style chosen the cards show the sedan, so the sedan's options are offered.
  const style = bodyStyle.value && bodyStyle.value !== 'auto' ? bodyStyle.value : 'sedan';
  for (const category of categories) {
    for (const option of category.options.filter((choice) => choice.bodies)) {
      const input = options.querySelector(`input[name="${category.id}"][value="${option.id}"]`);
      if (!input) continue;
      const fits = option.bodies.includes(style);
      input.closest('.choice').hidden = !fits;
      if (!fits && input.checked) {
        options.querySelector(`input[name="${category.id}"][value="original"]`).checked = true;
        // The spoiler's Gloss black checkbox belongs to the spoiler it was ticked for; resetting
        // the spoiler must not leave a painted factory spoiler behind.
        const toggle = category.toggle && options.querySelector(`input[name="${toggleName(category)}"]`);
        if (toggle) toggle.checked = false;
        options.dispatchEvent(new Event('change'));
      }
    }
  }
}

const WIDE_ICONS = new Set(['livery', 'tint', 'stance', 'camber', 'fitment']);

// The Customize panel works like a garage menu: pick a group, then open a part; each part is a
// row that shows its current choice and opens into option cards. Every radio stays in the form,
// so closed rows and hidden groups still submit.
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
  // One open part per group: opening another closes it (an exclusive accordion).
  panel.setAttribute('name', `parts-${category.group}`);
  // Only the first group shows at load, even before the menu script finishes.
  panel.hidden = category.group !== groups[0].id;
  const summary = document.createElement('summary');
  summary.id = `tab-${category.id}`;
  const icon = document.createElement('span');
  icon.className = 'part-icon';
  icon.setAttribute('aria-hidden', 'true');
  // Closed and fitted, a row becomes a selected card: large art, the choice's name and a check.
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
  partRows.set(category.id, { panel, icon, value, pick, badge });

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
    const icon = kitArt[key] ?? partIcons[key];
    if (draw) profileCards.push({ art, draw });
    else if (icon) art.innerHTML = icon;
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
  // A category toggle (the spoiler's Gloss black) sits under its choices as a checkbox.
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

// "Use my product": photos of real parts the client picked go to the render as the last images, one
// per part, and take those parts' places; their catalog options lock on Original. Wheels keeps one
// product card; Body kit takes several photos, one row each, with the part chosen in the row
// (preselected when the decision model recognizes it). A kit photo with no part yet waits in the
// list and is not rendered. Loading a product from a web link is not supported: the studio saves
// the image and uploads it.
const products = new Map();
let pendingProducts = [];
let productSeq = 0;
const productPart = (id) => PRODUCT_PARTS.find((part) => part.id === id);
const partGroup = (part) => categories.find(({ id }) => id === part?.category)?.group;
const wheelPart = PRODUCT_PARTS.find((part) => partGroup(part) === 'wheels');
const kitParts = PRODUCT_PARTS.filter((part) => partGroup(part) === 'kit');
const partCategory = (id) => categories.find((category) => category.id === productPart(id)?.category);
const productOf = (category) => [...products.values()].find(({ part }) => partCategory(part) === category);
const productEntryKey = ({ part, file }) => `${part}:${file.name}:${file.size}:${file.lastModified}`;
const productKey = () => PRODUCT_PARTS.map(({ id }) => products.get(id)).filter(Boolean).map(productEntryKey).join('|');
const kitEntries = () => [...[...products.values()].filter(({ part }) => partGroup(productPart(part)) === 'kit'), ...pendingProducts]
  .sort((a, b) => a.seq - b.seq);
const newProduct = (saved, part = null) => ({ seq: ++productSeq, file: saved.file, url: URL.createObjectURL(saved.file), size: saved.size, part });
const productLinkHelp = "Product links aren't supported: upload the image.";

const openButton = '<button type="button" class="product-open"><svg class="icon"><use href="#i-swap"/></svg>Use my product</button>';
const closeButton = (label) => `<button type="button" class="icon-button plain product-close" aria-label="Close ${label}" title="Close"><svg class="icon"><use href="#i-close"/></svg></button>`;

// Wheels: one photo, always the wheel.
const wheelBox = document.createElement('section');
wheelBox.className = 'product product-slot';
wheelBox.dataset.productGroup = 'wheels';
wheelBox.setAttribute('aria-label', 'Use my product');
wheelBox.innerHTML = `
  ${openButton}
  <div class="product-panel" hidden>
    <div class="product-head">
      <h4>Add product reference</h4>
      ${closeButton('product reference')}
    </div>
    <input type="file" id="product-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif">
    <label for="product-file" class="product-drop" id="product-drop">
      <svg class="icon"><use href="#i-image"/></svg>
      <span><b>Upload wheel image</b><small>Drop JPG, PNG, WebP or HEIC</small></span>
    </label>
    <div class="product-card" id="product-card" hidden>
      <img alt="" id="product-thumb">
      <div class="product-info">
        <p class="product-name" id="product-name"></p>
        <span class="part-badge">Your product</span>
        <small id="product-detail">Uploaded image</small>
      </div>
      <span class="part-check" aria-hidden="true"><svg class="icon"><use href="#i-check"/></svg></span>
      <div class="product-actions">
        <label for="product-file" class="button secondary"><svg class="icon"><use href="#i-swap"/></svg>Replace</label>
        <button type="button" class="button secondary square" id="product-delete" data-product-control aria-label="Delete product image" title="Delete"><svg class="icon"><use href="#i-trash"/></svg></button>
      </div>
    </div>
    <p class="help" id="product-help">${productLinkHelp}</p>
  </div>`;

// Body kit: one drop zone for several photos, then one row per photo with its part.
const kitBox = document.createElement('section');
kitBox.className = 'product kit-products';
kitBox.dataset.productGroup = 'kit';
kitBox.setAttribute('aria-label', 'Use my product');
kitBox.innerHTML = `
  ${openButton}
  <div class="product-panel" hidden>
    <div class="product-head">
      <h4>Add product references</h4>
      ${closeButton('product references')}
    </div>
    <input type="file" id="kit-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple>
    <label for="kit-file" class="product-drop" id="kit-drop">
      <svg class="icon"><use href="#i-image"/></svg>
      <span><b>Upload product images</b><small>One photo per part. JPG, PNG, WebP or HEIC</small></span>
    </label>
    <ul class="kit-list" id="kit-list" aria-label="Product photos"></ul>
    <p class="help" id="kit-help">${productLinkHelp}</p>
  </div>`;
const productBoxes = [wheelBox, kitBox];
panels.prepend(...productBoxes);

function showProductPanel(box, open) {
  box.querySelector('.product-panel').hidden = !open;
  box.querySelector('.product-open').hidden = open;
}
for (const box of productBoxes) {
  box.querySelector('.product-open').addEventListener('click', () => showProductPanel(box, true));
  // Closing always collapses the panel: the "Use my product" button comes back, so a part with a
  // product can be looked at again instead of being stuck open for the rest of the session.
  box.querySelector('.product-close').addEventListener('click', () => showProductPanel(box, false));
}

// Every part with a product goes back to Original: one choice per part, and the product wins.
function lockProductParts() {
  for (const { part } of products.values()) {
    const category = partCategory(part);
    const original = category && options.querySelector(`input[name="${category.id}"][value="original"]`);
    if (original) original.checked = true;
    // The product photo replaces the part, so a toggle that colors a catalog option would be sent
    // as a second, contradictory instruction for the same part.
    if (category?.toggle) {
      const box = options.querySelector(`input[name="${toggleName(category)}"]`);
      if (box) box.checked = false;
    }
  }
}

// Moves a photo to a part (or back to waiting with an empty part). A photo already on that part
// goes back to waiting, so each part keeps exactly one photo.
function assignProduct(entry, part) {
  if ((entry.part ?? '') === part) return;
  if (entry.part && products.get(entry.part) === entry) products.delete(entry.part);
  else pendingProducts = pendingProducts.filter((other) => other !== entry);
  entry.part = part || null;
  if (!part) {
    pendingProducts.push(entry);
    return;
  }
  const previous = products.get(part);
  if (previous) {
    previous.part = null;
    pendingProducts.push(previous);
  }
  products.set(part, entry);
}

function removeProduct(entry) {
  if (entry.part && products.get(entry.part) === entry) products.delete(entry.part);
  pendingProducts = pendingProducts.filter((other) => other !== entry);
  URL.revokeObjectURL(entry.url);
}

// A part that just got its product sums up as the product card, and the build updates.
function productsChanged(part) {
  lockProductParts();
  const row = partRows.get(partCategory(part)?.id);
  if (row) row.panel.open = false;
  updateProducts();
  options.dispatchEvent(new Event('change'));
}

function kitRow(entry) {
  const row = document.createElement('li');
  row.className = `kit-product${entry.part ? '' : ' unassigned'}`;
  row.title = entry.file.name;
  const thumb = document.createElement('img');
  thumb.alt = '';
  thumb.src = entry.url;
  const info = document.createElement('div');
  info.className = 'kit-info';
  const name = document.createElement('p');
  name.className = 'product-name';
  name.textContent = shortName(entry.file.name, 22);
  const detail = document.createElement('small');
  detail.textContent = entry.part ? entry.size : entry.guessing ? 'Identifying part…' : `${entry.size}, choose part`;
  info.append(name, detail);
  const select = document.createElement('select');
  select.setAttribute('aria-label', `Part for ${entry.file.name}`);
  select.dataset.productControl = '';
  select.add(new Option('Choose part', ''));
  for (const { id, label } of kitParts) select.add(new Option(label, id));
  select.value = entry.part ?? '';
  select.disabled = Boolean(rendering);
  select.addEventListener('change', (event) => {
    event.stopPropagation();
    assignProduct(entry, select.value);
    productsChanged(select.value);
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'button secondary square';
  remove.dataset.productControl = '';
  remove.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg>';
  remove.setAttribute('aria-label', `Delete ${entry.file.name}`);
  remove.title = 'Delete';
  remove.disabled = Boolean(rendering);
  remove.addEventListener('click', () => {
    const assigned = Boolean(entry.part);
    removeProduct(entry);
    if (assigned) productsChanged(null);
    else updateProducts();
  });
  row.append(thumb, info, select, remove);
  return row;
}

function updateProducts() {
  const wheel = products.get(wheelPart.id);
  wheelBox.querySelector('#product-card').hidden = !wheel;
  wheelBox.querySelector('#product-drop').hidden = Boolean(wheel);
  wheelBox.classList.toggle('loaded', Boolean(wheel));
  if (wheel) {
    wheelBox.querySelector('#product-thumb').src = wheel.url;
    wheelBox.querySelector('#product-name').textContent = shortName(wheel.file.name);
    wheelBox.querySelector('#product-name').title = wheel.file.name;
    wheelBox.querySelector('#product-detail').textContent = `Uploaded image, ${wheel.size}`;
  }
  const entries = kitEntries();
  kitBox.querySelector('#kit-list').replaceChildren(...entries.map(kitRow));
  kitBox.querySelector('#kit-list').hidden = !entries.length;
  const drop = kitBox.querySelector('#kit-drop');
  drop.classList.toggle('compact', entries.length > 0);
  drop.hidden = entries.length >= kitParts.length;
  drop.querySelector('b').textContent = entries.length ? 'Add product images' : 'Upload product images';
  kitBox.classList.toggle('loaded', entries.some(({ part }) => part));
}

async function useWheelFile(file) {
  const help = wheelBox.querySelector('#product-help');
  help.classList.remove('error');
  try {
    const saved = await readPhoto(file);
    const previous = products.get(wheelPart.id);
    if (previous) removeProduct(previous);
    products.set(wheelPart.id, newProduct(saved, wheelPart.id));
    showProductPanel(wheelBox, true);
    help.textContent = '';
    productsChanged(wheelPart.id);
  } catch (error) {
    help.classList.add('error');
    help.textContent = error.message;
  }
}

// The decision model suggests the part; a confident kit answer fills a free part silently. Anything
// else (another part already taken, no answer, Local mode, a render running) leaves the row waiting.
async function guessPart(entry) {
  if (!engine || engine.mode === 'local') return;
  const lab = foundryLab();
  const model = lab?.querySelector('#lab-decision-model')?.value;
  entry.guessing = true;
  updateProducts();
  try {
    const request = new FormData();
    request.set('photo', entry.file);
    if (model) request.set('decision-model', model);
    const response = await fetch(lab ? '/api/dev/identify-part' : '/api/identify-part', { method: 'POST', body: request });
    const result = await response.json().catch(() => null);
    const part = response.ok ? result?.part : null;
    if (!rendering && pendingProducts.includes(entry) && kitParts.some(({ id }) => id === part) && !products.has(part)) {
      entry.guessing = false;
      assignProduct(entry, part);
      productsChanged(part);
    }
  } catch {
    // A failed guess only means the studio chooses the part by hand.
  } finally {
    entry.guessing = false;
    updateProducts();
  }
}

async function addKitFiles(files) {
  const help = kitBox.querySelector('#kit-help');
  help.classList.remove('error');
  help.textContent = productLinkHelp;
  const room = kitParts.length - kitEntries().length;
  if (files.length > room) {
    help.classList.add('error');
    help.textContent = `One photo per part: add at most ${room} more.`;
    return;
  }
  const added = [];
  for (const file of files) {
    try {
      const entry = newProduct(await readPhoto(file));
      pendingProducts.push(entry);
      added.push(entry);
    } catch (error) {
      help.classList.add('error');
      help.textContent = error.message;
    }
  }
  if (added.length) showProductPanel(kitBox, true);
  updateProducts();
  await Promise.all(added.map(guessPart));
}

const wheelFile = wheelBox.querySelector('#product-file');
wheelFile.addEventListener('change', () => {
  const [file] = wheelFile.files;
  wheelFile.value = '';
  if (file && !rendering) void useWheelFile(file);
});
wheelBox.querySelector('#product-delete').addEventListener('click', () => {
  const wheel = products.get(wheelPart.id);
  if (wheel) removeProduct(wheel);
  wheelBox.querySelector('#product-help').textContent = productLinkHelp;
  showProductPanel(wheelBox, false);
  productsChanged(null);
});
const kitFile = kitBox.querySelector('#kit-file');
kitFile.addEventListener('change', () => {
  const files = [...kitFile.files];
  kitFile.value = '';
  if (files.length && !rendering) void addKitFiles(files);
});
// Drag and drop onto the drop zones, the wheel card or the kit list.
for (const [zone, drop] of [
  [wheelBox.querySelector('#product-drop'), (files) => useWheelFile(files[0])],
  [wheelBox.querySelector('#product-card'), (files) => useWheelFile(files[0])],
  [kitBox.querySelector('#kit-drop'), addKitFiles],
  [kitBox.querySelector('#kit-list'), addKitFiles]
]) {
  zone.addEventListener('dragover', (event) => {
    if (rendering) return;
    event.preventDefault();
    zone.classList.add('dragging');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('dragging');
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length && !rendering) void drop(files);
  });
}
updateProducts();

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
    // The guided build starts every tab on its first part, even one with choices already made.
    for (const panel of rows) panel.open = panel === rows[0];
  } else if (settled) {
    // A tab that already carries choices comes back as a summary: the completed cards stay
    // minimized with their green outline, and clicking one opens it on demand.
    for (const panel of rows) panel.open = false;
  } else if (!rows.some((panel) => panel.open)) {
    // A fresh tab opens on its first part.
    rows[0].open = true;
  }
  updateResetButton();
}

// Opening a part from elsewhere (a summary chip) switches the group and brings the row into view.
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

function updateResetButton() {
  resetGroup.disabled = !fittedParts().some(({ category }) => category.group === activeGroup);
}

// Reset puts every part of the open group back on Original, as one undoable step; the client's
// product goes too when it replaces a part of this group.
resetGroup.addEventListener('click', () => {
  for (const category of categories.filter(({ group }) => group === activeGroup)) {
    const original = options.querySelector(`input[name="${category.id}"][value="original"]`);
    if (original) original.checked = true;
    if (category.toggle) options.querySelector(`input[name="${toggleName(category)}"]`).checked = false;
  }
  // Waiting kit photos have no part yet; they belong to Body kit.
  const reset = [...products.values(), ...pendingProducts]
    .filter((entry) => (entry.part ? partGroup(productPart(entry.part)) : 'kit') === activeGroup);
  for (const entry of reset) removeProduct(entry);
  if (reset.length) updateProducts();
  options.dispatchEvent(new Event('change'));
});

// Picking an option sums the row up and opens the next part of the group, like a guided build;
// after the last part of a tab, the build moves on to the next tab.
function advanceFrom(panel) {
  panel.open = false;
  const rows = [...panels.querySelectorAll(`details.part[data-group="${panel.dataset.group}"]`)];
  const next = rows[rows.indexOf(panel) + 1];
  if (next) {
    next.open = true;
    requestAnimationFrame(() => next.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    return;
  }
  const nextGroup = groups[groups.findIndex(({ id }) => id === panel.dataset.group) + 1];
  if (!nextGroup) return;
  showGroup(nextGroup.id, { advance: true });
  requestAnimationFrame(() => panels.scrollTo({ top: 0 }));
}

panels.addEventListener('change', (event) => {
  if (!event.isTrusted || event.target.type !== 'radio') return;
  const panel = event.target.closest('details.part');
  if (panel) advanceFrom(panel);
});

// A radio fires no change when the card pressed is already the choice, which left a fresh row open
// on its preselected Original. Remember the state before the press so that card advances too,
// whether it is pressed with the mouse or the keyboard.
let choiceWasChosen = false;
const rememberChoice = (event) => {
  const input = event.target.closest?.('.choice')?.querySelector('input[type=radio]');
  choiceWasChosen = Boolean(input?.checked);
};
panels.addEventListener('pointerdown', rememberChoice);
panels.addEventListener('keydown', rememberChoice);
panels.addEventListener('click', (event) => {
  if (!event.isTrusted || !choiceWasChosen) return;
  const input = event.target.closest?.('.choice')?.querySelector('input[type=radio]');
  if (!input?.checked) return;
  const panel = input.closest('details.part');
  if (panel) advanceFrom(panel);
});

// A toggle reads as part of its category ("Roof · Gloss black"), never as a separate part. The
// client's product counts as that part's choice.
function fittedParts() {
  return categories.map((category) => {
    const value = build.elements[category.id].value;
    const option = category.options.find(({ id }) => id === value);
    const toggled = category.toggle && build.elements[toggleName(category)]?.checked;
    if (productOf(category)) {
      return { category, option: { id: 'product', label: toggled ? `Your product · ${category.toggle.label}` : 'Your product' } };
    }
    if (!toggled) return { category, option };
    return { category, option: { ...option, id: `${option.id}+${category.toggle.id}`, label: `${option.label} · ${category.toggle.label}` } };
  }).filter(({ option }) => option && option.id !== 'original');
}

// The parts the last finished render was made with, per category, so the summary can mark the
// chips a render has not shown yet.
let renderedParts = null;
const partKey = (category) => `${build.elements[category.id].value}${category.toggle && build.elements[toggleName(category)]?.checked ? '+' : ''}`
  + (productOf(category) ? `#${productEntryKey(productOf(category))}` : '');
const currentParts = () => Object.fromEntries(categories.map((category) => [category.id, partKey(category)]));

// A part row shows its current choice: the option's own art and its name. Closed, a fitted row
// reads as a selected card.
function updatePartRow(category, option) {
  const { panel, icon, value, pick, badge } = partRows.get(category.id);
  const product = productOf(category);
  const mine = Boolean(product);
  const checked = options.querySelector(`input[name="${category.id}"]:checked`);
  const art = checked?.closest('.choice')?.querySelector('.card-art');
  if (mine) icon.innerHTML = `<img src="${product.url}" alt="">`;
  else icon.innerHTML = art ? art.innerHTML : '';
  icon.querySelector('.swatch')?.classList.toggle('rim', category.id === 'rim');
  const designs = category.options.length - 1;
  value.textContent = option?.label ?? (category.id === 'wheels' ? `${designs} designs` : 'Original');
  pick.textContent = mine ? shortName(product.file.name) : option?.label ?? '';
  pick.title = mine ? product.file.name : '';
  badge.hidden = !mine;
  panel.classList.toggle('fitted', Boolean(option));
  panel.classList.toggle('mine', mine);
  // The catalog options of a part the client's product replaces stay visible but locked.
  for (const choice of panel.querySelectorAll('.choice')) choice.classList.toggle('locked', mine);
}

// Groups carry a fitted dot, rows their choice, and the summary lists every change across groups.
function updateMenu() {
  const fitted = fittedParts();
  for (const category of categories) updatePartRow(category, fitted.find((part) => part.category === category)?.option);
  for (const button of groupBar.children) {
    const count = fitted.filter(({ category }) => category.group === button.dataset.group).length;
    button.querySelector('.group-dot').hidden = !count;
    button.querySelector('.group-count').textContent = count ? `, ${count} fitted` : '';
  }
  updateResetButton();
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
  updateSummaryOverflow();
}

// The chips sit on one line; View all wraps them when they do not fit.
const summaryList = byId('build-summary');
const summaryAll = byId('summary-all');
function updateSummaryOverflow() {
  const expanded = summaryList.classList.contains('expanded');
  summaryAll.hidden = !expanded && summaryList.scrollWidth <= summaryList.clientWidth + 1;
  summaryAll.querySelector('span').textContent = expanded ? 'Show less' : 'View all';
  summaryAll.setAttribute('aria-expanded', String(expanded));
}
summaryAll.addEventListener('click', () => {
  summaryList.classList.toggle('expanded');
  updateSummaryOverflow();
});
new ResizeObserver(updateSummaryOverflow).observe(summaryList);
// The car drawing follows the rail width when the window is resized.
new ResizeObserver(() => fitVehicleArt()).observe(document.querySelector('.vehicle-card'));

byId('copy-build').addEventListener('click', async (event) => {
  const label = event.currentTarget.querySelector('span');
  const lines = fittedParts().map(({ category, option }) => `${category.label}: ${option.label}`);
  try {
    await navigator.clipboard.writeText(['Pitlane Studio build', ...lines].join('\n'));
    label.textContent = 'Copied';
  } catch {
    label.textContent = 'Copy failed';
  }
  setTimeout(() => { label.textContent = 'Copy'; }, 1600);
});
showGroup(activeGroup);

// The top bar names the car, and the vehicle card repeats it with the body style drawing.
function updateVehicleSummary() {
  const name = vehicleName.value.trim();
  const style = BODY_STYLES.find(({ id }) => id === bodyStyle.value);
  byId('build-name').textContent = name || (photo ? 'Client car' : 'New build');
  byId('vehicle-title').textContent = name || (photo ? 'Make and model not set' : 'No car loaded');
  // The body style is part of the car's identity, so the card shows it beside the name instead of
  // leaving it to the select below.
  const bodyLabel = style && style.id !== 'auto' ? style.label : '';
  byId('vehicle-body').hidden = !bodyLabel;
  byId('vehicle-body').textContent = bodyLabel;
  byId('vehicle-art').innerHTML = vehicleMini(bodyStyle.value || 'sedan');
  fitVehicleArt();
}

// The drawing lends its width to the name: a short name leaves room for a bigger car, a long one
// takes the space and the car steps back, down to a floor. Measured, not guessed from the string.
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
  // Three columns and two gaps: the drawing, the text, the edit button.
  const button = edit.hidden ? 0 : edit.getBoundingClientRect().width;
  // The text's own width, measured off-screen: the element is already wrapped, so its scrollWidth
  // is just the box it was given.
  const context = (fitVehicleArt.context ??= document.createElement('canvas').getContext('2d'));
  const titleStyle = getComputedStyle(title);
  context.font = `${titleStyle.fontWeight} ${titleStyle.fontSize} ${titleStyle.fontFamily}`;
  const text = Math.max(context.measureText(title.textContent).width, body.hidden ? 0 : body.scrollWidth);
  const room = inner - button - gap * (edit.hidden ? 1 : 2) - text;
  const size = Math.max(ART_MIN, Math.min(ART_MAX, Math.round(room)));
  card.style.setProperty('--art-size', `${size}px`);
}

// One line above the render buttons says whether the screen shows the current build.
function updateRenderState(changes) {
  const state = byId('render-state');
  const text = byId('render-state-text');
  let mode = '';
  if (rendering) {
    mode = 'busy';
    text.textContent = rendering === 'sheet' ? 'Generating final…' : 'Rendering preview…';
  } else if (!photo) text.textContent = 'Load a photo to start';
  else if (!changes) text.textContent = 'Stock build. Pick a part to render';
  // `outdated` also covers the photos and the layout, so a render made from another photo set is
  // never reported as matching this build.
  else if (renderBuilds.has('sheet') && !outdated('sheet')) { mode = 'current'; text.textContent = 'Final matches this build'; }
  else if (renderBuilds.has('preview') && !outdated('preview')) { mode = 'current'; text.textContent = 'Preview matches this build'; }
  else { mode = 'pending'; text.textContent = 'Changes not rendered'; }
  state.className = `render-state ${mode}`;
}

const foundryLab = () => engine.labAllowed ? byId('model-lab') : null;

function updateControls(message) {
  const changes = fittedParts().length;
  byId('mod-count').textContent = `${changes} ${changes === 1 ? 'mod' : 'mods'}`;
  updateMenu();
  updateVehicleSummary();
  updateVehicleTools();
  updateRenderState(changes);
  updateHistoryButtons();
  const busy = Boolean(rendering) || loadingPhoto;
  byId('rail').classList.toggle('busy', busy);
  // Lock the parts during a render but keep the rows browsable.
  const locked = new Set([...products.values()].map(({ part }) => partCategory(part)?.id));
  for (const input of options.querySelectorAll('input')) input.disabled = Boolean(rendering) || (input.type === 'radio' && locked.has(input.name));
  for (const box of productBoxes) {
    for (const control of box.querySelectorAll('[data-product-control]')) control.disabled = Boolean(rendering);
    box.classList.toggle('busy', Boolean(rendering));
  }
  resetGroup.disabled ||= Boolean(rendering);
  photoInput.disabled = byId('more-photos').disabled = busy;
  // Final layout stays on screen before the first photo, locked until there is one.
  byId('final-views').disabled = busy || !photos.length;
  for (const control of angleOptions.querySelectorAll('input, select, button')) control.disabled = busy;
  byId('body-style').disabled = byId('vehicle-name').disabled = Boolean(rendering);
  for (const button of engineButtons) button.disabled = Boolean(rendering) || detectingVehicle;
  byId('detect-vehicle').disabled = busy || detectingVehicle || !photo || !recognitionAvailable();
  byId('keep-photos').hidden = !photosMismatch;

  const anglesKnown = !anglesPending() && !anglesUnread();
  // The layout is only sent by a final that is not in original-scene mode: the preview and that
  // final decide rear visibility from the photos alone, so the plan must not gate them.
  const originalScene = byId('scene-original').checked;
  const plan = originalScene ? null : viewPlan();
  // A build whose only change sits on the bumper's rear face renders nothing when no view shows
  // it, and the server refuses it: say so here instead of spending the request. Unknown angles are
  // not "no rear view": the server is told nothing then and accepts the request.
  const rearViews = (views) => {
    const rear = shownAngles(views);
    return rear === null ? null : rear.some((id) => REAR_ANGLES.has(id));
  };
  const rearFaceOnly = fittedParts().length > 0 && fittedParts().every(({ category }) => category.rearFaceOnly);
  const nothingToShow = (views) => rearFaceOnly && photo && rearViews(views) === false;
  const previewHidden = nothingToShow(null);
  const sheetHidden = nothingToShow(plan);
  renderButton.disabled = busy || !engine.ready || !photo || !changes || photosMismatch || previewHidden;
  // A final needs a known angle for every photo: a read in flight, or a photo the model left without
  // an angle, holds it back, while the quick preview does not depend on the angles at all.
  sheetButton.disabled = renderButton.disabled || Boolean(plan?.error) || (!originalScene && !anglesKnown) || sheetHidden;
  byId('render-label').textContent = rendering === 'preview' ? 'Rendering…' : 'Quick preview';
  byId('sheet-label').textContent = rendering === 'sheet' ? 'Generating…' : 'Generate final';
  // The subtitles stay generic: the chosen lab model is a lab detail, not something the client
  // button should advertise.
  renderButton.querySelector('small').textContent = engine.mode === 'local' ? 'On-device' : 'Fast model';
  sheetButton.querySelector('small').textContent = engine.mode === 'local' ? 'On-device' : 'High quality';
  // The state line above the buttons already says "load a photo" or "pick a part", and the final's
  // layout is described under Final layout, so this line only speaks when something needs action:
  // renders off, a mixed photo set, photo angles that hold the final back, or a render's outcome.
  // The angle line only speaks when the angles are the one thing holding the final back, so it
  // never overrides a more important reason.
  const finalReady = !renderButton.disabled && !plan?.error;
  if (!message) {
    if (rendering) message = '';
    else if (!engine.ready) message = engine.message;
    else if (!photo) message = '';
    else if (photosMismatch) message = 'Different car models in the photos. Fix the set or use "They are the same car".';
    else if (previewHidden || sheetHidden) message = 'The exhaust tips sit on the rear bumper, and no view here shows it. Add a rear photo for this render.';
    else if (finalReady && anglesPending()) message = 'Reading photo angles…';
    else if (finalReady && anglesUnread()) message = 'Choose the angle of each photo.';
    else message = '';
  }
  byId('render-help').textContent = message;
  // The model never invents an unseen angle, so a rear part needs a photo or a panel that shows the
  // rear. The note sits on the part's row and on its summary chip, where the part is chosen.
  // Unknown is not missing: until every angle is read, no badge claims the rear is absent.
  const rearShown = !photo || rearViews(plan) !== false;
  // Only the exhaust lives on the bumper's rear face; the diffuser shows its corner from a front
  // three-quarter view, so it is asked for and drawn there.
  const rearMissing = new Set(rearShown ? [] : fittedParts().filter(({ category }) => category.rearFaceOnly).map(({ category }) => category.id));
  for (const [id, { panel }] of partRows) panel.classList.toggle('needs-rear', rearMissing.has(id));
  for (const chip of byId('build-summary').querySelectorAll('button[data-category]')) {
    const missing = rearMissing.has(chip.dataset.category);
    chip.classList.toggle('needs-rear', missing);
    if (missing) chip.title = 'Needs a photo that shows the rear';
  }
}

let currentView = 'original';
// Compare uses the last render opened (preview or final); with only one render, that one.
let compareTarget = 'preview';
const compareSource = () => [compareTarget, 'preview', 'sheet'].find((view) => resultUrls.has(view)) ?? null;
const viewExists = (view) => view === 'original' || (view === 'compare' ? Boolean(compareSource()) : resultUrls.has(view));

// Renders stay when the build or the photos change; each remembers the build and the photos it was
// made with, so the design bay can say when one shows an earlier build or other photos.
const renderBuilds = new Map();
// Read the checked parts directly: during a render they are disabled, and a disabled input is left
// out of FormData, which would make a fresh render look outdated.
const buildSignature = () => [...options.querySelectorAll('input:checked')].map(({ name, value }) => `${name}=${value}`).join('&')
  + `|${bodyStyle.value}|${vehicleName.value.trim()}|${productKey()}|${byId('scene-original').checked ? 'original' : 'studio'}`;
// The photos and the layout a render depends on. A preview sends every other photo as a reference
// too, and a four-view final sends the angle it picked for each photo, so both belong in the key:
// changing either must mark the render as made from other photos and an earlier layout.
const planKey = () => {
  const mode = planMode();
  if (mode !== 'four' && mode !== 'fill') return mode;
  return `${mode}:${[photo, ...references].map((file) => angleChoice.get(file) ?? '').join(',')}`;
};
// A preview ignores the final layout and the original-scene final edits one photo, so only a final
// that uses the layout keys on the plan; otherwise moving the layout radio would mark a render as
// made from other photos without a photo or a part changing.
const photoKey = (view) => `${[photo, ...references].map((file) => photoUrls.get(file)).join(',')}`
  + `|${view === 'sheet' && !byId('scene-original').checked ? planKey() : ''}`;
const otherPhotos = (view) => renderPhotos.has(view) && renderPhotos.get(view) !== photoKey(view);
const outdated = (view) => renderBuilds.has(view) && (renderBuilds.get(view) !== buildSignature() || otherPhotos(view));
const renderLabel = (view, name) => (otherPhotos(view) ? `${name}, other photos` : outdated(view) ? `${name}, earlier build` : name);
// The stage stays empty until a photo arrives; afterwards the current view is redrawn with fresh labels.
const refreshView = () => { if (sourceUrl) showView(currentView); };

function showView(view) {
  currentView = view;
  if (view === 'preview' || view === 'sheet') compareTarget = view;
  // Compare lays the image a render was made from over the render, split by a draggable handle: the
  // main photo for a preview, the source sheet for a final made from several photos.
  const target = view === 'compare' ? compareSource() : null;
  const comparing = Boolean(target);
  const result = resultUrls.get(target ?? view);
  const showingSources = view === 'sources' && Boolean(result);
  // Keep the exact sheet available to Compare and Copy log while displaying the original photos.
  const media = result || sourceUrl;
  if (media) vehicle.src = media;
  else vehicle.removeAttribute('src');
  vehicle.hidden = byId('fit').hidden = showingSources || !media;
  byId('viewport-empty').hidden = Boolean(media) || showingSources;
  sourceViews.hidden = !showingSources;
  byId('before').hidden = !comparing;
  byId('compare').hidden = !comparing;
  byId('view-stamp').hidden = comparing || showingSources || !media;
  if (comparing) byId('before').src = renderSources.get(target) ?? sourceUrl;
  else byId('before').removeAttribute('src');
  // The left side is the photo for a preview and the composed source sheet for a final.
  if (comparing) {
    const source = renderSources.get(target) ?? sourceUrl;
    byId('compare').querySelector('.before-tag').textContent = source && source !== sourceUrl ? 'Source sheet' : 'Original photo';
  }
  if (comparing) byId('compare').querySelector('.after-tag').textContent = renderLabel(target, target === 'sheet' ? 'Final' : 'AI preview');
  // Read by the dev page's Copy log, so a log never pairs a render with a build it was not made with.
  byId('result-tools').dataset.outdated = ['preview', 'sheet'].filter(outdated).join(' ');
  // Download only what is on screen: a render, never the unedited photo or source sheet.
  const downloadable = Boolean(result) && view !== 'sources';
  byId('download').setAttribute('aria-disabled', String(!downloadable));
  if (!downloadable) byId('download').removeAttribute('href');
  showingPrevious = false;
  byId('previous-preview').setAttribute('aria-pressed', 'false');
  byId('previous-preview').hidden = !previousPreview || view !== 'preview';
  if (comparing) {
    vehicle.alt = target === 'sheet' ? 'Final studio render of the customized client car, compared with the original photos'
      : 'Studio preview of the customized client car, compared with the original photo';
    byId('download').href = result;
    byId('download').download = target === 'sheet' ? 'pitlane-studio-sheet.png' : 'pitlane-concept.png';
  } else if (view === 'sources') {
    vehicle.alt = 'Unedited source photos in the same layout as the final';
    byId('view-stamp').textContent = 'Source views';
  } else if (result) {
    const sheet = view === 'sheet';
    vehicle.alt = sheet ? 'Final studio render of the customized client car' : 'Studio preview of the customized client car';
    byId('view-stamp').textContent = renderLabel(view, sheet ? 'Final' : 'AI preview');
    byId('download').href = result;
    byId('download').download = sheet ? 'pitlane-studio-sheet.png' : 'pitlane-concept.png';
  } else {
    vehicle.alt = 'Original client car photo';
    byId('view-stamp').textContent = 'Original';
  }
  // Original, AI preview and Final always show, disabled until they exist; Source views only
  // appears with a photo sheet.
  for (const button of viewButtons) {
    const target = button.dataset.view;
    if (target === 'sources') button.hidden = !viewExists(target);
    else button.disabled = !sourceUrl || !viewExists(target);
    button.setAttribute('aria-pressed', String(target === view));
  }
}

// Compare: drag anywhere on the image (mouse, pen or touch) to move the divider; the range input
// underneath keeps it reachable with the keyboard.
const split = byId('split');
const setSplit = (percent) => {
  const value = Math.min(100, Math.max(0, percent));
  split.value = String(value);
  byId('viewport').style.setProperty('--split', `${value}%`);
};
split.addEventListener('input', () => setSplit(Number(split.value)));
const compareBox = byId('compare');
let dragging = null;
const dragTo = (event) => {
  const box = compareBox.getBoundingClientRect();
  setSplit(((event.clientX - box.left) / box.width) * 100);
};
compareBox.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  dragging = event.pointerId;
  compareBox.setPointerCapture(event.pointerId);
  compareBox.classList.add('dragging');
  split.focus({ preventScroll: true });
  dragTo(event);
});
compareBox.addEventListener('pointermove', (event) => {
  if (event.pointerId === dragging) dragTo(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  compareBox.addEventListener(type, (event) => {
    if (event.pointerId !== dragging) return;
    dragging = null;
    compareBox.classList.remove('dragging');
  });
}

// The view pills already name the view on screen, so the stamp over the photo only shows when it says
// more than that ("AI preview, earlier build", "Previous preview").
const viewStamp = byId('view-stamp');
const PLAIN_STAMPS = new Set(['Original', 'Source views', 'AI preview', 'Final']);
const markPlainStamp = () => viewStamp.classList.toggle('plain', PLAIN_STAMPS.has(viewStamp.textContent.trim()));
new MutationObserver(markPlainStamp).observe(viewStamp, { childList: true, characterData: true, subtree: true });
markPlainStamp();

// The preview a new preview replaced stays one click away, until a new photo set is loaded.
let previousPreview = null;
let showingPrevious = false;
byId('previous-preview').addEventListener('click', (event) => {
  if (!previousPreview || currentView !== 'preview') return;
  showingPrevious = !showingPrevious;
  event.currentTarget.setAttribute('aria-pressed', String(showingPrevious));
  vehicle.src = showingPrevious ? previousPreview : resultUrls.get('preview');
  byId('view-stamp').textContent = showingPrevious ? 'Previous preview' : renderLabel('preview', 'AI preview');
  // Download what is on screen: the previous preview while it is shown, the current one otherwise.
  const shown = showingPrevious ? previousPreview : resultUrls.get('preview');
  byId('download').href = shown;
  byId('download').download = showingPrevious ? 'pitlane-concept-previous.png' : 'pitlane-concept.png';
  byId('download').setAttribute('aria-disabled', String(!shown));
});
function dropPreviousPreview() {
  const url = previousPreview;
  previousPreview = null;
  release(url);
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
    if (view === 'preview') dropPreviousPreview();
  }
  if (!resultUrls.has('preview') && !resultUrls.has('sheet')) renderedParts = null;
  byId('download').removeAttribute('href');
  // Stay on the current view when it survived (for example Source views after a part change).
  if (sourceUrl) showView(viewExists(currentView) ? currentView : resultUrls.has('preview') ? 'preview' : 'original');
  else {
    currentView = 'original';
    vehicle.hidden = byId('fit').hidden = byId('view-stamp').hidden = true;
    byId('view-stamp').textContent = '';
    sourceViews.hidden = true;
    byId('download').setAttribute('aria-disabled', 'true');
    byId('previous-preview').hidden = true;
    for (const button of viewButtons) {
      if (button.dataset.view === 'sources') button.hidden = true;
      else button.disabled = button.dataset.view !== 'original';
      button.setAttribute('aria-pressed', String(button.dataset.view === 'original'));
    }
  }
}

const unreadablePhoto = (file) => new Error(`Could not open “${file.name}”. Try saving it again as JPG or PNG.`);

async function decodePhoto(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw unreadablePhoto(file);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// iPhone photos come as HEIC, which the browser cannot open: the studio server converts them to
// JPEG first. Windows often reports no type for them, so the extension counts too.
const HEIC_NAME = /\.(heic|heif)$/i;
const isHeic = (file) => ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'].includes(file.type) || HEIC_NAME.test(file.name);
async function convertHeic(file) {
  const body = new FormData();
  body.append('photo', file);
  let response;
  try {
    response = await fetch('/api/convert-photo', { method: 'POST', body });
  } catch {
    throw new Error('Connection lost. Check the studio server and try again.');
  }
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || unreadablePhoto(file).message);
  return new File([await response.blob()], file.name.replace(HEIC_NAME, '.jpg'), { type: 'image/jpeg', lastModified: file.lastModified });
}

// A photo over the limit (a 48 MP phone shot, a camera JPEG) is scaled down here instead of refused:
// the longest side steps down until the JPEG fits. The renders never use more than 4096 px anyway.
async function shrinkPhoto(file) {
  const image = await decodePhoto(file);
  const canvas = document.createElement('canvas');
  for (const [side, quality] of [[4096, 0.9], [3072, 0.86], [2048, 0.82]]) {
    const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_PHOTO_BYTES) {
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
    }
  }
  throw new Error(`“${file.name}” is too large even scaled down. Choose a smaller image.`);
}

async function readPhoto(file) {
  if (isHeic(file)) file = await convertHeic(file);
  if (!PHOTO_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG, WebP or HEIC image.');
  if (file.size > MAX_PHOTO_BYTES) file = await shrinkPhoto(file);
  // Keep the accepted bytes for renders and recognition, even if the original file moves or changes.
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw unreadablePhoto(file);
  }
  const saved = new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
  const image = await decodePhoto(saved);
  return { file: saved, image, size: `${image.naturalWidth} × ${image.naturalHeight} px` };
}

async function imageForEdit(file, supportsWebp) {
  if (supportsWebp || file.type !== 'image/webp') return file;
  const image = await decodePhoto(file);
  const canvas = document.createElement('canvas');
  // Keep converted photos within the upload limit, including large phone images.
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  if (!jpeg || jpeg.size > MAX_PHOTO_BYTES) throw new Error(`Could not convert “${file.name}”. Try a JPEG or PNG instead.`);
  return new File([jpeg], `${file.name.replace(/\.webp$/i, '')}.jpg`, { type: 'image/jpeg' });
}

// The client's photos, in upload order. One of them is the preview photo (`photo`); the others
// (`references`) join it in the final, and travel with a preview as detail references.
let photos = [];
let mainIndex = 0;
const photoUrls = new Map();
const photoDetails = new Map();

function selectPhotos() {
  photo = photos[mainIndex];
  references = photos.filter((_, index) => index !== mainIndex);
  sourceUrl = photo ? photoUrls.get(photo) : undefined;
  byId('viewport').classList.toggle('has-photo', Boolean(photo));
  byId('viewport-empty').hidden = Boolean(photo);
  if (!photo) {
    // The stage starts empty: a photo has to be loaded.
    vehicle.removeAttribute('src');
    vehicle.alt = '';
    viewStamp.textContent = '';
    viewStamp.hidden = true;
    byId('fit').hidden = true;
  }
  const limit = MAX_CAR_PHOTOS;
  byId('photo-count').textContent = `${photos.length} / ${limit}`;
  // One photo shows its name and size on one line: the size never wraps, the name is cut to fit.
  const detail = byId('photo-detail');
  detail.classList.toggle('file-line', photos.length === 1);
  detail.title = photos.length === 1 ? photo.name : '';
  if (photos.length === 1) {
    const name = document.createElement('span');
    // Short enough to fit next to the size in the narrowest rail, so the cut stays in the middle.
    name.textContent = shortName(photo.name, 18);
    const size = document.createElement('span');
    size.textContent = `, ${photoDetails.get(photo).size}`;
    detail.replaceChildren(name, size);
  } else {
    detail.textContent = photos.length > 1 ? 'Pick the main view' : 'Photos of the same car.';
  }
  // Loading is the first step; once photos are in, replacing the set is a quiet link.
  byId('load-label').hidden = !photos.length;
  byId('add-photos').hidden = !photos.length || photos.length >= limit;
}

// Every photo is part of the final. With more than one, the studio picks the preview photo,
// and for Fill views the camera angle of each. Studio views send the photos as references only.
function selectedAngles() {
  return photos.length > 1 && !viewPlan()?.studio ? references : [];
}

// The optional make and model tools only make sense with a photo loaded, and the detect button
// only when the studio has a decision model configured.
const recognitionAvailable = () => engine.recognition || Boolean(foundryLab() && engine.labRecognition);
function updateVehicleTools() {
  // The card sums the car up; its fields open with Edit, or stay open while the car still needs an
  // answer: no name yet, a mixed photo set, a detection running or one that failed. The body style
  // and the make and model can be set before any photo.
  const named = Boolean(vehicleName.value.trim());
  // Fields stay open while the car still needs an answer (a photo without a name); otherwise they
  // follow the studio's toggle, including before any photo.
  const collapsed = !vehicleExpanded && !photosMismatch && !detectingVehicle && (!photo || named);
  byId('vehicle-tools').hidden = collapsed;
  const edit = byId('vehicle-edit');
  // The card is always editable: before a photo it is the way to set the car by hand.
  edit.hidden = photosMismatch || detectingVehicle;
  const label = collapsed ? 'Edit the car' : 'Done editing';
  edit.setAttribute('aria-label', label);
  edit.title = label;
  edit.setAttribute('aria-expanded', String(!collapsed));
  // The card states (folded, named, editable) drive its layout and the pencil or check icon.
  const card = document.querySelector('.vehicle-card');
  card.classList.toggle('folded', collapsed);
  card.classList.toggle('named', named);
  card.classList.toggle('editable', !edit.hidden);
  byId('vehicle-name-field').hidden = false;
  const canDetect = recognitionAvailable();
  byId('detect-vehicle').hidden = !canDetect;
  byId('vehicle-detect').hidden = !photo || (!canDetect && !photosMismatch);
  if (!photo) byId('vehicle-suggestions').hidden = true;
}

// One tile per photo: picking a tile makes it the main (preview) photo; each tile also carries its
// camera angle (Fill views) and a remove button. An add tile closes the grid.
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
      previewLayout({ show: true });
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
  // The empty grid shows one large Load photos tile; a filled grid ends with Add photo.
  const [add, spare] = photos.length ? [byId('add-photos'), byId('first-photo')] : [byId('first-photo'), byId('add-photos')];
  angleOptions.replaceChildren(...tiles, add);
  byId('rail').querySelector('.photo-links').before(spare);
  spare.hidden = true;
  byId('first-photo').hidden = photos.length > 0;
}

// Final layouts depend on how many photos the car has (views.js `finalModes`, default first):
// one photo → the photo itself, Fill views on request (best with more photos); two → the photos side by
// side, or Fill views; three → Fill views with the missing angle drawn, or the photos; four → the
// photos, or Studio views (every panel redrawn at a studio angle). A new photo count switches to
// its default and says so; the studio's pick then holds until the count changes again.
// Fill views (plan value `four`): each photo keeps the angle the studio assigns (guessed from its file name at
// first); views.js fills the remaining panels so no angle appears twice.
const angleChoice = new Map();
// The read state of each photo: `anglePending` while the decision model reads its angle, `angleRead`
// once an answer arrived with one, `angleUnread` when the read came back empty. A photo no read was
// sent for (no recognition, beyond MAX_DECISION_PHOTOS, or added after the name was typed) is in
// none of them, so it keeps the old guessed angle. Cleared with the choices when the set is replaced.
const anglePending = new Set();
const angleRead = new Set();
const angleUnread = new Set();
// Photos whose angle the studio set by hand; a detected angle never overrides them.
const angleTouched = new WeakSet();
// Files whose angle is not a guess: one being read, or one whose read came back empty.
const angleSent = (file) => anglePending.has(file) || angleUnread.has(file);
// A photo waiting for its read, or read without an angle, is not counted as any angle, so the rear
// warning and the plan stay honest until the studio knows which views it has.
const anglesPending = () => photos.some((file) => anglePending.has(file));
const anglesUnread = () => photos.some((file) => angleUnread.has(file) && !angleChoice.has(file));
// The picker states: a stored angle, "Reading" while the model reads it, or "Choose" after
// a read came back empty. Neither placeholder is a value the studio can pick back.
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
// The decision model reads each photo's camera angle along with the car. Its answers replace the
// missing angles, in the order the photos were sent. `sent` carries the index each photo has in
// `photos`, so a converted file in the request still lands on the stored photo the tiles use; the
// index is checked again because the set can change while the model reads. An answer with no angle
// leaves that photo unread, so its picker asks the studio to choose one instead of showing a guess.
function applyDetectedAngles(sent, angles) {
  const answers = Array.isArray(angles) ? angles : [];
  let changed = false;
  let set = false;
  sent.forEach(({ index, file }, position) => {
    if (anglePending.delete(file)) changed = true;
    if (photos[index] !== file) return;
    const angle = answers[position];
    // Each photo is read on its own, so the model can hand the same angle to two of them. A second
    // photo with an angle another one already holds stays unread and asks for a choice, instead of
    // silently breaking the four-view plan later.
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
// A read that failed leaves every photo it carried unread, never with a guess. A photo already read
// earlier, or picked by hand, keeps its angle.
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
const planMode = () => document.querySelector('input[name=plan]:checked')?.value || 'photos';
let planCount = 0;

function syncPlanModes() {
  // With no photo yet, show the choices a first photo will get (disabled through the fieldset).
  const modes = finalModes(Math.max(1, photos.length));
  for (const input of document.querySelectorAll('input[name=plan]')) {
    const offered = modes.includes(input.value);
    input.disabled = !offered;
    input.closest('label').hidden = !offered;
  }
  document.querySelector('.final-views input[value=photos] + span').textContent = photos.length === 1 ? 'This photo' : 'Your photos';
  if (photos.length !== planCount) {
    planCount = photos.length;
    if (modes.length) document.querySelector(`input[name=plan][value=${modes[0]}]`).checked = true;
  } else if (!modes.includes(planMode()) && modes.length) {
    document.querySelector(`input[name=plan][value=${modes[0]}]`).checked = true;
  }
}

function viewPlan() {
  const mode = planMode();
  if (!finalModes(photos.length).includes(mode)) return null;
  if (mode === 'studio') return studioViewPlan();
  if (mode === 'four') {
    const files = [photo, ...references];
    // Guess only the photos no read was sent for; a photo being read, or read empty, stays without
    // an angle so buildViewPlan does not invent one for it.
    assignDefaultAngles(files, angleChoice, angleSent);
    return buildViewPlan(files, angleChoice, false);
  }
  return null;
}

// Which angles this render will show: the four-view panels when there is a plan, otherwise the angle
// assigned to each photo. The studio then knows whether any view can show the rear bumper's face,
// and the server drops the rear-only parts when none can. A photo without an angle is not counted as
// any angle, and an incomplete set reports null (unknown) instead of a guess.
const REAR_ANGLES = new Set(['rear', 'rear34']);
function shownAngles(plan) {
  if (plan?.panels?.length) return plan.panels.map(({ angle }) => angle?.id).filter(Boolean);
  const files = [photo, ...references].filter(Boolean);
  if (!files.length) return null;
  assignDefaultAngles(files, angleChoice, angleSent);
  const chosen = files.map((file) => angleChoice.get(file)).filter(Boolean);
  return chosen.length === files.length ? chosen : null;
}

// What the source sheet contains: null cells stay empty for the model to fill. A single photo
// needs no sheet; it keeps its own proportions. Studio views have no sheet: the photos go as
// references and every panel is drawn.
function sourcePanels(plan = viewPlan()) {
  if (!photos.length) return null;
  if (plan?.error || plan?.studio) return null;
  if (plan) return plan.panels;
  if (photos.length < 2) return null;
  return [photo, ...references].map((file) => ({ file }));
}

function showSourcePanels(panels) {
  const columns = Math.max(2, layoutColumns(panels.length));
  sourceViews.dataset.rows = Math.ceil(panels.length / columns);
  sourceViews.style.setProperty('--source-columns', columns * 2);
  sourceViews.classList.toggle('three-photos', panels.length === 3);
  sourceViews.replaceChildren(...panels.map(({ angle, file }, index) => {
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
      // Static copy: the camera angle comes from the caption, not image pixels sent to the model.
      const placeholder = document.createElement('div');
      placeholder.className = 'source-placeholder';
      placeholder.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-sparkle"/></svg><span>To be generated</span>';
      card.append(placeholder);
    }
    return card;
  }));
}

// The help under the layout says what the final will be; the notice under it warns about drawn
// angles, louder when the choice is not recommended.
function renderPanelPlan() {
  syncPlanModes();
  const mode = planMode();
  const count = photos.length;
  const plan = viewPlan();
  const four = mode === 'four' && Boolean(plan);
  angleOptions.classList.toggle('four', four);
  // Every photo gets its assigned angle before the selects show it; otherwise each select read
  // Front 3/4 until it was changed by hand, while the studio already assumed other angles. A photo
  // the model is reading, or read without an angle, keeps no guess and shows its own placeholder.
  assignDefaultAngles([photo, ...references].filter(Boolean), angleChoice, angleSent);
  for (const select of angleOptions.querySelectorAll('select')) {
    const file = photos[Number(select.dataset.file)];
    // The angle decides whether a view can show the rear bumper, so it stays editable in every
    // final mode, not only in Fill views.
    select.hidden = false;
    if (file) syncAngleSelect(select, file);
  }
  // One short line says what the final is; the highlighted notice appears only for a choice that is
  // generated by AI (Fill views, Studio views) or a plan that cannot work.
  const drawn = plan?.panels?.filter(({ kind }) => kind === 'generate').map(({ angle }) => angle.label) ?? [];
  // No help line: Your photos says it all, and Fill views and Studio views each carry one notice
  // that names what the AI generates.
  byId('views-help').textContent = '';
  const listed = drawn.length > 1 ? `${drawn.slice(0, -1).join(', ')} and ${drawn.at(-1)}` : drawn[0];
  const fillNotice = `${listed} ${drawn.length > 1 ? 'are' : 'is'} generated by AI.${count === 1 ? ' Best with two or more photos.' : ''}`;
  const summary = byId('panel-plan');
  const notice = plan?.error ? ['error', plan.error]
    : mode === 'four' && drawn.length ? ['warn', fillNotice]
      : mode === 'studio' ? ['warn', 'All four views are generated by AI.']
        : null;
  summary.hidden = !notice;
  summary.textContent = notice?.[1] ?? '';
  summary.className = `plan-summary ${notice?.[0] ?? ''}`;
}

// Draw a source tile while the uploaded photo is decoded. The original still accompanies the sheet.
function prepareSourceTile(image) {
  const { naturalWidth, naturalHeight } = image;
  const scale = Math.min(1, FINAL_FRAME.width / 2 / naturalWidth, FINAL_FRAME.height / 2 / naturalHeight);
  const tile = document.createElement('canvas');
  tile.width = Math.max(1, Math.round(naturalWidth * scale));
  tile.height = Math.max(1, Math.round(naturalHeight * scale));
  tile.getContext('2d').drawImage(image, 0, 0, tile.width, tile.height);
  return tile;
}

// Reuse the tiles for previews and finals rather than decoding full photos for every sheet.
async function createSourceLayout(panels) {
  const { width, height, background } = FINAL_FRAME;
  const gap = 4;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const cells = layoutCells(panels.length, width, height, gap);
  for (const [index, { file }] of panels.entries()) {
    const { x, y, w: cellWidth, h: cellHeight } = cells[index];
    // An empty panel stays plain studio gray for the model to fill.
    if (!file) continue;
    const { tile, width, height } = photoDetails.get(file);
    const scale = Math.min(cellWidth / width, cellHeight / height);
    const w = width * scale;
    const h = height * scale;
    ctx.drawImage(tile, x + (cellWidth - w) / 2, y + (cellHeight - h) / 2, w, h);
  }
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
  if (!jpeg || jpeg.size > MAX_PHOTO_BYTES) throw new Error('Could not prepare this photo layout. Try smaller photos.');
  return new File([jpeg], 'source-layout.jpg', { type: 'image/jpeg' });
}

// A change to the photo set redraws the tiles and the sheet. Renders stay viewable (labeled as made
// from other photos) unless a whole new set replaced the car.
// A new main photo shows that photo (Original): a render on screen would belong to the previous one,
// and stays one click away in its tab.
function photosChanged({ reset = false, showSheet = false, mainChanged = false } = {}) {
  // The bumpers belong to the photo set: a plate answer from the previous set must not describe
  // this one. The check runs again as part of the add/remove flow and fills it back in.
  platesSeen = roofSeen = tintSeen = null;
  selectPhotos();
  updateReferenceList();
  if (reset) clearRenders();
  else if (mainChanged && sourceUrl) showView('original');
  else refreshView();
  previewLayout({ show: showSheet });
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
  photosChanged({ mainChanged });
  if (photos.length > 1 && recognitionAvailable()) void detectVehicle({ checkPhotos: true });
  else {
    photosMismatch = false;
    byId('photo-error').textContent = '';
    updateControls();
  }
}

async function loadPhotos(event) {
  const input = event.currentTarget;
  const files = Array.from(input.files);
  if (!files.length) return;
  input.value = '';
  const replaced = input !== byId('more-photos');
  byId('photo-error').textContent = '';
  loadingPhoto = true;
  updateControls();
  let loaded = false;
  try {
    // Load photos replaces the set; Add photo appends to it.
    const adding = !replaced;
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
      photoUrls.clear();
      photoDetails.clear();
      angleChoice.clear();
      anglePending.clear();
      angleRead.clear();
      angleUnread.clear();
      photos = newPhotos;
      mainIndex = 0;
      // A name and body filled by detection belong to the replaced photo, not to the new one.
      byId('vehicle-help').textContent = '';
      byId('vehicle-suggestions').hidden = true;
      byId('vehicle-models').replaceChildren();
      if (vehicleDetected) vehicleName.value = '';
      vehicleDetected = false;
      // A body style picked before the first photo is the studio's own answer and stays.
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
    // A new set is a new car: its renders go, then the old photos are released.
    photosChanged({ reset: replaced, showSheet: true });
    replacedUrls.forEach(release);
    loaded = true;
  } catch (error) {
    byId('photo-error').textContent = error.message;
  } finally {
    loadingPhoto = false;
    updateControls();
  }
  // A new car is recognized as soon as its photo lands, when the studio has not typed a name.
  // Adding a photo keeps the identity but checks that the set still shows one car.
  if (!loaded || !recognitionAvailable() || !photo) return;
  if (!replaced) {
    void detectVehicle({ checkPhotos: true });
  } else if (!vehicleName.value.trim()) {
    // The full read also answers the plate question for a single photo.
    void detectVehicle();
  } else {
    // The photo check is what decides the plate paragraph, so it runs for one photo too.
    void detectVehicle({ checkPhotos: true });
  }
}

photoInput.addEventListener('change', loadPhotos);
byId('more-photos').addEventListener('change', loadPhotos);
// Show the source sheet as soon as the photos or the final mode change, so the studio can judge
// the layout before paying for a final.
// layoutRequest tracks the latest photo state, so only the newest sheet is kept. renderStarts
// tracks renders: a sheet that finishes after a render began is kept but not shown.
let layoutRequest = 0;
let renderStarts = 0;
// The new sheet takes the screen only when asked (photos added, final layout changed) and no render
// exists yet; switching the main photo keeps the view the studio is on.
async function previewLayout({ show = false } = {}) {
  const request = ++layoutRequest;
  const rendersBefore = renderStarts;
  const layoutError = byId('layout-error');
  layoutError.textContent = '';
  // A final keeps its own source sheet for Compare; the Source views sheet on screen stays until
  // the new one is ready, so the card keeps its size while the sheet is redrawn.
  renderPanelPlan();
  updateControls();
  const panels = sourcePanels();
  showSourcePanels(panels ?? []);
  if (!panels) {
    clearRenders(['sources']);
    return;
  }
  try {
    const layout = await createSourceLayout(panels);
    if (request !== layoutRequest) return;
    const previous = resultUrls.get('sources');
    resultUrls.set('sources', URL.createObjectURL(layout));
    release(previous);
    const hasRender = resultUrls.has('preview') || resultUrls.has('sheet');
    if (show && rendersBefore === renderStarts && !rendering && !hasRender) showView('sources');
    else showView(currentView);
  } catch (error) {
    if (request === layoutRequest) layoutError.textContent = error.message;
  }
}
for (const input of document.querySelectorAll('input[name=plan]')) input.addEventListener('change', () => previewLayout({ show: true }));

// Vehicle identity: body style and optional make and model, sent with every render.
// The empty choice is intentional: without one, the model reads the style from the photos.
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

// Vehicle recognition: the decision model reads the preview photo and answers the make, model family and body
// style. A confident answer lands in the editable fields; an ambiguous one becomes buttons, so the
// studio never gets a wrong car filled in for them.
async function detectVehicle({ checkPhotos = false } = {}) {
  if (!photo || !recognitionAvailable()) return;
  if (detectingVehicle) {
    if (checkPhotos) photoCheckPending = true;
    return;
  }
  const target = photo;
  const bodyTouchedBefore = bodyTouched;
  // A name typed while the model reads belongs to the studio, not to the answer; and a photo-check
  // verdict from a set that has been replaced since must never set the mismatch warning.
  const nameBefore = vehicleName.value.trim();
  const setBefore = photoKey('preview');
  const button = byId('detect-vehicle');
  const help = byId('vehicle-help');
  const suggestions = byId('vehicle-suggestions');
  const rendersBefore = renderStarts;
  const lab = foundryLab();
  const model = lab?.querySelector('#lab-decision-model').value;
  const local = engine.mode === 'local';
  const endpoint = local ? '/api/local/identify-vehicle' : lab ? '/api/dev/identify-vehicle' : '/api/identify-vehicle';
  // Recognition sends the main photo first, then the others as loaded, and the angle answers come
  // back in that order, not in tile order. Build it from `photos` so every answer maps back to the
  // stored photo by its index instead of to whatever file the request carried.
  const order = [mainIndex, ...photos.map((_, index) => index).filter((index) => index !== mainIndex)].slice(0, MAX_DECISION_PHOTOS);
  const sent = order.map((index) => ({ index, file: photos[index] }));
  // Everything from here on runs inside the try: a throw while marking the photos pending or
  // redrawing the controls must never leave `detectingVehicle` true or a photo stuck on Reading,
  // so the catch releases the photos and the finally always runs.
  detectingVehicle = true;
  try {
    button.textContent = checkPhotos ? 'Checking photos…' : 'Reading the car…';
    suggestions.hidden = true;
    if (!checkPhotos) {
      help.classList.remove('error');
      help.textContent = model ? `Reading the car with ${model}…` : 'Reading the car…';
    }
    // Every photo the model reads says "Reading" unless its angle was read before or picked by
    // hand. A filename guess is dropped here: the read decides, and only an empty answer leaves the
    // photo unread (asking for a choice) instead of guessed again.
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
    if (local && response.status === 503) void engineMode.refreshLocal();
    else if (!local && [401, 403].includes(response.status)) void engineMode.refreshFoundry();
    if (!response.ok || !result) throw new Error(result?.error || 'The car could not be recognized.');
    applyDetectedAngles(sent, result.angles);
    // A quiet photo check only updates the warning; it never touches the identity fields. A set
    // replaced while the check ran is not this answer's set, so it keeps its own state.
    if (checkPhotos) {
      if (setBefore !== photoKey('preview')) return;
      photosMismatch = sameModelVerdict(result?.sameModel);
      platesSeen = typeof result?.plates === 'string' ? result.plates : null;
      roofSeen = typeof result?.roof === 'string' ? result.roof : null;
      tintSeen = typeof result?.tint === 'string' ? result.tint : null;
      if (photosMismatch) {
        suggestions.hidden = true;
        help.classList.add('error');
        help.textContent = 'Different car models in the photo set. Fix the set, or keep the photos if they show the same car.';
      } else if (help.classList.contains('error')) {
        help.classList.remove('error');
        help.textContent = '';
      }
      return;
    }
    // The studio can switch photos or start a render while the model reads; a late answer must
    // never land on the new photo or wipe a render that already began.
    if (target !== photo) {
      help.textContent = 'The photo changed. Use Detect from photo to read the new one.';
      return;
    }
    if (renderStarts !== rendersBefore) {
      help.textContent = '';
      return;
    }
    if (typeof result?.vehicle !== 'string' || !result.vehicle) throw new Error('The car could not be recognized.');
    const confidence = Number.isFinite(result.confidence) ? result.confidence : 0;
    // The body style is its own answer, so a replaced photo updates the type even when the model
    // family is ambiguous. A body the studio picked during recognition is left alone.
    if (result.body && !bodyTouchedBefore && !bodyTouched) {
      bodyStyle.value = result.body;
      updateProfileArt();
    }
    showModelOptions(result);
    photosMismatch = sameModelVerdict(result.sameModel);
    if (typeof result.plates === 'string') platesSeen = result.plates;
    if (typeof result.roof === 'string') roofSeen = result.roof;
    if (typeof result.tint === 'string') tintSeen = result.tint;
    const rival = Array.isArray(result.alternatives) && result.alternatives.length ? Number(result.alternatives[0].probability) || 0 : 0;
    const mismatchNote = 'Different car models in the photo set. Fix the set, or keep the photos if they show the same car.';
    if (confidence < 0.6 || confidence - rival < 0.15) {
      // Close call: offer the candidates instead of filling a guess.
      vehicleDetected = false;
      vehicleExpanded = true;
      if (photosMismatch) {
        suggestions.hidden = true;
        help.classList.add('error');
        help.textContent = mismatchNote;
      } else {
        help.classList.remove('error');
        help.textContent = 'The model match is uncertain. Pick the closest one:';
        showVehicleSuggestions(result);
        askForModel(result);
      }
    } else {
      // Only fill the field when the studio has not typed in it during the read.
      if (vehicleName.value.trim() === nameBefore) vehicleName.value = result.vehicle.slice(0, MAX_VEHICLE_NAME);
      vehicleDetected = true;
      // A confident answer folds the fields into the card; a make without its model keeps them open.
      vehicleExpanded = photosMismatch || !result.model;
      refreshView();
      if (photosMismatch) {
        help.classList.add('error');
        help.textContent = mismatchNote;
      } else {
        help.classList.remove('error');
        const percent = Math.round(confidence * 100);
        // Name what was read and how sure it was, and where to fix it: the field searches the catalog.
        help.textContent = result.model
          ? `Detected ${result.vehicle} (${percent}% sure). Not right? Search another model in the field above.`
          : `Detected the make, ${result.make} (${percent}% sure), but not the model. Pick it in the field above.`;
        if (!result.model) askForModel(result, { makeOnly: true });
      }
    }
  } catch (error) {
    // No angle came back: the affected photos ask the studio to choose one instead of showing a guess.
    releaseDetectedAngles(sent);
    if (checkPhotos) return;
    vehicleExpanded = true;
    suggestions.hidden = true;
    help.classList.add('error');
    help.textContent = error instanceof TypeError ? 'Connection lost. Check the studio server and try again.' : error.message;
  } finally {
    detectingVehicle = false;
    button.textContent = 'Detect from photo';
    updateControls();
    if (photoCheckPending) {
      photoCheckPending = false;
      if (photos.length > 1 && recognitionAvailable()) void detectVehicle({ checkPhotos: true });
    }
  }
}

// The detected make's model families become a native suggestion list, so a wrong model is one
// pick away instead of typing the catalog name from memory.
function showModelOptions(result) {
  const list = byId('vehicle-models');
  const options = Array.isArray(result.options) ? result.options : [];
  list.replaceChildren(...options.map((label) => {
    const option = document.createElement('option');
    option.value = `${result.make} ${label}`;
    return option;
  }));
  if (document.activeElement === vehicleName) openModelList();
}

// Make and model suggestions in a styled list under the field (a native datalist popup cannot follow
// the site's design), searching the whole FIPE catalog, so a wrong detection is easy to replace:
// the detected make's models come first, then every make that matches the text; once the text
// starts with a make ("Toyota " or a picked make), the list shows that make's model families.
// Arrows, Enter and Escape work as in a native combobox.
const modelList = byId('vehicle-options');
let modelActive = -1;
let catalogMakeList = null;
let catalogMakesLoading = false;
const catalogModels = new Map();
const reopenModelList = () => { if (document.activeElement === vehicleName) openModelList(); };
function loadCatalogMakes() {
  if (catalogMakeList || catalogMakesLoading) return;
  catalogMakesLoading = true;
  fetch('/api/vehicle-makes')
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => { catalogMakeList = Array.isArray(body?.makes) ? body.makes : []; })
    .catch(() => { catalogMakeList = []; })
    .finally(() => { catalogMakesLoading = false; reopenModelList(); });
}
function loadCatalogModels(make) {
  if (catalogModels.has(make)) return;
  catalogModels.set(make, null);
  fetch(`/api/vehicle-models?make=${encodeURIComponent(make)}`)
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => { catalogModels.set(make, Array.isArray(body?.models) ? body.models.map((model) => `${body.make} ${model}`) : []); })
    .catch(() => { catalogModels.set(make, []); })
    .finally(reopenModelList);
}
// The make the text starts with, the longest name first ("Land Rover" before a shorter match).
function typedMake(query) {
  return (catalogMakeList ?? [])
    .filter((make) => query === make.toLowerCase() || query.startsWith(`${make.toLowerCase()} `))
    .sort((a, b) => b.length - a.length)[0];
}
function modelChoices(query) {
  const make = typedMake(query);
  if (make) {
    loadCatalogModels(make);
    const models = catalogModels.get(make) ?? [];
    // The make alone, or a field that already holds one of its models, shows the whole family list.
    const whole = query === make.toLowerCase() || models.some((model) => model.toLowerCase() === query);
    return (whole ? models : models.filter((model) => model.toLowerCase().includes(query))).map((label) => ({ label }));
  }
  const detected = [...byId('vehicle-models').options].map(({ value }) => value).filter((value) => value.toLowerCase().includes(query));
  const makes = (catalogMakeList ?? []).filter((name) => name.toLowerCase().includes(query));
  return [...detected.map((label) => ({ label })), ...makes.map((label) => ({ label, make: true }))];
}
function closeModelList() {
  modelList.hidden = true;
  modelActive = -1;
  vehicleName.setAttribute('aria-expanded', 'false');
  vehicleName.removeAttribute('aria-activedescendant');
}
function openModelList() {
  loadCatalogMakes();
  const matches = modelChoices(vehicleName.value.trim().toLowerCase());
  if (!matches.length || vehicleName.disabled) {
    closeModelList();
    return;
  }
  modelList.replaceChildren(...matches.slice(0, 60).map(({ label, make }, index) => {
    const item = document.createElement('li');
    item.id = `vehicle-option-${index}`;
    item.setAttribute('role', 'option');
    item.dataset.value = label;
    if (make) {
      // A make opens its models instead of filling the field.
      item.dataset.make = '';
      item.className = 'make';
      item.innerHTML = '<span></span><svg class="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg>';
      item.querySelector('span').textContent = label;
    } else item.textContent = label;
    item.setAttribute('aria-selected', String(label === vehicleName.value));
    item.addEventListener('mousedown', (event) => event.preventDefault());
    item.addEventListener('click', () => chooseModel(item));
    return item;
  }));
  modelActive = -1;
  modelList.hidden = false;
  vehicleName.setAttribute('aria-expanded', 'true');
}
function highlightModel(index) {
  const items = [...modelList.children];
  if (!items.length) return;
  modelActive = (index + items.length) % items.length;
  items.forEach((item, i) => item.classList.toggle('active', i === modelActive));
  vehicleName.setAttribute('aria-activedescendant', items[modelActive].id);
  items[modelActive].scrollIntoView({ block: 'nearest' });
}
function chooseModel(item) {
  if (item.dataset.make !== undefined) {
    vehicleName.value = `${item.dataset.value} `;
    vehicleName.focus();
    openModelList();
    return;
  }
  vehicleName.value = item.dataset.value;
  closeModelList();
  vehicleName.dispatchEvent(new Event('change'));
}
vehicleName.addEventListener('focus', openModelList);
vehicleName.addEventListener('input', openModelList);
vehicleName.addEventListener('blur', closeModelList);
vehicleName.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (modelList.hidden) openModelList();
    highlightModel(modelActive + (event.key === 'ArrowDown' ? 1 : -1));
  } else if (event.key === 'Enter' && !modelList.hidden && modelActive >= 0) {
    event.preventDefault();
    chooseModel(modelList.children[modelActive]);
  } else if (event.key === 'Escape' && !modelList.hidden) {
    event.preventDefault();
    closeModelList();
  }
});

// The decision model's candidates for an ambiguous photo: its answer first, then the runners-up, with their odds.
function vehicleCandidates(result) {
  const options = [{ label: result.vehicle, probability: result.confidence }];
  for (const alternative of Array.isArray(result.alternatives) ? result.alternatives : []) {
    if (!alternative || typeof alternative.label !== 'string') continue;
    options.push({
      label: result.model ? `${result.make} ${alternative.label}` : alternative.label,
      probability: alternative.probability
    });
  }
  return options;
}

function pickVehicle(label) {
  vehicleName.value = label.slice(0, MAX_VEHICLE_NAME);
  vehicleDetected = true;
  vehicleExpanded = false;
  byId('vehicle-suggestions').hidden = true;
  const help = byId('vehicle-help');
  help.classList.remove('error');
  help.textContent = '';
  refreshView();
  updateControls();
}

// The candidates also stay under the field as one-click buttons once the popup is closed.
function showVehicleSuggestions(result) {
  const box = byId('vehicle-suggestions');
  box.replaceChildren(...vehicleCandidates(result).map(({ label, probability }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button secondary';
    button.textContent = `${label} (${Math.round((Number(probability) || 0) * 100)}%)`;
    button.addEventListener('click', () => pickVehicle(label));
    return button;
  }));
  box.hidden = false;
}

// When the decision model does not get the car on the first try (a close call between models, or
// the make without a model), a popup recommends choosing the model and lists what it hesitated between.
const modelDialog = byId('model-dialog');
function askForModel(result, { makeOnly = false } = {}) {
  const choices = makeOnly
    ? (Array.isArray(result.options) ? result.options : []).slice(0, 8).map((label) => ({ label: `${result.make} ${label}` }))
    : vehicleCandidates(result);
  if (!choices.length) return;
  byId('model-dialog-text').textContent = makeOnly
    ? `Recognized the make (${result.make}) but not the model. Choosing it is recommended: the make and model keep the car's shape in every render, especially in drawn angles.`
    : 'Not sure which model this is. Choosing it is recommended: the make and model keep the car\'s shape in every render, especially in drawn angles.';
  byId('model-dialog-choices').replaceChildren(...choices.map(({ label, probability }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'model-choice';
    const name = document.createElement('span');
    name.textContent = label;
    button.append(name);
    if (Number.isFinite(Number(probability))) {
      const percent = Math.round(Number(probability) * 100);
      const odds = document.createElement('small');
      odds.textContent = `${percent}%`;
      const bar = document.createElement('i');
      bar.style.setProperty('--odds', `${percent}%`);
      button.append(odds, bar);
    }
    button.addEventListener('click', () => {
      pickVehicle(label);
      modelDialog.close();
    });
    return button;
  }));
  if (!modelDialog.open) modelDialog.showModal();
}
byId('model-dialog-type').addEventListener('click', () => {
  modelDialog.close();
  byId('vehicle-panel').open = true;
  vehicleExpanded = true;
  updateControls();
  vehicleName.focus();
});
byId('model-dialog-skip').addEventListener('click', () => modelDialog.close());

byId('detect-vehicle').addEventListener('click', () => void detectVehicle());
build.addEventListener('model-lab-change', () => updateControls());
byId('scene-original').addEventListener('change', () => updateControls());
// The check is a suggestion like the rest of the detection: the studio can overrule it for this set.
byId('keep-photos').addEventListener('click', () => {
  photosOverride = true;
  photosMismatch = false;
  const help = byId('vehicle-help');
  help.classList.remove('error');
  help.textContent = '';
  updateControls();
});
// Typing a name closes the suggestion list; the detected flag stays so a new photo clears it.
vehicleName.addEventListener('input', () => {
  byId('vehicle-suggestions').hidden = true;
  // The card repeats the name while it is being typed, not only after the field loses focus.
  updateVehicleSummary();
  updateVehicleTools();
});
// Edit opens the fields under the card; Done folds them back once the car has a name.
byId('vehicle-edit').addEventListener('click', () => {
  // No focus move: focusing the name field would open its model list.
  vehicleExpanded = byId('vehicle-tools').hidden;
  updateControls();
});
// The whole card is a large target for the same toggle; the pencil button stays the labeled control.
document.querySelector('.vehicle-card').addEventListener('click', (event) => {
  const edit = byId('vehicle-edit');
  if (edit.hidden || edit.contains(event.target)) return;
  edit.click();
});

options.addEventListener('change', () => {
  recordHistory();
  // Renders stay on screen after a part change; the stamp says when one shows an earlier build.
  refreshView();
  updateControls();
});

// Undo and redo step through part changes (radios and toggles), not photos or vehicle fields.
const partsState = () => [...options.querySelectorAll('input:checked')].map(({ name, value }) => `${name}=${value}`);
const buildHistory = [partsState()];
let historyIndex = 0;
// Restoring a snapshot rewrites the inputs; that is not a new step to record, and the body-style
// filter must run again before the state is read, or an undo can restore an option the current
// body style does not take (a Ducktail on an SUV), which the server then refuses.
let restoring = false;
function restoreBuild(apply) {
  restoring = true;
  try {
    apply();
    lockProductParts();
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
  byId('undo').disabled = Boolean(rendering) || historyIndex === 0;
  byId('redo').disabled = Boolean(rendering) || historyIndex >= buildHistory.length - 1;
}
function stepHistory(step) {
  const index = historyIndex + step;
  if (rendering || index < 0 || index >= buildHistory.length) return;
  historyIndex = index;
  const checked = new Set(buildHistory[index]);
  restoreBuild(() => {
    for (const input of options.querySelectorAll('input[type=radio], input[type=checkbox]')) input.checked = checked.has(`${input.name}=${input.value}`);
  });
}
byId('undo').addEventListener('click', () => stepHistory(-1));
byId('redo').addEventListener('click', () => stepHistory(1));
document.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.target.matches('input[type=text], select')) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  event.preventDefault();
  stepHistory(key === 'y' || event.shiftKey ? 1 : -1);
});

// Render history can put a saved build back in the studio. It sets the same inputs a click sets and
// fires one change, so it lands as a single undoable step and the summary follows.
document.addEventListener('history-apply-build', (event) => {
  const parts = event.detail?.parts;
  if (!parts || rendering) return;
  let applied = true;
  restoreBuild(() => {
    for (const category of categories) {
      const key = parts[category.id];
      if (key === undefined) continue;
      // A record made with a client product stores `value#part:name:size:time`; the image cannot be
      // restored, so the suffix is dropped and the category keeps its plain option.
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
  event.detail.applied = applied;
});

// Present shows the image alone, full screen; the corner button keeps the viewport tools.
const viewport = byId('viewport');
async function fullScreen(presenting) {
  viewport.classList.toggle('presenting', presenting);
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await viewport.requestFullscreen();
  } catch {
    viewport.classList.remove('presenting');
  }
}
byId('present').addEventListener('click', () => fullScreen(true));
byId('fullscreen').addEventListener('click', () => fullScreen(false));
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) viewport.classList.remove('presenting');
});
// Fit shows the whole image; Fill crops it to the frame.
byId('fit').addEventListener('click', (event) => {
  const fill = viewport.classList.toggle('fill');
  event.currentTarget.textContent = fill ? 'Fill' : 'Fit';
  event.currentTarget.setAttribute('aria-pressed', String(fill));
});

for (const button of viewButtons) button.addEventListener('click', () => showView(button.dataset.view));

function trackRenderProgress(id, local) {
  const panel = byId('render-progress');
  const status = byId('render-progress-message');
  const position = byId('render-progress-step');
  const elapsed = byId('render-elapsed');
  const bar = byId('render-progress-bar');
  const started = performance.now();
  const controller = new AbortController();

  function show(message, step, steps) {
    if (status.textContent !== message) status.textContent = message;
    const determinate = local && Number.isFinite(step) && Number.isFinite(steps) && steps > 0 && step >= 0 && step <= steps;
    position.hidden = !determinate;
    if (determinate) {
      position.textContent = `Step ${step} of ${steps}`;
      bar.max = steps;
      bar.value = step;
      bar.setAttribute('aria-valuetext', position.textContent);
    } else {
      bar.removeAttribute('value');
      bar.removeAttribute('max');
      bar.removeAttribute('aria-valuetext');
    }
  }

  panel.hidden = false;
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
      // The server can only report progress once it has received the render request.
      if (!response.ok) return;
      const progress = await response.json();
      if (!controller.signal.aborted && typeof progress?.message === 'string') show(progress.message, progress.step, progress.steps);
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
      show('');
      elapsed.textContent = '';
    }
  };
}

// The render check runs by itself after every render. The decision model compares the image with
// the build and the studio writes what it found in the rail. The correction is a choice, not an
// automatic second render: it costs another image call, and a wrong check must not replace a good
// render on its own. One correction per render; the corrected image is not checked again.
let fixesFromCheck = [];
let autoFixOnce = false;
// The defects of the render on screen, waiting for the client's correction.
let checkFixes = [];
let checkOutput = 'preview';
// The image the check runs on, set by the render that just finished.
let checked = null;
// What the check found, written for the client in the rail under the car details.
const FAULT_SENTENCES = {
  missing: 'is missing',
  wrong_option: 'is the wrong option',
  wrong_place: 'sits in the wrong place',
  wrong_finish: 'has the wrong color or finish',
  wrong_shape: 'has the wrong shape or size'
};
const BEYOND_SENTENCES = {
  body: 'A body panel or the paint changed without the build asking.',
  lamp: 'A lamp or light changed without the build asking.',
  badge: 'A badge or lettering changed without the build asking.',
  glass: 'The glass or windows changed without the build asking.',
  trim: 'A trim piece or grille changed without the build asking.',
  wheel: 'A wheel or tire changed without the build asking.',
  plate: 'A plate or lettering appeared without the build asking.',
  background: 'The studio floor or background changed.'
};
const CHECK_NOTES = {
  parts: (build) => `The render does not match the build (${build}): a requested change is missing or a part looks different.`,
  extra: () => 'A detail the build did not ask for changed: a body panel, lamp, badge, glass, trim or wheel.',
  plate: () => platesSeen && platesSeen !== 'none'
    ? 'A plate appears that is not the black PITLANE plate the build expects.'
    : 'A plate or lettering appears where the photographs show none.',
  frame: () => 'The car is smaller, farther away, moved or cropped differently than in the photo.'
};
function setInspection(mode, count = 0) {
  const status = byId('check-status');
  const dot = byId('inspection-dot');
  if (!mode) {
    status.hidden = true;
    dot.hidden = true;
    return;
  }
  const states = {
    review: { text: `${count} to review`, cls: 'warn' },
    clear: { text: 'Clear', cls: 'ok' },
    corrected: { text: 'Corrected', cls: 'accent' },
    failed: { text: 'Not corrected', cls: 'error' }
  };
  const state = states[mode];
  status.textContent = state.text;
  status.className = `check-status ${state.cls}`;
  status.hidden = false;
  dot.className = `inspection-dot ${mode}`;
  dot.title = `Inspection: ${state.text}`;
  dot.hidden = false;
}
function showCheck(issues, detail) {
  const panel = byId('check-panel');
  const list = byId('check-list');
  const fix = byId('check-fix');
  const ignore = byId('check-ignore');
  const note = byId('check-note');
  const items = [];
  const described = new Set();
  // The follow-up names the part and how it is wrong; the generic note only fills the gaps.
  if (detail?.part?.label) {
    described.add('parts');
    items.push(`${detail.part.label} ${FAULT_SENTENCES[detail.part.fault] ?? 'does not match the build'}.`);
  }
  if (detail?.beyond && BEYOND_SENTENCES[detail.beyond]) {
    described.add('extra');
    described.add('plate');
    items.push(BEYOND_SENTENCES[detail.beyond]);
  }
  const build = buildText();
  for (const id of issues ?? []) {
    if (described.has(id)) continue;
    items.push((CHECK_NOTES[id] ?? ((name) => `The check found ${name}.`))(build));
  }
  list.replaceChildren(...items.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  const count = issues?.length ?? 0;
  if (count) {
    note.textContent = 'The render on screen has these points.';
    fix.hidden = false;
    ignore.hidden = false;
    setInspection('review', count);
  } else {
    note.textContent = 'No issues found in this render.';
    fix.hidden = true;
    ignore.hidden = true;
    setInspection('clear');
  }
  panel.hidden = false;
}
function resetCheck() {
  byId('check-panel').hidden = true;
  byId('check-list').replaceChildren();
  byId('check-note').textContent = '';
  byId('check-fix').hidden = true;
  byId('check-ignore').hidden = true;
  checkFixes = [];
  setInspection(null);
}
// A short, plain description of the build: the relay caps this text at 160 characters.
const buildText = () => {
  const changed = Object.entries(currentParts())
    .filter(([, value]) => value !== 'original')
    .map(([id, value]) => {
      const category = categories.find((entry) => entry.id === id);
      const option = category?.options.find((choice) => value.startsWith(choice.id));
      return `${category?.label ?? id} ${option?.label ?? value.replace(/#.*$/, '')}`;
    });
  return (changed.length ? changed.join(', ') : 'stock car, no parts changed').slice(0, 160);
};
// The changed categories alone, so the follow-up can name the part the build asked for.
const buildParts = () => Object.entries(currentParts())
  .filter(([, value]) => value !== 'original')
  .map(([id]) => ({ label: categories.find((entry) => entry.id === id)?.label ?? id }));
async function checkRender(blob, output) {
  if (!engine.recognition || autoFixOnce) return null;
  const request = new FormData();
  request.append('photo', new File([blob], 'render.png', { type: blob.type }));
  request.set('build', buildText());
  request.set('build-parts', JSON.stringify(buildParts()));
  // The plate rule comes from the photo check, not from a build option.
  if (platesSeen) request.set('plates', platesSeen);
  try {
    const response = await fetch('/api/verify-render', { method: 'POST', body: request });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) return null;
    if (!result.issues.length) {
      checkFixes = [];
      showCheck([]);
      return null;
    }
    // Keep the defects on the panel and let the client decide whether to spend another image call.
    checkFixes = result.issues;
    checkOutput = output;
    showCheck(result.issues, result.detail);
    return null;
  } catch {
    // A failed check is not a failed render: stay silent.
    return null;
  }
}

byId('check-fix').addEventListener('click', () => {
  if (!checkFixes.length || rendering) return;
  fixesFromCheck = [...checkFixes];
  autoFixOnce = true;
  byId('check-fix').hidden = true;
  byId('check-ignore').hidden = true;
  byId('check-note').textContent = 'Rendering the correction…';
  (checkOutput === 'sheet' ? byId('render-sheet') : renderButton).click();
});

// Ignoring keeps the render as it is; the next render starts a new check.
byId('check-ignore').addEventListener('click', () => {
  resetCheck();
});

build.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (renderButton.disabled) return;
  const output = event.submitter?.value || 'preview';
  if (output === 'sheet' && sheetButton.disabled) return;
  const local = engine.mode === 'local';
  const lab = foundryLab();
  const endpoint = local ? '/api/local/render' : lab ? '/api/dev/render' : '/api/render';
  // Each button reads its own picker, so the preview and the final can use different models.
  const model = lab?.querySelector(output === 'sheet' ? '#lab-model-final' : '#lab-model-preview').selectedOptions[0];
  const supportsWebp = model?.value ? model.dataset.family === 'gpt' : engine.acceptsWebp;
  const request = new FormData(build);
  if (model?.value) request.set('image-model', model.value);
  // The final carries its own quality picker; the preview is a sketch and always asks for the
  // lowest GPT quality, whatever the studio default is.
  if (lab && output === 'preview') request.set('image-quality', 'low');
  else {
    const quality = lab?.querySelector('#lab-quality-final');
    if (quality?.value && !quality.disabled) request.set('image-quality', quality.value);
  }
  // A part locked by the client's product is disabled, and FormData skips disabled inputs: send
  // every category's checked value explicitly.
  for (const category of categories) request.set(category.id, build.elements[category.id].value);
  request.set('output', output);
  request.set('body', bodyStyle.value);
  for (const [field, value] of [['plates', platesSeen], ['roof', roofSeen], ['tint-seen', tintSeen]]) {
    if (value) request.set(field, value);
  }
  request.set('vehicle', vehicleName.value);
  // A re-render after the check carries the defects it found; they are used once, and only the
  // automatic correction uses them. A fresh build from the studio starts a new check cycle.
  const applyingFixes = fixesFromCheck.length > 0;
  if (!applyingFixes) autoFixOnce = false;
  if (applyingFixes) request.set('fixes', fixesFromCheck.join(','));
  fixesFromCheck = [];
  const signature = buildSignature();
  const parts = currentParts();
  const madeFrom = { url: sourceUrl, key: photoKey(output) };
  rendering = output;
  // A new render from the studio clears the last check; the automatic correction keeps it.
  if (!applyingFixes) resetCheck();
  let message;
  let progress;
  let corrected = false;
  try {
    // `crypto.randomUUID` only exists on a secure origin; over http://<lan-ip> the render would
    // otherwise fail before it starts.
    const id = crypto.randomUUID?.() ?? `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    request.set('progress-id', id);
    progress = trackRenderProgress(id, local);
    generatingEffect.start();
    updateControls();
    // Keep original photo edits the main photo alone; the other photos only help as references.
    const plan = output === 'sheet' && !byId('scene-original').checked ? viewPlan() : null;
    if (plan?.error) throw new Error(plan.error);
    const shown = shownAngles(plan);
    if (shown) request.set('rear-visible', shown.some((id) => REAR_ANGLES.has(id)) ? 'on' : 'off');
    const panels = output === 'sheet' && !byId('scene-original').checked ? sourcePanels(plan) : null;
    const angles = panels ? selectedAngles() : [];
    const layout = panels ? await createSourceLayout(panels) : null;
    if (layout) request.set('layout', layout);
    for (const { kind, angle } of plan?.panels ?? []) if (angle) request.append('panel', `${kind}:${angle.id}`);
    if (plan?.studio) request.set('plan', 'studio');
    request.set('photo', await imageForEdit(photo, supportsWebp));
    for (const reference of references) {
      request.append(angles.includes(reference) ? 'angle' : 'reference', await imageForEdit(reference, supportsWebp));
    }
    const imageCount = (layout ? 1 : 0) + 1 + references.length;
    // Every assigned product goes last, in catalog order; the server bundles excess car references
    // into one detail sheet, so the composition, that sheet and the products must fit in one edit.
    // A WebP-capable cloud engine is the GPT family (as in supportsWebp); every other engine takes five.
    const sent = PRODUCT_PARTS.map(({ id }) => products.get(id)).filter(Boolean);
    const editLimit = !local && supportsWebp ? MAX_GPT_EDIT_IMAGES : MAX_EDIT_IMAGES;
    const room = editLimit - (layout ? 1 : 0) - 2;
    if (imageCount + sent.length > editLimit && sent.length > room) {
      throw new Error(`This engine takes ${editLimit} images per edit: with these car photos, use at most ${Math.max(0, room)} product photos.`);
    }
    for (const entry of sent) {
      request.append('product', await imageForEdit(entry.file, supportsWebp));
      request.append('product-part', entry.part);
    }
    // A source sheet still being drawn must not take the screen from this render.
    renderStarts += 1;
    const response = await fetch(endpoint, { method: 'POST', body: request });
    if (!response.ok) {
      if (local && response.status === 503) void engineMode.refreshLocal();
      else if (!local && [401, 403].includes(response.status)) void engineMode.refreshFoundry();
      const detail = await response.json().catch(() => null);
      throw new Error(detail?.error || 'The concept could not be rendered.');
    }
    progress.saving();
    const blob = await response.blob();
    // A proxy error page arrives as a 200 with an HTML body: never show it as a render or store it.
    if (!blob.type.startsWith('image/') || !blob.size) throw new Error('The studio received something other than an image. Try again.');
    corrected = applyingFixes;
    // The chosen parts travel with the render, so History can apply this exact build again. The
    // write is not awaited: the render is ready on screen, and a slow or full database must never
    // leave the studio stuck on "Saving render…".
    void saveRender(blob, response.headers, {
      output, vehicle: String(request.get('vehicle')).trim(), parts: { ...parts },
    }).catch(() => {
      byId('render-help').textContent = 'Could not save this render in history. Download it to keep a copy.';
    });
    const previous = resultUrls.get(output);
    // The preview this one replaces stays available as Previous preview.
    const previousSource = renderSources.get(output);
    if (previous && output === 'preview') {
      dropPreviousPreview();
      previousPreview = previous;
    }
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
    } else renderSources.set(output, madeFrom.url);
    if (output !== 'preview') release(previous);
    release(previousSource);
    // Show what was just rendered; Compare stays one click away for a preview.
    showView(output);
    lab?.dispatchEvent(new CustomEvent('image-run', { detail: { output, headers: response.headers }, bubbles: true }));
    // The image speaks for itself: no "final ready" line, and the check names nothing for the client.
    message = '';
    // The check runs on the image just shown, so the studio never sits on an unchecked render.
    checked = { blob, output };
  } catch (error) {
    message = error instanceof TypeError ? 'Connection lost. Check the studio server and try again.' : error.message;
  } finally {
    progress?.stop();
    generatingEffect.stop();
    rendering = null;
    if (applyingFixes) {
      if (corrected) {
        byId('check-note').textContent = 'Correction rendered.';
        setInspection('corrected');
      } else {
        byId('check-note').textContent = 'The correction could not be rendered.';
        byId('check-fix').hidden = false;
        byId('check-ignore').hidden = false;
        setInspection('failed');
      }
    }
    updateControls(message);
    if (checked) {
      const { blob, output: view } = checked;
      checked = null;
      void checkRender(blob, view);
    }
  }
});

// The theme toggle switches right away, before the status request below resolves.
const themeToggle = byId('theme-toggle');
function showTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeToggle.setAttribute('aria-pressed', String(dark));
  byId('theme-label').textContent = dark ? 'Light mode' : 'Dark mode';
  themeToggle.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
}
themeToggle.addEventListener('click', () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('pitlane-theme', theme); } catch {}
  showTheme();
});
showTheme();

const engineMode = createEngineMode((status) => {
  engine = status;
  const labAllowed = String(Boolean(status.labAllowed));
  const labRecognition = String(Boolean(status.labRecognition));
  if (build.dataset.modelLabAllowed !== labAllowed || build.dataset.modelLabRecognition !== labRecognition) {
    build.dataset.modelLabAllowed = labAllowed;
    build.dataset.modelLabRecognition = labRecognition;
    build.dispatchEvent(new Event('engine-mode-change'));
  }
  updateControls();
});
