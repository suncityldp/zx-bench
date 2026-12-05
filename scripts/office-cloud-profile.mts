export async function officeCloudProfile(provider: 'qwen' | 'deepseek') {
  const prefix = 'ZXBENCH_OFFICE_' + provider.toUpperCase();
  const name = process.env[prefix + '_MODEL'];
  const baseUrl = process.env[prefix + '_BASE_URL'];
  const key = process.env[prefix + '_API_KEY'];
  if (!name || !baseUrl || !key) throw Error('Configure ' + prefix + '_MODEL, _BASE_URL and _API_KEY for the office reviewer');
  return {name, baseUrl, key};
}
