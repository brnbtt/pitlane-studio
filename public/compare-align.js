// Aligns the rendered image (#vehicle) to the original (#before) in Compare mode when the image
// model introduces slight translation or zoom drift. Runs once per image pair on downscaled Sobel
// edge maps (paint-color invariant) and caches the normalized transform. When the two images do not
// share a scene (for example a studio redraw), the correlation stays below threshold and no
// transform is applied.

const CACHE = new Map();
const MAX_CACHE = 16;
const TARGET_WIDTH = 140;

function edgeMap(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }
  // Compressed Sobel gradient magnitude: keeps structural edges (floor lines, roofline, windows,
  // wheels, background) consistent even when body paint colour changes completely.
  const edges = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const gx = -gray[i - width - 1] + gray[i - width + 1]
        - 2 * gray[i - 1] + 2 * gray[i + 1]
        - gray[i + width - 1] + gray[i + width + 1];
      const gy = -gray[i - width - 1] - 2 * gray[i - width] - gray[i - width + 1]
        + gray[i + width - 1] + 2 * gray[i + width] + gray[i + width + 1];
      edges[i] = Math.sqrt(Math.sqrt(gx * gx + gy * gy));
    }
  }
  return edges;
}

function scoreCandidate(bEdges, bw, bh, aEdges, aw, ah, tx, ty, scale, stride) {
  const bx0 = Math.max(2, Math.floor(bw * 0.08));
  const bx1 = Math.min(bw - 2, Math.ceil(bw * 0.92));
  const by0 = Math.max(2, Math.floor(bh * 0.08));
  const by1 = Math.min(bh - 2, Math.ceil(bh * 0.92));
  const halfBw = bw * 0.5;
  const halfBh = bh * 0.5;
  const halfAw = aw * 0.5;
  const halfAh = ah * 0.5;
  const invS = 1 / scale;
  const axStart = (bx0 - halfBw - tx) * invS + halfAw;
  const axStep = stride * invS;
  const maxAx = aw - 2;

  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  let count = 0;

  for (let y = by0; y < by1; y += stride) {
    const ay = (y - halfBh - ty) * invS + halfAh;
    if (ay < 1 || ay >= ah - 2) continue;
    const ay0 = ay | 0;
    const fy = ay - ay0;
    const omFy = 1 - fy;
    const aRow0 = ay0 * aw;
    const aRow1 = aRow0 + aw;
    const bRow = y * bw;

    for (let x = bx0, ax = axStart; x < bx1; x += stride, ax += axStep) {
      if (ax < 1 || ax >= maxAx) continue;
      const ax0 = ax | 0;
      const fx = ax - ax0;
      const omFx = 1 - fx;
      const i0 = aRow0 + ax0;
      const i1 = aRow1 + ax0;

      const a = (aEdges[i0] * omFx + aEdges[i0 + 1] * fx) * omFy
        + (aEdges[i1] * omFx + aEdges[i1 + 1] * fx) * fy;
      const b = bEdges[bRow + x];
      sumA += a;
      sumB += b;
      sumAA += a * a;
      sumBB += b * b;
      sumAB += a * b;
      count += 1;
    }
  }

  if (count < 80) return -1;
  const meanA = sumA / count;
  const meanB = sumB / count;
  const varA = sumAA - count * meanA * meanA;
  const varB = sumBB - count * meanB * meanB;
  if (varA <= 1e-6 || varB <= 1e-6) return -1;
  return (sumAB - count * meanA * meanB) / Math.sqrt(varA * varB);
}

function searchWindow(bEdges, bw, bh, aEdges, aw, ah, center, stepX, stepY, stepS, stride, best, skipCenter = false) {
  for (let ds = -1; ds <= 1; ds += 1) {
    const s = center.scale + ds * stepS;
    if (s < 0.90 || s > 1.10) continue;
    for (let dy = -1; dy <= 1; dy += 1) {
      const ty = center.ty + dy * stepY;
      for (let dx = -1; dx <= 1; dx += 1) {
        if (skipCenter && dx === 0 && dy === 0 && ds === 0) continue;
        const tx = center.tx + dx * stepX;
        const score = scoreCandidate(bEdges, bw, bh, aEdges, aw, ah, tx, ty, s, stride);
        if (score > best.score) best = { tx, ty, scale: s, score };
      }
    }
  }
  return best;
}

function solveAlignment(before, after) {
  const rb = before.naturalWidth / before.naturalHeight;
  const ra = after.naturalWidth / after.naturalHeight;
  const bw = TARGET_WIDTH;
  const bh = Math.max(64, Math.min(200, Math.round(bw / rb)));
  const ah = bh;
  const aw = Math.max(64, Math.min(320, Math.round(ah * ra)));

  const bEdges = edgeMap(before, bw, bh);
  const aEdges = edgeMap(after, aw, ah);

  const baseScore = scoreCandidate(bEdges, bw, bh, aEdges, aw, ah, 0, 0, 1, 1);
  let coarse = { tx: 0, ty: 0, scale: 1, score: -1 };

  // Coarse grid (stride = 3): ±7% translation, ±6% scale.
  const maxShiftX = Math.max(8, Math.round(bw * 0.07));
  const maxShiftY = Math.max(8, Math.round(bh * 0.07));
  for (let s = 0.94; s <= 1.061; s += 0.03) {
    for (let ty = -maxShiftY; ty <= maxShiftY; ty += 2) {
      for (let tx = -maxShiftX; tx <= maxShiftX; tx += 2) {
        const score = scoreCandidate(bEdges, bw, bh, aEdges, aw, ah, tx, ty, s, 3);
        if (score > coarse.score) coarse = { tx, ty, scale: s, score };
      }
    }
  }

  // Medium refinement (stride = 2): iterative 3x3x3 neighborhood around coarse winner.
  let mid = {
    tx: coarse.tx,
    ty: coarse.ty,
    scale: coarse.scale,
    score: scoreCandidate(bEdges, bw, bh, aEdges, aw, ah, coarse.tx, coarse.ty, coarse.scale, 2),
  };
  for (let pass = 0; pass < 2; pass += 1) {
    const next = searchWindow(bEdges, bw, bh, aEdges, aw, ah, mid, 1, 1, 0.012, 2, mid, true);
    if (next === mid) break;
    mid = next;
  }

  // Fine search (stride = 1): tight 3x3x3 neighborhood + axial coordinate-descent check.
  let best = { tx: 0, ty: 0, scale: 1, score: baseScore };
  best = searchWindow(bEdges, bw, bh, aEdges, aw, ah, mid, 0.5, 0.5, 0.006, 1, best, false);
  if (best.tx !== mid.tx || best.ty !== mid.ty || best.scale !== mid.scale) {
    const axial = [
      [0.5, 0, 0], [-0.5, 0, 0],
      [0, 0.5, 0], [0, -0.5, 0],
      [0, 0, 0.006], [0, 0, -0.006],
    ];
    const center = best;
    for (const [dx, dy, ds] of axial) {
      const s = center.scale + ds;
      if (s < 0.90 || s > 1.10) continue;
      const tx = center.tx + dx;
      const ty = center.ty + dy;
      const score = scoreCandidate(bEdges, bw, bh, aEdges, aw, ah, tx, ty, s, 1);
      if (score > best.score) best = { tx, ty, scale: s, score };
    }
  }

  // 1-step sub-pixel polish around the fine winner.
  best = searchWindow(bEdges, bw, bh, aEdges, aw, ah, best, 0.25, 0.25, 0.002, 1, best, true);

  // Only apply when the two images clearly share a scene and the alignment meaningfully improves fit.
  const moved = Math.abs(best.tx) > 0.25 || Math.abs(best.ty) > 0.25 || Math.abs(best.scale - 1) > 0.003;
  if (!moved || best.score < 0.34 || best.score < baseScore + 0.012) return null;

  return { txFrac: best.tx / bw, tyFrac: best.ty / bh, scale: best.scale };
}

function renderedBox(img) {
  const vw = img.clientWidth;
  const vh = img.clientHeight;
  if (!vw || !vh || !img.naturalWidth || !img.naturalHeight) return null;
  const cover = getComputedStyle(img).objectFit === 'cover';
  const k = (cover ? Math.max : Math.min)(vw / img.naturalWidth, vh / img.naturalHeight);
  return { width: img.naturalWidth * k, height: img.naturalHeight * k };
}

export function alignCompareImages(before, after) {
  if (!before?.src || !after?.src || before.hidden || after.hidden) return '';
  if (!before.complete || !after.complete || !before.naturalWidth || !after.naturalWidth) return '';
  const key = `${before.src}|${after.src}`;
  let fit = CACHE.get(key);
  if (fit === undefined) {
    try {
      fit = solveAlignment(before, after);
    } catch {
      fit = null;
    }
    CACHE.set(key, fit);
    if (CACHE.size > MAX_CACHE) CACHE.delete(CACHE.keys().next().value);
  }
  if (!fit) return '';
  const bBox = renderedBox(before);
  const aBox = renderedBox(after);
  if (!bBox || !aBox || !aBox.height) return '';
  const cssScale = fit.scale * (bBox.height / aBox.height);
  const tx = fit.txFrac * bBox.width;
  const ty = fit.tyFrac * bBox.height;
  return `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${cssScale.toFixed(4)})`;
}
