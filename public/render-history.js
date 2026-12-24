import { categories } from './catalog.js';
import { staleRecords } from './views.js';

const byId = (id) => document.getElementById(id);
const dialog = byId('render-history');
const status = byId('render-history-status');
const entry = byId('render-history-entry');
const picker = byId('render-history-picker');
const details = byId('render-history-details');
const image = byId('render-history-image');
const download = byId('render-history-download');
const fullSize = byId('render-history-full');
const openFrame = byId('render-history-open');
const copyButton = byId('render-history-copy');
const applyButton = byId('render-history-apply');
const clearButton = byId('render-history-clear');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
let database;
let records = [];
let imageUrl;
let refreshId = 0;
let selectNewest = false;

function openHistory() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('pitlane-render-history', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('renders', { keyPath: 'id', autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function historyRequest(mode, operate) {
  const db = await openHistory();
  return new Promise((resolve, reject) => {
    let request;
    let transaction;
    try {
      transaction = db.transaction('renders', mode);
      request = operate(transaction.objectStore('renders'));
    } catch (error) {
      reject(error);
      return;
    }
    // A helper may delete many keys and return nothing: `request` is undefined there, and reading
    // `.result` off it would throw inside oncomplete and leave the promise pending for ever.
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error ?? request?.error);
  });
}

// Renders are full-size PNGs, so the log is pruned to the newest ones: a browser that fills up
// stops saving silently, which looks like a broken history.
const MAX_RECORDS = 40;

const decodeModel = (value) => {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export async function saveRender(blob, headers, { output, final, vehicle, parts }) {
  const costBasis = headers.get('X-Pitlane-Cost-Basis');
  const record = {
    blob, output, final, vehicle, parts, createdAt: Date.now(),
    model: decodeModel(headers.get('X-Pitlane-Model')),
    seconds: headers.get('X-Pitlane-Seconds'),
    cost: headers.get('X-Pitlane-Cost-Usd'),
    // GPT models take a quality setting; MAI and FLUX have none, so the header is absent there.
    quality: headers.get('X-Pitlane-Quality'),
    outputOnly: costBasis === 'output-only'
  };
  const save = () => historyRequest('readwrite', (store) => store.add(record));
  try {
    await save();
  } catch (error) {
    // Only a full store is worth fixing by dropping old renders; any other failure would throw
    // again and would have cost the log ten records for nothing.
    if (error?.name !== 'QuotaExceededError') throw error;
    await pruneOldest(MAX_RECORDS - 10);
    await save();
  }
  // The trailing prune is housekeeping: a failure there must not report the saved render as lost.
  await pruneOldest(MAX_RECORDS).catch(() => {});
  selectNewest = true;
  if (dialog.open) void refreshHistory();
}

// Delete the oldest records beyond the newest `keep`. The caller says how many to KEEP: passing
// the cap itself prunes nothing, and 30 keeps the newest thirty. (This used to read the argument
// as "how many to drop", which deleted the whole log on every save.)
async function pruneOldest(keep = MAX_RECORDS) {
  const keys = await historyRequest('readonly', (store) => store.getAllKeys());
  const stale = staleRecords(keys, keep);
  if (!stale.length) return;
  await historyRequest('readwrite', (store) => {
    for (const key of stale) store.delete(key);
    return undefined;
  });
}

function clearImage() {
  image.removeAttribute('src');
  download.removeAttribute('href');
  openFrame.removeAttribute('href');
  fullSize.removeAttribute('href');
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = undefined;
}

const FINAL_LABELS = { edit: 'Edit photo', single: 'Studio', sheet: 'Sheet', shoot: 'Studio shoot' };
const typeLabel = (record) => FINAL_LABELS[record.final] ?? ((record.output === 'sheet' || record.output === 'final')
  ? 'Final'
  : record.output === 'preview' ? 'Preview' : 'Render');

// The parts as the client reads them. A record stores the chosen values; the labels come from the
// catalog. Renders saved before that keep their plain text, and one older still has neither, which
// is a different thing from a stock build and is said differently in the log.
function buildSummary(record) {
  if (record.parts) {
    return {
      lines: categories.map((category) => {
        const key = record.parts[category.id] ?? 'original';
        // A client product replaces the category with `value#part:name:size:time`; the image cannot
        // be restored from a log, but the build must still say the part was there.
        if (String(key).includes('#')) return `${category.label}: Your product photo`;
        const option = category.options.find(({ id }) => id === key.replace(/\+$/, ''));
        if (!option) return null;
        if (category.toggle && key.endsWith('+')) return `${category.label}: ${option.label} - ${category.toggle.label}`;
        return option.id === 'original' ? null : `${category.label}: ${option.label}`;
      }).filter(Boolean),
      stored: true,
    };
  }
  if (Array.isArray(record.build) && record.build.length) return { lines: record.build, stored: true };
  return { lines: [], stored: false };
}

// One line per saved render: model with its effort, time and cost, the same reading the row above
// the image gives.
const costLine = (record) => {
  const cost = record.cost == null ? 'Cost unavailable'
    : `Est. $${record.cost} USD${record.outputOnly ? ' (output only)' : ''}`;
  // The header carries GPT Image's quality tier, not a reasoning effort.
  const model = `${record.model || 'Model unavailable'}${record.quality ? `, ${record.quality} quality` : ''}`;
  return [model, record.seconds ? `${record.seconds} s` : '', cost]
    .filter(Boolean).join(' - ');
};

// The log pasted into a chat carries the render itself and the build, one image, no original photo.
// The panel header already names the render, so the text block starts with the date.
function logLines(record) {
  const lines = [
    dateFormat.format(record.createdAt),
    costLine(record),
    ''
  ];
  const summary = buildSummary(record);
  const build = summary.lines.length ? summary.lines
    : [summary.stored ? '(stock build, every part on Original)' : 'not stored with this render (saved before the build was kept)'];
  lines.push('Build:', ...build.map((line) => `- ${line}`));
  return lines;
}

async function composeLog(record) {
  const bitmap = await createImageBitmap(record.blob);
  const panelWidth = 960;
  const panelHeight = Math.round(bitmap.height * panelWidth / bitmap.width);
  const lines = logLines(record);
  const pad = 24;
  const headerHeight = 34;
  const lineHeight = 30;
  const canvas = document.createElement('canvas');
  canvas.width = pad * 2 + panelWidth;
  canvas.height = pad + headerHeight + panelHeight + pad + lines.length * lineHeight + pad;
  const context = canvas.getContext('2d');
  try {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#1a211f';
    context.font = '600 22px system-ui, sans-serif';
    context.fillText(`${typeLabel(record).toUpperCase()} #${record.id} - ${record.vehicle || 'Client car'}`, pad, pad + 22);
    context.drawImage(bitmap, pad, pad + headerHeight, panelWidth, panelHeight);
    context.font = '20px ui-monospace, Consolas, monospace';
    lines.forEach((line, index) => context.fillText(line, pad, pad + headerHeight + panelHeight + pad + 22 + index * lineHeight));
  } finally {
    bitmap.close();
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('empty canvas'))), 'image/png'));
}

// The build as the form understands it. New renders store the chosen values; an older one only kept
// the lines written on the log, so those are read back through the catalog labels.
function partsFrom(record) {
  if (record.parts) return record.parts;
  if (!Array.isArray(record.build) || !record.build.length) return null;
  const parts = {};
  for (const line of record.build) {
    const at = line.indexOf(': ');
    if (at < 0) continue;
    const category = categories.find((entry) => entry.label === line.slice(0, at));
    if (!category) continue;
    const value = line.slice(at + 2);
    const option = category.options.find((entry) => value === entry.label
      || (category.toggle && value === `${entry.label} - ${category.toggle.label}`));
    if (!option) continue;
    parts[category.id] = option.id + (category.toggle && value !== option.label ? '+' : '');
  }
  return Object.keys(parts).length ? parts : null;
}

// The build of the newest render, for the dev page's "Apply last build" button.
// Reads only the newest record via a reverse cursor instead of loading all saved PNG Blobs.
export async function latestBuild() {
  const db = await openHistory();
  const newest = await new Promise((resolve, reject) => {
    let settled = false;
    try {
      const transaction = db.transaction('renders', 'readonly');
      const request = transaction.objectStore('renders').openCursor(null, 'prev');
      request.onsuccess = () => {
        if (settled) return;
        settled = true;
        resolve(request.result?.value ?? null);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        reject(request.error);
      };
      transaction.onabort = () => {
        if (settled) return;
        settled = true;
        reject(transaction.error ?? request.error);
      };
    } catch (error) {
      reject(error);
    }
  });
  return newest ? partsFrom(newest) : null;
}

// The build alone, as text: the lines the client can paste into a message or a spreadsheet.
const flashTimers = new WeakMap();
const defaultLabels = new WeakMap([[copyButton, 'Copy log'], [applyButton, 'Apply build'], [clearButton, 'Clear history']]);
function flash(button, label) {
  const span = button.querySelector('span');
  span.textContent = label;
  clearTimeout(flashTimers.get(button));
  flashTimers.set(button, setTimeout(() => { span.textContent = defaultLabels.get(button); }, 2000));
}

function showEntry() {
  clearImage();
  const record = records.find(({ id }) => String(id) === picker.value);
  entry.hidden = download.hidden = fullSize.hidden = openFrame.hidden = !record;
  copyButton.hidden = applyButton.hidden = clearButton.hidden = !records.length;
  if (!record) return;
  // Older records have no cost or time at all; `== null` covers both null and undefined so the
  // line never reads "Est. $undefined USD".
  const cost = record.cost == null ? 'Cost unavailable' : `Est. $${record.cost} USD${record.outputOnly ? ' (output only)' : ''}`;
  const time = record.seconds ? `, ${record.seconds} s` : '';
  details.textContent = `${record.model || 'Model unavailable'}${record.quality ? `, ${record.quality} quality` : ''}${time}, ${cost}`;
  if (!record.blob) {
    // A record whose image could not be stored still lists; it just has nothing to show. The
    // picker stays visible, or the dialog would have no way back to another render.
    details.textContent += ' - preview not stored';
    image.hidden = openFrame.hidden = download.hidden = fullSize.hidden = copyButton.hidden = true;
    return;
  }
  image.hidden = false;
  openFrame.hidden = fullSize.hidden = false;
  imageUrl = URL.createObjectURL(record.blob);
  image.src = imageUrl;
  // The image opens at full size in its own tab: the dialog shows it fitted, never at 100%.
  openFrame.href = imageUrl;
  fullSize.href = imageUrl;
  download.href = imageUrl;
  download.download = `pitlane-${typeLabel(record).toLowerCase().replaceAll(' ', '-')}-${record.id}.png`;
}

async function refreshHistory() {
  const id = ++refreshId;
  try {
    const saved = await historyRequest('readonly', (store) => store.getAll());
    if (id !== refreshId || !dialog.open) return;
    records = saved.reverse();
    const selected = picker.value;
    picker.replaceChildren(...records.map((record) => new Option(
      `#${record.id}, ${typeLabel(record)}, ${record.vehicle || 'Client car'}, ${dateFormat.format(record.createdAt)}`, record.id
    )));
    // A render saved while the dialog is open becomes the one on screen, so the log shown is the
    // render that was just made instead of whatever was selected before.
    if (selectNewest && records.length) picker.value = records[0].id;
    else if (records.some(({ id: key }) => String(key) === selected)) picker.value = selected;
    selectNewest = false;
    showEntry();
    status.textContent = records.length ? 'Saved in this browser.' : 'No renders saved yet. Generate a render to start your history.';
  } catch {
    if (id !== refreshId) return;
    status.textContent = 'Could not open render history in this browser.';
  }
}

byId('open-render-history').addEventListener('click', () => {
  status.textContent = 'Loading render history…';
  dialog.showModal();
  void refreshHistory();
});
picker.addEventListener('change', showEntry);
// The wheel steps through saved renders without clicking the select first. One entry per notch:
// Chrome sends about 100 px, or 3 lines, for one, so the deltas are summed before stepping. At
// either end the dialog keeps its own scrolling, so the pointer over the last entry is not a dead
// zone.
let wheelStep = 0;
picker.addEventListener('wheel', (event) => {
  if (event.ctrlKey || event.metaKey || !picker.options.length) return;
  const edge = picker.selectedIndex + (event.deltaY > 0 ? 1 : -1);
  if (edge < 0 || edge >= picker.options.length) {
    wheelStep = 0;
    return;
  }
  event.preventDefault();
  wheelStep += event.deltaY;
  if (Math.abs(wheelStep) < (event.deltaMode === 1 ? 3 : 100)) return;
  picker.selectedIndex += Math.sign(wheelStep);
  wheelStep = 0;
  picker.dispatchEvent(new Event('change'));
}, { passive: false });
copyButton.addEventListener('click', async () => {
  if (!records.length) {
    flash(copyButton, 'Nothing saved');
    return;
  }
  const record = records.find(({ id }) => String(id) === picker.value) ?? records[0];
  // The clipboard write starts inside the click, with the promise already in hand, so the browser
  // keeps the permission. Image only: with a text copy alongside, chat inputs paste the text and
  // drop the picture, and the build is written on the picture already.
  const png = composeLog(record);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    flash(copyButton, 'Log copied');
  } catch {
    // Clipboard blocked: save the same image so it can be dragged into the chat.
    const saved = await png.catch(() => null);
    if (!saved) {
      flash(copyButton, 'Could not copy');
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(saved);
    link.download = `pitlane-log-${record.id}.png`;
    link.click();
    URL.revokeObjectURL(link.href);
    flash(copyButton, 'Saved as PNG');
  }
});
applyButton.addEventListener('click', () => {
  const record = records.find(({ id }) => String(id) === picker.value) ?? records[0];
  const parts = record ? partsFrom(record) : null;
  if (!parts) {
    flash(applyButton, 'No build saved');
    return;
  }
  // The studio answers by marking the detail: a render in progress blocks it, and a part the catalog
  // no longer has leaves the build incomplete.
  const detail = { parts, result: '' };
  document.dispatchEvent(new CustomEvent('history-apply-build', { detail }));
  flash(applyButton, { applied: 'Build applied', partial: 'Applied in part', busy: 'Wait for the render' }[detail.result] ?? 'Reload the page');
});
// Clearing is the one action here that throws work away, so it takes two presses: the first arms
// it, the second inside the flash's 2 s deletes every saved render in this browser. The two
// windows are the same on purpose: once the label reads "Clear history" again, a press must never
// delete anything.
const CLEAR_ARM_MS = 2000;
let clearArmedAt = 0;
clearButton.addEventListener('click', async () => {
  if (!records.length) return;
  const now = Date.now();
  if (now - clearArmedAt > CLEAR_ARM_MS) {
    clearArmedAt = now;
    flash(clearButton, 'Press again to clear');
    return;
  }
  clearArmedAt = 0;
  try {
    await historyRequest('readwrite', (store) => store.clear());
  } catch {
    flash(clearButton, 'Could not clear');
    return;
  }
  selectNewest = false;
  void refreshHistory();
});
dialog.addEventListener('close', () => {
  refreshId += 1;
  records = [];
  picker.replaceChildren();
  clearImage();
  entry.hidden = download.hidden = copyButton.hidden = applyButton.hidden = clearButton.hidden = true;
});
