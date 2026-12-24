// Dev tools, loaded only by /dev.html; the normal design bay at / never loads this file.
// - a DEV pill in the top bar: reuse the build of the newest render in history, preview the
//   generating animation, and open the Model lab when the server allows it;
// - "Copy log": copies one image with the original, the render, and the build written out, ready
//   to paste into a chat (image only, so the chat keeps the picture).
import { BODY_STYLES, categories } from './catalog.js';
import { latestBuild } from './render-history.js';
import { createGeneratingEffect } from './generating-effect.js';

const byId = (id) => document.getElementById(id);
// What the server said the latest render cost, keyed by view, for the Model lab and Copy log.
const lastRuns = new Map();
// One line under the Model lab pickers: the last image render and the last decision run, side by side.
const labSummary = { image: '', decision: '' };
function paintLabSummary() {
  const line = byId('lab-summary');
  if (!line) return;
  const parts = [labSummary.image, labSummary.decision].filter(Boolean);
  line.textContent = parts.join(' | ');
  line.hidden = !parts.length;
}

function applyBuild(build, name) {
  const options = byId('options');
  // Every part back to Original, then the build on top.
  for (const input of options.querySelectorAll('input[type=radio][value=original]')) input.checked = true;
  for (const box of options.querySelectorAll('input[type=checkbox]')) box.checked = false;
  for (const [category, value] of Object.entries(build)) {
    if (value === 'original') continue;
    // A trailing "+" means the category's toggle was on (the spoiler's gloss black).
    const toggled = value.endsWith('+');
    const input = options.querySelector(`input[name="${category}"][value="${value.replace(/\+$/, '')}"]`);
    if (!input) {
      console.warn(`${name}: ${category}.${value} is not in the catalog`);
      continue;
    }
    input.checked = true;
    if (toggled) {
      const box = options.querySelector(`input[type=checkbox][name^="${category}-"]`);
      if (box) box.checked = true;
    }
  }
  // One change event lets the design bay refresh its menu, summary and buttons.
  options.querySelector('input[type=radio]:checked').dispatchEvent(new Event('change', { bubbles: true }));
}

// The DEV pill: a small control in the top bar, themed with the studio tokens. Styles live here so
// the dev page stays one file and the main page never carries them.
function ensureDevStyles() {
  if (byId('dev-styles')) return;
  const style = document.createElement('style');
  style.id = 'dev-styles';
  style.textContent = `
    .dev-panel {
      display: flex; align-items: center; gap: .3rem; flex: none;
      height: 32px; padding: 0 4px;
      border: 1px solid var(--line); border-radius: 999px;
      background: var(--card);
      color: var(--ink); font-size: .8125rem; white-space: nowrap;
    }
    .dev-chip {
      display: inline-flex; align-items: center; gap: .35rem;
      height: 24px; padding: 0 .5rem; border-radius: 999px;
      background: var(--accent); color: var(--on-accent);
      font-family: var(--display, inherit); font-size: .75rem; font-weight: 800; font-style: italic;
      letter-spacing: .04em; line-height: 1; text-transform: uppercase;
    }
    .dev-chip svg { width: 15px; height: 9px; fill: currentColor; }
    .dev-word { display: inline-block; transform: translateY(0.5px); }
    .dev-sep { width: 1px; height: 16px; margin: 0 .1rem; background: var(--line); }
    .dev-action {
      min-height: 28px; padding: .2rem .6rem; border: 0; border-radius: 999px;
      background: none; color: var(--ink); font: inherit; font-size: .8125rem; font-weight: 550; cursor: pointer;
    }
    .dev-action:hover { background: var(--surface); }
    .dev-action[aria-expanded=true], .dev-action[aria-pressed=true] { background: var(--accent); color: var(--on-accent); }
    @media (max-width: 1280px) {
      .dev-panel, #model-lab { display: none !important; }
    }
  `;
  document.head.append(style);
}

function addDevPanel() {
  if (byId('dev-panel')) return;
  ensureDevStyles();
  const panel = document.createElement('aside');
  panel.id = 'dev-panel';
  panel.className = 'dev-panel';
  panel.setAttribute('aria-label', 'Local dev tools');
  panel.innerHTML = `
    <span class="dev-chip"><svg viewBox="0 0 36 20" aria-hidden="true"><path d="M7 2h5.5L6 18H.5zM17 2h5.5L16 18h-5.5zM27 2h5.5L26 18h-5.5z"/></svg><span class="dev-word">DEV</span></span>
    <span class="dev-sep" aria-hidden="true"></span>
    <button type="button" class="dev-action" id="dev-last-build" title="Load the parts from your newest render in history">Reuse last build</button>
    <button type="button" class="dev-action" id="dev-effect" aria-pressed="false" title="Preview the generating animation on the photo without rendering">Preview loading</button>
    <button type="button" class="dev-action" id="dev-models" aria-expanded="false" aria-controls="model-lab" hidden>Models</button>`;
  const topbar = document.querySelector('.topbar');
  const end = topbar?.querySelector('.topbar-end');
  if (topbar) topbar.insertBefore(panel, end);
  else document.body.append(panel);

  const lastBuild = byId('dev-last-build');
  lastBuild.addEventListener('click', async () => {
    lastBuild.disabled = true;
    let parts = null;
    try {
      parts = await latestBuild();
    } catch (error) {
      console.warn('Could not read the render history:', error);
    }
    lastBuild.disabled = false;
    if (!parts) {
      lastBuild.textContent = 'No build in history';
      setTimeout(() => { lastBuild.textContent = 'Reuse last build'; }, 2000);
      return;
    }
    applyBuild(parts, 'Last build');
    lastBuild.textContent = 'Build loaded';
    setTimeout(() => { lastBuild.textContent = 'Reuse last build'; }, 2000);
  });

  // A second instance of the design bay's effect, so it can be judged without a render.
  const effect = createGeneratingEffect(byId('viewport'), byId('vehicle'));
  byId('dev-effect').addEventListener('click', (event) => {
    const on = event.currentTarget.getAttribute('aria-pressed') !== 'true';
    event.currentTarget.setAttribute('aria-pressed', String(on));
    if (on) {
      byId('zoom-reset')?.click();
      effect.start();
    } else effect.stop();
  });
}

// ---- Model lab -------------------------------------------------------------------------

const usd = (value, decimals = 4) => `$${Number(value).toFixed(decimals)}`;
const labAllowed = () => byId('build').dataset.modelLabAllowed === 'true';
const labRecognition = () => byId('build').dataset.modelLabRecognition === 'true';
const labChanged = () => byId('build').dispatchEvent(new Event('model-lab-change'));
let loadingLab = false;

function showModelLab(lab) {
  const allowed = labAllowed();
  const toggle = byId('dev-models');
  if (toggle) toggle.hidden = !allowed;
  if (!allowed) lab.hidden = true;
  for (const id of ['lab-model-final', 'lab-quality-final']) {
    lab.querySelector(`#${id}`).disabled = !allowed;
  }
  lab.querySelector('#lab-decision-model').disabled = !allowed || !labRecognition();
  lab.dispatchEvent(new Event('lab-access-change'));
  labChanged();
}

async function syncModelLab() {
  const lab = byId('model-lab');
  if (lab) showModelLab(lab);
  if (lab || !labAllowed() || loadingLab) return;
  loadingLab = true;
  try {
    await addModelLab();
  } catch (error) {
    console.warn('Model lab could not load:', error);
  } finally {
    loadingLab = false;
  }
}

function imagePrice({ family, price, generationOnly }) {
  if (price.flat) {
    const decimals = price.flat < 0.01 || Math.abs(price.flat * 100 - Math.round(price.flat * 100)) > 1e-6 ? 3 : 2;
    return `$${price.flat.toFixed(decimals)} ${generationOnly ? 'per generation' : 'per edit'}`;
  }
  if (price.first) return `~$${(price.first + price.ref).toFixed(3)} · 1 MP out + one 1 MP photo`;
  const quality = family === 'gpt' ? 'low, ' : '';
  return `~$${price.squareOutput.toFixed(4)} · ${quality}1024² output only`;
}

async function addModelLab() {
  const response = await fetch('/api/dev/models');
  if (!response.ok) return;
  const config = await response.json();
  const lab = document.createElement('div');
  lab.id = 'model-lab';
  lab.hidden = true;
  lab.setAttribute('role', 'dialog');
  lab.setAttribute('aria-label', 'Model lab');
  lab.style.cssText = [
    'position:fixed', 'left:12px', 'top:64px', 'z-index:1001', 'width:380px', 'max-width:calc(100vw - 2rem)',
    'display:grid', 'gap:1rem', 'padding:1rem .7rem .75rem',
    'border:1px solid var(--line-strong)', 'border-radius:8px',
    'background:var(--card)', 'box-shadow:0 12px 32px rgb(0 0 0 / 0.28)'
  ].join(';');
  if (!byId('lab-field-styles')) {
    const style = document.createElement('style');
    style.id = 'lab-field-styles';
    style.textContent = `
      .lab-field { position: relative; display: block; }
      .lab-field > span { position: absolute; top: -8px; left: 9px; z-index: 1; padding: 0 6px;
        border-radius: 3px; background: var(--card); color: var(--accent);
        font-size: 11px; line-height: 16px; letter-spacing: .04em; white-space: nowrap; }
      .lab-field > select { width: 100%; min-width: 0; min-height: 38px; padding: 0 .55rem;
        border: 1px solid color-mix(in srgb, var(--accent) 70%, transparent); border-radius: 8px;
        background: var(--card); }
      .lab-field > select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    `;
    document.head.append(style);
  }
  lab.innerHTML = `
    <label class="lab-field" for="lab-model-final"><span>Image model</span>
      <select id="lab-model-final" aria-label="Image model"></select></label>
    <label class="lab-field" for="lab-quality-final"><span>GPT quality</span>
      <select id="lab-quality-final" aria-label="GPT quality"></select></label>
    <label class="lab-field" for="lab-decision-model"><span>Car detection model</span>
      <select id="lab-decision-model" aria-label="Car detection model"></select></label>
    <p class="help" id="lab-summary" aria-live="polite" hidden
       style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></p>`;
  document.body.append(lab);
  for (const select of lab.querySelectorAll('select')) select.style.whiteSpace = 'nowrap';

  const toggle = byId('dev-models');
  const closeLab = () => {
    lab.hidden = true;
    toggle?.setAttribute('aria-expanded', 'false');
  };
  toggle?.addEventListener('click', () => {
    lab.hidden = !lab.hidden;
    if (!lab.hidden) {
      const rect = toggle.getBoundingClientRect();
      lab.style.left = `${Math.max(8, Math.round(rect.left))}px`;
      lab.style.top = `${Math.round(rect.bottom + 8)}px`;
    }
    toggle.setAttribute('aria-expanded', String(!lab.hidden));
  });
  document.addEventListener('pointerdown', (event) => {
    if (lab.hidden || event.target.closest('#model-lab, #dev-models')) return;
    closeLab();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !lab.hidden) closeLab();
  });

  const node = (id) => lab.querySelector(`#${id}`);
  const finalModel = node('lab-model-final');
  for (const model of config.models) {
    const note = imagePrice(model);
    const choice = new Option(`${model.id} · ${note.split(' · ')[0]}${model.available ? '' : ' · unavailable'}`, model.id);
    choice.title = `${model.id} · ${note}${model.note ? ` · ${model.note}` : ''}${model.id === config.finalModel ? ' · studio default' : ''}`;
    choice.disabled = !model.available;
    choice.dataset.family = model.family;
    finalModel.add(choice);
  }
  if ([...finalModel.options].some((option) => option.value === config.finalModel && !option.disabled)) finalModel.value = config.finalModel;
  else {
    // With no lab model configured, the studio's own model still renders here.
    if ([...finalModel.options].every((option) => option.disabled)) finalModel.add(new Option(`Studio default · ${config.finalModel}`, ''), 0);
    finalModel.selectedIndex = [...finalModel.options].findIndex((option) => !option.disabled);
  }

  const finalQuality = node('lab-quality-final');
  for (const [value, tokens, label] of [['low', 272, 'cheapest'], ['medium', 1056, 'more detail'], ['high', 4160, 'most detail']]) {
    const option = new Option(`${value} · ~${(tokens / 272).toFixed(tokens === 272 ? 0 : 1)}×`, value);
    option.title = `GPT quality · ${label} · about ${tokens} output image tokens per 1024² image, ${(tokens / 272).toFixed(1)}× the low cost`;
    finalQuality.add(option);
  }
  finalQuality.value = ['low', 'medium', 'high'].includes(config.imageQuality) ? config.imageQuality : 'low';

  const syncQuality = () => {
    const family = finalModel.selectedOptions[0]?.dataset.family;
    finalQuality.disabled = !labAllowed() || Boolean(family && family !== 'gpt');
  };
  finalModel.addEventListener('change', () => { syncQuality(); labChanged(); });
  finalQuality.addEventListener('change', labChanged);
  lab.addEventListener('lab-access-change', syncQuality);

  const save = (key, select) => {
    try {
      if (select.value) localStorage.setItem(`pitlane.lab.${key}`, select.value);
      else localStorage.removeItem(`pitlane.lab.${key}`);
    } catch { /* private mode */ }
  };
  const restore = (key, select) => {
    try {
      const value = localStorage.getItem(`pitlane.lab.${key}`);
      if (value && [...select.options].some((option) => option.value === value && !option.disabled)) select.value = value;
    } catch { /* private mode */ }
  };
  try {
    localStorage.removeItem('pitlane.lab.quality.preview');
    localStorage.removeItem('pitlane.lab.model.preview');
  } catch { /* private mode */ }
  for (const [key, select] of [['model.final', finalModel], ['quality.final', finalQuality]]) {
    restore(key, select);
    select.addEventListener('change', () => save(key, select));
  }
  syncQuality();

  const decision = node('lab-decision-model');
  decision.add(new Option(`Lab default · ${config.decisionModel}`, ''));
  for (const model of config.decisionModels) {
    const availability = model.available ? '' : model.provider === 'OpenCode Go' ? ' · requires a Go key' : ' · not configured';
    const isDefault = model.id === config.decisionModel ? ' · default' : '';
    const option = new Option(`${model.label} · ${model.provider} · $${model.input}/1M input${isDefault}${availability}`, model.id);
    option.disabled = !model.available;
    decision.add(option);
  }
  try {
    const savedDecision = localStorage.getItem('pitlane.lab.decision');
    if (savedDecision && [...decision.options].some((option) => option.value === savedDecision && !option.disabled)) decision.value = savedDecision;
  } catch { /* private mode */ }
  decision.addEventListener('change', () => {
    try {
      if (decision.value) localStorage.setItem('pitlane.lab.decision', decision.value);
      else localStorage.removeItem('pitlane.lab.decision');
    } catch { /* private mode */ }
    labChanged();
  });

  lab.addEventListener('decision-run', ({ detail: result }) => {
    const stats = result.decisionLab;
    const outcome = result.error || (result.checkPhotos ? Number.isFinite(result.sameModel) ? `same model ${Math.round(result.sameModel * 100)}%` : 'same model unknown' : `${Math.round(result.confidence * 100)}%`);
    const timing = stats?.calls ? ` · ${(stats.milliseconds / 1000).toFixed(1)}s` : '';
    const cost = stats?.calls ? (stats.cost === null ? ' · no usage' : ` · ${usd(stats.cost)}`) : '';
    labSummary.decision = `Dec ${outcome}${cost}${timing}`;
    paintLabSummary();
  });

  lab.addEventListener('image-run', (event) => {
    const detail = event.detail;
    if (!detail?.headers) return;
    const run = {
      model: decodeURIComponent(detail.headers.get('X-Pitlane-Model') ?? ''),
      seconds: detail.headers.get('X-Pitlane-Seconds'),
      cost: detail.headers.get('X-Pitlane-Cost-Usd'),
      basis: detail.headers.get('X-Pitlane-Cost-Basis'),
      quality: detail.headers.get('X-Pitlane-Quality')
    };
    lastRuns.set(detail.output, run);
    const price = run.cost === null || run.cost === undefined ? 'cost n/a' : `~$${Number(run.cost).toFixed(4)}`;
    labSummary.image = `Img ${price}${run.quality ? ` · ${run.quality}` : ''}${run.seconds ? ` · ${run.seconds}s` : ''}`;
    paintLabSummary();
  });

  showModelLab(lab);
}

// ---- Copy log ---------------------------------------------------------------------------

const viewButton = (view) => document.querySelector(`#result-tools [data-view="${view}"]`);
const available = (view) => Boolean(viewButton(view)) && !viewButton(view).hidden && !viewButton(view).disabled;

// Switch the design bay to a view just long enough to read the image it shows, then go back.
function imageOf(view) {
  const current = document.querySelector('#result-tools [data-view][aria-pressed=true]')?.dataset.view ?? 'original';
  viewButton(view).click();
  const src = byId('vehicle').src;
  viewButton(current).click();
  return src;
}

// Single render flow: the render (`sheet`) paired with the source sheet (if multi-view) or original photo.
function pickViews() {
  const renders = available('sheet') ? ['sheet'] : [];
  const original = renders.length && available('sources') ? 'sources' : 'original';
  return { renders, original };
}

const RENDER_LABELS = { sheet: 'RENDER' };
const earlierBuild = (view) => (byId('result-tools')?.dataset.outdated ?? '').split(' ').includes(view);

const runLine = (output, run) => {
  const model = `${run.model || 'model unavailable'}${run.quality ? ` (${run.quality})` : ''}`;
  const seconds = run.seconds ? `${run.seconds} s` : '—';
  const price = run.cost === null || run.cost === undefined
    ? 'no usage returned'
    : `~${usd(run.cost)}${run.basis === 'output-only' ? ' output only' : ''}`;
  return `${RENDER_LABELS[output] ?? output.toUpperCase()} · ${model} · ${seconds} · ${price}`;
};

function buildText(renders) {
  const form = byId('build');
  const parts = categories
    .map((category) => {
      const option = category.options.find(({ id }) => id === form.elements[category.id]?.value);
      const toggled = category.toggle && form.elements[`${category.id}-${category.toggle.id}`]?.checked;
      if (toggled) return `${category.label}: ${option?.label ?? 'Original'} · ${category.toggle.label}`;
      return option && option.id !== 'original' ? `${category.label}: ${option.label}` : null;
    })
    .filter(Boolean);
  const body = BODY_STYLES.find(({ id }) => id === byId('body-style')?.value)?.label ?? 'n/a';
  const vehicle = byId('vehicle-name')?.value.trim() || '—';
  const photoCount = Math.max(1, document.querySelectorAll('.photo-tile').length);
  const final = document.querySelector('input[name=final]:checked')?.value || 'single';
  const layout = { edit: 'Edit photo', single: 'Studio', sheet: `Sheet (${photoCount} photos)`, shoot: 'Studio shoot' }[final] ?? final;
  const lines = [
    `Pitlane Studio log — ${new Date().toLocaleString()}`,
    `Photos: ${photoCount} · Mode: ${layout}`,
    `Body style: ${body} · Make and model: ${vehicle}`
  ];
  const panelPlan = byId('panel-plan');
  if (panelPlan && !panelPlan.hidden && panelPlan.textContent) lines.push(panelPlan.textContent);
  if (renders.some(earlierBuild)) lines.push('Render marked EARLIER BUILD was made before the build below was changed.');
  lines.push('', 'Build:', ...(parts.length ? parts.map((line) => `- ${line}`) : ['- (stock)']));
  const costs = renders.map((view) => lastRuns.get(view)).filter(Boolean);
  if (costs.length) lines.push('', 'Cost:', ...renders.filter((view) => lastRuns.has(view)).map((view) => `- ${runLine(view, lastRuns.get(view))}`));
  return lines.join('\n');
}

async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

async function composeLog(panels, text) {
  const images = await Promise.all(panels.map(({ src }) => loadImage(src)));
  const panelWidth = panels.length > 2 ? 800 : 960;
  const gap = 16;
  const pad = 24;
  const sizes = images.map((image) => ({ w: panelWidth, h: Math.round(image.naturalHeight * panelWidth / image.naturalWidth) }));
  const imagesHeight = Math.max(...sizes.map(({ h }) => h));
  const lines = text.split('\n');
  const lineHeight = 30;
  const width = pad * 2 + panelWidth * panels.length + gap * (panels.length - 1);
  const height = pad + 32 + imagesHeight + pad + lines.length * lineHeight + pad;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#1a211f';
  ctx.font = '600 22px system-ui, sans-serif';
  const top = pad + 32;
  panels.forEach(({ label }, index) => {
    const left = pad + index * (panelWidth + gap);
    ctx.fillText(label, left, pad + 22);
    ctx.drawImage(images[index], left, top, sizes[index].w, sizes[index].h);
  });
  ctx.font = '20px ui-monospace, Consolas, monospace';
  lines.forEach((line, index) => ctx.fillText(line, pad, top + imagesHeight + pad + 22 + index * lineHeight));
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('empty canvas'))), 'image/png'));
}

function flash(button, label) {
  button.textContent = label;
  setTimeout(() => { button.textContent = 'Copy log'; }, 2000);
}

function copyLog(event) {
  const button = event.currentTarget;
  const { renders, original } = pickViews();
  if (!renders.length) {
    flash(button, 'Render first');
    return;
  }
  const text = buildText(renders);
  const panels = [
    { label: 'ORIGINAL', src: imageOf(original) },
    ...renders.map((view) => ({ label: `${RENDER_LABELS[view]}${earlierBuild(view) ? ' · EARLIER BUILD' : ''}`, src: imageOf(view) }))
  ];
  const png = composeLog(panels, text);
  navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => flash(button, 'Log copied'), async (error) => {
    console.warn('Copy log: clipboard failed, downloading instead', error);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await png);
    link.download = `pitlane-log-${Date.now()}.png`;
    link.click();
    URL.revokeObjectURL(link.href);
    flash(button, 'Saved as PNG');
  });
}

// ---- Buttons ----------------------------------------------------------------------------

function addButtons() {
  addDevPanel();
  byId('build').addEventListener('engine-mode-change', () => void syncModelLab());
  void syncModelLab();
  const download = byId('download');
  if (download && !byId('copy-log')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'copy-log';
    button.className = 'float-button';
    button.textContent = 'Copy log';
    button.title = 'Local only: copies the original, the render, and the build as one image';
    button.addEventListener('click', copyLog);
    download.before(button);
  }
}

const ready = () => document.querySelector('#options input[type=radio]');
if (ready()) addButtons();
else new MutationObserver((_, observer) => {
  if (!ready()) return;
  observer.disconnect();
  addButtons();
}).observe(document.body, { childList: true, subtree: true });
