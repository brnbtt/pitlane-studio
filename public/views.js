// Pure helpers for the design bay's photo sheet. No DOM access, so the tests import them too.
import { FOUR_VIEW_PANELS, VIEW_ANGLES } from './catalog.js';

// A file name such as "traseira.jpg" or "rear-left.png" is usually the best first guess. The
// quarter-view patterns come first and need a "3/4", "quarter", "left" or "right"; a bare "rear"
// or "front" is the straight view. Words are matched whole, so "hatchback" or "background" is not
// read as "back" and "inside" is not read as "side".
// The quarter marker may be glued to the word ("rear34", "traseira3-4"), so the hint word ends on
// "not a letter" rather than a word boundary, which would fail between "rear" and "34".
const QUARTER = String.raw`(?![a-zà-ú])[ \-]*(?:34|3[ \-]?[/]?[ \-]?4|quarter|left|right|esq\w*|dir\w*)`;
const ANGLE_HINTS = [
  ['front34', new RegExp(String.raw`\b(?:front|frente|dianteir\w*)` + QUARTER)],
  ['rear34', new RegExp(String.raw`\b(?:rear|traseir\w*|tr[aá]s|back)` + QUARTER)],
  ['side', /\b(?:side|lateral|lado|perfil|profile)\b/],
  ['front', /\b(?:front|frente|dianteir\w*)\b/],
  ['rear', /\b(?:rear|traseir\w*|tr[aá]s|back)\b/]
];

export function guessAngle(name) {
  // Underscores and dots are separators here, not word characters: "IMG_rear-left" is a rear
  // three-quarter, and "hatchback" is one word with no angle in it.
  const text = String(name).toLowerCase().replace(/[_.]+/g, ' ');
  return ANGLE_HINTS.find(([, pattern]) => pattern.test(text))?.[0];
}

// Fill in an angle for every file that has none yet: first from its name, then from a
// preference list, never reusing an angle already taken. `choices` maps file to angle id.
// `skip` names the files whose angle a read will decide (or already failed to); they keep no guess.
export function assignDefaultAngles(files, choices, skip = null) {
  const used = new Set(files.map((file) => choices.get(file)).filter(Boolean));
  for (const file of files) {
    if (choices.has(file) || skip?.(file)) continue;
    const guess = guessAngle(file.name);
    if (guess && !used.has(guess)) {
      choices.set(file, guess);
      used.add(guess);
    }
  }
  files.forEach((file, index) => {
    if (choices.has(file) || skip?.(file)) return;
    const preference = index === 0 ? ['front34', 'side', 'rear34', 'front', 'rear'] : ['rear34', 'side', 'front', 'rear', 'front34'];
    // Five angles for at most four photos, so this never runs dry; if it ever did, the photo stays
    // unassigned (no panel) instead of holding an undefined angle.
    const angle = preference.find((id) => !used.has(id));
    if (!angle) return;
    choices.set(file, angle);
    used.add(angle);
  });
}

// Four views: each photo keeps its assigned angle and the first unused angles fill the
// remaining panels, so no angle appears twice. Panels follow the catalog's angle order.
// Returns null when the plan does not apply (no photo, or every panel photographed). One photo is
// allowed: the model then draws three of the four angles, which the design bay warns about.
// With `guess` off no angle is invented: a photo still waiting for its angle keeps a panel with
// `angle` undefined and does not take an angle away from the generated panels.
export function buildViewPlan(files, choices, guess = true) {
  if (files.length < 1 || files.length >= FOUR_VIEW_PANELS.length) return null;
  if (files.some((file) => !file)) return null;
  if (guess) assignDefaultAngles(files, choices);
  const used = files.map((file) => choices.get(file));
  const assigned = used.filter(Boolean);
  if (new Set(assigned).size !== assigned.length) return { error: 'Give each photo a different angle.' };
  const angleById = (id) => VIEW_ANGLES.find((angle) => angle.id === id);
  // With both three-quarter views photographed, the straight front and rear complete the car
  // better than a side view; otherwise missing angles follow the catalog order.
  const bothThreeQuarters = assigned.includes('front34') && assigned.includes('rear34');
  const fillOrder = bothThreeQuarters ? ['front', 'rear', 'side'].map(angleById) : VIEW_ANGLES;
  const generated = fillOrder.filter(({ id }) => !assigned.includes(id)).slice(0, FOUR_VIEW_PANELS.length - files.length);
  // An unknown angle sorts last instead of first (indexOf gives -1), so a photo still being read
  // never takes the top-left cell from a photo that already has its angle.
  const rank = (panel) => (VIEW_ANGLES.indexOf(panel.angle) + 1 || VIEW_ANGLES.length + 1);
  const panels = [
    ...files.map((file, index) => ({ kind: 'photo', angle: angleById(used[index]), file })),
    ...generated.map((angle) => ({ kind: 'generate', angle, file: null }))
  ].sort((a, b) => rank(a) - rank(b));
  return { panels };
}

// History pruning: the keys to delete so only the newest `keep` survive. Pure, so the arithmetic
// is testable without a browser; its argument is how many records to KEEP.
export const staleRecords = (keys, keep) => keys.slice(0, Math.max(0, keys.length - keep));

// Studio views: the four studio angles, all drawn, with the photos only as references.
export const STUDIO_ANGLES = ['front34', 'side', 'rear34', 'front'];
export function studioViewPlan() {
  return { studio: true, panels: STUDIO_ANGLES.map((id) => ({ kind: 'generate', angle: VIEW_ANGLES.find((angle) => angle.id === id), file: null })) };
}

// The final renders offered for a photo count, the default first. Each one means the same thing at
// every count, and the model never invents more than one angle nobody photographed:
// - `edit`: the main photo in its own scene, only the mods change;
// - `single`: the main photo in the studio, the other photos as references;
// - `sheet`: every photo in one studio sheet (three photos also draw the missing fourth angle);
// - `shoot`: four studio angles redrawn from the photos, offered from three photos up.
export function finalModes(count) {
  if (count <= 0) return [];
  if (count === 1) return ['edit', 'single'];
  if (count === 2) return ['edit', 'single', 'sheet'];
  return ['edit', 'single', 'sheet', 'shoot'];
}

export const layoutColumns = (count) => count <= 1 ? 1 : Math.ceil(Math.sqrt(count));

// Sheet panels are 16:9 tiles centered on the frame, using up to four columns.
// A panel much taller than the photo would leave empty space the model tends to fill by
// enlarging the car.
export function layoutCells(count, width, height, gap) {
  const cols = layoutColumns(count);
  const rows = Math.ceil(count / cols);
  let cellWidth = (width - gap * (cols - 1)) / cols;
  let cellHeight = cellWidth * 9 / 16;
  if (rows * cellHeight + gap * (rows - 1) > height) {
    cellHeight = (height - gap * (rows - 1)) / rows;
    cellWidth = cellHeight * 16 / 9;
  }
  const top = (height - (rows * cellHeight + gap * (rows - 1))) / 2;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, count - row * cols);
    const left = (width - (inRow * cellWidth + gap * (inRow - 1))) / 2;
    return { x: left + (i % cols) * (cellWidth + gap), y: top + row * (cellHeight + gap), w: cellWidth, h: cellHeight };
  });
}
