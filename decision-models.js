import { randomUUID } from 'node:crypto';

const openCodeKey = process.env.OPENCODE_API_KEY?.trim();
const openCodeUrl = process.env.VEHICLE_DECISION_URL?.trim() || 'https://opencode.ai/inference/go/systemone/v1/systemone';
const azureResource = process.env.AZURE_DECISION_RESOURCE?.trim() ?? '';
const azureKey = process.env.AZURE_DECISION_API_KEY?.trim()
  || (azureResource === process.env.AZURE_MAI_RESOURCE?.trim() ? process.env.AZURE_MAI_API_KEY?.trim() : undefined);
const models = [
  { id: 'Microsoft-Decision-1.1', label: 'Microsoft Decision 1.1', input: 0.042, provider: 'Azure', note: 'Lower-cost Azure baseline for vehicle recognition.' },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna Decisions', input: 0.10, provider: 'Azure', note: 'Azure OpenAI Decisions API for photo recognition and consistency checks.' },
  { id: 'jev-1.14', label: 'Jev 1.14', input: 0.042, provider: 'OpenCode Go', note: 'Original recognition baseline.' },
  { id: 'gemini-decision-1', label: 'Gemini Decision 1', input: 0.10, provider: 'OpenCode Go', note: 'Compare recognition on difficult angles and ambiguous model families.' },
  { id: 'gpt-6-luna-decision', label: 'GPT-6 Luna Decision', input: 0.10, provider: 'OpenCode Go', note: 'Luna through OpenCode Go.' }
];

const azureDeployments = {
  'Microsoft-Decision-1.1': { protocol: 'microsoft', name: process.env.AZURE_DECISION_MS_DEPLOYMENT?.trim(), hostPath: 'services.ai.azure.com/providers/microsoft/v1/systemone' },
  'gpt-6-luna': { protocol: 'luna', name: process.env.AZURE_DECISION_LUNA_DEPLOYMENT?.trim(), hostPath: 'openai.azure.com/openai/v1/decisions' }
};

export function decisionService(id) {
  const azure = Object.hasOwn(azureDeployments, id) ? azureDeployments[id] : null;
  if (azure) {
    if (!azure.name || !/^[a-z0-9-]+$/i.test(azureResource)) return null;
    return { azure: true, protocol: azure.protocol, deployment: azure.name, url: `https://${azureResource}.${azure.hostPath}`, key: azureKey };
  }
  if (!openCodeKey) return null;
  const protocol = ['gemini-decision-1', 'gpt-6-luna-decision'].includes(id) ? 'content' : 'jev';
  return { azure: false, protocol, deployment: id, url: openCodeUrl, key: openCodeKey };
}

const requestedDecisionModel = process.env.VEHICLE_DECISION_MODEL?.trim();
export const vehicleRecognitionModel = requestedDecisionModel
  || (decisionService('jev-1.14') ? 'jev-1.14' : models.find(({ id }) => decisionService(id))?.id ?? 'jev-1.14');
export const vehicleRecognitionConfigured = Boolean(decisionService(vehicleRecognitionModel));
export const labDecisionModel = vehicleRecognitionConfigured
  ? vehicleRecognitionModel
  : models.find(({ id }) => decisionService(id))?.id ?? vehicleRecognitionModel;
export const labDecisionConfigured = Boolean(decisionService(labDecisionModel));

export function decisionLabCatalog() {
  return models.map((model) => ({ ...model, available: Boolean(decisionService(model.id)) }));
}

export function decisionListCost(id, result) {
  const reported = result.opencode?.list_cost;
  if (Number.isFinite(reported) && reported >= 0) return reported;
  const entry = models.find((model) => model.id === id);
  const tokens = result.usage?.input_tokens;
  if (!entry || !Number.isFinite(tokens) || tokens < 0) return null;
  const luna = id === 'gpt-6-luna' || id === 'gpt-6-luna-decision';
  const inputRate = luna && tokens > 272_000 ? 0.20 : entry.input;
  return tokens * inputRate / 1_000_000;
}

export function decisionRequest({ protocol, deployment }, stateFor, questions, jpegs) {
  const images = jpegs.map((jpeg) => jpeg.toString('base64'));
  if (protocol === 'microsoft' || protocol === 'jev') {
    const names = jpegs.map((_, index) => protocol === 'microsoft' ? `photo-${index + 1}.jpg` : randomUUID());
    const references = protocol === 'microsoft' ? names.map((name) => `image:${name}`) : names;
    const assets = Object.fromEntries(names.map((name, index) => [name, { type: 'image', format: 'jpg', data_base64: images[index] }]));
    return { model: deployment, state: stateFor(references), questions, assets };
  }
  const luna = protocol === 'luna';
  const names = jpegs.map((_, index) => `Image ${index + 1}`);
  const text = luna ? 'input_text' : 'text';
  const content = [{ type: text, text: JSON.stringify(stateFor(names)) }];
  images.forEach((base64, index) => {
    const url = `data:image/jpeg;base64,${base64}`;
    content.push({ type: text, text: names[index] }, luna ? { type: 'input_image', image_url: url } : { type: 'image_url', image_url: { url } });
  });
  if (!luna) return { model: deployment, state: content, questions };
  return {
    model: deployment,
    input: [{ role: 'user', content }],
    questions: Object.entries(questions).map(([name, { instructions, type, criteria }]) => type === 'noul'
      ? { name, type: 'predicate', instructions }
      : { name, type: 'choice', instructions, choices: Object.entries(criteria).map(([value, description]) => ({ value, description })) })
  };
}

export function decisionAnswers(protocol, result) {
  if (protocol !== 'luna') return result?.answers;
  if (!Array.isArray(result?.answers)) return null;
  return Object.fromEntries(result.answers.flatMap(({ name, type, probability, choice, confidence, probabilities }) => {
    if (type === 'predicate') return [[name, { type: 'noul', noul: probability }]];
    if (type !== 'choice') return [];
    return [[name, { type, choice, confidence, probabilities: Object.fromEntries((probabilities ?? []).map(({ value, probability }) => [value, probability])) }]];
  }));
}
