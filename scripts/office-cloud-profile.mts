export async function officeCloudProfile(provider: string) {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(provider)) {
    throw Error('Invalid office reviewer provider identifier: ' + provider);
  }
  const normalized = provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  const prefix = 'ZXBENCH_OFFICE_' + normalized;
  const name = process.env[prefix + '_MODEL'];
  const baseUrl = process.env[prefix + '_BASE_URL'];
  const key = process.env[prefix + '_API_KEY'];
  if (!name || !baseUrl || !key) throw Error('Configure ' + prefix + '_MODEL, _BASE_URL and _API_KEY for the office reviewer');
  return {name, baseUrl, key};
}
