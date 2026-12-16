import { describe, expect, it } from 'vitest';
import { boundNativeToolContent } from './source11Native.js';

describe('boundNativeToolContent', () => {
  it('passes small tool payloads through verbatim', () => {
    const small = { ok: true, debugStdout: 'hello', bytes: 5 };
    expect(boundNativeToolContent(small)).toBe(JSON.stringify(small));
  });

  it('bounds oversized tool payloads into a valid JSON head+tail envelope', () => {
    const huge = {
      savedSVG: true,
      debugStdout: 'A'.repeat(200_000) + 'MIDDLE' + 'Z'.repeat(150_000),
    };
    const out = boundNativeToolContent(huge, 256_000);
    expect(out.length).toBeLessThan(256_000);
    const parsed = JSON.parse(out);
    expect(parsed.truncated).toBe(true);
    expect(parsed.reason).toBe('TOOL_OUTPUT_TRUNCATED_TO_PROTECT_CONTEXT_WINDOW');
    expect(parsed.originalChars).toBeGreaterThan(350_000);
    expect(parsed.maxChars).toBe(256_000);
    expect(typeof parsed.head).toBe('string');
    expect(typeof parsed.tail).toBe('string');
    expect(parsed.head.length).toBe(Math.floor(256_000 * 0.6));
    expect(parsed.tail.length).toBe(Math.floor(256_000 * 0.15));
    expect(parsed.tail.endsWith('ZZZZZ"}')).toBe(true);
  });
});
