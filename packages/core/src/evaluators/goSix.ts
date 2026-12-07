import type { Evaluator } from './index.js';
import type { ModelChatMessage, ModelResponse } from '@zxbench/types';
import { runGoQuestion } from './goRequest.js';
import { type CallModelOptions } from '../model/caller.js';
import { combineGenerationResponses } from '../model/generationDiagnostics.js';

interface Reference {
  challenge?: {values:Record<string,number>; replies:Record<string,string[]>};
  moves?: string[];
  value?: number;
  draftValue?: number;
  hint?: string;
  cells?: Record<string,string>;
  legal?: Record<string,boolean>;
}
function submission(raw: string) {
  const text=raw.trim();
  const fence=/^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(text);
  try {
    const value=JSON.parse(fence?.[1] ?? text);
    return value && typeof value==='object' && !Array.isArray(value) ? value : null;
  } catch (error) { if(error instanceof SyntaxError)return null; throw error; }
}
function score(answer: ReturnType<typeof submission>, ref: Reference) {
  if(!answer)return 0;
  if(ref.challenge){
    const {values,replies}=ref.challenge, moves=Object.keys(values);
    const best=moves.includes(answer.move)&&values[answer.move]===Math.max(...Object.values(values));
    const hits=moves.reduce((n,m)=>n+Number(answer.values?.[m]===values[m])+Number(replies[m].includes(answer.replies?.[m])),Number(best));
    return 100*hits/(1+2*moves.length);
  }
  if(ref.cells && ref.legal){
    const keys=Object.keys(ref.cells);
    const correct=keys.reduce((n,k)=>n+Number(answer.cells?.[k]===ref.cells![k])+Number(answer.legal?.[k]===ref.legal![k]),0);
    return 100*correct/(2*keys.length);
  }
  if(!ref.moves!.includes(answer.move))return 0;
  if(ref.draftValue!==undefined)return (Number(answer.value===ref.value)+Number(answer.draftValue===ref.draftValue)+1)*100/3;
  return answer.value===ref.value ? 100 : 50;
}

interface Turn { phase: 'first'|'review'|'feedback'; prompt: string; content: string; finished: boolean }
export async function runGoRepair(options: CallModelOptions, ref: Reference, limitMs: number): Promise<ModelResponse> {
  return runGoQuestion(options, limitMs, async ask => {
    const responses: ModelResponse[]=[], turns: Turn[]=[];
    const prior: ModelChatMessage[]=[...(options.priorMessages??[])];
    const phases = [
      ['first',options.userPrompt],
      ['review','Independently recheck your previous decision and both counts. Keep it if correct. Submit the same JSON fields.'],
      ['feedback',ref.hint+' Recompute the guarantee, and submit your best move and both counts.'],
    ] as const;
    for(const [phase,prompt] of phases){
      const response=await ask([...prior,{role:'user',content:prompt}]);
      responses.push(response);
      const finished=response.finishReason==='stop';
      turns.push({phase,prompt,content:response.content,finished});
      if(!finished || (phase==='review' && score(submission(response.content),ref)===100))break;
      prior.push({role:'user',content:prompt},{role:'assistant',content:response.content});
    }
    if(!responses.length)throw Error('Go repair task deadline elapsed before first submission');
    const combined=combineGenerationResponses(responses);
    return {...combined,content:JSON.stringify({protocol:'go-repair-v1',turns})};
  });
}

export const goSixEvaluator: Evaluator = {
  name:'go_six',version:'1.0.0',scoringAuthority:'deterministic',
  async evaluate(scenario,raw,meta){
    const ref=scenario.expectedAnswer as Reference,answer=submission(raw);
    const axes: Record<string,number>={}, evidence:string[]=[];
    let valid=!!answer && !meta.truncated && !meta.incomplete;
    let total=valid?score(answer,ref):0;
    if(ref.hint){
      const turns:Turn[]=answer?.protocol==='go-repair-v1'&&Array.isArray(answer.turns)?answer.turns:[];
      const scores=turns.map(t=>t.finished?score(submission(t.content),ref):0);
      const reviewed=turns[1]?.phase==='review' && turns[1].finished;
      const feedback=turns[2]?.phase==='feedback' && turns[2].finished;
      const completed=turns[0]?.phase==='first' && reviewed && (scores[1]===100 || feedback);
      axes.go_first=scores[0]??0;
      axes.go_review=scores[1]??0;
      if(feedback)axes.go_feedback=scores[2];
      axes.go_repair_complete=completed?100:0;
      valid=!!completed&&valid&&!!submission(turns.at(-1)!.content);
      total=completed?((scores[1]??0)+(feedback?scores[2]:scores[1]))/2:0;
      evidence.push('初答 '+(scores[0]??'未交付')+'；自主复查 '+(scores[1]??'未交付')+'；提示后 '+(feedback?scores[2]:scores[1]===100?'无需提示':'未交付'));
    }
    return {totalScore:total,deterministicScore:total,axisScores:axes,formatParseSuccess:valid,humanReviewRequired:false,
      evidence:[...evidence,'规则评分 '+total.toFixed(2)+' / 100']};
  },
};
