const SIDE_BOX = '-2 -5 124 57';
const HEIGHT_BOX = '-2 -9 124 61';
const TOP_BOX = '-2 -2 124 58';
const METAL = 'var(--car-icon)';
const ACCENT = 'var(--accent-text)';
const WHEEL_X = [23.1, 97.4];
const WHEEL_Y = 36.1;
const ROAD_Y = 46.4;
const SILL_Y = 38;
const SEDAN_SILL_Y = 40.55;
const round = (value) => +(+value).toFixed(2);

// The alternate shapes use the same solid fill and cutout glass as the supplied Sedan.
const profiles = {
  hatchback: {
    side: 'M10 38Q6 36 7 30l2-8 12-12Q26 5 36 5h13q14 0 25 12l7 6 14 1q11 1 14 9l-2 5',
    glass: 'M16 21l10-10q3-2 10-2h7l1 12ZM48 9q13 0 22 9l4 4-25-1Z',
    axles: [24, 89], wheelRadius: 8.8,
  },
  suv: {
    side: 'M6 38V23l4-17q1-4 7-4h48q11 0 23 18l17 3q9 2 12 10l-2 5',
    glass: 'M14 19l3-13h29v13ZM51 6h14q9 0 18 14H51Z',
    lift: 2,
  },
  pickup: {
    side: 'M3 38V21h37V8q0-5 6-5h17q11 0 25 18l19 2q10 1 11 10v5',
    glass: 'M45 20V9q0-2 3-2h15q9 0 19 13Z',
    lift: 2,
  },
  coupe: {
    side: 'M4 36v-9q0-6 9-7l12-3C36 8 46 5.8 56 6.5 66 7.2 72 13 79 19.2c12-1.5 25-1 33 4.3q6 4 5 10l-3 4.5',
    glass: 'M30 17.7C40 10.5 51 8.8 58 10.1q9 1.6 16 8.7l-23 .8Z',
  },
  convertible: {
    side: 'M5 38q-2-5 1-11 3-5 20-6l10-1 2-4q1-2 4-2l4 1q2 1 2 4l1 4q6 3 13 0l8-2L58 10q-2-2 1-3 3-1 6 2l14 11q15-2 27 2 9 3 11 11l-3 5',
  },
};

// The supplied silhouettes are oriented with the nose to the right. The roof
// contours follow their window openings in the same 120 by 54 coordinate system.
const topViews = {
  hatchback: {
    asset: 'car-top-hatchback.svg',
    roof: 'M20.8 13.7q24-.6 52.5.7 4.4 12.6 0 25.2-28.5 1.3-52.5.7 4.7-13.3 0-26.6Z',
  },
  suv: {
    asset: 'car-top-suv.svg',
    roof: 'M12.8 12.8h59.7q4.5 14.2 0 28.4H12.8q3.1-14.2 0-28.4Z',
  },
  pickup: {
    asset: 'car-top-pickup.svg',
    roof: 'M46 12.8h26.5q4.5 14.2 0 28.4H46q1.7-14.2 0-28.4Z',
    bands: 'M45 23h73M45 31h73',
  },
  coupe: {
    asset: 'car-top-sport.svg',
    roof: 'M35 15q14-1 32 .6 4 11.4 0 22.8Q49 40 35 39q4-12 0-24Z',
  },
  convertible: {
    asset: 'car-top-convertible.svg',
    closed: 'car-top-convertible-closed.svg',
    roof: 'M29.8 16.5q2.7-5 13.2-5.3l24 2.6q4 13.2 0 26.4l-24 2.6q-10.5-.3-13.2-5.3-4.8-10.5 0-21Z',
    bands: 'M2 23h24m55 0h37M2 31h24m55 0h37',
  },
};

const sedanSide = '<image href="/car-side.svg" width="120" height="46.28"/>';
const sedanTop = '<image href="/car-top.svg" width="54" height="120" transform="translate(120 0) rotate(90)"/>';
// Coordinates trace the roof panel between the windows in car-top.svg.
const sedanRoof = '<g transform="translate(120 0) rotate(90)"><svg width="54" height="120" viewBox="786 125 292 652">'
  + '<path d="M846 376q86-21 172 0 12 48 10.5 109-1 60-20.5 106.6-76 16.8-152 0-19-46.6-20.5-106.6-1-61 10.5-109Z" fill="var(--car-roof)"/></svg></g>';
let sequence = 0;

// Every drawing here faces left: the supplied silhouettes nose to the right, so the content is
// mirrored around the middle of its own box. One direction for all of them, on the cards and in
// the vehicle panel alike.
function svg(box, content, { flipped = true } = {}) {
  if (!flipped) return `<svg viewBox="${box}" aria-hidden="true" focusable="false">${content}</svg>`;
  const [x, , width] = box.split(' ').map(Number);
  return `<svg viewBox="${box}" aria-hidden="true" focusable="false">`
    + `<g transform="translate(${+(2 * (x + width / 2)).toFixed(2)} 0) scale(-1 1)">${content}</g></svg>`;
}

function clippedColor(shape, color, overlay = '') {
  const id = `vehicle-color-${++sequence}`;
  return `<mask id="${id}" x="-3" y="-6" width="126" height="60" maskUnits="userSpaceOnUse" style="mask-type:alpha">${shape}</mask>`
    + `<g mask="url(#${id})"><path d="M-3-6h126v60H-3Z" fill="${color}"/>${overlay}</g>`;
}

function splitSedanSide() {
  const inner = WHEEL_X.map((x) => `M${x - 10.5} ${WHEEL_Y}a10.5 10.5 0 1 0 21 0a10.5 10.5 0 1 0-21 0Z`).join('');
  const id = `sedan-wheel-cut-${++sequence}`;
  const body = `<clipPath id="${id}-body"><path clip-rule="evenodd" d="M-1-1h122v49H-1Z${inner}"/></clipPath>`
    + `<g clip-path="url(#${id}-body)">${sedanSide}</g>`;
  const wheels = `<clipPath id="${id}-wheels"><path d="${inner}"/></clipPath>`
    + `<g clip-path="url(#${id}-wheels)">${sedanSide}</g>`;
  return { body, wheels };
}

function drawnSide(profile) {
  const axles = profile.axles ?? WHEEL_X;
  const radius = profile.wheelRadius ?? 10;
  const hub = radius * .6;
  const axleY = WHEEL_Y + 10 - radius;
  const arch = radius + 2.6;
  const sill = [...axles].reverse().map((x) => `H${x + arch}a${arch} ${arch} 0 0 0-${arch * 2} 0`).join('') + 'H7Z';
  const wheels = axles.map((x) => `<path d="M${x - radius} ${axleY}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0-${radius * 2} 0Z M${x - hub} ${axleY}a${hub} ${hub} 0 1 0 ${hub * 2} 0a${hub} ${hub} 0 1 0-${hub * 2} 0Z" fill="#fff" fill-rule="evenodd"/>`).join('');
  return { body: `<path d="${profile.side}${sill}${profile.glass ?? ''}" fill="#fff" fill-rule="evenodd"/>`, wheels };
}

function sideDocument(style, { stripe = false, heightDelta, part = '' } = {}) {
  const profile = profiles[style] ?? profiles.coupe;
  const heightDiagram = Number.isFinite(heightDelta);
  const baseShift = -(profile.lift ?? 0);
  const sedanOffset = heightDiagram && style === 'sedan' ? SILL_Y - SEDAN_SILL_Y : 0;
  // Use a common baseline for the diagram so the options can be compared at a glance.
  const shift = heightDiagram ? baseShift + sedanOffset - heightDelta * .12 : baseShift;
  const { body, wheels } = style === 'sedan' ? splitSedanSide() : drawnSide(profile);
  const accent = stripe ? `<path d="M3 27h114" stroke="${ACCENT}" stroke-width="5"/>` : '';
  const sill = SILL_Y + baseShift - (heightDelta ?? 0) * .12;
  const clearance = heightDiagram ? `<path d="M5 ${ROAD_Y}h110" stroke="currentColor" stroke-width="1.25" opacity=".62"/>`
    + `<path d="M43 ${sill}h34V${ROAD_Y}H43Z" fill="${ACCENT}" opacity=".2"/>`
    + `<path d="M60 ${sill}V${ROAD_Y}M55 ${sill}h10m-10 ${ROAD_Y - sill}h10" fill="none" stroke="${ACCENT}" stroke-width="1.5"/>` : '';
  return svg(heightDiagram ? HEIGHT_BOX : SIDE_BOX, clippedColor(wheels, METAL)
    + `<g transform="translate(0 ${shift})">${clippedColor(body, METAL, accent)}${part}</g>` + clearance);
}

export function vehicleSide(style, options = {}) {
  return sideDocument(style, options);
}

// The sill shapes are the ones from the new icon set, lifted from its drawings and registered on
// the car the app already draws: the source box is stretched between the two arches, so the skirt
// keeps the profile it was drawn with instead of being redrawn here. Fenders stay in part-art.js:
// the new drawing shows them from above, one arch at each corner, which a side view cannot carry.
const LIFTED_SKIRTS = {
  street: {
    d: 'M166.77 171.57Q165.69 170.01 167.59 170.01L346.31 170.01Q348.21 170.01 347.96 171.89L346.83 180.02Q346.31 183.79 342.51 183.79L178.99 183.79Q175.19 183.79 173.03 180.66Z',
    box: [165.69, 170.01, 348.21, 183.79],
    top: -1.4,
    height: 4.4,
    fill: 'var(--car-roof)',
  },
  blades: {
    d: 'M178.04 173.81Q178.04 171.91 179.94 171.91L332.06 171.91Q333.96 171.91 334.5 170.09L336.26 164.22Q336.81 162.4 338.71 162.4L342.51 162.4Q344.41 162.4 344.28 164.3L342.71 186.17Q342.51 189.02 339.66 188.92L205.61 184.39Q201.81 184.26 198.13 183.31L180.8 178.8Q178.04 178.09 178.04 175.23Z',
    box: [178.04, 162.4, 344.41, 189.02],
    top: .4,
    height: 5,
    fill: 'var(--accent-text)',
  },
};

function partShapes(style, kind) {
  const shape = LIFTED_SKIRTS[kind];
  if (!shape) return '';
  const profile = profiles[style] ?? profiles.coupe;
  const axles = profile.axles ?? WHEEL_X;
  const radius = profile.wheelRadius ?? 10;
  const sill = style === 'sedan' ? SEDAN_SILL_Y : SILL_Y;
  const arch = style === 'sedan' ? 10.5 : radius + 2.6;
  const [x0, y0, x1, y1] = shape.box;
  const left = axles[0] + arch;
  const right = axles[1] - arch;
  const scaleX = (right - left) / (x1 - x0);
  const scaleY = shape.height / (y1 - y0);
  const tx = left - x0 * scaleX;
  const ty = sill + shape.top - y0 * scaleY;
  // The keyline is sized in source units, so it lands at 0.7 after the stretch.
  return `<g transform="translate(${round(tx)} ${round(ty)}) scale(${round(scaleX)} ${round(scaleY)})">`
    + `<path d="${shape.d}" fill="${shape.fill}" stroke="var(--card)" stroke-width="${round(.7 / scaleY)}" paint-order="stroke" stroke-linejoin="round"/>`
    + '</g>';
}

export function vehicleSidePart(style, kind) {
  return sideDocument(style, { part: partShapes(style, kind) });
}

// Rear spoilers drawn on the rear half of each side profile: the gray car with its glass and wheel
// cutouts, and the part in solid ink. Points are in drawn coordinates (after any lift), read from
// each outline: `deck` is the trailing edge of the trunk lid and `deckTo` a point further forward
// on it, so a lip or ducktail follows the lid's slope; `roof` is where the outer roof line meets
// the top of the rear glass, with `roofTo` further along the roof. Tailgate bodies carry their
// spoilers at the roof. Each body has its own tight `box` on the rear, with a little room above
// and behind the car for the taller parts.
const spoilerAnchors = {
  // car-side.svg: lid from (5.1 13.6) to the rear glass at (15.4 11.2); glass up to the roof at (26.4 6).
  sedan: { box: '-3 -3 46 28', deck: [3.4, 14], deckTo: [15.4, 11.2], roof: [28.4, 5.5], roofTo: [34, 3.2], bumper: .2 },
  hatchback: { box: '2 -2 44 28', tailgate: true, roof: [23.4, 7.8], roofTo: [31, 5.2] },
  suv: { box: '0 -6 44 28', tailgate: true, roof: [12, 1], roofTo: [20, 0] },
  pickup: { box: '-1 -4 56 31', deck: [3.4, 19], deckTo: [20, 19], roof: [43.6, 1.6], roofTo: [50, 1], bumper: 3 },
  coupe: { box: '0 2 48 29', deck: [5.8, 22.6], deckTo: [25, 17], roof: [39.3, 9.1], roofTo: [42.4, 8.1], bumper: 4 },
  convertible: { box: '2 8 46 26', deck: [8.4, 24.8], deckTo: [26, 21], bumper: 5 },
};
// Lip, ducktail and roof spoilers read at card size a little larger than life.
const PART_SCALE = 1.3;

// Shapes in a local frame: x runs forward along the lid or roof, negative x points to the rear,
// and negative y is up, away from the body.
const localShapes = {
  // A thin strip on the lid's trailing edge with a slight kick at the end.
  lip: 'M5 .2L-.2 .2Q-1.2 .1-2-1.3L-1.6-2Q.4-1 5-.4Z',
  // Grows from the middle of the lid and sweeps up into the tail, one piece with the body.
  ducktail: 'M9.5 .2Q3-.5-1.6-3.8L-2.2-3.3Q-1.4-.8-.5.4Z',
  // A small wing on the outer roof line, pointing back over the rear glass.
  roof: 'M3.6 .2L-2.6 .3L-3.6-1.2L-2.8-1.9Q.4-1 3.6-.5Z',
  // Tailgate cars: a longer roof spoiler past the corner (lip) or a raked, kicked-up one (roof).
  tailgateLip: 'M5 .2L0 .2L-5.2 1.1L-5.1-.5Q.4-1.4 5-1.3Z',
  tailgateRoof: 'M6 .2L0 .2L-6.2-2.1L-5.9-4.1Q0-2.4 6-1.7Z',
};

const angle = ([x0, y0], [x1, y1]) => (Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI).toFixed(1);
const placed = (shape, at, to) => `<path d="${shape}" fill="currentColor" transform="translate(${at[0]} ${at[1]}) rotate(${angle(at, to)}) scale(${PART_SCALE})"/>`;

// The GT wing seen from the side: the endplate shows as a flat plate, its rear edge a little higher,
// on two thin straight struts that splay into an inverted V down to the lid. It stays behind the
// rear bumper line.
function wing({ deck: [x0, y0], deckTo: [x1, y1], bumper = 0 }) {
  const slope = (y1 - y0) / (x1 - x0);
  const lidY = (x) => +(y0 + (x - x0) * slope + .4).toFixed(2);
  const rear = Math.max(x0 - 1.4, bumper + .4);
  const front = rear + 9.4;
  const top = y0 - 10;
  const plate = `M${rear} ${top - .8}L${front} ${top + .6}L${front} ${top + 3.4}L${rear} ${top + 2.9}Z`;
  // Each strut: a thin quad from under the plate down to the lid.
  const strut = (xTop, xFoot) => `M${xTop} ${top + 3}L${xTop + .8} ${top + 3.1}L${xFoot + .8} ${lidY(xFoot + .4)}L${xFoot} ${lidY(xFoot)}Z`;
  return `<path d="${plate}${strut(rear + 3.4, rear + 2)}${strut(rear + 4.6, rear + 6.6)}" fill="currentColor"/>`;
}

export function vehicleSpoiler(style, part) {
  const profile = profiles[style] ?? profiles.coupe;
  const anchors = spoilerAnchors[style] ?? spoilerAnchors.coupe;
  const { body, wheels } = style === 'sedan' ? splitSedanSide() : drawnSide(profile);
  const car = clippedColor(wheels, METAL) + `<g transform="translate(0 ${-(profile.lift ?? 0)})">${clippedColor(body, METAL)}</g>`;
  const box = anchors.box;
  if (part === 'original') return svg(box, car);
  let shape;
  if (anchors.tailgate) shape = placed(part === 'lip' ? localShapes.tailgateLip : localShapes.tailgateRoof, anchors.roof, anchors.roofTo);
  else if (part === 'wing') shape = wing(anchors);
  else if (part === 'roof' && anchors.roof) shape = placed(localShapes.roof, anchors.roof, anchors.roofTo);
  else shape = placed(localShapes[part] ?? localShapes.lip, anchors.deck, anchors.deckTo);
  return svg(box, car + shape);
}

export function vehicleTop(style, design) {
  const roofSelected = design === 'roof';
  const view = topViews[style] ?? topViews.coupe;
  const asset = (roofSelected && view.closed) || view.asset;
  const outline = style === 'sedan' ? sedanTop : `<image href="/${asset}" width="120" height="54"/>`;
  const roof = style === 'sedan' ? sedanRoof : `<path d="${view.roof}" fill="var(--car-roof)"/>`;
  const bands = view.bands ?? 'M2 23h116M2 31h116';
  const overlay = roofSelected ? roof : `<path d="${bands}" stroke="${ACCENT}" stroke-width="3.6"/>`;
  return svg(TOP_BOX, clippedColor(outline, METAL, overlay));
}
