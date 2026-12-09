// While a render is in flight, the photo dissolves into a quiet studio well covered by a tilted
// hexagonal RGB shadow-mask dot field: organic, chromatically dispersed shockwave rings pulse
// outward from off-centre origins, physically nudging the dot lattice, gathering light softly along
// the frame's rim and corners, and reacting live to the pointer. A whisper-soft monochrome trace of
// the photo stays subtly present beneath the passing waves. When the render lands, an organic
// shockwave front expands from the middle with crisp chromatic dispersion, depth-based parallax
// swell and halftone crystallization before settling pixel-exact onto the finished image.
//
// Reference: UImaxxing "Image Generation — Dot Field Loader" (uimaxx.ing), adapted to vanilla
// WebGL, arbitrary aspect ratios, dark/light studio themes, and live image handoff/morphing.

const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

const FS = `
precision highp float;
uniform vec2  uRes;
uniform vec2  uMouse;
uniform float uHover;
uniform float uDpr;
uniform float uT;
uniform float uAge;
uniform float uLoad;
uniform float uFront;
uniform float uK;
uniform float uFade;
uniform float uDark;
uniform float uRadius;
uniform sampler2D uImg;
uniform vec2  uUv0;
uniform vec2  uUvSize;
uniform sampler2D uPrev;
uniform vec2  uPrevUv0;
uniform vec2  uPrevUvSize;
uniform float uHasPrev;

mat2 rot(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec2 mapUv(vec2 uv, vec2 uv0, vec2 uvSize) {
  vec2 k = clamp(uv, 0.0, 1.0);
  return uv0 + vec2(k.x, 1.0 - k.y) * uvSize;
}

vec3 sampleImg(vec2 uv) {
  return texture2D(uImg, mapUv(uv, uUv0, uUvSize)).rgb;
}

vec3 sampleSrc(vec2 uv) {
  return uHasPrev > 0.5
    ? texture2D(uPrev, mapUv(uv, uPrevUv0, uPrevUvSize)).rgb
    : sampleImg(uv);
}

/* Flowing wave field that bends the shockwave rings; wall = 0 in the middle, 1 near the rim. */
float field(vec2 q, float t, float wall, float th) {
  float l = length(q);
  vec2 w = rot(t * 0.16 + 0.5 * sin(t * 0.23 + l * 1.6)) * q;
  float n = sin(w.x * 2.2 + 1.2 * sin(w.y * 1.6 + t * 0.45) + t * 0.6);
  float m = sin(w.y * 1.8 - t * 0.38 + 1.0 * sin(w.x * 1.4 - t * 0.3));
  float f = n * 0.6 + m * 0.4;
  /* A slow swell that runs round the rim. */
  float e = sin(th - t * 0.65 + 1.2 * sin(t * 0.27));
  f = mix(f, e * 0.9 + f * 0.25, wall);
  return smoothstep(-0.8, 1.0, f);
}

/* Hexagonal dot lattice. */
float dots(vec2 p, float pitch, float r, float soft) {
  vec2 g = vec2(pitch, pitch * 1.7320508);
  vec2 a = mod(p, g) - g * 0.5;
  vec2 b = mod(p + g * 0.5, g) - g * 0.5;
  float d = min(length(a), length(b));
  return 1.0 - smoothstep(r - soft, r + soft, d);
}

/* Low-multiplier hash so it stays crisp on mobile and WebGL1 GPUs. */
float h1(float n) {
  return fract(sin(n * 1.731 + 0.37) * 143.758);
}

/* Each shockwave ring gets an off-centre origin, multi-harmonic wobble and drift from its index. */
float ringShape(vec2 q, vec2 aspectScale, float seed, float t) {
  vec2 o = (vec2(h1(seed), h1(seed + 3.1)) - 0.5) * 0.28 * aspectScale;
  vec2 p = q - o;
  float a = atan(p.y, p.x);
  return length(p) * (1.0
    + (0.03 + 0.045 * h1(seed + 5.3)) * sin(2.0 * a + 6.28 * h1(seed + 7.7) + t * 0.45)
    + (0.02 + 0.035 * h1(seed + 9.1)) * sin(3.0 * a + 6.28 * h1(seed + 1.9) + t * 0.7)
    + 0.016 * sin(5.0 * a + 6.28 * h1(seed + 4.4) - t * 1.1));
}

/* Soft depth guess from the photo itself: darker foreground shapes swell more than pale backdrop. */
float depth(vec2 uv) {
  float s = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854;
    vec3 c = sampleImg(uv + vec2(cos(a), sin(a)) * 0.022);
    s += dot(c, vec3(0.3, 0.59, 0.11));
  }
  return 1.0 - s / 8.0;
}

/* Depth-based parallax swell and refined radial chromatic aberration during the reveal. */
vec3 photo(vec2 uv, float k) {
  float d = depth(uv);
  vec2 dir = uv - 0.5;
  vec2 p = uv - dir * k * (0.08 + 0.16 * d);
  vec2 ca = dir * 0.015 * k;
  return vec3(
    sampleImg(p - ca).r,
    sampleImg(p).g,
    sampleImg(p + ca).b
  );
}

void main() {
  vec2 res = uRes / uDpr;
  vec2 px = gl_FragCoord.xy / uDpr;
  vec2 c = px - res * 0.5;
  float minSide = min(res.x, res.y);
  float span = minSide * 0.5;
  vec2 q = c / span;
  vec2 aspectScale = res / minSide;
  float maxR = length(aspectScale);
  float speedScale = max(1.0, maxR / 1.6);
  float t = uT;

  float inside = -sdBox(c, res * 0.5, uRadius);
  float edge = smoothstep(0.0, 14.0, inside);
  /* A rounder inner box so the rim swell turns corners smoothly without a diagonal seam. */
  float rim = -sdBox(c, res * 0.5, span * 0.9) / span;
  float wall = 1.0 - smoothstep(0.0, 0.55, rim);
  vec2 ed = (res * 0.5 - abs(c)) / span;
  float corner = (1.0 - smoothstep(0.0, 0.55, ed.x)) * (1.0 - smoothstep(0.0, 0.55, ed.y));
  float th = atan(c.y / res.y, c.x / res.x);

  /* Fine hexagonal dot pitch scaled gently for studio-sized viewports. */
  float pitch = clamp(minSide * 0.0085, 4.2, 5.4);
  float ql = length(q);

  /* One ring spawns every 1.85s and travels out cleanly, leaving quiet dark space around it. */
  float P = 1.85;
  float age = mod(uAge, P);
  float age2 = age + P;
  float n1 = floor(uAge / P);
  float n2 = n1 - 1.0;

  float R = age * (0.68 + 0.22 * h1(n1 + 2.2)) * speedScale - 0.12;
  float R2 = age2 * (0.68 + 0.22 * h1(n2 + 2.2)) * speedScale - 0.12;
  float w1 = 0.21 + 0.11 * h1(n1 + 8.8);
  float w2 = 0.21 + 0.11 * h1(n2 + 8.8);

  float rfade = (1.0 - smoothstep(1.7, 2.85, age)) * smoothstep(0.0, 0.65, age);
  float rfade2 = (1.0 - smoothstep(1.7, 2.85, age2)) * step(P, uAge);

  float qa = atan(q.y, q.x);
  float qn = ql * (1.0
    + 0.05 * sin(2.0 * qa + uT * 0.45 + 4.1)
    + 0.035 * sin(3.0 * qa + uT * 0.7)
    + 0.018 * sin(5.0 * qa - uT * 1.1 + 1.7));

  /* Cursor interaction: rings bulge early toward the pointer, dots part around it, light gathers. */
  vec2 dm = q - uMouse;
  float mh = exp(-dot(dm, dm) / 0.16) * uHover;
  float s1 = ringShape(q, aspectScale, n1, uT) - mh * 0.55;
  float s2 = ringShape(q, aspectScale, n2, uT) - mh * 0.55;
  float ring = exp(-pow((s1 - R) / w1, 2.0)) * rfade
    + exp(-pow((s2 - R2) / w2, 2.0)) * rfade2;

  /* Tilted lattice physically displaced by the shockwaves, cursor, and slow fluid warp. */
  vec2 lp = rot(0.38) * (c - normalize(c + 1e-4) * ring * 13.0 + normalize(dm + 1e-4) * mh * 18.0);
  lp += 5.5 * vec2(
    sin(q.y * 1.8 + t * 0.32) + sin(q.x * 1.2 - t * 0.2),
    cos(q.x * 1.7 - t * 0.28) + sin(q.y * 1.4 + t * 0.22)
  );
  float soft = 0.55 + (1.0 - edge) * 1.5;

  /* Refined chromatic dispersion: subtle amber-to-pearl-to-blue edge on the shockwave crest. */
  float fr = field(q, t, wall, th);
  float fg = field(q, t + 0.025, wall, th);
  float fb = field(q, t + 0.05, wall, th);
  vec3 Rc = R + vec3(-0.042, 0.0, 0.042);
  vec3 R2c = R2 + vec3(-0.042, 0.0, 0.042);
  vec3 bend = (vec3(fr, fg, fb) - 0.5) * 0.72;
  vec3 qw1 = vec3(s1) + bend;
  vec3 qw2 = vec3(s2) + bend;
  vec3 rings = min(vec3(1.0), 1.05 * (
    exp(-pow((qw1 - Rc) / w1, vec3(2.0))) * rfade +
    exp(-pow((qw2 - R2c) / w2, vec3(2.0))) * rfade2
  ));

  /* Shadow-mask RGB subpixel dot offsets blended toward neutral so it reads like micro-prism light. */
  vec2 o1 = vec2(pitch * 0.5, pitch * 0.2887);
  vec2 o2 = vec2(0.0, pitch * 0.5774);
  vec3 f = rings;
  vec3 r = pitch * 0.33 * (0.45 + 0.55 * f);
  vec3 dd = vec3(
    dots(lp + o1, pitch, r.r, soft),
    dots(lp, pitch, r.g, soft),
    dots(lp + o2, pitch, r.b, soft)
  );
  dd = mix(vec3(dot(dd, vec3(0.333))), dd, 0.45);

  vec3 load = (dd * 0.55 + 0.26) * f * sqrt(f) * (1.0 + 0.35 * corner) * (1.0 + 1.4 * mh)
    * (1.0 + 0.55 * (1.0 - smoothstep(0.0, span * 0.30, inside)))
    * edge * uLoad;

  vec2 uv = px / res;
  vec3 orig = sampleSrc(uv);

  /* Quiet studio well with only a whisper-soft, desaturated ghost of the photo underneath (no
     harsh solarized edges or neon noise), softly nudged where a shockwave ring passes over. */
  float origLum = dot(orig, vec3(0.299, 0.587, 0.114));
  vec3 mutedGhost = mix(vec3(origLum), orig, 0.22);
  float ringGlow = clamp(max(rings.r, max(rings.g, rings.b)), 0.0, 1.0) * uLoad;
  vec3 wellDark = mix(vec3(0.082, 0.082, 0.092), mutedGhost * 0.34, 0.18 + 0.16 * ringGlow);
  vec3 wellLight = mix(vec3(0.91, 0.91, 0.925), mix(vec3(0.92), mutedGhost, 0.32), 0.22 + 0.14 * ringGlow);
  vec3 well = mix(wellLight, wellDark, uDark);

  float la = max(load.r, max(load.g, load.b));
  /* On light theme the dots read as airy tinted graphite ink; on dark theme as luminous light. */
  float laLight = min(1.0, la * 0.58);
  vec3 lrgbLight = (1.0 - load / max(la, 0.001)) * 0.26 * laLight;
  vec3 lrgbDark = min(load, vec3(1.0));
  float lalDark = min(1.0, la);
  vec3 lrgb = mix(lrgbLight, lrgbDark, uDark);
  float lal = mix(laLight * 0.85, lalDark, uDark);
  lrgb = min(lrgb, vec3(lal));

  vec3 loaderCol = clamp(lrgb + well * (1.0 - lal), 0.0, 1.0);

  /* Smooth entry from the current photo into the dot-field well via a subtle halftone dissolve. */
  float hd = dots(lp, pitch * 1.15, pitch * 0.36, 1.0);
  float entryPulse = sin(uFade * 3.14159265);
  vec3 origDissolve = mix(orig, orig * (0.55 + 0.65 * hd), entryPulse * 0.45);
  vec3 workingCol = mix(origDissolve, loaderCol, uFade);

  /* Reveal: organic front expanding from the centre with restrained depth parallax, chromatic
     aberration, contrast lift and halftone crystallization settling cleanly into the final image. */
  float show = (1.0 - smoothstep(uFront - 0.14, uFront + 0.04, qn)) * step(-0.2, uFront);
  vec3 outc = workingCol;
  if (show > 0.001) {
    vec2 wob = vec2(
      sin(uv.y * 7.0 + t * 3.0) + sin(uv.x * 4.3 - t * 2.0),
      cos(uv.x * 6.0 - t * 2.5) + sin(uv.y * 5.1 + t * 1.7)
    );
    float K = exp(-pow((ql - uFront) / 0.42, 2.0)) * uK;
    vec3 pic = photo(uv + wob * 0.008 * K, K);
    pic = clamp((pic - 0.5) * (1.0 + 1.45 * K) + 0.5 + 0.22 * K, 0.0, 1.0);
    pic = mix(pic, pic * (0.42 + 0.82 * hd), K);
    pic = mix(pic, mix(well, pic, edge), K);
    outc = mix(workingCol, pic, show);
  }

  /* Crisp chromatic split ring riding the reveal front through the dot lattice. */
  if (uFront >= -0.2 && uK > 0.001) {
    vec3 Fc = uFront + vec3(-0.042, 0.0, 0.042);
    vec3 fring = exp(-pow((vec3(qn) - Fc) / 0.14, vec3(2.0))) * uK * edge
      * (0.5 + 0.85 * dot(dd, vec3(0.333)));
    outc = clamp(outc + fring * mix(0.85, 1.15, uDark), 0.0, 1.0);
  }

  gl_FragColor = vec4(outc, 1.0);
}
`;

const FADE_IN = 0.72;
const REVEAL = 1.35;
// A render in another aspect ratio reshapes the frame smoothly while the reveal runs.
const MORPH = 0.9;
// How long the reveal waits for a newly rendered image to decode before opening on what is there.
const REVEAL_WAIT = 1500;
const MAX_TEXTURE = 2048;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (x) => 1 - (1 - clamp01(x)) ** 3;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const smoothstep = (x) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
  return shader;
}

const isDarkTheme = () => document.documentElement.dataset.theme !== 'light';

export function createGeneratingEffect(viewport, image, sourceViews = viewport.querySelector('#source-views')) {
  let canvas = null;
  let gl = null;
  let u = null;
  let texture = null;
  // During a reveal, the previous photo (or multi-photo grid snapshot) stays here while the render unveils.
  let previous = null;
  let hasPrevious = false;
  let scratch = null;
  let gridScratch = null;
  let failed = false;
  let uploaded = '';
  let shown = null;
  let morph = null;
  let raf = 0;
  let last = 0;
  let runIndex = 0;
  let age = 0;
  // idle -> running (dot-field shockwaves) -> revealing -> idle
  let phase = 'idle';
  let fade = 0;
  let revealAsked = 0;
  let revealStart = 0;
  let reveal = 0;
  let still = false;
  let darkMix = isDarkTheme() ? 1 : 0;

  // Pointer tracking in normalised viewport coordinates (matching UImaxxing's hover repulsion).
  const pointerTarget = { x: 0, y: 0, on: 0 };
  const pointerSmooth = { x: 0, y: 0, on: 0 };
  let listening = false;
  let lastDrawnBox = null;
  let cachedRect = null;
  let cachedCover = null;
  let lastImageBoxW = 0;
  let lastImageBoxH = 0;
  let isShown = false;
  let hiddenHost = null;
  let resizeObserver = null;
  let mutationObserver = null;
  let observingLayout = false;

  const showingGrid = () => Boolean(
    image.hidden && sourceViews && !sourceViews.hidden && sourceViews.clientWidth > 0 && sourceViews.clientHeight > 0
  );

  function invalidateRect() {
    cachedRect = null;
  }

  function invalidateLayout() {
    cachedRect = null;
    cachedCover = null;
  }

  function setLayoutObserving(active) {
    if (active === observingLayout) return;
    observingLayout = active;
    if (active) {
      invalidateLayout();
      window.addEventListener('resize', invalidateRect, { passive: true });
      window.addEventListener('scroll', invalidateRect, { passive: true, capture: true });
      if (typeof ResizeObserver === 'function') {
        resizeObserver ??= new ResizeObserver(invalidateLayout);
        resizeObserver.observe(image);
        resizeObserver.observe(viewport);
      }
      if (typeof MutationObserver === 'function') {
        mutationObserver ??= new MutationObserver(() => { cachedCover = null; });
        mutationObserver.observe(viewport, { attributes: true, attributeFilter: ['class'] });
        mutationObserver.observe(image, { attributes: true, attributeFilter: ['class', 'style'] });
      }
    } else {
      window.removeEventListener('resize', invalidateRect);
      window.removeEventListener('scroll', invalidateRect, true);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      cachedRect = null;
    }
  }

  function onPointerMove(event) {
    if (!canvas || canvas.hidden) {
      pointerTarget.on = 0;
      return;
    }
    const rect = cachedRect ?? (cachedRect = canvas.getBoundingClientRect());
    const halfMin = Math.min(rect.width, rect.height) / 2;
    if (halfMin <= 0) {
      cachedRect = null;
      pointerTarget.on = 0;
      return;
    }
    pointerTarget.x = (event.clientX - rect.left - rect.width / 2) / halfMin;
    pointerTarget.y = -(event.clientY - rect.top - rect.height / 2) / halfMin;
    pointerTarget.on = (
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    ) ? 1 : 0;
  }

  function onPointerClear() {
    pointerTarget.on = 0;
  }

  function setPointerListening(active) {
    if (active === listening) return;
    listening = active;
    if (active) {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      document.documentElement.addEventListener('pointerleave', onPointerClear);
      window.addEventListener('blur', onPointerClear);
    } else {
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('pointerleave', onPointerClear);
      window.removeEventListener('blur', onPointerClear);
      pointerTarget.on = 0;
      pointerSmooth.on = 0;
    }
  }

  function setup() {
    if (gl) return true;
    if (failed) return false;
    try {
      canvas = document.createElement('canvas');
      canvas.className = 'generating-effect';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.hidden = true;
      gl = canvas.getContext('webgl', { antialias: false, alpha: false });
      if (!gl) throw new Error('WebGL is unavailable.');
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VS));
      gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      u = Object.fromEntries([
        'uRes', 'uMouse', 'uHover', 'uDpr', 'uT', 'uAge', 'uLoad',
        'uFront', 'uK', 'uFade', 'uDark', 'uRadius',
        'uImg', 'uUv0', 'uUvSize', 'uPrev', 'uPrevUv0', 'uPrevUvSize', 'uHasPrev',
      ].map((name) => [name, gl.getUniformLocation(program, name)]));
      const createTexture = () => {
        const created = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, created);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255]));
        return created;
      };
      const picture = () => ({ id: createTexture(), width: 1, height: 1 });
      texture = picture();
      previous = picture();
      gl.uniform1i(u.uImg, 0);
      gl.uniform1i(u.uPrev, 1);
      viewport.append(canvas);
      return true;
    } catch (error) {
      // No WebGL means no effect; the render itself is unaffected.
      console.warn('Generating effect disabled:', error);
      failed = true;
      canvas?.remove();
      canvas = gl = null;
      return false;
    }
  }

  function gridSignature() {
    if (!sourceViews) return '';
    const imgs = [...sourceViews.querySelectorAll('img')];
    return `grid:${sourceViews.clientWidth}x${sourceViews.clientHeight}:${imgs.map((el) => `${el.src}|${el.complete ? el.naturalWidth : 0}`).join(',')}`;
  }

  function uploadGrid() {
    const key = gridSignature();
    if (!key || key === uploaded) return;
    const gridRect = sourceViews.getBoundingClientRect();
    if (!gridRect.width || !gridRect.height) return;
    const scale = Math.min(1, 1280 / Math.max(gridRect.width, gridRect.height));
    const cw = Math.max(2, Math.round(gridRect.width * scale));
    const ch = Math.max(2, Math.round(gridRect.height * scale));
    gridScratch ??= document.createElement('canvas');
    gridScratch.width = cw;
    gridScratch.height = ch;
    const ctx = gridScratch.getContext('2d');
    const dark = isDarkTheme();
    ctx.fillStyle = dark ? '#1c1c1e' : '#eaecef';
    ctx.fillRect(0, 0, cw, ch);
    for (const panel of sourceViews.querySelectorAll('.source-panel')) {
      const pr = panel.getBoundingClientRect();
      const px = (pr.left - gridRect.left) * scale;
      const py = (pr.top - gridRect.top) * scale;
      const pw = pr.width * scale;
      const ph = pr.height * scale;
      ctx.fillStyle = dark ? '#242426' : '#f4f4f6';
      ctx.fillRect(px, py, pw, ph);
      const img = panel.querySelector('img');
      if (img && img.complete && img.naturalWidth && img.naturalHeight) {
        const ir = img.getBoundingClientRect();
        const iw = ir.width * scale;
        const ih = ir.height * scale;
        const ix = (ir.left - gridRect.left) * scale;
        const iy = (ir.top - gridRect.top) * scale;
        const fit = Math.min(iw / img.naturalWidth, ih / img.naturalHeight);
        const dw = img.naturalWidth * fit;
        const dh = img.naturalHeight * fit;
        ctx.drawImage(img, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
      }
    }
    try {
      hasPrevious = phase === 'revealing' && Boolean(uploaded);
      if (hasPrevious) [texture, previous] = [previous, texture];
      gl.bindTexture(gl.TEXTURE_2D, texture.id);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, gridScratch);
      uploaded = key;
      texture.width = cw;
      texture.height = ch;
    } catch {
      uploaded = '';
    }
  }

  // The texture follows whichever stage surface is active (#vehicle or multi-photo #source-views),
  // so switching views mid-render keeps the effect on what's shown and reveals seamlessly onto the render.
  function upload() {
    if (showingGrid()) {
      uploadGrid();
      return;
    }
    const src = image.src;
    if (!src || src === uploaded || !image.complete || !image.naturalWidth) return;
    const scale = Math.min(1, Math.min(MAX_TEXTURE, gl.getParameter(gl.MAX_TEXTURE_SIZE)) / Math.max(image.naturalWidth, image.naturalHeight));
    let source = image;
    if (scale < 1) {
      scratch ??= document.createElement('canvas');
      scratch.width = Math.round(image.naturalWidth * scale);
      scratch.height = Math.round(image.naturalHeight * scale);
      scratch.getContext('2d').drawImage(image, 0, 0, scratch.width, scratch.height);
      source = scratch;
    }
    try {
      hasPrevious = phase === 'revealing' && Boolean(uploaded);
      if (hasPrevious) [texture, previous] = [previous, texture];
      gl.bindTexture(gl.TEXTURE_2D, texture.id);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
      uploaded = src;
      texture.width = image.naturalWidth;
      texture.height = image.naturalHeight;
    } catch {
      uploaded = '';
    }
  }

  // Where the picture (or multi-photo source grid) sits in the stage, snapped outward to device pixels.
  function target(dpr) {
    if (showingGrid()) {
      if (!uploaded.startsWith('grid:')) return undefined;
      return {
        left: sourceViews.offsetLeft,
        top: sourceViews.offsetTop,
        width: sourceViews.clientWidth,
        height: sourceViews.clientHeight,
      };
    }
    if (image.hidden || !uploaded) return null;
    if (image.src !== uploaded) return undefined;
    const boxWidth = image.clientWidth;
    const boxHeight = image.clientHeight;
    if (!boxWidth || !boxHeight) return null;
    if (cachedCover === null || boxWidth !== lastImageBoxW || boxHeight !== lastImageBoxH) {
      cachedCover = getComputedStyle(image).objectFit === 'cover';
      lastImageBoxW = boxWidth;
      lastImageBoxH = boxHeight;
    }
    const cover = cachedCover;
    const scale = (cover ? Math.max : Math.min)(boxWidth / texture.width, boxHeight / texture.height);
    const x = (boxWidth - texture.width * scale) / 2;
    const y = (boxHeight - texture.height * scale) / 2;
    const rect = image.getBoundingClientRect();
    const out = (origin, v, round) => round((origin + v) * dpr) / dpr - origin;
    const left = Math.max(0, out(rect.left, Math.max(0, x), Math.floor));
    const top = Math.max(0, out(rect.top, Math.max(0, y), Math.floor));
    const right = Math.min(boxWidth, out(rect.left, Math.min(boxWidth, boxWidth - x), Math.ceil));
    const bottom = Math.min(boxHeight, out(rect.top, Math.min(boxHeight, boxHeight - y), Math.ceil));
    if (right - left < 1 || bottom - top < 1) return null;
    return { left: image.offsetLeft + left, top: image.offsetTop + top, width: right - left, height: bottom - top };
  }

  const differs = (a, b) => ['left', 'top', 'width', 'height'].some((key) => Math.abs(a[key] - b[key]) > 0.5);
  const lerpBox = (a, b, k) => Object.fromEntries(['left', 'top', 'width', 'height'].map((key) => [key, a[key] + (b[key] - a[key]) * k]));

  function draw(box, dpr, dtMs) {
    if (
      !lastDrawnBox
      || lastDrawnBox.left !== box.left
      || lastDrawnBox.top !== box.top
      || lastDrawnBox.width !== box.width
      || lastDrawnBox.height !== box.height
    ) {
      canvas.style.left = `${box.left}px`;
      canvas.style.top = `${box.top}px`;
      canvas.style.width = `${box.width}px`;
      canvas.style.height = `${box.height}px`;
      lastDrawnBox = { left: box.left, top: box.top, width: box.width, height: box.height };
      cachedRect = null;
    }
    const width = Math.max(1, Math.round(box.width * dpr));
    const height = Math.max(1, Math.round(box.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);

    const fit = ({ width: w, height: h }) => {
      const scale = Math.max(box.width / w, box.height / h);
      const size = [box.width / (w * scale), box.height / (h * scale)];
      return [(1 - size[0]) / 2, (1 - size[1]) / 2, size[0], size[1]];
    };
    const [u0, v0, uSize, vSize] = fit(texture);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture.id);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, previous.id);
    gl.uniform1f(u.uHasPrev, hasPrevious ? 1 : 0);
    if (hasPrevious) {
      const [pu0, pv0, puSize, pvSize] = fit(previous);
      gl.uniform2f(u.uPrevUv0, pu0, pv0);
      gl.uniform2f(u.uPrevUvSize, puSize, pvSize);
    }
    gl.uniform2f(u.uUv0, u0, v0);
    gl.uniform2f(u.uUvSize, uSize, vSize);

    const revealing = phase === 'revealing' && revealStart > 0;
    const s = revealing ? reveal : -1;

    // Smooth cursor tracking (quieted automatically once the reveal begins or under reduced motion).
    const moveAlpha = Math.min(1, dtMs / 120);
    pointerSmooth.x += (pointerTarget.x - pointerSmooth.x) * moveAlpha;
    pointerSmooth.y += (pointerTarget.y - pointerSmooth.y) * moveAlpha;
    const hoverGoal = !still && !revealing ? pointerTarget.on : 0;
    pointerSmooth.on += (hoverGoal - pointerSmooth.on) * Math.min(1, dtMs / 250);

    // Smooth dark/light transition if the theme toggle is clicked mid-render.
    darkMix += ((isDarkTheme() ? 1 : 0) - darkMix) * Math.min(1, dtMs / 200);

    const effAge = still ? 1.65 : age;
    const effT = effAge * 1.3 + runIndex * 7.3;

    // Quiet the idle rings smoothly as the reveal front launches.
    const c = revealing ? (1 - easeOut(clamp01(s / 0.16))) : 1;
    const loadStrength = easeOut(effAge / 0.7) * c;

    // Reach past every corner on any aspect ratio (square, 4:3, 16:9, ultra-wide, portrait).
    const maxR = Math.hypot(box.width, box.height) / Math.min(box.width, box.height);
    const targetFront = maxR * 1.16 + 0.24;

    const front = still || !revealing
      ? -1
      : (Math.min(1, s / 0.85) ** 0.7) * targetFront - 0.05;
    // Ease K in rapidly at reveal start so the central flash never pops on frame 1, then settle to 0.
    const kStrength = still || !revealing
      ? 0
      : smoothstep(s / 0.06) * (1 - clamp01((s - 0.55) / 0.45));

    // Under reduced motion, trade the expanding shockwave reveal for a calm plain fade.
    const effFade = still && revealing ? easeOut(fade) * (1 - easeOut(s)) : easeOut(fade);

    gl.uniform2f(u.uRes, width, height);
    gl.uniform2f(u.uMouse, pointerSmooth.x, pointerSmooth.y);
    gl.uniform1f(u.uHover, pointerSmooth.on);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1f(u.uT, effT);
    gl.uniform1f(u.uAge, effAge);
    gl.uniform1f(u.uLoad, loadStrength);
    gl.uniform1f(u.uFront, front);
    gl.uniform1f(u.uK, kStrength);
    gl.uniform1f(u.uFade, effFade);
    gl.uniform1f(u.uDark, darkMix);
    gl.uniform1f(u.uRadius, 14);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // The canvas draws the active stage surface itself, so the underlying image or multi-photo grid
  // steps aside while it shows: a frame changing shape never uncovers the host at its new size.
  function show(visible) {
    const host = visible ? (showingGrid() ? sourceViews : image) : null;
    if (visible === isShown && host === hiddenHost) return;
    isShown = visible;
    canvas.hidden = !visible;
    if (hiddenHost && hiddenHost !== host) hiddenHost.style.visibility = '';
    hiddenHost = host;
    if (hiddenHost) hiddenHost.style.visibility = 'hidden';
    if (!visible) {
      image.style.visibility = '';
      if (sourceViews) sourceViews.style.visibility = '';
    }
    cachedRect = null;
  }

  function finish() {
    phase = 'idle';
    shown = null;
    morph = null;
    hasPrevious = false;
    setPointerListening(false);
    setLayoutObserving(false);
    show(false);
  }

  function tick(now) {
    raf = 0;
    const dtMs = Math.min(100, Math.max(0, now - last));
    const dt = dtMs / 1000;
    last = now;
    age += dt;
    fade = Math.min(1, fade + dt / FADE_IN);

    const before = uploaded;
    upload();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const goal = target(dpr);
    // A new picture with another shape (a render in a new aspect ratio) morphs the frame smoothly.
    if (uploaded !== before && shown && goal && differs(shown, goal)) morph = { from: shown, start: now };
    let box = goal === undefined ? shown : goal;
    if (morph && goal) {
      const k = Math.min(1, (now - morph.start) / 1000 / MORPH);
      box = lerpBox(morph.from, goal, still ? 1 : easeInOut(k));
      if (k >= 1) morph = null;
    }
    shown = box;

    if (phase === 'revealing') {
      // Wait for the newly rendered image (or restored source grid) before launching the reveal front.
      const ready = showingGrid() ? uploaded.startsWith('grid:') : image.src === uploaded;
      if (!revealStart && (ready || now - revealAsked > REVEAL_WAIT)) revealStart = now;
      reveal = revealStart ? clamp01((now - revealStart) / 1000 / REVEAL) : 0;
      if (reveal >= 1 && !morph) {
        finish();
        return;
      }
    }

    show(Boolean(box));
    if (box) draw(box, dpr, dtMs);
    raf = requestAnimationFrame(tick);
  }

  return {
    start() {
      if (!setup()) return;
      if (phase === 'idle') {
        runIndex += 1;
        age = 0;
        fade = 0;
        darkMix = isDarkTheme() ? 1 : 0;
      }
      // A render started during a reveal smoothly takes the picture back into loading.
      phase = 'running';
      reveal = 0;
      revealStart = 0;
      hasPrevious = false;
      still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      setPointerListening(true);
      setLayoutObserving(true);
      last = performance.now();
      raf ||= requestAnimationFrame(tick);
    },
    stop() {
      if (phase !== 'running') return;
      phase = 'revealing';
      revealAsked = performance.now();
      revealStart = 0;
    },
  };
}
