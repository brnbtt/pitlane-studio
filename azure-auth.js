import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const runCommand = promisify(exec);

export async function azureHeaders(key, bearerKey = false) {
  if (key) return bearerKey ? { Authorization: `Bearer ${key}` } : { 'api-key': key };
  try {
    const { stdout } = await runCommand(
      'az account get-access-token --resource https://cognitiveservices.azure.com/ --query accessToken -o tsv --only-show-errors',
      { timeout: 30_000, windowsHide: true }
    );
    const token = stdout.trim();
    if (token) return { Authorization: `Bearer ${token}` };
  } catch {
    // CLI diagnostics can contain account details.
  }
  throw new Error('Azure CLI could not provide a token. Check that az is installed and run az login on the studio workstation.');
}
