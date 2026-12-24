// Post-render automated inspection and one-shot correction flow.
import { imageForCheck } from './photo-intake.js';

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
  background: 'The surroundings of the photo changed.'
};

const INSPECTION_STATES = {
  review: (count) => ({ text: `${count} to review`, cls: 'warn' }),
  clear: () => ({ text: 'Clear', cls: 'ok' }),
  corrected: () => ({ text: 'Corrected', cls: 'accent' }),
  failed: () => ({ text: 'Not corrected', cls: 'error' })
};

export function createRenderInspection({
  getRecognitionAvailable,
  getLab,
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
  // A check takes seconds: by the time it answers, its render may be gone. Only the latest one counts.
  let checkId = 0;

  const checkNotes = {
    parts: ({ build }) => `The render does not match the build (${build}): a requested change is missing or a part looks different.`,
    extra: () => 'A detail the build did not ask for changed: a body panel, lamp, badge, glass, trim or wheel.',
    plate: ({ final, plates }) => {
      if (final === 'edit') return 'A license plate does not match the original photo.';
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

  function showCheck(issues, detail, context) {
    const items = [];
    const described = new Set();
    if (detail?.part?.label) {
      described.add('parts');
      items.push(`${detail.part.label} ${FAULT_SENTENCES[detail.part.fault] ?? 'does not match the build'}.`);
    }
    if (detail?.beyond && BEYOND_SENTENCES[detail.beyond]) {
      described.add('extra');
      items.push(BEYOND_SENTENCES[detail.beyond]);
    }
    for (const id of issues ?? []) {
      if (described.has(id)) continue;
      items.push((checkNotes[id] ?? (() => `The check found ${id}.`))(context));
    }
    list.replaceChildren(...items.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    note.classList.remove('text-shimmer');
    const count = items.length;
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
    checkId += 1;
    panel.hidden = true;
    list.replaceChildren();
    note.textContent = '';
    note.classList.remove('text-shimmer');
    fixButton.hidden = true;
    ignoreButton.hidden = true;
    checkFixes = [];
    setInspection(null);
  }

  // `context` is the render as it was requested: the image it was made from, the final, the build and
  // the plates. The studio may already show another build when the answer arrives.
  async function checkRender(blob, context) {
    if (!getRecognitionAvailable() || autoFixOnce) return;
    resetCheck();
    const id = checkId;
    panel.hidden = false;
    note.textContent = 'Comparing the render with the photo and the build…';
    note.classList.add('text-shimmer');
    try {
      const request = new FormData();
      request.set('photo', await imageForCheck(blob, 'render.jpg'));
      request.set('source', await imageForCheck(context.source, 'source.jpg'));
      request.set('final', context.final);
      request.set('build', context.build);
      request.set('build-parts', JSON.stringify(context.parts));
      if (context.plates) request.set('plates', context.plates);
      const lab = getLab();
      const model = lab?.querySelector('#lab-decision-model')?.value;
      if (model) request.set('decision-model', model);
      const response = await fetch(lab ? '/api/dev/verify-render' : '/api/verify-render', { method: 'POST', body: request });
      const result = await response.json().catch(() => null);
      if (id !== checkId) return;
      if (!response.ok || !Array.isArray(result?.issues)) throw new Error(result?.error || 'no answer');
      checkFixes = result.issues;
      showCheck(result.issues, result.detail, context);
    } catch (error) {
      if (id !== checkId) return;
      console.warn('Render check failed:', error.message);
      note.classList.remove('text-shimmer');
      note.textContent = 'The automatic check did not run for this render. Compare it with the photo yourself.';
    }
  }

  fixButton.addEventListener('click', () => {
    if (!checkFixes.length || isRendering()) return;
    fixesFromCheck = [...checkFixes];
    autoFixOnce = true;
    if (!triggerCorrectionRender()) {
      fixesFromCheck = [];
      autoFixOnce = false;
      note.textContent = 'This build cannot be rendered right now. See the note above the render button.';
      return;
    }
    fixButton.hidden = true;
    ignoreButton.hidden = true;
    note.textContent = 'Rendering the correction…';
    note.classList.add('text-shimmer');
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
        note.textContent = 'Correction rendered. Compare it with the photo to confirm these points.';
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
