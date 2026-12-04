/** Experimental Go contracts. No engine estimate is an exact rules fact. */
export type GoColor = 'B' | 'W';
export type GoMove = string;
export type GoPly = [GoColor, GoMove];
export interface GoRules {
  ko: 'POSITIONAL'; scoring: 'AREA'; tax: 'NONE'; suicide: false;
  hasButton: false; whiteHandicapBonus: '0'; friendlyPassOk: true;
}
export interface GoPosition {
  boardSize: 9; rulesetId: 'zxbench-area-psk-v1'; rules: GoRules; komi: 7.5;
  initialPlayer: GoColor; initialStones: GoPly[]; moves: GoPly[];
}
export interface GoContract {
  contractVersion: 'dsr-go-contract-draft-1'; familyId: string;
  group: 'state_rules' | 'tactics_counterplay' | 'local_global' | 'adaptation' | 'recovery';
  position: GoPosition;
  task: { kind: 'state_tracking' | 'move_selection' | 'short_episode'; allowPass: boolean;
    maxModelTurns: number; legalityProbes: GoMove[] };
  observation: 'full_board' | 'history_only'; responseProtocol: 'strict-json-v1';
  analysis: { reportPerspective: 'BLACK'; oracleVisits: number; candidateVisits: number;
    confirmationVisits: number; opponentVisits: number };
  budget: { perTurnMaxOutputTokens: number; maxCumulativeOutputTokens: number;
    maxModelCalls: number; episodeWallTimeoutMs: number };
  scoring: { policyVersion: 'dsr-go-score-draft-1'; lossUnit: 'winrate_percentage_points';
    curve: number[][]; stateWeights: { board: number; captures: number; toMove: number; legality: number } };
}
export interface GoStateAnswer {
  board: string[]; captures: { byBlack: number; byWhite: number }; toMove: GoColor;
  legality: Array<{ move: GoMove; legal: boolean }>;
}
export interface GoStateGrade {
  status: 'measured'; protocolValid: boolean; score: number;
  axes: { board: number; captures: number; toMove: number; legality: number };
  expected: GoStateAnswer; parsed?: GoStateAnswer; errors: string[];
}
export interface GoStateEvidence {
  schemaVersion: 1; track: 'dsr_go_experimental'; graderVersion: 'go_state_tracking_v1';
  rulesVersion: 'zx-go-rules-v1'; protocolVersion: 'strict-json-v1';
  contract: GoContract; contractHash: string; stateHash: string;
  rawOutput: string; outputHash: string; grade: GoStateGrade; evidenceHash: string;
}
