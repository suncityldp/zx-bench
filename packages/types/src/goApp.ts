import type { GoContract,GoPosition } from './go.js';
export type GoAppMode='legal_first'|'greedy_capture'|'seeded_legal'|'reference_control'|'saved_outputs'|'local_model';
export interface GoSequenceContract {
  version:'go-strategic-sequence-v1';kind:'variation_prediction'|'threat_identification';plannedMove?:string;
  goal:{version:'go-finite-goal-v1';go:GoContract;objective:{metric:'capture_original'|'preserve_original';actor:'B'|'W';targets:string[];horizonPlies:3};proofBudget:{maxNodes:number}};
}
export interface GoPlanRepairContract {
  version:'go-plan-repair-v1';goal:GoSequenceContract['goal'];priorPlan:{moves:[string,string,string]};
  realizedReply:string;observation:'delta_history'|'full_board';
}
export interface GoRepairDiagnostics {
  stateTracking:{score:number;boardErrors:number;playerCorrect:boolean;capturesCorrect:boolean};
  planAssessment:{score:number;expected:'retain'|'repair';claimed:'retain'|'repair'|null};
  continuationQuality:{score:number|null;loss:number|null;legal:boolean;discriminates:boolean};
  repairGain:{score:number|null;reason:string;staleLegal:boolean;staleLoss:number|null};
  constraintRepair:{score:number|null;reason:string};
}
export interface GoAppTask {
  id:string;motherId:string;sourceFamilyId:string;condition:string;group:GoContract['group'];kind:'state_tracking'|'move_selection'|'short_episode'|'finite_goal'|'variation_prediction'|'threat_identification'|'plan_repair';
  eligible:boolean;reason:string|null;contractHash:string;contract:GoContract;board:string[];
  objective?:{metric:'capture_original'|'preserve_original';actor:'B'|'W';targets:string[];horizonPlies:1|3};
  budgetSourceTaskId?:string;budgetSourceContractHash?:string;
  sequence?:GoSequenceContract;
  repair?:GoPlanRepairContract;
  scoringSource:'exact_rules'|'finite_goal_proof'|'finite_sequence_proof'|'finite_repair_proof'|'engine_estimate';
}
export interface GoAppModel {id:string;name:string;displayName:string;modelType?:string;automaticAvailable:boolean;reason:string|null}
export interface GoAppCatalog {schemaVersion:1;track:'dsr_go_experimental';formalRankingReady:false;catalogHash:string;
  defaultTaskIds:string[];tasks:GoAppTask[];models:GoAppModel[];engine:{available:boolean;identityHash:string|null};
  coverage:{originalMothers:30;eligibleOriginal:17;quarantinedOriginal:13;finiteMothers:4;finiteFamilies:1;sequenceMothers?:number;sequenceDevelopmentMothers?:number;sequenceHoldoutMothers?:number;repairMothers?:number;renewalMothers?:number;renewalDevelopmentMothers?:number;renewalValidationMothers?:number;renewalConditions?:number};}
export interface GoAppRunRequest {taskIds:string[];mode:GoAppMode;modelId?:string;sourceLabel?:string;savedOutputs?:Record<string,string|string[]>;wallTimeoutMs:number;maxCandidateCalls:number;catalogHash:string}
export interface GoAppTaskResult {id:string;status:'measured'|'unmeasured'|'paused';score:number|null;reason:string;reportHash:string;
  board:string[];position:GoPosition;rawOutputs:string[];candidateModelCalls:number;engineCalls:number;elapsedMs:number;scoringSource:GoAppTask['scoringSource'];
  sequenceDiagnostics?:{plies:Array<{ply:number;player:'B'|'W';move:string;loss:number;discriminates:boolean;score:number|null}>;stateCorrect:boolean;actualRemovedTargets:string[]};
  repairDiagnostics?:GoRepairDiagnostics;}
export interface GoAppRun {
  schemaVersion:1;id:string;track:'dsr_go_experimental';formalRankingReady:false;createdAt:string;updatedAt:string;
  status:'pending'|'running'|'paused'|'completed'|'cancelled'|'interrupted';mode:GoAppMode;modelName:string|null;catalogHash:string;
  taskIds:string[];results:GoAppTaskResult[];currentTaskId:string|null;lastCode:string|null;
  budget:{maxCandidateCalls:number;wallTimeoutMs:number;cashCeilingCNY:0};
  metrics:{candidateModelCalls:number;engineCalls:number;engineRequests:number;elapsedMs:number};
  summary:{planned:number;measured:number;unmeasured:number;pending:number;meanScore:number|null;motherCount:number;familyCount:number};
}
