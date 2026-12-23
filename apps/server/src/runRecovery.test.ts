import {expect,it} from 'vitest';
import {loadResumeState} from './runRecovery.js';
import {recoverableCandidateRefusalIds} from './candidateConnection.js';

it('keeps only latest progress and protects scored siblings across page boundaries',async()=>{
  const rows=Array.from({length:65},(_,i)=>({id:String(i),scenarioId:String(i%63),dimension:'d',safetyLevel:'normal',
    totalScore:i===63?90:0,environmentError:i!==63,graderVersion:i===63?'v1':'n/a',modelOutput:i===63?'valid':'',
    reasoningContent:'',outputMetadata:JSON.stringify({hadPartialOutput:false,finishReason:'error',outputTokens:0,
      error:'Model request failed: fetch failed (ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:8080)'})}));
  const pages:number[]=[];
  const db={scenarioResult:{findMany:async({where,select}:any)=>{
    if (!where.id) {
      expect(select).toEqual({id:true});
      return rows.map(({id})=>({id}));
    }
    expect(where.id.in.length).toBeLessThanOrEqual(32);
    pages.push(Number(where.id.in[0]));
    return rows.filter(row=>where.id.in.includes(row.id)).reverse();
  }}};
  const {progress,eligible}=await loadResumeState(db as any,'test');
  expect(pages).toEqual([0,32,64]);
  expect(eligible).toEqual(recoverableCandidateRefusalIds(rows));
  expect(eligible.has('0')).toBe(false);expect(eligible.has('1')).toBe(true);
  expect(progress.size).toBe(63);expect(progress.get('0')?.totalScore).toBe(0);
  expect(progress.get('0')).not.toHaveProperty('outputMetadata');
});
