import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { GoPosition } from '@zxbench/types';
import { KataGoError, KATAGO_ADAPTER_VERSION, prepareKataGoAssets, buildKataGoQuery,
  validateKataGoResponse, goEvidenceHash, goAssetBasename,kataGoIdentityHash } from './katagoProtocol.js';
import type { KataGoLaunchConfig,KataGoIdentity,KataGoQuery,KataGoAnalysisOptions,KataGoAnalysisEvidence } from './katagoProtocol.js';
import {GoBenchState, type GoBenchPosition} from './goBenchState.js';
import {indexCoordinate} from './state.js';

interface Pending {
  id:string; query:Record<string,unknown>; kind:'analysis'|'action';
  resolve:(value:unknown)=>void; reject:(error:Error)=>void; timer:ReturnType<typeof setTimeout>;
  raw:string[]; bytes:number; sent:boolean; started:number; signal?:AbortSignal; abort?:()=>void;
  cancelled?:boolean; finalReceived?:boolean; ackReceived?:boolean; cancelTimer?:ReturnType<typeof setTimeout>;
  cancelTarget?:Pending;
  errorCode?:string;
}
export interface KataGoTransportRecord {
  request:Record<string,unknown>;rawResponses:string[];sent:boolean;cancelled:boolean;
  finalReceived:boolean;ackReceived:boolean;errorCode?:string;
}
export interface KataGoClientOptions { signal?:AbortSignal }
export interface KataGoTestLaunch { launch?:typeof spawn }

/** One bounded process pool. A cancelled search occupies its slot until both final and acknowledgement arrive. */
export class KataGoClient {
  private readonly child:ChildProcessWithoutNullStreams;
  private readonly limits:Awaited<ReturnType<typeof prepareKataGoAssets>>['limits'];
  private records:KataGoTransportRecord[]=[];
  private pending=new Map<string,Pending>();
  private queue:Pending[]=[];
  private completed=new Set<string>();
  private inFlight=0;
  private stderr='';
  private stdout='';
  private closing=false;
  private closed=false;
  private failure?:KataGoError;
  private readonly closedPromise:Promise<void>;
  private identityValue?:KataGoIdentity;
  private failureKillTimer?:ReturnType<typeof setTimeout>;

  private constructor(prepared:Awaited<ReturnType<typeof prepareKataGoAssets>>,launch:typeof spawn) {
    this.limits=prepared.limits;
    const args=['analysis','-config',prepared.assets.config.path,'-model',prepared.assets.model.path,
      '-override-config',Object.entries(prepared.overrides).map(([key,value])=>`${key}=${value}`).join(','),'-quit-without-waiting'];
    try {
      this.child=launch(prepared.assets.executable.path,args,{stdio:['pipe','pipe','pipe'],
        cwd:path.dirname(prepared.assets.executable.path),windowsHide:true,shell:false}) as ChildProcessWithoutNullStreams;
    }catch {throw new KataGoError('ENGINE_SPAWN_FAILED');}
    this.closedPromise=new Promise(resolve=>this.child.once('close',()=>{
      this.closed=true;
      clearTimeout(this.failureKillTimer);
      if(!this.closing)this.fail(new KataGoError('ENGINE_EXIT_FAILED'));
      resolve();
    }));
    this.child.once('error',()=>this.fail(new KataGoError('ENGINE_SPAWN_FAILED')));
    this.child.stdin.on('error',()=>{if(!this.closing)this.fail(new KataGoError('ENGINE_STDIN_FAILED'));});
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data',(chunk:string)=>{
      this.stdout+=chunk;
      if(Buffer.byteLength(this.stdout)>2*1024*1024){this.fail(new KataGoError('ENGINE_OUTPUT_LIMIT'));return;}
      let end:number;
      while((end=this.stdout.indexOf('\n'))>=0) {
        const line=this.stdout.slice(0,end);this.stdout=this.stdout.slice(end+1);
        if(line.trim())this.consume(line);
      }
    });
    this.child.stderr.setEncoding('utf8');this.child.stderr.on('data',(chunk:string)=>{
      const combined=this.stderr+chunk;this.stderr=combined.slice(-32768);
      if(/WARNING:/i.test(combined)&&!this.closing)this.fail(new KataGoError('ENGINE_CONFIGURATION_WARNING'));
    });
  }
  static async open(config:KataGoLaunchConfig,test:KataGoTestLaunch={}):Promise<KataGoClient> {
    const prepared=await prepareKataGoAssets(config);
    const client=new KataGoClient(prepared,test.launch??spawn);
    try {
      const version=await client.action('query_version') as Record<string,unknown>;
      const models=await client.action('query_models') as Record<string,unknown>;
      if(typeof version.version!=='string'||!version.version||typeof version.git_hash!=='string'
        ||!Array.isArray(models.models)||!models.models.length||models.models.some(m=>!m||typeof m!=='object'
          ||typeof m.name!=='string'||typeof m.internalName!=='string'||!Number.isInteger(m.version))) {
        throw new KataGoError('INVALID_ENGINE_IDENTITY');
      }
      const backend=/Eigen \(CPU\) backend/.test(client.stderr)?'eigen-cpu' as const:
        /CUDA backend/.test(client.stderr)?'cuda' as const:/OpenCL backend/.test(client.stderr)?'opencl' as const:'unknown' as const;
      const hardware=structuredClone(prepared.hardware) as KataGoIdentity['hardware'];
      if(backend==='opencl'){
        const devices=[...new Set([...client.stderr.matchAll(/Using OpenCL Device \d+: ([^\r\n]+)/g)].map(m=>m[1].split(' (Extensions:')[0]))];
        const platforms=[...new Set([...client.stderr.matchAll(/Creating context for OpenCL Platform: ([^\r\n]+)/g)].map(m=>m[1]))];
        if(!devices.length||!platforms.length)throw new KataGoError('ENGINE_ACCELERATOR_IDENTITY_MISSING');
        // This profile records one selected accelerator. Do not silently omit additional devices.
        if(devices.length!==1||platforms.length!==1)throw new KataGoError('ENGINE_ACCELERATOR_IDENTITY_AMBIGUOUS');
        hardware.accelerator={device:devices[0],platform:platforms[0]};
      }
      const value={adapterVersion:KATAGO_ADAPTER_VERSION,assets:prepared.assets,overrides:prepared.overrides,backend,
        perspective:'BLACK' as const,hardware,version:version.version,gitHash:version.git_hash,
        models:models.models.map(m=>({...m,name:goAssetBasename(m.name)})) as Array<Record<string,unknown>>};
      // Paths are operational locations; runtime content, models and configuration determine identity.
      const hash=kataGoIdentityHash(value);
      client.identityValue={...value,identityHash:hash};return client;
    } catch(error){await client.close();throw error;}
  }
  get identity():KataGoIdentity {
    if(!this.identityValue)throw new KataGoError('ENGINE_NOT_READY');
    return structuredClone(this.identityValue);
  }
  diagnostics() {return {closed:this.closed,closing:this.closing,failure:this.failure?.code,
    inFlight:this.inFlight,pending:this.pending.size,queued:this.queue.length,stderrTail:this.stderr};}
  /** Bounded diagnostic buffer; callers persist successful analysis evidence separately. */
  transportRecords():KataGoTransportRecord[] {return structuredClone(this.records);}
  assertIdentity(expected:string):void {
    if(this.identity.identityHash!==expected)throw new KataGoError('ENGINE_IDENTITY_DRIFT');
  }
  private write(query:Record<string,unknown>):void {
    try {this.child.stdin.write(JSON.stringify(query)+'\n');}
    catch {this.fail(new KataGoError('ENGINE_STDIN_FAILED'));}
  }
  private submit(query:Record<string,unknown>,kind:Pending['kind'],options:KataGoClientOptions={},cancelTarget?:Pending):Promise<unknown> {
    if(this.failure)return Promise.reject(this.failure);
    if(this.closing||this.closed)return Promise.reject(new KataGoError('ENGINE_CLOSED'));
    if(options.signal?.aborted)return Promise.reject(new KataGoError('REQUEST_CANCELLED'));
    if(kind==='analysis'&&this.inFlight>=this.limits.maxInFlight&&this.queue.length>=this.limits.maxQueued) {
      return Promise.reject(new KataGoError('ENGINE_QUEUE_FULL'));
    }
    return new Promise((resolve,reject)=>{
      const entry:Pending={id:String(query.id),query,kind,resolve,reject,started:performance.now(),raw:[],bytes:0,
        sent:false,signal:options.signal,cancelTarget,timer:setTimeout(()=>this.cancel(entry,'ENGINE_TIMEOUT'),this.limits.requestTimeoutMs)};
      if(options.signal){entry.abort=()=>this.cancel(entry,'REQUEST_CANCELLED');options.signal.addEventListener('abort',entry.abort,{once:true});}
      this.pending.set(entry.id,entry);
      if(kind==='action'){entry.sent=true;this.write(query);}
      else {this.queue.push(entry);this.pump();}
    });
  }
  private pump():void {
    while(!this.failure&&!this.closing&&this.inFlight<this.limits.maxInFlight&&this.queue.length) {
      const next=this.queue.shift()!;next.sent=true;this.inFlight++;this.write(next.query);
    }
  }
  private remove(entry:Pending):void {
    this.records.push({request:structuredClone(entry.query),rawResponses:[...entry.raw],sent:entry.sent,
      cancelled:entry.cancelled===true,finalReceived:entry.finalReceived===true,ackReceived:entry.ackReceived===true,errorCode:entry.errorCode});
    while(this.records.length>64||Buffer.byteLength(JSON.stringify(this.records))>4*1024*1024)this.records.shift();
    this.pending.delete(entry.id);clearTimeout(entry.timer);clearTimeout(entry.cancelTimer);
    if(entry.abort)entry.signal?.removeEventListener('abort',entry.abort);
    if(entry.kind==='analysis'){
      if(entry.sent)this.inFlight--;
      else this.queue=this.queue.filter(q=>q!==entry);
    }
    this.completed.add(entry.id);
    if(this.completed.size>2048)this.completed.delete(this.completed.values().next().value!);
  }
  private cancel(entry:Pending,code:string):void {
    if(!this.pending.has(entry.id)||entry.cancelled)return;
    if(entry.kind==='action'){this.fail(new KataGoError(code));return;}
    entry.cancelled=true;entry.errorCode=code;clearTimeout(entry.timer);entry.reject(new KataGoError(code));
    if(!entry.sent){this.remove(entry);this.pump();return;}
    entry.cancelTimer=setTimeout(()=>this.fail(new KataGoError('CANCELLATION_NOT_CONFIRMED')),this.limits.cancellationGraceMs);
    this.action('terminate',{terminateId:entry.id,turnNumbers:(entry.query as unknown as KataGoQuery).analyzeTurns},entry)
      .catch(()=>this.fail(new KataGoError('CANCELLATION_NOT_CONFIRMED')));
  }
  private releaseCancellation(entry:Pending):void {
    if(entry.finalReceived&&entry.ackReceived){this.remove(entry);this.pump();}
  }
  private consume(line:string):void {
    if(this.failure||this.closing)return;
    let response:Record<string,unknown>;
    try {response=JSON.parse(line);}catch {this.fail(new KataGoError('MALFORMED_ENGINE_JSON'));return;}
    if(!response||typeof response!=='object'||Array.isArray(response)){this.fail(new KataGoError('MALFORMED_ENGINE_JSON'));return;}
    const entry=response&&this.pending.get(String(response.id));
    if(!entry){this.fail(new KataGoError(this.completed.has(String(response?.id))?'DUPLICATE_ENGINE_RESPONSE':'UNEXPECTED_RESPONSE_ID'));return;}
    entry.bytes+=Buffer.byteLength(line);entry.raw.push(line);
    if(entry.bytes>2*1024*1024){this.fail(new KataGoError('ENGINE_OUTPUT_LIMIT'));return;}
    if('error' in response||'warning' in response){this.fail(new KataGoError('ENGINE_REJECTED_QUERY'));return;}
    if(!entry.sent){this.fail(new KataGoError('UNSENT_QUERY_RESPONSE'));return;}
    if(entry.kind==='action') {
      if(response.action!==entry.query.action){this.fail(new KataGoError('ACTION_RESPONSE_MISMATCH'));return;}
      if(entry.cancelTarget){
        if(response.terminateId!==entry.cancelTarget.id||!Array.isArray(response.turnNumbers)
          ||goEvidenceHash(response.turnNumbers)!==goEvidenceHash(entry.query.turnNumbers)) {
          this.fail(new KataGoError('CANCELLATION_RESPONSE_MISMATCH'));return;
        }
        entry.cancelTarget.ackReceived=true;this.releaseCancellation(entry.cancelTarget);
      }
      this.remove(entry);entry.resolve(structuredClone(response));this.pump();return;
    }
    const request=entry.query as unknown as KataGoQuery;
    if(response.turnNumber!==request.analyzeTurns[0]||typeof response.isDuringSearch!=='boolean'){
      this.fail(new KataGoError('UNEXPECTED_RESPONSE_TURN'));return;
    }
    if(response.isDuringSearch===true)return;
    if(entry.finalReceived){this.fail(new KataGoError('DUPLICATE_ENGINE_RESPONSE'));return;}
    entry.finalReceived=true;
    if(entry.cancelled){this.releaseCancellation(entry);return;}
    try {
      const final=validateKataGoResponse(response,request);
      this.remove(entry);entry.resolve({response:final,rawResponses:[...entry.raw],elapsedMs:Math.round(performance.now()-entry.started)});this.pump();
    }catch(error){this.fail(error instanceof KataGoError?error:new KataGoError('INVALID_ENGINE_RESPONSE'));}
  }
  private fail(error:KataGoError):void {
    if(this.failure)return;this.failure=error;
    for(const entry of [...this.pending.values()]){entry.errorCode??=error.code;this.remove(entry);entry.reject(error);}
    this.queue=[];
    if(!this.closed){
      this.child.kill();
      this.failureKillTimer=setTimeout(()=>{if(!this.closed)this.child.kill('SIGKILL');},this.limits.cancellationGraceMs);
      this.failureKillTimer.unref();
    }
  }
  private action(action:string,extra:Record<string,unknown>={},target?:Pending):Promise<unknown> {
    return this.submit({id:randomUUID(),action,...extra},'action',{},target);
  }
  async analyze(position:GoPosition,options:KataGoAnalysisOptions,control:KataGoClientOptions={}):Promise<KataGoAnalysisEvidence> {
    const {query,stateHash}=buildKataGoQuery(position,options,randomUUID());
    const result=await this.submit(query as unknown as Record<string,unknown>,'analysis',control) as {
      response:KataGoAnalysisEvidence['response'];rawResponses:string[];elapsedMs:number};
    const {id:_id,...semanticRequest}=query;
    const identityHash=this.identity.identityHash,requestHash=goEvidenceHash(semanticRequest);
    const content={schemaVersion:1 as const,source:'engine_estimate' as const,adapterVersion:KATAGO_ADAPTER_VERSION,
      identityHash,requestHash,stateHash,cacheKey:goEvidenceHash({identityHash,requestHash,stateHash}),request:query,...result};
    return {...content,evidenceHash:goEvidenceHash(content)};
  }
  /** Separate Tromp-Taylor query path; old diagnostic rules and evidence stay unchanged. */
  async analyzeGoBench(position:GoBenchPosition,options:KataGoAnalysisOptions,control:KataGoClientOptions={}) {
    if(!Number.isInteger(options.maxVisits)||options.maxVisits<1||options.maxVisits>32768)throw new KataGoError('ANALYSIS_VISITS');
    const state=new GoBenchState(position);
    if(state.ended)throw new KataGoError('ENDED_POSITION');
    const allowed=Array.from({length:81},(_,i)=>indexCoordinate(i)).filter(m=>state.analyze(m).legal);
    if(options.allowPass!==false)allowed.push('pass');
    if(options.forcedMove!==undefined&&!allowed.includes(options.forcedMove))throw new KataGoError('FORCED_MOVE');
    if(!allowed.length)throw new KataGoError('NO_PERMITTED_ACTION');
    const request={id:randomUUID(),initialStones:structuredClone(position.initialStones),initialPlayer:position.initialPlayer,
      moves:structuredClone(position.moves),rules:structuredClone(position.rules),komi:7,boardXSize:9,boardYSize:9,
      analyzeTurns:[position.moves.length],maxVisits:options.maxVisits,allowMoves:[{player:state.toMove,moves:options.forcedMove===undefined?allowed:[options.forcedMove],untilDepth:1}],includePolicy:false};
    const result=await this.submit(request,'analysis',control) as {response:KataGoAnalysisEvidence['response'];rawResponses:string[];elapsedMs:number};
    const body={protocol:'zx-gobench-katago-v1',identityHash:this.identity.identityHash,stateHash:state.hash(),request,...result};
    return {...body,evidenceHash:goEvidenceHash(body)};
  }
  async close():Promise<void> {
    if(this.closed)return;
    this.closing=true;
    for(const entry of [...this.pending.values()]){entry.errorCode??='ENGINE_CLOSED';this.remove(entry);entry.reject(new KataGoError('ENGINE_CLOSED'));}
    this.queue=[];this.child.stdin.end();
    const hardKill=setTimeout(()=>this.child.kill('SIGKILL'),this.limits.cancellationGraceMs);
    try {await this.closedPromise;}finally {clearTimeout(hardKill);}
  }
}
