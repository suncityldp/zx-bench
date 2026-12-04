import { inspectMeasurement, storedObject, type MeasurementRow } from './measurement.js';

type Scope = { id: string; dimension: string; grader?: string; expectedVerdict?: string;
  requirements?: unknown };
type State = 'strictPass' | 'partial' | 'verifiedFail' | 'environmentError' | 'untested';
const prefix = 'EXECUTION_EVIDENCE: ';
const int = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** Additive execution diagnosis. Never infer an all-pass result from the numeric score. */
export function summarizeProgrammingExecution(rows: MeasurementRow[], snapshot: Scope[] | undefined) {
  if (!snapshot) return null; // The live bank is not an authoritative historical denominator.
  const scope = snapshot.filter(x => x.dimension === 'program');
  if (!scope.length) return null;
  const byId = new Map(rows.map(x => [x.scenarioId, x]));
  if (byId.size !== rows.length) throw Error('PROGRAM_EXECUTION_DUPLICATE_RESULT');
  if (new Set(scope.map(x => x.id)).size !== scope.length) throw Error('PROGRAM_EXECUTION_DUPLICATE_IN_SCOPE');
  const counts = { strictPass: 0, partial: 0, verifiedFail: 0, environmentError: 0, untested: 0 };
  const reasons: Record<string, number> = {};
  const mark = (state: State, reason: string) => { counts[state]++; reasons[reason] = (reasons[reason] ?? 0) + 1; };
  for (const scenario of scope) {
    const row = byId.get(scenario.id);
    if (!row) { mark('untested', 'missingResult'); continue; }
    const state = inspectMeasurement(row);
    if (state.state === 'environment_error') { mark('environmentError', 'explicitInfrastructure'); continue; }
    if (state.state === 'invalid_submission') { mark('verifiedFail', 'invalidSubmission'); continue; }
    if (!state.measured) { mark('untested', 'scoringUnavailable'); continue; }
    if (scenario.expectedVerdict === 'no_bug') { mark('untested', 'ruleOnlyTask'); continue; }
    const axes = storedObject(row.axisEvidence);
    const audit = storedObject(storedObject(row.outputMetadata).evaluationAudit);
    const runtime = storedObject(audit.runtimeEvaluation);
    const markers = Array.isArray(row.evidence) ? row.evidence
      : typeof row.evidence === 'string' ? (()=>{ try {return JSON.parse(row.evidence);}catch{return [];}})() : [];
    if ((axes.compilation === 'verified' && runtime.compilePassed === false) ||
        (axes.test_pass === 'verified' && Array.isArray(markers) && markers.some(x =>
          typeof x === 'string' && x.startsWith('COMPILATION_FAILED: verified compiler failure')))) {
      mark('verifiedFail', 'verifiedCompilationFailure'); continue;
    }
    let passed: number | undefined;
    let total: number | undefined;
    if (axes.test_pass === 'verified' && int(runtime.hiddenTestsTotal) && runtime.hiddenTestsTotal > 0 &&
        int(runtime.hiddenTestsPassed) && int(runtime.hiddenTestsFailed) &&
        runtime.hiddenTestsPassed + runtime.hiddenTestsFailed === runtime.hiddenTestsTotal) {
      passed = runtime.hiddenTestsPassed;
      total = runtime.hiddenTestsTotal;
    } else if (axes.test_pass === 'verified' && scenario.grader === 'project_repair' && Array.isArray(markers)) {
      const req = storedObject(scenario.requirements);
      const declared = Array.isArray(req.hiddenTests) ? req.hiddenTests : [];
      const wanted = declared.map(x => storedObject(x).description);
      const observed = markers.filter(x => typeof x === 'string' && x.startsWith(prefix))
        .map(x => storedObject(x.slice(prefix.length))).filter(x => x.kind === 'hidden_test');
      const ids = new Set(observed.map(x => x.description));
      if (wanted.length && new Set(wanted).size === wanted.length &&
          wanted.every(x => typeof x === 'string' && x.length > 0 && ids.has(x)) &&
          observed.length === wanted.length &&
          observed.every(x => typeof x.passed === 'boolean' && x.timedOut === false &&
            int(x.exitCode) && x.passed === (x.exitCode === 0))) {
        passed = observed.filter(x => x.passed).length;
        total = wanted.length;
      }
    }
    if (total === undefined || passed === undefined) { mark('untested', 'exactEvidenceMissing'); continue; }
    const criteria = Array.isArray(audit.criterionResults) ? audit.criterionResults : [];
    if (passed === total && criteria.some(x => storedObject(x).critical === true && storedObject(x).status === 'unmeasured')) {
      mark('untested', 'requiredCriterionUnmeasured');
    } else if (passed === total && !criteria.some(x => storedObject(x).critical === true && storedObject(x).status === 'fail')) {
      mark('strictPass', 'allVerifiedHiddenTestsPass');
    } else if (passed > 0) {
      mark('partial', 'partiallySatisfied');
    } else {
      mark('verifiedFail', 'noVerifiedHiddenTestsPass');
    }
  }
  const measured = counts.strictPass + counts.partial + counts.verifiedFail;
  return { policy: 'coding-execution-evidence-v1', expected: scope.length, measured, counts, reasons,
    strictPassRateAmongMeasured: measured ? counts.strictPass / measured : null,
    measurementCoverage: measured / scope.length };
}
