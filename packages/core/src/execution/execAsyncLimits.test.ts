import { it, expect } from 'vitest';
import { execAsync } from './execAsync.js';
it('preserves UTF-8 characters split across pipe chunks',async()=>{
  const r=await execAsync(process.execPath,['-e',"const b=Buffer.from('北京');process.stdout.write(b.subarray(0,1));setTimeout(()=>process.stdout.write(b.subarray(1)),50);"],{timeout:3000});
  expect(r.stdout).toBe('北京');expect(r.status).toBe(0);
});
it('bounds combined output by bytes and treats overflow as failure even after printing a valid result',async()=>{
  const r=await execAsync(process.execPath,['-e',"process.stdout.write('[42]');process.stderr.write('字'.repeat(20000));"],{maxBuffer:1000,timeout:3000});
  expect(r.error?.code).toBe('ENOBUFS');
  // A partial UTF-8 codepoint may be replaced by up to two extra bytes.
  expect(Buffer.byteLength(r.stdout+r.stderr)).toBeLessThanOrEqual(1002);
});
it('delivers payloads larger than Windows command-line limits cleanly over stdin',async()=>{
  const large='测'.repeat(22_000); // >64KB UTF-8 (>32,767 CreateProcess argv limit)
  const r=await execAsync(process.execPath,['-e',"let d='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>process.stdout.write(String(Buffer.byteLength(d))));"],{input:large,timeout:5000});
  expect(r.status).toBe(0);
  expect(r.stdout).toBe(String(Buffer.byteLength(large)));
});

it('aborts a live local child instead of waiting for its command timeout',async()=>{
  const controller = new AbortController();
  const work = execAsync(process.execPath,['-e','setInterval(()=>{},1000)'],{signal:controller.signal,timeout:30000});
  controller.abort();
  expect((await work).error?.code).toBe('ABORT_ERR');
});
