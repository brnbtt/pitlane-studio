import { copyFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Puts the car cutout next to the design bay: the MediaPipe browser files from node_modules, renamed
// to the plain names the studio server serves, and two models, downloaded once. DeepLab-v3 finds
// where the car is; MagicTouch then traces its outline from that point. The generating effect uses
// them to light only the car; without them it lights the whole picture, so a failed download never
// fails the install.
const root = new URL('../', import.meta.url);
const publicDir = new URL('public/', root);
const vision = new URL('node_modules/@mediapipe/tasks-vision/', root);
const MODELS = [
  {
    name: 'car-segmenter.tflite',
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite',
    // A TensorFlow Lite flatbuffer carries "TFL3" at byte 4.
    valid: (bytes) => bytes.subarray(4, 8).toString() === 'TFL3',
  },
  {
    name: 'car-outline.task',
    url: 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter_v2/magic_touch/int8/1/interactive_segmentation.task',
    // A .task bundle is a zip archive (this one carries two padding bytes before the signature).
    valid: (bytes) => bytes.subarray(0, 8).includes(Buffer.from('504b0304', 'hex')),
  },
];

const exists = async (url) => stat(url).then((info) => info.size > 0, () => false);

try {
  await mkdir(publicDir, { recursive: true });
  // The bundle points at a source map the server does not serve; drop the comment.
  const bundle = await readFile(new URL('vision_bundle.mjs', vision), 'utf8');
  await writeFile(new URL('mediapipe-vision.js', publicDir), bundle.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, '\n'));
  await copyFile(new URL('wasm/vision_wasm_internal.js', vision), new URL('mediapipe-vision-wasm.js', publicDir));
  await copyFile(new URL('wasm/vision_wasm_internal.wasm', vision), new URL('mediapipe-vision.wasm', publicDir));
} catch (error) {
  console.warn(`Car cutout: could not copy the MediaPipe files (${error.message}). The generating effect will light the whole picture.`);
  process.exit(0);
}

for (const model of MODELS) {
  const file = new URL(model.name, publicDir);
  if (await exists(file)) continue;
  try {
    const response = await fetch(model.url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!model.valid(bytes)) throw new Error('the download is not the expected model file');
    const partial = new URL(`${model.name}.part`, publicDir);
    await writeFile(partial, bytes);
    await rename(partial, file);
  } catch (error) {
    console.warn(`Car cutout: could not download ${model.name} (${error.message}). Run "npm run cutout" when online; until then the generating effect lights the whole picture.`);
    process.exit(0);
  }
}
console.log(`Car cutout ready in ${fileURLToPath(publicDir)}`);
