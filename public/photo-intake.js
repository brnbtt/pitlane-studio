// Photo reading, HEIC conversion, downscaling, source layout rendering, and drag-and-drop intake.
import { FINAL_FRAME, MAX_CAR_PHOTOS, MAX_PHOTO_BYTES, PHOTO_TYPES } from './catalog.js';
import { layoutCells } from './views.js';

export const shortName = (name, max = 26) => {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  return base.length <= max ? base : `${base.slice(0, max - 9).trimEnd()}…${base.slice(-8).trimStart()}`;
};

const unreadablePhoto = (file) => new Error(`Could not open “${file.name}”. Try saving it again as JPG or PNG.`);

export async function decodePhoto(file) {
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return image;
  } catch {
    throw unreadablePhoto(file);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// iPhone photos come as HEIC, which the browser cannot open: the studio server converts them to
// JPEG first. Windows often reports no type for them, so the extension counts too.
const HEIC_NAME = /\.(heic|heif)$/i;
const isHeic = (file) => ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'].includes(file.type)
  || HEIC_NAME.test(file.name);

async function convertHeic(file) {
  const body = new FormData();
  body.append('photo', file);
  let response;
  try {
    response = await fetch('/api/convert-photo', { method: 'POST', body });
  } catch {
    throw new Error('Connection lost. Check the studio server and try again.');
  }
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || unreadablePhoto(file).message);
  return new File([await response.blob()], file.name.replace(HEIC_NAME, '.jpg'), { type: 'image/jpeg', lastModified: file.lastModified });
}

// A photo over the limit (a 48 MP phone shot, a camera JPEG) is scaled down here instead of refused:
// the longest side steps down until the JPEG fits. The renders never use more than 4096 px anyway.
async function shrinkPhoto(file) {
  const image = await decodePhoto(file);
  const canvas = document.createElement('canvas');
  for (const [side, quality] of [[4096, 0.9], [3072, 0.86], [2048, 0.82]]) {
    const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_PHOTO_BYTES) {
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
    }
  }
  throw new Error(`“${file.name}” is too large even scaled down. Choose a smaller image.`);
}

export async function readPhoto(file) {
  if (isHeic(file)) file = await convertHeic(file);
  if (!PHOTO_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG, WebP or HEIC image.');
  if (file.size > MAX_PHOTO_BYTES) file = await shrinkPhoto(file);
  // Keep the accepted bytes for renders and recognition, even if the original file moves or changes.
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw unreadablePhoto(file);
  }
  const saved = new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
  const image = await decodePhoto(saved);
  return { file: saved, image, size: `${image.naturalWidth} × ${image.naturalHeight} px` };
}

export async function imageForEdit(file, supportsWebp) {
  if (supportsWebp || file.type !== 'image/webp') return file;
  const image = await decodePhoto(file);
  const canvas = document.createElement('canvas');
  // Keep converted photos within the upload limit, including large phone images.
  const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  if (!jpeg || jpeg.size > MAX_PHOTO_BYTES) throw new Error(`Could not convert “${file.name}”. Try a JPEG or PNG instead.`);
  return new File([jpeg], `${file.name.replace(/\.webp$/i, '')}.jpg`, { type: 'image/jpeg' });
}

// The render check reads at most 1568 px per side, while a finished PNG can pass the upload limit.
export async function imageForCheck(blob, name) {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 1568 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!jpeg) throw new Error('Could not prepare the image for the check.');
    return new File([jpeg], name, { type: 'image/jpeg' });
  } finally {
    bitmap.close();
  }
}

// Draw a source tile while the uploaded photo is decoded. The original still accompanies the sheet.
export function prepareSourceTile(image) {
  const { naturalWidth, naturalHeight } = image;
  const scale = Math.min(1, FINAL_FRAME.width / 2 / naturalWidth, FINAL_FRAME.height / 2 / naturalHeight);
  const tile = document.createElement('canvas');
  tile.width = Math.max(1, Math.round(naturalWidth * scale));
  tile.height = Math.max(1, Math.round(naturalHeight * scale));
  tile.getContext('2d').drawImage(image, 0, 0, tile.width, tile.height);
  return tile;
}

// Reuse the tiles rather than decoding full photos for every sheet.
export async function createSourceLayout(panels, photoDetails) {
  const { width, height, background } = FINAL_FRAME;
  const gap = 4;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const cells = layoutCells(panels.length, width, height, gap);
  for (const [index, { file }] of panels.entries()) {
    const { x, y, w: cellWidth, h: cellHeight } = cells[index];
    // An empty panel stays plain studio gray for the model to fill.
    if (!file) continue;
    const { tile, width: imgW, height: imgH } = photoDetails.get(file);
    const scale = Math.min(cellWidth / imgW, cellHeight / imgH);
    const w = imgW * scale;
    const h = imgH * scale;
    ctx.drawImage(tile, x + (cellWidth - w) / 2, y + (cellHeight - h) / 2, w, h);
  }
  const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.94));
  if (!jpeg || jpeg.size > MAX_PHOTO_BYTES) throw new Error('Could not prepare this photo layout. Try smaller photos.');
  return new File([jpeg], 'source-layout.jpg', { type: 'image/jpeg' });
}

// Drag-and-drop car photos directly onto the studio stage or the photos panel in the left rail.
const hasDraggedFiles = (event) => Boolean(event.dataTransfer?.types?.includes('Files'));

export function wireCarPhotoDrop(zone, { isBusy, getPhotoCount, onCue, onDropFiles }) {
  if (!zone) return;
  let depth = 0;
  zone.addEventListener('dragenter', (event) => {
    if (isBusy() || !hasDraggedFiles(event)) return;
    event.preventDefault();
    depth += 1;
    if (depth === 1) {
      onCue?.();
      zone.classList.add('drag-over');
    }
  });
  zone.addEventListener('dragover', (event) => {
    if (isBusy() || !hasDraggedFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  zone.addEventListener('dragleave', (event) => {
    if (!hasDraggedFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) zone.classList.remove('drag-over');
  });
  zone.addEventListener('drop', (event) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    depth = 0;
    zone.classList.remove('drag-over');
    if (isBusy()) return;
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length) return;
    const count = getPhotoCount();
    const adding = count > 0 && count < MAX_CAR_PHOTOS;
    void onDropFiles(files, { adding });
  });
}
