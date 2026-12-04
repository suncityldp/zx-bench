import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {FastifyInstance} from 'fastify';

export const REVIEWED_PROGRAM_REPORT_VERSION='review-bound-program-completion-v1';
// Delivery version only: the35 sealed semantic judgments stay on their original revision.
export const REVIEWED_PROGRAM_RUNTIME4152_VERSION='review-bound-program-completion-v1-runtime-4152';
const PREVIOUS_AGENT_VERSION='review-bound-program-completion-v1-runtime-20261028';
const PREVIOUS_CURRENT_VERSION='review-bound-program-completion-v1-runtime-20261027';
export const REVIEWED_PROGRAM_CURRENT_VERSION='review-bound-program-completion-v1-runtime-20261028-agent';
const currentDeliveryPath=runtimeResource('data/evidence/runagent-current-source-integration-20261028/v1/saved35-current-admission.json');
const currentDeliveryPin='89091c5c75949f61b705d773b76b7fdbedca3c76cbd3ecf4a6580e0a213505a2';
const runtime4152ReceiptPath=runtimeResource('data/evidence/program-revision-admission-20261023/v1/verification-v2.json');
const runtime4152ReceiptPin='0a8af2e7d971a318097e212ad82f3c94a3ba465684fbf7553c57ee06ffaf68b9';
const budgetCompatibilityPath=runtimeResource('data/evidence/native-budget-journal-20261024/v1/exact-report-compatibility.json');
const budgetCompatibilityPin='7bd1b58aac9b8c915d3af9f976ce438ce0fbcfa96f84804ef0769583fc2d36f3';
const factualCompatibilityPath=runtimeResource('data/evidence/original60-factual-evidence-20261024/v1/exact-report-compatibility.json');
const factualCompatibilityPin='77e7e5c69c67112e0624db14e0644ed0aa968ac3786f70796b9bffdeef6c3151';
const judgeCompatibilityPath=runtimeResource('data/evidence/judge-output-protocol-20261024/v1/exact-report-compatibility.json');
const judgeCompatibilityPin='c4242f996ba7e23fa157094b4c2e84e7be439929400919fce1bcf5a6e06cad4e';
const evidenceRoot=runtimeResource('data/evidence/reviewed-program-completion-20261023/v1');
const receiptPath=`${evidenceRoot}/verification.json`;
const receiptPin='6598b21655b6b44d0bcb3e3025af24fc123d6aedf46845df570b6470f3eb1cb3';
const revisionPath=`${evidenceRoot}/reason-clarity/rejudgment.json`;
const revisionPin='0ecc63efaa5a30832782e3c056fe5e6e24d51f5c80d5c83bc4fa6571a56439b0';
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const recordHash=(v:unknown)=>sha(JSON.stringify(v));
const fail=()=>{throw Error('REVIEWED_COMPLETION_EVIDENCE_CHANGED');};
export function reviewedSourceHash(value:any):string {
  const sorted=(x:any):any=>Array.isArray(x)?x.map(sorted):x&&typeof x==='object'
    ?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b,'en')).map(([k,v])=>[k,sorted(v)])):x;
  return recordHash(sorted(JSON.parse(JSON.stringify(value))));
}

/** Internal projection after fixed-pin controller evidence loading, never an upload API.
 * No arbitrary model run can borrow these reviewed software-control verdicts. */
export function projectReviewedProgramReport(revision:any,currentSources:any[],provenance:any) {
  if(revision?.policyId!==REVIEWED_PROGRAM_REPORT_VERSION||revision.rows?.length!==35||revision.units?.length!==5)fail();
  const sources=new Map(currentSources.map(s=>[s.id,s]));
  const unitIds=new Set<string>(),ids=new Set<string>();
  for(const unit of revision.units) {
    if(unitIds.has(unit.sourceId)||!sources.has(unit.sourceId)||reviewedSourceHash(sources.get(unit.sourceId))!==unit.taskHash)fail();
    unitIds.add(unit.sourceId);
  }
  const rows=revision.rows.map((row:any)=>{
    const r=row.revision,key=`${row.sourceId}/${row.controlId}`,unit=revision.units.find((u:any)=>u.sourceId===row.sourceId);
    if(ids.has(key)||!unit||r?.version!==REVIEWED_PROGRAM_REPORT_VERSION||r.sourceId!==row.sourceId||r.taskHash!==unit.taskHash||
      !/^[a-f0-9]{64}$/.test(r.answerSha256)||r.answerSha256!==row.semanticReview?.answerSha256||
      r.measured!==true||typeof r.fullSuccess!=='boolean'||r.completeTaskScore!==(r.fullSuccess?100:0)||
      r.state!==(r.fullSuccess?'complete_pass':'complete_failure')||
      r.legacy?.resultHash!==row.originalRawResultHash||r.legacy.runtimeRecordHash!==row.originalRuntimeRecordHash||
      r.formalGoldAutomaticallyGranted!==false||row.semanticReview?.humanAttestation!==false||
      row.semanticReview?.reviewerKind!=='codex_agent'||!Number.isFinite(r.legacy.totalScore))fail();
    ids.add(key);
    return {sourceId:row.sourceId,controlId:row.controlId,answerSha256:r.answerSha256,
      legacyScore:r.legacy.totalScore,completionScore:r.completeTaskScore,fullSuccess:r.fullSuccess,
      state:r.state,reasonCode:r.reason,reviewerKind:'codex_agent',humanAttestation:false,
      originalResultSha256:row.originalRawResultHash,originalRuntimeRecordSha256:row.originalRuntimeRecordHash};
  });
  if(new Set(rows.map((r:any)=>r.sourceId)).size!==5||rows.filter((r:any)=>r.fullSuccess).length!==12)fail();
  return {
    schema:'zxbench-reviewed-software-completion-report-v1',revision:REVIEWED_PROGRAM_REPORT_VERSION,
    title:'受审软件成果完整判定报告',scope:'exact_previously_reviewed_software_artifacts',
    explanation:'仅适用于本报告绑定的35份既有软件成果。新完整判定与原评分并列；不改写历史成绩，不用于其他答卷、模型排名或难度估计。',
    provenance,counts:{sourceUnits:5,softwareArtifacts:35,completePass:12,completeFailure:23,unmeasured:0,
      newCandidateHTTP:0,newScorerCalls:0,newContainerStarts:0},
    scoreMeaning:'二元完整任务判定；0表示该受审成果未完成全部要求，不表示模型能力实测为0。',
    rows,qualification:{genericProgramGraderQualified:false,formalGoldGranted:false,formalCalibrationAdopted:false,
      independentTrainingBasesQualified:0,modelDifficultyMeasured:false,rankingEligible:false,formalPhase2Complete:false},
    privacy:{profile:'reviewed-software-allowlist-v1',rawAnswersIncluded:false,rawPromptsIncluded:false,
      privateReferencesIncluded:false,localPathsIncluded:false},
  };
}

/** Recheck pins on every request: no persistent pass cache and no request-supplied paths or labels. */
export async function loadReviewedProgramReport(deliveryRevision=REVIEWED_PROGRAM_REPORT_VERSION) {
  if(deliveryRevision!==REVIEWED_PROGRAM_REPORT_VERSION&&deliveryRevision!==REVIEWED_PROGRAM_RUNTIME4152_VERSION&&deliveryRevision!==REVIEWED_PROGRAM_CURRENT_VERSION&&deliveryRevision!==PREVIOUS_CURRENT_VERSION&&deliveryRevision!==PREVIOUS_AGENT_VERSION)fail();
  const pinned=(p:string,pin:string)=>{
    const bytes=fs.readFileSync(p);if(sha(bytes)!==pin)fail();return JSON.parse(bytes.toString('utf8'));
  };
  const receipt=pinned(receiptPath,receiptPin),revision=pinned(revisionPath,revisionPin);
  const isExactCurrent=deliveryRevision===REVIEWED_PROGRAM_CURRENT_VERSION;
  const currentAdmission=isExactCurrent?pinned(currentDeliveryPath,currentDeliveryPin):null;
  if(receipt.rejudgmentSha256!==revisionPin||receipt.formalGoldAdoptions!==0||receipt.formalPhase2Complete!==false)fail();
  const manifest=pinned(`${evidenceRoot}/evidence-manifest.json`,receipt.evidenceManifestSha256);
  if(!Array.isArray(manifest.files)||!manifest.files.length)fail();
  for(const entry of manifest.files)if(sha(fs.readFileSync(entry.path))!==entry.sha256)fail();
  for(const [name,pin] of [['policy-independent-review.json',receipt.policyIndependentReviewSha256],
    ['implementation-independent-review.json',receipt.implementationIndependentReviewSha256]]) {
    pinned(`${evidenceRoot}/sealed/${name}`,pin);
  }
  // Inputs contain actual sealed review files, original runtime and compiler qualification.
  for(const input of revision.inputs) {
    if(isExactCurrent&&input.path.replaceAll('\\','/').endsWith('/data/scenarios/benchmark.json')) {
      // This archived report uses five exact sources, not unrelated bank rows.
      // The live five sources are also checked again by the final projection.
      if(currentAdmission.sourceInputBinding!=='exact_five_source_snapshots')fail();
      const subset=pinned(currentAdmission.currentSourceSubset.path,currentAdmission.currentSourceSubset.sha256);
      if(subset.rows.length!==revision.units.length||new Set(subset.rows.map((s:any)=>s.id)).size!==revision.units.length||
        subset.rows.some((s:any)=>reviewedSourceHash(s)!==revision.units.find((u:any)=>u.sourceId===s.id)?.taskHash))fail();
    } else pinned(input.path,input.sha256);
  }
  for(const input of revision.implementation) {
    if(sha(fs.readFileSync(new URL(input.path)))!==input.sha256)fail();
  }
  const runtimeRef=revision.inputs.find((i:any)=>i.path.replaceAll('\\','/').endsWith('/original20-reviewed-runtime-20261023/v1/runtime-results.json'));
  if(!runtimeRef||runtimeRef.sha256!==revision.originalRuntimeUnchangedSha256)fail();
  const runtime=pinned(runtimeRef.path,runtimeRef.sha256);
  for(const row of revision.rows) {
    const original=runtime.results.find((r:any)=>r.sourceId===row.sourceId&&r.controlId===row.controlId);
    if(!original||recordHash(original)!==row.originalRuntimeRecordHash||recordHash(original.result)!==row.originalRawResultHash||
      original.answerSha256!==row.revision.answerSha256)fail();
  }
  // Native TS source files and actual compiler remain part of the selected qualification.
  const typeRef=revision.inputs.find((i:any)=>i.path.replaceAll('\\','/').endsWith('/typescript/qualification.json'));
  if(!typeRef)fail();
  const types=pinned(typeRef.path,typeRef.sha256);
  if(sha(fs.readFileSync(types.compiler.path))!==types.compiler.sha256)fail();
  for(const row of types.results)if(row.executedCompiler&&sha(fs.readFileSync(row.file))!==row.sourceCodeSha256)fail();
  const config=JSON.parse(fs.readFileSync(new URL('../../../NEXT_CORE_BUILD.json',import.meta.url),'utf8'));
  // The old route retains its exact original build pin and remains revoked after drift.
  // Separate delivery binds an explicit fixed chain of exact builds. Each link
  // independently checks the executable diff; no version-range admission.
  const delivery=(isExactCurrent||deliveryRevision===REVIEWED_PROGRAM_RUNTIME4152_VERSION)
    ?pinned(runtime4152ReceiptPath,runtime4152ReceiptPin):null;
  let selected=delivery?delivery.build?.selection:receipt.selectedCoreBuildUnchanged;
  if(delivery&&(delivery.issue!=='NEXT-PROGRAM-PROSPECTIVE-REVISION-LEGACY-ADMISSION-001'||
    delivery.selectedEvaluatorVersion!=='4.15.2'||delivery.formalGoldAdoptions!==0||
    delivery.formalPhase2Complete!==false||delivery.originalSourcesStillAdmitted!==5))fail();
  if(isExactCurrent) {
    const admission=currentAdmission;
    const actualConfigPath=new URL('../../../NEXT_CORE_BUILD.json',import.meta.url);
    if(admission.version!=='exact-current-report-delivery-v1'||admission.deliveryRevision!==deliveryRevision||
      admission.semanticJudgmentsChanged!==false||admission.newGraderCalls!==0||
      admission.formalGoldGranted!==false||admission.formalPhase2Complete!==false||
      sha(fs.readFileSync(actualConfigPath))!==admission.selectedConfig.sha256||
      recordHash(config)!==recordHash(admission.selection))fail();
    pinned(admission.comparison.path,admission.comparison.sha256);
    pinned(admission.prior35Projection.path,admission.prior35Projection.sha256);
    selected=admission.selection;
  }
  let budgetCompatibility=false,factualCompatibility=false,judgeCompatibility=false;
  const applyExactCompatibility=(compatibility:any,issue:string,allowed:string[],runtimeKey:string)=>{
    const replacement=compatibility.replacementSelection;
    if(compatibility.issue!==issue||
      recordHash(compatibility.originalSelection)!==recordHash(selected)||
      recordHash(compatibility.allowedExecutableChanges)!==recordHash(allowed)||
      compatibility.formalGoldGranted!==false||compatibility.formalPhase2Complete!==false)fail();
    const oldFiles=pinned(selected.buildManifest.path,selected.buildManifest.sha256).files;
    const newFiles=pinned(replacement.buildManifest.path,replacement.buildManifest.sha256).files;
    const comparison=pinned(compatibility.sourceOfComparison.path,compatibility.sourceOfComparison.sha256);
    const runtime=pinned(compatibility[runtimeKey].path,compatibility[runtimeKey].sha256);
    if(!runtime.passed||!runtime.ownServerStopped||!runtime.databaseStorageHashesUnchanged||
      recordHash(comparison.config)!==recordHash(replacement)||recordHash(comparison.changedJs)!==recordHash(allowed)||
      !Array.isArray(oldFiles)||!Array.isArray(newFiles)||oldFiles.length!==newFiles.length)fail();
    // Hash every unchanged runtime JS/asset identity, not merely a version string
    // or the controller's assertion that grading code stayed the same.
    const priorFiles=new Map(oldFiles.map((f:any)=>[f.path,f.sha256]));
    if(priorFiles.size!==oldFiles.length||new Set(newFiles.map((f:any)=>f.path)).size!==newFiles.length)fail();
    for(const file of newFiles) {
      if(!priorFiles.has(file.path))fail();
      if(/\.(js|json|py|mjs)$/.test(file.path)&&!allowed.includes(file.path)&&priorFiles.get(file.path)!==file.sha256)fail();
    }
    return replacement;
  };
  if(delivery&&recordHash(config)!==recordHash(selected)) {
    selected=applyExactCompatibility(pinned(budgetCompatibilityPath,budgetCompatibilityPin),
      'NEXT-BUDGET-JOURNAL-EXACT-REPORT-BUILD-COMPATIBILITY-001',
      ['current-dist/model/generationDiagnostics.js','current-dist/model/requestEvidence.js'],'normalBudgetRuntime');
    budgetCompatibility=true;
    if(recordHash(config)!==recordHash(selected)) {
      selected=applyExactCompatibility(pinned(factualCompatibilityPath,factualCompatibilityPin),
        'NEXT-FACTUAL-DECIMAL-EXACT-REPORT-BUILD-COMPATIBILITY-001',
        ['current-dist/evaluators/hallucinationResistance.js','current-dist/evaluators/reviewedHallucination.js','current-dist/index.js'],'normalFactualRuntime');
      factualCompatibility=true;
      if(recordHash(config)!==recordHash(selected)) {
        selected=applyExactCompatibility(pinned(judgeCompatibilityPath,judgeCompatibilityPin),
          'NEXT-JUDGE-PROTOCOL-EXACT-REPORT-BUILD-COMPATIBILITY-001',
          ['current-dist/judge/index.js','current-dist/judge/integrity.js','current-dist/judge/prompts.js'],'normalJudgeRuntime');
        judgeCompatibility=true;
      }
    }
  }
  if(recordHash(config)!==recordHash(selected))fail();
  const guardUrl=new URL('../../../scripts/next-core-build.mjs',import.meta.url).href;
  const {verifyNextCoreBuild}=await import(guardUrl);
  const build=verifyNextCoreBuild(config);
  if(build.buildManifestSha256!==(delivery?selected.buildManifest.sha256:revision.build.buildManifestSha256)||
    build.verificationReceiptSha256!==(delivery?selected.verificationReceipt.sha256:revision.build.verificationReceiptSha256))fail();
  const bank=JSON.parse(fs.readFileSync(new URL('../../../data/scenarios/benchmark.json',import.meta.url),'utf8'));
  const report=projectReviewedProgramReport(revision,bank,{receiptSha256:receiptPin,revisionSha256:revisionPin,
    originalRuntimeSha256:revision.originalRuntimeUnchangedSha256,
    buildManifestSha256:build.buildManifestSha256,sourceDefinitionsCheckedAtRequest:true,
    ...(delivery?{deliveryBuildReceiptSha256:isExactCurrent?currentDeliveryPin:runtime4152ReceiptPin,originalBuildManifestSha256:revision.build.buildManifestSha256}:{}),
    ...(budgetCompatibility?{budgetJournalCompatibilityReceiptSha256:budgetCompatibilityPin,
      priorDeliveryBuildManifestSha256:delivery.build.selection.buildManifest.sha256}:{}),
    ...(factualCompatibility?{factualDecimalCompatibilityReceiptSha256:factualCompatibilityPin,
      compatibilityScope:'exact_factual_modules_changed_program_judgments_unchanged'}:{}),
    ...(judgeCompatibility?{judgeOutputProtocolCompatibilityReceiptSha256:judgeCompatibilityPin,
      judgeCompatibilityScope:'exact_judge_modules_changed_saved_judgments_unchanged'}:{}),
    ...(isExactCurrent?{exactCurrentDeliveryReceiptSha256:currentDeliveryPin,qualificationScope:'fixed_build_saved35_report_only_no_general_grader_compatibility'}:{}),
    reviewRole:revision.reviewerRole,authenticity:'fixed_local_controller_pins_not_external_identity_authentication'});
  return delivery?{...report,revision:deliveryRevision,
    completionEvidenceRevision:REVIEWED_PROGRAM_REPORT_VERSION}:report;
}

export function registerReviewedProgramReportRoutes(app:FastifyInstance) {
  const base='/api/reviewed-program-completions/:revision/report';
  const handler=(download:boolean)=>async(request:any,reply:any)=>{
    if(request.params.revision!==REVIEWED_PROGRAM_REPORT_VERSION&&request.params.revision!==REVIEWED_PROGRAM_RUNTIME4152_VERSION&&request.params.revision!==REVIEWED_PROGRAM_CURRENT_VERSION&&request.params.revision!==PREVIOUS_CURRENT_VERSION&&request.params.revision!==PREVIOUS_AGENT_VERSION)return reply.code(404).send({error:'REVIEWED_COMPLETION_REVISION_NOT_FOUND'});
    if(Object.keys(request.query??{}).length)return reply.code(400).send({error:'REVIEWED_COMPLETION_QUERY_NOT_ALLOWED'});
    try {
      const report=await loadReviewedProgramReport(request.params.revision);
      reply.header('Cache-Control','no-store');
      if(download) {
        reply.header('Content-Type','application/json; charset=utf-8');
        reply.header('Content-Disposition',`attachment; filename="${report.revision===REVIEWED_PROGRAM_CURRENT_VERSION?'zxbench-reviewed-software-completion-v1-runtime-20261028-agent':report.revision===REVIEWED_PROGRAM_RUNTIME4152_VERSION?'zxbench-reviewed-software-completion-v1-runtime-4152':'zxbench-reviewed-software-completion-v1'}.json"`);
        const payloadJson=JSON.stringify(report);
        return {schema:'zxbench-reviewed-software-envelope-v1',payloadJson,
          integrity:{algorithm:'sha256',payloadSha256:sha(payloadJson),authenticityVerified:false}};
      }
      return {success:true,data:report};
    } catch {
      // No filenames, raw compiler errors, private reviews or stale scores in rejection.
      return reply.code(409).send({error:'REVIEWED_COMPLETION_BINDING_REVOKED',
        message:'当前题目、审核或执行证据与此版本不再匹配，需要重新核验。'});
    }
  };
  app.get(base,handler(false));
  app.get(`${base}/export`,handler(true));
}
