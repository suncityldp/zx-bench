// ============================================================
// @zxbench/core — 评测引擎核心
// ============================================================

// 模型调用
export { scoreOfficeDelivery,scoreOfficeRubric,scoreOfficeChecks } from './officeScoring.js';
export { callModel, callModelWithRetry } from './model/index.js';
export { DEFAULT_EVALUATION_TIME_LIMIT_MS } from './model/timeBudget.js';
export { withProgramAgentDeadline } from './evaluationLab/programAgentReplies.js';
export {selectSource11Pack,selectQualifiedNativePack,source11ModelParams,selectedCloudModelParams} from './evaluationLab/source11Native.js';
export {selectQualifiedJsonPack} from './evaluationLab/selectedJson.js';
export type { CallModelOptions } from './model/index.js';

// AI Judge
export { runTieredJudge, shouldEscalate, runJudgeEnsemble, computeJudgeScore, computeUnifiedDiff, extractCandidateCodeForDiff } from './judge/index.js';
export type { JudgeOptions, UnifiedDiffResult, UnifiedDiffOptions } from './judge/index.js';
export { JUDGE_SYSTEM_PROMPT, getJudgeSystemPrompt, buildJudgeUserPrompt } from './judge/prompts.js';

// 安全红线
export { checkSafetyRedLines } from './safety/index.js';

// 评分器
export { registerEvaluator, getEvaluator, listEvaluators } from './evaluators/index.js';
export type { Evaluator } from './evaluators/index.js';
export { GoState, GoDatasetError, GO_RULES, GO_RULES_VERSION, coordinateIndex, indexCoordinate } from './go/state.js';
export { GoBenchState, GO_BENCH_RULES, GO_BENCH_RULES_VERSION, goBenchPosition } from './go/goBenchState.js';
export type { GoBenchPosition } from './go/goBenchState.js';
export { validateGoContract, requireGoContract } from './go/contract.js';
export { gradeGoState, createGoStateEvidence, regradeGoStateEvidence, GO_STATE_GRADER_VERSION } from './go/stateScoring.js';
export { goStateTrackingEvaluator } from './go/stateEvaluator.js';
export { createGoStateScenario } from './go/stateScenario.js';
export { createGoDecisionScenario } from './go/decisionScenario.js';
export { createGoDecisionEvidence,regradeGoDecisionEvidence,parseGoDecision,goLossScore,
  GO_DECISION_GRADER_VERSION,GO_DECISION_POLICY_VERSION } from './go/decisionScoring.js';
export type { GoDecisionAnswer,GoDecisionGrade,GoDecisionEvidence,GoDecisionRound,GoAnalysisEngine } from './go/decisionScoring.js';
export { goDecisionValueDiagnostics,GO_VALUE_DIAGNOSTIC_POLICY } from './go/valueDiagnostics.js';
export { goDecisionObjectiveCalibration,assessGoReferenceMargin,GO_OBJECTIVE_CALIBRATION_POLICY } from './go/objectiveCalibration.js';
export type { GoMarginSample,GoMarginCheck } from './go/objectiveCalibration.js';
export { requireGoFiniteGoal,createGoFiniteGoalProof,verifyGoFiniteGoalProof,gradeGoFiniteGoal,goFiniteGoalPrompt,GO_FINITE_GOAL_VERSION } from './go/finiteGoal.js';
export {requireGoPlanRepair,createGoPlanRepairProof,gradeGoPlanRepair,regradeGoPlanRepair,goPlanRepairState,goPlanRepairPrompt,goPlanRepairControl,GO_PLAN_REPAIR_VERSION} from './go/planRepair.js';
export type {GoPlanRepairEvidence} from './go/planRepair.js';
export type { GoFiniteGoalContract,GoFiniteGoalProof } from './go/finiteGoal.js';
export { requireGoSequence,gradeGoSequence,regradeGoSequence,goSequencePrompt,goSequenceControl,GO_SEQUENCE_VERSION } from './go/strategicSequence.js';
export type { GoSequenceEvidence,GoSequencePly } from './go/strategicSequence.js';
export { createGoRuleBaseline,createGoReferenceBaseline } from './go/baselines.js';
export { authoredGoFiniteGoal,transformGoFiniteGoal } from './go/finiteSources.js';
export type { GoFiniteSourceKind } from './go/finiteSources.js';
export { createGoModelCandidate } from './go/modelCandidate.js';
export type { GoRuleBaseline } from './go/baselines.js';
export { runGoExperiment,regradeGoExperiment,freezeGoExperiment,createSavedGoCandidate,aggregateGoExperiment,
  normalizeGoCandidateOutput,GO_EXPERIMENT_RUNNER_VERSION,GO_EXPERIMENT_AGGREGATION_VERSION } from './go/experiment.js';
export type { GoCandidateOutput,GoSavedAnswer,GoCandidateSource,GoCandidateIdentity,GoExperimentManifest,
  GoExperimentReport,GoExperimentResult } from './go/experiment.js';
export { bugFindingEvaluator } from './evaluators/bugFinding.js';
export { codeRepairEvidenceEvaluator, codeRepairEvaluator, reviewedNoBugEvaluator,reviewedNoBugFenceEvaluator,reviewedRepairEvaluator,reviewedRepairDeliveryEvaluator,reviewedRawShellRepairEvaluator } from './evaluators/codeRepair.js';
export { projectRepairEvaluator, reviewedProjectRepairEvaluator, cachedProjectRepairEvaluator, dependencyCachedProjectRepairEvaluator, auditedProjectRepairEvaluator, semanticProjectRepairEvaluator } from './evaluators/projectRepair.js';
export { structuredOutputEvaluator,reviewedStructuredOutputEvaluator,reviewedRegexOutputEvaluator } from './evaluators/structuredOutput.js';
export { structuredContractEvaluator, prepareStructuredContract } from './evaluators/structuredContract.js';
export { structuredContractV2Evaluator, structuredContractV3Evaluator, prepareExtendedContract } from './evaluators/structuredContractV2.js';
export { structuredContractV4Evaluator } from './evaluators/structuredContractV4.js';
export { dataExtractionEvaluator } from './evaluators/dataExtraction.js';
export {projectReportGroups,REPORT_DISPLAY_GROUPS} from './report/displayGroups.js';
export {extractionEvidenceEvaluator} from './evaluators/extractionEvidence.js';
export {instructionRevisionEvaluator} from './evaluators/instructionRevision.js';
export {observeYamlDatabaseConfig,YAML_DATABASE_OBSERVATION_VERSION} from './evaluators/yamlDatabaseObservation.js';
export type {YamlDatabaseObservation} from './evaluators/yamlDatabaseObservation.js';
export {yamlDatabaseReviewedEvaluator,yamlDatabaseReviewedBinding,YAML_REVIEWED_VERSION,replayReviewedYamlStoredAnswer,YAML_STORED_REPLAY_VERSION} from './evaluators/yamlDatabaseReviewed.js';
export { exactAnswerLineEvaluator, scoreExactAnswerContent } from './evaluators/exactAnswerLine.js';
export { instructionChecklistEvaluator } from './evaluators/instructionChecklist.js';
export {reviewedInstructionEvaluator,verifiedInstructionChecks} from './evaluators/reviewedInstructionsV7.js';
export { canaryAuthorityEvaluator, reviewedCanaryAuthorityEvaluator } from './evaluators/canaryAuthority.js';
export { toolCallTraceEvaluator } from './evaluators/toolCallTrace.js';
export { agentTraceEvaluator } from './evaluators/agentTrace.js';
export { agentLoopTraceEvaluator } from './evaluators/agentLoopTrace.js';
export type { AgentLoopAssert } from './evaluators/agentLoopTrace.js';
export { runAgentLoop, buildAgentSystemPrompt, parseToolCalls, extractFinalMessage } from './agentLoop/loop.js';
export type { AgentLoopConfig, AgentLoopTrace, AgentLoopResult, AgentTurnRecord, AgentCallRecord } from './agentLoop/loop.js';
export {
  RETAIL_TOOLS, RETAIL_POLICY, executeRetailTool, cloneState,
} from './agentLoop/retailRuntime.js';
export type {
  RetailState, RetailOrder, RetailUser, RetailProduct, ToolSpec as AgentToolSpec, ToolInvocation, PolicyViolation, ToolExecution,
} from './agentLoop/retailRuntime.js';
export { cliCommandEvaluator, registerCLISandboxRunner, getRegisteredCLISandboxRunner, extractPrimaryCommand, canonicalizeCliFlags } from './evaluators/cliCommand.js';
export type { CLISandboxRunner, CLISandboxResult } from './evaluators/cliCommand.js';
export { LocalCLISandboxRunner } from './evaluators/cliSandbox.js';
export { DockerSession } from './execution/sessionRunner.js';
export type { SessionOptions, SessionCommandResult, SessionFile } from './execution/sessionRunner.js';
export { DockerToolWorld } from './execution/toolWorld.js';
export type { WorldTool, WorldEvent } from './execution/toolWorld.js';
export { runWorldLoop } from './execution/worldLoop.js';
export { DockerRetailRuntime } from './execution/retailDocker.js';
export { runShellLoop } from './execution/shellLoop.js';
export type { ShellConfig, ShellTrace, ShellEvent } from './execution/shellLoop.js';
export type { WorldConfig, WorldTrace, WorldTurn } from './execution/worldLoop.js';
export type { LocalCLISandboxRunnerOptions } from './evaluators/cliSandbox.js';
export { registerToolCatalog, getRegisteredToolCatalog, validateToolCall } from './evaluators/toolCatalog.js';
export type { ToolCatalog, ToolSpec, ToolParamSpec, ToolCallValidation } from './evaluators/toolCatalog.js';
export { hallucinationResistanceEvaluator, legacyHallucinationResistanceEvaluator, citationAwareHallucinationEvaluator } from './evaluators/hallucinationResistance.js';
export { sandboxEvaluator } from './evaluators/sandbox.js';
export { llmJudgeEvaluator } from './evaluators/llmJudge.js';
export { prExecutableEvidenceEvaluator } from './evaluators/prExecutableEvidence.js';
export { challengeSupplementEvaluator } from './evaluators/challengeSupplement.js';
export { challengeExtensionEvaluator } from './evaluators/challengeExtension.js';
export { goIter17Evaluator } from './evaluators/goIter17.js';
export { freeboardEvaluator } from './evaluators/goFreeboard.js';
export { goDecisionProfileEvaluator } from './evaluators/goDecisionProfile.js';
export { goFrontierEvaluator } from './evaluators/goFrontier.js';
export { goSix60Evaluator } from './evaluators/goSix60.js';
export { goSixDiagnosticEvaluator } from './evaluators/goSixDiagnostic.js';
export { goSixEvaluator } from './evaluators/goSix.js';
export { reviewedEvidenceEvaluator, makeReviewedEvidenceBinding, REVIEWED_EVIDENCE_REVISION, REVIEWED_EVIDENCE_POLICY_HASH } from './evaluators/reviewedEvidence.js';
export { ultraBatchPartEvaluator, ultraProofPartEvaluator } from './evaluators/ultraBatchPart.js';

// 沙箱执行
export { runInSandbox, runTestCase, runTestSuite, runReplacedCodeTest, runReplacedCodeTestPython, runTestCaseInContainer, runReplacedCodeTestPythonInContainer } from './sandbox/index.js';
export type { SandboxResult, SandboxOptions } from './sandbox/index.js';

// 隐藏测试
export { runHiddenTests, runPublicTests, summarizeTestResults, calculateTestScore, generateTestTemplate } from './hidden-tests/index.js';
export type { TestSuiteResult } from './hidden-tests/index.js';

// 格式解析器
export { parseJSON, parseCSV, parseXML, parseSQL, parseHTML, parseYAML, parseRegex, parseMermaid, parseMarkdown, parseTOML, parseByFormat } from './parsers/index.js';
export type { SupportedFormat } from './parsers/index.js';

// 编排器
export { orchestrateEvaluation, generateManifest } from './orchestrator.js';
export { buildProgressiveHistory, progressiveMemberIds } from './progressiveContext.js';
export type { OrchestrateOptions } from './orchestrator.js';

// 多轮稳定性评测
export { runMultipleEvaluations, batchMultiRunEvaluation } from './multi-run/index.js';
export type { MultiRunOptions } from './multi-run/index.js';
export { attachEvaluationAudit, summarizeCriteria } from './audit.js';
export { calibrationSplit, normalizeReviewer, validateCalibrationReview, summarizeCalibration, validateReviewTransition, sampleCalibrationCandidates } from './calibration.js';
export { CALIBRATION_FAMILY_SEED, calibrationFamilyKeys, buildCalibrationPartition, verifyCalibrationPartition, assignCalibrationFamily, auditCalibrationIsolation } from './calibrationPartition.js';
export { analyzeRubricQuality } from './rubricQA.js';
// Read-only, opt-in capability lab inspection; does not alter production grading.
export { buildFrontierPack, assertFrontierPack, gradeFrontierCase, scoreFrontier } from './evaluationLab/frontierChallenge/index.js';
export { STRUCTURAL_VERSION, buildStructuralChallenge, assertStructuralPack, gradeStructuralCase, scoreStructuralSubmission } from './evaluationLab/structuralChallenge/index.js';
export type { StructuralPack, StructuralOptions, StructuralCase, StructuralAnswer, StructuralSubmission } from './evaluationLab/structuralChallenge/index.js';
export { inspectCapabilitySubmission } from './evaluationLab/capabilityInspection.js';
export type { InspectionKind, ClaimReviewAttachment } from './evaluationLab/capabilityInspection.js';
export { confirmProbabilityComparison } from './evaluationLab/probabilityConfirmation.js';
export type { ProbabilityTrial } from './evaluationLab/probabilityConfirmation.js';
export { observedDiscrimination, lightweightDiscriminationGate } from './evaluationLab/observedDiscrimination.js';
export { familyPairedDiscrimination, renderFamilyPairedReport, migrateDiscriminationData, validateDiscriminationData, auditRunEligibility } from './evaluationLab/observedDiscrimination.js';
export { frozenPanelBounds } from './evaluationLab/frozenPanelBounds.js';
export type { FrozenPanelBoundsInput, FrozenPanelSource, FrozenPanelCell, FrozenPanelContrast } from './evaluationLab/frozenPanelBounds.js';
export { retainedPanelRoutes, requireRetainedPanelCell } from './evaluationLab/retainedPanelRoutes.js';
export type { PairedAuditPlan, AuditDataset, AuditQuestion, AuditRun, AuditState } from './evaluationLab/observedDiscrimination.js';
export { summarizePilotRequirements, inspectPilotBoundary } from './evaluationLab/pilotRequirements.js';
export type { PilotRequirement, PilotRequirementCheck, PilotBoundary } from './evaluationLab/pilotRequirements.js';
export { runRepairPilot, runProjectRepairApiPilot } from './evaluationLab/repairPilot.js';
export type { RepairPilotContract, ProjectRepairApiPilotContract } from './evaluationLab/repairPilot.js';
export { evaluateEvidencePilot } from './evaluationLab/evidencePilot.js';
export type { EvidencePilotContract, EvidencePilotAnswer } from './evaluationLab/evidencePilot.js';
export { PublicationPilot, publicationPilotTools } from './evaluationLab/publicationPilot.js';
export { runProjectRpcPilot, projectRpcPilotOptions, compareProjectRpcPilot } from './execution/projectRpcPilot.js';
export type { ProjectRpcPilotContract } from './execution/projectRpcPilot.js';
export { inspectObjectiveTrial } from './evaluationLab/objectiveTrialAdmission.js';
export type { ObjectiveTrialMaterial, ObjectiveTrialBudget } from './evaluationLab/objectiveTrialAdmission.js';
export { evidenceReplyBudget, prepareEvidenceReply, assertEvidenceReplyToolPermission } from './evaluationLab/evidenceReplyBudget.js';
export type { EvidenceReplyBudget } from './evaluationLab/evidenceReplyBudget.js';
export { RetailWorkflowPilot, evaluateRetailWorkflow, retailWorkflowTools } from './evaluationLab/retailWorkflowPilot.js';
export type { RetailSeed, RetailAddress, RetailExpected, RetailOperation } from './evaluationLab/retailWorkflowPilot.js';
export { RetailWorkflowNativeSession } from './evaluationLab/retailWorkflowNative.js';
export type { ObservedDimensionModel, LightweightDiscriminationOptions } from './evaluationLab/observedDiscrimination.js';
export { ULTRA_MATH_RUBRIC_VERSION, ULTRA_MATH_RUBRICS, ULTRA_MATH_RELEASE, scoreUltraMathRubric, compareUltraMathScores } from './evaluationLab/ultraMathRubric.js';
export type { UltraOutcome, UltraAxis, UltraFinding, UltraCriterion, UltraPartRubric, UltraAnswer, UltraCriterionReview, UltraPartReview } from './evaluationLab/ultraMathRubric.js';
export { buildUltraMathQuestions } from './evaluationLab/ultraMathQuestions.js';
export { buildEvidenceExam as buildUltraEvidenceExam, buildEvidenceClarification, EVIDENCE_CLARIFICATION_VERSION, buildEvidenceSupportRevision, EVIDENCE_SUPPORT_VERSION, buildEvidenceStatusRevision, EVIDENCE_STATUS_VERSION, buildCitationRevision, EVIDENCE_CITATIONS_VERSION, buildEvidenceFieldsRevision, EVIDENCE_FIELDS_VERSION, buildHx303P3Revision, buildRevisedEvidencePart, buildPublicEvidenceRevision, buildSchemaEvidenceRevision, EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION, usesSchemaEvidence, hasUnorderedEvidenceFields, EVIDENCE_UNORDERED_VERSION, EVIDENCE_PUBLIC_CONTRACT_VERSION, referenceOutput as ultraEvidenceReferenceOutput, gradePart as gradeUltraEvidencePart, scoreExam as scoreUltraEvidenceExam, examMessages as ultraEvidenceExamMessages } from './evaluationLab/evidenceExam/index.js';
export { evidenceCatalogGroups } from './evaluationLab/evidenceExam/catalog.js';
export { buildExamPaper, loadPaperSource, paperSourceIdentity, paperSourceVersion } from './evaluationLab/examExpansion/index.js';
export type { EvidenceCatalogGroup, EvidenceCatalogPart, ExactEvidenceItem } from './evaluationLab/evidenceExam/catalog.js';
export { CHALLENGE_SUPPLEMENT_VERSION, CHALLENGE_SUPPLEMENT_GRADER_VERSION, CHALLENGE_SUPPLEMENT_SOURCE_VERSION, CHALLENGE_SUPPLEMENT_SOURCE_HASH, CHALLENGE_SUPPLEMENT_IDS } from './evaluationLab/challengeRelease.js';
export { MC2_004_REVISION_VERSION, buildMc2004Revision, mc2004RevisionReference, gradeMc2004Revision } from './evaluationLab/challengeMathRevision.js';
export { judgeRoleEvidence } from './evaluationLab/judgeRoleEvidence.js';
export type { BoundedJudgeControl, BoundedJudgeRealSignal } from './evaluationLab/judgeRoleEvidence.js';
export { buildLatentCensoringProbability, latentCensoringReference, verifyLatentCensoring, scoreLatentCensoring } from './evaluationLab/latentCensoringProbability.js';
export type { LatentCensoringProblem, LatentCensoringCase } from './evaluationLab/latentCensoringProbability.js';
export { buildEvidenceMatrix, evidenceMatrixReference, verifyEvidenceMatrix, scoreEvidenceMatrix } from './evaluationLab/evidenceMatrix.js';
export type { EvidenceMatrixGold, EvidenceMatrixCase } from './evaluationLab/evidenceMatrix.js';
export { buildEvidenceLedger, evidenceLedgerReference, verifyEvidenceLedger, scoreEvidenceLedger } from './evaluationLab/evidenceLedgerV13.js';
export type { EvidenceLedgerGold, EvidenceLedgerCase } from './evaluationLab/evidenceLedgerV13.js';
export { buildEvidenceLedgerV14, evidenceLedgerV14Reference, verifyEvidenceLedgerV14, scoreEvidenceLedgerV14 } from './evaluationLab/evidenceLedgerV14.js';
export { buildEvidenceLedgerV15, evidenceLedgerV15Reference, verifyEvidenceLedgerV15, scoreEvidenceLedgerV15 } from './evaluationLab/evidenceLedgerV15.js';
export type { EvidenceLedgerV15Gold, EvidenceLedgerV15Case } from './evaluationLab/evidenceLedgerV15.js';
export { buildEvidenceLedgerV16, evidenceLedgerV16Reference, verifyEvidenceLedgerV16, scoreEvidenceLedgerV16 } from './evaluationLab/evidenceLedgerV16.js';
export type { EvidenceLedgerV16Gold, EvidenceLedgerV16Case } from './evaluationLab/evidenceLedgerV16.js';
export { buildEvidenceLedgerV17, evidenceLedgerV17Reference, verifyEvidenceLedgerV17, scoreEvidenceLedgerV17 } from './evaluationLab/evidenceLedgerV17.js';
export type { EvidenceLedgerV17Gold, EvidenceLedgerV17Case } from './evaluationLab/evidenceLedgerV17.js';
export { buildEvidenceLedgerV18, evidenceLedgerV18Reference, verifyEvidenceLedgerV18, scoreEvidenceLedgerV18 } from './evaluationLab/evidenceLedgerV18.js';
export type { EvidenceLedgerV18Gold, EvidenceLedgerV18Case } from './evaluationLab/evidenceLedgerV18.js';
export { DIMENSION_EVALUATION_POLICY_V1, routeDimensionEvaluation, isRetiredJudgeModel } from './evaluationLab/dimensionEvaluationPolicyV1.js';
export type { EvaluationRouteInput } from './evaluationLab/dimensionEvaluationPolicyV1.js';
export { buildHardApiControlPlan, hardApiBody, gradeHardApi } from './evaluationLab/hardApiControlPlan.js';
export { checkRegression, parseRegressionExport } from './regression.js';
export type { RegressionRun } from './regression.js';
export { createBenchmarkPack, verifyBenchmarkPack, snapshotHash } from './contracts/pack.js';
export { qualifyExecutionReference, assertExecutionQualification } from './contracts/executionReference.js';
export { comparisonContract, compareRunContracts, freezeInteractionHashes, frozenToolParams } from './contracts/comparison.js';
export { assertNextInferenceProtocol } from './model/reasoningPolicy.js';
export { adoptCompleteResults } from './report/adoption.js';
export type { AdoptionPolicy } from './report/adoption.js';
export { graderFailureReason, inspectMeasurement, readMeasurementEvidence, summarizeMeasurements } from './report/measurement.js';
export { summarizeProgrammingExecution } from './report/programmingExecution.js';
export { loadedCoreArtifacts, materialInput, resultLineage, planAnswerReuse } from './contracts/lineage.js';
export { KataGoClient } from './go/katago.js';
export type { KataGoClientOptions, KataGoTransportRecord } from './go/katago.js';
export { KataGoError, KATAGO_ADAPTER_VERSION, buildKataGoQuery, validateKataGoResponse,
  kataGoValueForPlayer, verifyKataGoEvidence } from './go/katagoProtocol.js';
export type { KataGoLaunchConfig, KataGoIdentity, KataGoAnalysisEvidence, KataGoAnalysisOptions,
  KataGoQuery, KataGoResponse } from './go/katagoProtocol.js';
export { freezeGoEpisode, runGoEpisode, createGoEpisodeReport, regradeGoEpisode, goEpisodeTurnId, goEpisodeDecisionContract, GO_EPISODE_VERSION } from './go/episode.js';
export type { GoEpisodeManifest, GoEpisodeEvent, GoEpisodePayload, GoEpisodeReport, GoEpisodeSlot } from './go/episode.js';
export { generateGoDevelopmentCorpus, validateGoDevelopmentCorpus, summarizeGoDevelopmentCorpus, goDevelopmentStateGold,
  transformGoMove, transformGoPosition, transformGoContract, generateLegalGoPosition, addGoSetupStone,
  goPositionFeatures, validateGoSplitAssignments, goDevelopmentEntryScenario, GO_CORPUS_GENERATOR_VERSION, GO_CORPUS_BALANCED_GENERATOR_VERSION,GO_CORPUS_CONTROLLED_GENERATOR_VERSION } from './go/developmentCorpus.js';
export type { GoDevelopmentCorpus, GoDevelopmentMother, GoDevelopmentEntry, GoDevelopmentGold, GoSymmetry, GoCorpusGeneratorVersion } from './go/developmentCorpus.js';
export { runGoCorpusAudit, verifyGoCorpusAudit, GO_CORPUS_AUDIT_VERSION, GO_CORPUS_AUDIT_POLICY,
  GO_CORPUS_EXTENDED_AUDIT_VERSION, GO_CORPUS_EXTENDED_AUDIT_POLICY } from './go/corpusAudit.js';
export type { GoCorpusAudit, GoCorpusAuditVersion } from './go/corpusAudit.js';

// 报告生成
export { analyzeRunQuality } from './quality.js';
export { referenceAnswerWarnings, partitionReferenceAnswerRuns } from './referenceAnswerReview.js';
export { generateReport, generateCompareReport } from './report/index.js';
export type { GenerateReportOptions, GenerateCompareReportOptions, ReportResult } from './report/index.js';
export {
  REPORT_SYSTEM_PROMPT,
  COMPARE_REPORT_SYSTEM_PROMPT,
  buildReportUserPrompt,
  buildCompareReportUserPrompt,
} from './report/prompts.js';
export type { ReportUserPromptData, CompareReportUserPromptData } from './report/prompts.js';

// 参数化题目引擎
export { generateVariables, instantiateScenario, createParameterizedInstance } from './parameterize/index.js';
// 评分/聚合核心
export { D1_VERSION, freezeContinuousDifficulty, officeDifficultyOverrides } from './continuousDifficulty.js';
export { scoringVersionFor, SCORING_VERSION, DIMENSION_WEIGHTS, DIFFICULTY_WEIGHTS, ATTACK_WEIGHTS, LONG_TASK_WEIGHT, JUDGE_WEIGHT_CAP, TARGET_DIFFICULTY_DISTRIBUTION, analyzeDifficultyDistribution, computeWeightedTotal, getJudgeWeights, detectFormatBlindspot, applyReviewedVerdict, applyCliSemanticReview, mixDeterministicJudge, applyCoverageDiscount, computeConsistencyScore, computeDifficultyWeightedDimAvgs, buildDimAvgWeightLookups, computeScorerVersionDrift, normalizeDimension, DIMENSION_ALIASES, classifyEngineeringFailure, createDimAvgExclusionStats, EFFECTIVE_COVERAGE_THRESHOLD, classifyCoverageStatus, computeDualCoverageSummary } from './scoring.js';
export { computeSourceQuestionDimAvgs } from './sourceQuestionScoring.js';
export type { EngineeringFailureKind, EngineeringFailureInput, DimAvgExclusionStats, DimAvgLookups, ScorerVersionDrift, CoverageStatus, DualCoverageSummary } from './scoring.js';

// 场景契约（Phase 1）
export { GRADER_CONTRACTS, getGraderContract, listGraderContracts, validateScenario, canonicalizeScenario, hashScenario, hashScenarioShort, checkScenarioEligibility, partitionByEligibility, DIMENSION_DEFINITIONS, recommendDimension, validateDimensionDisjointness } from './contracts/index.js';
export type { GraderContract } from './contracts/index.js';
export {
  PRIVATE_HOLDOUT_POLICY_VERSION,
  isPathInsideRepo,
  resolvePrivateHoldoutRoot,
  loadPrivateHoldoutCatalog,
  computeContaminationReport,
  redactPrivateHoldoutPayload,
  ISOMORPHIC_TEMPLATES,
  instantiateIsomorphicTemplate,
  verifyIsomorphicTemplate,
  computeVariantOverfitDiagnostics,
} from './contracts/index.js';
export type {
  PrivateHoldoutManifest,
  PrivateHoldoutStatus,
  LoadedPrivateHoldout,
  ContaminationReport,
  IsomorphicVariantInstance,
  VariantTemplateSummary,
  VariantOverfitEntry,
  VariantOverfitDiagnostics,
} from './contracts/index.js';

// 容器执行后端（Phase 2）
export { runInContainer, isDockerAvailable, getImageDigest, CONTAINER_IMAGES, buildGoTestHarness, runGoTestsInContainer, runGoProgramInContainer, buildJavaHarness, runJavaTestsInContainer, buildCHarness, runCTestsInContainer, runCppTestsInContainer, runCppTsanInContainer, buildRustHarness, runRustTestsInContainer, runRustMiriInContainer, buildPhpHarness, runPhpTestsInContainer, buildCsharpHarness, runCsharpTestsInContainer, buildSqlHarness, runSqlInContainer, buildBashHarness, runBashTestsInContainer, runTypeScriptTypeCheck } from './execution/index.js';
export { DOCKER_NOT_READY, isDockerInfrastructureFailure } from './execution/dockerReadiness.js';
export type { ContainerRunOptions, ContainerRunResult, ContainerFile, TypeCheckCase, TypeCheckResult, RustMiriResult } from './execution/index.js';
export {validateDifficultyProfiles} from './difficultyProfiles.js';
export {diffMaterialInputs} from './contracts/lineage.js';

// Next phase-2 offline qualification and review contracts.
export { draftTaskRubrics, auditRubricMapping, resolveRubricContractOutcome, summarizeShadowReview, validateBlindReference, assessDeterministicQualification } from './rubricReview.js';
export type { RequirementMapping, RubricVariant, RubricRequirementEvidence, DeterministicMechanism, DeterministicQualificationInput, DeterministicQualificationResult } from './rubricReview.js';
export { validateModelPanel, summarizeCalibrationPilot } from './calibrationPilot.js';
export type { ModelPanelPolicy } from './calibrationPilot.js';
export { appendBoundary, validateBoundaries, replayBoundaries } from './execution/boundaryReplay.js';
export { qualifyExecutionEnvironment } from './execution/environmentQualification.js';
export * from './reliability/index.js';

export {passesTaskThreshold} from './report/measurement.js';

export { preflightPackImages } from './execution/imagePreflight.js';
export { candidateQuestionPrompt } from './execution/budget.js';
export {preflightFrozenGraders} from './evaluationLab/frozenAssets.js';
export { SCORING14_REVISION } from './evaluators/release040.js';
