import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

export async function officeCloudProfile(provider: string) {
  const envFile = fileURLToPath(new URL('../apps/server/.env', import.meta.url));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(provider)) throw Error('Invalid office reviewer provider identifier: '+provider);
  const prefix = 'ZXBENCH_OFFICE_' + provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const storedId = process.env[prefix + '_MODEL_CONFIG_ID'];
  if (storedId) {
    const require = createRequire(new URL('../apps/server/package.json', import.meta.url));
    const {PrismaClient} = require('@prisma/client');
    const {decryptApiKey} = await import('../apps/server/dist/modelSecrets.js');
    const db = new PrismaClient();
    const model = await db.modelConfig.findUnique({
      where: {id: storedId},
      select: {name: true, baseUrl: true, provider: true, apiKey: true},
    }).finally(() => db.$disconnect());
    if (!model?.apiKey || !['openai', 'openai-compatible'].includes(model.provider)) {
      throw Error(prefix + '_MODEL_CONFIG_ID must identify a saved OpenAI-compatible model with an API key');
    }
    return {name: model.name, baseUrl: model.baseUrl, key: decryptApiKey(model.apiKey)};
  }
  const name = process.env[prefix + '_MODEL'];
  const baseUrl = process.env[prefix + '_BASE_URL'];
  const key = process.env[prefix + '_API_KEY'];
  if (!name || !baseUrl || !key) throw Error('Configure ' + prefix + '_MODEL, _BASE_URL and _API_KEY for the office reviewer');
  return {name, baseUrl, key};
}
