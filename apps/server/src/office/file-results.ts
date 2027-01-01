import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {D1_VERSION,officeDifficultyOverrides,computeDifficultyWeightedDimAvgs,scoreOfficeDelivery,scoreOfficeRubric,scoreOfficeChecks} from '@zxbench/core';
import type {OfficeDecision,OfficeWorkflowRun} from '@zxbench/types';
import {officeProfile} from '../officeComposite.js';

const storage = new URL('../../../../OFFICE_STORAGE.json',import.meta.url);
const REQUEST_DIR_RE = /^[a-z0-9][a-z0-9_-]*-file-[a-zA-Z0-9]+$/;

// Match the trace directories emitted by office-anchor-file-run.mts.
export function isOfficeTurnTrace(trace: unknown): trace is string {
  return typeof trace === 'string' && /^turn-\d+(?:-(?:rate|stream|provider)-retry-\d+)?\/[\da-f-]+\.jsonl$/.test(trace);
}

function releaseHashVariants(bytes: Buffer): Set<string> {
  const raw = createHash('sha256').update(bytes).digest('hex');
  const lf = createHash('sha256').update(bytes.toString('utf8').replaceAll('\r\n', '\n')).digest('hex');
  return new Set([raw, lf]);
}

// The source verifier already matched the workbooks by business keys before checking each citation.
function citationName(name:string){
  return name.replace(/^citation_(research_points|factor_mentions|risk_disclosures)_.+_(summary_text|superseded_source|direction|horizon|evidence_text|risk_text)_(present|source_document|section_or_table|snippet_anchor|all_fields)$/s,
    'citation_$1_$2_$3');
}
async function checkedJSON(file:string|URL, expected:string) {
  const bytes=await fs.readFile(file);
  if(createHash('sha256').update(bytes).digest('hex')!==expected) throw Error('Office evidence hash mismatch');
  return JSON.parse(bytes.toString('utf8'));
}

// Pin the scorer independently of the submitted files and the immutable assignment release.
const officeScoringVersion='scoring14.20261231.1';
const officeScoringProfile='2e12e1d8c929683af3ca56b22a29e6af51fa6362bb1f1b77a5523a29d7380e75';
const revisionKeys=['scoringVersion','scoringProfileSha256','originalSourceResultSha256'] as const;
function hasRevision(value:Record<string,unknown>){
  return revisionKeys.some(key=>Object.hasOwn(value,key));
}

export type FileSuite = 'v1'|'v2'|'formal'|'formal-1.1'|'formal-1.1.1'|'formal-1.2'|'formal-2.0'|'formal-2.1'|'formal-2.1.1'|'formal-2.1.2'|'formal-2.1.3';
type ReleaseCase = {id:string; title:string; directory:string; manifestSha256:string; difficulty:string;verifierImageId:string;
  calibration?:Record<string,number>;split?:'historical'|'holdout'|'development';rubric:{sha256:string; possible:number; file:string}};
type FileRelease = {version:string; cases:ReleaseCase[]; frequencyFile:string;frequencySha256:string; calibrationRuns:Record<string,string>;packetParentSha256?:string;
  calibrationSummary:{paired:number; anchors:number; challenge:number}; separateCases:{id:string;title:string;reason:string}[]};

// Bound concurrent disk reads while retaining the exact registry order and all receipt checks.
async function readEvidence<T, U>(entries: T[], read: (item: T) => Promise<U | undefined>) {
  const results: U[] = [];
  for (let start = 0; start < entries.length; start += 12) {
    const batch = await Promise.all(entries.slice(start, start + 12).map(read));
    for (const row of batch) if (row !== undefined) results.push(row);
  }
  return results;
}

export async function officeFileResults(getReview:(id:string)=>Promise<OfficeWorkflowRun>, suite?:FileSuite, compositeEvidence=false, options?:{officeDataRoot?:string;dataDir?:string}) {
  let config:{officeDataRoot:string};
  if (options?.officeDataRoot) {
    config={officeDataRoot:options.officeDataRoot};
  } else {
    try { config=JSON.parse(await fs.readFile(storage,'utf8')); }
    catch(error) { if((error as NodeJS.ErrnoException).code==='ENOENT')return null; throw error; }
  }
  config.officeDataRoot=path.resolve(fileURLToPath(new URL('../../../../',import.meta.url)),config.officeDataRoot);
  const dataFile=(name:string)=>options?.dataDir
    ? pathToFileURL(path.join(options.dataDir,name))
    : new URL('../../../../data/office/'+name,import.meta.url);
  if (!suite) {
    suite = 'v1';
    for (const version of ['2.1.3','2.1.2','2.1.1','2.1','2.0','1.2'] as const) {
      try {
        await fs.access(dataFile('file-release-'+version+'.json'));
        suite = `formal-${version}`;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
  const current = suite === 'formal-2.1.3' || suite === 'formal-2.1.2' || suite === 'formal-2.1.1' || suite === 'formal-2.1';
  const modern=suite!=='v1';
  let release:FileRelease|undefined, releaseHash:string|undefined, releaseHashes:Set<string>|undefined;
  const expanded=current||suite==='formal-1.1'||suite==='formal-1.1.1'||suite==='formal-1.2'||suite==='formal-2.0';
  let firstResponses:Record<string,string>|undefined;
  if(suite==='formal'||expanded){
    let bytes:Buffer;
    try{bytes=await fs.readFile(dataFile(expanded?'file-release-'+suite.slice(7)+'.json':'file-release.json'));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
    releaseHash=createHash('sha256').update(bytes).digest('hex');
    releaseHashes=releaseHashVariants(bytes);
    release=JSON.parse(bytes.toString('utf8'));
    if(expanded){
      try{
        const first=JSON.parse(await fs.readFile(dataFile('file-baseline-'+suite.slice(7)+'.json'),'utf8'));
        if(typeof first.releaseSha256!=='string'||!releaseHashes.has(first.releaseSha256))throw Error('Office baseline belongs to another release');
        firstResponses=first.runs;
      }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    }
  }
  const registries=modern?['file-expansion.json','file-formulas.json']:['workflow-registry.json','file-cases.json'];
  const rawCatalogs=release?[release]:await Promise.all(registries.map(async name=>{
    try{return JSON.parse(await fs.readFile(dataFile(name),'utf8'));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
  }));
  if(rawCatalogs.some(c=>c===null))return null;
  const catalogs=rawCatalogs as NonNullable<typeof rawCatalogs[number]>[];
  const registered:{id:string;title:string}[]=catalogs.flatMap(c=>c.cases.map((s:{id:string;title:string})=>({id:s.id,title:s.title})));
  const root=path.join(config.officeDataRoot,'runs');
  const rubrics=release?Object.fromEntries(release.cases.map(c=>[c.id,c.rubric])):suite==='v2'?JSON.parse(await fs.readFile(dataFile('file-rubrics.json'),'utf8')):{};
  const difficulty=new Map<string,string>(suite==='v2'?Object.entries(JSON.parse(await fs.readFile(dataFile('file-source-difficulty.json'),'utf8'))):[]);
  if(suite==='v2'){
    for(const c of catalogs[1].cases){
      rubrics[c.id]={...c.rubric,file:path.join(c.directory,'private','rubric.json')};
      difficulty.set(c.id,c.difficulty);
    }
  }
  const cases=registered.filter(task=>suite==='v1'||Boolean(rubrics[task.id]));
  const heldCases=registered.filter(task=>!cases.includes(task));
  if(release)for(const c of release.cases)difficulty.set(c.id,c.difficulty);
  const frequencyFile=dataFile('task-frequency.json');
  const frequencyEvidence=release?await checkedJSON(path.join(config.officeDataRoot,release.frequencyFile),release.frequencySha256):modern?JSON.parse(await fs.readFile(frequencyFile,'utf8')):null;
  const reportCases=cases.map(task=>{
    if(!frequencyEvidence)return task;
    const taskId=frequencyEvidence.bindings[task.id];
    const activity=frequencyEvidence.tasks[taskId];
    const frozen=release?.cases.find(c=>c.id===task.id);
    return {...task,difficulty:difficulty.get(task.id),calibration:frozen?.calibration,split:frozen?.split,
      difficultySource:current?'provisional':suite==='formal-2.0'?(task.id.startsWith('OFF-R-')?'deterministic-v2-upgrade':frozen?.split!=='historical'?'preregistered':'historical-retained'):suite==='formal-1.2'&&task.id.startsWith('OFF-R-')?'author-assigned':expanded&&frozen?.split!=='historical'?'preregistered':release?'paired-calibration':task.id.startsWith('OFF-XL')?'provisional':'upstream',
      frequency:{taskId,occupation:activity.occupation,soc:activity.soc,statement:activity.task,date:activity.date,
        n:activity.categories['5'].N,moreThanWeeklyOrHigherPct:activity.moreThanWeeklyOrHigherPct}};
  });
  const dirs=await fs.readdir(root,{withFileTypes:true}).catch((error:NodeJS.ErrnoException)=>{
    if(error.code==='ENOENT')return [];
    throw error;
  });
  const selected = dirs.filter(d=>d.isDirectory() && /^file-\d{8}T\d{6}-[a-f0-9]{8}$/.test(d.name)).sort((a,b)=>a.name.localeCompare(b.name));
  const runs: any[] = await readEvidence(selected, async dir => {
    const base=path.join(root,dir.name);
    let record;
    try {record=JSON.parse(await fs.readFile(path.join(base,'execution.json'),'utf8'));}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      return release ? undefined : {id:dir.name,status:'without-final-record',score:null};}
    if(!cases.some(task=>task.id===record.caseId))return;
    if(suite==='v2'&&record.fileReleaseSha256)return;
    let verifiedRequestProfile: string | undefined;
    if(record.timeLimitSha256){
      const proof=await checkedJSON(path.join(base,'task-time-limit.json'),record.timeLimitSha256);
      if(proof.fileRun!==dir.name||proof.requestId!==record.modelRequestId||!['hard_timeout','file_tool_deadline'].includes(proof.stopSource)||
        proof.httpStatus!==200||![2400000,3600000].includes(proof.limitMs)||proof.elapsedMs<proof.limitMs-1000||
        !REQUEST_DIR_RE.test(proof.requestId))throw Error('Invalid office deadline evidence');
      const reqDir=path.join(config.officeDataRoot,proof.requestId);
      const request=await checkedJSON(path.join(reqDir,'request.json'),proof.requestSha256);
      await checkedJSON(path.join(reqDir,'failure.json'),proof.failureSha256);
      if(proof.inspectionEvidenceSha256)await checkedJSON(path.join(reqDir,'inspection-timeout.json'),proof.inspectionEvidenceSha256);
      if(request.caseId!==record.caseId||(request.product ?? request.name.replaceAll('.','_'))!==record.product||request.imageId!==record.imageId||request.params?.hardTimeoutMs!==proof.limitMs)
        throw Error('Office timeout and request identity differ');
      if(compositeEvidence&&typeof request.baseUrl==='string')verifiedRequestProfile=officeProfile(request.name,request.baseUrl);
    }
    if(record.invalidToolCallSha256){
      const proof=await checkedJSON(path.join(base,'invalid-tool-call.json'),record.invalidToolCallSha256);
      if(proof.fileRun!==dir.name||proof.requestId!==record.modelRequestId||proof.httpStatus!==200||proof.stopSource!=='provider'||
        !['tool_calls','length'].includes(proof.providerFinishReason)||!proof.invalidToolCallIds?.length||!REQUEST_DIR_RE.test(proof.requestId)||
        !isOfficeTurnTrace(proof.trace))throw Error('Invalid office tool failure evidence');
      const reqDir=path.join(config.officeDataRoot,proof.requestId);
      const request=await checkedJSON(path.join(reqDir,'request.json'),proof.requestSha256);
      await checkedJSON(path.join(reqDir,'failure.json'),proof.failureSha256);
      const trace=await fs.readFile(path.join(reqDir,proof.trace));
      if(createHash('sha256').update(trace).digest('hex')!==proof.traceSha256||request.caseId!==record.caseId||
        (request.product ?? request.name.replaceAll('.','_'))!==record.product||request.imageId!==record.imageId)throw Error('Office tool failure and request identity differ');
      if(compositeEvidence&&typeof request.baseUrl==='string')verifiedRequestProfile=officeProfile(request.name,request.baseUrl);
    }
    if(record.truncatedAnswerSha256){
      const proof=await checkedJSON(path.join(base,'truncated-answer.json'),record.truncatedAnswerSha256);
      if(proof.fileRun!==dir.name||proof.requestId!==record.modelRequestId||proof.httpStatus!==200||proof.providerFinishReason!=='length'||
        !REQUEST_DIR_RE.test(proof.requestId)||!isOfficeTurnTrace(proof.trace))
        throw Error('Invalid office truncated answer evidence');
      const reqDir=path.join(config.officeDataRoot,proof.requestId);
      const request=await checkedJSON(path.join(reqDir,'request.json'),proof.requestSha256);
      await checkedJSON(path.join(reqDir,'failure.json'),proof.failureSha256);
      await checkedJSON(path.join(reqDir,'response.json'),proof.responseSha256);
      const trace=await fs.readFile(path.join(reqDir,proof.trace));
      if(createHash('sha256').update(trace).digest('hex')!==proof.traceSha256||request.caseId!==record.caseId||
        (request.product ?? request.name.replaceAll('.','_'))!==record.product||request.imageId!==record.imageId)
        throw Error('Office truncated answer and request identity differ');
      if(compositeEvidence&&typeof request.baseUrl==='string')verifiedRequestProfile=officeProfile(request.name,request.baseUrl);
    }
    let cohort:string|undefined;
    if(release){
      const calibrationHash=release.calibrationRuns[dir.name];
      if(calibrationHash){await checkedJSON(path.join(base,'execution.json'),calibrationHash);cohort=expanded?'pairedBaseline':'calibration';}
      else if(((typeof record.fileReleaseSha256==='string'&&releaseHashes!.has(record.fileReleaseSha256))||
        (firstResponses?.[dir.name]&&release.packetParentSha256&&record.fileReleaseSha256===release.packetParentSha256))&&record.provenance==='candidate'){
        if(record.manifestSha256!==release.cases.find(c=>c.id===record.caseId)?.manifestSha256)throw Error('Office execution packet differs from release');
        if(firstResponses?.[dir.name]){
          await checkedJSON(path.join(base,'execution.json'),firstResponses[dir.name]);
          if(!record.modelRequestId)throw Error('Missing measured office model request');
          cohort='pairedBaseline';
        }else cohort=record.modelRequestId?'formal':'submitted';
      }
      else return;
    }
    if(record.receiptSha256) {
      const receipt=await checkedJSON(path.join(base,'receipt','office-receipt.json'),record.receiptSha256);
      if(receipt.runIdentity.attempt!==dir.name || receipt.runIdentity.caseId!==record.caseId || receipt.runIdentity.product!==record.product)
        throw Error('Office run identity mismatch');
      if(current && record.batchId!==receipt.runIdentity.batchId)throw Error('Office receipt batch mismatch');
      if(record.fileReleaseSha256&&release&&receipt.runIdentity.mode!=='file-benchmark')throw Error('Office receipt is outside the file release');
    }
    let items:{requirementId:string;decision:OfficeDecision}[]=[];
    let rubric;
    let scoringEvidence;
    if(hasRevision(record)&&(!record.evaluationSha256||!record.receiptSha256||!current))
      throw Error('Office scoring revision requires a complete 2.1 receipt');
    if(record.evaluationSha256){
      const first=await checkedJSON(path.join(base,'first-evaluation.json'),record.evaluationSha256);
      if(first.trustedReceiptSha256!==record.receiptSha256)throw Error('Office evaluation receipt mismatch');
      if(release&&first.verifierImageId!==release.cases.find(c=>c.id===record.caseId)?.verifierImageId)throw Error('Office verifier differs from release');
      items=first.requirements.map((r:{id:string;decision:OfficeDecision})=>({requirementId:r.id,decision:r.decision}));
      if(modern){
        const source=await checkedJSON(path.join(base,'source-evaluation.json'),first.sourceResultSha256);
        if(expanded&&source.panel){
          const panelProviders=Object.keys(source.panel);
          const expectedProviders=(suite==='formal-1.1'||suite==='formal-1.1.1'||suite==='formal-1.2')
            ? ['deepseek','qwen'] : panelProviders;
          if(!expectedProviders.length)throw Error('Empty office reviewer panel');
          for(const provider of expectedProviders){
            if(!/^[a-z0-9][a-z0-9_-]*$/i.test(provider))throw Error('Invalid office reviewer name');
            const proof=source.panel[provider];
            if(!proof||!new RegExp('^panel-'+provider+'-[a-f0-9]+/verdicts\\.json$').test(proof.file))throw Error('Invalid office reviewer receipt');
            await checkedJSON(path.join(base,proof.file),proof.sha256);
          }
        }
        const valid=items.find(item=>item.requirementId==='public-inputs')?.decision==='pass'
          && !(source.preflight_checks??[]).some((check:{passed:boolean})=>check.passed!==true);
        const spec=rubrics[record.caseId];
        const revised=hasRevision(record)||hasRevision(first)||Object.hasOwn(source,'scoringRevision');
        if(revised&&(!spec||!current||!record.receiptSha256))throw Error('Missing office scoring contract or receipt');
        if(spec){
          const contract=await checkedJSON(path.join(config.officeDataRoot,spec.file??path.join('formal-development-v2','rubrics',record.caseId+'.json')),spec.sha256);
          if(release&&contract.manifestSha256!==release.cases.find(c=>c.id===record.caseId)?.manifestSha256)throw Error('Office release rubric belongs to another packet');
          if(revised){
            const proof=source.scoringRevision;
            if(!proof||proof.scoringVersion!==officeScoringVersion||proof.scoringProfileSha256!==officeScoringProfile
              ||typeof proof.originalSourceResultSha256!=='string'||!/^[0-9a-f]{64}$/.test(proof.originalSourceResultSha256)
              ||revisionKeys.some(key=>record[key]!==proof[key]||first[key]!==proof[key])
              ||proof.caseId!==record.caseId||first.caseId!==record.caseId||contract.caseId!==record.caseId
              ||proof.manifestSha256!==record.manifestSha256||proof.rubricSha256!==spec.sha256
              ||!/^OFF-R-(001|014|015|018|020|021|022|025|027|028)$/.test(record.caseId))
              throw Error('Office scoring revision does not match the release or receipt');
            const original=await checkedJSON(path.join(base,'source-evaluation.original.json'),proof.originalSourceResultSha256);
            const expected=Object.keys(contract.checks).sort();
            for(const result of [original,source]){
              if(!Array.isArray(result.checks)||result.checks.length!==expected.length
                ||result.checks.some((item:{passed:unknown})=>typeof item.passed!=='boolean')
                ||result.checks.map((item:{name:string})=>item.name).sort().some((name:string,i:number)=>name!==expected[i]))
                throw Error('Office scoring criteria differ from the release');
            }
            if(items.length!==expected.length+1||!items.some(item=>item.requirementId==='public-inputs')
              ||source.checks.some((check:{name:string;passed:boolean})=>
                items.find(item=>item.requirementId===check.name)?.decision!==(check.passed?'pass':'fail'))
              ||JSON.stringify(original.preflight_checks)!==JSON.stringify(source.preflight_checks))
              throw Error('Office revised checks and evaluation differ');
            scoringEvidence={
              scoringVersion:proof.scoringVersion,scoringProfileSha256:proof.scoringProfileSha256,
              originalSourceResultSha256:proof.originalSourceResultSha256,
              originalScore:scoreOfficeChecks(contract,original.checks,Boolean(original.scoring?.output_gate_failures?.length),valid),
            };
          }
          rubric=scoreOfficeChecks(contract,source.checks,Boolean(source.scoring?.output_gate_failures?.length),valid,
            contract.citationRowIds==='submission-defined'?citationName:undefined);
        } else rubric=scoreOfficeRubric(0,1,false);
      } else if(record.managedRunId){
        const reviewed=await getReview(record.managedRunId);
        if(reviewed.receiptSha256!==record.receiptSha256||reviewed.evaluationSha256!==record.evaluationSha256)
          throw Error('Office review binding mismatch');
        if(reviewed.acceptanceSummary)items=reviewed.acceptanceSummary.requirements;
      }
    } else if(record.decision==='fail'){
      items=[{requirementId:'required-delivery',decision:'fail'}];
      if(modern)rubric=scoreOfficeRubric(0,rubrics[record.caseId]?.possible??1,Boolean(rubrics[record.caseId]));
    }
    let measurementIssue:string|undefined,replayRequestId:string|undefined;
    if(modern){
      let amendment;
      try{amendment=JSON.parse(await fs.readFile(path.join(base,'measurement-amendment.json'),'utf8'));}
      catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      if(amendment){
        await checkedJSON(path.join(base,'execution.json'),amendment.executionSha256);
        if(!REQUEST_DIR_RE.test(amendment.requestId))throw Error('Invalid office request identity');
        if(amendment.invalidToolCallSha256){
          if(amendment.invalidToolCallSha256!==record.invalidToolCallSha256 || amendment.requestId!==record.modelRequestId
            || !/^file-\d{8}T\d{6}-[a-f0-9]{8}$/.test(amendment.replacedBy) || amendment.replacedBy===dir.name)
            throw Error('Office tool-call amendment belongs to another execution');
          const replacement=await checkedJSON(path.join(root,amendment.replacedBy,'execution.json'),amendment.replacementExecutionSha256);
          if(replacement.provenance!=='candidate' || replacement.caseId!==record.caseId || replacement.product!==record.product
            || replacement.manifestSha256!==record.manifestSha256 || replacement.fileReleaseSha256!==record.fileReleaseSha256
            || replacement.batchId!==record.batchId || replacement.imageId!==record.imageId || !replacement.modelRequestId)
            throw Error('Office recovery execution does not match the amendment');
        }else{
          const requestDir=path.join(config.officeDataRoot,amendment.requestId);
          await checkedJSON(path.join(requestDir,'response.json'),amendment.responseSha256);
          const link=JSON.parse(await fs.readFile(path.join(requestDir,'execution-link.json'),'utf8'));
          if(path.basename(String(link.stdout).trim())!==dir.name)throw Error('Office measurement amendment belongs to another execution');
        }
        measurementIssue=amendment.reason;
        rubric=scoreOfficeRubric(0,rubrics[record.caseId].possible,false);
      }
      let replay;
      try{replay=JSON.parse(await fs.readFile(path.join(base,'adapter-replay.json'),'utf8'));}
      catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      if(replay){
        if(!/^file-\d{8}T\d{6}-[a-f0-9]{8}$/.test(replay.originalRun)||!REQUEST_DIR_RE.test(replay.requestId)||
            replay.candidateSha256!==record.candidateSha256)throw Error('Invalid office adapter replay');
        const original=await checkedJSON(path.join(root,replay.originalRun,'execution.json'),replay.originalExecutionSha256);
        const correction=JSON.parse(await fs.readFile(path.join(root,replay.originalRun,'measurement-amendment.json'),'utf8'));
        if(original.batchId!==record.batchId||original.caseId!==record.caseId||original.product!==record.product||correction.requestId!==replay.requestId||
            correction.responseSha256!==replay.responseSha256)throw Error('Office adapter replay identity mismatch');
        await checkedJSON(path.join(config.officeDataRoot,replay.requestId,'response.json'),replay.responseSha256);
        replayRequestId=replay.requestId;
      }
    }
    let requestProfile:string|undefined, difficultyVersion:string|undefined;
    if(current && cohort==='formal'){
      const id=replayRequestId??record.modelRequestId;
      if(typeof record.batchId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(record.batchId)
        ||!REQUEST_DIR_RE.test(id))throw Error('Missing office batch or request identity');
      const request=JSON.parse(await fs.readFile(path.join(config.officeDataRoot,id,'request.json'),'utf8'));
      if(request.batchId!==record.batchId||request.fileReleaseSha256!==record.fileReleaseSha256
        ||request.imageId!==record.imageId||request.manifestSha256!==record.manifestSha256
        ||request.caseId!==record.caseId||request.product!==record.product
        ||typeof request.name!=='string'||typeof request.baseUrl!=='string')
        throw Error('Office request and execution identities differ');
      if(request.difficultyVersion!==undefined){
        if(suite!=='formal-2.1.3'||request.difficultyVersion!==D1_VERSION)throw Error('Invalid Office difficulty version');
        difficultyVersion=D1_VERSION;
      }
      requestProfile=officeProfile(request.name,request.baseUrl);
    }
    let profile=verifiedRequestProfile;
    const requestId=replayRequestId??record.modelRequestId;
    if(compositeEvidence && !profile && requestId && REQUEST_DIR_RE.test(requestId)){
      try {
        const requestDirectory=path.join(config.officeDataRoot,requestId);
        const request=JSON.parse(await fs.readFile(path.join(requestDirectory,'request.json'),'utf8'));
        const link=JSON.parse(await fs.readFile(path.join(requestDirectory,'execution-link.json'),'utf8'));
        const linkedRun=path.basename(String(link.stdout).trim());
        if(link.status===0 && (linkedRun===dir.name||replayRequestId)
          && request.caseId===record.caseId && (request.product ?? request.name?.replaceAll('.','_'))===record.product
          && request.imageId===record.imageId && typeof request.baseUrl==='string')
          profile=officeProfile(request.name,request.baseUrl);
      } catch(error) {
        if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      }
    }
    return {id:dir.name,caseId:record.caseId,product:record.product,cohort,batchId:record.batchId??null,measurementIssue,replayRequestId,requestProfile,difficultyVersion,profile,provenance:record.provenance??'unclassified',imageId:record.imageId,receiptSha256:record.receiptSha256,
      evaluationSha256:record.evaluationSha256,reviewRunId:record.managedRunId,firstDecision:record.decision,reason:record.reason,
      delivered:Boolean(record.receiptSha256),timeLimited:Boolean(record.timeLimitSha256),invalidToolCall:Boolean(record.invalidToolCallSha256),
      truncatedAnswer:Boolean(record.truncatedAnswerSha256),
      ...scoringEvidence,score:rubric??scoreOfficeDelivery(items)};
  });
  // Partition candidate cohorts by explicit batchId so separate runs never silently mix;
  // formal batched runs use chronological first valid attempt per case to prevent cherry-picking.
  const groups=new Map<string, typeof runs>();
  for(const run of runs){
    if(run.provenance!=='candidate'||(current&&run.cohort!=='formal'))continue;
    const key=JSON.stringify([run.product,run.imageId,run.cohort,run.batchId??null,run.requestProfile]);
    const rows=groups.get(key)??[];
    rows.push(run);
    groups.set(key,rows);
  }
  const modelScores=[...groups.values()].map(group=>{
    const batchId:string|null=group[0].batchId??null;
    const difficultyVersion=group[0].difficultyVersion;
    if(group.some(row=>row.difficultyVersion!==difficultyVersion))throw Error('Mixed Office difficulty contracts in batch');
    const overrides=officeDifficultyOverrides(difficultyVersion,release?.cases??[]);
    const strictFirstAttempt=Boolean(release)&&group[0].cohort==='formal'&&(batchId!==null||current||suite==='formal-2.0');
    let deliveredCases=0;
    let timeoutCases=0;
    let repeatedCases=0;
    const deliveredResults:{scenarioId:string;dimension:string;totalScore:number}[]=[];
    const results=cases.flatMap(task=>{
      const attempts=group.filter(r=>r.caseId===task.id&&!r.measurementIssue);
      if(!attempts.length)return [];
      if(strictFirstAttempt){
        if(attempts.length>1)repeatedCases+=1;
        const first=attempts[0];
        if(first.score?.totalScore==null)return [];
        if(first.delivered){
          deliveredCases+=1;
          deliveredResults.push({scenarioId:task.id,dimension:'office',totalScore:first.score.totalScore});
        }
        if(first.timeLimited)timeoutCases+=1;
        return [{scenarioId:task.id,dimension:'office',totalScore:first.score.totalScore}];
      }
      if(attempts.some(r=>r.score?.totalScore==null))return [];
      const average=attempts.reduce((sum,r)=>sum+r.score!.totalScore!,0)/attempts.length;
      const deliveredAttempts=attempts.filter(r=>r.delivered);
      if(deliveredAttempts.length){
        deliveredCases+=1;
        const deliveredAvg=deliveredAttempts.reduce((sum,r)=>sum+r.score!.totalScore!,0)/deliveredAttempts.length;
        deliveredResults.push({scenarioId:task.id,dimension:'office',totalScore:deliveredAvg});
      }
      if(attempts.every(r=>r.timeLimited))timeoutCases+=1;
      return [{scenarioId:task.id,dimension:'office',totalScore:average}];
    });
    const score=computeDifficultyWeightedDimAvgs(results,difficulty,undefined,overrides).get('office')??null;
    const deliveredQualityScore=computeDifficultyWeightedDimAvgs(deliveredResults,difficulty,undefined,overrides).get('office')??null;
    const deliveryRate=results.length?Number((deliveredCases/results.length).toFixed(4)):null;
    const measured=group.filter(run=>!run.measurementIssue);
    const profileSet=new Set(measured.map(run=>run.profile));
    const verifiedProfile=compositeEvidence&&profileSet.size===1?measured[0]?.profile:undefined;
    return {product:group[0].product,imageId:group[0].imageId,cohort:group[0].cohort,batchId,difficultyVersion,requestProfile:group[0].requestProfile,repeatedCases,
      attempts:group.length,measuredCases:results.length,verifiedProfile,
      requiredCases:cases.length,deliveredCases,timeoutCases,deliveryRate,deliveredQualityScore,
      measuredSubsetScore:score,officeScore:results.length===cases.length?score:null};
  });
  const requests = await fs.readdir(config.officeDataRoot, {withFileTypes: true}).catch((error:NodeJS.ErrnoException)=>{
    if(error.code==='ENOENT')return [];
    throw error;
  });
  const modelRequests: any[] = await readEvidence(requests, async item => {
    if(!item.isDirectory()||!REQUEST_DIR_RE.test(item.name))return;
    const directory=path.join(config.officeDataRoot,item.name);
    const names=await fs.readdir(directory);
    if(!names.includes('request.json'))return;
    const request=JSON.parse(await fs.readFile(path.join(directory,'request.json'),'utf8'));
    if(!cases.some(task=>task.id===request.caseId))return;
    const failure=names.includes('failure.json')?JSON.parse(await fs.readFile(path.join(directory,'failure.json'),'utf8')):null;
    const linked=names.includes('execution-link.json')?JSON.parse(await fs.readFile(path.join(directory,'execution-link.json'),'utf8')):null;
    const limit=names.includes('task-time-limit.json')?JSON.parse(await fs.readFile(path.join(directory,'task-time-limit.json'),'utf8')):null;
    const invalidCall=names.includes('invalid-tool-call.json')?JSON.parse(await fs.readFile(path.join(directory,'invalid-tool-call.json'),'utf8')):null;
    const truncatedAns=names.includes('truncated-answer.json')?JSON.parse(await fs.readFile(path.join(directory,'truncated-answer.json'),'utf8')):null;
    const fileRun=linked?.status===0?path.basename(String(linked.stdout).trim()):limit?.fileRun??invalidCall?.fileRun??truncatedAns?.fileRun??null;
    const record=fileRun?runs.find(run=>run.id===fileRun):undefined;
    const replay=runs.find(run=>run.replayRequestId===item.name);
    if(release&&!record&&!replay&&(typeof request.fileReleaseSha256!=='string'||!releaseHashes!.has(request.fileReleaseSha256)))return;
    const errorMessage=String(failure?.message??'');
    const failureState=/prompt \(\d+ tokens\).*context \(\d+\)|context_length_exceeded/.test(errorMessage)?'context_overflow':
      /server_error|Model API error (?:5\d\d|429)/.test(errorMessage)?'provider_error':'execution_error';
    return {id:item.name,caseId:request.caseId,model:request.name,batchId:request.batchId??null,
      receiptSha256:record?.receiptSha256??null,evaluationSha256:record?.evaluationSha256??null,
      reviewRunId:record?.reviewRunId??null,score:record?.measurementIssue?null:record?.score?.totalScore??null,
      state:replay?'adapter_replay':record?.measurementIssue?'invalid_measurement':limit&&record?'model_time_limit':invalidCall&&record?'invalid_tool_call':truncatedAns&&record?'truncated_answer':failure?failureState:record?.receiptSha256?'delivered':record?.reason==='no deliverable produced'?'no_deliverable':names.includes('response.json')?'response_received':'no_final_record',
      httpStatus:failure?Number(String(failure.message).match(/Model API error (\d{3})/)?.[1])||null:null,
      fileRun,replayedFileRun:replay?.id};
  });
  const baselineScores=new Map<string,Record<string,number>>();
  for(const r of runs){
    if(r.cohort!=='pairedBaseline'||!r.caseId||r.measurementIssue||r.score?.totalScore==null)continue;
    const scores=baselineScores.get(r.caseId)??{};
    scores[r.product]=r.score.totalScore;
    baselineScores.set(r.caseId,scores);
  }
  const displayedCases=expanded?reportCases.map(task=>({...task,calibration:baselineScores.get(task.id)})):reportCases;
  return {dimension:'office',suite,heldCases,formalEligible:Boolean(release),includedInOverallScore:false,releaseHash,
    difficultyBindings:release?.cases.map(({id,manifestSha256})=>({id,manifestSha256})),
    ...(releaseHashes?{releaseHashes:[...releaseHashes]}:{}),
    release:release&&{version:release.version,sha256:releaseHash,separateCases:release.separateCases,
      ...(expanded?{originalPoolCalibration:release.calibrationSummary,
        retainedCases:release.cases.filter(c=>c.split==='historical').length,
        newCases:release.cases.filter(c=>c.split!=='historical').length,
        heldOutCases:release.cases.filter(c=>c.split==='holdout').length}:{calibrationSummary:release.calibrationSummary})},
    weighting:suite==='formal-2.1.3'?'New D1 batches use frozen source weights (1 + D for calibrated cases). Earlier batches retain their original weights. First valid attempt per case.':current||suite==='formal-2.0'?'60 cases stratified 12/24/18/6 (20%/40%/30%/10%); ZXBench easy=1, medium=1.5, hard=2, adversarial=2.5. Formal runs score chronological first valid attempt per case.':suite==='formal-1.2'?'24 original cases use author-assigned difficulty. Retained cases keep their previous bands.':expanded?'Historical bands for 1.0. Preregistered bands for 30 additions. ZXBench easy=1, medium=1.5, hard=2.':release?'Frozen paired difficulty bands; ZXBench easy=1, medium=1.5, hard=2.':suite==='v2'?'ZXBench difficulty weights; WorkBuddy source labels and provisional medium for SpreadsheetBench refresh tasks. Repeated valid measurements are averaged within case.':'Equal case weights for the development suite; repeated measurements averaged within case.',cases:displayedCases,modelScores,runs,modelRequests};
}
