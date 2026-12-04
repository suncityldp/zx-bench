import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { GoColor, GoPosition } from '@zxbench/types';
import { GoDatasetError, GoState, indexCoordinate } from './state.js';

export const KATAGO_ADAPTER_VERSION = 'zx-katago-adapter-v2' as const;
type KataGoAdapterVersion=typeof KATAGO_ADAPTER_VERSION|'zx-katago-adapter-v1';
export class KataGoError extends Error {
  readonly environmentError: boolean;
  readonly code: string;
  constructor(code: string, message = code) {
    super(message); this.name = 'KataGoError'; this.code = code; this.environmentError = code !== 'REQUEST_CANCELLED';
  }
}
export interface KataGoLaunchConfig {
  executable: string; model: string; config: string;
  tuningFile?:string;
  maxInFlight?: number; maxQueued?: number; requestTimeoutMs?: number; cancellationGraceMs?: number;
  randomSeed?: string;
}
export interface KataGoAsset { path: string; bytes: number; sha256: string }
export interface KataGoIdentity {
  adapterVersion: KataGoAdapterVersion; identityHash: string;
  assets: { executable: KataGoAsset; model: KataGoAsset; config: KataGoAsset; libraries: KataGoAsset[]; tuning?:KataGoAsset };
  overrides: Record<string,string>; perspective: 'BLACK';
  hardware: { platform: string; architecture: string; cpuModels: string[]; logicalProcessors: number;
    accelerator?:{device:string;platform:string} };
  version: string; gitHash: string; models: Array<Record<string,unknown>>;
  backend: 'eigen-cpu'|'cuda'|'opencl'|'unknown';
}
export interface KataGoQuery {
  id: string; initialStones: GoPosition['initialStones']; initialPlayer: GoColor; moves: GoPosition['moves'];
  rules: GoPosition['rules']; komi: 7.5; boardXSize: 9; boardYSize: 9;
  analyzeTurns: number[]; maxVisits: number; allowMoves: Array<{player:GoColor;moves:string[];untilDepth:1}>;
  includePolicy: boolean;
}
export interface KataGoAnalysisOptions { maxVisits: number; allowPass?: boolean; forcedMove?: string; includePolicy?: boolean }
export interface KataGoResponse {
  id: string; turnNumber: number; isDuringSearch: false;
  rootInfo: { currentPlayer:GoColor; visits:number; winrate:number; scoreLead:number; [key:string]:unknown };
  moveInfos: Array<{move:string;order:number;visits:number;winrate:number;[key:string]:unknown}>;
  policy?: number[]; [key:string]:unknown;
}
export interface KataGoAnalysisEvidence {
  schemaVersion: 1; source: 'engine_estimate'; adapterVersion: KataGoAdapterVersion;
  identityHash: string; requestHash: string; stateHash: string; cacheKey: string;
  request: KataGoQuery; response: KataGoResponse; rawResponses: string[];
  elapsedMs: number; evidenceHash: string;
}
function sorted(value: unknown): unknown {
  if(Array.isArray(value))return value.map(sorted);
  if(value && typeof value==='object')return Object.fromEntries(Object.entries(value)
    .sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>[key,sorted(item)]));
  return value;
}
export function goEvidenceHash(value:unknown):string {
  return createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex');
}
export const goAssetBasename=(file:string):string=>file.split(/[\\/]/).at(-1)!;
export function kataGoIdentityHash(identity:Omit<KataGoIdentity,'identityHash'>|KataGoIdentity):string {
  const {assets,identityHash:_ignored,...metadata}=identity as KataGoIdentity;
  return goEvidenceHash({...metadata,assets:{executable:assets.executable.sha256,model:assets.model.sha256,
    config:assets.config.sha256,libraries:assets.libraries.map(a=>({name:goAssetBasename(a.path),sha256:a.sha256})),
    ...(assets.tuning?{tuning:assets.tuning.sha256}:{})}});
}
async function assetIdentity(file:string):Promise<KataGoAsset> {
  const resolved=path.resolve(file);
  try {
    const info=await stat(resolved);if(!info.isFile())throw Error('not file');
    const hash=createHash('sha256');for await(const chunk of createReadStream(resolved))hash.update(chunk);
    return {path:resolved,bytes:info.size,sha256:hash.digest('hex')};
  } catch {throw new KataGoError('KATAGO_ASSET_UNAVAILABLE',`Unavailable asset: ${resolved}`);}
}
export function validateLaunchConfig(config:KataGoLaunchConfig) {
  const limits={maxInFlight:config.maxInFlight??1,maxQueued:config.maxQueued??32,
    requestTimeoutMs:config.requestTimeoutMs??30000,cancellationGraceMs:config.cancellationGraceMs??2000};
  for(const [key,value] of Object.entries(limits)) {
    const range=key==='maxInFlight'?[1,4]:key==='maxQueued'?[0,128]:key==='requestTimeoutMs'?[100,60000]:[100,5000];
    if(!Number.isInteger(value)||value<range[0]||value>range[1])throw new GoDatasetError('ENGINE_LIMIT',`Invalid ${key}`);
  }
  return limits;
}
export async function prepareKataGoAssets(config:KataGoLaunchConfig) {
  const limits=validateLaunchConfig(config);
  const randomSeed=config.randomSeed??'zx-go-development-v1';
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(randomSeed))throw new GoDatasetError('ENGINE_SEED','Invalid engine seed');
  const [executable,model,configuration]=await Promise.all([assetIdentity(config.executable),assetIdentity(config.model),assetIdentity(config.config)]);
  const text=await readFile(configuration.path,'utf8');
  if(createHash('sha256').update(text).digest('hex')!==configuration.sha256)throw new KataGoError('ENGINE_CONFIG_CHANGED');
  // Includes would create unfrozen transitive configuration dependencies.
  if(text.split(/\r?\n/).some(line=>line.trim()&&!line.trim().startsWith('#')&&!/^\s*[A-Za-z0-9_]+\s*=/.test(line))) {
    throw new GoDatasetError('ENGINE_CONFIG', 'Only self-contained KataGo key=value configuration is supported');
  }
  const declaredTuning=text.split(/\r?\n/).filter(line=>/^\s*openclTunerFile\s*=/.test(line));
  if(declaredTuning.length>1||!!config.tuningFile!==(declaredTuning.length===1))throw new GoDatasetError('ENGINE_TUNING_BINDING','Declare and freeze exactly one OpenCL tuning file');
  const tuning=config.tuningFile?await assetIdentity(config.tuningFile):undefined;
  if(tuning){const value=declaredTuning[0].slice(declaredTuning[0].indexOf('=')+1).trim();
    if(!path.isAbsolute(value)||path.resolve(value)!==tuning.path)throw new GoDatasetError('ENGINE_TUNING_BINDING','Tuning config must name the frozen absolute file');}
  const libraries:KataGoAsset[]=[];
  if(process.platform==='win32')for(const name of (await readdir(path.dirname(executable.path))).filter(n=>/\.dll$/i.test(n)).sort()) {
    libraries.push(await assetIdentity(path.join(path.dirname(executable.path),name)));
  }
  const overrides={reportAnalysisWinratesAs:'BLACK',ignorePreRootHistory:'false',useEvalCache:'false',
    numAnalysisThreads:String(limits.maxInFlight),nnRandSeed:randomSeed,forDeterministicTesting:'true'};
  return {limits,assets:{executable,model,config:configuration,libraries,...(tuning?{tuning}:{})},overrides,
    hardware:{platform:os.platform(),architecture:os.arch(),cpuModels:[...new Set(os.cpus().map(c=>c.model))],logicalProcessors:os.availableParallelism()}};
}
export function buildKataGoQuery(position:GoPosition,options:KataGoAnalysisOptions,id:string) {
  if(!Number.isInteger(options.maxVisits)||options.maxVisits<1||options.maxVisits>32768)throw new GoDatasetError('ANALYSIS_VISITS','Invalid search budget');
  const state=new GoState(position);
  if(state.ended)throw new GoDatasetError('ENDED_POSITION','Cannot analyze a completed decision position');
  const allowed=Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(move=>state.analyze(move).legal);
  if(options.allowPass!==false)allowed.push('pass');
  if(options.forcedMove!==undefined && !allowed.includes(options.forcedMove))throw new GoDatasetError('FORCED_MOVE','Forced move violates rules or task action space');
  if(!allowed.length)throw new GoDatasetError('NO_PERMITTED_ACTION','No legal permitted root move');
  const query:KataGoQuery={id,initialStones:structuredClone(position.initialStones),initialPlayer:position.initialPlayer,
    moves:structuredClone(position.moves),rules:structuredClone(position.rules),komi:position.komi,boardXSize:9,boardYSize:9,
    analyzeTurns:[position.moves.length],maxVisits:options.maxVisits,
    allowMoves:[{player:state.toMove,moves:options.forcedMove===undefined?allowed:[options.forcedMove],untilDepth:1}],
    includePolicy:options.includePolicy===true};
  return {query,stateHash:state.hash(),player:state.toMove};
}
export function validateKataGoResponse(value:unknown,request:KataGoQuery):KataGoResponse {
  const r=value as KataGoResponse|undefined;
  const probability=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
  if(!r||r.id!==request.id||r.turnNumber!==request.analyzeTurns[0]||r.isDuringSearch!==false
    ||r.noResults||!r.rootInfo||r.rootInfo.currentPlayer!==request.allowMoves[0].player
    ||!Number.isInteger(r.rootInfo.visits)||r.rootInfo.visits<request.maxVisits||!probability(r.rootInfo.winrate)
    ||!Number.isFinite(r.rootInfo.scoreLead)||!Array.isArray(r.moveInfos)||!r.moveInfos.length) {
    throw new KataGoError('INCOMPLETE_ANALYSIS_RESPONSE');
  }
  const moves=new Set<string>(),orders=new Set<number>(),allowed=new Set(request.allowMoves[0].moves);
  for(const info of r.moveInfos) {
    if(!info||!allowed.has(info.move)||moves.has(info.move)||!Number.isInteger(info.order)||info.order<0||orders.has(info.order)
      ||!Number.isInteger(info.visits)||info.visits<0||!probability(info.winrate))throw new KataGoError('INVALID_MOVE_EVIDENCE');
    moves.add(info.move);orders.add(info.order);
  }
  if(!orders.has(0))throw new KataGoError('MISSING_BEST_MOVE');
  if(request.includePolicy && (!Array.isArray(r.policy)||r.policy.length!==82
    ||r.policy.some(p=>p!==-1&&!probability(p))))throw new KataGoError('INVALID_POLICY_EVIDENCE');
  return structuredClone(r);
}
/** Normalize a fixed BLACK estimate, never the current player's perspective. */
export function kataGoValueForPlayer(response:KataGoResponse,player:GoColor) {
  if(player!=='B'&&player!=='W')throw new GoDatasetError('VALUE_PLAYER','Invalid value perspective');
  return {winrate:player==='B'?response.rootInfo.winrate:1-response.rootInfo.winrate,
    scoreLead:player==='B'?response.rootInfo.scoreLead:-response.rootInfo.scoreLead};
}

/** Validate saved engine evidence without starting a process or performing another search. */
export function verifyKataGoEvidence(evidence:KataGoAnalysisEvidence,identity:KataGoIdentity):void {
  const {evidenceHash,...content}=evidence;
  const {id:_id,...semanticRequest}=evidence.request;
  const requestHash=goEvidenceHash(semanticRequest);
  const q=evidence.request;
  const position:GoPosition={boardSize:9,rulesetId:'zxbench-area-psk-v1',rules:q.rules,komi:q.komi,
    initialStones:q.initialStones,initialPlayer:q.initialPlayer,moves:q.moves};
  const allowed=q.allowMoves?.[0];
  const query=buildKataGoQuery(position,{maxVisits:q.maxVisits,includePolicy:q.includePolicy,
    allowPass:allowed?.moves.includes('pass'),...(allowed?.moves.length===1?{forcedMove:allowed.moves[0]}:{})},q.id);
  const {identityHash}=identity;
  const actualIdentityHash=kataGoIdentityHash(identity);
  if(evidence.schemaVersion!==1||evidence.source!=='engine_estimate'
    ||!['zx-katago-adapter-v1',KATAGO_ADAPTER_VERSION].includes(evidence.adapterVersion)
    ||identity.adapterVersion!==evidence.adapterVersion||identity.perspective!=='BLACK'
    ||(identity.adapterVersion===KATAGO_ADAPTER_VERSION&&(identity.overrides.forDeterministicTesting!=='true'||'searchRandSeed' in identity.overrides))
    ||identity.overrides.reportAnalysisWinratesAs!=='BLACK'||identity.overrides.ignorePreRootHistory!=='false'
    ||identity.overrides.useEvalCache!=='false'||actualIdentityHash!==identityHash||evidence.identityHash!==identityHash
    ||goEvidenceHash(content)!==evidenceHash||requestHash!==evidence.requestHash
    ||query.stateHash!==evidence.stateHash||goEvidenceHash(query.query)!==goEvidenceHash(q)
    ||goEvidenceHash({identityHash,requestHash,stateHash:query.stateHash})!==evidence.cacheKey
    ||!Number.isInteger(evidence.elapsedMs)||evidence.elapsedMs<0||!Array.isArray(evidence.rawResponses)||!evidence.rawResponses.length) {
    throw new KataGoError('ENGINE_EVIDENCE_MISMATCH');
  }
  validateKataGoResponse(evidence.response,q);
  for(const [i,line] of evidence.rawResponses.entries()) {
    let raw:Record<string,unknown>;
    try {raw=JSON.parse(line);}catch {throw new KataGoError('ENGINE_EVIDENCE_MISMATCH');}
    if(raw.id!==q.id||raw.turnNumber!==q.analyzeTurns[0]||raw.error||raw.warning
      ||(i===evidence.rawResponses.length-1?goEvidenceHash(raw)!==goEvidenceHash(evidence.response):raw.isDuringSearch!==true)) {
      throw new KataGoError('ENGINE_EVIDENCE_MISMATCH');
    }
  }
}
