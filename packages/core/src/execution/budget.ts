import { CANDIDATE_QUESTION_TIMEOUT_MS, type Scenario } from '@zxbench/types';

/** Frozen progressive definitions retain their original hashes. Update only the
 * runtime time-limit clause in the header, leaving source materials untouched. */
export function candidateQuestionPrompt(scenario: Pick<Scenario, 'category' | 'promptTemplate'>): string {
  if (scenario.category !== 'ultra_progressive_exam') return scenario.promptTemplate;
  return scenario.promptTemplate.replace(/^(.*?，(?:时限|时间上限))\d+(秒。)/,
    (_match, heading, suffix) => `${heading}${CANDIDATE_QUESTION_TIMEOUT_MS / 1000}${suffix}`);
}
