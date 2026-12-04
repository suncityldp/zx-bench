import type { GoContract,GoColor,GoPly } from '@zxbench/types';
import type { GoFiniteGoalContract } from './finiteGoal.js';
import { coordinateIndex,indexCoordinate } from './state.js';
export type GoFiniteSourceKind='capture'|'preserve'|'global'|'recovery';
/** Hand-authored objective fixtures. Related atari motifs are one source family, not independent samples. */
export function authoredGoFiniteGoal(kind:GoFiniteSourceKind):GoFiniteGoalContract {
  const capture=kind==='capture'||kind==='global',own:GoColor=capture?'W':'B',other:GoColor=capture?'B':'W',targets=['E4','E5','E6'];
  const initialStones:GoPly[]=[...targets.map(m=>[own,m] as GoPly),...['D4','D5','D6','E3','E7','F4','F5'].map(m=>[other,m] as GoPly)];
  if(kind==='global'||kind==='recovery'){initialStones.push([own,'A1'],[other,'A2']);targets.push('A1');}
  if(kind==='recovery')initialStones.push(['B','J9'],['W','J8']);
  const go:GoContract={contractVersion:'dsr-go-contract-draft-1',familyId:`finite-${kind}`,
    group:kind==='global'?'local_global':kind==='recovery'?'recovery':'tactics_counterplay',
    position:{boardSize:9,rulesetId:'zxbench-area-psk-v1',rules:{ko:'POSITIONAL',scoring:'AREA',tax:'NONE',suicide:false,hasButton:false,whiteHandicapBonus:'0',friendlyPassOk:true},
      komi:7.5,initialPlayer:'B',initialStones,moves:kind==='recovery'?[['B','A5'],['W','H9']]:[]},
    task:{kind:'move_selection',allowPass:false,maxModelTurns:1,legalityProbes:[]},observation:'full_board',responseProtocol:'strict-json-v1',
    analysis:{reportPerspective:'BLACK',oracleVisits:512,candidateVisits:512,confirmationVisits:2048,opponentVisits:128},
    budget:{perTurnMaxOutputTokens:1024,maxCumulativeOutputTokens:1024,maxModelCalls:1,episodeWallTimeoutMs:60000},
    scoring:{policyVersion:'dsr-go-score-draft-1',lossUnit:'winrate_percentage_points',curve:[[0,100],[.5,100],[1,95],[2,90],[4,80],[7,65],[12,40],[20,10],[100,0]],
      stateWeights:{board:.4,captures:.2,toMove:.2,legality:.2}}};
  return {version:'go-finite-goal-v1',go,objective:{metric:capture?'capture_original':'preserve_original',actor:'B',targets,horizonPlies:capture?1:3},proofBudget:{maxNodes:100000}};
}
export function transformGoFiniteGoal(value:GoFiniteGoalContract,condition:'base'|'history_only'|'rotate90'|'color_swap'){
  const c=structuredClone(value),move=(m:string)=>{if(condition!=='rotate90')return m;const i=coordinateIndex(m)!;return indexCoordinate((i%9)*9+(8-Math.floor(i/9)));},
    color=(v:GoColor):GoColor=>condition==='color_swap'?(v==='B'?'W':'B'):v;
  c.go.position.initialStones=c.go.position.initialStones.map(([v,m])=>[color(v),move(m)]);
  c.go.position.moves=c.go.position.moves.map(([v,m])=>[color(v),move(m)]);
  c.go.position.initialPlayer=color(c.go.position.initialPlayer);c.objective.actor=color(c.objective.actor);c.objective.targets=c.objective.targets.map(move);
  if(condition==='history_only')c.go.observation='history_only';
  return {contract:c,expectedBest:move('F6'),expectedAlternative:move('B1')};
}
