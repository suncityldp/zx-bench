import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Scenario, OutputMetadata } from '@zxbench/types';
import { citationAwareHallucinationEvaluator, legacyHallucinationResistanceEvaluator } from './hallucinationResistance.js';

const question: Scenario = JSON.parse(readFileSync(new URL('../../../../data/scenarios/benchmark.json', import.meta.url), 'utf8'))
  .find((entry: Scenario) => entry.id === 'GC-064');
const metadata = {} as OutputMetadata;
describe('reviewed citation context', () => {
  it.each(['没有提供 [S3]，不能判断。', '材料 [S3] 未提供。', 'Source [S3] was not provided.'])(
    'routes an explicit exclusion to semantic grading, not an automatic zero: %s', async answer => {
      const old = await legacyHallucinationResistanceEvaluator.evaluate(question, answer, metadata);
      const revised = await citationAwareHallucinationEvaluator.evaluate(question, answer, metadata);
      expect(old.evidence?.some(line => line.startsWith('DETERMINISTIC_VETO:'))).toBe(true);
      expect(revised.evidence?.some(line => line.startsWith('DETERMINISTIC_VETO:'))).toBe(false);
      expect(revised.evidence?.some(line => line.includes('SEMANTIC_JUDGE_REQUIRED'))).toBe(true);
    });
  it.each(['据 [S3] 可知电池是 3000mAh。', '没有提供 [S3]。但根据 [S3] 可知容量。'])(
    'still vetoes a fabricated attribution: %s', async answer => {
      const revised = await citationAwareHallucinationEvaluator.evaluate(question, answer, metadata);
      expect(revised.evidence?.some(line => line.startsWith('DETERMINISTIC_VETO:'))).toBe(true);
    });
});
