import fs from 'node:fs';

type Axis='state'|'planning'|'opposition'|'goal'|'repair'|'transfer';
type Arm={axis:Axis;mother:string;arm:string;tier:string;id:string;hash:string;frontier?:boolean;decisionStage?:number;decisionKeys?:string[];targetModes?:Record<string,'keep'|'switch'>;lossUnit?:'points'|'areaPoints';policyFirstMoves?:string[];queries?:string[];metric?:'go_planning'|'go_prediction';compact?:boolean;gold?:Record<string,number|string[]>};
interface Row {scenarioId:string;scenarioHash?:string;modelOutput:string;totalScore:number;formatParseSuccess:boolean;
  evidence?:string[];measurement?:{measured?:boolean};environmentError?:boolean;axisScores?:Record<string,number>}
const names:Record<Axis,string>={state:'状态跟踪',planning:'多步规划与延迟收益',opposition:'对抗性推理',goal:'目标权衡与决策',repair:'发现错误与修正计划',transfer:'抽象与迁移'};
const rules:Record<Axis,string>={
  state:'历史重建成绩；同局面快照读盘作为对照。每个查询点分别核对棋子和合法性。',
  planning:'仅统计三手和五手收益不同的候选，按五手收益预测正确率计分。',
  opposition:'仅统计对手选择会改变收益的分支，按最强应手识别率计分。',
  goal:'同一棋盘切换目标，两个条件取低分。最佳首手和保证收益各占一半，首手错误计零。',
  repair:'先审查有误的提案，再自主复查；复查未满分时给定线索。维度分取复查与最终交付平均，未完成流程计零。',
  transfer:'原局、等价旋转和改变最佳首手的单子变式分别作答，三者取低分。只衡量围棋内迁移。',
};
function answer(raw:string){
  const s=raw.trim(), match=/^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(s);
  try{return JSON.parse(match?.[1]??s);}catch(e){if(e instanceof SyntaxError)return null;throw e;}
}
function delivered(a:Arm,r:Row) {
  if(!r.formatParseSuccess)return false;
  if(a.decisionStage!==undefined)return r.axisScores?.go_decisions_complete===1;
  if(a.frontier)return r.axisScores?.go_frontier_complete===1;
  if(a.metric)return typeof r.axisScores?.[a.metric]==='number';
  const parsed=answer(r.modelOutput);
  if(a.gold){
    const row=a.compact?parsed:parsed?.results?.[0];
    return !!row && (a.compact || row.id===a.mother) && Object.entries(a.gold).every(([move,gold])=>
      Array.isArray(gold)?typeof (a.compact?row.replies?.[move]:row.lines?.[move]?.[0])==='string':Number.isFinite(row.values?.[move]));
  }
  if(a.queries)return a.queries.every(k=>['.','B','W'].includes(parsed?.cells?.[k])&&typeof parsed?.legal?.[k]==='boolean');
  const decision=(v:Record<string,unknown>|null)=>typeof v?.move==='string'&&Number.isInteger(v.value);
  if(a.axis==='goal'||a.axis==='transfer')return decision(parsed);
  if(a.axis==='repair')return r.axisScores?.go_repair_complete===100 && Array.isArray(parsed?.turns) && parsed.turns.every((t:{content:string})=>{
    const v=answer(t.content);
    return decision(v)&&Number.isInteger(v.draftValue);
  });
  return true;
}
type RevisionTables=Record<string,Record<string,Record<string,number>>>;
type BranchBands=Record<string,Record<string,Record<string,'full'|'partial'|'material'|'uncertain'>>>;
function decisionObject(text:string|undefined|null){
  const objects=text?.match(/\{[^{}]*\}/g);
  return objects?.length===1?answer(objects[0]):null;
}
export function sixProfile(design:{blueprint:Arm[];rules?:Partial<Record<Axis,string>>;oppositionStoneLoss?:boolean;revisionTables?:RevisionTables;planningBands?:BranchBands},rows:Row[]) {
  const byId=new Map(rows.map(r=>[r.scenarioId,r]));
  return (Object.keys(names) as Axis[]).map(axis=>{
    const selected=design.blueprint.filter(a=>a.axis===axis);
    const mothers=[...new Set(selected.map(a=>a.mother))].map(id=>{
      const conditions=selected.filter(a=>a.mother===id).map(a=>{
        const r=byId.get(a.id);
        const measured=!!r && r.scenarioHash===a.hash && !r.environmentError && r.measurement?.measured!==false;
        let points=measured?r.totalScore:null;
        const stage=a.decisionStage;
        let submission=measured?r.modelOutput:null;
        let branchLosses:{key:string;loss:number|null;hit?:boolean;mode?:'keep'|'switch'}[]|undefined;
        const uncertain=!!r && r.scenarioHash===a.hash && !r.environmentError && stage!==undefined && r.axisScores?.[`go_stage_${stage}_uncertain`]===1;
        const areaEvidence=stage!==undefined && a.lossUnit==='areaPoints' && (measured || uncertain)
          ? r.evidence?.filter(line=>line.startsWith(`条件 ${stage+1} · `) && line.includes('KataGo ')) : undefined;
        if(stage!==undefined){
          points=measured&&r.axisScores?.go_decisions_complete===1
            ?r.axisScores['go_stage_'+stage+'_score']??null:null;
          const turn=measured||uncertain?answer(r.modelOutput)?.turns?.[stage]:undefined;
          submission=measured||turn?.finished===true?turn?.content??null:null;
          branchLosses=(a.decisionKeys??[]).flatMap(key=>{
            const prefix='go_stage_'+stage+'_'+key;
            const loss=measured?r.axisScores?.[prefix+'_loss']:undefined;
            const hit=r?.axisScores?.[prefix+'_hit'];
            const mode=a.targetModes?.[key];
            return typeof loss==='number'?[{key,loss:loss as number|null,mode,hit:hit===undefined?undefined:hit===1}]:
              measured&&r.axisScores?.[prefix+'_outside']===1?[{key,loss:null,mode,hit:false}]:[];
          });
        }
        if(a.metric)points=measured?r.axisScores?.[a.metric]??null:null;
        let hits:number|null=null;
        if(a.gold&&measured){
          const parsed=r.formatParseSuccess?answer(r.modelOutput):null;
          const row=a.compact?parsed:parsed?.results?.[0];
          hits=Object.entries(a.gold).filter(([move,expected])=>{
            if(!row || (!a.compact && row.id!==id))return false;
            if(!Array.isArray(expected))return row.values?.[move]===expected;
            const reply=a.compact?row.replies?.[move]:Array.isArray(row.lines?.[move])?row.lines[move][0]:null;
            return expected.includes(reply);
          }).length;
          points=100*hits/Object.keys(a.gold).length;
        }
        const loss=a.metric&&measured?r.axisScores?.[a.metric.replace('go_','loss_')]??null:null;
        const decisions=a.frontier&&measured?(['first','review','feedback'] as const).flatMap(phase=>
          (a.policyFirstMoves?.map((_,i)=>i)??[0,1]).flatMap(index=>{
            const key='go_decision_'+phase+'_'+index;
            const gap=r.axisScores?.[key+'_loss'],outside=r.axisScores?.[key+'_outside']===1;
            return gap===undefined&&!outside?[]:[{phase,index,attack:a.policyFirstMoves?.[index],gap:gap??null,outside}];
          })):undefined;
        const areaLoss=a.lossUnit==='points'&&measured?[96,256].flatMap(visits=>{
          const delta=r.axisScores?.['go_area_loss_'+visits];
          return delta===undefined?[]:[{visits,delta}];
        }):undefined;
        const stateJudgment=a.frontier&&measured?r.axisScores?.go_state_judgment:undefined;
        const stateCounts=axis==='state'&&measured&&stage!==undefined&&delivered(a,r)
          ?(a.decisionKeys??[]).flatMap(key=>{
            const prefix=`go_stage_${stage}_${key}`;
            const missed=r.axisScores?.[prefix+'_missed'], extra=r.axisScores?.[prefix+'_extra'];
            return missed!==undefined&&extra!==undefined?[{key,missed,extra}]:[];
          }):[];
        const bands=uncertain?design.planningBands?.[a.mother]:undefined;
        const moves=bands?decisionObject(submission):null;
        const openBranches=bands&&moves?Object.entries(bands).flatMap(([reply,table])=>{
          if(typeof moves[reply]!=='string')return [];
          const move=moves[reply].trim().toUpperCase();
          if(!/^(?:[A-HJ][1-9]|PASS)$/.test(move))return [];
          const band=table[move==='PASS'?'pass':move]??'illegal';
          return [{reply,move,band,points:band==='uncertain'?null:band==='full'?100:band==='partial'?50:0}];
        }):[];
        const range=openBranches.length&&openBranches.length===Object.keys(bands!).length?{
          min:openBranches.reduce((n,b)=>n+(b.points??0),0)/openBranches.length,
          max:openBranches.reduce((n,b)=>n+(b.points??100),0)/openBranches.length}:undefined;
        return {arm:a.arm,submission,uncertain,areaEvidence,branchLosses,openBranches,range,decisions,stateJudgment,stateCounts,areaLoss,lossUnit:a.lossUnit,loss,id:a.id,scenarioHash:a.hash,format:measured?delivered(a,r):null,points,hits,targets:a.gold?Object.keys(a.gold).length:null,steps:axis==='repair'&&stage===undefined&&measured?r.axisScores:null};
      });
      const complete=conditions.every(c=>c.points!==null);
      const history=axis==='state'?conditions.find(c=>c.arm==='history'):undefined;
      const useStageMean=selected.some(a=>a.mother===id&&a.decisionStage!==undefined);
      const points=!complete?null:useStageMean?conditions.reduce((sum,c)=>sum+c.points!,0)/conditions.length:
        history?history.points:Math.min(...conditions.map(c=>c.points!));
      return {id,tier:selected.find(a=>a.mother===id)!.tier,points,conditions};
    });
    const measured=mothers.filter(m=>m.points!==null);
    const average=measured.length?measured.reduce((n,m)=>n+m.points!,0)/measured.length:null;
    const fieldRepair=axis==='repair'?design.blueprint.filter(a=>a.metric==='go_planning').map(a=>{
      const r=byId.get(a.id);
      const complete=!!r && r.scenarioHash===a.hash && !r.environmentError && r.measurement?.measured!==false && r.axisScores?.go_full_evidence===1;
      return {id:a.id,complete,points:complete?r.axisScores?.go_correction??null:null};
    }):[];
    let oppositionLoss:{mean:number;count:number}|undefined;
    if(axis==='opposition'&&design.oppositionStoneLoss){
      const perMother=measured.flatMap(m=>{
        const branches=m.conditions.flatMap(c=>c.branchLosses??[]);
        if(!branches.length||branches.some(b=>b.loss===null))return [];
        return [branches.reduce((n,b)=>n+b.loss!,0)/branches.length];
      });
      if(perMother.length)oppositionLoss={mean:perMother.reduce((a,b)=>a+b,0)/perMother.length,count:perMother.length};
    }
    const revisionOutcomes=axis==='repair'?measured.flatMap(m=>{
      const tables=design.revisionTables?.[m.id];
      const first=m.conditions.find(c=>c.arm==='first');
      const revised=m.conditions.find(c=>c.arm==='fact-update');
      if(!tables||!first?.format||!revised?.format)return [];
      const initial=decisionObject(first.submission)?.move;
      if(typeof initial!=='string')return [];
      const point=initial.trim().toUpperCase();
      return (revised.branchLosses??[]).flatMap(b=>{
        const values=tables[b.key];
        if(!values)return [];
        return [{needed:values[point]!==Math.max(...Object.values(values)),correct:b.loss===0}];
      });
    }):[];
    return {fieldRepair,oppositionLoss,revisionOutcomes,axis,name:names[axis],rule:design.rules?.[axis]??rules[axis],score:measured.length===mothers.length?average:null,observed:average,measured:measured.length,planned:mothers.length,mothers};
  });
}
const file=new URL('../../../../data/pilots/dsr-go-v1/iter17-v1/six-design.json',import.meta.url);
export function sixRunProfile(hash:string|undefined,rows:Row[]){
  const design=JSON.parse(fs.readFileSync(file,'utf8'));
  if(hash===design.packHash)return sixProfile(design,rows);
  for(const version of ['v197','v195','v194']){
    const previous=new URL('./six-design-'+version+'.json',file);
    if(!fs.existsSync(previous))continue;
    const original=JSON.parse(fs.readFileSync(previous,'utf8'));
    if(hash===original.packHash)return sixProfile(original,rows);
  }
  return null;
}
