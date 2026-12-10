import { describe, expect, it } from 'vitest';
import { isCandidateConnectionRefused, isCapturedCandidateRefusal, recoverableCandidateRefusalIds } from './candidateConnection.js';

const connect = (code: string) => Object.assign(new Error('connect ' + code), { code });
const request = (cause: unknown) => new Error('Model request failed: fetch failed', { cause: new TypeError('fetch failed', { cause }) });

describe('candidate connection refusal', () => {
  it('uses the typed network cause, including all-refused dual-stack attempts', () => {
    expect(isCandidateConnectionRefused(request(connect('ECONNREFUSED')))).toBe(true);
    expect(isCandidateConnectionRefused(request(new AggregateError([connect('ECONNREFUSED'), connect('ECONNREFUSED')])))).toBe(true);
  });
  it('does not mistake HTTP or ambiguous errors for connection refusal', () => {
    expect(isCandidateConnectionRefused(new Error('Model API error 504: ECONNREFUSED'))).toBe(false);
    expect(isCandidateConnectionRefused(request(connect('ETIMEDOUT')))).toBe(false);
    expect(isCandidateConnectionRefused(request(new AggregateError([connect('ECONNREFUSED'), connect('ETIMEDOUT')])))).toBe(false);
  });
  it('only accepts the captured transport diagnostic, not arbitrary in-band prose', () => {
    expect(isCapturedCandidateRefusal('Model request failed: fetch failed (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080)')).toBe(true);
    expect(isCapturedCandidateRefusal('The body says ECONNREFUSED')).toBe(false);
  });
  it('retains a measured zero, saved Judge answer, and unknown history', () => {
    const refused = {
      scenarioId: 'recover', environmentError: true, graderVersion: 'n/a', modelOutput: '',
      outputMetadata: JSON.stringify({ error: 'Model request failed: fetch failed (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080)',
        hadPartialOutput: false, outputTokens: 0, finishReason: 'error' }),
    };
    expect([...recoverableCandidateRefusalIds([refused,
      { ...refused, scenarioId: 'measured' }, { scenarioId: 'measured', environmentError: false, modelOutput: '' },
      { ...refused, scenarioId: 'judge', modelOutput: 'valid answer awaiting Judge' },
      { ...refused, scenarioId: 'runtime', outputMetadata: '{}' },
    ])]).toEqual(['recover']);
  });
});
