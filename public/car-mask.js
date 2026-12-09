// Finds the car in a picture, in the browser: car-mask-worker.js locates it with DeepLab-v3 and
// traces its outline with MagicTouch, off the page's thread. The picture never leaves the page. The
// files come from scripts/vendor-cutout.mjs; when they are missing, or the models see no vehicle,
// the answer is null and the caller lights the whole picture.

// MagicTouch reads 768 px; the mask comes back at the picture's size.
const SIDE = 768;
const CACHE = 8;

let worker = null;
let failed = false;
let next = 0;
const waiting = new Map();
const masks = new Map();

function ask(bitmap) {
  if (failed) return Promise.resolve(null);
  if (!worker) {
    try {
      worker = new Worker('/car-mask-worker.js', { type: 'module' });
    } catch {
      failed = true;
      return Promise.resolve(null);
    }
    worker.onmessage = ({ data: { id, values, source } }) => {
      // Which model drew the mask, for anyone checking from the console.
      console.debug(`Car cutout: ${source}`);
      waiting.get(id)?.(values);
      waiting.delete(id);
    };
    worker.onerror = (event) => {
      console.warn('Car cutout unavailable; the generating effect lights the whole picture.', event.message);
      failed = true;
      for (const resolve of waiting.values()) resolve(null);
      waiting.clear();
    };
  }
  const id = (next += 1);
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker.postMessage({ id, bitmap }, [bitmap]);
  });
}

// Scores become a grayscale canvas, with a one-pixel feather so the light's edge is soft but true.
function toCanvas(values, width, height) {
  const raw = document.createElement('canvas');
  raw.width = width;
  raw.height = height;
  const context = raw.getContext('2d');
  const pixels = context.createImageData(width, height);
  for (let i = 0; i < values.length; i += 1) {
    const level = Math.round(Math.min(1, Math.max(0, (values[i] - 0.3) / 0.4)) * 255);
    pixels.data.set([level, level, level, 255], i * 4);
  }
  context.putImageData(pixels, 0, 0);
  const soft = document.createElement('canvas');
  soft.width = width;
  soft.height = height;
  const blur = soft.getContext('2d');
  blur.filter = 'blur(1.5px)';
  blur.drawImage(raw, 0, 0);
  return soft;
}

// The mask for the picture an <img> shows, as a canvas (null when there is none). Each picture is
// read once; the answer is cached by its URL.
export function carMask(image) {
  const key = image.src;
  if (!key || !image.complete || !image.naturalWidth) return Promise.resolve(null);
  if (!masks.has(key)) {
    // Copy the picture now: the <img> may show another one by the time the worker answers.
    const scale = Math.min(1, SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const found = createImageBitmap(image, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' })
      .then(ask)
      .then((values) => (values ? toCanvas(values, width, height) : null))
      .catch(() => null);
    masks.set(key, found);
    if (masks.size > CACHE) masks.delete(masks.keys().next().value);
  }
  return masks.get(key);
}
