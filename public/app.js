import { bodyKitIcons } from './body-kit-art.js';
import { vehicleSide, vehicleSpoiler, vehicleTop } from './vehicle-art.js';
import { buildViewPlan, finalModes, layoutCells, layoutColumns, studioViewPlan } from './views.js';
import { saveRender } from './render-history.js';
import { createEngineMode } from './engine-mode.js';
import { BODY_STYLES, categories, groups, FINAL_FRAME, PRODUCT_PARTS, MAX_DECISION_PHOTOS, MAX_EDIT_IMAGES, MAX_GPT_EDIT_IMAGES, MAX_VEHICLE_NAME, VIEW_ANGLES, MAX_PHOTO_BYTES, MAX_REFERENCE_PHOTOS, PHOTO_TYPES } from './catalog.js';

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
const sampleVehicle = {
  src: '/studio-coupe.webp',
  alt: 'Factory-stock red Mazda RX-7 FD, shown from the front three-quarter angle'
};
let engine;
let detectingVehicle = false;
let vehicleDetected = false;
let bodyTouched = false;
let photosMismatch = false;
let photosOverride = false;
// A conservative gate: a false block is worse than a missed warning, so only a strong answer flips it.
const SAME_MODEL_MIN = 0.35;
let rendering = null;
let loadingPhoto = false;

// The diagrams inherit the theme's metal and outline colors. Finish samples, glass and
// titanium tips keep their material colors in both themes.
let iconCount = 0;
const uid = (name) => `icon-${name}-${++iconCount}`;
const svg = (body, box = '0 0 32 32') => `<svg viewBox="${box}" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const masked = (holes, shape) => {
  const id = uid('mask');
  return `<mask id="${id}" maskUnits="userSpaceOnUse"><rect x="-4" y="-4" width="72" height="72" fill="#fff"/>${holes}</mask><g mask="url(#${id})">${shape}</g>`;
};
const polar = (r, deg) => {
  const a = (deg - 90) * Math.PI / 180;
  return `${(16 + r * Math.cos(a)).toFixed(2)} ${(16 + r * Math.sin(a)).toFixed(2)}`;
};
const around = (count, draw) => Array.from({ length: count }, (_, i) => draw(i * 360 / count)).join('');

// Paint spheres: same diffuse body, different specular response.
const sphere = (contrast, extra = '') => {
  const shade = uid('shade');
  const [lit, dark] = contrast === 'flat' ? ['#7d8a85', '#4a5551'] : ['#9aa8a2', '#27302d'];
  return svg(`<defs><radialGradient id="${shade}" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="${lit}"/><stop offset="1" stop-color="${dark}"/></radialGradient></defs>`
    + `<circle cx="16" cy="16" r="12.5" fill="url(#${shade})" stroke="none"/>${extra}`
    + '<circle cx="16" cy="16" r="12.5" stroke-width=".8" opacity=".35"/>');
};
const softGlow = () => {
  const glow = uid('glow');
  return `<defs><radialGradient id="${glow}" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><ellipse cx="12.4" cy="11" rx="7.5" ry="6" fill="url(#${glow})" stroke="none"/>`;
};

// Wheels: rubber, machined rim lip, then the spoke pattern.
const wheel = (face) => svg('<circle cx="16" cy="16" r="13.2" fill="var(--part-metal)" fill-opacity=".44" stroke-width="2.4"/>'
  + '<circle cx="16" cy="16" r="11.1" stroke-width=".85"/><path d="M8.7 5.8a12.5 12.5 0 0 1 7.3-2.4" stroke="var(--card)" stroke-width=".7"/>' + face);
const hub = (r = 3.2) => masked('<circle cx="16" cy="16" r="1.1" fill="#000"/>', `<circle cx="16" cy="16" r="${r}" fill="currentColor" stroke="none"/>`);

const brakeCaliper = (color) => svg('<circle cx="14" cy="16" r="11" fill="var(--part-metal)" stroke-width="1.1"/>'
  + '<circle cx="14" cy="16" r="7.7" stroke-width=".7"/><circle cx="14" cy="16" r="3.1" fill="var(--card)" stroke-width="1"/>'
  + '<path d="m14 11.2.01 0m4.6 3.4.01 0m-1.7 5.5.01 0m-5.8 0 .01 0m-1.7-5.5.01 0" stroke-width="1.2"/>'
  + `<path d="M22 7h3.8l3.2 3v12l-3.2 3H22v-4.2l1.4-1.6v-6.4L22 11.2Z" fill="${color ?? 'var(--card)'}" stroke-width="1.2"/>`
  + '<path d="M26.4 12.7v6.6" stroke-width="1.1"/>');

const ACCENT_STROKE = 'stroke="var(--accent-text)"';
// Tint: the upper side of a car (roof, pillars, beltline and the top of the doors) with its glass
// in fixed tones, so a darker tint reads darker in either theme. Clear glass keeps its reflections;
// through light film the seats still show, through dark film they do not.
const TINT_BOX = '0 0 64 30';
const SIDE_GLASS = 'M9.4 21.4L16.4 11.6Q19 8.8 25 8.6H41Q48.4 8.8 54.6 15.2L58.2 21.4Z';
const tintSide = (glassFill, seatOpacity) => svg(`<path d="${SIDE_GLASS}" fill="${glassFill}" stroke="none"/>`
  // Headrests behind the glass.
  + `<path d="M28.6 21.4v-5.2q0-1.6 1.6-1.6h1q1.4 0 1.4 1.6v5.2Z M46.2 21.4v-4.8q0-1.6 1.6-1.6h1q1.4 0 1.4 1.6v4.8Z" fill="#3a4046" fill-opacity="${seatOpacity}" stroke="none"/>`
  + '<path d="M16.6 19.6L22.4 12.2M20.4 19.6L25.4 13.4" stroke="#fff" stroke-width="1" opacity=".7"/>'
  // Roof arc, A and C pillars, B pillar, beltline and the door shut lines below it.
  + '<path d="M3.6 21.6L13.6 9.4Q17.4 5.4 25 5.2H41.4Q50.6 5.4 58.6 13.6L62.4 21.6" stroke-width="1.8"/>'
  + `<path d="${SIDE_GLASS}" stroke-width="1.3"/>`
  + '<path d="M35.6 8.6V21.4" stroke-width="2.4"/><path d="M1.6 21.8H63" stroke-width="1.5"/>'
  + '<path d="M9 21.8Q8 26 10.4 29.6M36.4 21.8Q36 26 37.4 29.6" stroke-width="1.3"/>', TINT_BOX);

// Wheel size: the overall diameter stays put while the rim grows and the sidewall thins.
const sized = (rim, dashed = false) => svg(`<circle cx="16" cy="16" r="${((13.8 + rim) / 2).toFixed(2)}" stroke-width="${(13.8 - rim).toFixed(2)}" opacity=".85"/>`
  + `<circle cx="16" cy="16" r="${(rim - .5).toFixed(2)}" stroke-width="1.3" ${dashed ? 'stroke-dasharray="2 1.8"' : ACCENT_STROKE}/>`
  + around(5, (a) => `<path d="M${polar(2.4, a)}L${polar(rim - 1.3, a)}" stroke-width="1.5"/>`) + '<circle cx="16" cy="16" r="1.5" fill="currentColor" stroke="none"/>');

// Tyres: a fixed dark tyre so a white wall or red line reads in either theme.
const tyre = (sidewall = '', dashed = false) => svg('<circle cx="16" cy="16" r="11.2" stroke="#262c2b" stroke-width="5"/>'
  + `<circle cx="16" cy="16" r="13.7" stroke-width=".9"${dashed ? ' stroke-dasharray="2 1.8"' : ' opacity=".5"'}/>`
  + '<circle cx="16" cy="16" r="8.2" fill="currentColor" stroke="none" opacity=".22"/>'
  + around(5, (a) => `<path d="M${polar(2.2, a)}L${polar(7.6, a)}" stroke-width="1.4"/>`) + sidewall);
const lettering = [-48, -36, -24, -12, 0, 12, 24, 36, 48].flatMap((a) => [a, a + 180])
  .map((a) => `<path d="M${polar(11.2, a - 3.6)}L${polar(11.2, a + 3.6)}" stroke="#f4f4f0" stroke-width="1.5"/>`).join('');

// The axle and wheels are enough to explain camber and track width.
const wheelAlignment = ({ camber = 0, offset = 0, guides = false } = {}) => {
  const wheels = [[25 - offset, camber], [85 + offset, -camber]];
  return svg('<path d="M10 39h90" stroke-width="1" opacity=".45"/>'
    + '<path d="M29 22h52" stroke-width="3"/><circle cx="55" cy="22" r="4" fill="var(--part-metal)" stroke-width="1.5"/>'
    + (guides ? '<path d="M25 6v32m60-32v32" stroke-width="1" stroke-dasharray="2 2" opacity=".5"/>' : '')
    + wheels.map(([x, angle]) => `<g transform="translate(${x} 38) rotate(${angle})">`
      + '<rect x="-5" y="-28" width="10" height="27" rx="2.5" fill="#263244" stroke-width="1.3"/>'
      + `<path d="M0-23v17" ${camber || offset ? ACCENT_STROKE : 'stroke="#a8b4c7"'} stroke-width="2.2"/></g>`).join(''), '0 0 110 46');
};

const profileArt = {
  'livery.original': (profile) => vehicleSide(profile),
  'livery.stripes': (profile) => vehicleTop(profile, 'stripes'),
  'livery.side': (profile) => vehicleSide(profile, { stripe: true }),
  'livery.roof': (profile) => vehicleTop(profile, 'roof'),
  // Spoilers on the rear half of the chosen body style, so a hatchback shows its roof spoiler.
  ...Object.fromEntries(['original', 'lip', 'ducktail', 'roof', 'wing']
    .map((part) => [`spoiler.${part}`, (profile) => vehicleSpoiler(profile, part)])),
};
const profileCards = [];
function updateProfileArt() {
  // The empty default shows sedan diagrams until the user picks a body style.
  const profile = bodyStyle.value || 'sedan';
  for (const { art, draw } of profileCards) art.innerHTML = draw(profile);
  updateRearOptions();
}

// Options that only exist on one rear shape (a ducktail needs a trunk lid) hide on the other;
// a hidden choice that was selected falls back to Original.
function updateRearOptions() {
  const rear = BODY_STYLES.find(({ id }) => id === bodyStyle.value)?.rear;
  for (const category of categories) {
    for (const option of category.options.filter((choice) => choice.rear)) {
      const input = options.querySelector(`input[name="${category.id}"][value="${option.id}"]`);
      if (!input) continue;
      const fits = !rear || rear === option.rear;
      input.closest('.choice').hidden = !fits;
      if (!fits && input.checked) {
        options.querySelector(`input[name="${category.id}"][value="original"]`).checked = true;
        options.dispatchEvent(new Event('change'));
      }
    }
  }
}

const icons = {
  'finish.original': svg('<circle cx="16" cy="16" r="12" stroke-width="1.5" stroke-dasharray="2.6 2.6"/>'),
  'finish.gloss': sphere('full', '<rect x="7.6" y="7.4" width="8.6" height="4.2" rx="2.1" fill="#fff" stroke="none" transform="rotate(-32 11.9 9.5)"/>'
    + '<circle cx="18.6" cy="8.2" r="1.1" fill="#fff" stroke="none"/><path d="M24.6 18.4a9 9 0 0 1-6.8 7" stroke="#fff" stroke-width="1.2" opacity=".55"/>'),
  'finish.satin': sphere('full', softGlow()),
  'finish.matte': sphere('flat'),
  'tint.original': tintSide('#e7eef1', .55),
  'tint.light': tintSide('#a3adb3', .35),
  'tint.dark': tintSide('#30363b', 0),
  'wheels.original': wheel('<circle cx="16" cy="16" r="6.6" stroke-width="1.3" stroke-dasharray="2 2"/>'),
  'wheels.five-spoke': wheel(around(5, (a) => `<path d="M${polar(3, a - 22)}L${polar(10.4, a - 9)}L${polar(10.4, a + 9)}L${polar(3, a + 22)}z" fill="currentColor" stroke="none"/>`) + hub()),
  'wheels.ten-spoke': wheel(around(10, (a) => `<path d="M${polar(3, a)}L${polar(10.4, a)}" stroke-width="1.5"/>`) + hub()),
  'wheels.y-spoke': wheel(around(5, (a) => `<path d="M${polar(3, a)}L${polar(6.4, a)}L${polar(10.4, a - 12)}M${polar(6.4, a)}L${polar(10.4, a + 12)}" stroke-width="1.5"/>`) + hub()),
  'wheels.mesh': wheel('<circle cx="16" cy="16" r="8.4" stroke-width=".7" opacity=".7"/>'
    + around(12, (a) => `<path d="M${polar(3, a)}L${polar(10.6, a + 30)}M${polar(3, a)}L${polar(10.6, a - 30)}" stroke-width=".75"/>`) + hub(3.4)),
  'wheels.turbofan': wheel(masked(around(12, (a) => `<path d="M${polar(4.6, a)}Q${polar(8.4, a + 4)} ${polar(9.6, a + 30)}" stroke="#000" stroke-width="1.5"/>`) + '<circle cx="16" cy="16" r="1.1" fill="#000"/>',
    '<circle cx="16" cy="16" r="10.2" fill="currentColor" stroke="none"/>') + '<circle cx="16" cy="16" r="3.6" stroke-width=".9"/>'),
  'wheels.deep-dish': wheel('<circle cx="16" cy="16" r="9.3" stroke-width="2.4" opacity=".45"/><circle cx="16" cy="16" r="7.4" stroke-width="1"/>'
    + around(6, (a) => `<path d="M${polar(2.6, a)}L${polar(6.9, a)}" stroke-width="1.6"/>`) + hub(2.6)),
  'size.original': sized(8, true),
  'size.plus1': sized(9),
  'size.plus2': sized(10),
  'size.plus3': sized(11),
  'tyres.original': tyre('', true),
  'tyres.letters': tyre(lettering),
  'tyres.redline': tyre('<circle cx="16" cy="16" r="9.4" stroke="#d8402f" stroke-width="1.1"/>'),
  'tyres.whitewall': tyre('<circle cx="16" cy="16" r="11.1" stroke="#f4f4f0" stroke-width="2.6"/>'),
  'camber.original': wheelAlignment(),
  'camber.mild': wheelAlignment({ camber: 7, guides: true }),
  'camber.aggressive': wheelAlignment({ camber: 16, guides: true }),
  'fitment.original': wheelAlignment({ guides: true }),
  'fitment.flush': wheelAlignment({ offset: 4, guides: true }),
  'fitment.wide': wheelAlignment({ offset: 8, guides: true })
};
const WIDE_ICONS = new Set(['livery', 'tint', 'stance', 'camber', 'fitment']);

// The Customize panel works like a garage menu: pick a group, then open a part; each part is a
// row that shows its current choice and opens into option cards. Every radio stays in the form,
// so closed rows and hidden groups still submit.
const GROUP_ICONS = {
  body: '<path d="M14.5 4.5 19.5 9.5 10 19H5v-5Z"/><path d="m12.5 6.5 5 5"/>',
  wheels: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M12 3.5v6.3M12 14.2v6.3M3.9 9.4l6 1.9M14.1 12.7l6 1.9M6.7 18.9l3.7-5.1M13.6 10.2l3.7-5.1M6.7 5.1l3.7 5.1M13.6 13.8l3.7 5.1"/>',
  kit: '<path d="M3 15.5h13.5c1.8 0 3.2-.6 4.5-2"/><path d="M4.5 15.5 6 12h9l3.5-3.5H21M9 15.5v3"/>',
  stance: '<path d="M7 3.5h10M7 20.5h10M8 6l8 2.5-8 2.5 8 2.5-8 2.5 8 2.5"/>'
};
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
  button.innerHTML = lineIcon(GROUP_ICONS[group.id] ?? '');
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
    const draw = category.id === 'stance'
      ? (profile) => vehicleSide(profile, { heightDelta: option.deltaMm })
      : profileArt[key];
    const icon = bodyKitIcons[key] ?? icons[key];
    if (draw) profileCards.push({ art, draw });
    else if (category.id === 'calipers') art.innerHTML = brakeCaliper(option.hex);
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
    <input type="file" id="product-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp">
    <label for="product-file" class="product-drop" id="product-drop">
      <svg class="icon"><use href="#i-image"/></svg>
      <span><b>Upload wheel image</b><small>Drop JPG, PNG or WEBP · up to 8 MB</small></span>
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
    <input type="file" id="kit-file" class="visually-hidden" accept="image/jpeg,image/png,image/webp" multiple>
    <label for="kit-file" class="product-drop" id="kit-drop">
      <svg class="icon"><use href="#i-image"/></svg>
      <span><b>Upload product images</b><small>One photo per part · JPG, PNG or WEBP · up to 8 MB</small></span>
    </label>
    <ul class="kit-list" id="kit-list" aria-label="Product photos"></ul>
    <p class="help" id="kit-help">${productLinkHelp}</p>
  </div>`;
const productBoxes = [wheelBox, kitBox];
panels.prepend(...productBoxes);

const boxHasProducts = (box) => (box === wheelBox ? products.has(wheelPart.id) : kitEntries().length > 0);
function showProductPanel(box, open) {
  box.querySelector('.product-panel').hidden = !open;
  box.querySelector('.product-open').hidden = open;
}
for (const box of productBoxes) {
  box.querySelector('.product-open').addEventListener('click', () => showProductPanel(box, true));
  box.querySelector('.product-close').addEventListener('click', () => showProductPanel(box, boxHasProducts(box)));
}

// Every part with a product goes back to Original: one choice per part, and the product wins.
function lockProductParts() {
  for (const { part } of products.values()) {
    const original = options.querySelector(`input[name="${partCategory(part)?.id}"][value="original"]`);
    if (original) original.checked = true;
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
  detail.textContent = entry.part ? entry.size : entry.guessing ? 'Identifying part…' : `${entry.size} · Choose part`;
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
    wheelBox.querySelector('#product-detail').textContent = `Uploaded image · ${wheel.size}`;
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
  if (file) void useWheelFile(file);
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
  if (files.length) void addKitFiles(files);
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
panels.addEventListener('change', (event) => {
  if (!event.isTrusted || event.target.type !== 'radio') return;
  const panel = event.target.closest('details.part');
  if (!panel) return;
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
  byId('vehicle-body').hidden = !style;
  byId('vehicle-body').textContent = style?.label ?? '';
  byId('vehicle-art').innerHTML = vehicleSide(bodyStyle.value || 'coupe');
}

// One line above the render buttons says whether the screen shows the current build.
function updateRenderState(changes) {
  const state = byId('render-state');
  const text = byId('render-state-text');
  const signature = buildSignature();
  let mode = '';
  if (rendering) {
    mode = 'busy';
    text.textContent = rendering === 'sheet' ? 'Generating final…' : 'Rendering preview…';
  } else if (!photo) text.textContent = 'Load a photo to start';
  else if (!changes) text.textContent = 'Stock build · pick a part to render';
  else if (renderBuilds.get('sheet') === signature) { mode = 'current'; text.textContent = 'Final matches this build'; }
  else if (renderBuilds.get('preview') === signature) { mode = 'current'; text.textContent = 'Preview matches this build'; }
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
  byId('final-views').disabled = busy;
  for (const control of angleOptions.querySelectorAll('input, select, button')) control.disabled = busy;
  byId('body-style').disabled = byId('vehicle-name').disabled = Boolean(rendering);
  for (const button of engineButtons) button.disabled = Boolean(rendering) || detectingVehicle;
  byId('detect-vehicle').disabled = busy || detectingVehicle || !photo || !recognitionAvailable();
  byId('keep-photos').hidden = !photosMismatch;
  renderButton.disabled = busy || !engine.ready || !photo || !changes || photosMismatch;
  const plan = viewPlan();
  sheetButton.disabled = renderButton.disabled || Boolean(plan?.error);
  byId('render-label').textContent = rendering === 'preview' ? 'Rendering…' : 'Quick preview';
  byId('sheet-label').textContent = rendering === 'sheet' ? 'Generating…' : 'Generate final';
  const imageOverride = foundryLab()?.querySelector('#lab-image-model').value;
  renderButton.querySelector('small').textContent = engine.mode === 'local' ? 'Same angle · on-device' : imageOverride ? 'Same photo angle' : 'Same angle · fast model';
  sheetButton.querySelector('small').textContent = engine.mode === 'local' ? 'On-device · 1920 × 1080' : imageOverride ? '1920 × 1080 PNG' : 'High quality · 1920 × 1080';
  // The state line above the buttons already says "load a photo" or "pick a part", and the final's
  // layout is described under Final layout, so this line only speaks when something needs action:
  // renders off, a mixed photo set, a rear part no photo shows, or a render's outcome.
  if (!message) {
    if (rendering) message = '';
    else if (!engine.ready) message = engine.message;
    else if (!photo || !changes) message = '';
    else if (photosMismatch) message = 'Different car models in the photos. Fix the set or use "They are the same car".';
    else {
      // The model is told never to invent an unseen angle, so rear parts need a photo of the rear.
      const rear = fittedParts().filter(({ category }) => category.rearOnly).map(({ category }) => category.label.toLowerCase());
      const rearPanel = plan?.panels?.some(({ angle }) => angle.id.startsWith('rear'));
      message = rear.length && !rearPanel
        ? `${rear.join(' and ')} need a photo of the rear.`.replace(/^./, (c) => c.toUpperCase())
        : '';
    }
  }
  byId('render-help').textContent = message;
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
  + `|${bodyStyle.value}|${vehicleName.value.trim()}|${productKey()}`;
// The photos a render depends on: the main photo for a preview, the whole set and layout for a final.
const photoKey = (view) => (view === 'sheet' ? `${[photo, ...references].map((file) => photoUrls.get(file)).join(',')}|${planMode()}` : sourceUrl);
const otherPhotos = (view) => renderPhotos.has(view) && renderPhotos.get(view) !== photoKey(view);
const outdated = (view) => renderBuilds.has(view) && (renderBuilds.get(view) !== buildSignature() || otherPhotos(view));
const renderLabel = (view, name) => (otherPhotos(view) ? `${name} · other photos` : outdated(view) ? `${name} · earlier build` : name);
// Before any photo the sample image stays; afterwards the current view is redrawn with fresh labels.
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
  vehicle.src = result || sourceUrl;
  vehicle.hidden = byId('fit').hidden = showingSources;
  sourceViews.hidden = !showingSources;
  byId('before').hidden = !comparing;
  byId('compare').hidden = !comparing;
  byId('view-stamp').hidden = comparing || showingSources;
  if (comparing) byId('before').src = renderSources.get(target) ?? sourceUrl;
  else byId('before').removeAttribute('src');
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

// The preview a new preview replaced stays one click away, until a new photo set is loaded.
let previousPreview = null;
let showingPrevious = false;
byId('previous-preview').addEventListener('click', (event) => {
  if (!previousPreview || currentView !== 'preview') return;
  showingPrevious = !showingPrevious;
  event.currentTarget.setAttribute('aria-pressed', String(showingPrevious));
  vehicle.src = showingPrevious ? previousPreview : resultUrls.get('preview');
  byId('view-stamp').textContent = showingPrevious ? 'Previous preview' : renderLabel('preview', 'AI preview');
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
    vehicle.hidden = byId('fit').hidden = byId('view-stamp').hidden = false;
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

async function readPhoto(file) {
  if (!PHOTO_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size > MAX_PHOTO_BYTES) throw new Error('This photo exceeds 8 MB. Choose a smaller image.');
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
  if (!photo) {
    vehicle.src = sampleVehicle.src;
    vehicle.alt = sampleVehicle.alt;
    byId('view-stamp').textContent = 'Sample concept';
  }
  const limit = 1 + MAX_REFERENCE_PHOTOS;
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
    size.textContent = ` · ${photoDetails.get(photo).size}`;
    detail.replaceChildren(name, size);
  } else {
    detail.textContent = photos.length > 1 ? 'Pick the main view' : `Up to ${limit} photos of the same car · JPG, PNG or WebP, 8 MB.`;
  }
  // Loading is the first step; once photos are in, replacing the set is a quiet link.
  byId('load-label').hidden = !photos.length;
  byId('add-photos').hidden = !photos.length || photos.length >= limit;
}

// Every photo is part of the final. With more than one, the studio picks the preview photo,
// and for Four views the camera angle of each. Studio views send the photos as references only.
function selectedAngles() {
  return photos.length > 1 && !viewPlan()?.studio ? references : [];
}

// The optional make and model tools only make sense with a photo loaded, and the detect button
// only when the studio has a decision model configured.
const recognitionAvailable = () => engine.recognition || Boolean(foundryLab() && engine.labRecognition);
function updateVehicleTools() {
  byId('vehicle-name-field').hidden = !photo;
  const canDetect = recognitionAvailable();
  byId('detect-vehicle').hidden = !canDetect;
  byId('vehicle-detect').hidden = !photo || (!canDetect && !photosMismatch);
  if (!photo) byId('vehicle-suggestions').hidden = true;
}

// One tile per photo: picking a tile makes it the main (preview) photo; each tile also carries
// its camera angle (Four views) and a remove button. An add tile closes the grid.
function updateReferenceList() {
  byId('final-views').hidden = photos.length < 1;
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
    select.addEventListener('change', () => {
      angleChoice.set(file, select.value);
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
// one photo → the photo itself, Four views on request (not recommended); two → the photos side by
// side, or Four views; three → Four views with the missing angle drawn, or the photos; four → the
// photos, or Studio views (every panel redrawn at a studio angle). A new photo count switches to
// its default and says so; the studio's pick then holds until the count changes again.
// Four views: each photo keeps the angle the studio assigns (guessed from its file name at
// first); views.js fills the remaining panels so no angle appears twice.
const angleChoice = new Map();
const planMode = () => document.querySelector('input[name=plan]:checked')?.value || 'photos';
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four'];
let planCount = 0;

function syncPlanModes() {
  const modes = finalModes(photos.length);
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
  if (mode === 'four') return buildViewPlan([photo, ...references], angleChoice);
  return null;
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
  for (const select of angleOptions.querySelectorAll('select')) {
    const file = photos[Number(select.dataset.file)];
    select.hidden = !four;
    if (angleChoice.has(file)) select.value = angleChoice.get(file);
  }
  // One short line says what the final is; the highlighted notice appears only for a choice that is
  // not recommended (four views from one photo, every panel drawn) or a plan that cannot work.
  const drawn = plan?.panels?.filter(({ kind }) => kind === 'generate').map(({ angle }) => angle.label) ?? [];
  const word = NUMBER_WORDS[count] ?? String(count);
  byId('views-help').textContent = {
    photos: count === 1 ? 'This photo in the studio.' : `Your ${word} photos, nothing drawn.`,
    four: count === 1 ? `This photo + ${drawn.length} drawn angles.` : `Your ${word} photos + ${drawn.join(', ')} drawn.`,
    studio: 'Four studio angles drawn from your photos.'
  }[mode] ?? '';
  const summary = byId('panel-plan');
  const notice = plan?.error ? ['error', plan.error]
    : mode === 'four' && count === 1 ? ['warn', 'Not recommended: three angles guessed from one photo.']
      : mode === 'studio' ? ['warn', 'Every panel is drawn. Check it against your photos.']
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
    const limit = 1 + MAX_REFERENCE_PHOTOS;
    if ((adding ? photos.length : 0) + files.length > limit) {
      throw new Error(adding ? `Up to ${limit} photos per car: add at most ${limit - photos.length} more.` : `Choose at most ${limit} photos of the same car.`);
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
      photos = newPhotos;
      mainIndex = 0;
      // A name and body filled by detection belong to the replaced photo, not to the new one.
      byId('vehicle-help').textContent = '';
      byId('vehicle-suggestions').hidden = true;
      byId('vehicle-models').replaceChildren();
      if (vehicleDetected) vehicleName.value = '';
      vehicleDetected = false;
      bodyStyle.value = '';
      bodyTouched = false;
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
    if (photos.length > 1) void detectVehicle({ checkPhotos: true });
  } else if (!vehicleName.value.trim()) {
    void detectVehicle();
  } else if (photos.length > 1) {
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
  if (!photo || detectingVehicle || !recognitionAvailable()) return;
  const target = photo;
  const bodyTouchedBefore = bodyTouched;
  const button = byId('detect-vehicle');
  const help = byId('vehicle-help');
  const suggestions = byId('vehicle-suggestions');
  const rendersBefore = renderStarts;
  const lab = foundryLab();
  const model = lab?.querySelector('#lab-decision-model').value;
  const local = engine.mode === 'local';
  const endpoint = local ? '/api/local/identify-vehicle' : lab ? '/api/dev/identify-vehicle' : '/api/identify-vehicle';
  detectingVehicle = true;
  button.textContent = checkPhotos ? 'Checking photos…' : 'Reading the car…';
  suggestions.hidden = true;
  if (!checkPhotos) {
    help.classList.remove('error');
    help.textContent = model ? `Reading the car with ${model}…` : 'Reading the car…';
  }
  updateControls();
  try {
    const request = new FormData();
    request.set('photo', target);
    for (const reference of references.slice(0, MAX_DECISION_PHOTOS - 1)) request.append('photo', reference);
    if (checkPhotos) request.set('check', 'photos');
    if (model) request.set('decision-model', model);
    const response = await fetch(endpoint, { method: 'POST', body: request });
    const result = await response.json().catch(() => null);
    if (result) lab?.dispatchEvent(new CustomEvent('decision-run', { detail: { ...result, checkPhotos } }));
    if (local && response.status === 503) void engineMode.refreshLocal();
    else if (!local && [401, 403].includes(response.status)) void engineMode.refreshFoundry();
    if (!response.ok || !result) throw new Error(result?.error || 'The car could not be recognized.');
    // A quiet photo check only updates the warning; it never touches the identity fields.
    if (checkPhotos) {
      photosMismatch = Number(result?.sameModel) < SAME_MODEL_MIN && !photosOverride;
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
    photosMismatch = Number(result.sameModel) < SAME_MODEL_MIN && !photosOverride;
    const rival = Array.isArray(result.alternatives) && result.alternatives.length ? Number(result.alternatives[0].probability) || 0 : 0;
    const mismatchNote = 'Different car models in the photo set. Fix the set, or keep the photos if they show the same car.';
    if (confidence < 0.6 || confidence - rival < 0.15) {
      // Close call: offer the candidates instead of filling a guess.
      vehicleDetected = false;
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
      vehicleName.value = result.vehicle.slice(0, MAX_VEHICLE_NAME);
      vehicleDetected = true;
      refreshView();
      if (photosMismatch) {
        help.classList.add('error');
        help.textContent = mismatchNote;
      } else {
        help.classList.remove('error');
        const percent = Math.round(confidence * 100);
        help.textContent = `Detected · ${percent}%${result.model ? '' : ' · make only'}`;
        if (!result.model) askForModel(result, { makeOnly: true });
      }
    }
  } catch (error) {
    if (checkPhotos) return;
    suggestions.hidden = true;
    help.classList.add('error');
    help.textContent = error instanceof TypeError ? 'Connection lost. Check the studio server and try again.' : error.message;
  } finally {
    detectingVehicle = false;
    button.textContent = 'Detect from photo';
    updateControls();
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

// Make and model suggestions: the detected make's model families in a styled list under the field
// (a native datalist popup cannot follow the site's design). Typing filters it; arrows, Enter and
// Escape work as in a native combobox.
const modelList = byId('vehicle-options');
let modelActive = -1;
const modelChoices = () => [...byId('vehicle-models').options].map(({ value }) => value);
function closeModelList() {
  modelList.hidden = true;
  modelActive = -1;
  vehicleName.setAttribute('aria-expanded', 'false');
  vehicleName.removeAttribute('aria-activedescendant');
}
function openModelList() {
  const query = vehicleName.value.trim().toLowerCase();
  const all = modelChoices();
  // A field that already holds one of the choices shows the whole list again.
  const matches = all.some((choice) => choice.toLowerCase() === query) ? all : all.filter((choice) => choice.toLowerCase().includes(query));
  if (!matches.length || vehicleName.disabled) {
    closeModelList();
    return;
  }
  modelList.replaceChildren(...matches.slice(0, 60).map((choice, index) => {
    const item = document.createElement('li');
    item.id = `vehicle-option-${index}`;
    item.setAttribute('role', 'option');
    item.textContent = choice;
    item.setAttribute('aria-selected', String(choice === vehicleName.value));
    item.addEventListener('mousedown', (event) => event.preventDefault());
    item.addEventListener('click', () => chooseModel(choice));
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
function chooseModel(choice) {
  vehicleName.value = choice;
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
    chooseModel(modelList.children[modelActive].textContent);
  } else if (event.key === 'Escape' && !modelList.hidden) {
    event.preventDefault();
    closeModelList();
  }
});

// Jev's candidates for an ambiguous photo: its answer first, then the runners-up, with their odds.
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

// When Jev does not get the car on the first try (a close call between models, or the make
// without a model), a popup recommends choosing the model and lists what Jev hesitated between.
const modelDialog = byId('model-dialog');
function askForModel(result, { makeOnly = false } = {}) {
  const choices = makeOnly
    ? (Array.isArray(result.options) ? result.options : []).slice(0, 8).map((label) => ({ label: `${result.make} ${label}` }))
    : vehicleCandidates(result);
  if (!choices.length) return;
  byId('model-dialog-text').textContent = makeOnly
    ? `Jev recognized the make (${result.make}) but not the model. Choosing it is recommended: the make and model keep the car's shape in every render, especially in drawn angles.`
    : 'Jev was not sure which model this is. Choosing it is recommended: the make and model keep the car\'s shape in every render, especially in drawn angles.';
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
  vehicleName.focus();
});
byId('model-dialog-skip').addEventListener('click', () => modelDialog.close());

byId('detect-vehicle').addEventListener('click', () => void detectVehicle());
build.addEventListener('model-lab-change', () => updateControls());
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
function recordHistory() {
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
  for (const input of options.querySelectorAll('input[type=radio], input[type=checkbox]')) input.checked = checked.has(`${input.name}=${input.value}`);
  // The part the client's product replaces stays on Original whatever the history says.
  lockProductParts();
  options.dispatchEvent(new Event('change'));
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

// The photo rail collapses to give the stage more room.
byId('rail-toggle').addEventListener('click', (event) => {
  const collapsed = byId('app').classList.toggle('rail-collapsed');
  const label = collapsed ? 'Show the photo panel' : 'Collapse the photo panel';
  event.currentTarget.setAttribute('aria-expanded', String(!collapsed));
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
});
for (const button of viewButtons) button.addEventListener('click', () => showView(button.dataset.view));

// The chosen wheel's icon, drawn as a plain PNG, shows the model the spoke pattern to copy, so a
// photographed wheel that merely sounds alike (a stock ten-spoke) is not kept. Theme colors are
// swapped for fixed drawing colors: dark outlines on white.
async function wheelDesignDrawing() {
  const design = build.elements.wheels?.value;
  const icon = design && design !== 'original' && icons[`wheels.${design}`];
  if (!icon) return null;
  const markup = icon.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" ')
    .replace(/currentColor/g, '#1a211f').replace(/var\(--part-metal\)/g, '#b9c1bd').replace(/var\(--card\)/g, '#ffffff')
    .replace(/var\(--[a-z-]+\)/g, '#8a908d');
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 512, 512);
    context.drawImage(image, 0, 0, 512, 512);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return png ? new File([png], 'wheel-design.png', { type: 'image/png' }) : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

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

build.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (renderButton.disabled) return;
  const output = event.submitter?.value || 'preview';
  const local = engine.mode === 'local';
  const lab = foundryLab();
  const endpoint = local ? '/api/local/render' : lab ? '/api/dev/render' : '/api/render';
  const model = lab?.querySelector('#lab-image-model').selectedOptions[0];
  const supportsWebp = model?.value ? model.dataset.family === 'gpt' : engine.acceptsWebp;
  const request = new FormData(build);
  if (model?.value) request.set('image-model', model.value);
  const quality = lab?.querySelector('#lab-image-quality');
  if (quality?.value && !quality.disabled) request.set('image-quality', quality.value);
  // A part locked by the client's product is disabled, and FormData skips disabled inputs: send
  // every category's checked value explicitly.
  for (const category of categories) request.set(category.id, build.elements[category.id].value);
  request.set('output', output);
  request.set('body', bodyStyle.value);
  request.set('vehicle', vehicleName.value);
  const signature = buildSignature();
  const parts = currentParts();
  const madeFrom = { url: sourceUrl, key: photoKey(output) };
  rendering = output;
  let message;
  let progress;
  try {
    const id = crypto.randomUUID();
    request.set('progress-id', id);
    progress = trackRenderProgress(id, local);
    updateControls();
    const plan = output === 'sheet' ? viewPlan() : null;
    if (plan?.error) throw new Error(plan.error);
    const panels = output === 'sheet' ? sourcePanels(plan) : null;
    const angles = panels ? selectedAngles() : [];
    const layout = panels ? await createSourceLayout(panels) : null;
    if (layout) request.set('layout', layout);
    for (const { kind, angle } of plan?.panels ?? []) request.append('panel', `${kind}:${angle.id}`);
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
    if (!sent.length && imageCount < MAX_EDIT_IMAGES) {
      // The wheel drawing never travels with product photos, and rides along only while the
      // request stays within the image limit.
      const drawing = await wheelDesignDrawing();
      if (drawing) request.set('design', drawing);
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
    let historyIssue = '';
    try {
      await saveRender(blob, response.headers, { output, vehicle: String(request.get('vehicle')).trim() });
    } catch {
      historyIssue = 'Could not save this render in history. Download it to keep a copy.';
    }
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
    lab?.dispatchEvent(new CustomEvent('image-run', { detail: { output, headers: response.headers } }));
    // A preview speaks for itself on screen; a final is what goes to the client, so it keeps one check.
    message = historyIssue || (output === 'sheet' ? 'Final ready. Check lamps and badges against your photos before sharing.' : '');
  } catch (error) {
    message = error instanceof TypeError ? 'Connection lost. Check the studio server and try again.' : error.message;
  } finally {
    progress?.stop();
    rendering = null;
    updateControls(message);
  }
});

// The theme toggle works right away, before the status request below resolves.
const themeToggle = byId('theme-toggle');
function showTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeToggle.setAttribute('aria-pressed', String(dark));
  byId('theme-label').textContent = 'Dark mode';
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
