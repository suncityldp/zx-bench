import type { GenerationDiagnostics } from '@zxbench/types';

export type FailureKind = 'infrastructure' | 'scoring_unmeasured' | 'invalid_submission' | 'protocol' | 'timeout' | 'tool_execution' | 'task' | 'none';
export type MeasurementState = 'complete' | 'task_failed' | 'invalid_submission' | 'environment_error' | 'scoring_unmeasured' | 'missing';
export interface MeasurementRow {
  scenarioId: string; totalScore: number; environmentError?: boolean | null; humanReviewRequired?: boolean;
  evidence?: unknown; outputMetadata?: unknown; axisEvidence?: unknown;
  modelOutput?: string | null; codeExtractionFailed?: boolean; measurement?: unknown;
}
export function readMeasurementEvidence(value: unknown): string[] {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return [value as string]; }
  }
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function recordedCandidateLimit(markers: string[]): 'timeout' | 'reasoning_budget' | undefined {
  if (markers.some(marker => /^HARD_TIME_LIMIT:/i.test(marker))) return 'timeout';
  if (markers.some(marker => /^REASONING_TOKEN_BUDGET:/i.test(marker))) return 'reasoning_budget';
  return undefined;
}

export function graderFailureReason(markers:string[]){
 if(markers.some(e=>e.startsWith('GRADING_UNAVAILABLE: GRADER_PROCESS_FAILED')))return 'grader_process_failed';
 if(markers.includes('GRADING_UNAVAILABLE: PYTHON_RUNTIME_UNAVAILABLE'))return 'python_runtime_unavailable';
 return undefined;
}

export function scoringBlocker(markers: string[]): 'semantic_certificate_required' | 'judge_result_unavailable' | undefined {
  if (markers.includes('GRADING_UNAVAILABLE: PENDING_EXACT_ANSWER_CERTIFICATE')) return 'semantic_certificate_required';
  if (markers.some(line => /^(?:JUDGE_UNAVAILABLE|GRADING_UNAVAILABLE: (?:semantic rubric|proof rubric|semantic final-answer|semantic meaning review|failed Judge)\b)/i.test(line)))
    return 'judge_result_unavailable';
  return undefined;
}

export function storedObject(value: unknown): Record<string, any> {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return {}; } }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}
/** Evidence first: a low score or empty answer alone never establishes infrastructure causation. */
// node:sqlite returns SQLite booleans as integers. Prisma converts them before reading.
export function measurementFlag(value: unknown): boolean {
  return value === true || value === 1;
}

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
  const markers = readMeasurementEvidence(row.evidence);
  const missing=markers.includes('RESULT_MISSING');
  const interrupted=diagnostics.some(d=>['request_error','stream_eof','stream_idle','caller_cancel'].includes(d.stopSource));
  const limit = recordedCandidateLimit(markers);
  const timeout = limit === 'timeout' || trace.terminationReason === 'timeout' || diagnostics.some(d => d.stopSource === 'hard_timeout');
  const protocol = trace.terminationReason === 'protocol_error';
  const toolLimit = ['tool_timeout','tool_output_limit'].includes(trace.terminationReason);
  const limited=meta.finishReason==='length'||meta.truncated===true||timeout||protocol||limit==='reasoning_budget';
  const executed=events.length>0||trace.turns?.some((t:any)=>t.calls?.length)||Object.keys(trace).length>0&&Object.values(storedObject(row.axisEvidence)).includes('verified');
  const noCode=markers.some(e=>/^No code found in output$|^INVALID_SUBMISSION:/.test(e));
  const blocker = scoringBlocker(markers);
  const explicitInfrastructure = markers.some(e => /^(?:ENVIRONMENT_ERROR:|Evaluation failed:)/i.test(e));
  const legacyFailure=typeof trace.failure==='string'&&/^(?:SELECTED_JSON_UNIQUE_GRADER_FAILED|SOURCE11_UNIQUE_GRADER_FAILED)(?::|$)/.test(trace.failure);
  const graderFailure=graderFailureReason(markers)??(legacyFailure&&measurementFlag(row.environmentError)?'grader_process_failed':undefined);
  const environmentFailure = !!graderFailure || explicitInfrastructure || measurementFlag(row.environmentError) && !blocker;
  const gradingUnavailable = Boolean(blocker) || markers.some(e => /^(?:No evaluator found|GRADING_UNAVAILABLE:|EXECUTION_VERIFIER_UNAVAILABLE:)/i.test(e));
  const noAnswer=typeof row.modelOutput==='string'&&!row.modelOutput.trim()&&!executed;
  // A completed grader finding no submission is a measured failure even when no code could execute.
  const invalid=!missing&&!environmentFailure&&!gradingUnavailable&&!interrupted&&!limited&&(noCode||noAnswer);
  const unmeasured = !invalid&&(gradingUnavailable||interrupted || measurementFlag(row.humanReviewRequired) || meta.humanReviewRequired === true
    || criteria.some(c=>c.critical===true&&c.status==='unmeasured')
    || (axis.length > 0 && axis.every(a => a === 'unmeasured')));
  const toolFailures = events.filter(e => e.ok === false || (e.exitCode != null && e.exitCode !== 0) || e.timedOut || e.outputLimitExceeded).length;
  const kind: FailureKind = environmentFailure ? 'infrastructure' : invalid ? 'invalid_submission' : unmeasured ? 'scoring_unmeasured'
    : protocol ? 'protocol' : timeout ? 'timeout' : toolLimit || toolFailures && row.totalScore < 60 ? 'tool_execution'
    : row.totalScore < 60 ? 'task' : 'none';
  const measured = !missing&&!environmentFailure && !unmeasured;
  const state:MeasurementState=missing?'missing':environmentFailure?'environment_error':invalid?'invalid_submission':unmeasured?'scoring_unmeasured'
    :kind!=='none'||row.totalScore<100||criteria.some(c=>c.status==='fail')?'task_failed':'complete';
  const reason=missing?'result_missing':invalid?noCode?'required_code_absent':'no_submission':
    graderFailure ?? (environmentFailure ? interrupted ? 'generation_interrupted' : 'explicit_environment_failure'
      : blocker ?? (interrupted?'generation_interrupted':unmeasured?'grading_evidence_incomplete':state==='task_failed'?'task_not_fully_satisfied':'grading_complete'));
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
export function summarizeMeasurements(rows: MeasurementRow[], scope: number | readonly string[]) {
  if (new Set(rows.map(r=>r.scenarioId)).size !== rows.length) throw Error('MEASUREMENT_DUPLICATE_SCENARIO');
  const planned = typeof scope === 'number' ? null : new Set(scope);
  const expected = typeof scope === 'number' ? scope : scope.length;
  if (!Number.isSafeInteger(expected) || expected < 0 || (planned && planned.size !== expected)) {
    throw Error('MEASUREMENT_INVALID_SCOPE');
  }
  const included = planned ? rows.filter(row => planned.has(row.scenarioId)) : rows;
  const outOfScopeScenarioIds = planned ? rows.filter(row => !planned.has(row.scenarioId)).map(row => row.scenarioId).sort() : [];
  const completed = included.length;
  const missing = Math.max(0, expected - completed);
  const excess = Math.max(0, completed - expected);
  const items = included.map(inspectMeasurement);
  const measured = items.filter(item => item.measured).length;
  const byKind = Object.fromEntries((['infrastructure','scoring_unmeasured','invalid_submission','protocol','timeout','tool_execution','task','none'] as FailureKind[])
    .map(kind => [kind, items.filter(i=>i.kind===kind).length]));
  const observed = items.filter(i=>i.protocolObserved);
  const byState=Object.fromEntries((['complete','task_failed','invalid_submission','environment_error','scoring_unmeasured','missing'] as MeasurementState[]).map(state=>[state,items.filter(i=>i.state===state).length]));
  byState.missing += missing;
  const byReason:Record<string,number>={};
  for(const item of items)if(!item.measured)byReason[item.reason]=(byReason[item.reason]??0)+1;
  if(missing)byReason.result_missing=(byReason.result_missing??0)+missing;
  return { version:'measurement-v4', expected, completed, missing, byState, byReason,
    measured, scoringComplete:completed === expected && measured === expected,
    effectiveCoverage:excess ? null : expected ? measured / expected : 0, byKind,
    ...(excess ? { scopeMismatch: { excess } } : {}),
    ...(outOfScopeScenarioIds.length ? { outOfScopeScenarioIds } : {}),
    protocol:{observed:observed.length,firstPassValid:observed.filter(i=>i.firstPassProtocolValid).length,
      recovered:observed.filter(i=>i.protocolRecovered).length,firstPassRate:observed.length ? observed.filter(i=>i.firstPassProtocolValid).length/observed.length : null},
    activity:{successfulToolCalls:items.reduce((n,i)=>n+i.successfulToolCalls,0),stateChangedTasks:items.filter(i=>i.stateChanged).length,
      repetitionSignals:items.reduce((n,i)=>n+i.repetitions,0),textObservedTasks:items.filter(i=>i.textObservationAvailable).length} };
}

/** Partial credit can pass the score threshold only when all critical checks pass. */
export function passesTaskThreshold(row: MeasurementRow): boolean {
  const audit = storedObject(storedObject(row.outputMetadata).evaluationAudit);
  const criteria = (Array.isArray(audit.criterionResults) ? audit.criterionResults : []) as Array<{critical?:boolean;status:string}>;
  return row.totalScore >= 60 && inspectMeasurement(row).measured
    && criteria.every(criterion => !criterion.critical || criterion.status === 'pass');
}
