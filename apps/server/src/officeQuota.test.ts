import {expect,it,vi,afterEach} from 'vitest';
import {officeCacheOptions,waitForOfficeQuota} from '../../../scripts/office-quota.mjs';
afterEach(()=>vi.useRealTimers());

it('only credits one cooldown for a traceable empty HTTP 429',async()=>{
  vi.useFakeTimers();
  const save=vi.fn();
  const partialResponse={usage:{outputTokens:0},content:'',generationDiagnostics:[{httpStatus:429,callId:'original'}]};
  const work=waitForOfficeQuota({partialResponse},'turn-15',save);
  await vi.advanceTimersByTimeAsync(899999);
  expect(save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(await work).toBe(900000);
  expect(save).toHaveBeenCalledWith('turn-15-rate-limit.json',expect.objectContaining({callId:'original',waitMs:900000}));
  expect(await waitForOfficeQuota({partialResponse:{...partialResponse,content:'partial'}},'turn-15',save)).toBe(0);
  expect(await waitForOfficeQuota(Error('Route paused'),'turn-15',save)).toBe(0);
  expect(save).toHaveBeenCalledTimes(1);
});
it('leaves cloud requests untouched and requires explicit local cache support',()=>{
  expect(officeCacheOptions(false,'https://test.invalid')).toEqual({});
  expect(()=>officeCacheOptions(true,'https://test.invalid')).toThrow();
  expect(officeCacheOptions(true,'http://127.0.0.1:8888/v1')).toEqual({cache_prompt:true});
});
