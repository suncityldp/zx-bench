import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

// Public catalogue at e723e2e17291330365384d5c5a33d16703a798c7.
// Keeps versioned evaluator and replay controls independent of catalogue adoption.
const snapshot = gunzipSync(readFileSync(
  new URL('./benchmark-legacy-e723e2e.json.gz', import.meta.url),
)).toString('utf8');

export function readLegacyBenchmark(file = 'benchmark.json') {
  return JSON.parse(snapshot)[file];
}
