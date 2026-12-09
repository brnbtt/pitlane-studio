// Stage zoom (1x–5x), pan, Compare split slider, lockstep panning, and compare-image alignment.
import { alignCompareImages } from './compare-align.js';

const ZOOM_MIN = 1;
const ZOOM_MAX = 5;
const ZOOM_DOUBLE_CLICK = 2.5;
const ZOOM_STEP = 1.35;

export function createStageZoom({
  viewport,
  vehicle,
  beforeImage,
  compareBox,
  splitInput,
  zoomControls,
  zoomOutButton,
  zoomInButton,
  zoomResetButton,
  canZoom,
  isComparing
}) {
  const beforeTag = compareBox.querySelector('.before-tag');
  const afterTag = compareBox.querySelector('.after-tag');

  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let splitPercent = 50;
  let compareAlignTransform = '';
  let zoomAnimTimer = 0;
  let dragging = null;
  let panning = null;
  let snapTimer = 0;

  function stageImageBox() {
    const ref = isComparing() && !beforeImage.hidden && beforeImage.naturalWidth ? beforeImage : vehicle;
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    if (!vw || !vh || !ref.naturalWidth || !ref.naturalHeight) return null;
    const cover = getComputedStyle(ref).objectFit === 'cover';
    const k = (cover ? Math.max : Math.min)(vw / ref.naturalWidth, vh / ref.naturalHeight);
    return { width: ref.naturalWidth * k, height: ref.naturalHeight * k };
  }

  function clampPan(z, x, y) {
    if (z <= 1.001) return { x: 0, y: 0 };
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const box = stageImageBox();
    const iw = box ? box.width : vw;
    const ih = box ? box.height : vh;
    const maxX = Math.max(0, (iw * z - vw) / 2);
    const maxY = Math.max(0, (ih * z - vh) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y))
    };
  }

  function syncSplitClip() {
    const vw = viewport.clientWidth;
    if (!vw || zoom <= 1.001) {
      viewport.style.setProperty('--split-clip', `${(100 - splitPercent).toFixed(3)}%`);
      return;
    }
    const s = splitPercent / 100;
    const localFrac = Math.max(0, Math.min(1, 0.5 + ((s - 0.5) - panX / vw) / zoom));
    viewport.style.setProperty('--split-clip', `${((1 - localFrac) * 100).toFixed(3)}%`);
  }

  function syncZoomControls() {
    const available = canZoom();
    zoomControls.hidden = !available;
    zoomResetButton.textContent = `${Math.round(zoom * 100)}%`;
    zoomOutButton.disabled = !available || zoom <= ZOOM_MIN + 0.001;
    zoomInButton.disabled = !available || zoom >= ZOOM_MAX - 0.001;
  }

  function applyStageTransform() {
    const clamped = clampPan(zoom, panX, panY);
    panX = clamped.x;
    panY = clamped.y;
    const isZoomed = zoom > 1.001;
    viewport.classList.toggle('zoomed', isZoomed);
    if (!isZoomed) {
      vehicle.style.transform = compareAlignTransform;
      beforeImage.style.transform = '';
    } else {
      const zoomTransform = `translate(${panX.toFixed(2)}px, ${panY.toFixed(2)}px) scale(${zoom.toFixed(4)})`;
      vehicle.style.transform = compareAlignTransform ? `${zoomTransform} ${compareAlignTransform}` : zoomTransform;
      beforeImage.style.transform = zoomTransform;
    }
    syncSplitClip();
    syncZoomControls();
  }

  function setZoom(nextZoom, { clientX, clientY, animate = false } = {}) {
    const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextZoom));
    const target = clamped < 1.02 ? 1 : clamped;
    if (target === 1) {
      zoom = 1;
      panX = 0;
      panY = 0;
    } else {
      const rect = viewport.getBoundingClientRect();
      if (Number.isFinite(clientX) && Number.isFinite(clientY) && rect.width > 0 && rect.height > 0) {
        const cx = clientX - rect.left - rect.width / 2;
        const cy = clientY - rect.top - rect.height / 2;
        const ux = (cx - panX) / zoom;
        const uy = (cy - panY) / zoom;
        panX = cx - target * ux;
        panY = cy - target * uy;
      } else {
        const ratio = target / zoom;
        panX *= ratio;
        panY *= ratio;
      }
      zoom = target;
    }
    clearTimeout(zoomAnimTimer);
    if (animate) {
      viewport.classList.add('zoom-animating');
      zoomAnimTimer = setTimeout(() => viewport.classList.remove('zoom-animating'), 240);
    } else {
      viewport.classList.remove('zoom-animating');
    }
    applyStageTransform();
  }

  function resetZoom({ animate = false } = {}) {
    if (zoom === 1 && panX === 0 && panY === 0) {
      syncZoomControls();
      return;
    }
    setZoom(1, { animate });
  }

  function syncCompareAlignment() {
    compareAlignTransform = isComparing() && !beforeImage.hidden && !vehicle.hidden
      ? alignCompareImages(beforeImage, vehicle)
      : '';
    applyStageTransform();
  }

  function setSplit(percent) {
    const value = Math.min(100, Math.max(0, percent));
    splitPercent = value;
    splitInput.value = String(value);
    viewport.style.setProperty('--split', `${value}%`);
    syncSplitClip();
    beforeTag.classList.toggle('dim', value < 14);
    afterTag.classList.toggle('dim', value > 86);
  }

  beforeImage.addEventListener('load', syncCompareAlignment);
  vehicle.addEventListener('load', syncCompareAlignment);
  new ResizeObserver(syncCompareAlignment).observe(viewport);

  splitInput.addEventListener('input', () => setSplit(Number(splitInput.value)));

  const dragTo = (event) => {
    const box = compareBox.getBoundingClientRect();
    setSplit(((event.clientX - box.left) / box.width) * 100);
  };
  const startPan = (target, event) => {
    panning = { id: event.pointerId, target, startX: event.clientX, startY: event.clientY, baseX: panX, baseY: panY };
    target.setPointerCapture(event.pointerId);
    viewport.classList.remove('zoom-animating');
    viewport.classList.add('panning');
  };
  const movePan = (event) => {
    if (!panning || event.pointerId !== panning.id) return;
    panX = panning.baseX + (event.clientX - panning.startX);
    panY = panning.baseY + (event.clientY - panning.startY);
    applyStageTransform();
  };
  const endPan = (event) => {
    if (!panning || event.pointerId !== panning.id) return;
    panning = null;
    viewport.classList.remove('panning');
  };

  // Compare: drag the divider (or anywhere when unzoomed) to move the split; when zoomed in,
  // dragging outside the divider pans both images together in lockstep.
  compareBox.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (zoom > 1.001 && !event.target.closest('.compare-line')) {
      startPan(compareBox, event);
      return;
    }
    dragging = event.pointerId;
    compareBox.setPointerCapture(event.pointerId);
    compareBox.classList.add('dragging');
    splitInput.focus({ preventScroll: true });
    dragTo(event);
  });
  compareBox.addEventListener('pointermove', (event) => {
    if (event.pointerId === dragging) dragTo(event);
    else movePan(event);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    compareBox.addEventListener(type, (event) => {
      if (event.pointerId === dragging) {
        dragging = null;
        compareBox.classList.remove('dragging');
      }
      endPan(event);
    });
  }

  // Panning on the main stage when zoomed in (outside Compare mode).
  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || zoom <= 1.001 || !canZoom() || !compareBox.hidden) return;
    if (event.target.closest('.stage-bar, .viewport-tools, button, a, label, input')) return;
    event.preventDefault();
    startPan(viewport, event);
  });
  viewport.addEventListener('pointermove', movePan);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    viewport.addEventListener(type, endPan);
  }

  // Smooth wheel and trackpad-pinch zoom toward the pointer.
  viewport.addEventListener('wheel', (event) => {
    if (!canZoom()) return;
    if (event.target.closest('.stage-bar, .viewport-tools')) return;
    event.preventDefault();
    const factor = event.ctrlKey
      ? Math.exp(-event.deltaY * 0.01)
      : Math.exp(-Math.max(-180, Math.min(180, event.deltaY)) * 0.0018);
    setZoom(zoom * factor, { clientX: event.clientX, clientY: event.clientY, animate: false });
  }, { passive: false });

  // Double-click the stage image to toggle 1x <-> 2.5x toward the clicked point;
  // double-click the compare handle itself to smoothly recenter the divider at 50%.
  viewport.addEventListener('dblclick', (event) => {
    if (event.target.closest('.stage-bar, .viewport-tools, button, a, label')) return;
    if (event.target.closest('.compare-line')) {
      compareBox.classList.add('snapping');
      viewport.classList.add('snapping');
      setSplit(50);
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => {
        compareBox.classList.remove('snapping');
        viewport.classList.remove('snapping');
      }, 280);
      return;
    }
    if (!canZoom()) return;
    if (zoom > 1.05) resetZoom({ animate: true });
    else setZoom(ZOOM_DOUBLE_CLICK, { clientX: event.clientX, clientY: event.clientY, animate: true });
  });

  zoomInButton.addEventListener('click', () => { if (canZoom()) setZoom(zoom * ZOOM_STEP, { animate: true }); });
  zoomOutButton.addEventListener('click', () => { if (canZoom()) setZoom(zoom / ZOOM_STEP, { animate: true }); });
  zoomResetButton.addEventListener('click', () => { if (canZoom()) resetZoom({ animate: true }); });

  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.matches('input, select, textarea, [contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    if (!canZoom()) return;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      setZoom(zoom * ZOOM_STEP, { animate: true });
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      setZoom(zoom / ZOOM_STEP, { animate: true });
    } else if (event.key === '0' && zoom > 1.001) {
      event.preventDefault();
      resetZoom({ animate: true });
    }
  });

  return { resetZoom, syncCompareAlignment, syncZoomControls, setSplit };
}
