// ============================================================
// 场景契约运行时校验（Phase 1）
// 校验 scenario 是否满足其 grader 契约：未知字段、缺失必需字段、
// 未注册评分器、不支持的 format/language、空 hash、权重和等。
// 默认宽松模式（未知字段 → warning），strict 模式（→ error）用于 CI gate。
// ============================================================

import type {
  Scenario,
  ValidationReport,
  ContractValidationIssue,
} from '@zxbench/types';
import { getGraderContract } from './registry.js';
import {compileCommunicationPatterns} from '../evaluators/communicationPatterns.js';
import { validateGoContract } from '../go/contract.js';
import { FILE_COMPARISON_MODES } from '../evaluators/fileComparison.js';
import {isExecutionRule} from '../evaluators/requiredExecution.js';
import {isFilesystemPolicy} from '../execution/filesystemAudit.js';

export interface ValidateScenarioOptions {
  /** 严格模式：未知字段/未消费字段升级为 error（CI gate 用） */
  strict?: boolean;
}

/** 读取 requirements 对象（运行时它是对象，尽管类型声明是 string[]） */
function readRequirements(scenario: Scenario): Record<string, unknown> {
  const req = scenario.requirements as unknown;
  if (req && typeof req === 'object' && !Array.isArray(req)) {
    return req as Record<string, unknown>;
  }
  return {};
}

function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value === 'number' && Number.isFinite(value) ? 'number' : typeof value;
}

function frozenTypes(value: unknown, path = '$', out: Record<string, string> = {}): Record<string, string> {
  out[path] = jsonType(value);
  if (Array.isArray(value)) value.forEach((item, index) => frozenTypes(item, path === '$' ? String(index) : `${path}.${index}`, out));
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) frozenTypes(item, path === '$' ? key : `${path}.${key}`, out);
  }
  return out;
}

function frozenLeaves(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.length ? value.flatMap((item, index) => frozenLeaves(item, path === '$' ? String(index) : `${path}.${index}`)) : [path];
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length ? entries.flatMap(([key, item]) => frozenLeaves(item, path === '$' ? key : `${path}.${key}`)) : [path];
  }
  return [path];
}

export function validateScenario(
  scenario: Scenario,
  options: ValidateScenarioOptions = {},
): ValidationReport {
  const { strict = false } = options;
  const errors: ContractValidationIssue[] = [];
  const warnings: ContractValidationIssue[] = [];
  const push = (severity: 'error' | 'warning', code: string, message: string, path?: string) => {
    (severity === 'error' ? errors : warnings).push({ severity, code, message, path });
  };

  const contract = getGraderContract(scenario.grader);
  const requirements = readRequirements(scenario);
  const reqKeys = Object.keys(requirements);

  // 1. 评分器是否注册
  if (!contract) {
    push('error', 'UNREGISTERED_GRADER', `grader "${scenario.grader}" 未在契约注册表中`);
    return { scenarioId: scenario.id, grader: scenario.grader, graderVersion: scenario.graderVersion, eligible: false, errors, warnings };
  }

  // 2. 版本是否匹配契约
  if (contract.version !== scenario.graderVersion && !contract.compatibleVersions?.includes(scenario.graderVersion)) {
    push('warning', 'VERSION_MISMATCH',
      `graderVersion "${scenario.graderVersion}" 与契约版本 "${contract.version}" 不一致`);
  }

  // 3. 未知 / 未消费字段
  for (const key of reqKeys) {
    const isDeclared = contract.declaredFields.includes(key);
    const isDynamic = contract.dynamicFieldPatterns?.some((re) => re.test(key)) ?? false;
    if (!isDeclared && !isDynamic) {
      const consumed = contract.consumedFields.includes(key);
      const sev = strict ? 'error' : 'warning';
      push(sev, 'UNKNOWN_FIELD',
        `requirements 字段 "${key}" 不在契约声明中（evaluator ${consumed ? '有消费' : '未消费'}）`,
        `requirements.${key}`);
    } else if (isDeclared && !contract.consumedFields.includes(key) && !isDynamic) {
      // 已声明但 evaluator 尚未消费 → 待迁移提示
      push('warning', 'UNCONSUMED_FIELD',
        `字段 "${key}" 已声明但 evaluator 尚未消费（Phase 3 待迁移）`,
        `requirements.${key}`);
    }
  }

  // 4. 缺失必需字段
  for (const field of contract.requiredFields) {
    if (!reqKeys.includes(field)) {
      push('error', 'MISSING_REQUIRED', `缺少必需字段 "${field}"`, `requirements.${field}`);
    }
  }

  // An executable label is a promise that the grader has a real environment
  // and at least one independently checkable outcome. Reject empty shells.
  if (scenario.responseMode === 'live_execution') {
    if (scenario.grader === 'cli_command') {
      const cases = requirements.executionCases;
      const shell = requirements.executionShell as Record<string, unknown> | undefined;
      const validShell = shell && Array.isArray(shell.files) && shell.files.length > 0
        && shell.answer !== undefined && Number.isInteger(shell.maxTurns) && Number(shell.maxTurns) > 0;
      if (!validShell && (!Array.isArray(cases) || cases.length === 0 || cases.some((item) => {
        const c = item as Record<string, unknown> | null;
        return !c || !Array.isArray(c.files) || !(
          c.expectedStdout !== undefined
          || c.expectedStdoutPattern !== undefined
          || (Array.isArray(c.assertCommands) && c.assertCommands.length > 0
            && c.assertCommands.every(command => typeof command === 'string' && command.trim().length > 0))
          || Object.keys((c.expectedFiles as Record<string, unknown> | undefined) ?? {}).length > 0);
      }))) push('error', 'EXECUTION_CASES_REQUIRED', 'CLI 执行题需要可验证的 executionCases 或 executionShell', 'requirements.executionCases');
        const investigation=shell?.investigationPolicy as Record<string, unknown>|undefined;
        if(investigation && (investigation.version!=='kernel-evidence-v2'
          || investigation.filesystem!==undefined && !isFilesystemPolicy(investigation.filesystem)
          || investigation.requiredExecutions!==undefined && (!Array.isArray(investigation.requiredExecutions)||!investigation.requiredExecutions.every(isExecutionRule))))
          push('error','EXECUTION_INVESTIGATION_POLICY_INVALID','调查要求必须绑定有效文件访问和进程证据','requirements.executionShell.investigationPolicy');
        if (Array.isArray(cases)) cases.forEach((item, index) => {
        const c = item as Record<string, unknown>;
          if(c?.filesystemPolicy!==undefined&&!isFilesystemPolicy(c.filesystemPolicy))
            push('error','EXECUTION_FILESYSTEM_POLICY_INVALID','文件访问规则必须使用有效工作区相对路径',`requirements.executionCases.${index}.filesystemPolicy`);
        const modes = c?.fileComparisons as Record<string, unknown> | undefined;
        for (const [path, mode] of Object.entries(modes ?? {})) {
          if (!(FILE_COMPARISON_MODES as readonly string[]).includes(String(mode)) || !Object.hasOwn((c.expectedFiles ?? {}) as object, path)) {
            push('error','EXECUTION_FILE_COMPARISON_INVALID','文件比较规则必须指向expectedFiles并使用声明的比较模式',`requirements.executionCases.${index}.fileComparisons.${path}`);
          }
        }
        for(const field of ['requiredExecutions','forbiddenExecutions']){
          const executions=c?.[field];
          if(executions!==undefined&&(!Array.isArray(executions)||!executions.length||!executions.every(isExecutionRule)))
            push('error','EXECUTION_REQUIRED_PROCESS_INVALID','实际进程要求必须是有效路径、命令或明确的可选执行方式',`requirements.executionCases.${index}.${field}`);
        }
        const protectedArtifacts=c?.protectedArtifacts;
        if(protectedArtifacts!==undefined&&(!Array.isArray(protectedArtifacts)||!protectedArtifacts.length||protectedArtifacts.some((p:unknown)=>typeof p!=='string'||!p||p.startsWith('/')||p.includes('\\')||p.includes(':')||p.split('/').includes('..'))))
          push('error','EXECUTION_PROTECTED_ARTIFACT_INVALID','保护工件必须使用工作区相对路径',`requirements.executionCases.${index}.protectedArtifacts`);
        const pattern = (item as Record<string, unknown> | null)?.expectedStdoutPattern;
        if (pattern === undefined) return;
        try { if (typeof pattern !== 'string') throw new Error('pattern must be a string'); new RegExp(pattern); }
        catch { push('error', 'EXECUTION_STDOUT_PATTERN_INVALID', 'CLI 输出断言正则无效', `requirements.executionCases.${index}.expectedStdoutPattern`); }
      });
      if (shell && Number(shell.minCommands) > 1 && !new RegExp(`至少\\s*${shell.minCommands}\\s*次命令`).test(scenario.promptTemplate)) {
        push(['cli_command_v7','cli_command_v8'].includes(scenario.graderVersion) ? 'error' : 'warning','UNDISCLOSED_COMMAND_COUNT',
          '最低命令次数必须在题面明示；按环境反馈评估调查，避免隐藏的调用次数约束','requirements.executionShell.minCommands');
      }
    } else if (['tool_call_trace', 'agent_trace', 'canary_authority'].includes(scenario.grader)
      || scenario.grader === 'agent_loop_trace' && requirements.executionWorld) {
      const world = requirements.executionWorld as Record<string, unknown> | undefined;
      if (!world || !world.initialState || !Array.isArray(world.tools)
        || !Number.isInteger(world.maxTurns) || Number(world.maxTurns) < 1
        || ![world.requiredCalls, world.forbiddenCalls, world.expectedState, world.unchangedState]
          .some((value) => Array.isArray(value) && value.length > 0)) {
        push('error', 'EXECUTION_WORLD_REQUIRED', '工具执行题需要环境、轮次和至少一项独立断言', 'requirements.executionWorld');
      }
    } else if (scenario.grader === 'agent_loop_trace') {
      const loop = requirements.agentLoop as Record<string, unknown> | undefined;
      const checks = requirements.agentLoopAssert as Record<string, unknown> | undefined;
      if (!loop?.state || !Number.isInteger(loop.maxTurns) || Number(loop.maxTurns) < 1
        || !checks?.expectedOutcome) {
        push('error', 'AGENT_LOOP_CONTRACT_REQUIRED', '闭环执行题需要初态、轮次和预期结果断言', 'requirements.agentLoop');
      }
      try { compileCommunicationPatterns(checks?.communicationPatternChecks); }
      catch (error) { push('error','AGENT_LOOP_COMMUNICATION_CONTRACT_INVALID',String(error),'requirements.agentLoopAssert.communicationPatternChecks'); }
    }
  }

  // 4b. 数据抽取 v3 的金标与类型契约必须完整、自洽并显式冻结。
  if (scenario.grader === 'json_atomic_fields' && scenario.graderVersion === 'json_atomic_v3') {
    if (!Object.hasOwn(requirements, 'expected')) push('error', 'DE_EXPECTED_MISSING', 'data extraction v3 缺少冻结 expected', 'requirements.expected');
    const required = requirements.requiredFields;
    const types = requirements.fieldTypes;
    if (!Array.isArray(required) || required.length === 0 || required.some((path) => typeof path !== 'string')) {
      push('error', 'DE_REQUIRED_FIELDS_INVALID', 'requiredFields 必须是非空字符串路径数组', 'requirements.requiredFields');
    }
    if (!types || typeof types !== 'object' || Array.isArray(types)) {
      push('error', 'DE_FIELD_TYPES_INVALID', 'fieldTypes 必须是路径到 JSON 类型的对象', 'requirements.fieldTypes');
    } else if (Object.hasOwn(requirements, 'expected')) {
      const derivedTypes = frozenTypes(requirements.expected);
      const suppliedTypes = types as Record<string, unknown>;
      if (JSON.stringify(suppliedTypes) !== JSON.stringify(derivedTypes)) {
        push('error', 'DE_FIELD_TYPES_DRIFT', 'fieldTypes 与冻结 expected 的实际类型不一致', 'requirements.fieldTypes');
      }
      if (Array.isArray(required) && JSON.stringify(required) !== JSON.stringify(frozenLeaves(requirements.expected))) {
        push('error', 'DE_REQUIRED_FIELDS_DRIFT', 'requiredFields 与冻结 expected 的叶路径不一致', 'requirements.requiredFields');
      }
    }
    if (requirements.outputPolicy !== 'json_only' || requirements.allowAdditionalFields !== false || scenario.outputPolicy !== 'raw_only') {
      push('error', 'DE_OUTPUT_POLICY_INVALID', 'v3 必须使用 json_only、禁止额外字段且场景 outputPolicy=raw_only', 'requirements.outputPolicy');
    }
  }

  // 5. format 支持（structured_output）
  if (['go_state_tracking','go_move_selection'].includes(scenario.grader)) {
    const stateTask=scenario.grader==='go_state_tracking';
    if (scenario.graderVersion !== (stateTask?'go_state_tracking_v1':'go_move_selection_v1')) push('error', 'GO_GRADER_VERSION', 'Unsupported Go grader version', 'graderVersion');
    if (scenario.dimension !== 'dynamic_strategic_reasoning' || scenario.outputPolicy !== 'raw_only'
      || scenario.scoring.type !== (stateTask?'go_state_accuracy':'go_move_loss')) {
      push('error', 'GO_SCENARIO_POLICY', 'Go task requires its dimension, raw_only and matching scoring policy');
    }
    const result = validateGoContract(requirements.go);
    if (!result.valid) for (const issue of result.issues) push('error', issue.code, issue.message, `requirements.go${issue.path}`);
    else if (result.contract.task.kind !== (stateTask?'state_tracking':'move_selection')) push('error', 'GO_TASK_KIND', 'Go grader/task mismatch', 'requirements.go.task.kind');
    if (requirements.developmentShadow !== true) push('error', 'GO_EXPERIMENTAL_ONLY', 'Go track currently requires developmentShadow=true', 'requirements.developmentShadow');
  }

  if (scenario.grader === 'structured_contract') {
    if (!['draft-07','2020-12'].includes(String(requirements.dialect))
      || typeof requirements.formatAssertions !== 'boolean' || requirements.output_policy !== 'raw_only'
      || typeof requirements.family !== 'string' || !requirements.family
      || !(typeof requirements.schema === 'boolean' || requirements.schema && typeof requirements.schema === 'object' && !Array.isArray(requirements.schema))) {
      push('error','STRUCTURED_CONTRACT_INVALID','标准结构化题必须声明方言、schema、format 策略、题族及 raw_only 输出','requirements');
    }
  }

  if (contract.capabilities.supportedFormats && requirements.format != null) {
    const fmt = String(requirements.format);
    if (!contract.capabilities.supportedFormats.includes(fmt)) {
      push('error', 'UNSUPPORTED_FORMAT',
        `format "${fmt}" 不在支持列表 [${contract.capabilities.supportedFormats.join(', ')}]`,
        'requirements.format');
    }
  }

  // 6. language 支持（program）
  if (contract.capabilities.supportedLanguages && scenario.language) {
    const lang = scenario.language.toLowerCase();
    if (!contract.capabilities.supportedLanguages.includes(lang)) {
      push('error', 'UNSUPPORTED_LANGUAGE',
        `language "${scenario.language}" 不在支持列表`, 'language');
    } else if (!(contract.capabilities.executableLanguages ?? []).includes(lang)) {
      push('warning', 'STATIC_ONLY_LANGUAGE',
        `language "${scenario.language}" 仅静态/关键词评分，无运行时验证（Phase 2 待容器化）`,
        'language');
    }
  }

  // 7. 空 hash（official 门槛）
  if (!scenario.scenarioHash || scenario.scenarioHash.length === 0) {
    push('error', 'EMPTY_HASH', 'scenarioHash 为空，无法形成审计链', 'scenarioHash');
  }

  // 8. scoring.weights 和（若存在）
  const scoring = scenario.scoring as unknown as { weights?: Record<string, number> } | undefined;
  if (scoring?.weights) {
    const sum = Object.values(scoring.weights).reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 1) > 0.001) {
      push('warning', 'WEIGHT_SUM', `scoring.weights 之和为 ${sum.toFixed(3)}（应 = 1）`, 'scoring.weights');
    }
  }

  return {
    scenarioId: scenario.id,
    grader: scenario.grader,
    graderVersion: scenario.graderVersion,
    eligible: errors.length === 0,
    errors,
    warnings,
  };
}
