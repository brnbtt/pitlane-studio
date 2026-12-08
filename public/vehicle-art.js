// Car drawings for the Customize cards and the vehicle rail, built from the car-icons-69-v5 set
// (public/car-*, kit-* and livery-* .webp): the car in dark gray line art faded to half opacity so
// it reads on either theme, and the chosen part in orange at full strength. Sides face left.
const ACCENT = 'var(--accent)';
const round = (value) => +(+value).toFixed(2);

// Measured on public/car-side-<style>.webp: image size, the ground row, the body sill above the
// tires, and each wheel as [cx, cy, r], all in image pixels.
const SIDES = {
  sedan: { size: [480, 155], ground: 154, sill: 140, wheels: [[93.5, 119, 35.3], [385, 118.4, 35.6]] },
  hatchback: { size: [480, 169], ground: 168, sill: 152, wheels: [[94.5, 131.3, 36.1], [392, 131.4, 35.6]] },
  coupe: { size: [480, 154], ground: 153, sill: 140, wheels: [[89.5, 117.2, 36.7], [387.5, 116.9, 36.8]] },
  pickup: { size: [480, 179], ground: 178, sill: 145, wheels: [[81.5, 138.9, 39.8], [366, 139.4, 39.2]] },
  suv: { size: [480, 200], ground: 199, sill: 165, wheels: [[81, 156, 43], [377, 156.9, 42.3]] },
  convertible: { size: [480, 152], ground: 151, sill: 138, wheels: [[88, 113.9, 38.8], [381.5, 115, 37.9]] },
};
// With no body style chosen the cards and the rail both show a sedan.
const styleOf = (style) => (SIDES[style] ? style : 'sedan');

export const carImage = (name) => `<img class="car-art" src="/${name}.webp" alt="" draggable="false" decoding="async">`;

let sequence = 0;

// The ride height diagram: the wheels stay on the road and the body moves by the height change,
// with the clearance under the sill marked in the accent.
function heightDiagram(style, deltaMm) {
  const { size: [width, height], ground, sill, wheels } = SIDES[style];
  const unit = width / 120;
  // The scale is set so the deepest stance (-60 mm) leaves the sill just above the road: a larger
  // exaggeration used to push the bar and the body past the ground and out of the frame.
  const perMm = Math.max(0, ground - sill - 1) / 60;
  const shift = round(-deltaMm * perMm);
  // Room above the drawing for a lift or a body that moves up, and below for one that moves down.
  const room = round(Math.max(0, -shift) + 4 * unit);
  const below = round(Math.max(0, shift) + 2 * unit);
  const href = `/car-side-${style}.webp`;
  const image = `<image href="${href}" width="${width}" height="${height}"/>`;
  const circles = wheels.map(([cx, cy, r]) => `M${round(cx - r - .5)} ${cy}a${r + .5} ${r + .5} 0 1 0 ${round(2 * r + 1)} 0a${r + .5} ${r + .5} 0 1 0 ${round(-2 * r - 1)} 0Z`).join('');
  const id = `car-height-${++sequence}`;
  const clips = `<clipPath id="${id}-body"><path clip-rule="evenodd" d="M-10 -10H${width + 10}V${height + 10}H-10Z${circles}"/></clipPath>`
    + `<clipPath id="${id}-wheels"><path d="${circles}"/></clipPath>`;
  // The sill can never reach the road: at most it stops 2 units short of it.
  const top = round(Math.min(sill + shift, ground - .5));
  const middle = round((wheels[0][0] + wheels[1][0]) / 2);
  const half = round(17 * unit);
  const tick = round(5 * unit);
  const clearance = `<path d="M${round(4 * unit)} ${ground}H${round(width - 4 * unit)}" stroke="currentColor" stroke-width="${round(1.25 * unit)}" opacity=".62"/>`
    + `<path d="M${middle - half} ${top}H${middle + half}V${ground}H${middle - half}Z" fill="${ACCENT}" opacity=".2"/>`
    + `<path d="M${middle} ${top}V${ground}M${middle - tick} ${top}h${2 * tick}M${middle - tick} ${ground}h${2 * tick}" fill="none" stroke="${ACCENT}" stroke-width="${round(1.5 * unit)}"/>`;
  return `<svg viewBox="${round(-2 * unit)} ${-room} ${round(width + 4 * unit)} ${round(height + room + below)}" aria-hidden="true" focusable="false">`
    + `<defs>${clips}</defs><g clip-path="url(#${id}-wheels)">${image}</g>`
    + `<g transform="translate(0 ${shift})"><g clip-path="url(#${id}-body)">${image}</g></g>${clearance}</svg>`;
}

export function vehicleSide(style, { stripe = false, heightDelta } = {}) {
  const body = styleOf(style);
  if (Number.isFinite(heightDelta)) return heightDiagram(body, heightDelta);
  return carImage(stripe ? `livery-side-${body}` : `car-side-${body}`);
}

// Parts drawn on each body style: skirts and fenders on the low rear half of the side view, rear
// spoilers on its high rear half (the sedan shows its spoilers from behind). A spoiler a body style
// is not offered (catalog `bodies`) is hidden; the sedan drawing is only a fallback.
const SPOILERS = {
  sedan: ['lip', 'ducktail', 'roof', 'wing'],
  hatchback: ['lip', 'roof'],
  suv: ['roof'],
  pickup: ['wing'],
  coupe: ['lip', 'ducktail', 'wing'],
  convertible: ['lip', 'ducktail', 'wing'],
};
export function vehicleSidePart(style, group, kind) {
  let body = styleOf(style);
  if (group === 'spoiler' && kind !== 'original' && !SPOILERS[body].includes(kind)) body = 'sedan';
  return carImage(`kit-${group}-${kind}-${body}`);
}

export function vehicleTop(style, design) {
  return carImage(`livery-${design === 'roof' ? 'roof' : 'stripes'}-${styleOf(style)}`);
}

// The flat silhouette for the small car in the vehicle rail.
export function vehicleMini(style) {
  return carImage(`car-mini-${styleOf(style)}`);
}

// Parts seen from the front or the rear: one sedan for every body style, cropped to the half of
// the car that carries the part, with an Original cut the same way for each row.
const FRONT_REAR = {
  front: ['lip', 'splitter'],
  hood: ['vented', 'carbon'],
  diffuser: ['street', 'race'],
  exhaust: ['dual', 'quad', 'titanium'],
};
export const kitArt = Object.fromEntries(Object.entries(FRONT_REAR).flatMap(([category, parts]) =>
  ['original', ...parts].map((option) => [`${category}.${option}`, carImage(`kit-${category}-${option}`)])));
