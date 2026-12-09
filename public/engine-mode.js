const byId = (id) => document.getElementById(id);

const accessMessages = {
  unrequested: 'Studio access needs approval from the studio owner. Enter your name to request access.',
  pending: 'Access requested. Waiting for the studio owner to approve it.',
  denied: 'The studio owner declined this request. You can send a new one.',
  revoked: 'The studio owner revoked access for this request. You can send a new one.',
  offline: 'Studio access is offline. Refresh access to try again.'
};

async function json(url, options, fallback) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || fallback);
  return data;
}

export function createEngineMode(onChange) {
  const engineStatus = byId('engine-status');
  const foundryPanel = byId('foundry-access');
  const accessForm = byId('foundry-access-form');
  const nameInput = byId('foundry-name');
  const send = byId('foundry-send');
  const refresh = byId('foundry-refresh');

  let studio;
  let busy = false;
  let loadError = '';
  let requesting = false;
  let requestError = '';
  let poll;

  function text(id, value) {
    const node = byId(id);
    if (node && node.textContent !== value) node.textContent = value;
  }

  function evaluateStatus() {
    const access = studio?.access;
    const connected = Boolean(studio) && !loadError;
    const approvalForRecognitionOnly = studio?.approvalRequiredForImages === false;
    const allowed = connected && (approvalForRecognitionOnly || !access || access.state === 'approved');
    const ready = allowed && studio.renderingEnabled === true;
    const canRequest = ['unrequested', 'denied', 'revoked'].includes(access?.state);
    const accessMessage = approvalForRecognitionOnly && access?.state === 'unrequested'
      ? 'Request studio approval to enable vehicle recognition. Your image service is configured separately.'
      : accessMessages[access?.state];
    const panelMessage = loadError || accessMessage || '';
    const message = panelMessage || studio?.setupMessage || (studio ? 'Studio rendering is unavailable.' : '');

    foundryPanel.hidden = !panelMessage;
    text('foundry-access-message', panelMessage);
    byId('foundry-request-id').hidden = !access?.requestId;
    text('foundry-request-id', access?.requestId ? `Request ID: ${access.requestId}` : '');
    byId('foundry-request').hidden = !canRequest || Boolean(loadError);
    byId('foundry-request-error').hidden = !canRequest || !requestError || Boolean(loadError);
    text('foundry-request-error', requestError);
    nameInput.disabled = send.disabled = refresh.disabled = requesting || busy;
    text('foundry-send', requesting ? 'Sending…' : access?.requestId ? 'Send new request' : 'Request access');

    if (access?.state === 'pending' && !busy && !requesting && !loadError) {
      poll = setTimeout(syncStatus, 4000);
    }

    const label = ready ? 'Studio ready'
      : access?.state === 'pending' ? 'Approval pending'
        : !studio && !loadError ? 'Checking…'
          : 'Studio unavailable';

    return {
      ready,
      recognition: connected && studio.vehicleRecognition === true,
      acceptsWebp: studio?.acceptsWebp !== false,
      labRecognition: connected && studio.labDecisionEnabled === true,
      labAllowed: allowed,
      label,
      message
    };
  }

  function paint() {
    clearTimeout(poll);
    const status = evaluateStatus();
    const working = /^Checking|pending/i.test(status.label);
    engineStatus.classList.toggle('offline', !status.ready);
    engineStatus.classList.toggle('checking', working);
    engineStatus.title = status.ready ? '' : status.message;
    const caption = engineStatus.querySelector('span');
    if (caption) {
      if (caption.textContent !== status.label) caption.textContent = status.label;
      caption.classList.toggle('text-shimmer', working);
    }
    onChange({ ...status, message: foundryPanel.hidden ? status.message : '' });
  }

  async function syncStatus() {
    if (busy || requesting) return;
    busy = true;
    paint();
    const failure = 'Could not reach the studio to check status.';
    try {
      studio = await json('/api/status', undefined, failure);
      loadError = '';
    } catch (error) {
      loadError = error instanceof TypeError ? failure : error.message;
    } finally {
      busy = false;
      paint();
    }
  }

  refresh.addEventListener('click', () => void syncStatus());
  nameInput.addEventListener('input', () => nameInput.setCustomValidity(''));
  accessForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled || byId('foundry-request').hidden) return;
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
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || failure);
      }
    } catch (error) {
      requestError = error instanceof TypeError ? failure : error.message;
    } finally {
      requesting = false;
      void syncStatus();
    }
  });

  void syncStatus();
  return { refresh: syncStatus };
}
