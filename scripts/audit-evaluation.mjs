// Read-only export. No prompts, answers, model credentials or database writes.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {inspectMeasurement,passesTaskThreshold} from '../packages/core/dist/report/measurement.js';
import {computeSourceQuestionDimAvgs} from '../packages/core/dist/sourceQuestionScoring.js';
import {computeWeightedTotal} from '../packages/core/dist/scoring.js';

const sha=text=>createHash('sha256').update(text).digest('hex');
const source=s=>s.benchmarkSource ? s.benchmarkSource.releaseId+'/'+s.benchmarkSource.id : s.id;
const score=x=>Number.isFinite(x)&&x>=0&&x<=100;

export function reviewedBounds(row,review) {
  if(!review)return row.measured?[row.rawScore,row.rawScore]:[0,100];
  if(!row.resultId || review.originalAnswerSha256!==row.answerSha256 ||
    !review.reviewer || !review.basis || !/^[a-f0-9]{64}$/.test(review.evidenceSha256))
    throw Error('Missing or mismatched review evidence: '+row.scenarioId);
  if(review.kind==='range'&&score(review.low)&&score(review.high)&&review.low<=review.high)
    return [review.low,review.high];
  if(review.kind==='unmeasured')return [0,100];
  if(review.kind==='offline_regrade'&&score(review.score))return [review.score,review.score];
  if(review.kind==='new_answer'&&review.generationId&&review.generationId!==row.lineage?.generationId&&
     /^[a-f0-9]{64}$/.test(review.newAnswerSha256)&&score(review.score))return [review.score,review.score];
  throw Error('Invalid review: '+row.scenarioId);
}

function usage(rows) {
  const sum=key=>rows.some(r=>r[key]!=null)?rows.reduce((n,r)=>n+(r[key]??0),0):null;
  const intervals=rows.map(r=>[r.start,r.end]).sort((a,b)=>a[0]-b[0]);
  let activeMs=0,last=0;
  for(const [start,end] of intervals){
    activeMs+=Math.max(0,end-Math.max(start,last));
    last=Math.max(last,end);
  }
  return {count:rows.length,activeMs:rows.length?activeMs:null,
    knownInputTokens:sum('inputTokens'),knownOutputTokens:sum('outputTokens'),
    missingTokens:rows.filter(r=>r.inputTokens==null||r.outputTokens==null).length};
}

export function audit(db,runId,reviews=[]) {
  const {manifest}=db.prepare('SELECT manifest FROM EvalRun WHERE id=?').get(runId);
  const pack=JSON.parse(manifest).benchmarkPack;
  const index=new Map(pack.scenarios.map(s=>[s.id,s]));
  const attempts=[],latest=new Map();
  for(const row of db.prepare('SELECT id,scenarioId,totalScore,environmentError,humanReviewRequired,axisEvidence,evidence,modelOutput,outputMetadata,graderVersion,startedAt,finishedAt FROM ScenarioResult WHERE evalRunId=? ORDER BY finishedAt,id').iterate(runId)){
    if(!index.has(row.scenarioId))throw Error('Unexpected scenario: '+row.scenarioId);
    row.environmentError=Boolean(row.environmentError);
    row.humanReviewRequired=Boolean(row.humanReviewRequired);
    const m=inspectMeasurement(row),meta=JSON.parse(row.outputMetadata),lineage=meta.evaluationAudit?.lineage??null;
    const prev=latest.get(row.scenarioId);
    const kind=lineage?.previousGradingRevisionId?'offline_regrade':!prev?'original':
      lineage?.generationId&&prev.lineage?.generationId&&prev.lineage.generationId!==lineage.generationId?'new_answer':'unknown_repeat';
    const attempt={scenarioId:row.scenarioId,resultId:row.id,kind,lineage,answerSha256:sha(row.modelOutput),
      grader:row.graderVersion,evidenceSha256:sha(row.evidence),rawScore:row.totalScore,
      measured:m.measured,state:m.state,reason:m.reason,fullSuccess:m.fullSuccess,
      fullMarks:m.measured?row.totalScore===100:null,pass:m.measured?passesTaskThreshold(row):null,
      start:+new Date(row.startedAt),end:+new Date(row.finishedAt),inputTokens:meta.inputTokens??null,
      outputTokens:meta.outputTokens??null,tokenSource:meta.tokenUsageSource??null,
      engineCalls:(meta.generationDiagnostics??[]).map(d=>({role:d.role,elapsedMs:d.elapsedMs,usage:d.usage??null,status:d.usageStatus}))};
    latest.set(row.scenarioId,attempt);
    attempts.push(attempt);
  }
  const overlay=new Map(reviews.map(r=>[r.resultId,r]));
  if(overlay.size!==reviews.length)throw Error('Duplicate review');
  const rows=pack.scenarios.map(s=>{
    const r=latest.get(s.id)??{scenarioId:s.id,measured:false,state:'missing'};
    const review=overlay.get(r.resultId);
    if(review)overlay.delete(r.resultId);
    return {...r,source:source(s),bounds:reviewedBounds(r,review),review:review??null};
  });
  if(overlay.size)throw Error('Review does not reference the selected final result');
  const unresolved=rows.filter(r=>r.review?['range','unmeasured'].includes(r.review.kind):!r.measured);
  const missingSources=new Set(rows.filter(r=>!r.measured).map(r=>r.source));
  function total(fn){
    return computeWeightedTotal(computeSourceQuestionDimAvgs(rows.map(r=>({scenarioId:r.scenarioId,
      dimension:index.get(r.scenarioId).dimension,totalScore:fn(r)})),pack.scenarios));
  }
  const finals=[...latest.values()];
  return {runId,packHash:pack.hash,expected:rows.length,measured:rows.filter(r=>r.measured).length,
    fullyMeasured:rows.length>0&&rows.every(r=>r.measured&&!r.review),unresolved:unresolved.length,
    officialInputScore:total(r=>missingSources.has(r.source)?0:r.rawScore),
    reviewBounds:[total(r=>r.bounds[0]),total(r=>r.bounds[1])],
    finalAnswers:usage(finals),storedAttempts:usage(attempts),
    rows,previousAttempts:attempts.filter(r=>r!==latest.get(r.scenarioId))};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,runId,overlay]=process.argv.slice(2);
  if(!file||!runId)throw Error('Usage: node scripts/audit-evaluation.mjs database runId [review.json]');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    console.log(JSON.stringify(audit(db,runId,overlay?JSON.parse(readFileSync(overlay,'utf8')):[])));
  }finally{db.close();}
}
