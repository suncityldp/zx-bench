import { describe, expect, it } from 'vitest';
import { finalizeRequestBody, requestWireEvidence } from './requestEvidence.js';

const aliases = { max_tokens: 49_152, max_completion_tokens: 49_152, n_predict: 49_152 };
const payload = () => ({ ...aliases, extra_body: { extraBody: { ...aliases, thinking_budget: 100 } },
  tools: [{ parameters: aliases }], messages: [{ content: JSON.stringify(aliases) }] });

describe('evaluation output limits at the wire boundary', () => {
  it('leaves provider-context requests uncapped while preserving thinking controls and opaque payloads', () => {
    const input = payload();
    const serialized = finalizeRequestBody(input, { maxTokens: 49_152 });
    expect(JSON.parse(serialized)).toEqual({ extra_body: { extraBody: { thinking_budget: 100 } },
      tools: input.tools, messages: input.messages });
    expect(requestWireEvidence(serialized, {}, undefined, 1).capObservations).toEqual([]);
    expect(input.extra_body.extraBody).toEqual({ ...aliases, thinking_budget: 100 });
  });

  it('uses only the authorized ceiling for an explicit cap', () => {
    const params = { outputLimitPolicy: 'explicit-cap' as const, maxTokens: 120 };
    const body = finalizeRequestBody(payload(), params, { maxTotalTokens: 90 });
    expect(requestWireEvidence(body, params, undefined, 1).capObservations).toEqual([
      { path: '/max_tokens', jsonType: 'number', numericValue: 90 },
    ]);
  });

  it('preserves the bytes and observed caps of legacy replay requests', () => {
    const input = payload();
    const params = { outputLimitPolicy: 'legacy-fixed' as const };
    const body = finalizeRequestBody(input, params);
    expect(body).toEqual(JSON.stringify(input));
    const evidence = requestWireEvidence(body, params, undefined, 1);
    expect(evidence.fixedCaps).toEqual(aliases);
    expect(evidence.capObservations).toHaveLength(6);
  });
});
