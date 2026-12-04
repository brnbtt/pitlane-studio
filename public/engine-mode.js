const byId = (id) => document.getElementById(id);
const modeKey = 'pitlane-engine-mode';
const amount = new Intl.NumberFormat(undefined, { style: 'unit', unit: 'gigabyte', maximumFractionDigits: 2 });
const gigabytes = (bytes) => amount.format(bytes / 1e9);

const accessMessages = {
  unrequested: 'Foundry needs approval from the studio owner. Enter your name to request access.',
  pending: 'Access requested. Waiting for the studio owner to approve it.',
  denied: 'The studio owner declined this request. You can send a new one.',
  revoked: 'The studio owner revoked access for this request. You can send a new one.',
  offline: 'Foundry access is offline. Refresh access to try again.'
};

async function json(url, options, fallback) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || fallback);
  return data;
}

export function createEngineMode(onChange) {
  let mode = 'foundry';
  try { if (localStorage.getItem(modeKey) === 'local') mode = 'local'; } catch {}

  const buttons = document.querySelectorAll('[data-engine]');
  const engineStatus = byId('engine-status');
  const localPanel = byId('local-engine');
  const retry = byId('local-retry');
  const foundryPanel = byId('foundry-access');
  const accessForm = byId('foundry-access-form');
  const nameInput = byId('foundry-name');
  const send = byId('foundry-send');
  const refresh = byId('foundry-refresh');

  let local;
  let localRequest;
  let localError = '';
  let foundry;
  let foundryBusy = false;
  let foundryError = '';
  let requesting = false;
  let requestError = '';
  let poll;

  function text(id, value) {
    const node = byId(id);
    if (node.textContent !== value) node.textContent = value;
  }

  function showLocal() {
    const installing = !localError && local?.supported && local.state === 'installing';
    const ready = !localError && !localRequest?.setup && local?.supported === true && local.state === 'ready';
    const hasTotal = Number.isFinite(local?.total) && local.total > 0;
    const downloaded = Math.max(0, local?.downloaded || 0);
    let message = 'Checking local setup…';
    if (localError) message = localError;
    else if (ready) message = 'Local models are ready. Photos are processed on this device.';
    else if (localRequest?.setup && !installing) message = 'Starting local setup…';
    else if (local?.supported === false) message = local.message || 'Automatic Local setup is available on Windows x64.';
    else if (installing) message = hasTotal && downloaded >= local.total ? 'Finishing Local setup…' : 'Downloading the Local runtime and models…';
    else if (local?.state === 'error') message = local.message || 'Local setup failed. Try again.';
    else if (local?.state === 'missing') message = `Download the runtime, models, and car catalog to use Local mode${hasTotal ? ` (${gigabytes(local.total)} for a fresh setup)` : ''}.`;
    text('local-engine-message', message);

    const progress = byId('local-download');
    byId('local-progress').hidden = !installing;
    if (installing && hasTotal) {
      progress.max = local.total;
      progress.value = downloaded;
      const percent = Math.min(100, Math.floor(100 * downloaded / local.total));
      text('local-download-size', `${gigabytes(downloaded)} of ${gigabytes(local.total)} · ${percent}%`);
    } else {
      progress.removeAttribute('value');
      text('local-download-size', '');
    }
    text('local-catalog-progress', installing ? (local.catalogProgress || '') : '');

    const models = byId('local-models');
    models.hidden = !local?.supported || !local.models;
    const rows = [];
    if (!models.hidden) {
      for (const [label, model] of [['Preview', local.models.preview], ['Final', local.models.sheet], ['Vehicle detection', local.models.decision]]) {
        if (!model) continue;
        const term = document.createElement('dt');
        const definition = document.createElement('dd');
        term.textContent = label;
        definition.textContent = model;
        rows.push(term, definition);
      }
    }
    models.replaceChildren(...rows);

    retry.hidden = !(localError || (local?.supported && ['missing', 'error'].includes(local.state)));
    retry.disabled = Boolean(localRequest);
    retry.textContent = localError ? 'Check setup' : local?.state === 'missing' ? 'Download and set up' : 'Retry setup';
    if (installing && !localRequest) poll = setTimeout(syncLocal, 1500);
    const label = ready ? 'Local ready' : installing || localRequest?.setup ? 'Local setup' : !local && !localError ? 'Checking Local…' : 'Local unavailable';
    return { ready, recognition: ready, acceptsWebp: true, label, message: !local && !localError ? '' : message };
  }

  function showFoundry() {
    const access = foundry?.access;
    const connected = Boolean(foundry) && !foundryError;
    const approvalForRecognitionOnly = foundry?.approvalRequiredForImages === false;
    const allowed = connected && (approvalForRecognitionOnly || !access || access.state === 'approved');
    const ready = allowed && foundry.renderingEnabled === true;
    const canRequest = ['unrequested', 'denied', 'revoked'].includes(access?.state);
    const accessMessage = approvalForRecognitionOnly && access?.state === 'unrequested'
      ? 'Request Foundry approval to enable vehicle recognition. Your image service is configured separately.'
      : accessMessages[access?.state];
    const panelMessage = foundryError || accessMessage || '';
    // While the first status check runs the top bar already says "Checking Foundry…"; the line under
    // the render buttons stays empty instead of flashing the same words.
    const message = panelMessage || foundry?.setupMessage || (foundry ? 'Foundry rendering is unavailable.' : '');
    foundryPanel.hidden = !panelMessage;
    text('foundry-access-message', panelMessage);
    byId('foundry-request-id').hidden = !access?.requestId;
    text('foundry-request-id', access?.requestId ? `Request ID: ${access.requestId}` : '');
    byId('foundry-request').hidden = !canRequest || Boolean(foundryError);
    byId('foundry-request-error').hidden = !canRequest || !requestError || Boolean(foundryError);
    text('foundry-request-error', requestError);
    nameInput.disabled = send.disabled = refresh.disabled = requesting || foundryBusy;
    text('foundry-send', requesting ? 'Sending…' : access?.requestId ? 'Send new request' : 'Request access');
    if (access?.state === 'pending' && !foundryBusy && !requesting && !foundryError) poll = setTimeout(syncFoundry, 4000);
    return {
      ready, recognition: connected && foundry.vehicleRecognition === true, acceptsWebp: foundry?.acceptsWebp !== false,
      labRecognition: connected && foundry.labDecisionEnabled === true,
      labAllowed: allowed, label: ready ? 'Foundry ready' : access?.state === 'pending' ? 'Approval pending' : !foundry && !foundryError ? 'Checking Foundry…' : 'Foundry unavailable', message
    };
  }

  function paint() {
    clearTimeout(poll);
    const isLocal = mode === 'local';
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.engine === mode));
    localPanel.hidden = !isLocal;
    if (isLocal) foundryPanel.hidden = true;
    const status = isLocal ? showLocal() : showFoundry();
    engineStatus.classList.toggle('offline', !status.ready);
    engineStatus.title = status.ready ? '' : status.message;
    const caption = engineStatus.querySelector('span');
    if (caption.textContent !== status.label) caption.textContent = status.label;
    onChange({ ...status, mode, message: localPanel.hidden && foundryPanel.hidden ? status.message : '' });
  }

  async function syncLocal(setup = false) {
    if (mode !== 'local' || localRequest?.setup || (!setup && localRequest)) return;
    const request = { setup };
    localRequest = request;
    localError = '';
    paint();
    const failure = setup ? 'Could not start Local setup. Check the studio connection.' : 'Could not check Local setup. Check the studio connection.';
    try {
      const state = await json(setup ? '/api/local/setup' : '/api/local/status', setup ? { method: 'POST' } : undefined, failure);
      if (localRequest === request) local = state;
    } catch (error) {
      if (localRequest === request) localError = error instanceof TypeError ? failure : error.message;
    } finally {
      if (localRequest === request) {
        localRequest = undefined;
        if (mode === 'local') paint();
      }
    }
  }

  async function syncFoundry() {
    if (mode !== 'foundry' || foundryBusy || requesting) return;
    foundryBusy = true;
    paint();
    const failure = 'Could not reach the studio to check Foundry access.';
    try {
      foundry = await json('/api/status', undefined, failure);
      foundryError = '';
    } catch (error) {
      foundryError = error instanceof TypeError ? failure : error.message;
    } finally {
      foundryBusy = false;
      if (mode === 'foundry') paint();
    }
  }

  for (const button of buttons) button.addEventListener('click', () => {
    const selected = button.dataset.engine;
    if (mode === selected) return;
    mode = selected;
    try { localStorage.setItem(modeKey, mode); } catch {}
    paint();
    if (mode === 'local') void syncLocal(true);
    else void syncFoundry();
  });
  retry.addEventListener('click', () => void syncLocal(!localError));
  refresh.addEventListener('click', () => void syncFoundry());
  nameInput.addEventListener('input', () => nameInput.setCustomValidity(''));
  accessForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (mode !== 'foundry' || send.disabled || byId('foundry-request').hidden) return;
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.setCustomValidity('Enter your name.');
      nameInput.reportValidity();
      return;
    }
    requesting = true;
    requestError = '';
    paint();
    const failure = 'Could not send your request. Try again.';
    try {
      const response = await fetch('/api/access/request', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || failure);
      }
    } catch (error) {
      requestError = error instanceof TypeError ? failure : error.message;
    } finally {
      requesting = false;
      void syncFoundry();
    }
  });

  if (mode === 'local') void syncLocal();
  else void syncFoundry();
  return { refreshFoundry: syncFoundry, refreshLocal: syncLocal };
}
