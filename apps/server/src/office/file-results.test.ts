import {describe, expect, it} from 'vitest';
import {isOfficeTurnTrace} from './file-results.js';

describe('Office failure receipt trace paths', () => {
  it.each(['turn-1', 'turn-2-rate-retry-1', 'turn-10-stream-retry-2', 'turn-65-provider-retry-1'])(
    'accepts a trace from %s', dir => expect(isOfficeTurnTrace(dir + '/1234-abcd.jsonl')).toBe(true));
  it.each(['../turn-1/abc.jsonl', 'turn-1/../abc.jsonl', 'turn-1-provider-retry-x/abc.jsonl',
    'turn-1-other-retry-1/abc.jsonl', null])(
    'rejects invalid evidence %s', path => expect(isOfficeTurnTrace(path)).toBe(false));
});
