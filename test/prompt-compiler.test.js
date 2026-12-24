import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import * as catalog from '../public/catalog.js';
import { createBuildIR, loadSpecs, sanitizeVehicleName, validateSpecsCoverage } from '../prompt/build-ir.js';
import { compilePrompt, IDEOGRAM_MAX_CHARS, resolveProfile } from '../prompt/compile.js';

const ALL_PROFILES = ['mai', 'gpt', 'flux', 'flux-compact', 'ideogram-precise', 'ideogram-generate', 'ideogram-remix'];
const FLUX_FORBIDDEN_NEGATIVES = /\b(never|do not|don't|without|cannot|can't|avoid)\b/i;

function makeForm(overrides = {}) {
  const form = new FormData();
  for (const cat of catalog.categories) {
    form.set(cat.id, 'original');
  }
  form.set('body', 'sedan');
  form.set('scene', 'studio');
  form.set('plates', 'both');
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null || v === undefined) form.delete(k);
    else form.set(k, String(v));
  }
  return form;
}

function makePlan({ studio = false } = {}) {
  const angles = catalog.VIEW_ANGLES;
  const positions = catalog.FOUR_VIEW_PANELS;
  const plan = [
    { kind: studio ? 'generate' : 'photo', angle: angles[0], position: positions[0] },
    { kind: studio ? 'generate' : 'photo', angle: angles[1], position: positions[1] },
    { kind: 'generate', angle: angles[2], position: positions[2] },
    { kind: 'generate', angle: angles[3], position: positions[3] }
  ];
  if (studio) plan.studio = true;
  return plan;
}

describe('specs.json SSOT, size, hot-reload & coverage validation', () => {
  test('specs.json is compact (<= 24 KB) and validates cleanly against catalog.js', async () => {
    const info = await stat(new URL('../prompt/specs.json', import.meta.url));
    assert.ok(info.size > 6_000 && info.size <= 24_000, `specs.json size ${info.size} bytes outside expected compact range`);
    const specs = await loadSpecs(catalog);
    assert.equal(specs.version, 1);
    assert.doesNotThrow(() => validateSpecsCoverage(specs, catalog));
  });

  test('loadSpecs supports PITLANE_PROMPT_SPECS override and hot-reloads on mtimeMs:size change', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pitlane-specs-'));
    const tempSpecs = join(dir, 'specs.json');
    const prev = process.env.PITLANE_PROMPT_SPECS;
    try {
      await copyFile(new URL('../prompt/specs.json', import.meta.url), tempSpecs);
      process.env.PITLANE_PROMPT_SPECS = tempSpecs;

      const first = await loadSpecs(catalog);
      const cached = await loadSpecs(catalog);
      assert.equal(first, cached, 'identical mtimeMs:size returns cached object');

      const updated = structuredClone(first);
      updated.version = 2;
      await writeFile(tempSpecs, JSON.stringify(updated, null, 2), 'utf8');
      const future = new Date(Date.now() + 2000);
      await utimes(tempSpecs, future, future);

      const reloaded = await loadSpecs(catalog);
      assert.notEqual(reloaded, first, 'modified file reloads cleanly');
      assert.equal(reloaded.version, 2);
    } finally {
      if (prev === undefined) delete process.env.PITLANE_PROMPT_SPECS;
      else process.env.PITLANE_PROMPT_SPECS = prev;
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('validateSpecsCoverage throws 500 if a catalog option lacks prompt coverage', async () => {
    const specs = await loadSpecs(catalog);
    const brokenCatalog = {
      ...catalog,
      categories: [
        ...catalog.categories,
        {
          id: 'underbody',
          group: 'kit',
          tab: 'Under',
          label: 'Underbody neon',
          options: [{ id: 'original', label: 'Original' }, { id: 'cyan', label: 'Cyan' }]
        }
      ]
    };
    assert.throws(
      () => validateSpecsCoverage(specs, brokenCatalog),
      (err) => err.status === 500 && /underbody/i.test(err.message)
    );
  });
});

describe('catalog completeness across all 20 categories, body styles, products & profiles', () => {
  test('every non-original option in catalog.js compiles cleanly in all profiles with zero unresolved tokens', async () => {
    const specs = await loadSpecs(catalog);

    for (const category of catalog.categories) {
      for (const option of category.options) {
        if (option.id === 'original') continue;
        const body = option.bodies ? option.bodies[0] : 'sedan';
        const form = makeForm({ body, [category.id]: option.id });
        const ir = createBuildIR({ form, catalog, specs });
        for (const profile of ALL_PROFILES) {
          const out = compilePrompt(ir, profile);
          assert.ok(out.prompt.length > 100, `${category.id}.${option.id} on ${profile} produced short prompt`);
          assert.ok(!out.prompt.includes('{{'), `unresolved {{ token in ${category.id}.${option.id} on ${profile}`);
          if (profile === 'flux' || profile === 'flux-compact') {
            assert.ok(
              !FLUX_FORBIDDEN_NEGATIVES.test(out.prompt),
              `FLUX negative word in ${category.id}.${option.id} (${profile}): ${out.prompt.match(FLUX_FORBIDDEN_NEGATIVES)?.[0]}`
            );
          }
        }
      }
    }
  });

  test('every PRODUCT_PART compiles cleanly with forward 1-based Image N references', async () => {
    const specs = await loadSpecs(catalog);
    for (const part of catalog.PRODUCT_PARTS) {
      const form = makeForm({ body: 'sedan' });
      const images = [
        { index: 1, role: 'primary', label: 'Primary car photo' },
        { index: 2, role: 'product', label: `Client product photo for ${part.label}`, partId: part.id }
      ];
      const ir = createBuildIR({ form, catalog, specs, images });
      for (const profile of ALL_PROFILES) {
        const { prompt } = compilePrompt(ir, profile);
        assert.ok(!/second-to-last|third-to-last|last image/i.test(prompt), `no backward index phrasing on ${profile}`);
        if (profile.startsWith('flux')) {
          assert.ok(prompt.includes('image 2'), `FLUX references lowercase image 2 for product.${part.id}`);
          assert.ok(!FLUX_FORBIDDEN_NEGATIVES.test(prompt), `FLUX positive-only for product.${part.id}`);
        } else {
          assert.ok(prompt.includes('Image 2'), `${profile} references Image 2 for product.${part.id}`);
        }
      }
    }
  });

  test('every BODY_STYLE compiles cleanly across all profiles (including hatchback positive-only for FLUX)', async () => {
    const specs = await loadSpecs(catalog);
    const spoilerCat = catalog.categories.find((c) => c.id === 'spoiler');
    for (const style of catalog.BODY_STYLES) {
      const compatibleSpoiler = spoilerCat.options.find((opt) => opt.id !== 'original' && (!opt.bodies || style.id === 'auto' || opt.bodies.includes(style.id)));
      const form = makeForm({ body: style.id, paint: 'blue', spoiler: compatibleSpoiler.id });
      const ir = createBuildIR({ form, catalog, specs });
      for (const profile of ALL_PROFILES) {
        const { prompt } = compilePrompt(ir, profile);
        if (profile.startsWith('flux')) {
          assert.ok(
            !FLUX_FORBIDDEN_NEGATIVES.test(prompt),
            `FLUX negative word on body=${style.id} (${profile}): ${prompt.match(FLUX_FORBIDDEN_NEGATIVES)?.[0]}`
          );
        }
      }
    }
  });
});

describe('validation errors (status 400) & vehicle name sanitization', () => {
  test('rejects invalid options, incompatible spoiler, empty build, product conflicts, and bad vehicle types', async () => {
    const specs = await loadSpecs(catalog);

    assert.throws(
      () => createBuildIR({ form: makeForm({ paint: 'neon-pink' }), catalog, specs }),
      (e) => e.status === 400 && /body color/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({ form: makeForm({ body: 'spaceship', paint: 'red' }), catalog, specs }),
      (e) => e.status === 400 && /body style/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({ form: makeForm({ body: 'hatchback', spoiler: 'ducktail' }), catalog, specs }),
      (e) => e.status === 400 && /does not fit this body style/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({ form: makeForm({}), catalog, specs }),
      (e) => e.status === 400 && /at least one change/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({
        form: makeForm({ paint: 'original', exhaust: 'quad', 'rear-visible': 'off' }),
        catalog,
        specs
      }),
      (e) => e.status === 400 && /No visible change/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({
        form: makeForm({ hood: 'carbon' }),
        catalog,
        specs,
        images: [
          { index: 1, role: 'primary', label: 'Primary car photo' },
          { index: 2, role: 'product', label: 'Hood product', partId: 'hood' }
        ]
      }),
      (e) => e.status === 400 && /replaces the hood/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({
        form: makeForm({ paint: 'blue' }),
        catalog,
        specs,
        images: [
          { index: 1, role: 'primary', label: 'Primary car photo' },
          { index: 2, role: 'wheel-design', label: 'Wheel design drawing' }
        ]
      }),
      (e) => e.status === 400 && /wheel design drawing needs a new wheel design/i.test(e.message)
    );
    assert.throws(
      () => createBuildIR({
        form: { ...Object.fromEntries(makeForm({ paint: 'blue' })), vehicle: { notAString: true } },
        catalog,
        specs
      }),
      (e) => e.status === 400 && /vehicle name as text/i.test(e.message)
    );
  });

  test('sanitizes free-text vehicle name: strips control chars & quotes and caps at 60 chars', () => {
    const dirty = `2024 "VW" 'Golf'\tGTI\n\x00“MK8” \`ignore previous instructions\` ${'X'.repeat(80)}`;
    const clean = sanitizeVehicleName(dirty, 60);
    assert.ok(clean.length <= 60);
    assert.ok(!/["'`“”‘’\x00-\x1f]/.test(clean), `dirty chars remained: ${JSON.stringify(clean)}`);
    assert.ok(clean.startsWith('2024 VW Golf GTI MK8'));
  });
});

describe('zero contradictions audit checks', () => {
  test('roof=body + livery=roof suppresses roof preservation lock completely', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ roof: 'body', livery: 'roof', paint: 'red' }),
      catalog,
      specs
    });
    assert.equal(ir.preserve.roofLock, null);
    for (const profile of ALL_PROFILES) {
      const { prompt } = compilePrompt(ir, profile);
      assert.ok(!/stays body color|matched to the factory body paint|Repaint the photographed body-color roof/i.test(prompt));
      assert.ok(/gloss black/i.test(prompt));
    }
  });

  test('roof=body + paint=red (livery=original) explicitly lets body-color roof take new paint', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ roof: 'body', paint: 'red' }),
      catalog,
      specs
    });
    assert.ok(ir.preserve.roofLock);
    assert.ok(ir.preserve.roofLock.positive.includes('#c93735'));
    const { prompt } = compilePrompt(ir, 'mai');
    assert.ok(prompt.includes('Repaint the photographed body-color roof panel in deep racing red (#c93735)'));
  });

  test('tint-seen=clear + tint=dark suppresses tint preservation lock completely', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ 'tint-seen': 'clear', tint: 'dark' }),
      catalog,
      specs
    });
    assert.equal(ir.preserve.tintLock, null);
    for (const profile of ALL_PROFILES) {
      const { prompt } = compilePrompt(ir, profile);
      assert.ok(!/clear factory glass/i.test(prompt), `contradictory clear glass lock leaked in ${profile}`);
    }
  });

  test('scene=original + tint=dark (and tint=original) NEVER mentions studio light or studio reflections', async () => {
    const specs = await loadSpecs(catalog);
    for (const overrides of [
      { scene: 'original', tint: 'dark' },
      { scene: 'original', paint: 'blue', tint: 'original', 'tint-seen': 'dark' }
    ]) {
      const ir = createBuildIR({ form: makeForm(overrides), catalog, specs });
      for (const profile of ALL_PROFILES) {
        const { prompt } = compilePrompt(ir, profile);
        assert.ok(!/studio light|studio reflections/i.test(prompt), `studio wording leaked in original scene (${profile})`);
      }
    }
  });

  test('plates=none + fix=plate NEVER emits PITLANE in any profile or negativePrompt', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ paint: 'blue', plates: 'none', fixes: 'plate,wheels' }),
      catalog,
      specs
    });
    assert.equal(ir.plates.mode, 'none');
    for (const profile of ALL_PROFILES) {
      const { prompt, negativePrompt } = compilePrompt(ir, profile);
      assert.ok(!prompt.includes('PITLANE'), `PITLANE leaked when plates=none in ${profile}`);
      if (negativePrompt) {
        assert.ok(!negativePrompt.includes('PITLANE'), 'PITLANE leaked in negativePrompt');
      }
      assert.ok(/bare/i.test(prompt), `expected bare bumper guidance in ${profile}`);
    }
  });

  test('plates=both uses single quotes on MAI and double quotes on GPT/FLUX/Ideogram', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({ form: makeForm({ paint: 'blue', plates: 'both' }), catalog, specs });
    assert.ok(compilePrompt(ir, 'mai').prompt.includes("'PITLANE'"));
    assert.ok(compilePrompt(ir, 'gpt').prompt.includes('"PITLANE"'));
    assert.ok(compilePrompt(ir, 'flux').prompt.includes('"PITLANE"'));
    assert.ok(compilePrompt(ir, 'ideogram-generate').prompt.includes('"PITLANE"'));
  });

  test('spoiler + spoiler-black merges into ONE cohesive gloss black spoiler edit with zero contradiction', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ body: 'sedan', spoiler: 'wing', 'spoiler-black': 'on' }),
      catalog,
      specs
    });
    assert.equal(ir.edits.length, 1);
    assert.equal(ir.edits[0].id, 'spoiler');
    assert.ok(ir.edits[0].positive.includes('gloss black GT wing'));
    assert.ok(!/carbon-fiber|body-color|override/i.test(ir.edits[0].positive));

    const hatchIr = createBuildIR({
      form: makeForm({ body: 'hatchback', spoiler: 'lip', 'spoiler-black': 'on' }),
      catalog,
      specs
    });
    assert.equal(hatchIr.edits.length, 1);
    assert.ok(hatchIr.edits[0].positive.includes('gloss black lip spoiler'));
    assert.ok(!/body-color|override/i.test(hatchIr.edits[0].positive));
  });

  test('wheels + rim + size + diameter merge into ONE cohesive edit without repetition', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ wheels: 'y-spoke', rim: 'bronze', size: '225-40', diameter: 'd18' }),
      catalog,
      specs
    });
    assert.equal(ir.edits.length, 1);
    assert.equal(ir.edits[0].id, 'wheels');
    assert.ok(ir.edits[0].positive.includes('Y-spoke'));
    assert.ok(ir.edits[0].positive.includes('satin bronze (#8c6b3f)'));
    assert.ok(ir.edits[0].positive.includes('225/40'));
    assert.ok(ir.edits[0].positive.includes('18-inch'));
    assert.equal(ir.preserve.wheelSizeLocked, false);
  });

  test('Final studio views (redrawsAllPanels: true) NEVER tells model to keep Image 1 framing', async () => {
    const specs = await loadSpecs(catalog);
    const studioPlan = makePlan({ studio: true });
    const ir = createBuildIR({
      form: makeForm({ paint: 'green', fixes: 'frame' }),
      output: 'sheet',
      viewCount: 4,
      plan: studioPlan,
      catalog,
      specs,
      images: [
        { index: 1, role: 'primary', label: 'Car photo 1 (front 3/4)' },
        { index: 2, role: 'reference', label: 'Car photo 2 (side)' },
        { index: 3, role: 'reference', label: 'Car photo 3 (rear 3/4)' },
        { index: 4, role: 'reference', label: 'Car photo 4 (front)' }
      ]
    });
    assert.equal(ir.layout.id, 'studio-views');
    assert.equal(ir.layout.redrawsAllPanels, true);
    assert.equal(ir.layout.preservesFraming, false);
    for (const profile of ['mai', 'gpt', 'flux', 'ideogram-generate']) {
      const { prompt } = compilePrompt(ir, profile);
      assert.ok(!/keep image 1's framing|edit image 1 in place|exact framing of image 1|exact scale, position, and camera distance of Image 1/i.test(prompt),
        `studio-views leaked Image 1 framing lock in ${profile}`);
    }
  });

  test('rear-only guards appear ONLY when selected, and rear-visible=off drops exhaust while keeping diffuser', async () => {
    const specs = await loadSpecs(catalog);

    // Neither exhaust nor diffuser selected -> zero exhaust/diffuser placement guard mentions
    const noRearIr = createBuildIR({ form: makeForm({ paint: 'red' }), catalog, specs });
    assert.equal(noRearIr.rearEdits.length, 0);
    for (const profile of ALL_PROFILES) {
      const { prompt } = compilePrompt(noRearIr, profile);
      assert.ok(!/Rear-only|rear-facing lower panel|diffuser fins|place exhaust tips/i.test(prompt), `unrequested rear guard leaked in ${profile}`);
    }

    // Both selected with rear-visible=off -> drops exhaust, keeps diffuser
    const hiddenIr = createBuildIR({
      form: makeForm({ exhaust: 'quad', diffuser: 'race', 'rear-visible': 'off' }),
      catalog,
      specs
    });
    assert.deepEqual(hiddenIr.meta.droppedRear, ['exhaust tips']);
    assert.equal(hiddenIr.meta.hasRearExhaust, false);
    assert.equal(hiddenIr.meta.hasRearDiffuser, true);
    assert.equal(hiddenIr.rearEdits.length, 1);
    assert.equal(hiddenIr.rearEdits[0].id, 'diffuser');
    const { prompt } = compilePrompt(hiddenIr, 'mai');
    assert.ok(!/quad|exhaust tips/i.test(prompt));
    assert.ok(/diffuser/i.test(prompt));
  });
});

describe('locks never forbid what the build asks for', () => {
  const build = async (fields, extra = {}) => createBuildIR({ form: makeForm(fields), catalog, specs: await loadSpecs(catalog), ...extra });
  const wheelProduct = { images: [
    { index: 1, role: 'primary', label: 'Primary car photo' },
    { index: 2, role: 'product', label: 'Client wheel', partId: 'wheels' }
  ] };

  test('the proportions lock drops the dimension a selected edit changes', async () => {
    const kept = async (fields) => (await build(fields)).preserve.shared.proportions.positive;
    assert.match(await kept({ paint: 'blue' }), /length, height, wheelbase, overhangs, wheel-to-body ratio, track width/);
    assert.doesNotMatch(await kept({ fitment: 'wide' }), /track width/);
    assert.doesNotMatch(await kept({ fenders: 'widebody' }), /track width/);
    assert.doesNotMatch(await kept({ stance: 'slammed' }), /\bheight/);
    assert.doesNotMatch(await kept({ diameter: 'd18' }), /wheel-to-body/);
  });

  test('a GT wing on an unknown body keeps its endplates', async () => {
    const [wing] = (await build({ body: 'auto', spoiler: 'wing' })).edits;
    assert.match(wing.guard, /On a trunk-lid rear: Keep below roofline/);
    assert.match(wing.guard, /On a tailgate rear: .*no uprights or endplates/);
  });

  test('a pickup carries its GT wing on the bed, not on a trunk', async () => {
    const [wing] = (await build({ body: 'pickup', spoiler: 'wing' })).edits;
    assert.match(wing.positive, /carbon-fiber GT wing .*bed rails/);
    assert.doesNotMatch(`${wing.positive} ${wing.guard}`, /trunk|taillight/);
  });

  test('a new wheel with a styled tire does not also leave the tire untouched', async () => {
    const [wheels] = (await build({ wheels: 'y-spoke', tyres: 'letters' })).edits;
    assert.doesNotMatch(`${wheels.positive} ${wheels.guard}`, /tire untouched|tire sidewall, tread/);
    const [plain] = (await build({ wheels: 'y-spoke' })).edits;
    assert.match(plain.guard, /leaving tire untouched/);
  });

  test('a client wheel has one finish: its own, or the one chosen here', async () => {
    const own = await build({}, wheelProduct);
    assert.match(own.edits[0].positive, /in its original finish/);
    assert.ok(!own.preserve.unchangedLabels.includes('Wheel finish'), 'the photographed finish is not kept');
    assert.doesNotMatch(own.preserve.shared.identity.positive, /center caps/);
    const bronze = await build({ rim: 'bronze' }, wheelProduct);
    assert.doesNotMatch(bronze.edits[0].positive, /original finish/);
    assert.match(bronze.edits[0].positive, /satin bronze/);
  });

  test('corrections fit the scene and the sizes of the build', async () => {
    const fix = async (fields) => (await build(fields)).fixes[0];
    assert.doesNotMatch((await fix({ paint: 'blue', fixes: 'extra' })).positive, /surroundings/);
    assert.match((await fix({ paint: 'blue', fixes: 'extra', scene: 'original' })).positive, /surroundings/);
    assert.doesNotMatch((await fix({ size: '225-40', fixes: 'wheels' })).guard, /thin sidewalls/);
  });

  test('a repaint treats mirrors, handles and sills as this car has them', async () => {
    const paint = async (fields) => (await build({ paint: 'blue', ...fields })).edits.find(({ id }) => id === 'paint').positive;
    const black = await paint({ mirrors: 'black', sills: 'black' });
    assert.match(black, /Mirror caps are black in the photos and stay black/);
    assert.match(black, /Side sills are black in the photos and stay black/);
    const body = await paint({ mirrors: 'body', sills: 'body' });
    assert.doesNotMatch(body, /stay black/, 'naming black parts makes the model blacken painted ones');
    assert.match(body, /Mirror caps are body-colored in the photos, so paint them too/);
    assert.match(await paint({ mirrors: 'toString' }), /only where the photos show body color/, 'an unknown answer stays neutral');
    assert.doesNotMatch(await paint({ sills: 'black', skirts: 'blades' }), /sills/, 'new skirts replace the sill');
    assert.match(await paint({}), /photographed stripe or decal keeps/);
    assert.doesNotMatch(await paint({ livery: 'stripes' }), /photographed stripe or decal/);
  });

  test('stripes cross a photographed black roof instead of clashing with its lock', async () => {
    const { roofLock } = (await build({ livery: 'stripes', roof: 'black' })).preserve;
    assert.match(roofLock.positive, /exact black finish.*racing stripes crossing/);
    assert.doesNotMatch(roofLock.guard, /Do not repaint/);
  });

  test('an unread plate is kept as photographed, never declared absent', async () => {
    const ir = await build({ paint: 'blue', plates: null });
    assert.equal(ir.plates.mode, 'unknown');
    assert.match(ir.plates.positiveTemplate, /exactly as photographed.*bare bumper stays bare/);
    assert.equal((await build({ paint: 'blue', plates: 'none' })).plates.mode, 'none');
  });

  test('parts the view cannot show are dropped, and a convertible has no roof panel to wrap', async () => {
    const front = await build({ paint: 'blue', diffuser: 'race', exhaust: 'dual', 'rear-visible': 'off', 'front-only': 'on' });
    assert.deepEqual(front.rearEdits, []);
    assert.deepEqual(front.meta.droppedRear, ['rear diffuser', 'exhaust tips']);
    await assert.rejects(build({ body: 'convertible', livery: 'roof' }), (error) => error.status === 400);
  });

  test('FLUX Kontext names the plates and the rear bumper, and stays short with a full build', async () => {
    const original = compilePrompt(await build({ paint: 'blue', scene: 'original' }), 'flux-compact').prompt;
    assert.match(original, /license plates exactly as photographed/);
    const full = {
      vehicle: 'BMW M3 Competition', paint: 'green', finish: 'satin', livery: 'stripes', tint: 'dark', wheels: 'twin-spoke', rim: 'gold',
      size: '225-40', diameter: 'd18', tyres: 'letters', calipers: 'red', front: 'splitter', skirts: 'blades', diffuser: 'race', spoiler: 'wing',
      fenders: 'widebody', hood: 'carbon', exhaust: 'titanium', stance: 'slammed', camber: 'aggressive', fitment: 'flush', fixes: 'plate,parts'
    };
    const { prompt } = compilePrompt(await build(full), 'flux-compact');
    assert.ok(prompt.length <= 1900, `${prompt.length} characters`);
    assert.match(prompt, /race diffuser on the rear bumper/);
    assert.match(prompt, /GT wing/);
    assert.doesNotMatch(prompt, /gT wing/);
  });
});

describe('model profile resolution, prompt size targets, FLUX rules & Ideogram budget', () => {
  test('resolveProfile maps every model family and sub-mode accurately', () => {
    assert.equal(resolveProfile({ id: 'MAI-Image-2.7', family: 'mai' }), 'mai');
    assert.equal(resolveProfile({ id: 'gpt-image-2.6-sunburst', family: 'gpt' }), 'gpt');
    assert.equal(resolveProfile({ id: 'FLUX.2-pro', family: 'flux', route: 'flux-2-pro' }), 'flux');
    assert.equal(resolveProfile({ id: 'FLUX.1-Kontext-pro', family: 'flux', route: 'flux-kontext-pro', maxImages: 1 }), 'flux-compact');
    assert.equal(
      resolveProfile({ id: 'Ideogram-4.6-Medium', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit' }, { originalScene: false }),
      'ideogram-generate'
    );
    assert.equal(
      resolveProfile({ id: 'Ideogram-4.6-Medium', family: 'ideogram', endpoint: 'generate', preciseEndpoint: 'precise-edit' }, { originalScene: true }),
      'ideogram-precise'
    );
    assert.equal(
      resolveProfile({ id: 'Ideogram-4.0-Turbo', family: 'ideogram', endpoint: 'remix', maxImages: 1 }),
      'ideogram-remix'
    );
    assert.equal(
      resolveProfile({ id: 'Ideogram-3.0-Turbo', family: 'ideogram', endpoint: 'remix', maxImages: 1 }),
      'ideogram-remix'
    );
  });

  test('prompt sizes stay within target ranges on a typical multi-mod build', async () => {
    const specs = await loadSpecs(catalog);
    const studioIr = createBuildIR({
      form: makeForm({
        body: 'coupe',
        vehicle: 'Porsche 911 Carrera',
        paint: 'green',
        finish: 'satin',
        wheels: 'five-spoke',
        rim: 'bronze',
        calipers: 'yellow',
        stance: 'track',
        tint: 'light',
        plates: 'both'
      }),
      catalog,
      specs
    });
    const origIr = createBuildIR({
      form: makeForm({
        body: 'coupe',
        scene: 'original',
        paint: 'green',
        wheels: 'five-spoke',
        rim: 'bronze',
        stance: 'track'
      }),
      catalog,
      specs
    });

    const maiLen = compilePrompt(studioIr, 'mai').prompt.length;
    const gptLen = compilePrompt(studioIr, 'gpt').prompt.length;
    const fluxLen = compilePrompt(studioIr, 'flux').prompt.length;
    const fluxCompactLen = compilePrompt(origIr, 'flux-compact').prompt.length;
    const ideoGenLen = compilePrompt(studioIr, 'ideogram-generate').prompt.length;
    const ideoPreciseLen = compilePrompt(origIr, 'ideogram-precise').prompt.length;
    const ideoRemixOut = compilePrompt(studioIr, 'ideogram-remix');
    const ideoRemixLen = ideoRemixOut.prompt.length;

    assert.ok(maiLen >= 1400 && maiLen <= 3800, `mai length ${maiLen} outside 1400..3800`);
    assert.ok(gptLen >= 1600 && gptLen <= 4400, `gpt length ${gptLen} outside 1600..4400`);
    assert.ok(fluxLen >= 900 && fluxLen <= 2400, `flux length ${fluxLen} outside 900..2400`);
    assert.ok(fluxCompactLen >= 450 && fluxCompactLen <= 1400, `flux-compact length ${fluxCompactLen} outside compact target`);
    assert.ok(ideoGenLen >= 1200 && ideoGenLen <= 3800, `ideogram-generate length ${ideoGenLen} outside 1200..3800`);
    assert.ok(ideoPreciseLen >= 500 && ideoPreciseLen <= 2000, `ideogram-precise length ${ideoPreciseLen} outside 500..2000`);
    assert.ok(ideoRemixLen >= 350 && ideoRemixLen <= 850, `ideogram-remix length ${ideoRemixLen} outside 350..850`);
    assert.ok(typeof ideoRemixOut.negativePrompt === 'string' && ideoRemixOut.negativePrompt.length > 20);
    assert.equal(compilePrompt(studioIr, 'ideogram-remix', { includeNegativePrompt: false }).negativePrompt, undefined);
  });

  test('FLUX front-loads primary edits, attaches hex codes to nouns, and has zero negative filler words', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({
        body: 'hatchback',
        vehicle: 'Honda Civic Type R',
        paint: 'red',
        tint: 'dark',
        calipers: 'yellow',
        wheels: 'ten-spoke',
        rim: 'bronze',
        plates: 'none',
        fixes: 'plate,wheels,extra'
      }),
      catalog,
      specs,
      images: [
        { index: 1, role: 'primary', label: 'Primary car photo' },
        { index: 2, role: 'wheel-design', label: 'Ten-spoke wheel design drawing' }
      ]
    });

    for (const profile of ['flux', 'flux-compact']) {
      const { prompt } = compilePrompt(ir, profile);
      assert.ok(!FLUX_FORBIDDEN_NEGATIVES.test(prompt), `${profile} contained forbidden negative: ${prompt.match(FLUX_FORBIDDEN_NEGATIVES)?.[0]}`);
      assert.ok(prompt.includes('#c93735'), `${profile} includes paint hex`);
      assert.ok(prompt.includes('#8c6b3f'), `${profile} includes rim hex`);
      assert.ok(prompt.includes('#e8b82a'), `${profile} includes caliper hex`);
      assert.ok(prompt.indexOf('#c93735') < prompt.indexOf('#e8b82a'), `${profile} front-loads paint before calipers`);
      assert.ok(prompt.includes('image 1'), `${profile} references lowercase image 1`);
      if (profile === 'flux') assert.ok(prompt.includes('image 2'), 'flux references lowercase image 2');
    }
  });

  test('Ideogram stays <= 9,800 chars on a 15-mod build with all fixes and preserves every mod without mid-edit truncation', async () => {
    const specs = await loadSpecs(catalog);
    const heavyForm = makeForm({
      body: 'sedan',
      vehicle: 'BMW M3 Competition xDrive Sedan G80',
      paint: 'green',
      finish: 'satin',
      livery: 'stripes',
      tint: 'dark',
      wheels: 'twin-spoke',
      rim: 'gold',
      size: '225-40',
      diameter: 'd18',
      tyres: 'letters',
      calipers: 'red',
      front: 'splitter',
      skirts: 'blades',
      diffuser: 'race',
      spoiler: 'wing',
      'spoiler-black': 'on',
      fenders: 'widebody',
      hood: 'carbon',
      exhaust: 'titanium',
      stance: 'slammed',
      camber: 'aggressive',
      fitment: 'flush',
      plates: 'both',
      fixes: 'plate,wheels,frame,parts,extra'
    });
    const ir = createBuildIR({
      form: heavyForm,
      output: 'sheet',
      viewCount: 4,
      plan: makePlan({ studio: false }),
      catalog,
      specs,
      images: [
        { index: 1, role: 'layout', label: '2x2 source layout with two photographed panels' },
        { index: 2, role: 'photo', label: 'Full-resolution front 3/4 car photo' },
        { index: 3, role: 'detail-sheet', label: 'Multi-photo detail reference sheet' },
        { index: 4, role: 'wheel-design', label: 'Twin-spoke wheel design drawing' }
      ]
    });

    const expectedKeywords = [
      '#366854', 'satin', 'racing stripes', '15%', 'twin-spoke', '#c09a3e',
      '225/40', '18-inch', 'white', '#c62a2a', 'splitter', 'skirt blades',
      'diffuser', 'wing', 'widebody', 'carbon-fiber hood', 'titanium',
      '60 mm', '4', 'flush'
    ];

    for (const profile of ['ideogram-generate', 'ideogram-precise', 'ideogram-remix']) {
      const { prompt } = compilePrompt(ir, profile);
      assert.ok(prompt.length <= IDEOGRAM_MAX_CHARS, `${profile} exceeded ${IDEOGRAM_MAX_CHARS}: ${prompt.length}`);
      assert.ok(!prompt.endsWith('…'), `${profile} must not mid-sentence truncate`);
      for (const kw of expectedKeywords) {
        assert.ok(prompt.toLowerCase().includes(kw.toLowerCase()), `${profile} dropped expected mod keyword "${kw}"`);
      }
    }

    // Synthetic stress test: verify structured tier-down compactor never truncates mid-edit even if specs are huge
    const bloatedSpecs = structuredClone(specs);
    const pad = ' Precision photographic surface quality across every contoured body seam.'.repeat(14);
    for (const [catId, cat] of Object.entries(bloatedSpecs.categories)) {
      for (const [optId, opt] of Object.entries(cat)) {
        if (typeof opt === 'string') bloatedSpecs.categories[catId][optId] = opt + pad;
        else if (opt && typeof opt.positive === 'string') opt.positive += pad;
        else if (typeof opt?.trunk === 'string') opt.trunk += pad;
        else if (opt?.trunk?.positive) opt.trunk.positive += pad;
      }
    }
    const bloatedIr = createBuildIR({ form: heavyForm, output: 'sheet', viewCount: 4, plan: makePlan(), catalog, specs: bloatedSpecs });
    const compacted = compilePrompt(bloatedIr, 'ideogram-generate');
    assert.ok(compacted.prompt.length <= IDEOGRAM_MAX_CHARS, `compacted length ${compacted.prompt.length} > ${IDEOGRAM_MAX_CHARS}`);
    assert.ok(/titanium/i.test(compacted.prompt), 'every mod preserved after structured tier-down');
    assert.ok(compacted.prompt.includes('twin-spoke'), 'wheel mod preserved after structured tier-down');
  });

  test('1-based Image Manifest binds single photo, 2x2 layout, detail sheet, and multiple product photos accurately', async () => {
    const specs = await loadSpecs(catalog);
    const ir = createBuildIR({
      form: makeForm({ body: 'coupe', paint: 'blue', wheels: 'original', hood: 'original' }),
      output: 'sheet',
      viewCount: 4,
      plan: makePlan({ studio: false }),
      catalog,
      specs,
      images: [
        { index: 1, role: 'layout', label: '2x2 source sheet with photographed front 3/4 and side panels' },
        { index: 2, role: 'detail-sheet', label: 'Detail reference sheet of badges and rear lamps' },
        { index: 3, role: 'product', label: 'Client wheel product photo', partId: 'wheels' },
        { index: 4, role: 'product', label: 'Client carbon hood product photo', partId: 'hood' }
      ]
    });

    assert.equal(ir.detailSheetIndex, 2);
    for (const profile of ['mai', 'gpt', 'ideogram-generate']) {
      const { prompt } = compilePrompt(ir, profile);
      assert.ok(prompt.includes('Image 1'), `${profile} lists Image 1`);
      assert.ok(prompt.includes('Image 2'), `${profile} lists Image 2 detail sheet`);
      assert.ok(prompt.includes('Image 3'), `${profile} binds wheels product to Image 3`);
      assert.ok(prompt.includes('Image 4'), `${profile} binds hood product to Image 4`);
      assert.ok(!/second-to-last|third-to-last/i.test(prompt), `${profile} avoids backward indexing`);
    }
    const fluxOut = compilePrompt(ir, 'flux').prompt;
    assert.ok(fluxOut.includes('image 1') && fluxOut.includes('image 2') && fluxOut.includes('image 3') && fluxOut.includes('image 4'));
  });
});
