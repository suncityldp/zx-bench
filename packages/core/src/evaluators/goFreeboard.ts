import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ModelResponse, Scenario } from '@zxbench/types';
import { runGoQuestion } from './goRequest.js';
import { type CallModelOptions } from '../model/caller.js';
import { combineGenerationResponses } from '../model/generationDiagnostics.js';
import {movePoints,averageLossRange} from './freeboardMetrics.js';
import type { Evaluator } from './index.js';

const worker=fileURLToPath(new URL('../../../../scripts/go-freeboard.py',import.meta.url));
const python=process.env.ZXBENCH_GO_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
type Band='full'|'partial'|'material'|'uncertain'|'illegal'|'unparsed';
type Move={move?:string;status:Band;estimates?:{visits:number;loss:number;reference:string}[]};
type First={state:string;submitted?:{move:string;reply?:string;plan?:string};actualReply?:string;feedback?:string;opportunity?:boolean;
  selection?:Move;prediction?:Move;planning?:Move;baseline?:Move};
type Trace={protocol:'go-freeboard-v2';id:string;first:string;firstFinished:boolean;actualReply?:string;
  feedback?:string;second?:string;secondFinished?:boolean};
const axes=['selection','prediction','planning','followup'] as const;
const names={selection:'自由选点',prediction:'预判反击',planning:'原定续着',followup:'实际应手后的续着'};
const points={full:100,partial:50,material:0,illegal:0};
type Reference={history:string[];engineScriptHash:string;lossInterval?:boolean};
function analyze<T>(job:unknown,signal?:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const child=execFile(python,['-B','-X','utf8',worker],{windowsHide:true,timeout:120000,signal,maxBuffer:1024*1024},(error,out,err)=>{
      if(error){reject(new Error('KataGo 分析失败 '+err.slice(-600)));return;}
      try{resolve(JSON.parse(out) as T);}catch(e){reject(e);}
    });
    child.stdin!.on('error',reject);child.stdin!.end(JSON.stringify(job));
  });
}
const live=new WeakMap<ModelResponse,First>();
export async function runFreeboard(options:CallModelOptions,scenario:Scenario,limit:number):Promise<ModelResponse>{
  return runGoQuestion(options, limit, async (ask, signal) => {
    const ref=scenario.expectedAnswer as Reference;
    const submit=(content:string)=>ask([{role:'user',content}]);
    const first=await submit(scenario.promptTemplate);
    const trace:Trace={protocol:'go-freeboard-v2',id:scenario.id,first:first.content,firstFinished:first.finishReason==='stop'};
    const responses=[first];
    let grade:First|undefined;
    if(trace.firstFinished){
      grade=await analyze<First>({action:'first',history:ref.history,answer:first.content},signal);
      if(grade.state==='awaiting'){
        trace.actualReply=grade.actualReply;
        trace.feedback=grade.feedback+'\n以下是你首轮提交的完整答卷：\n'+first.content;
        const second=await submit(trace.feedback);
        responses.push(second);trace.second=second.content;trace.secondFinished=second.finishReason==='stop';
      }
    }
    const response={...combineGenerationResponses(responses),content:JSON.stringify(trace)};
    if(grade)live.set(response,grade);
    return response;
  });
}
export const freeboardEvaluator:Evaluator={
  name:'go_freeboard',version:'2.0.0',scoringAuthority:'deterministic',
  async executionPreflight(scenario){
    const ref=scenario.expectedAnswer as Reference;
    try{
      if(createHash('sha256').update(readFileSync(worker)).digest('hex')!==ref.engineScriptHash)throw Error('自由选点评分版本不匹配');
      await analyze({action:'preflight',history:ref.history});
      return {available:true,status:'qualified',contractHash:ref.engineScriptHash,evidence:['KataGo 就绪']};
    }catch(e){return {available:false,status:'unavailable',contractHash:ref.engineScriptHash,evidence:[String(e)]};}
  },
  async evaluate(scenario,text,meta,response){
    const ref=scenario.expectedAnswer as Reference;
    const missing=(why:string)=>({totalScore:0,axisEvidence:{go_freeboard:'unmeasured' as const},evidence:['GRADING_UNAVAILABLE: '+why],formatParseSuccess:false,humanReviewRequired:false});
    let t:Trace;
    try{t=JSON.parse(text);}catch{return missing('缺少两阶段交付记录');}
    if(t?.protocol!=='go-freeboard-v2'||t.id!==scenario.id||!t.firstFinished||typeof t.first!=='string')return missing('首轮未完整交付');
    const f=(response&&live.get(response))??await analyze<First>({action:'first',history:ref.history,answer:t.first,recordedReply:t.actualReply});
    let next:Move|undefined;
    if(f.state==='awaiting' && t.secondFinished && typeof t.second==='string'){
      if(t.actualReply!==f.actualReply||t.feedback!==f.feedback+'\n以下是你首轮提交的完整答卷：\n'+t.first)return missing('反馈记录与原始答卷不匹配');
      next=await analyze<Move>({action:'second',history:[...ref.history,f.submitted!.move,f.actualReply],answer:t.second});
    }
    const scores:Record<string,number>={},evidence:string[]=[];
    const levels:Band[]=[],pairs:number[][]=[];
    for(const key of axes){
      const m=key==='followup'?next:f[key];
      if(!m)continue;
      levels.push(m.status);
      const losses=m.estimates?.map(x=>x.loss);
      const pointsForMove=movePoints(m.status,losses,ref.lossInterval===true);
      if(pointsForMove!==undefined)scores['go_'+key]=pointsForMove;
      if(losses?.length===2)pairs.push(losses);
      if(m.status==='uncertain'&&ref.lossInterval)scores['cross_'+key]=1;
      if(m.estimates?.length===2)scores['loss_'+key]=m.estimates[1].loss;
      evidence.push(names[key]+' '+(m.move??'')+' · '+(m.estimates?.map(x=>x.loss.toFixed(2)).join(' / ')??m.status)+(m.estimates?' 目':''));
    }
    if(f.opportunity && next && next.status in points){scores.go_correction=points[next.status as keyof typeof points];}
    const complete=axes.every(k=>scores['go_'+k]!==undefined) && !meta.incomplete && !meta.truncated;
    const parsed=!!(f.submitted?.move && f.submitted.reply && f.submitted.plan)
      && (f.state!=='awaiting'||Boolean(next && next.status!=='unparsed'));
    if(!complete){
      if(levels.includes('uncertain')||f.state==='terminal')evidence.push('GRADING_UNAVAILABLE: 搜索分档不一致或棋局已终止');
      else if(levels.includes('illegal'))evidence.push('非法着手使后续分支无法执行');
      else evidence.push('INVALID_SUBMISSION: 未完整交付四项决策');
    }
    const total=complete?axes.reduce((sum,k)=>sum+scores['go_'+k],0)/axes.length:0;
    if(pairs.length===4)[scores.loss_low,scores.loss_high]=averageLossRange(pairs);
    scores.go_full_evidence=Number(complete&&!levels.includes('illegal'));
    return {totalScore:total,deterministicScore:total,axisScores:scores,formatParseSuccess:parsed,humanReviewRequired:false,evidence};
  }
};
