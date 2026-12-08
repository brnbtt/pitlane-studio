// Dev tools, loaded only by /dev.html; the normal design bay at / never loads this file.
// - a DEV pill in the top bar: one button applies the build of the newest render in the history,
//   and Models opens the Model lab when the server allows it;
// - "Copy log": copies one image with the original, the preview and the final (when made) and the
//   build written out, ready to paste into a chat (image only, so the chat keeps the picture).
import { BODY_STYLES, categories } from './catalog.js';
import { latestBuild } from './render-history.js';

const byId = (id) => document.getElementById(id);
// What the server said each render cost, keyed by view, for the DEV line and the Copy log.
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
      padding: .2rem .25rem .2rem .2rem;
      border: 1px solid var(--line); border-radius: 999px;
      background: var(--card);
      color: var(--ink); font-size: .8125rem; white-space: nowrap;
    }
    /* A branded tag, not muted text: solid lime, dark ink, the studio's three-slash mark. */
    .dev-chip {
      display: inline-flex; align-items: center; gap: .3rem;
      height: 24px; padding: 0 .55rem 0 .45rem; border-radius: 999px;
      background: var(--accent); color: var(--on-accent);
      font-family: var(--display, inherit); font-size: .75rem; font-weight: 800; font-style: italic;
      letter-spacing: .04em; line-height: 1; text-transform: uppercase;
    }
    .dev-chip svg { width: 15px; height: 9px; fill: currentColor; }
    .dev-sep { width: 1px; height: 16px; margin: 0 .1rem; background: var(--line); }
    .dev-action {
      min-height: 28px; padding: .2rem .6rem; border: 0; border-radius: 999px;
      background: none; color: var(--ink); font: inherit; font-size: .8125rem; font-weight: 550; cursor: pointer;
    }
    .dev-action:hover { background: var(--surface); }
    .dev-action[aria-expanded=true] { background: var(--accent); color: var(--on-accent); }
    /* The Sample concept stamp doubles as a button on this page (addSampleStamp). */
    .view-stamp.dev-sample { pointer-events: auto; cursor: pointer; transition: background .15s ease; }
    .view-stamp.dev-sample:hover { background: var(--accent); }
    .view-stamp.dev-sample:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .view-stamp.dev-sample[data-loading] { cursor: progress; opacity: .7; }
    /* The top bar has no room left at this width: hide the pill (and its lab) instead of overflowing. */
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
    <span class="dev-chip"><svg viewBox="0 0 36 20" aria-hidden="true"><path d="M7 2h5.5L6 18H.5zM17 2h5.5L16 18h-5.5zM27 2h5.5L26 18h-5.5z"/></svg>DEV</span>
    <span class="dev-sep" aria-hidden="true"></span>
    <button type="button" class="dev-action" id="dev-last-build" title="Replace the current build with the newest one in the render history">Apply last build</button>
    <button type="button" class="dev-action" id="dev-models" aria-expanded="false" aria-controls="model-lab" hidden>Models</button>`;
  // In the top bar, between the history buttons and the engine controls: out of the way of the
  // build sheet and the render buttons.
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
      setTimeout(() => { lastBuild.textContent = 'Apply last build'; }, 2000);
      return;
    }
    applyBuild(parts, 'Last build');
    lastBuild.textContent = 'Build applied';
    setTimeout(() => { lastBuild.textContent = 'Apply last build'; }, 2000);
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
  for (const id of ['lab-model-final', 'lab-model-preview', 'lab-quality-final']) {
    lab.querySelector(`#${id}`).disabled = !allowed;
  }
  lab.querySelector('#lab-decision-model').disabled = !allowed || !labRecognition();
  lab.dispatchEvent(new Event('lab-access-change'));
  lab.dispatchEvent(new Event('recognition-state-change'));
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
  if (price.flat) return `$${price.flat.toFixed(2)} ${generationOnly ? 'per generation' : 'per edit'}`;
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
    'background:var(--card)', 'box-shadow:var(--shadow)'
  ].join(';');
  // The label sits on the border, like an outlined field: it is a legend cut into the frame.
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
    <label class="lab-field" for="lab-model-final"><span>Final render model</span>
      <select id="lab-model-final" aria-label="Final render model"></select></label>
    <label class="lab-field" for="lab-quality-final"><span>Final quality</span>
      <select id="lab-quality-final" aria-label="Final GPT quality"></select></label>
    <label class="lab-field" for="lab-model-preview"><span>Preview model</span>
      <select id="lab-model-preview" aria-label="Preview model"></select></label>
    <label class="lab-field" for="lab-decision-model"><span>Vehicle decision model</span>
      <select id="lab-decision-model" aria-label="Vehicle decision model"></select></label>
    <p class="help" id="lab-summary" aria-live="polite" hidden
       style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis"></p>`;
  document.body.append(lab);
  // A select must never wrap its own option text: the chosen value stays on one line and is
  // ellipsized, even where the platform renders the new customisable select.
  for (const select of lab.querySelectorAll('select')) select.style.whiteSpace = 'nowrap';
  const toggle = byId('dev-models');
  const closeLab = () => {
    lab.hidden = true;
    toggle?.setAttribute('aria-expanded', 'false');
  };
  toggle?.addEventListener('click', () => {
    lab.hidden = !lab.hidden;
    if (!lab.hidden) {
      // Open right under the Models button, wherever it sits in the top bar.
      const rect = toggle.getBoundingClientRect();
      lab.style.left = `${Math.max(8, Math.round(rect.left))}px`;
      lab.style.top = `${Math.round(rect.bottom + 8)}px`;
    }
    toggle.setAttribute('aria-expanded', String(!lab.hidden));
  });
  // A press anywhere else closes the panel, so it never hangs over the studio.
  document.addEventListener('pointerdown', (event) => {
    if (lab.hidden || event.target.closest('#model-lab, #dev-models')) return;
    closeLab();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !lab.hidden) closeLab();
  });
  const node = (id) => lab.querySelector(`#${id}`);
  // Two pickers, because the studio renders twice with different jobs: the final is the deliverable
  // and the preview is the fast sketch. Each starts on the studio default for its own button.
  // Short labels: the picker's own label already says whether it is the final or the preview, so
  // the option carries only the model and its price, and the full cost note moves to the tooltip.
  // A long option would otherwise wrap inside the control.
  // One entry per model, with the studio's own already selected: a "Default" row repeating the
  // model name only added a second, identical line to the open list.
  const fillModels = (select, fallback, which) => {
    for (const model of config.models) {
      const note = imagePrice(model);
      const choice = new Option(`${model.id} · ${note.split(' · ')[0]}${model.available ? '' : ' · unavailable'}`, model.id);
      choice.title = `${model.id} · ${note}${model.id === fallback ? ` · studio default for the ${which.toLowerCase()}` : ''}`;
      choice.disabled = !model.available;
      choice.dataset.family = model.family;
      select.add(choice);
    }
    if ([...select.options].some((option) => option.value === fallback && !option.disabled)) select.value = fallback;
    else select.selectedIndex = [...select.options].findIndex((option) => !option.disabled);
  };
  const finalModel = node('lab-model-final');
  const previewModel = node('lab-model-preview');
  fillModels(finalModel, config.finalModel, 'Final');
  fillModels(previewModel, config.previewModel, 'Preview');
  // Quality is the GPT models' effort: more output tokens buy finer detail at a higher cost. MAI and
  // FLUX have no such setting. Each button has its own, so the final's effort sits under the final
  // model instead of under the preview.
  // GPT quality buys output image tokens, so the cost tracks them: 272 at low, 1,056 at medium and
  // 4,160 at high for a 1024² image, against the table's per-token output rate. The multiplier is
  // those tokens over low, which is the part of the bill the quality changes; input tokens stay the
  // same and add a fixed amount on top.
  const fillQuality = (select, which) => {
    for (const [value, tokens, label] of [['low', 272, 'cheapest'], ['medium', 1056, 'more detail'], ['high', 4160, 'most detail']]) {
      const option = new Option(`${value} · ~${(tokens / 272).toFixed(tokens === 272 ? 0 : 1)}×`, value);
      option.title = `${which} quality · ${label} · about ${tokens} output image tokens per 1024² image, ${(tokens / 272).toFixed(1)}× the low cost`;
      select.add(option);
    }
    select.value = ['low', 'medium', 'high'].includes(config.imageQuality) ? config.imageQuality : 'low';
  };
  const finalQuality = node('lab-quality-final');
  fillQuality(finalQuality, 'Final');
  // The preview is a sketch and always renders at the lowest quality, so it has no picker.
  const syncQuality = () => {
    const family = finalModel.selectedOptions[0]?.dataset.family;
    finalQuality.disabled = !labAllowed() || Boolean(family && family !== 'gpt');
  };
  for (const select of [finalModel, previewModel]) select.addEventListener('change', () => { syncQuality(); labChanged(); });
  finalQuality.addEventListener('change', labChanged);
  lab.addEventListener('lab-access-change', syncQuality);
  // The picks are remembered in this browser, so a dev changes a model once and keeps it without
  // editing .env for every session. Only /dev.html renders honour them.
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
  // A quality saved for the preview by an older build is no longer used.
  try { localStorage.removeItem('pitlane.lab.quality.preview'); } catch { /* private mode */ }
  const saved = [['model.final', finalModel], ['quality.final', finalQuality], ['model.preview', previewModel]];
  for (const [key, select] of saved) {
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
        const outcome = result.error || (result.checkPhotos ? `same model ${Math.round(result.sameModel * 100)}%` : `${Math.round(result.confidence * 100)}%`);
    const timing = stats?.calls ? ` · ${(stats.milliseconds / 1000).toFixed(1)}s` : '';
    const cost = stats?.calls ? (stats.cost === null ? ' · no usage' : ` · ${usd(stats.cost)}`) : '';
    labSummary.decision = `Dec ${outcome}${cost}${timing}`;
    paintLabSummary();
  });
  // The studio dispatches this on the lab element itself for every render, so the image spend lands
  // on the same line as the decision spend.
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
    const price = run.cost === null || run.cost === undefined ? 'cost n/a'
      : run.basis === 'local' ? 'local'
        : `~$${Number(run.cost).toFixed(4)}`;
    const label = (RENDER_LABELS[detail.output] ?? detail.output).toLowerCase();
    labSummary.image = `Img ${label} ${price}${run.quality ? ` · ${run.quality}` : ''}${run.seconds ? ` · ${run.seconds}s` : ''}`;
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

// Every render made so far: the preview and the final, in that order. The original is the
// source sheet when the final was built from several photos.
function pickViews() {
  const renders = ['preview', 'sheet'].filter(available);
  const original = renders.includes('sheet') && available('sources') ? 'sources' : 'original';
  return { renders, original };
}

const RENDER_LABELS = { preview: 'PREVIEW', sheet: 'FINAL' };
// The design bay lists the renders made with a build that has since changed.
const earlierBuild = (view) => (byId('result-tools')?.dataset.outdated ?? '').split(' ').includes(view);

// ---- Render cost -------------------------------------------------------------------------
// The server prices each render from the model table (image-model-lab.js) and returns the result
// in headers, so the dev page can show the real number instead of a guess. GPT models have no
// per-image table: without token usage there is nothing to estimate and the line says so.
const runLine = (output, run) => {
  const model = `${run.model || 'model unavailable'}${run.quality ? ` (${run.quality})` : ''}`;
  const seconds = run.seconds ? `${run.seconds} s` : '—';
  const price = run.cost === null ? 'no usage returned'
    : run.basis === 'local' ? 'local · no API charge'
      : `~${usd(run.cost)}${run.basis === 'output-only' ? ' output only' : ''}`;
  return `${RENDER_LABELS[output] ?? output.toUpperCase()} · ${model} · ${seconds} · ${price}`;
};

// The buttons show the number; the Copy log keeps it per render so two logs can be compared. The
// image spend for the Model lab line is written by the listener inside the lab panel itself.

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
  const plan = document.querySelector('input[name=plan]:checked')?.value;
  const final = photoCount < 2 ? 'single photo' : plan === 'four' ? 'Four views' : 'Your photos';
  const lines = [
    `Pitlane Studio log — ${new Date().toLocaleString()}`,
    `Renders: ${renders.map((view) => (view === 'sheet' ? 'Final' : 'Preview')).join(' + ')} · Photos: ${photoCount} · Final mode: ${final}`,
    `Body style: ${body} · Make and model: ${vehicle}`
  ];
  const panelPlan = byId('panel-plan');
  if (panelPlan && !panelPlan.hidden && panelPlan.textContent) lines.push(panelPlan.textContent);
  if (renders.some(earlierBuild)) lines.push('Renders marked EARLIER BUILD were made before the build below was changed.');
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

// Original and every render side by side, the build written underneath, on one PNG.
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
  // The clipboard write starts inside the click, with promises, so the browser keeps the permission.
  // Image only: with a text copy alongside, chat inputs paste the text and drop the image.
  // The build is already written on the image.
  navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => flash(button, 'Log copied'), async (error) => {
    // Fallback: save the log image so it can still be dragged into the chat.
    console.warn('Copy log: clipboard failed, downloading instead', error);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await png);
    link.download = `pitlane-log-${Date.now()}.png`;
    link.click();
    URL.revokeObjectURL(link.href);
    flash(button, 'Saved as PNG');
  });
}

// ---- Sample concept --------------------------------------------------------------------
// While no photo is loaded the stage shows the sample car with a "Sample concept" stamp. Here the
// stamp is a button: it loads that same image as the car photo, so a render can run without
// picking a file. It goes through the normal photo input, like an upload.
const SAMPLE_STAMP = 'Sample concept';

async function useSamplePhoto() {
  const stamp = byId('view-stamp');
  const input = byId('photo');
  if (!stamp || !input || input.disabled) return;
  if (stamp.textContent.trim() !== SAMPLE_STAMP || stamp.dataset.loading) return;
  stamp.dataset.loading = 'true';
  stamp.setAttribute('aria-busy', 'true');
  try {
    const source = byId('vehicle')?.getAttribute('src') || '/studio-coupe.webp';
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const name = source.split('/').pop().split('?')[0] || 'sample.webp';
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], name, { type: blob.type || 'image/webp' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    // Hold the lock until the studio has taken the photo: loading, decoding and the detection it
    // starts all run after the dispatch, and a second click in that window would send a second
    // paid recognition call for the same image.
    await new Promise((resolve) => {
      const started = Date.now();
      const settle = () => {
        const taken = stamp.textContent.trim() !== SAMPLE_STAMP || byId('photo-count')?.textContent.trim() !== '0 / 4';
        if (taken || Date.now() - started > 8000) resolve();
        else setTimeout(settle, 120);
      };
      settle();
    });
  } catch (error) {
    console.warn('Sample concept: could not load the sample photo', error);
  } finally {
    delete stamp.dataset.loading;
    stamp.removeAttribute('aria-busy');
  }
}

function addSampleStamp() {
  const stamp = byId('view-stamp');
  if (!stamp || stamp.dataset.devSample) return;
  stamp.dataset.devSample = 'true';
  const sync = () => {
    const sample = stamp.textContent.trim() === SAMPLE_STAMP;
    stamp.classList.toggle('dev-sample', sample);
    if (sample) {
      stamp.setAttribute('role', 'button');
      stamp.setAttribute('aria-label', 'Use the sample car as the photo');
      stamp.tabIndex = 0;
      stamp.title = 'Dev: use this sample car as the photo';
    } else {
      stamp.removeAttribute('role');
      stamp.removeAttribute('aria-label');
      stamp.removeAttribute('tabindex');
      stamp.removeAttribute('title');
    }
  };
  stamp.addEventListener('click', () => void useSamplePhoto());
  stamp.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void useSamplePhoto();
  });
  new MutationObserver(sync).observe(stamp, { childList: true, characterData: true, subtree: true });
  sync();
}

// ---- Buttons ----------------------------------------------------------------------------

function addButtons() {
  addDevPanel();
  addSampleStamp();
  byId('build').addEventListener('engine-mode-change', () => void syncModelLab());
  void syncModelLab();
  const download = byId('download');
  if (download && !byId('copy-log')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'copy-log';
    button.className = 'ghost-button';
    button.textContent = 'Copy log';
    button.title = 'Local only: copies the original, the preview and the final (when made) and the build as one image';
    button.addEventListener('click', copyLog);
    download.before(button);
  }
}

// app.js builds the menu on load; wait until the parts exist.
const ready = () => document.querySelector('#options input[type=radio]');
if (ready()) addButtons();
else new MutationObserver((_, observer) => {
  if (!ready()) return;
  observer.disconnect();
  addButtons();
}).observe(document.body, { childList: true, subtree: true });
