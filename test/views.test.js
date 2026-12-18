import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FINAL_FRAME } from '../public/catalog.js';
import { assignDefaultAngles, buildViewPlan, finalModes, guessAngle, layoutCells, staleRecords, studioViewPlan } from '../public/views.js';

const photo = (name) => ({ name });

test('an angle is guessed from the file name, in Portuguese or English', () => {
  // A quarter view needs the quarter said out loud; a bare name is the straight view it names.
  assert.equal(guessAngle('IMG_rear-left.png'), 'rear34');
  assert.equal(guessAngle('traseira 3-4.jpg'), 'rear34');
  assert.equal(guessAngle('frente-esquerda.jpg'), 'front34');
  assert.equal(guessAngle('traseira.jpg'), 'rear');
  assert.equal(guessAngle('foto trás.jpg'), 'rear');
  assert.equal(guessAngle('frente.jpg'), 'front');
  assert.equal(guessAngle('lateral direita.webp'), 'side');
  assert.equal(guessAngle('IMG_4031.jpg'), undefined);
  // Words that merely contain a hint are not a hint: a hatchback shot from the side is not a rear.
  assert.equal(guessAngle('hatchback-side.jpg'), 'side');
  assert.equal(guessAngle('background.png'), undefined);
  assert.equal(guessAngle('inside.jpg'), undefined);
});

test('default angles follow the names first and never repeat', () => {
  const files = [photo('IMG_1.jpg'), photo('traseira.jpg'), photo('IMG_2.jpg')];
  const choices = new Map();
  assignDefaultAngles(files, choices);
  // The name is read literally ("traseira" is the straight rear), then the remaining files take
  // the first unused angle, so no angle is used twice.
  assert.deepEqual(files.map((file) => choices.get(file)), ['front34', 'rear', 'rear34']);
  // A choice the studio already made is kept.
  const kept = new Map([[files[0], 'side']]);
  assignDefaultAngles(files, kept);
  assert.equal(kept.get(files[0]), 'side');
  assert.equal(new Set(kept.values()).size, 3);
});

test('with both three-quarter views photographed, the model draws the straight front and rear', () => {
  const rear = photo('traseira-34.jpg');
  const front = photo('frente-34.jpg');
  const plan = buildViewPlan([rear, front], new Map());
  assert.deepEqual(plan.panels.map(({ kind, angle }) => `${kind}:${angle.id}`), ['photo:front34', 'photo:rear34', 'generate:front', 'generate:rear']);
  assert.equal(plan.panels.find(({ angle }) => angle.id === 'rear34').file, rear);
});

test('otherwise missing angles follow the catalog order, each once', () => {
  const plan = (names, angles) => {
    const files = names.map(photo);
    return buildViewPlan(files, new Map(files.map((file, index) => [file, angles[index]])))
      .panels.map(({ kind, angle }) => `${kind}:${angle.id}`);
  };
  assert.deepEqual(plan(['a.jpg', 'b.jpg'], ['front34', 'side']), ['photo:front34', 'photo:side', 'generate:rear34', 'generate:front']);
  assert.deepEqual(plan(['a.jpg', 'b.jpg'], ['rear34', 'side']), ['generate:front34', 'photo:side', 'photo:rear34', 'generate:front']);
  // Only one three-quarter view: the rule does not apply, so side and rear three-quarter are drawn.
  assert.deepEqual(plan(['a.jpg', 'b.jpg'], ['front34', 'front']), ['photo:front34', 'generate:side', 'generate:rear34', 'photo:front']);
  // Three photos with both three-quarters: the last panel is the straight front.
  assert.deepEqual(plan(['a.jpg', 'b.jpg', 'c.jpg'], ['front34', 'rear34', 'side']), ['photo:front34', 'photo:side', 'photo:rear34', 'generate:front']);
});

test('a four-view plan applies from one photo to three, and rejects a repeated angle', () => {
  // One photo: the photo keeps its angle and the model draws the other three.
  const single = buildViewPlan([photo('a.jpg')], new Map());
  assert.deepEqual(single.panels.map(({ kind, angle }) => `${kind}:${angle.id}`), ['photo:front34', 'generate:side', 'generate:rear34', 'generate:front']);
  assert.equal(buildViewPlan([], new Map()), null);
  assert.equal(buildViewPlan(['a', 'b', 'c', 'd'].map(photo), new Map()), null);
  const files = [photo('a.jpg'), photo('b.jpg')];
  assert.deepEqual(buildViewPlan(files, new Map([[files[0], 'side'], [files[1], 'side']])), { error: 'Give each photo a different angle.' });
});

test('each photo count offers its final renders, the default first', () => {
  assert.deepEqual(finalModes(0), []);
  assert.deepEqual(finalModes(1), ['edit', 'single'], 'one photo: edit in place by default, or studio, no drawn angles');
  assert.deepEqual(finalModes(2), ['edit', 'single', 'sheet'], 'two photos: edit in place by default, studio, or a two-panel sheet');
  assert.deepEqual(finalModes(3), ['edit', 'single', 'sheet', 'shoot'], 'three photos: the sheet draws only the missing angle');
  assert.deepEqual(finalModes(4), ['edit', 'single', 'sheet', 'shoot'], 'four photos: the sheet draws nothing');
  assert.deepEqual(finalModes(8), ['edit', 'single', 'sheet', 'shoot']);
  for (let count = 1; count <= 2; count += 1) assert.ok(!finalModes(count).includes('shoot'), 'a studio shoot needs three photos');
  const studio = studioViewPlan();
  assert.ok(studio.studio);
  assert.deepEqual(studio.panels.map(({ kind, angle }) => `${kind}:${angle.id}`), ['generate:front34', 'generate:side', 'generate:rear34', 'generate:front']);
});

test('sheet tiles are 16:9, inside the frame and never overlapping', () => {
  const { width, height } = FINAL_FRAME;
  for (let count = 1; count <= 16; count++) {
    const cells = layoutCells(count, width, height, 4);
    assert.equal(cells.length, count);
    for (const { x, y, w, h } of cells) {
      assert.ok(Math.abs(w / h - 16 / 9) < 1e-9, `${count} photos: 16:9 tile`);
      assert.ok(x >= 0 && y >= 0 && x + w <= width + 1e-9 && y + h <= height + 1e-9, `${count} photos: inside the frame`);
    }
    for (const [i, a] of cells.entries()) {
      for (const b of cells.slice(i + 1)) {
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${count} photos: no overlap`);
      }
    }
  }
});

test('history pruning keeps the newest records and drops the rest', () => {
  const keys = Array.from({ length: 45 }, (_, index) => index + 1);
  // The argument is how many to KEEP: passing the cap itself must prune nothing, which is the bug
  // that emptied the whole log on every save.
  assert.deepEqual(staleRecords(keys, 40), [1, 2, 3, 4, 5]);
  assert.deepEqual(staleRecords(keys.slice(0, 40), 40), []);
  assert.deepEqual(staleRecords(keys.slice(0, 12), 30), []);
  assert.deepEqual(staleRecords([], 40), []);
});