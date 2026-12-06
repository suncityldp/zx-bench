import type { ModelChatMessage, ModelResponse } from '@zxbench/types';
import type { Evaluator } from './index.js';
import type { CallModelOptions } from '../model/caller.js';
import { combineGenerationResponses } from '../model/generationDiagnostics.js';
import { runGoQuestion } from './goRequest.js';

type Values=Record<string,number|null>;
export interface FrontierReference {
  axis:string;
  values:Values;
  policyReplies?:Record<string,Values>;
  engineLoss?:{visits:number;byMove:Record<string,number>}[];
  legal?:boolean;
  plans?:Record<string,Values>;
  after?:{values:Values};
  review?:string;
  feedback?:string;
}
function coordinate(value:unknown):value is string {
  return typeof value==='string' && /^[A-HJ][1-9]$/.test(value);
}
function decision(values:Values,move:string) {
  const best=Math.max(...Object.values(values).filter((x):x is number=>typeof x==='number'));
  const v=values[move];
  if(typeof v!=='number')return {points:0,loss:null,optimal:false};
  const loss=best-v;
  return {points:Math.max(0,100-25*loss),loss,optimal:loss===0};
}
function assess(ref:FrontierReference,text:string) {
  let a;
  try{a=JSON.parse(text.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi,''));}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
  if(ref.policyReplies){
    const entries=Object.entries(ref.policyReplies),replies:Record<string,unknown>|undefined=a?.replies;
    if(!entries.every(([k])=>coordinate(replies?.[k])))return {format:false,score:0,success:false,losses:[]};
    const losses=entries.map(([k,table])=>decision(table,replies![k] as string));
    const hits=losses.filter(x=>x.optimal).length;
    return {format:true,score:100*hits/entries.length,success:hits===entries.length,losses};
  }
  const format=coordinate(a?.move)&&(ref.axis!=='state'||typeof a.legal==='boolean')&&(ref.axis!=='planning'||coordinate(a.plan));
  if(!format)return {format:false,score:0,success:false,losses:[]};
  const first=decision(ref.values,a.move),losses=[first];
  let success=first.optimal,score=first.points;
  if(ref.axis==='state'){
    success=success&&a.legal===ref.legal;
    score=50*(Number(first.optimal)+Number(a.legal===ref.legal));
  }else if(ref.axis==='planning'){
    const table=ref.plans![a.move];
    const follow=table?decision(table,a.plan):{points:0,loss:null,optimal:false};
    losses.push(follow);success=success&&follow.optimal;score=(score+follow.points)/2;
  }
  return {format:true,score,success,losses,move:a.move as string,stateCorrect:ref.axis==='state'?a.legal===ref.legal:undefined};
}
interface Turn {phase:'first'|'review'|'feedback';content:string;finished:boolean}
export async function runFrontierReview(options:CallModelOptions,ref:FrontierReference,limit:number):Promise<ModelResponse>{
  return runGoQuestion(options, limit, async ask => {
    const messages:ModelChatMessage[]=[],responses:ModelResponse[]=[],turns:Turn[]=[];
    for(const [phase,prompt] of [['first',options.userPrompt],['review',ref.review!],['feedback',ref.feedback!]] as const){
      messages.push({role:'user',content:prompt});
      const response=await ask([...messages]);responses.push(response);
      const finished=response.finishReason==='stop';
      turns.push({phase,finished,content:response.content});
      if(!finished||(phase==='review'&&assess(ref.after?{...ref,...ref.after}:ref,response.content).success))break;
      messages.push({role:'assistant',content:response.content});
    }
    return {...combineGenerationResponses(responses),content:JSON.stringify({protocol:'go-frontier-review-v1',turns})};
  });
}
export const goFrontierEvaluator:Evaluator={
  name:'go_six',version:'2.0.0',scoringAuthority:'deterministic',
  async evaluate(scenario,text,meta){
    const ref=scenario.expectedAnswer as FrontierReference;
    let turns:Turn[]=[{phase:'first',content:text,finished:true}];
    if(ref.axis==='repair'){
      let trace;try{trace=JSON.parse(text);}catch(e){if(!(e instanceof SyntaxError))throw e;}
      turns=trace?.protocol==='go-frontier-review-v1'&&Array.isArray(trace.turns)?trace.turns:[];
    }
    const validTurns=turns.every(t=>t&&typeof t.content==='string'&&t.finished);
    const scores=validTurns?turns.map((t,i)=>assess(i&&ref.after?{...ref,...ref.after}:ref,t.content)):[];
    const review=scores[1],last=scores.at(-1);
    const complete=!!last&&validTurns&&!meta.truncated&&!meta.incomplete&&(ref.axis!=='repair'||
      (turns[0]?.phase==='first'&&turns[1]?.phase==='review'&&(review?.success?turns.length===2:turns.length===3&&turns[2].phase==='feedback')));
    const score=complete?(ref.axis==='repair'?(review!.score+last!.score)/2:last!.score):0;
    const axisScores:Record<string,number>={go_frontier_complete:Number(complete)};
    for(const [i,s] of scores.entries()){
      if(!s.format)continue;
      const phase=turns[i].phase;
      for(const [j,decision] of s.losses.entries()){
        const key='go_decision_'+phase+'_'+j;
        if(decision.loss===null)axisScores[key+'_outside']=1;
        else axisScores[key+'_loss']=decision.loss;
      }
      if(s.move&&ref.engineLoss)for(const estimate of ref.engineLoss){
        const loss=estimate.byMove[s.move];
        if(loss!==undefined)axisScores['go_area_loss_'+estimate.visits]=loss;
      }
      if(s.stateCorrect!==undefined)axisScores.go_state_judgment=Number(s.stateCorrect);
    }
    if(ref.axis==='repair'){
      axisScores.go_evidence_update=Number(!!ref.after);axisScores.go_first=scores[0]?.score??0;axisScores.go_review=review?.score??0;
      axisScores.go_repair_complete=complete?100:0;
      if(scores[2])axisScores.go_feedback=scores[2].score;
    }
    const evidence=scores.flatMap((s,i)=>s.losses.map((l,j)=>turns[i].phase+' 决策 '+(j+1)+' '+(l.loss===null?'非法或超出行动范围':'距最优保证收益 '+l.loss)));
    if(!complete)evidence.push('GRADING_UNAVAILABLE: 缺少完整作答或完整复查轨迹');
    return {totalScore:score,deterministicScore:score,axisScores,formatParseSuccess:complete&&scores.every(s=>s.format),humanReviewRequired:false,evidence};
  },
};
