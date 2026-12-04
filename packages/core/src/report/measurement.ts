import type { GenerationDiagnostics } from '@zxbench/types';

export type FailureKind = 'infrastructure' | 'scoring_unmeasured' | 'invalid_submission' | 'protocol' | 'timeout' | 'tool_execution' | 'task' | 'none';
export type MeasurementState = 'complete' | 'task_failed' | 'invalid_submission' | 'environment_error' | 'scoring_unmeasured' | 'missing';
export interface MeasurementRow {
  scenarioId: string; totalScore: number; environmentError?: boolean | null; humanReviewRequired?: boolean;
  evidence?: unknown; outputMetadata?: unknown; axisEvidence?: unknown;
  modelOutput?: string | null; codeExtractionFailed?: boolean; measurement?: unknown;
}
export function storedObject(value: unknown): Record<string, any> {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return {}; } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}
/** Evidence first: a low score or empty answer alone never establishes infrastructure causation. */
export function inspectMeasurement(row: MeasurementRow) {
  const meta = storedObject(row.outputMetadata);
  const trace = storedObject(meta.executionWorldTrace ?? meta.shellExecutionTrace ?? meta.agentLoopTrace ?? meta.agentLoop);
  const diagnostics = (Array.isArray(meta.generationDiagnostics) ? meta.generationDiagnostics : []) as GenerationDiagnostics[];
  const events: any[] = Array.isArray(trace.events) ? trace.events : [];
  const axis = Object.values(storedObject(row.axisEvidence));
  const audit=storedObject(meta.evaluationAudit);
  const criteria:any[]=Array.isArray(audit.criterionResults)?audit.criterionResults:[];
  // A deadline declaration establishes timing, not the requested task outcome.
  // Keep numeric scores and measured/failure states; withhold only unsupported
  // all-deadline passing completion claims. Other criteria are still declarations.
  const deadlineOnlyCriteria=criteria.length>0&&criteria.every(c=>c?.id==='hard_time_limit');
  let evidence:any=row.evidence;if(typeof evidence==='string'){try{evidence=JSON.parse(evidence);}catch{evidence=[];}}
  const markers:string[]=Array.isArray(evidence)?evidence.filter(e=>typeof e==='string'):[];
  const missing=markers.includes('RESULT_MISSING');
  const interrupted=diagnostics.some(d=>['request_error','stream_eof','stream_idle','caller_cancel'].includes(d.stopSource));
  const timeout = trace.terminationReason === 'timeout' || diagnostics.some(d => d.stopSource === 'hard_timeout');
  const protocol = trace.terminationReason === 'protocol_error';
  const toolLimit = ['tool_timeout','tool_output_limit'].includes(trace.terminationReason);
  const limited=meta.finishReason==='length'||meta.truncated===true||timeout||protocol;
  const executed=events.length>0||trace.turns?.some((t:any)=>t.calls?.length)||Object.keys(trace).length>0&&Object.values(storedObject(row.axisEvidence)).includes('verified');
  const noCode=markers.some(e=>/^No code found in output$|^INVALID_SUBMISSION:/.test(e));
  const gradingUnavailable=markers.some(e=>/^(?:No evaluator found|GRADING_UNAVAILABLE:|EXECUTION_VERIFIER_UNAVAILABLE:)/i.test(e));
  const noAnswer=typeof row.modelOutput==='string'&&!row.modelOutput.trim()&&!executed;
  // A completed grader finding no submission is a measured failure even when no code could execute.
  const invalid=!missing&&!row.environmentError&&!gradingUnavailable&&!interrupted&&!limited&&(noCode||noAnswer);
  const unmeasured = !invalid&&(gradingUnavailable||interrupted || row.humanReviewRequired === true || meta.humanReviewRequired === true
    || criteria.some(c=>c.critical===true&&c.status==='unmeasured')
    || (axis.length > 0 && axis.every(a => a === 'unmeasured')));
  const toolFailures = events.filter(e => e.ok === false || (e.exitCode != null && e.exitCode !== 0) || e.timedOut || e.outputLimitExceeded).length;
  const kind: FailureKind = row.environmentError ? 'infrastructure' : invalid ? 'invalid_submission' : unmeasured ? 'scoring_unmeasured'
    : protocol ? 'protocol' : timeout ? 'timeout' : toolLimit || toolFailures && row.totalScore < 60 ? 'tool_execution'
    : row.totalScore < 60 ? 'task' : 'none';
  const measured = !missing&&!row.environmentError && !unmeasured;
  const state:MeasurementState=missing?'missing':row.environmentError?'environment_error':invalid?'invalid_submission':unmeasured?'scoring_unmeasured'
    :kind!=='none'||row.totalScore<100||criteria.some(c=>c.status==='fail')?'task_failed':'complete';
  const reason=missing?'result_missing':invalid?noCode?'required_code_absent':'no_submission':interrupted?'generation_interrupted':row.environmentError?'explicit_environment_failure':unmeasured?'grading_evidence_incomplete':state==='task_failed'?'task_not_fully_satisfied':'grading_complete';
  return { version:'measurement-v4',state,reason,kind, measured,needsCandidateGeneration:state==='missing',
    completionPolicyVersion:'task-criteria-required-v1',
    fullSuccess:!measured?null:state!=='complete'?false:criteria.length&&!deadlineOnlyCriteria?criteria.every(c=>c.status==='pass'):null,
    protocolObserved: typeof trace.firstPassProtocolValid === 'boolean',
    firstPassProtocolValid: trace.firstPassProtocolValid, protocolRecovered: trace.protocolRecovered === true,
    successfulToolCalls: events.filter(e => e.ok === true || (e.exitCode === 0 && !e.timedOut)).length,
    toolFailures, stateChanged: trace.stateChanged === true,
    repetitions: diagnostics.reduce((n,d) => n + (d.repetitions?.length ?? 0),0),
    nonWhitespaceChars: diagnostics.reduce((n,d) => n + (d.observedNonWhitespaceChars?.answer ?? 0) + (d.observedNonWhitespaceChars?.reasoning ?? 0),0),
    // Text growth, accepted tool calls, state change and verified checkpoints are separate signals.
    textObservationAvailable: diagnostics.some(d => d.observedNonWhitespaceChars != null) };
}
export function summarizeMeasurements(rows: MeasurementRow[], expected: number) {
  if (new Set(rows.map(r=>r.scenarioId)).size !== rows.length) throw Error('MEASUREMENT_DUPLICATE_SCENARIO');
  const items = rows.map(inspectMeasurement);
  const byKind = Object.fromEntries((['infrastructure','scoring_unmeasured','invalid_submission','protocol','timeout','tool_execution','task','none'] as FailureKind[])
    .map(kind => [kind, items.filter(i=>i.kind===kind).length]));
  const observed = items.filter(i=>i.protocolObserved);
  const byState=Object.fromEntries((['complete','task_failed','invalid_submission','environment_error','scoring_unmeasured','missing'] as MeasurementState[]).map(state=>[state,items.filter(i=>i.state===state).length]));
  byState.missing+=Math.max(0,expected-rows.length);
  return { version:'measurement-v4', expected, completed:rows.length, missing:Math.max(0,expected-rows.length),byState,
    measured:items.filter(i=>i.measured).length, scoringComplete:rows.length===expected && items.every(i=>i.measured),
    effectiveCoverage:expected ? items.filter(i=>i.measured).length/expected : 0, byKind,
    protocol:{observed:observed.length,firstPassValid:observed.filter(i=>i.firstPassProtocolValid).length,
      recovered:observed.filter(i=>i.protocolRecovered).length,firstPassRate:observed.length ? observed.filter(i=>i.firstPassProtocolValid).length/observed.length : null},
    activity:{successfulToolCalls:items.reduce((n,i)=>n+i.successfulToolCalls,0),stateChangedTasks:items.filter(i=>i.stateChanged).length,
      repetitionSignals:items.reduce((n,i)=>n+i.repetitions,0),textObservedTasks:items.filter(i=>i.textObservationAvailable).length} };
}
