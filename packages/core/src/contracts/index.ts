// ============================================================
// 场景契约（Phase 1）统一出口
// ============================================================
export { GRADER_CONTRACTS, getGraderContract, listGraderContracts, DIMENSION_DEFINITIONS, recommendDimension, validateDimensionDisjointness } from './registry.js';
export type { GraderContract } from './registry.js';
export { validateScenario } from './validateScenario.js';
export type { ValidateScenarioOptions } from './validateScenario.js';
export { canonicalizeScenario, hashScenario, hashScenarioShort } from './canonicalize.js';
export { checkScenarioEligibility, partitionByEligibility } from './eligibility.js';
export {
  PRIVATE_HOLDOUT_POLICY_VERSION,
  isPathInsideRepo,
  resolvePrivateHoldoutRoot,
  loadPrivateHoldoutCatalog,
  computeContaminationReport,
  redactPrivateHoldoutPayload,
} from './privateHoldout.js';
export type {
  PrivateHoldoutManifest,
  PrivateHoldoutStatus,
  LoadedPrivateHoldout,
  ContaminationReport,
} from './privateHoldout.js';
export {
  ISOMORPHIC_TEMPLATES,
  instantiateIsomorphicTemplate,
  verifyIsomorphicTemplate,
  computeVariantOverfitDiagnostics,
} from './isomorphicVariants.js';
export type {
  IsomorphicVariantInstance,
  VariantTemplateSummary,
  VariantOverfitEntry,
  VariantOverfitDiagnostics,
} from './isomorphicVariants.js';
