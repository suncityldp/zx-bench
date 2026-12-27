// Preserve release/audit evidence. Freeze current source separately; never claim
// new human gold or silently rewrite earlier source fingerprints.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const destination = new URL('data/scenarios/runtime-source-snapshot.json', root);
const hash = text => createHash('sha256').update(text).digest('hex');
const read = path => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');
const historicalPaths = ['data/scenarios/execution-review-manifest.json', 'data/scenarios/pr-witness-development.json'];
const historical = historicalPaths.map(path => [path, JSON.parse(read(path))]);
const workflowPaths = ['packages/core/src/audit.ts','packages/core/src/contracts/eligibility.ts','packages/core/src/contracts/knownDefects.ts','packages/core/src/evaluators/worldTrace.ts','packages/core/src/evaluators/worldCheckpoints.ts','packages/core/src/evaluators/semanticFinalAnswer.ts','packages/core/src/execution/worldLoop.ts','packages/types/src/index.ts','scripts/lib/workflow-checkpoints.mjs','scripts/lib/workflow-contract-repairs.mjs','scripts/lib/workflow-read-verification.mjs','scripts/prepare-workflow-runtime.mjs','docker/workflow-contracts/runtime.json','data/scenarios/benchmark.json','data/scenarios/benchmark-meta.json','data/scenarios/benchmark-release.json'];
const toolPaths = ['packages/core/src/evaluators/toolCallTrace.ts','packages/core/src/evaluators/cliCommand.ts','scripts/lib/tool-contract-repairs.mjs','scripts/lib/tool-checkpoints.mjs','scripts/lib/tool-cli-checkpoints.mjs','scripts/lib/execution-task-pack.mjs','scripts/lib/recovery-world-tasks.mjs'];
const visibleContractPaths = ['scripts/lib/workflow-visible-contracts.mjs','scripts/build-tool-world-pilots.mjs','packages/core/src/evaluators/agentTrace.ts'];
const reviewPaths = ['packages/core/src/scoring.ts','packages/core/src/quality.ts','packages/core/src/referenceAnswerReview.ts','packages/core/src/evaluators/exactAnswerLine.ts','packages/core/src/evaluators/mathAnswerFields.ts','packages/core/src/evaluators/ultraBatchPart.ts','packages/core/src/evaluationLab/evidenceExam/index.ts','packages/core/src/evaluationLab/evidenceExam/catalog.ts','apps/server/src/releasedJudgePolicy.ts','packages/core/src/progressiveContext.ts','packages/core/src/referenceAnswerReview.ts','packages/core/src/evaluationLab/examExpansion/index.ts','packages/core/src/evaluationLab/examExpansion/math-candidates.json','packages/core/src/evaluationLab/examPaper/index.ts','apps/server/src/routes/index.ts','scripts/lib/tool-content-delivery-review.mjs','scripts/build-recovery-world-docker.mjs','scripts/build-advanced-cli-docker.mjs'];
const programPaths = ['packages/core/src/evaluators/repairSubmission.ts','packages/core/src/execution/goSubmission.ts','packages/core/src/execution/isolatedGoJson.ts','packages/core/src/execution/typescriptTypeWorker.ts','scripts/revise-program-contracts.mjs','data/scenarios/program-revision-manifest.json'];
const semanticPaths = ['packages/core/src/evaluators/semanticMeaningReview.ts','packages/core/src/evaluators/semanticMeaningReview.test.ts','docs/semantic-meaning-review-v2.md','scripts/freeze-runtime-source-snapshot.mjs'];
const deploymentPaths = ['packages/core/src/execution/imagePreflight.ts','packages/core/src/execution/sessionRunner.ts','packages/core/src/orchestrator.ts','apps/server/src/index.ts','apps/server/src/registerEvaluators.ts','apps/server/src/applicationVersion.ts','scripts/check-docker-images.mjs','scripts/prepare-docker-images.mjs','scripts/export-docker-images.mjs','scripts/configure-server-env.mjs','scripts/check-deployment.mjs','docker/execution-images/runtime.json'];
const bugfixPaths = [
  'packages/core/src/execution/toolWorld.ts','packages/core/src/execution/retailDocker.ts',
  'packages/core/src/agentLoop/loop.ts',
  'data/execution/qualified-quota-v10.json',
  'data/execution/qualified-release-cli-v10/shellLoop.js','data/execution/qualified-release-cli-v10/filesystemAudit.js',
  'data/execution/offline-scoring/execution/sessionRunner.js',
  "apps/server/src/runRecovery.ts","packages/core/src/model/quota.ts","scripts/office_quota.py","scripts/office-quota.mts","apps/server/src/candidateConnection.ts","packages/core/src/evaluators/reviewedHallucination.ts","packages/core/src/evaluators/hallucinationResistance.ts","apps/server/src/modelSecrets.ts","packages/core/src/model/caller.ts","packages/core/src/evaluators/codeRepair.ts","packages/core/src/evaluators/reviewedWorldFacts.ts","scripts/lib/safety-contract-repairs.mjs"];
const optionalResourcePaths = [
  'packages/core/src/evaluators/release040.ts','packages/core/src/evaluationLab/source11Native.ts','packages/core/src/evaluationLab/selectedJson.ts',
  'packages/core/src/judge/instructionBoundary.ts','packages/core/src/judge/integrity.ts',
  'packages/core/src/judge/index.ts','packages/core/src/evaluationLab/prompt040.ts',
  'apps/server/src/releasedBenchmark.ts','apps/server/src/executionQualification.ts',
  'data/release040/benchmark-release.json','data/release040/offline/manifest.json',
  'packages/core/src/evaluators/structuredOutput.ts',
  'scripts/lib/atomic-runtime-json.mjs',
  'data/gold/project-legacy-reference-v8.json',
  'data/gold/project-legacy-qualification-v8/CP-L4-JV-001.json',
  "packages/core/src/evaluators/reviewedProject.ts",
  "data/gold/provision-raw-shell-qualification-v420.json",
  "data/gold/project-legacy-reference-v4.json",
  "data/gold/project-legacy-qualification-v4/CP-L4-GO-002.json",
  "data/gold/project-legacy-qualification-v4/CP-L4-JS-001.json",
  "data/gold/project-legacy-qualification-v4/CP-L4-PY-001.json",
  "data/gold/project-legacy-qualification-v4/CP-L4-PY-002.json",
  "data/gold/project-legacy-qualification-v4/CP-L4-TS-002.json",
  "data/gold/project-legacy-reference-v5.json",
  "data/gold/project-legacy-qualification-v5/CP-L4-CS-002.json",
  "data/gold/project-legacy-qualification-v5/CP-L4-JV-002.json",
  "data/gold/project-legacy-qualification-v5/CP-L4-SH-001.json",
  "data/gold/project-legacy-reference-v6.json",
  "data/gold/project-legacy-qualification-v6/CP-L4-JS-002.json",
  "data/gold/project-legacy-qualification-v6/CP-L4-RS-001.json",
  "data/gold/project-legacy-reference-v7.json",
  "data/gold/project-legacy-qualification-v7/CP-L4-JV-001.json",
  "data/gold/project-legacy-qualification-v7/CP-L4-SQL-001.json",

  'packages/core/src/evaluationLab/evidenceExam/publicSchemaRevision.ts',
  'packages/core/src/evaluators/patchParser.ts', 'packages/core/src/execution/budget.ts',
  'data/gold/project-legacy-reference-v2.json', 'data/execution/native-artifacts-v2.json',
  'data/gold/project-legacy-reference-v3.json', 'data/gold/provision-rollback-qualification-v3.json',
  'data/gold/independent-source-oracles-v3/minimax-regret.json',
  'data/gold/independent-source-oracles-v3/adaptive-ledger.json',
  'data/gold/independent-source-oracles-v3/credential-recoverability.json',
  'data/gold/independent-source-oracles-v3/provenance.json',
  'data/execution/native-worlds/NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001/grade-captured-project-v2.mjs',
  'data/execution/native-worlds/NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001/replay-files-v2.cjs',
  'data/execution/native-worlds/NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001/qualification-v2.json',
  'packages/core/src/evaluators/projectRepair.ts', 'packages/core/src/execution/cRunner.ts',
  'packages/core/src/execution/isolatedJavaJson.ts', 'packages/core/src/execution/isolatedJavascriptJson.ts',
  'data/execution/program-native-artifacts-v5.json',
  'data/execution/program-engineering/grade-captured-project-v7.mjs', 'data/execution/program-engineering/grade-captured-project-v8.mjs',
  'data/gold/project-multimodule-reference-v2.3.json',
  'packages/core/src/evaluationLab/source11Native.ts',
  'packages/core/src/evaluators/reviewedRepair.ts','packages/core/src/execution/isolatedCsharpJson.ts','packages/core/src/execution/bashRunner.ts',
  'data/execution/program-native-artifacts-v4.json',
  'data/execution/program-engineering/grade-captured-project-v4.mjs','data/execution/program-engineering/grade-captured-project-v5.mjs',
  'data/execution/program-engineering/grade-captured-project-v6.mjs','data/execution/program-engineering/grade-captured-project-v6.1.mjs',
  'packages/core/src/evaluators/reviewedInstructionsV7.ts','packages/core/src/evaluators/structuredTextContracts.ts',
  'data/execution/program-native-artifacts-v3.json',
  'data/execution/program-engineering/runtime-v3.mjs','data/execution/program-engineering/grade-captured-project-v3.mjs',
  'data/execution/program-engineering/project-evidence-v3.mjs','data/execution/program-engineering/capture-project-v3.py',
  'data/execution/program-engineering/unittest-witness-v3.py','data/execution/program-engineering/node-witness-v3.mjs',
  'data/execution/program-engineering/grade-captured-project-v3.1.mjs','data/execution/program-engineering/reviewed-hidden-v3/NEXT-PR-AGENT-025.json',
  'scripts/runtime-resource.mjs',
  'scripts/qualified-native-worker.mjs',
  'packages/core/src/evaluationLab/frozenAssets.ts','packages/core/src/evaluationLab/graderProcess.ts',
  'scripts/link-graders.mjs','scripts/verify-grader.py','data/execution/portable-graders.json',
  'scripts/replay-saved-run.mjs','packages/core/src/report/measurement.ts',
  'data/execution/native-worlds/NEXT-SO-SERIALIZER-PROPERTY-IDENTITY-REPAIR-ORIGINAL102-001/candidate-budget.mjs',
  'data/execution/reviewed-dashboards-v2/candidate-budget.mjs',
  'packages/core/src/evaluationLab/source11Native.ts',
  'packages/core/src/evaluators/structuredPythonRuntime.ts',
  'packages/core/src/evaluators/generatedFileOps.ts', 'packages/core/src/evaluators/generatedHtml.ts',
  'packages/core/src/evaluators/generatedXml.ts', 'packages/core/src/evaluators/generatedXsd.ts',
  'packages/core/src/evaluators/yamlDatabaseReviewed.ts',
  'apps/server/src/office/workflow-routes.ts',
  'apps/server/src/goIter17Pack.ts',
  'apps/server/src/releasedBenchmark.ts',
  'data/execution/program-native-artifacts.json', 'data/execution/native-artifacts.json',
  'data/scenarios/released-execution-ids.json',
  'data/execution/program-engineering/runtime.mjs',
  'data/execution/program-engineering/grade-captured-project.mjs',
  'data/scenarios/anchor-pack-66.json', 'data/scenarios/anchor-pack-66-office.json',
  'apps/server/src/office/file-results.ts', 'apps/server/src/officeComposite.ts', 'apps/server/src/scenarioSelection.ts',
  'packages/core/src/model/timeBudget.ts', 'packages/core/src/evaluators/instructionChecklist.ts',
  'scripts/office-anchor-file-run.mts', 'scripts/office-workspace.mts', 'scripts/office_workspace.py', 'scripts/office-file-program.mts', 'scripts/office-loop-guard.mts', 'scripts/office_workspace_hash.py', 'scripts/office_file_candidate.py',
  'scripts/office-extension-judge.mts', 'apps/server/src/registeredCases.ts', 'packages/core/src/report/measurement.ts',
  'scripts/office_receive_delivery.py', 'scripts/office_evaluate_receipt.py', 'scripts/verify_office_2_1.py', 'scripts/verify_office_2_1_2_controls.py','scripts/build_office_release_2_1_2.py','scripts/build_office_release_2_1_3.py','scripts/verify_office_density.py',
  'scripts/office_formula_verifier.py', 'scripts/office_calc_values.py', 'scripts/office_v2_lib.py',
  'scripts/verify_office_2_0.py',
  'scripts/office_deterministic_v2.py', 'scripts/office_recalc_xlsx.py', 'scripts/office_extension_grade.py',
  'apps/server/src/reliability.ts', 'packages/core/src/reliability/metrics.ts', 'packages/core/src/progressiveContext.ts',
  'scripts/audit-evaluation.mjs', 'scripts/paired-confidence.mjs', 'scripts/audit_office_attempts.py',
  'scripts/office_file_timeout.py', 'scripts/office_run_packet.py',
  'data/pilots/dsr-go-v1/six60-pack.json',
  'packages/core/src/evaluators/goSix60.ts',
  'packages/core/src/evaluators/goFreeboard.ts', 'packages/core/src/evaluators/goRequest.ts',
  'packages/core/src/evaluators/goSix.ts', 'packages/core/src/evaluators/goDecisionProfile.ts',
  'packages/core/src/evaluators/goFrontier.ts', 'packages/core/src/model/generationDiagnostics.ts',
  'apps/server/src/go/basaltAdmission.ts',
  'scripts/go-freeboard.py',
  'scripts/prepare-go-engine.py',
  'scripts/prepare-program-images.mjs','scripts/prepare-scoring-images.mjs',
  'data/execution/selected-json-v041.json','data/execution/selected-json.json','data/execution/source11-native.json','packages/core/src/evaluationLab/selectedJson.ts','data/office/file-release-1.2.json','data/office/file-release-2.0.json','data/office/file-release-2.1.json','data/office/file-release-2.1.1.json','data/office/file-release-2.1.2.json','data/office/file-release-2.1.3.json',
  'data/execution/selected-json-typed-v2.json', 'data/execution/receipt-scoring/score-v2.py',
  'data/execution/selected-json-independent-v2.json', 'data/gold/independent-20261205/grade-independent-v2.py',
  'data/execution/selected-json-reviewed-v3.json','data/execution/json-value-comparison-v3.py',
  'packages/core/src/execution/execTraceFs.py','packages/core/src/execution/filesystemAudit.ts','packages/core/src/execution/shellLoop.ts',
  'packages/core/src/evaluationLab/examExpansion/legacy-parity-parts-20261211.json','scripts/copy-core-assets.mjs',
  'apps/server/src/executionQualification.ts','apps/server/src/releasedBenchmark.ts',
  'packages/core/src/judge/index.ts', 'packages/core/src/judge/prompts.ts', 'packages/core/src/judge/integrity.ts',
  'packages/core/src/evaluators/fileComparison.ts', 'packages/core/src/evaluators/requiredExecution.ts',
  'packages/core/src/evaluators/agentLoopTrace.ts', 'packages/core/src/evaluators/communicationPatterns.ts',
];
const paths = [...new Set([...historical.flatMap(([, artifact]) => Object.keys(artifact.sourceHashes)),...workflowPaths,...toolPaths,...visibleContractPaths,...reviewPaths,...programPaths,...semanticPaths,...deploymentPaths,...bugfixPaths,...optionalResourcePaths,'packages/core/src/execution/inspectContainerState.ts'])].sort();
const snapshot = {
  schemaVersion: 1,
  version: `runtime-source-2026-12-11-v${JSON.parse(read('package.json')).version}`,
  applicationVersion: JSON.parse(read('package.json')).version,
  baselineCommit: '1772125371bffc48468a9150a8a20bf24c2119e9',
  purpose: 'Current runtime fingerprint; historical audit and production-task snapshots remain unchanged',
  independentHumanGold: false,
  historicalRescoring: false,
  sourceHashNormalization: 'UTF-8, CRLF to LF',
  historicalSnapshots: Object.fromEntries(historical.map(([path, artifact]) => [path, { version: artifact.version, sha256: hash(read(path)) }])),
  sourceHashes: Object.fromEntries(paths.map(path => [path, hash(read(path))])),
};
const serialized = JSON.stringify(snapshot, null, 2) + '\n';
if (process.argv.includes('--write')) writeFileSync(destination, serialized);
else if (readFileSync(destination, 'utf8').replaceAll('\r\n', '\n') !== serialized) throw new Error('Current runtime source snapshot drift; review source changes before freezing a new snapshot');
console.log(JSON.stringify({ checked: true, written: process.argv.includes('--write'), version: snapshot.version, sourceCount: paths.length, historicalSnapshotsPreserved: historicalPaths.length }));
