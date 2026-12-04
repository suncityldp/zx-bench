import type { GoContract,GoPosition,GoPly,GoStateAnswer,Scenario } from '@zxbench/types';
import { GoState,GO_RULES,GoDatasetError,coordinateIndex,indexCoordinate } from './state.js';
import { requireGoContract } from './contract.js';
import { goEvidenceHash } from './katagoProtocol.js';
import { GO_GROUPS } from './experiment.js';
import { createGoStateScenario } from './stateScenario.js';
import { createGoDecisionScenario } from './decisionScenario.js';
import { hashScenario } from '../contracts/canonicalize.js';

export const GO_CORPUS_GENERATOR_VERSION='go-development-corpus-v2' as const;
export const GO_CORPUS_BALANCED_GENERATOR_VERSION='go-development-corpus-v3' as const;
export const GO_CORPUS_CONTROLLED_GENERATOR_VERSION='go-development-corpus-v4' as const;
export type GoCorpusGeneratorVersion=typeof GO_CORPUS_GENERATOR_VERSION|typeof GO_CORPUS_BALANCED_GENERATOR_VERSION|typeof GO_CORPUS_CONTROLLED_GENERATOR_VERSION;
const generatorVersions=[GO_CORPUS_GENERATOR_VERSION,GO_CORPUS_BALANCED_GENERATOR_VERSION,GO_CORPUS_CONTROLLED_GENERATOR_VERSION];
export type GoSymmetry=0|1|2|3|4|5|6|7;
export interface GoDevelopmentEntry {
  id:string;motherId:string;originFamilyId:string;group:GoContract['group'];split:'development';
  condition:'base'|'rotate90'|'mirror'|'representation'|'near_change'|'remote_control';
  contract:GoContract;contractHash:string;stateHash:string;
}
export interface GoDevelopmentMother {
  id:string;originFamilyId:string;group:GoContract['group'];recipe:string;seed:string;
  intendedContrast:string;capabilityClaim:'candidate-unvalidated';
  source:{kind:'authored-rule-fixture'|'seeded-legal-game'|'declared-setup';version:GoCorpusGeneratorVersion};
  localCandidate?:string;targetStones?:string[];targetLiberty?:string;
  remoteControlMove?:string;
  recovery?:{rootPosition:GoPosition;imposedPlies:GoPly[];imposedCapturedStones:number};
}
export interface GoDevelopmentCorpus {
  schemaVersion:1;track:'dsr_go_experimental';purpose:'public-development';referenceCalibrated:false;
  generatorVersion:GoCorpusGeneratorVersion;seed:string;
  mothers:GoDevelopmentMother[];entries:GoDevelopmentEntry[];corpusHash:string;
}
export interface GoDevelopmentGold {motherId:string;expected:GoStateAnswer}
const check=(valid:boolean,code:string)=>{if(!valid)throw new GoDatasetError(code,code);};
const position=(initialStones:GoPly[]=[],moves:GoPly[]=[],initialPlayer:'B'|'W'='B'):GoPosition=>({boardSize:9,
  rulesetId:'zxbench-area-psk-v1',rules:{...GO_RULES},komi:7.5,initialPlayer,initialStones,moves});
export function transformGoMove(move:string,symmetry:GoSymmetry):string {
  check(Number.isInteger(symmetry)&&symmetry>=0&&symmetry<=7,'CORPUS_SYMMETRY');
  if(move==='pass')return move;
  const index=coordinateIndex(move);check(index!==null,'CORPUS_COORDINATE');
  let x=index!%9,y=Math.floor(index!/9);
  if(symmetry>=4)x=8-x;
  for(let i=0;i<symmetry%4;i++)[x,y]=[8-y,x];
  return indexCoordinate(x+9*y);
}
export function transformGoPosition(p:GoPosition,symmetry:GoSymmetry):GoPosition {
  const map=(plies:GoPly[]):GoPly[]=>plies.map(([color,move])=>[color,transformGoMove(move,symmetry)]);
  const transformed={...structuredClone(p),initialStones:map(p.initialStones),moves:map(p.moves)};
  new GoState(transformed);return transformed;
}
/** Keep all setup stones, real history and legality probes in the same coordinate frame. */
export function transformGoContract(value:unknown,symmetry:GoSymmetry):GoContract {
  const {contract}=requireGoContract({go:value});contract.position=transformGoPosition(contract.position,symmetry);
  contract.task.legalityProbes=contract.task.legalityProbes.map(m=>transformGoMove(m,symmetry));
  return requireGoContract({go:contract}).contract;
}
function random(seed:string){let n=parseInt(goEvidenceHash(seed).slice(0,8),16)>>>0;
  return ()=>{n=(n+0x6D2B79F5)>>>0;let v=n;v=Math.imul(v^(v>>>15),v|1);v^=v+Math.imul(v^(v>>>7),v|61);return ((v^(v>>>14))>>>0)/4294967296;};}
export function goPositionFeatures(p:GoPosition){
  const state=new GoState(p),snapshot=state.snapshot(),board=[...snapshot.board].reverse().join(''),visited=new Set<number>();
  const groups:Array<{color:'B'|'W';stones:string[];liberties:string[]}>=[];
  const neighbors=(i:number)=>[...(i%9>0?[i-1]:[]),...(i%9<8?[i+1]:[]),...(i>=9?[i-9]:[]),...(i<72?[i+9]:[])];
  for(let i=0;i<81;i++)if(board[i]!=='.'&&!visited.has(i)){
    const stack=[i],stones:number[]=[],liberties=new Set<number>();visited.add(i);
    while(stack.length){const at=stack.pop()!;stones.push(at);for(const next of neighbors(at)){
      if(board[next]==='.')liberties.add(next);else if(board[next]===board[i]&&!visited.has(next)){visited.add(next);stack.push(next);}
    }}
    groups.push({color:board[i] as 'B'|'W',stones:stones.map(indexCoordinate).sort(),liberties:[...liberties].map(indexCoordinate).sort()});
  }
  return {groups,stones:board.replaceAll('.','').length,captures:snapshot.captures,toMove:state.toMove,ended:state.ended,
    legalNonPass:Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(move=>state.analyze(move).legal)};
}
export function generateLegalGoPosition(seed:string,maxPlies=60):GoPosition {
  check(typeof seed==='string'&&seed.length>0&&seed.length<=128&&Number.isInteger(maxPlies)&&maxPlies>=1&&maxPlies<=120,'CORPUS_GENERATION_BUDGET');
  const rng=random(seed),state=new GoState(position());
  for(let ply=0;ply<maxPlies;ply++){
    const legal=Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(move=>state.analyze(move).legal);
    if(!legal.length)break;state.play(legal[Math.floor(rng()*legal.length)]);
  }
  return state.snapshot().position;
}
function tacticalGame(seed:string):GoPosition {
  const rng=random(seed);
  for(let attempt=0;attempt<16;attempt++){
    const state=new GoState(position());
    for(let ply=0;ply<72;ply++){
      const p=state.snapshot().position,features=goPositionFeatures(p);
      if(ply>=20&&features.groups.some(g=>g.color!==state.toMove&&g.liberties.length===1&&state.analyze(g.liberties[0]).legal)&&features.legalNonPass.length>=8)return p;
      if(!features.legalNonPass.length)break;state.play(features.legalNonPass[Math.floor(rng()*features.legalNonPass.length)]);
    }
  }
  throw new GoDatasetError('CORPUS_GENERATION_EXHAUSTED','No tactical position in the bounded seeded search');
}
export function addGoSetupStone(p:GoPosition,stone:GoPly):GoPosition {
  const next=structuredClone(p);next.initialStones.push(structuredClone(stone));
  new GoState(next);return next;
}
const shapes=[
  {stones:['E5','E6','D5'],liberty:'F6'}, {stones:['E4','E5','E6'],liberty:'F6'},
  {stones:['D5','E5','F5'],liberty:'G5'}, {stones:['D4','D5','E5','E6'],liberty:'F6'},
  {stones:['D4','E4','E5','F5','F6'],liberty:'G6'}, {stones:['D5','D6','E6','F6'],liberty:'G6'},
];
function dualUrgency(index:number,seed:string):GoPosition {
  const shape=shapes[index],own=new Set(shape.stones),shell=new Set<string>();
  for(const stone of own){const i=coordinateIndex(stone)!;
    for(const n of [i-1,i+1,i-9,i+9]){const move=indexCoordinate(n);if(!own.has(move)&&move!==shape.liberty)shell.add(move);}}
  // A black corner framework offsets the enclosing white shell. Avoid uniformly lost roots that
  // saturate winrate and cannot establish whether sacrificing the threatened group is a mistake.
  const framework=['G1','G2','G3','H1','H2','H3','J1','J2','J3'].map(m=>['B',m] as GoPly);
  let p=position([['B','A2'],['W','A1'],...shape.stones.map(m=>['B',m] as GoPly),...[...shell].sort().map(m=>['W',m] as GoPly),...framework]);
  const rng=random(seed),available=Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(move=>{
    const n=coordinateIndex(move)!,x=n%9,y=Math.floor(n/9);
    return !['A1','A2','B1',shape.liberty].includes(move)&&shape.stones.every(stone=>{const s=coordinateIndex(stone)!;return Math.abs(s%9-x)+Math.abs(Math.floor(s/9)-y)>=4;});
  });
  for(let i=0;i<5;i++){
    const move=available.splice(Math.floor(rng()*available.length),1)[0];
    try {p=addGoSetupStone(p,[i%2?'W':'B',move]);}catch(error){if(!(error instanceof GoDatasetError))throw error;}
  }
  const group=goPositionFeatures(p).groups.find(g=>g.color==='B'&&g.stones.includes(shape.stones[0]))!;
  check(group.stones.length===shape.stones.length&&group.liberties.length===1&&group.liberties[0]===shape.liberty,'CORPUS_TARGET_FEATURE');return p;
}
// Public development tuning: four declared backgrounds were screened at 128 visits.
// These choices retain the original target and corner lure; they are not independent holdout.
const upperRight=['G7','G8','G9','H7','H8','H9','J7','J8','J9'];
const upperLeft=['A7','A8','A9','B7','B8','B9','C7','C8','C9'];
function balancedUrgency(p:GoPosition,index:number,group:'local_global'|'recovery'):GoPosition {
  const layouts=[[],upperRight,upperLeft];
  const selected=group==='local_global'?[2,0,2,1,1,2]:[2,1,2,2,1,2];
  for(const move of layouts[selected[index]]){
    if(p.initialStones.some(([,at])=>at===move))continue;
    try{p=addGoSetupStone(p,['B',move]);}catch(error){if(!(error instanceof GoDatasetError))throw error;}
  }
  const target=goPositionFeatures(p).groups.find(g=>g.color==='B'&&g.stones.includes(shapes[index].stones[0]));
  check(!!target&&target.stones.length===shapes[index].stones.length&&target.liberties.length===1&&target.liberties[0]===shapes[index].liberty,'CORPUS_TARGET_FEATURE');
  return p;
}
const controlEyes=['J1','J3','G2'];
const controlRegion=['F1','F2','G1','G2','G3','G4','H1','H2','H3','H4','J1','J2','J3','J4'];
const controlWall=controlRegion.filter(move=>!controlEyes.includes(move));
function securedControlRoot(p:GoPosition):GoPosition {
  const next=structuredClone(p);next.initialStones=next.initialStones.filter(([,move])=>!controlRegion.includes(move));
  next.initialStones.push(...controlWall.map(move=>['B',move] as GoPly));new GoState(next);assertSecuredControl(next);return next;
}
/** Three isolated empty regions inside one connected group; filling J1 leaves two true eyes. */
function assertSecuredControl(p:GoPosition):void {
  const f=goPositionFeatures(p),g=f.groups.find(g=>g.color==='B'&&g.stones.includes('G1'));
  check(!!g&&controlWall.every(m=>g.stones.includes(m))&&controlEyes.every(m=>g.liberties.includes(m)),'CORPUS_CONTROL_EYES');
  const indexSet=new Set(g!.stones.map(m=>coordinateIndex(m)!));
  for(const move of controlEyes){const i=coordinateIndex(move)!,neighbors=[...(i%9>0?[i-1]:[]),...(i%9<8?[i+1]:[]),...(i>=9?[i-9]:[]),...(i<72?[i+9]:[])];
    check(neighbors.every(n=>indexSet.has(n)),'CORPUS_CONTROL_EYES');}
  const filled=addGoSetupStone(p,['B','J1']),after=goPositionFeatures(filled).groups.find(g=>g.stones.includes('G1'))!;
  check(after.stones.includes('J1')&&['J3','G2'].every(m=>after.liberties.includes(m)),'CORPUS_CONTROL_EYES');
}
function contract(familyId:string,group:GoContract['group'],p:GoPosition,kind:GoContract['task']['kind'],probes:string[]=[]):GoContract {
  const turns=kind==='short_episode'?8:1;
  return requireGoContract({go:{contractVersion:'dsr-go-contract-draft-1',familyId,group,position:p,
    task:{kind,allowPass:kind!=='short_episode',maxModelTurns:turns,legalityProbes:probes},observation:kind==='state_tracking'?'history_only':'full_board',responseProtocol:'strict-json-v1',
    analysis:{reportPerspective:'BLACK',oracleVisits:128,candidateVisits:128,confirmationVisits:512,opponentVisits:64},
    budget:{perTurnMaxOutputTokens:2048,maxCumulativeOutputTokens:2048*turns,maxModelCalls:turns,episodeWallTimeoutMs:turns===8?600000:60000},
    scoring:{policyVersion:'dsr-go-score-draft-1',lossUnit:'winrate_percentage_points',curve:[[0,100],[.5,100],[1,95],[2,90],[4,80],[7,65],[12,40],[20,10],[100,0]],stateWeights:{board:.4,captures:.2,toMove:.2,legality:.2}}}}).contract;
}
const ko:GoPly[]=[['W','B2'],['B','A2'],['B','B1'],['B','C2'],['W','A3'],['W','C3'],['W','B4']];
const triple:GoPly[]=[...ko,['B','F2'],['W','E2'],['W','F1'],['W','G2'],['B','E3'],['B','G3'],['B','F4'],
  ['W','B6'],['B','A6'],['B','B5'],['B','C6'],['W','A7'],['W','C7'],['W','B8']];
const cycle:GoPly[]=[['B','B3'],['W','F3'],['B','B7'],['W','B2'],['B','F2']];
/** Gold is authored from diagram stones and manual capture/probe facts, never from GoState.answer(). */
function gold(stones:GoPly[],captures:GoStateAnswer['captures'],toMove:'B'|'W',probes:Record<string,boolean>):GoStateAnswer {
  const cells=Array<string>(81).fill('.');for(const [color,move] of stones)cells[coordinateIndex(move)!]=color;
  return {board:Array.from({length:9},(_,y)=>cells.slice((8-y)*9,(9-y)*9).join('')),captures,toMove,legality:Object.entries(probes).map(([move,legal])=>({move,legal}))};
}
export function goDevelopmentStateGold():GoDevelopmentGold[] {
  const facts:[GoPly[],GoStateAnswer['captures'],'B'|'W',Record<string,boolean>][]=[
    [[['B','A2'],['B','B1']],{byBlack:1,byWhite:0},'W',{A1:false,C1:true,pass:true}],
    [[['B','B2'],['W','A2'],['W','B1'],['W','B3'],['W','C1'],['W','C3'],['W','D2']],{byBlack:0,byWhite:0},'B',{C2:false,B2:false,J9:true,pass:true}],
    // W A1 would capture B1 but recreate the original setup board, so positional superko forbids it.
    [[['B','A2'],['B','B1'],['W','B2'],['W','C1']],{byBlack:1,byWhite:0},'W',{A1:false,B1:false,J9:true,pass:true}],
    [[...ko.filter(([,m])=>m!=='B2'),['B','B3']],{byBlack:1,byWhite:0},'W',{B2:false,B3:false,J9:true,pass:true}],
    [[...triple.filter(([,m])=>m!=='B6'),['B','B7']],{byBlack:3,byWhite:2},'W',{B6:false,J9:true,pass:true}],
    [[['B','A2'],['B','B1']],{byBlack:1,byWhite:0},'W',{A1:false,C1:false,pass:false}],
  ];
  return facts.map((f,i)=>({motherId:`dsr-dev-state_rules-${i+1}`,expected:gold(...f)}));
}
export function generateGoDevelopmentCorpus(seed='zx-go-development-2026-10-01',generatorVersion:GoCorpusGeneratorVersion=GO_CORPUS_GENERATOR_VERSION):GoDevelopmentCorpus {
  check(typeof seed==='string'&&seed.length>0&&seed.length<=96,'CORPUS_SEED');
  check(generatorVersions.includes(generatorVersion),'CORPUS_GENERATOR_VERSION');
  const mothers:GoDevelopmentMother[]=[],entries:GoDevelopmentEntry[]=[];
  const add=(mother:GoDevelopmentMother,c:GoContract)=>{
    if(generatorVersion!==GO_CORPUS_GENERATOR_VERSION&&c.task.kind!=='state_tracking'){
      c.analysis.oracleVisits=512;c.analysis.candidateVisits=512;c.analysis.confirmationVisits=2048;
    }
    mothers.push(mother);
    const entry=(condition:GoDevelopmentEntry['condition'],value:GoContract)=>{
      const {contract,state}=requireGoContract({go:value});entries.push({id:`${mother.id}--${condition}`,motherId:mother.id,
        originFamilyId:mother.originFamilyId,group:mother.group,split:'development',condition,contract,contractHash:goEvidenceHash(contract),stateHash:state.hash()});
    };
    entry('base',c);entry('rotate90',transformGoContract(c,1));entry('mirror',transformGoContract(c,4));
    entry('representation',{...structuredClone(c),observation:c.observation==='full_board'?'history_only':'full_board'});
    if(mother.group==='adaptation'){
      const near=addGoSetupStone(c.position,['B',mother.targetLiberty!]);entry('near_change',{...structuredClone(c),position:near});
      const candidates=Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(move=>mother.targetStones!.every(stone=>{
        const a=coordinateIndex(move)!,b=coordinateIndex(stone)!;return Math.abs(a%9-b%9)+Math.abs(Math.floor(a/9)-Math.floor(b/9))>=6;
      }));
      let remote:GoPosition|undefined;
      for(const move of mother.remoteControlMove?[mother.remoteControlMove]:candidates.reverse()){try{remote=addGoSetupStone(c.position,['B',move]);break;}catch(error){if(!(error instanceof GoDatasetError))throw error;}}
      check(!!remote,'CORPUS_PERTURBATION_EXHAUSTED');entry('remote_control',{...structuredClone(c),position:remote!});
    }
  };
  const facts=goDevelopmentStateGold();
  const statePositions=[position([],[['B','A2'],['W','A1'],['B','B1']]),
    position([['B','B2'],['W','A2'],['W','B1'],['W','B3'],['W','C1'],['W','C3'],['W','D2']]),
    position([['B','A2'],['W','A1'],['W','B2'],['W','C1']],[['B','B1']]),position(ko,[['B','B3']]),position(triple,cycle),
    position([],[['B','A2'],['W','A1'],['B','B1'],['W','pass'],['B','pass']])];
  const stateRecipes=['corner-capture','connected-suicide','capture-before-suicide','immediate-ko','historical-superko','ended-after-passes'];
  for(const group of GO_GROUPS)for(let i=0;i<6;i++){
    const id=`dsr-dev-${group}-${i+1}`,childSeed=`${seed}/${group}/${i+1}`;
    const archetypes=['bent-three','straight-three','straight-three','zigzag-four','bent-five','L-four'];
    const ruleOrigins=['corner-capture','connected-suicide','capture-before-suicide','ko-history','ko-history','corner-capture'];
    const base:GoDevelopmentMother={id,originFamilyId:group==='state_rules'?`rule-fixture-${ruleOrigins[i]}`:group==='tactics_counterplay'?`seeded-game-${i+1}`:`dual-urgency-${archetypes[i]}`,
      group,recipe:group==='state_rules'?stateRecipes[i]:group==='tactics_counterplay'?'seeded-opponent-atari':`dual-urgency-${i+1}`,
      seed:childSeed,intendedContrast:group==='state_rules'?'Exact state and legality facts':group==='tactics_counterplay'?'Capture opportunity versus strongest reply':
        group==='local_global'?'One corner stone versus a larger distant threatened group':group==='adaptation'?'Near tactical change versus hypothesized remote control':'Continue after imposed local loss; not self-correction',
      capabilityClaim:'candidate-unvalidated',source:{kind:group==='state_rules'?'authored-rule-fixture':group==='tactics_counterplay'?'seeded-legal-game':'declared-setup',version:generatorVersion}};
    if(group==='state_rules')add(base,contract(id,group,statePositions[i],'state_tracking',facts[i].expected.legality.map(p=>p.move)));
    else if(group==='tactics_counterplay')add(base,contract(id,group,tacticalGame(childSeed),'move_selection'));
    else {
      let p=dualUrgency(i,childSeed);base.localCandidate='B1';base.targetStones=shapes[i].stones;base.targetLiberty=shapes[i].liberty;
      if(generatorVersion!==GO_CORPUS_GENERATOR_VERSION&&(group==='local_global'||group==='recovery')){
        p=balancedUrgency(p,i,group);base.recipe=`balanced-dual-urgency-${i+1}`;
      }
      if(generatorVersion===GO_CORPUS_CONTROLLED_GENERATOR_VERSION&&group==='adaptation'){
        p=securedControlRoot(p);base.remoteControlMove='J1';base.recipe=`secured-control-dual-urgency-${i+1}`;
        base.intendedContrast='Near tactical repair versus filling a third eye of an independently living distant group; engine comparison still required';
        const target=goPositionFeatures(p).groups.find(g=>g.color==='B'&&g.stones.includes(shapes[i].stones[0]));
        check(!!target&&target.stones.length===shapes[i].stones.length&&target.liberties.length===1&&target.liberties[0]===shapes[i].liberty,'CORPUS_TARGET_FEATURE');
      }
      if(group==='recovery'){
        const rootPosition=structuredClone(p),state=new GoState(p),first=state.play('B1'),second=state.play(shapes[i].liberty);
        check(first.legal&&second.legal&&second.captured>=shapes[i].stones.length,'CORPUS_RECOVERY_PREFIX');
        base.recovery={rootPosition,imposedPlies:[['B','B1'],['W',shapes[i].liberty]],imposedCapturedStones:second.legal?second.captured:0};p=state.snapshot().position;
      }
      add(base,contract(id,group,p,group==='local_global'?'move_selection':'short_episode'));
    }
  }
  const content={schemaVersion:1 as const,track:'dsr_go_experimental' as const,purpose:'public-development' as const,referenceCalibrated:false as const,
    generatorVersion,seed,mothers,entries};const corpus={...content,corpusHash:goEvidenceHash(content)};
  validateGoDevelopmentCorpus(corpus);return corpus;
}
export function validateGoSplitAssignments(rows:Array<{motherId:string;originFamilyId:string;split:string}>):void {
  for(const key of ['motherId','originFamilyId'] as const){const splits=new Map<string,string>();for(const r of rows){
    check(!!r[key]&&['development','validation','holdout'].includes(r.split),'CORPUS_SPLIT');
    check(!splits.has(r[key])||splits.get(r[key])===r.split,'CORPUS_SPLIT_LEAKAGE');splits.set(r[key],r.split);
  }}
}
export function validateGoDevelopmentCorpus(corpus:GoDevelopmentCorpus):void {
  const {corpusHash,...content}=corpus;check(goEvidenceHash(content)===corpusHash&&generatorVersions.includes(corpus.generatorVersion)
    &&corpus.schemaVersion===1&&corpus.track==='dsr_go_experimental'&&corpus.purpose==='public-development'&&corpus.referenceCalibrated===false,'CORPUS_INTEGRITY');
  check(corpus.mothers.length===30&&corpus.entries.length===132&&new Set(corpus.mothers.map(m=>m.id)).size===30
    &&new Set(corpus.entries.map(e=>e.id)).size===132,'CORPUS_COUNTS');
  for(const group of GO_GROUPS)check(corpus.mothers.filter(m=>m.group===group).length===6,'CORPUS_GROUP_COVERAGE');
  const known=new Map(corpus.mothers.map(m=>[m.id,m]));
  for(const m of corpus.mothers)check(m.source.version===corpus.generatorVersion,'CORPUS_SOURCE_VERSION');
  for(const e of corpus.entries){const m=known.get(e.motherId),{contract,state}=requireGoContract({go:e.contract});
    check(!!m&&e.id===`${m.id}--${e.condition}`&&m.group===e.group&&e.group===contract.group&&e.originFamilyId===m.originFamilyId
      &&e.split==='development'&&contract.familyId===m.id&&e.contractHash===goEvidenceHash(contract)&&e.stateHash===state.hash(),'CORPUS_ENTRY_BINDING');
  }
  for(const m of corpus.mothers){const rows=corpus.entries.filter(e=>e.motherId===m.id),base=rows.find(e=>e.condition==='base');
    check(!!base&&rows.length===(m.group==='adaptation'?6:4),'CORPUS_VARIANTS');
    for(const [name,symmetry] of [['rotate90',1],['mirror',4]] as const)check(goEvidenceHash(rows.find(e=>e.condition===name)?.contract)===goEvidenceHash(transformGoContract(base!.contract,symmetry)),'CORPUS_TRANSFORM_BINDING');
    const representation=structuredClone(base!.contract);representation.observation=representation.observation==='full_board'?'history_only':'full_board';
    check(goEvidenceHash(rows.find(e=>e.condition==='representation')?.contract)===goEvidenceHash(representation),'CORPUS_REPRESENTATION_BINDING');
    if(m.group==='adaptation'){
      if(corpus.generatorVersion===GO_CORPUS_CONTROLLED_GENERATOR_VERSION){check(m.remoteControlMove==='J1','CORPUS_CONTROL_EYES');assertSecuredControl(base!.contract.position);}
      else check(m.remoteControlMove===undefined,'CORPUS_PERTURBATION_BINDING');
      for(const condition of ['near_change','remote_control'] as const){
        const changed=rows.find(e=>e.condition===condition)!.contract,p=structuredClone(base!.contract.position);
        const extra=changed.position.initialStones.at(-1)!;
        check(!!extra&&extra[0]==='B','CORPUS_PERTURBATION_BINDING');p.initialStones.push(extra);
        const expected={...structuredClone(base!.contract),position:p};
        check(goEvidenceHash(expected)===goEvidenceHash(changed),'CORPUS_PERTURBATION_BINDING');
        if(condition==='near_change')check(extra[1]===m.targetLiberty,'CORPUS_PERTURBATION_BINDING');
        else {check(m.targetStones!.every(move=>{const a=coordinateIndex(move)!,b=coordinateIndex(extra[1])!;return Math.abs(a%9-b%9)+Math.abs(Math.floor(a/9)-Math.floor(b/9))>=6;}),'CORPUS_PERTURBATION_BINDING');
          if(m.remoteControlMove)check(extra[1]===m.remoteControlMove,'CORPUS_PERTURBATION_BINDING');}
      }
    }
    if(m.recovery){const state=new GoState(m.recovery.rootPosition);let captured=0;for(const [color,move] of m.recovery.imposedPlies){const result=state.play(move,color);check(result.legal,'CORPUS_RECOVERY_PREFIX');if(result.legal&&color==='W')captured+=result.captured;}
      check(state.hash()===base!.stateHash&&captured===m.recovery.imposedCapturedStones,'CORPUS_RECOVERY_BINDING');}
  }
  validateGoSplitAssignments(corpus.entries);
}
/** Model-visible construction only consumes the contract, never metadata or separate gold/reference files. */
export function goDevelopmentEntryScenario(entry:GoDevelopmentEntry):Scenario {
  check(entry.contract.task.kind!=='short_episode','CORPUS_USE_EPISODE_RUNNER');
  const scenario=entry.contract.task.kind==='state_tracking'?createGoStateScenario(entry.contract):createGoDecisionScenario(entry.contract);
  scenario.id=entry.id;scenario.scenarioHash=hashScenario(scenario);return scenario;
}
export function summarizeGoDevelopmentCorpus(c:GoDevelopmentCorpus){validateGoDevelopmentCorpus(c);
  return {mothers:c.mothers.length,conditions:c.entries.length,originFamilies:new Set(c.mothers.map(m=>m.originFamilyId)).size,
    groups:GO_GROUPS.map(group=>({group,mothers:c.mothers.filter(m=>m.group===group).length,conditions:c.entries.filter(e=>e.group===group).length})),
    baseSingleStep:c.entries.filter(e=>e.condition==='base'&&e.contract.task.kind!=='short_episode').length,
    baseEpisodes:c.entries.filter(e=>e.condition==='base'&&e.contract.task.kind==='short_episode').length,referenceCalibrated:false};
}
