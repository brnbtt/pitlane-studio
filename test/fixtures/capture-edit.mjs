import sharp from 'sharp';

// Deliberately return a portrait result to exercise the final export independently of the prompt.
const portrait = await sharp(Buffer.from([255, 0, 0, 0, 0, 255]), {
  raw: { width: 1, height: 2, channels: 3 }
}).png().toBuffer();
const portraitJpeg = await sharp(portrait).jpeg().toBuffer();
// A test that cares about the result's size names the car "Result 1500x1000".
async function editResult(prompt) {
  const [, width, height] = /Result (\d+)x(\d+)/.exec(prompt) ?? [];
  if (!width) return portrait;
  return sharp({ create: { width: Number(width), height: Number(height), channels: 3, background: 'red' } }).png().toBuffer();
}

// Stand-in for the decision model and the car catalog, so tests never reach the network.
// Answers use the option key whose description matches the wanted label, like Jev does.
function optionKey(criteria, label) {
  return Object.entries(criteria ?? {}).find(([, text]) => String(text).toLowerCase() === label.toLowerCase())?.[0] ?? 'other';
}

globalThis.fetch = async (url, { body, headers } = {}) => {
  const { hostname, pathname } = new URL(url);

  const lunaDecision = hostname === 'decision-azure-fixture.openai.azure.com' && pathname === '/openai/v1/decisions';
  const msDecision = hostname === 'decision-azure-fixture.services.ai.azure.com' && pathname === '/providers/microsoft/v1/systemone';
  if (hostname === 'decision.fixture' || lunaDecision || msDecision) {
    const request = JSON.parse(body);
    process.send({ decision: request, decisionHeaders: headers, hostname });
    const questions = lunaDecision
      ? Object.fromEntries(request.questions.map(({ name, choices }) => [name, { criteria: Object.fromEntries((choices ?? []).map(({ value, description }) => [value, description])) }]))
      : request.questions;
    let answers;
    if (Object.keys(questions).every((key) => key.startsWith('angle_') || ['mirrors', 'sills'].includes(key))) {
      answers = {};
    } else if (questions.parts) {
      // The render check: only the plate defect is reported, so a fix can be asserted.
      answers = {
        parts: { type: 'noul', noul: 0.1 },
        extra: { type: 'noul', noul: 0.1 },
        plate: { type: 'noul', noul: 0.8 },
        frame: { type: 'noul', noul: 0.1 }
      };
    } else if (questions.changed || questions.fault || questions.beyond) {
      // The follow-up that names the wrong part and what changed outside the build.
      answers = {
        ...(questions.changed ? { changed: { type: 'choice', choice: 'part-0', confidence: 0.9, probabilities: {} } } : {}),
        ...(questions.fault ? { fault: { type: 'choice', choice: 'wrong_place', confidence: 0.9, probabilities: {} } } : {}),
        ...(questions.beyond ? { beyond: { type: 'choice', choice: 'none', confidence: 0.9, probabilities: {} } } : {})
      };
    } else if (questions.part) {
      answers = { part: { type: 'choice', choice: 'spoiler', confidence: 0.91, probabilities: {} } };
    } else if (!questions.make && (questions.same_model || questions.plates)) {
      // The photo check: the set is one car, with no plates, a body-color roof and dark film.
      answers = {
        ...(questions.same_model ? { same_model: { type: 'noul', noul: 0.2 } } : {}),
        ...(questions.plates ? { plates: { type: 'choice', choice: 'none', confidence: 0.9, probabilities: {} } } : {}),
        ...(questions.roof ? { roof: { type: 'choice', choice: 'body', confidence: 0.9, probabilities: {} } } : {}),
        ...(questions.tint ? { tint: { type: 'choice', choice: 'dark', confidence: 0.9, probabilities: {} } } : {})
      };
    } else if (questions.model) {
      const chosen = optionKey(questions.model.criteria, 'RX-7');
      const runnerUp = optionKey(questions.model.criteria, 'MX-5');
      answers = {
        model: {
          type: 'choice',
          choice: chosen,
          confidence: 0.86,
          probabilities: chosen === runnerUp ? { [chosen]: 1 } : { [chosen]: 0.86, [runnerUp]: 0.14 }
        }
      };
    } else {
      answers = {
        clear_car: { type: 'noul', noul: 0.9 },
        make: { type: 'choice', choice: optionKey(questions.make.criteria, 'Mazda'), confidence: 1, probabilities: {} },
        body: { type: 'choice', choice: 'coupe', confidence: 0.82, probabilities: {} }
      };
      if (questions.same_model) answers.same_model = { type: 'noul', noul: 0.2 };
      if (questions.plates) answers.plates = { type: 'choice', choice: 'none', confidence: 0.9, probabilities: {} };
    }
    // Photo angles: the first photo reads as a front three-quarter, every other one as a rear one.
    // The rear answer is a low-confidence top pick, under 0.5 but still worth applying.
    for (const name of Object.keys(questions).filter((key) => key.startsWith('angle_'))) {
      answers[name] = { type: 'choice', choice: name === 'angle_0' ? 'front34' : 'rear34', confidence: name === 'angle_1' ? 0.35 : 0.9, probabilities: {} };
    }
    if (questions.mirrors) answers.mirrors = { type: 'noul', noul: 0.4 };
    if (questions.sills) answers.sills = { type: 'choice', choice: 'body', confidence: 0.9, probabilities: {} };
    if (lunaDecision) {
      const native = Object.entries(answers).map(([name, { type, noul, probabilities, ...rest }]) => type === 'noul'
        ? { name, type: 'predicate', probability: noul }
        : { name, type, ...rest, probabilities: Object.entries(probabilities).map(([value, probability]) => ({ value, probability })) });
      return Response.json({ model: request.model, answers: native, usage: { input_tokens: 4000 } });
    }
    if (msDecision) return Response.json({ model: request.model, answers, usage: { input_tokens: 4000 } });
    return Response.json({ model: request.model, answers, opencode: { list_cost: questions.model ? 0.0004 : 0.0006 } });
  }

  if (hostname === 'catalog.fixture') {
    if (pathname === '/carros/marcas') {
      return Response.json([{ codigo: 38, nome: 'Mazda' }, { codigo: 59, nome: 'VW - VolksWagen' }]);
    }
    if (pathname === '/carros/marcas/38/modelos') {
      return Response.json({ modelos: [{ nome: 'RX-7 2.0 Turbo' }, { nome: 'MX-5 1.8' }, { nome: 'Mazda3 1.5' }] });
    }
    return new Response('not found', { status: 404 });
  }

  if (hostname === 'images.ideogram.fixture') {
    if (headers?.['Api-Key'] || headers?.['api-key']) throw new Error('Api-Key must not be sent when downloading generated images');
    const bytes = pathname.endsWith('.jpg') ? portraitJpeg : portrait;
    return new Response(bytes, { status: 200, headers: { 'Content-Type': pathname.endsWith('.jpg') ? 'image/jpeg' : 'image/png' } });
  }

  if (hostname === 'api.ideogram.ai') {
    const files = [...body.getAll('images'), ...body.getAll('image'), ...body.getAll('reference_images')]
      .filter((entry) => typeof entry !== 'string');
    const inputs = await Promise.all(files.map(async (file) => Buffer.from(await file.arrayBuffer())));
    const images = await Promise.all(inputs.map(async (bytes) => {
      const image = sharp(bytes);
      const { width, height } = await image.metadata();
      const center = await image.extract({ left: Math.floor(width / 2), top: Math.floor(height / 2), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
      return { color: center.toString('hex'), width, height };
    }));
    const fields = {};
    for (const [key, value] of body.entries()) {
      if (typeof value === 'string') fields[key] = value;
    }
    const fileFields = [...body.entries()].filter(([, value]) => typeof value !== 'string').map(([key]) => key);
    process.send({ ideogram: true, images, fileFields, fields, headers, hostname, pathname });
    return Response.json({
      generation_kind: 'sampling',
      generation_id: 'ideogram-fixture',
      seed: 42,
      data: [{
        prompt: fields.prompt,
        resolution: '1x2',
        is_image_safe: true,
        seed: 42,
        url: 'https://images.ideogram.fixture/result.jpg'
      }]
    });
  }

  if (!['fixture.services.ai.azure.com', 'gpt-fixture.openai.azure.com'].includes(hostname)) throw new Error(`Unexpected endpoint: ${url}`);
  const flux = pathname.startsWith('/providers/blackforestlabs/');
  const edit = flux ? JSON.parse(body) : Object.fromEntries(body);
  const inputs = flux
    ? Object.entries(edit).filter(([field]) => field.startsWith('input_image')).map(([, image]) => Buffer.from(image, 'base64'))
    : await Promise.all([...body.getAll('image'), ...body.getAll('image[]')].map(async (file) => Buffer.from(await file.arrayBuffer())));
  const images = await Promise.all(inputs.map(async bytes => {
    const image = sharp(bytes);
    const { width, height } = await image.metadata();
    const center = await image.extract({ left: Math.floor(width / 2), top: Math.floor(height / 2), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    return { color: center.toString('hex'), width, height };
  }));
  const tags = await Promise.all(inputs.map(async (bytes) => {
    const { exif, iptc, orientation } = await sharp(bytes).metadata();
    return { exif: Boolean(exif), iptc: Boolean(iptc), orientation: orientation ?? 1 };
  }));
  process.send({ tags, images, prompt: edit.prompt, model: edit.model, quality: edit.quality, size: edit.size, hostname, pathname });
  const usage = hostname === 'gpt-fixture.openai.azure.com'
    ? { input_tokens_details: { text_tokens: 100, image_tokens: 1000 }, output_tokens: 200 }
    : undefined;
  return Response.json({ data: [{ b64_json: (await editResult(edit.prompt)).toString('base64') }], usage });
};
