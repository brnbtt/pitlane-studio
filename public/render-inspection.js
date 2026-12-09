// Post-render automated inspection and one-shot correction flow.
const byId = (id) => document.getElementById(id);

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

const INSPECTION_STATES = {
  review: (count) => ({ text: `${count} to review`, cls: 'warn' }),
  clear: () => ({ text: 'Clear', cls: 'ok' }),
  corrected: () => ({ text: 'Corrected', cls: 'accent' }),
  failed: () => ({ text: 'Not corrected', cls: 'error' })
};

export function createRenderInspection({
  getRecognitionAvailable,
  getPlatesSeen,
  getBuildText,
  getBuildParts,
  isRendering,
  triggerCorrectionRender
}) {
  const panel = byId('check-panel');
  const status = byId('check-status');
  const list = byId('check-list');
  const note = byId('check-note');
  const fixButton = byId('check-fix');
  const ignoreButton = byId('check-ignore');
  const dot = byId('inspection-dot');

  let fixesFromCheck = [];
  let autoFixOnce = false;
  let checkFixes = [];

  const checkNotes = {
    parts: (build) => `The render does not match the build (${build}): a requested change is missing or a part looks different.`,
    extra: () => 'A detail the build did not ask for changed: a body panel, lamp, badge, glass, trim or wheel.',
    plate: () => {
      const plates = getPlatesSeen();
      return plates && plates !== 'none'
        ? 'A plate appears that is not the black PITLANE plate the build expects.'
        : 'A plate or lettering appears where the photographs show none.';
    },
    frame: () => 'The car is smaller, farther away, moved or cropped differently than in the photo.'
  };

  function setInspection(mode, count = 0) {
    if (!mode) {
      status.hidden = true;
      dot.hidden = true;
      return;
    }
    const state = INSPECTION_STATES[mode](count);
    status.textContent = state.text;
    status.className = `check-status ${state.cls}`;
    status.hidden = false;
    dot.className = `inspection-dot ${mode}`;
    dot.title = `Inspection: ${state.text}`;
    dot.hidden = false;
  }

  function showCheck(issues, detail) {
    const items = [];
    const described = new Set();
    if (detail?.part?.label) {
      described.add('parts');
      items.push(`${detail.part.label} ${FAULT_SENTENCES[detail.part.fault] ?? 'does not match the build'}.`);
    }
    if (detail?.beyond && BEYOND_SENTENCES[detail.beyond]) {
      described.add('extra');
      described.add('plate');
      items.push(BEYOND_SENTENCES[detail.beyond]);
    }
    const build = getBuildText();
    for (const id of issues ?? []) {
      if (described.has(id)) continue;
      items.push((checkNotes[id] ?? ((name) => `The check found ${name}.`))(build));
    }
    list.replaceChildren(...items.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    const count = issues?.length ?? 0;
    if (count) {
      note.textContent = 'The render on screen has these points.';
      fixButton.hidden = false;
      ignoreButton.hidden = false;
      setInspection('review', count);
    } else {
      note.textContent = 'No issues found in this render.';
      fixButton.hidden = true;
      ignoreButton.hidden = true;
      setInspection('clear');
    }
    panel.hidden = false;
  }

  function resetCheck() {
    panel.hidden = true;
    list.replaceChildren();
    note.textContent = '';
    note.classList.remove('text-shimmer');
    fixButton.hidden = true;
    ignoreButton.hidden = true;
    checkFixes = [];
    setInspection(null);
  }

  async function checkRender(blob) {
    if (!getRecognitionAvailable() || autoFixOnce) return null;
    const request = new FormData();
    request.append('photo', new File([blob], 'render.png', { type: blob.type }));
    request.set('build', getBuildText());
    request.set('build-parts', JSON.stringify(getBuildParts()));
    const plates = getPlatesSeen();
    if (plates) request.set('plates', plates);
    try {
      const response = await fetch('/api/verify-render', { method: 'POST', body: request });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) return null;
      if (!result.issues.length) {
        checkFixes = [];
        showCheck([]);
        return null;
      }
      checkFixes = result.issues;
      showCheck(result.issues, result.detail);
      return null;
    } catch {
      return null;
    }
  }

  fixButton.addEventListener('click', () => {
    if (!checkFixes.length || isRendering()) return;
    fixesFromCheck = [...checkFixes];
    autoFixOnce = true;
    fixButton.hidden = true;
    ignoreButton.hidden = true;
    note.textContent = 'Rendering the correction…';
    note.classList.add('text-shimmer');
    triggerCorrectionRender();
  });

  ignoreButton.addEventListener('click', resetCheck);

  return {
    checkRender,
    resetCheck,
    consumePendingFixes() {
      const fixes = fixesFromCheck;
      fixesFromCheck = [];
      if (!fixes.length) autoFixOnce = false;
      return fixes;
    },
    finishCorrection(succeeded) {
      note.classList.remove('text-shimmer');
      if (succeeded) {
        note.textContent = 'Correction rendered.';
        setInspection('corrected');
      } else {
        note.textContent = 'The correction could not be rendered.';
        fixButton.hidden = false;
        ignoreButton.hidden = false;
        setInspection('failed');
      }
    }
  };
}
