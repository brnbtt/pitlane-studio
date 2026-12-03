import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { PRODUCT_PARTS } from '../public/catalog.js';
import { groupFamilies, identifyPart, modelGroup, modelGroupLabel, prettyFamily, prettyMake, prettyModel } from '../vehicle.js';

test('a product photo is classified against every kit part, and only a known answer is kept', async () => {
  const bytes = await sharp({ create: { width: 400, height: 300, channels: 3, background: 'gray' } }).png().toBuffer();
  const file = new File([bytes], 'part.png', { type: 'image/png' });
  const kit = PRODUCT_PARTS.filter(({ id }) => id !== 'wheels').map(({ id }) => id);
  assert.equal(kit.length, 7);
  const ask = async (choice, confidence = 0.85) => {
    let sent;
    const service = {
      protocol: 'microsoft', deployment: 'stub-decision', url: 'https://decision.stub/systemone',
      fetch: async (_, { body }) => {
        sent = JSON.parse(body);
        return Response.json({ answers: { part: { type: 'choice', choice, confidence, probabilities: {} } } });
      }
    };
    return { result: await identifyPart({ file, service }), sent };
  };
  for (const part of kit) {
    const { result, sent } = await ask(part);
    assert.deepEqual(result, { part, confidence: 0.85 }, part);
    // The relay rejects a decision body without a market.
    assert.deepEqual(sent.state, { market: 'Brazil', photos: ['image:photo-1.jpg'] });
    assert.equal(sent.questions.part.type, 'choice');
    assert.deepEqual(Object.keys(sent.questions.part.criteria).sort(), [...kit, 'other'].sort(), 'every kit part plus other, never wheels');
  }
  assert.deepEqual((await ask('other')).result, { part: null, confidence: 0.85 });
  assert.deepEqual((await ask('wheels')).result, { part: null, confidence: 0.85 }, 'a part outside the question is not kept');
  assert.deepEqual((await ask('roof-rack')).result, { part: null, confidence: 0.85 });
  assert.deepEqual((await ask('spoiler', 0.3)).result, { part: null, confidence: 0.3 }, 'a weak answer leaves the choice to the studio');
});

// The model options come from trim-heavy FIPE names; only the family should reach Jev.
test('the model group is the name before trims, engines and edition numbers', () => {
  const cases = {
    'ONIX HATCH 100 Anos 1.0 12V': 'ONIX',
    'Astra 500 Sedan 2.0': 'ASTRA',
    'C 200 CGI Sport 1.8': 'C 200',
    'RX 7 2.6 Turbo': 'RX 7',
    '500 1.2': '500',
    'HB20 1.0': 'HB20',
    'Land Cruiser Prado 4.0': 'LAND CRUISER',
    'Grand Siena 1.0': 'GRAND SIENA',
    'Santa Fe 3.0': 'SANTA FE',
    'Santa Cruz 2.5': 'SANTA CRUZ',
    'Range R 4.4': 'RANGE ROVER',
    'Range.R 4.4': 'RANGE ROVER',
    'New Range Rover 3.0': 'RANGE ROVER',
    'Discovery3 2.7': 'DISCOVERY',
    'Def 90 2.5': 'DEFENDER',
    'Defender 110 2.0': 'DEFENDER',
    'B-2500 3.0 Diesel': 'B-2500',
    'ID.4 1.0': 'ID.4',
    'Strada/ Strada Working 1.6': 'STRADA',
    'Ranger Limited 3.2': 'RANGER'
  };
  for (const [name, group] of Object.entries(cases)) assert.equal(modelGroup(name), group, name);
});

test('the group label is the prefix every name in the group shares', () => {
  const label = (names) => modelGroupLabel(modelGroup(names[0]), names);
  assert.equal(label(['Land Cruiser 4.0', 'Land Cruiser Prado 4.0']), 'Land Cruiser');
  assert.equal(label(['Land Cruiser Prado 4.0', 'Land Cruiser Prado 4.6']), 'Land Cruiser Prado');
  assert.equal(label(['Grand Siena 1.0', 'Grand Siena 1.4']), 'Grand Siena');
  assert.equal(label(['Gol 1.0', 'Gol Special 1.0']), 'Gol');
  assert.equal(label(['RX 7 2.6', 'RX 7 2.6 Turbo']), 'RX-7');
  assert.equal(label(['C 200 CGI', 'C 200 Kompressor']), 'C 200');
  assert.equal(label(['Up! Cross 1.0', 'Up! High 1.0']), 'Up!');
  assert.equal(label(['Toro Endurance 1.8', 'Toro Freedom 1.8']), 'Toro');
  assert.equal(label(['Corolla GLi 1.8', 'Corolla Cross 2.0']), 'Corolla');
  assert.equal(label(['Uno Mille 1.0', 'Uno Way 1.0', 'Uno 1.4']), 'Uno');
});

test('every model family survives a make with hundreds of trims', () => {
  // Hundreds of trims of the same model collapse into one family, and nothing is dropped.
  const gol = Array.from({ length: 300 }, (_, index) => `GOL ${index % 2 ? 'Special' : 'Comfort'} 1.0 ${index}`);
  assert.deepEqual(groupFamilies(gol), ['Gol']);
  // Distinct families are all kept, so a big make cannot silently lose models to an option cap.
  const distinct = Array.from({ length: 300 }, (_, index) => `MODEL${index} 1.0`);
  const families = groupFamilies(distinct);
  assert.equal(families.length, 300);
  assert.ok(families.includes('MODEL0') && families.includes('MODEL299'));
});

test('display names keep acronyms and two-letter hyphen segments', () => {
  assert.equal(prettyModel('CR-V'), 'CR-V');
  assert.equal(prettyModel('T-CROSS'), 'T-Cross');
  assert.equal(prettyModel('UP!'), 'Up!');
  assert.equal(prettyModel('HB20'), 'HB20');
  assert.equal(prettyModel('ID.4'), 'ID.4');
  assert.equal(prettyFamily('RX 7'), 'RX-7');
  assert.equal(prettyFamily('MX 5'), 'MX-5');
  assert.equal(prettyFamily('C 200'), 'C 200');
  assert.equal(prettyMake('GM - Chevrolet'), 'Chevrolet');
  assert.equal(prettyMake('VW - VolksWagen'), 'Volkswagen');
  assert.equal(prettyMake('Kia Motors'), 'Kia');
  assert.equal(prettyMake('ASTON MARTIN'), 'Aston Martin');
  assert.equal(prettyMake('BYD'), 'BYD');
});
