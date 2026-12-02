const byId = (id) => document.getElementById(id);
const dialog = byId('render-history');
const status = byId('render-history-status');
const entry = byId('render-history-entry');
const picker = byId('render-history-picker');
const details = byId('render-history-details');
const image = byId('render-history-image');
const download = byId('render-history-download');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
let database;
let records = [];
let imageUrl;
let refreshId = 0;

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
    const transaction = db.transaction('renders', mode);
    const request = operate(transaction.objectStore('renders'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? request.error);
  });
}

export async function saveRender(blob, headers, { output, vehicle }) {
  const model = headers.get('X-Pitlane-Model');
  const costBasis = headers.get('X-Pitlane-Cost-Basis');
  await historyRequest('readwrite', (store) => store.add({
    blob, output, vehicle, createdAt: Date.now(),
    model: model ? decodeURIComponent(model) : '',
    seconds: headers.get('X-Pitlane-Seconds'),
    cost: headers.get('X-Pitlane-Cost-Usd'),
    outputOnly: costBasis === 'output-only', local: costBasis === 'local'
  }));
  if (dialog.open) void refreshHistory();
}

function clearImage() {
  image.removeAttribute('src');
  download.removeAttribute('href');
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = undefined;
}

const typeLabel = (record) => record.output === 'sheet' ? 'Final' : 'Preview';

function showEntry() {
  clearImage();
  const record = records.find(({ id }) => String(id) === picker.value);
  entry.hidden = download.hidden = !record;
  if (!record) return;
  const cost = record.local ? 'Local · no API charge' : record.cost === null ? 'Cost unavailable' : `Est. $${record.cost} USD${record.outputOnly ? ' (output only)' : ''}`;
  const time = record.seconds === null ? '' : ` · ${record.seconds} s`;
  details.textContent = `${record.model || 'Model unavailable'}${time} · ${cost}`;
  imageUrl = URL.createObjectURL(record.blob);
  image.src = imageUrl;
  download.href = imageUrl;
  download.download = `pitlane-${typeLabel(record).toLowerCase()}-${record.id}.png`;
}

async function refreshHistory() {
  const id = ++refreshId;
  try {
    const saved = await historyRequest('readonly', (store) => store.getAll());
    if (id !== refreshId) return;
    records = saved.reverse();
    const selected = picker.value;
    picker.replaceChildren(...records.map((record) => new Option(
      `${typeLabel(record)} · ${record.vehicle || 'Client car'} · ${dateFormat.format(record.createdAt)}`, record.id
    )));
    if (records.some(({ id: key }) => String(key) === selected)) picker.value = selected;
    showEntry();
    status.textContent = records.length ? 'Saved in this browser.' : 'No renders saved yet. Generate a preview or final to start your history.';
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
dialog.addEventListener('close', () => {
  refreshId += 1;
  records = [];
  picker.replaceChildren();
  clearImage();
  entry.hidden = download.hidden = true;
});
