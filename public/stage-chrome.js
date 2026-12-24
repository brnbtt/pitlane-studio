// Studio chrome: theme toggle, fullscreen/present, fit/fill, toast, segmented gliding pill,
// build summary overflow + clipboard copy, and view-stamp plain marker.
const byId = (id) => document.getElementById(id);

const PLAIN_STAMPS = new Set(['', 'Original', 'Source views', 'Render']);

export function createStageChrome({ viewport, getFittedParts, onFitChange }) {
  // ---- Quiet confirmation toast ---------------------------------------------------------
  let toastTimer = 0;
  function showToast(message) {
    const toast = byId('studio-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 2000);
  }

  // ---- Gliding active pill indicator for segmented controls -----------------------------
  const segmentedSyncers = [];
  function initSegmentedIndicator(container) {
    if (!container) return;
    const thumb = document.createElement('span');
    thumb.className = 'seg-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    container.prepend(thumb);
    let initialized = false;
    const sync = () => {
      const active = container.querySelector('button[aria-pressed="true"]:not([hidden]):not(:disabled)')
        ?? container.querySelector('label:has(input:checked):not([hidden])');
      if (!active || active.offsetWidth === 0) {
        thumb.style.opacity = '0';
        container.classList.remove('has-thumb');
        return;
      }
      if (!initialized) container.classList.add('no-thumb-transition');
      thumb.style.width = `${active.offsetWidth}px`;
      thumb.style.transform = `translateX(${active.offsetLeft}px)`;
      thumb.style.opacity = '1';
      container.classList.add('has-thumb');
      if (!initialized) {
        initialized = true;
        requestAnimationFrame(() => container.classList.remove('no-thumb-transition'));
      }
    };
    new ResizeObserver(sync).observe(container);
    segmentedSyncers.push(sync);
    requestAnimationFrame(sync);
  }
  function syncSegmentedIndicators() {
    for (const sync of segmentedSyncers) sync();
  }

  // ---- View stamp (direct plain toggle, no MutationObserver) ----------------------------
  const viewStamp = byId('view-stamp');
  function setViewStamp(text) {
    const value = text ?? '';
    viewStamp.textContent = value;
    viewStamp.classList.toggle('plain', PLAIN_STAMPS.has(value.trim()));
  }
  setViewStamp('');

  // ---- Build summary overflow & copy ----------------------------------------------------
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

  let copyTimer = 0;
  byId('copy-build').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const label = button.querySelector('span');
    const lines = getFittedParts().map(({ category, option }) => `${category.label}: ${option.label}`);
    try {
      await navigator.clipboard.writeText(['Pitlane Studio build', ...lines].join('\n'));
      label.textContent = 'Copied';
      button.classList.add('copied');
      showToast('Build summary copied');
    } catch {
      label.textContent = 'Copy failed';
      button.classList.remove('copied');
    }
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      label.textContent = 'Copy';
      button.classList.remove('copied');
    }, 1600);
  });

  // ---- Present, Fullscreen, Fit/Fill ----------------------------------------------------
  async function fullScreen(presenting) {
    viewport.classList.toggle('presenting', presenting);
    if (!document.fullscreenEnabled) {
      viewport.classList.remove('presenting');
      showToast('This browser cannot show the image full screen');
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await viewport.requestFullscreen();
    } catch {
      viewport.classList.remove('presenting');
      showToast('The browser blocked full screen');
    }
  }
  byId('present').addEventListener('click', () => fullScreen(true));
  byId('fullscreen').addEventListener('click', () => fullScreen(false));
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) viewport.classList.remove('presenting');
  });

  byId('fit').addEventListener('click', (event) => {
    const fill = viewport.classList.toggle('fill');
    event.currentTarget.setAttribute('aria-pressed', String(fill));
    onFitChange();
  });

  // ---- Theme toggle ---------------------------------------------------------------------
  const themeToggle = byId('theme-toggle');
  function showTheme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    const action = dark ? 'Switch to light mode' : 'Switch to dark mode';
    byId('theme-label').textContent = action;
    themeToggle.title = action;
    // The browser's own bar follows the page's.
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).backgroundColor;
  }
  themeToggle.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('pitlane-theme', theme); } catch {}
    showTheme();
  });
  showTheme();

  return {
    showToast,
    initSegmentedIndicator,
    syncSegmentedIndicators,
    updateSummaryOverflow,
    setViewStamp
  };
}
