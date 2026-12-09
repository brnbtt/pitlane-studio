// The car cutout, off the page's thread: MagicTouch needs about a second per picture even on the GPU,
// and a frozen page while a photo loads would be worse than no cutout at all. DeepLab-v3 finds where
// the car is (fast, but its outline is coarse), a stroke is drawn through the middle of it, and
// MagicTouch traces the car's real outline from that stroke, as a person brushing over it would.

// MediaPipe loads its WebAssembly glue as a classic script. A module worker has no importScripts,
// so the bundle asks for `self.import`; evaluating the script globally defines what it expects.
self.import = async (url) => {
  (0, eval)(await (await fetch(url)).text());
};

const FILES = { wasmLoaderPath: '/mediapipe-vision-wasm.js', wasmBinaryPath: '/mediapipe-vision.wasm' };
const BACKGROUND = 0;
// PASCAL VOC classes in the DeepLab model: an SUV or a pickup often scores as a bus.
const VEHICLES = [6, 7, 14, 19]; // bus, car, motorbike, train
const POSITIVE = 1;

let models = null;

async function create(Task, options) {
  for (const delegate of ['GPU', 'CPU']) {
    try {
      return await Task.createFromOptions(FILES, { ...options, baseOptions: { ...options.baseOptions, delegate } });
    } catch (error) {
      if (delegate === 'CPU') throw error;
    }
  }
  return null;
}

function load() {
  models ??= (async () => {
    const { ImageSegmenter, InteractiveSegmenter } = await import('/mediapipe-vision.js');
    const locate = await create(ImageSegmenter, {
      baseOptions: { modelAssetPath: '/car-segmenter.tflite' },
      runningMode: 'IMAGE',
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    });
    // The outline model is an improvement, not a requirement: without it the coarse mask serves.
    const outline = await create(InteractiveSegmenter, { baseOptions: { modelAssetPath: '/car-outline.task' } }).catch((error) => {
      console.warn('Car outline model unavailable:', error);
      return null;
    });
    return { locate, outline };
  })();
  return models;
}

const share = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

// Where DeepLab sees the car (or, failing that, anything that is not background).
function coarse(locate, picture) {
  const { width, height } = picture;
  let vehicle = null;
  let anything = null;
  locate.segment(picture, ({ confidenceMasks }) => {
    if (!confidenceMasks?.length) return;
    const scores = VEHICLES.filter((index) => index < confidenceMasks.length).map((index) => confidenceMasks[index].getAsFloat32Array());
    const background = confidenceMasks[BACKGROUND].getAsFloat32Array();
    vehicle = new Float32Array(width * height);
    anything = new Float32Array(width * height);
    for (let i = 0; i < vehicle.length; i += 1) {
      let sum = 0;
      for (const score of scores) sum += score[i];
      vehicle[i] = Math.min(1, sum);
      anything[i] = 1 - background[i];
    }
  });
  if (!vehicle) return null;
  if (share(vehicle) > 0.02) return vehicle;
  return share(anything) > 0.02 ? anything : null;
}

// The longest run of confident car pixels along a line, as normalized stroke points.
function run(values, width, height, horizontal, at) {
  const length = horizontal ? width : height;
  let best = [0, -1];
  let start = -1;
  for (let i = 0; i <= length; i += 1) {
    const inside = i < length && values[horizontal ? at * width + i : i * width + at] > 0.7;
    if (inside && start < 0) start = i;
    if (!inside && start >= 0) {
      if (i - 1 - start > best[1] - best[0]) best = [start, i - 1];
      start = -1;
    }
  }
  const [from, to] = best;
  if (to - from < length * 0.05) return [];
  // Keep away from the car's edge, where DeepLab is least sure.
  const margin = (to - from) * 0.12;
  const points = [];
  for (let k = 0; k <= 10; k += 1) {
    const along = (from + margin + ((to - from - 2 * margin) * k) / 10 + 0.5) / length;
    const across = (at + 0.5) / (horizontal ? height : width);
    points.push(horizontal ? { x: along, y: across } : { x: across, y: along });
  }
  return points;
}

// A cross through the middle of the car: one stroke along it, one across it.
function strokes(values, width, height) {
  let total = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = values[y * width + x] > 0.7 ? 1 : 0;
      total += value;
      sumX += value * x;
      sumY += value * y;
    }
  }
  if (!total) return [];
  const cx = Math.round(sumX / total);
  const cy = Math.round(sumY / total);
  return [run(values, width, height, true, cy), run(values, width, height, false, cx)]
    .filter((points) => points.length)
    .map((point) => ({ brushMode: POSITIVE, point, isCompleted: true }));
}

async function cutout(bitmap) {
  const { locate, outline } = await load();
  const picture = new OffscreenCanvas(bitmap.width, bitmap.height);
  picture.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  const { width, height } = picture;
  const rough = coarse(locate, picture);
  if (!rough) return { values: null, source: 'none' };
  const lines = outline ? strokes(rough, width, height) : [];
  if (!lines.length) return { values: rough, source: outline ? 'coarse (no stroke)' : 'coarse (no outline model)' };
  try {
    outline.setImage(picture);
    const mask = outline.segment(lines);
    const values = mask.getAsFloat32Array();
    const traced = new Float32Array(width * height);
    // The outline comes back at the picture's size; sample it onto the coarse grid if it differs.
    for (let y = 0; y < height; y += 1) {
      const sy = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height));
      for (let x = 0; x < width; x += 1) {
        const sx = Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width));
        traced[y * width + x] = values[sy * mask.width + sx];
      }
    }
    mask.close?.();
    // A trace that wandered off (the whole frame, or a wheel only) loses to the coarse mask.
    const ratio = share(traced) / share(rough);
    return ratio > 0.5 && ratio < 1.8 ? { values: traced, source: 'outline' } : { values: rough, source: `coarse (outline ratio ${ratio.toFixed(2)})` };
  } catch (error) {
    return { values: rough, source: `coarse (${error.message})` };
  }
}

self.onmessage = async ({ data: { id, bitmap } }) => {
  let result = { values: null, source: 'failed' };
  try {
    result = await cutout(bitmap);
  } catch (error) {
    result.source = `failed (${error.message})`;
  }
  self.postMessage({ id, ...result }, result.values ? [result.values.buffer] : []);
};
