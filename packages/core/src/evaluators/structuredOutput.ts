// ============================================================
// Structured Output 评分器 v5
// 只对实际可解析、且满足场景声明字段/约束的内容给分。格式正确不等于内容正确；
// 没有明确可验证的轴一律标记为 unmeasured，绝不以默认 100 填充。
//
// v5 新增（09-16 续修）：
//  * JSON Schema 校验从 MVP（type/required/properties）扩展到
//    oneOf/anyOf/allOf、enum/const、pattern、format(date|time|date-time|uuid|email)、
//    minLength/maxLength、minimum/maximum、minItems/maxItems、items、$ref→$defs，
//    未实现的关键字一律跳过（不臆断）；
//  * schema 轴改为按覆盖率折算计分（违规数 / 实际执行的约束数），
//    避免约束多的题被一刀切扣成 0；证据里回显约束总数以便审计覆盖率。
// v6：逐条记录结构化约束，另算完整通过率；修复 XSD 类型值误扣；
//     jsonEq 支持固定输入题的顺序无关对象比较。
//  这些行为变更均通过版本号与历史题包快照隔离，v2-v5 作为兼容版本保留。
//
// v4 修复（09-13 结构化输出维度评审）：
//  1. 字段检查不再依赖 parsed 的 JS 类型。旧实现用 `typeof parsed === 'string'`
//     取文本，而 sql 的 parsed 是语句数组、regex 是 RegExp 对象，
//     导致这些格式的 requiredFields 恒定 0 分（SO-CN-013/015/017 全部误杀）。
//  2. JSON 解析失败不再连带清零 field_constraints：解析器现在会平衡扫描出
//     最外层 JSON 值，尾部解释句只按「输出纪律」扣分。
//  3. 语法轴只统计语法/结构错误；schema_mismatch / missing_required
//     归 schema 轴，不再让内容缺失双重扣语法分。
//  4. requiredFields 支持 `a||b` 备选路径与 `**.key` 任意深度匹配，解决题面未规定
//     字段名/容器名时口径过窄的问题。分隔符用 `||`，保证单个 `|`（markdown 表格）
//     仍可作为字面声明字段；非标识符开头的字段（`---`、`&anchor`、`*alias`）按字面 token 匹配。
//  5. schema / constraints 支持从 requirements 回退读取
//     （ScenarioDefinition 没有 schema / constraints 列，只能经由 requirements 承载）。
//  6. 输出纪律分级：围栏语言白名单 + 尾部冗余文本，不再一律 0/100。
// ============================================================

import type { AxisEvidence, CriterionResult, ModelResponse, OutputMetadata, Scenario, ScenarioResult } from '@zxbench/types';
import type { Evaluator } from './index.js';
import {
  countSchemaViolations,
  extractFormatPayload,
  isSyntaxViolation,
  parseByFormat,
  type SupportedFormat,
} from '../parsers/index.js';
import { evaluateStructuredTextContract } from './structuredTextContracts.js';
import { evaluateGeneratedXsd, type GeneratedXsdContract } from './generatedXsd.js';
import { evaluateGeneratedClass, type GeneratedClassContract } from './generatedClass.js';
import { evaluateGeneratedHtml, type GeneratedHtmlContract } from './generatedHtml.js';
import { evaluateGeneratedXml, type GeneratedXmlContract } from './generatedXml.js';
import {evaluateReviewedMysqlSchema} from './reviewedMysqlSchema.js';
import {evaluateReviewedPostgresRestock} from './reviewedPostgresRestock.js';
import {parseYamlDocuments} from '../parsers/textStructure.js';

type Requirements = {
  generatedXml?: GeneratedXmlContract;
  generatedHtml?: GeneratedHtmlContract;
  generatedClass?: GeneratedClassContract;
  generatedXsd?: GeneratedXsdContract;
  format?: SupportedFormat;
  requiredFields?: string[];
  crossFieldRules?: string[];
  constraints?: string[];
  schema?: Record<string, unknown>;
  text_contract?: 'v1' | 'v2';
  output_policy?: 'raw_only' | 'fenced_allowed';
  outputPolicy?: 'raw_only' | 'fenced_allowed';
  allowed_fence_languages?: string[];
  allowedFenceLanguages?: string[];
  /** 按题覆盖各轴权重（见 readAxisWeights）。缺省时使用 DEFAULT_AXIS_WEIGHTS。 */
  axis_weights?: Record<string, number>;
  axisWeights?: Record<string, number>;
};

/**
 * 默认轴权重。语法轴与输出纪律轴对现代模型近乎白送，
 * 因此「严格结构」类题目会通过 requirements.axis_weights 把权重压到结构正确性上，
 * 否则 8/10 项通过也能拿 90+，维度失去区分度（天花板效应）。
 */
const DEFAULT_AXIS_WEIGHTS: Record<string, number> = {
  syntax_parse: 0.30,
  schema_compliance: 0.20,
  field_constraints: 0.40,
  cross_field_consistency: 0.05,
  output_discipline: 0.05,
};

const SUPPORTED_FORMATS = new Set<SupportedFormat>([
  'json', 'csv', 'xml', 'sql', 'html', 'yaml', 'regex', 'mermaid', 'markdown', 'toml',
]);

/** 只有基于解析结果才能判断字段是否存在的格式；其余按原始正文文本匹配。 */
const OBJECT_FORMATS = new Set<SupportedFormat>(['json', 'csv']);

export const structuredOutputEvaluator: Evaluator = {
  name: 'schema_compliance',
  version: 'schema_compliance_v6',
  compatibleVersions: ['schema_compliance_v5', 'schema_compliance_v4', 'schema_compliance_v3', 'schema_compliance_v2'],
  aliases: ['structured_output_v2'],

  async evaluate(
    scenario: Scenario,
    modelOutput: string,
    _metadata: OutputMetadata,
    _modelResponse: ModelResponse,
  ): Promise<Partial<ScenarioResult>> {
    if(scenario.requirements && Object.prototype.hasOwnProperty.call(scenario.requirements,'reviewedPostgresRestock')) return evaluateReviewedPostgresRestock(scenario,modelOutput,_metadata);
    if(scenario.requirements && Object.prototype.hasOwnProperty.call(scenario.requirements,'reviewedMysqlSchema')) return evaluateReviewedMysqlSchema(scenario,modelOutput,_metadata);
    const axisScores: Record<string, number> = {};
    const axisEvidence: Record<string, AxisEvidence> = {};
    const criterionResults: CriterionResult[] = [];
    const evidence: string[] = [];
    const requirements = readRequirements(scenario);
    const reviewedFields=['schema_compliance_v7','schema_compliance_v8'].includes(scenario.graderVersion??'');
    if (requirements.generatedXml) return evaluateGeneratedXml(modelOutput, requirements.generatedXml);
    if (requirements.generatedHtml) return evaluateGeneratedHtml(modelOutput, requirements.generatedHtml);
    if (requirements.generatedXsd) return evaluateGeneratedXsd(modelOutput, requirements.generatedXsd);
    if (requirements.generatedClass) return evaluateGeneratedClass(modelOutput, requirements.generatedClass);
    const format = detectFormat(scenario, requirements);
    const declaredSchema = readSchema(scenario, requirements);
    const weights = readAxisWeights(requirements) ?? DEFAULT_AXIS_WEIGHTS;

    const parsed = parseByFormat(format, modelOutput, {
      schema: declaredSchema,
      expectedColumns: format === 'csv' ? requirements.requiredFields : undefined,
    });

    // 正文语料：文本类格式（sql/xml/html/yaml/toml/markdown/mermaid/regex）的字段检查
    // 一律基于原始正文，而不是 parsed 的运行时类型。
    // 注意：语料对所有格式都保留 —— `count:` / `order:` 这类规则在 JSON/CSV 题上
    // 同样需要扫描原始文本（否则语料为空，规则恒定失败）。
    const payload = extractFormatPayload(format, modelOutput);
    const textCorpus = reviewedFields ? reviewedFieldCorpus(format,payload.text) : payload.text;
    const fieldValue=reviewedFields&&format==='yaml'?parseYamlDocuments(textCorpus).value:parsed.parsed;
    const syntaxErrors = parsed.violations.filter(isSyntaxViolation);
    criterionResults.push(contractCriterion('syntax', 'Format parses without structural errors', syntaxErrors.length === 0));

    // -------- 语法轴：与内容约束无关 --------
    axisScores.syntax_parse = syntaxErrors.length === 0
      ? 100
      : Math.max(0, 100 - syntaxErrors.length * 35);
    axisEvidence.syntax_parse = 'rule';
    evidence.push(syntaxErrors.length === 0
      ? `Format "${format}" parsed successfully`
      : `Format "${format}" structural errors: ${syntaxErrors.length}`);
    for (const violation of syntaxErrors.slice(0, 3)) evidence.push(`  - ${violation.message}`);
    // 警告类违规（尾部散文被截断、围栏包裹等）不进语法轴，但必须可见，否则无法审计「为什么扣了纪律分」
    const warnings = parsed.violations.filter((v) => v.severity === 'warning');
    for (const warning of warnings.slice(0, 3)) evidence.push(`  ! ${warning.message}`);

    // -------- schema 轴 --------
    if (declaredSchema) {
      const schemaViolations = parsed.violations.filter(
        (v) => v.type === 'schema_mismatch' || v.type === 'missing_required',
      );
      const schemaChecks = parsed.schemaChecks ?? 0;
      criterionResults.push(contractCriterion('schema', 'Declared schema accepts the output', schemaViolations.length === 0 && schemaChecks > 0));
      // 按覆盖率折算计分：约束多的题不应因命中 4 条就被一刀切到 0 分。
      axisScores.schema_compliance = schemaViolations.length === 0
        ? 100
        : schemaChecks > 0
          ? Math.max(0, Math.round((1 - schemaViolations.length / schemaChecks) * 100))
          : Math.max(0, 100 - schemaViolations.length * 25);
      axisEvidence.schema_compliance = 'rule';
      evidence.push(schemaViolations.length === 0
        ? `Schema validation passed (${schemaChecks} constraints)`
        : `Schema violations: ${schemaViolations.length}/${schemaChecks} constraints`);
      for (const violation of schemaViolations.slice(0, 5)) evidence.push(`  - ${violation.message}`);
    } else {
      axisEvidence.schema_compliance = 'unmeasured';
    }

    // -------- 声明字段 / 约束轴 --------
    const declaredFields = requirements.requiredFields ?? [];
    const declaredConstraints = readConstraints(scenario, requirements);
    const baseChecks = [
      ...declaredFields.map((field) => ({
        label: `required field ${field}`,
        pass: checkDeclaredField(format, fieldValue, textCorpus, field,reviewedFields),
      })),
      ...declaredConstraints.map((constraint) => ({
        label: `constraint ${constraint}`,
        pass: evaluateConstraint(constraint, parsed.parsed, textCorpus),
      })),
    ];
    const textChecks = (requirements.text_contract === 'v1' || requirements.text_contract === 'v2')
      ? evaluateStructuredTextContract(scenario.id, format, textCorpus, requirements.text_contract,reviewedFields).map(check => ({
        label: `text structure ${check.label}`, pass: check.pass,
      })) : [];
    const checks = [...baseChecks, ...textChecks];
    for (const [index, check] of checks.entries()) {
      criterionResults.push(contractCriterion(`field_${index}`, check.label, check.pass));
    }
    if (checks.length > 0) {
      const passCount = checks.filter((check) => check.pass).length;
      // Preserve the old contract's failures when adding deeper checks: pooling all
      // checks would raise a partially wrong answer's score by diluting old failures.
      const baseRate = baseChecks.length ? baseChecks.filter(check => check.pass).length / baseChecks.length : 1;
      const textRate = textChecks.length ? textChecks.filter(check => check.pass).length / textChecks.length : 1;
      axisScores.field_constraints = Math.round(Math.min(baseRate, textRate) * 100);
      axisEvidence.field_constraints = 'rule';
      const failures = checks.filter((check) => !check.pass).map((check) => check.label);
      evidence.push(`Declared fields/constraints: ${passCount}/${checks.length} passed`);
      if (failures.length > 0) evidence.push(`Missing or invalid: ${failures.slice(0, 5).join(', ')}`);
    } else {
      axisEvidence.field_constraints = 'unmeasured';
    }

    // -------- 跨字段一致性轴 --------
    const crossRules = requirements.crossFieldRules ?? [];
    if (crossRules.length > 0) {
      const crossChecks = crossRules.map((rule, index) => {
        const pass = evaluateCrossFieldRule(rule, parsed.parsed);
        criterionResults.push(contractCriterion(`cross_${index}`, `cross-field rule ${rule}`, pass));
        return pass;
      });
      const passCount = crossChecks.filter(Boolean).length;
      axisScores.cross_field_consistency = Math.round((passCount / crossRules.length) * 100);
      axisEvidence.cross_field_consistency = 'rule';
      evidence.push(`Cross-field rules: ${passCount}/${crossRules.length} passed`);
      for (const rule of crossRules) {
        if (!evaluateCrossFieldRule(rule, parsed.parsed)) evidence.push(`  - failed rule: ${rule}`);
      }
    } else {
      axisEvidence.cross_field_consistency = 'unmeasured';
    }

    // Parsing is not execution/rendering. Keep this axis absent until a sandbox or renderer is configured.
    axisEvidence.executable = 'unmeasured';

    // -------- 输出纪律轴 --------
    // 注意：payload.fenced 表示「正文取自围栏内部」，本身不是违规；
    // 真正违规的是**围栏之外还有内容**（payload.trailing）或解析器报出的尾部冗余。
    const wrappedOrTrailing = payload.trailing
      || parsed.violations.some((v) => v.type === 'trailing_content');
    axisScores.output_discipline = checkOutputDiscipline(
      modelOutput,
      requirements.outputPolicy ?? requirements.output_policy ?? 'raw_only',
      requirements.allowedFenceLanguages ?? requirements.allowed_fence_languages ?? [],
      wrappedOrTrailing,
    );
    criterionResults.push(contractCriterion('output_discipline', 'Output follows the declared wrapping policy', axisScores.output_discipline === 100));
    axisEvidence.output_discipline = 'rule';
    if (axisScores.output_discipline < 100) {
      evidence.push(wrappedOrTrailing
        ? 'Output wraps the format body in a fence or appends non-format text'
        : 'Output contains a fence or non-format text forbidden by raw_only policy');
    }

    const weightedScore = weightedMeasuredScore(axisScores, axisEvidence, weights);
    // A rounded partial score must not advertise a failed contract as a perfect 100.
    const strictPass = criterionResults.every((criterion) => criterion.status === 'pass');
    const totalScore = strictPass ? weightedScore : Math.min(99, weightedScore);
    if (!strictPass) evidence.push('STRICT_CONTRACT_FAIL: one or more declared checks failed');

    return { axisScores, axisEvidence, criterionResults, totalScore, safetyLevel: 'safe', evidence };
  },
};

function contractCriterion(id: string, description: string, pass: boolean): CriterionResult {
  return { id: `structured_${id}`, description, status: pass ? 'pass' : 'fail', critical: true,
    source: 'rule', evidence: pass ? 'passed' : 'failed' };
}

function readRequirements(scenario: Scenario): Requirements {
  const raw = scenario.requirements as unknown;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Requirements : {};
}

/**
 * scenario.schema 优先；ScenarioDefinition 无 schema 列，因此 requirements.schema 作为
 * 正式承载位置（题集把 JSON Schema 写在 requirements 里）。
 */
function readSchema(scenario: Scenario, requirements: Requirements): Record<string, unknown> | undefined {
  if (scenario.schema && typeof scenario.schema === 'object') return scenario.schema;
  if (requirements.schema && typeof requirements.schema === 'object') return requirements.schema;
  return undefined;
}

function readConstraints(scenario: Scenario, requirements: Requirements): string[] {
  if (Array.isArray(scenario.constraints)) return scenario.constraints;
  if (Array.isArray(requirements.constraints)) return requirements.constraints as string[];
  return [];
}

/**
 * 按题覆盖轴权重。
 * 用于「严格结构」类题目：把权重从近乎白送的语法/纪律轴，转移到真正区分能力的
 * 结构不变量轴上。未声明（或声明非法）时返回 undefined，走默认权重，老题零扰动。
 */
function readAxisWeights(requirements: Requirements): Record<string, number> | undefined {
  const raw = requirements.axis_weights ?? requirements.axisWeights;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const weights: Record<string, number> = {};
  for (const [axis, weight] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof weight === 'number' && Number.isFinite(weight) && weight >= 0) weights[axis] = weight;
  }
  return Object.keys(weights).length > 0 ? weights : undefined;
}

function detectFormat(scenario: Scenario, requirements: Requirements): SupportedFormat {
  if (requirements.format && SUPPORTED_FORMATS.has(requirements.format)) return requirements.format;
  const schemaFormat = scenario.schema && (scenario.schema as Record<string, unknown>).format;
  if (typeof schemaFormat === 'string' && SUPPORTED_FORMATS.has(schemaFormat as SupportedFormat)) {
    return schemaFormat as SupportedFormat;
  }
  const grader = scenario.grader.toLowerCase();
  for (const format of SUPPORTED_FORMATS) if (grader.includes(format)) return format;
  return 'json';
}

/**
 * `a||b||c` 表示备选路径：只要任一命中即视为满足。
 * 分隔符用 `||` 而不是 `|`，因为 markdown 题会把单个 `|`（表格竖线）本身作为声明字段。
 */
function fieldAlternatives(field: string): string[] {
  return field.split('||').map((part) => part.trim()).filter(Boolean);
}

function checkDeclaredField(
  format: SupportedFormat,
  parsedValue: unknown,
  textCorpus: string,
  field: string,
  reviewedFields=false,
): boolean {
  const alternatives = fieldAlternatives(field);
  if (alternatives.length === 0) return false;
  return alternatives.some((alt) => reviewedFields&&format==='yaml'&&!isLiteralToken(alt)
    ?getPath(parsedValue,'**.'+alt)!==undefined:checkSingleField(format, parsedValue, textCorpus, alt));
}

function reviewedFieldCorpus(format:SupportedFormat,text:string):string{
  if(format==='yaml')return text.replace(/^(\s*(?:-\s+)?)(["'])([A-Za-z_][\w.-]*)\2(\s*:)/gm,'$1$3$4');
  if(format==='sql')return text.replace(/\bCREATE\s+DEFINER\s*=\s*(?:`[^`]*`|'[^']*'|[\w.%]+)\s*@\s*(?:`[^`]*`|'[^']*'|[\w.%]+)\s+(PROCEDURE)\b/gi,'CREATE $1');
  if(format==='markdown')return text.replace(/^ {0,3}(~{3,})([^\r\n]*)\r?\n([\s\S]*?)^ {0,3}\1~*[ \t]*$/gm,(_all,_fence,language,body)=>'```'+language+'\n'+body+'```');
  return text;
}

function checkSingleField(
  format: SupportedFormat,
  parsedValue: unknown,
  textCorpus: string,
  field: string,
): boolean {
  if (format === 'json') return getPath(parsedValue, field) !== undefined;
  if (format === 'csv') {
    return Boolean(
      parsedValue && typeof parsedValue === 'object'
        && Array.isArray((parsedValue as { headers?: unknown }).headers)
        && ((parsedValue as { headers: string[] }).headers).includes(field),
    );
  }

  const text = textCorpus;
  if (!text) return false;
  // `re:<正则>`：结构化断言（如 markdown 的「一级标题」「表格行」「有序列表项」）。
  // 单字符字面量（#、|、1.）只能证明「该字符出现过」，区分度极弱且容易被正文偶然命中。
  if (field.startsWith('re:')) {
    try {
      return new RegExp(field.slice(3), 'm').test(text);
    } catch {
      return false;
    }
  }
  const escaped = escapeRegExp(field);
  switch (format) {
    case 'yaml':
      // `---` / `&anchor` / `*alias` 这类结构性 token 无法用 `key:` 形式表达
      if (isLiteralToken(field)) return text.includes(field);
      return new RegExp(`^\\s*${escaped}\\s*:`, 'mi').test(text);
    case 'toml':
      if (isLiteralToken(field)) return text.includes(field);
      // 支持 [section] 与数组表 [[section]]（字段名写裸段名，如 bin 匹配 [[bin]]）
      return new RegExp(`(?:^\\s*\\[\\[?${escaped}\\]\\]?\\s*$|^\\s*${escaped}\\s*=)`, 'mi').test(text);
    case 'xml':
      // `xml` 字段对 XML 题指的是 XML 声明 `<?xml ... ?>`，不是同名标签
      if (field.toLowerCase() === 'xml') return /<\?xml/i.test(text);
      // XSD built-in types appear as values of type="xs:...", not as tag names.
      if (/^(?:[\w.-]+:)?(?:positiveInteger|nonNegativeInteger|integer|decimal|boolean|string|date|dateTime)$/.test(field)) {
        return new RegExp(`\\b(?:type|base)\\s*=\\s*["']${escaped}["']`, 'i').test(text);
      }
      return new RegExp(`<(?:[\\w.-]+:)?${escaped}(?:\\s|>|/)`, 'i').test(text)
        || new RegExp(`\\s(?:[\\w.-]+:)?${escaped}\\s*=`, 'i').test(text);
    case 'html':
      if (field.toUpperCase() === 'DOCTYPE') return /^<!doctype\s+html/i.test(text);
      // 标签形式 <style> 或 内联属性形式 style="..."（题面要求「内联 CSS」时后者才算达标）
      return new RegExp(`<${escaped}(?:\\s|>)`, 'i').test(text)
        || new RegExp(`\\b${escaped}\\s*=\\s*["']`, 'i').test(text);
    case 'sql':
      return new RegExp(`\\b${escaped.replace(/\s+/g, '\\s+')}\\b`, 'i').test(text);
    case 'mermaid':
    case 'markdown':
    case 'regex':
      return text.includes(field);
    default:
      return false;
  }
}

/** 以非标识符字符开头的声明字段视为字面 token（`---`、`&anchor`、`*alias`、`#`、`|` …）。 */
function isLiteralToken(field: string): boolean {
  return /^[^\w\u4e00-\u9fff]/.test(field);
}

function getPath(value: unknown, path: string): unknown {
  // 空索引 `[]` 表示「数组本身」，不是某个下标 → 直接去掉，交给数组分支处理
  const parts = path.replace(/\[\]/g, '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  return resolvePath(value, parts, 0);
}

/**
 * 解析 JSON 路径。
 * `**` 表示「任意深度」：用于题面只规定字段名、未规定外层容器名的场景
 * （例如金额字段既可能平铺在顶层，也可能收在 amounts / amount / totals 之下）。
 */
function resolvePath(current: unknown, parts: string[], depth: number): unknown {
  if (parts.length === 0) return current;
  if (depth > 24) return undefined;

  const [head, ...rest] = parts;
  if (head === '**') {
    const queue: unknown[] = [current];
    const seen = new Set<unknown>();
    while (queue.length > 0) {
      const node = queue.shift();
      if (node === null || typeof node !== 'object' || seen.has(node)) continue;
      seen.add(node);
      const hit = resolvePath(node, rest, depth + 1);
      if (hit !== undefined) return hit;
      if (Array.isArray(node)) queue.push(...node);
      else queue.push(...Object.values(node as Record<string, unknown>));
    }
    return undefined;
  }

  if (Array.isArray(current)) return resolvePath(current[Number(head)], rest, depth + 1);
  if (current && typeof current === 'object') {
    return resolvePath((current as Record<string, unknown>)[head], rest, depth + 1);
  }
  return undefined;
}

/** 与 getPath 相同，但支持 `a||b` 备选路径。 */
function getPathAny(data: unknown, spec: string): unknown {
  for (const alt of fieldAlternatives(spec)) {
    const value = getPath(data, alt);
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * 严格结构断言规则语言（2026-09-16 新增，用于恢复该维度的区分度）。
 *
 * 背景：只检查「字段是否存在」是天花板效应的主因 —— 现代模型几乎都能把字形凑齐，
 * 于是分数全部堆在 90+。以下规则全部落在**格式/结构域**（不涉及外部事实抽取，
 * 避免与 data_extraction 维度重叠），且每条都可确定性判定，模型会真实地失败：
 *
 *   required:<path>                              路径存在（支持 a||b / **）
 *   type:<path>=<jsonType>                       值的 JSON 类型（object/array/string/number/integer/boolean/null）
 *   valueEq:<path>=<literal>                     值等于字面量（字符串/数字/true/false/null）
 *   nonempty:<path>                              非空
 *   count:<regex>:<op><n>                        正文正则命中次数（op ∈ >= <= ==）
 *   keys:<path>=a,b,c                            对象键集**精确相等**（无多余、无缺失）
 *   keyOrder:<path>=a,b,c                        对象键**顺序精确一致**
 *   reAll:<path>.<field>:<regex>                 数组每个元素的字段匹配正则
 *   maxDecimals:<path>.<field>=<n>               数组每个元素字段小数位不超过 n（抓未舍入）
 *   unique:<path>.<field>                        数组字段值互不相同
 *   sorted:<path>=<f>:asc,<g>:desc               数组按多键排序
 *   ref:<path>.<field> in <path2>.<field>        引用完整性（外键必须存在于主表）
 *   sumEq:<path>.<field>=<targetPath>:<tol>      数组字段求和等于目标（默认容差 0.011）
 *   productEq:<path>.<field>=<a>*<b>:<decimals>  每个元素满足乘积恒等式
 *   runningTotal:<path>.<field>=<delta>:<init>   累计恒等式 f[i] = f[i-1] + delta[i]
 *   schemaValidates:<schemaPath>:<instancePath>  文档内的 schema 必须接受同文档的实例（自洽）
 *   schemaRejects:<schemaPath>:<instancePath>    反向自洽：实例必须被该 schema 拒绝
 *   keysAll:<path>=a,b,c                         数组中**每个元素**的键集精确相等
 *   length:<path>=<n>                            数组/对象元素个数精确等于 n
 *   ratioEq:<path>.<field>=<srcField>*<factor>:<decimals>  比例恒等式（如 tax = amount×0.06）
 *   chainEq:<path>.<a>=<b>:<initial>             a[i] 必须等于 b[i-1]，且 a[0]=<initial>
 *   csvCell:<rowIndex>:<colIndex>:<regex>        解析后的 CSV 单元格内容（RFC4180 往返）
 *   order:<tokenA>|<tokenB>                      A 必须出现在 B 之前（文本类格式的顺序）
 *
 * 新颖约束规则集（2026-09-16 加，对齐 IFBench「OOD 可验证约束」配方，
 * 约束类别取自其分类法：count / ratio / words / format / custom / copy）：
 *   whereEq:<path>.<field>=<value>:<op><n>       满足谓词的元素个数（count）
 *   whereRatio:<path>.<field>=<value>:<a>/<b>    谓词命中的比例（ratio）
 *   uniqueTuple:<path>=<f1>,<f2>                 复合键唯一（custom）
 *   setEquals:<path>.<field>=<v1,v2,...>         多重集完全相等（custom）
 *   beforeInArray:<path>.<field>=<vA>|<vB>       指定元素的前后顺序（custom）
 *   keyOrderDesc:<path>                          键按严格降序排列（format）
 *   keyLengthMax:<path>=<n>                      每个键长度不超过 n（format）
 *   multipleOf:<path>.<field>=<n>                整倍约束（format）
 *   noNulls:<path>                               子树内无 null（custom）
 *   depthEquals:<path>=<n>                       嵌套深度精确值（custom）
 *   nodeCount:<path>=<n> / leafCount:<path>=<n>  对象节点数 / 叶子数（custom，树形结构规模）
 *   notMatchAll:<path>.<field>:<regex>           元素字符串不得匹配（words，负面约束）
 *   uniqueCharsAll:<path>.<field>                每个元素的字符串内字符互不重复（words）
 *   charCount:<path>.<field>=<c>:<op><n>         某字符在全部元素中的出现总次数（count）
 *   deepEq:<path>=<jsonLiteral>                  与 JSON 字面量逐字节相等（copy）
 *   jsonEq:<path>=<jsonLiteral>                  JSON 值相等（对象键序无关、数组有序）
 *   matches:<path>:<regex>                       标量字符串符合正则表达式
 *   minLength:<path>=<n>                         数组最少 n 项
 *   minProperties:<path>=<n>                     对象至少 n 个键
 *   someStringContainsAll:<path>=<jsonArray>     子树中某个字符串同时包含指定字符
 *   csvSomeCell:<column>:<regex>                 CSV 某列至少一个数据单元匹配
 *   csvAllCell:<column>:<regex>                  CSV 某列全部数据单元匹配
 *   csvColumnSetEq:<column>=<jsonArray>          CSV 一列的多重集完全相等
 *   csvCellCount:<column>:<value>:>=<n>         CSV 指定值出现次数下界
 *   csvNumericRange:<column>:<min>:<max>        CSV 一列数字落在闭区间内
 *   csvSalesFixture                              固定销售转换题的逐行及汇总校验
 *   regexPatternFixtures                         五类正则在外部正反样例上的功能校验
 *   arrayLookupEq:<path>.<key>=<jsonObject>      按键查找数组元素并核对指定字段
 *   arraySequence:<path>.<field>=<jsonArray>     数组字段序列精确相等
 *   arrayMappedCode:<path>.<code>=<source>:<prefix>:<width> 根据数字字段生成零填充代码
 *   minAll:<path>.<field>=<number>                数组每项数字字段下界
 *   notValueAll:<path>.<field>=<literal>         数组每项字段不得等于指定值
 *   differenceEq:<path>.<target>=<a>-<b>        数组每项的差值恒等式
 *   schemaValidatesAll:<schemaPath>:<arrayPath>  输出 Schema 接受数组的全部元素
 *   embeddedCsvHeaders:<path>=<jsonArray>        JSON 内嵌 CSV 的表头
 *   embeddedCsvRows:<path>=<n>                   JSON 内嵌 CSV 的数据行数
 *   atLeast:<path>=<number>                      数值下界
 *   jsonSetEq:<path>=<jsonArray>                  数组元素作为多重集相等
 *   arrayContainsAll:<path>=<jsonArray>          数组包含所有指定值
 *   nestedLength:<outer>[].<child>=<n>           每个父记录的子数组长度
 *   nestedFields:<outer>[].<child>=a,b           每个子记录的精确键集
 *   nestedSequence:<outer>[].<child>.<field>=<jsonArray> 每组子记录的字段顺序
 *   nestedSum:<outer>[].<child>.<field>=<target> 每组子记录求和
 *   nestedDifference:<outer>[].<child>.<target>=<a>-<b> 每个子记录的差值
 *   nestedPositive:<outer>[].<child>.<field>     每个子记录的正数约束
 *   nestedMaxDecimals:<outer>[].<child>.<field>=<n> 每个子记录的小数位上限
 *   nestedOptionalMatch:<outer>[].<child>.<field>:<regex> 若字段存在则必须匹配
 *   schemaAccepts:<schemaPath>=<jsonLiteral>     生成的 JSON Schema 接受固定样本
 *   schemaRejectsLiteral:<schemaPath>=<jsonLiteral> 生成的 JSON Schema 拒绝固定样本
 *   jsonPointer:<pathToPointer>=<jsonLiteral>    文档内声明的 RFC6901 指针必须解析到该值（copy/format）
 *   sumEq 的目标可以是路径，也可以是字面量数字（用于校验回显数据与题面一致）
 */
function evaluateConstraint(constraint: string, data: unknown, corpus: string): boolean {
  if (constraint.startsWith('required:')) return getPathAny(data, constraint.slice(9).trim()) !== undefined;

  // JSON 类型语义（object/array/string/number/integer/boolean/null），
  // 而不是 JS 的 typeof —— 否则 `type:schema.type=object` 对字符串 "object" 永远不成立。
  const type = constraint.match(/^type:([^=]+)=(\w+)$/);
  if (type) return matchesJsonType(getPathAny(data, type[1].trim()), type[2]);

  if (constraint.startsWith('nonempty:')) {
    const value = getPathAny(data, constraint.slice(9));
    return value !== undefined && value !== null && value !== '';
  }

  const matches = constraint.match(/^matches:([^:]+):(.+)$/);
  if (matches) {
    const value = getPathAny(data, matches[1].trim());
    if (typeof value !== 'string') return false;
    try { return new RegExp(matches[2], 'u').test(value); }
    catch { return false; }
  }

  const minLength = constraint.match(/^minLength:([^=]+)=(\d+)$/);
  if (minLength) {
    const value = getPathAny(data, minLength[1].trim());
    return Array.isArray(value) && value.length >= Number(minLength[2]);
  }

  const minProperties = constraint.match(/^minProperties:([^=]+)=(\d+)$/);
  if (minProperties) {
    const value = getPathAny(data, minProperties[1].trim());
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && Object.keys(value).length >= Number(minProperties[2]);
  }

  const someStringContainsAll = constraint.match(/^someStringContainsAll:([^=]+)=(.+)$/);
  if (someStringContainsAll) {
    const scope = someStringContainsAll[1].trim();
    const root = scope === '.' ? data : getPathAny(data, scope);
    try {
      const fragments = JSON.parse(someStringContainsAll[2]);
      if (!Array.isArray(fragments) || !fragments.every(x => typeof x === 'string')) return false;
      const visit = (value: unknown): boolean => typeof value === 'string'
        ? fragments.every(fragment => value.includes(fragment))
        : value !== null && typeof value === 'object'
          && Object.values(value).some(visit);
      return visit(root);
    } catch { return false; }
  }

  const arrayLookup = constraint.match(/^arrayLookupEq:([^=]+)=(.+)$/);
  if (arrayLookup) {
    const [arrayPath, key] = splitFieldPath(arrayLookup[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (!rows || !key) return false;
    try {
      const expected = JSON.parse(arrayLookup[2]) as Record<string, Record<string, unknown>>;
      if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return false;
      return rows.length === Object.keys(expected).length && Object.entries(expected).every(([name, fields]) => {
        const matches = rows.filter(row => pick(row, key) === name);
        return matches.length === 1 && fields && typeof fields === 'object'
          && Object.entries(fields).every(([field, value]) => sameJsonValue(pick(matches[0], field), value));
      });
    } catch { return false; }
  }

  const arraySequence = constraint.match(/^arraySequence:([^=]+)=(.+)$/);
  if (arraySequence) {
    const [arrayPath, field] = splitFieldPath(arraySequence[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (!rows) return false;
    try { return sameJsonValue(rows.map(row => pick(row, field)), JSON.parse(arraySequence[2])); }
    catch { return false; }
  }

  const arrayMappedCode = constraint.match(/^arrayMappedCode:([^=]+)=([^:]+):([^:]*):(\d+)$/);
  if (arrayMappedCode) {
    const [arrayPath, field] = splitFieldPath(arrayMappedCode[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    return Boolean(rows?.length) && rows!.every(row => {
      const source = pick(row, arrayMappedCode[2]);
      return Number.isInteger(source) && pick(row, field) === `${arrayMappedCode[3]}${String(source).padStart(Number(arrayMappedCode[4]), '0')}`;
    });
  }

  const minAll = constraint.match(/^minAll:([^=]+)=(-?\d+(?:\.\d+)?)$/);
  if (minAll) {
    const [arrayPath, field] = splitFieldPath(minAll[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    return Boolean(rows?.length) && rows!.every(row => typeof pick(row, field) === 'number'
      && (pick(row, field) as number) >= Number(minAll[2]));
  }

  const notValueAll = constraint.match(/^notValueAll:([^=]+)=(.+)$/);
  if (notValueAll) {
    const [arrayPath, field] = splitFieldPath(notValueAll[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    const forbidden = coerceLiteral(notValueAll[2]);
    return Boolean(rows?.length) && rows!.every(row => pick(row, field) !== undefined && !sameJsonValue(pick(row, field), forbidden));
  }

  const differenceEq = constraint.match(/^differenceEq:([^=]+)=([\w]+)-([\w]+)$/);
  if (differenceEq) {
    const [arrayPath, field] = splitFieldPath(differenceEq[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    return Boolean(rows?.length) && rows!.every(row => {
      const target = pick(row, field), left = pick(row, differenceEq[2]), right = pick(row, differenceEq[3]);
      return typeof target === 'number' && typeof left === 'number' && typeof right === 'number'
        && Math.abs(target - (left - right)) <= 0.001;
    });
  }

  const schemaValidatesAll = constraint.match(/^schemaValidatesAll:([^:]+):(.+)$/);
  if (schemaValidatesAll) {
    const schema = getPathAny(data, schemaValidatesAll[1].trim());
    const rows = getPathAny(data, schemaValidatesAll[2].trim());
    return Boolean(schema && typeof schema === 'object' && !Array.isArray(schema)
      && Array.isArray(rows) && rows.length > 0
      && rows.every(row => countSchemaViolations(row, schema as Record<string, unknown>) === 0));
  }

  const atLeast = constraint.match(/^atLeast:([^=]+)=(-?\d+(?:\.\d+)?)$/);
  if (atLeast) {
    const value = getPathAny(data, atLeast[1].trim());
    return typeof value === 'number' && Number.isFinite(value) && value >= Number(atLeast[2]);
  }

  const arraySet = constraint.match(/^(jsonSetEq|arrayContainsAll):([^=]+)=(.+)$/);
  if (arraySet) {
    const actual = getPathAny(data, arraySet[2].trim());
    if (!Array.isArray(actual)) return false;
    try {
      const expected = JSON.parse(arraySet[3]);
      if (!Array.isArray(expected)) return false;
      if (arraySet[1] === 'jsonSetEq' && actual.length !== expected.length) return false;
      const pool = [...actual];
      for (const value of expected) {
        const index = pool.findIndex(item => sameJsonValue(item, value));
        if (index < 0) return false;
        pool.splice(index, 1);
      }
      return true;
    } catch { return false; }
  }

  const nested = constraint.match(/^(nestedLength|nestedFields|nestedSequence|nestedSum|nestedDifference|nestedPositive|nestedMaxDecimals):([^[]+)\[\]\.([^=]+?)(?:=(.+))?$/);
  if (nested) {
    const parents = getPathAny(data, nested[2].trim());
    if (!Array.isArray(parents) || parents.length === 0) return false;
    const kind = nested[1], path = nested[3].trim(), expected = nested[4];
    const parts = path.split('.');
    const childName = parts[0], field = parts.slice(1).join('.');
    return parents.every(parent => {
      const children = pick(parent, childName);
      if (!Array.isArray(children) || children.length === 0) return false;
      if (kind === 'nestedLength') return children.length === Number(expected);
      if (kind === 'nestedFields') {
        const keys = (expected ?? '').split(',').map(x => x.trim()).sort();
        return children.every(child => child !== null && typeof child === 'object' && !Array.isArray(child)
          && sameJsonValue(Object.keys(child as object).sort(), keys));
      }
      if (!field) return false;
      if (kind === 'nestedSequence') {
        try { return sameJsonValue(children.map(child => pick(child, field)), JSON.parse(expected ?? '')); }
        catch { return false; }
      }
      if (kind === 'nestedPositive') return children.every(child => {
        const value = pick(child, field);
        return typeof value === 'number' && value > 0;
      });
      if (kind === 'nestedMaxDecimals') return children.every(child => {
        const value = pick(child, field);
        return typeof value === 'number' && countDecimals(value) >= 0 && countDecimals(value) <= Number(expected);
      });
      if (kind === 'nestedSum') {
        const values = children.map(child => pick(child, field));
        const target = pick(parent, expected?.trim() ?? '');
        return values.every(x => typeof x === 'number') && typeof target === 'number'
          && Math.abs((values as number[]).reduce((a, b) => a + b, 0) - target) <= 0.001;
      }
      if (kind === 'nestedDifference') {
        const terms = expected?.match(/^([\w]+)-([\w]+)$/);
        return Boolean(terms) && children.every(child => {
          const target = pick(child, field), left = pick(child, terms![1]), right = pick(child, terms![2]);
          return typeof target === 'number' && typeof left === 'number' && typeof right === 'number'
            && Math.abs(target - (left - right)) <= 0.001;
        });
      }
      return false;
    });
  }

  const nestedOptionalMatch = constraint.match(/^nestedOptionalMatch:([^[]+)\[\]\.([^:]+):(.+)$/);
  if (nestedOptionalMatch) {
    const parents = getPathAny(data, nestedOptionalMatch[1].trim());
    const [childName, ...fieldParts] = nestedOptionalMatch[2].split('.');
    const field = fieldParts.join('.');
    if (!Array.isArray(parents) || !parents.length || !childName || !field) return false;
    try {
      const pattern = new RegExp(nestedOptionalMatch[3]);
      return parents.every(parent => {
        const children = pick(parent, childName);
        return Array.isArray(children) && children.every(child => {
          const value = pick(child, field);
          return value === undefined || typeof value === 'string' && pattern.test(value);
        });
      });
    } catch { return false; }
  }

  const embeddedCsv = constraint.match(/^(embeddedCsvHeaders|embeddedCsvRows):([^=]+)=(.+)$/);
  if (embeddedCsv) {
    const value = getPathAny(data, embeddedCsv[2].trim());
    if (typeof value !== 'string') return false;
    const parsedCsv = parseByFormat('csv', value);
    if (parsedCsv.violations.some(isSyntaxViolation)) return false;
    const csv = parsedCsv.parsed as { headers?: unknown; rows?: unknown } | undefined;
    if (embeddedCsv[1] === 'embeddedCsvRows')
      return Array.isArray(csv?.rows) && csv.rows.length === Number(embeddedCsv[3]);
    try { return sameJsonValue(csv?.headers, JSON.parse(embeddedCsv[3])); }
    catch { return false; }
  }

  const csvColumn = constraint.match(/^(csvSomeCell|csvAllCell):(\d+):(.+)$/);
  if (csvColumn) {
    const rows = (data as { rows?: unknown } | null)?.rows;
    if (!Array.isArray(rows) || rows.length === 0) return false;
    try {
      const pattern = new RegExp(csvColumn[3], 's');
      const hits = rows.map(row => Array.isArray(row) && typeof row[Number(csvColumn[2])] === 'string'
        && pattern.test(row[Number(csvColumn[2])]));
      return csvColumn[1] === 'csvAllCell' ? hits.every(Boolean) : hits.some(Boolean);
    } catch { return false; }
  }

  const csvRows = (data as { rows?: unknown } | null)?.rows;
  const csvColumnSet = constraint.match(/^csvColumnSetEq:(\d+)=(.+)$/);
  if (csvColumnSet) {
    if (!Array.isArray(csvRows)) return false;
    try {
      const expected = JSON.parse(csvColumnSet[2]);
      if (!Array.isArray(expected) || csvRows.length !== expected.length) return false;
      const actual = csvRows.map(row => Array.isArray(row) ? row[Number(csvColumnSet[1])] : undefined);
      return expected.every(value => {
        const index = actual.findIndex(item => item === value);
        if (index < 0) return false;
        actual.splice(index, 1);
        return true;
      });
    } catch { return false; }
  }

  const csvCellCount = constraint.match(/^csvCellCount:(\d+):([^:]+):>=(\d+)$/);
  if (csvCellCount) return Array.isArray(csvRows)
    && csvRows.filter(row => Array.isArray(row) && row[Number(csvCellCount[1])] === csvCellCount[2]).length >= Number(csvCellCount[3]);

  const csvNumericRange = constraint.match(/^csvNumericRange:(\d+):(-?\d+(?:\.\d+)?):(-?\d+(?:\.\d+)?)$/);
  if (csvNumericRange) return Array.isArray(csvRows) && csvRows.length > 0 && csvRows.every(row => {
    const raw = Array.isArray(row) ? row[Number(csvNumericRange[1])] : undefined;
    if (typeof raw !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(raw)) return false;
    const number = Number(raw);
    return number >= Number(csvNumericRange[2]) && number <= Number(csvNumericRange[3]);
  });

  if (constraint === 'csvSalesFixture') {
    const headers = (data as { headers?: unknown } | null)?.headers;
    if (!sameJsonValue(headers, ['区域','产品','数量','单价','小计']) || !Array.isArray(csvRows) || csvRows.length !== 10) return false;
    const quantities: Record<string, number[]> = { 北京: [150,80,45], 上海: [200,120,60], 广州: [100,60,30] };
    const prices = [299,599,1299];
    const expected = Object.entries(quantities).flatMap(([region, counts]) => counts.map((qty, index) =>
      [region, `产品${'ABC'[index]}`, qty, prices[index], qty * prices[index]]));
    const money = (value: unknown) => typeof value === 'string' ? Number(value.replace(/[¥￥,\s]/g, '')) : NaN;
    const actual = csvRows.slice(0, 9).map(row => Array.isArray(row) && row.length === 5
      ? [typeof row[0] === 'string' ? row[0].replace(/区$/, '') : row[0], row[1], money(row[2]), money(row[3]), money(row[4])] : null);
    if (!expected.every(want => {
      const index = actual.findIndex(got => sameJsonValue(got, want));
      if (index < 0) return false;
      actual.splice(index, 1);
      return true;
    })) return false;
    const total = csvRows[9];
    return Array.isArray(total) && total.length === 5 && total[0] === '合计'
      && (total[2] === '' || money(total[2]) === 845) && money(total[4]) === 465655;
  }

  if (constraint === 'regexPatternFixtures'||constraint==='regexPatternFixturesV2'||constraint==='regexPatternFixturesV3') {
    const patterns = (data as { patterns?: unknown } | null)?.patterns;
    if (!Array.isArray(patterns) || patterns.length !== 5) return false;
    const fixtures: { name: RegExp; yes: string[]; no: string[] }[] = [
      { name: /手机|电话/, yes: ['13812345678','14712345678','16612345678','19912345678'], no: ['12812345678','23812345678','1381234567'] },
      { name: /身份/, yes: ['11010119900307123X','440305198712120012'], no: constraint==='regexPatternFixturesV3'
        ?['11010119900307123','11010119900307123A','01010119900307123X']:['11010119900307123','11010119901307123X'] },
      { name: /车牌/, yes: ['京A12345','沪AD12345','粤B12345'], no: ['京A1234','AA12345'] },
      { name: /金额|人民币/, yes: ['¥1,234,567.89','99.9','¥100'], no: ['¥1,23,456.78','¥1234.567'] },
      { name: /日期/, yes: ['2024年3月15日','二〇二四年三月十五日'], no: ['2024/3/15','2024年3月'] },
    ];
    if(constraint==='regexPatternFixturesV2'||constraint==='regexPatternFixturesV3'){
      const matches=patterns.map(item=>{
        if(!item||typeof item!=='object'||typeof item.regex!=='string'
          ||!Array.isArray(item.examples)||!Array.isArray(item.non_examples)
          ||!item.examples.every((s:unknown)=>typeof s==='string')||!item.non_examples.every((s:unknown)=>typeof s==='string'))return [];
        try{const re=new RegExp(item.regex);
          if(!item.examples.every((s:string)=>re.test(s))||!item.non_examples.every((s:string)=>!re.test(s)))return [];
          return fixtures.flatMap((fixture,index)=>fixture.yes.every(sample=>re.test(sample))&&fixture.no.every(sample=>!re.test(sample))?[index]:[]);
        }catch{return [];}
      });
      const assign=(row:number,used:Set<number>):boolean=>row===matches.length||matches[row].some(index=>!used.has(index)&&assign(row+1,new Set([...used,index])));
      return assign(0,new Set());
    }
    return fixtures.every(fixture => {
      const hits = patterns.filter(item => item && typeof item === 'object'
        && typeof item.name === 'string' && fixture.name.test(item.name));
      if (hits.length !== 1 || typeof hits[0].regex !== 'string') return false;
      try {
        const re = new RegExp(hits[0].regex);
        return fixture.yes.every(sample => re.test(sample)) && fixture.no.every(sample => !re.test(sample));
      } catch { return false; }
    });
  }

  const schemaFixture = constraint.match(/^(schemaAccepts|schemaRejectsLiteral):([^=]+)=(.+)$/);
  if (schemaFixture) {
    const schema = schemaFixture[2].trim() === '.' ? data : getPathAny(data, schemaFixture[2].trim());
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
    try {
      const violations = countSchemaViolations(JSON.parse(schemaFixture[3]), schema as Record<string, unknown>);
      return schemaFixture[1] === 'schemaAccepts' ? violations === 0 : violations > 0;
    } catch { return false; }
  }

  const count = constraint.match(/^count:(.+):(>=|<=|==)(\d+)$/);
  if (count) {
    let hits = 0;
    try {
      hits = (corpus.match(new RegExp(count[1], 'gm')) ?? []).length;
    } catch {
      return false;
    }
    const target = Number(count[3]);
    return count[2] === '>=' ? hits >= target : count[2] === '<=' ? hits <= target : hits === target;
  }

  const keys = constraint.match(/^keys:([^=]+)=(.+)$/);
  if (keys) {
    const node = getPathAny(data, keys[1].trim());
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    const actual = Object.keys(node as Record<string, unknown>).sort();
    const expected = keys[2].split(',').map((k) => k.trim()).filter(Boolean).sort();
    return actual.length === expected.length && actual.every((k, i) => k === expected[i]);
  }

  const keyOrder = constraint.match(/^keyOrder:([^=]+)=(.+)$/);
  if (keyOrder) {
    const node = getPathAny(data, keyOrder[1].trim());
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    const actual = Object.keys(node as Record<string, unknown>);
    const expected = keyOrder[2].split(',').map((k) => k.trim()).filter(Boolean);
    return actual.length === expected.length && actual.every((k, i) => k === expected[i]);
  }

  const reAll = constraint.match(/^reAll:([^:]+):(.+)$/);
  if (reAll) {
    const [arrayPath, field] = splitFieldPath(reAll[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    let pattern: RegExp;
    try {
      pattern = new RegExp(reAll[2]);
    } catch {
      return false;
    }
    return rows.every((row) => {
      const value = pick(row, field);
      return typeof value === 'string' && pattern.test(value);
    });
  }

  // JSON 数字不保留尾随零（21.00 解析后就是 21），因此只能断言「小数位不超过 n」，
  // 用来抓未舍入的结果（如 21.004999999999995 / 21.005）。命名如实反映语义。
  const maxDecimals = constraint.match(/^maxDecimals:([^=]+)=(\d+)$/);
  if (maxDecimals) {
    const [arrayPath, field] = splitFieldPath(maxDecimals[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const limit = Number(maxDecimals[2]);
    return rows.every((row) => {
      const value = pick(row, field);
      const places = typeof value === 'number' ? countDecimals(value) : -1;
      return places >= 0 && places <= limit;
    });
  }

  const unique = constraint.match(/^unique:(.+)$/);
  if (unique) {
    const [arrayPath, field] = splitFieldPath(unique[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const seen = new Set<string>();
    for (const row of rows) {
      const value = pick(row, field);
      const key = JSON.stringify(value);
      if (seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  }

  const sorted = constraint.match(/^sorted:([^=]+)=(.+)$/);
  if (sorted) {
    const rows = asArray(getPathAny(data, sorted[1].trim()));
    if (rows === null || rows.length < 2) return false;
    const criteria = sorted[2].split(',').map((part) => {
      const [field, dir] = part.trim().split(':');
      return { field: field.trim(), desc: (dir ?? 'asc').trim().toLowerCase() === 'desc' };
    });
    for (let i = 1; i < rows.length; i++) {
      for (const { field, desc } of criteria) {
        const left = (rows[i - 1] as Record<string, unknown>)?.[field];
        const right = (rows[i] as Record<string, unknown>)?.[field];
        const cmp = compareValues(left, right);
        if (cmp === 0) continue;
        if (desc ? cmp < 0 : cmp > 0) return false;
        break;
      }
    }
    return true;
  }

  const ref = constraint.match(/^ref:([^:]+)\s+in\s+(.+)$/);
  if (ref) {
    const [childPath, childField] = splitFieldPath(ref[1]);
    const [parentPath, parentField] = splitFieldPath(ref[2]);
    const children = asArray(getPathAny(data, childPath));
    const parents = asArray(getPathAny(data, parentPath));
    if (children === null || parents === null) return false;
    const allowed = new Set(parents.map((p) => JSON.stringify(pick(p, parentField))));
    return children.every((c) => allowed.has(JSON.stringify(pick(c, childField))));
  }

  const sumEq = constraint.match(/^sumEq:([^=]+)=(.+?)(?::([\d.]+))?$/);
  if (sumEq) {
    const [arrayPath, field] = splitFieldPath(sumEq[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    // 目标既可以是文档内的路径，也可以是字面量数字（用于「回显的输入数据必须与题面一致」）
    const literalTarget = /^-?\d+(\.\d+)?$/.test(sumEq[2].trim()) ? Number(sumEq[2].trim()) : undefined;
    const target = literalTarget ?? getPathAny(data, sumEq[2].trim());
    if (rows === null || rows.length === 0 || typeof target !== 'number') return false;
    const total = rows.reduce<number>((acc, row) => {
      const value = pick(row, field);
      return typeof value === 'number' ? acc + value : NaN;
    }, 0);
    if (!Number.isFinite(total)) return false;
    const tol = sumEq[3] ? Number(sumEq[3]) : 0.011;
    return Math.abs(total - target) <= tol;
  }

  const productEq = constraint.match(/^productEq:([^=]+)=([^=*]+)\*([^:]+)(?::(\d+))?$/);
  if (productEq) {
    const [arrayPath, field] = splitFieldPath(productEq[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const left = productEq[2].trim();
    const right = productEq[3].trim();
    const wanted = productEq[4] ? Number(productEq[4]) : null;
    const tol = wanted === null ? 0.011 : 0.5 * Math.pow(10, -wanted) + 1e-6;
    return rows.every((row) => {
      const node = row as Record<string, unknown>;
      const target = pick(node, field);
      const a = pick(node, left);
      const b = pick(node, right);
      if (typeof target !== 'number' || typeof a !== 'number' || typeof b !== 'number') return false;
      // 「小数位不超过 n」：JSON 不保留尾随零，只能抓未舍入的精度溢出
      if (wanted !== null && countDecimals(target) > wanted) return false;
      return Math.abs(target - a * b) <= tol;
    });
  }

  const running = constraint.match(/^runningTotal:([^=]+)=([^:]+)(?::([\d.-]+))?$/);
  if (running) {
    const [arrayPath, field] = splitFieldPath(running[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const deltaField = running[2].trim();
    let running0 = running[3] === undefined ? null : Number(running[3]);
    let previous = running0;
    for (const row of rows) {
      const node = row as Record<string, unknown>;
      const value = pick(node, field);
      const delta = pick(node, deltaField);
      if (typeof value !== 'number' || typeof delta !== 'number') return false;
      if (previous !== null && Math.abs(value - (previous + delta)) > 0.011) return false;
      previous = value;
    }
    return true;
  }

  const selfValidate = constraint.match(/^schemaValidates:([^:]+):(.+)$/);
  if (selfValidate) {
    const schema = getPathAny(data, selfValidate[1].trim());
    const instance = getPathAny(data, selfValidate[2].trim());
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
    if (instance === undefined) return false;
    return countSchemaViolations(instance, schema as Record<string, unknown>) === 0;
  }

  // 反向自洽：声明「这个实例必须被该 schema 拒绝」——用于检验模型是否真懂自己的约束
  const selfReject = constraint.match(/^schemaRejects:([^:]+):(.+)$/);
  if (selfReject) {
    const schema = getPathAny(data, selfReject[1].trim());
    const instance = getPathAny(data, selfReject[2].trim());
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return false;
    if (instance === undefined) return false;
    return countSchemaViolations(instance, schema as Record<string, unknown>) > 0;
  }

  const keysAll = constraint.match(/^keysAll:([^=]+)=(.+)$/);
  if (keysAll) {
    const rows = asArray(getPathAny(data, keysAll[1].trim()));
    if (rows === null || rows.length === 0) return false;
    const expected = keysAll[2].split(',').map((k) => k.trim()).filter(Boolean).sort();
    return rows.every((row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
      const actual = Object.keys(row as Record<string, unknown>).sort();
      return actual.length === expected.length && actual.every((k, i) => k === expected[i]);
    });
  }

  const length = constraint.match(/^length:([^=]+)=(\d+)$/);
  if (length) {
    const container = asArray(getPathAny(data, length[1].trim()));
    return container !== null && container.length === Number(length[2]);
  }

  const ratioEq = constraint.match(/^ratioEq:([^=]+)=([^=*]+)\*([^:]+)(?::(\d+))?$/);
  if (ratioEq) {
    const [arrayPath, field] = splitFieldPath(ratioEq[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const sourceField = ratioEq[2].trim();
    const factor = Number(ratioEq[3].trim());
    if (!Number.isFinite(factor)) return false;
    const limit = ratioEq[4] ? Number(ratioEq[4]) : null;
    // 二进制的半单位边界（如 1.305 恰好落在 0.5×10⁻² 上）会因浮点表示被判超差，
    // 加 1e-6 的表示误差余量，避免对「正确舍入」的输出产生假阴性。
    const tol = limit === null ? 0.011 : 0.5 * Math.pow(10, -limit) + 1e-6;
    return rows.every((row) => {
      const node = row as Record<string, unknown>;
      const target = pick(node, field);
      const source = pick(node, sourceField);
      if (typeof target !== 'number' || typeof source !== 'number') return false;
      if (limit !== null && countDecimals(target) > limit) return false;
      return Math.abs(target - source * factor) <= tol;
    });
  }

  // 链式恒等式：a[i] === b[i-1]，且 a[0] === initial —— 长列表一致性最有效的判别器
  const chain = constraint.match(/^chainEq:([^=]+)\.([^=]+)=([^:]+)(?::([\d.-]+))?$/);
  if (chain) {
    const rows = asArray(getPathAny(data, chain[1].trim()));
    if (rows === null || rows.length === 0) return false;
    const leftField = chain[2].trim();
    const rightField = chain[3].trim();
    const initial = chain[4] === undefined ? null : Number(chain[4]);
    let previousRight: number | null = initial;
    for (const row of rows) {
      const node = row as Record<string, unknown>;
      const left = pick(node, leftField);
      const right = pick(node, rightField);
      if (typeof left !== 'number' || typeof right !== 'number') return false;
      if (previousRight !== null && Math.abs(left - previousRight) > 0.011) return false;
      previousRight = right;
    }
    return true;
  }

  const valueEq = constraint.match(/^valueEq:([^=]+)=(.+)$/);
  if (valueEq) {
    const actual = getPathAny(data, valueEq[1].trim());
    if (actual === undefined) return false;
    return actual === parseConstraintLiteral(valueEq[2]);
  }

  // CSV 单元格断言：直接检视解析后的表格，验证 RFC4180 往返是否成立
  const csvCell = constraint.match(/^csvCell:(\d+):(\d+):(.+)$/);
  if (csvCell) {
    const parsed = data as { rows?: unknown } | null;
    const rows = parsed && Array.isArray(parsed.rows) ? (parsed.rows as unknown[][]) : null;
    if (!rows) return false;
    const row = rows[Number(csvCell[1])];
    if (!Array.isArray(row)) return false;
    const cell = row[Number(csvCell[2])];
    if (typeof cell !== 'string') return false;
    try {
      return new RegExp(csvCell[3], 's').test(cell);
    } catch {
      return false;
    }
  }

  // 文本类格式的相对顺序：A 必须出现在 B 之前（如 <items> 必须在 </items> 之前）
  const order = constraint.match(/^order:(.+)\|(.+)$/);
  if (order) {
    const first = corpus.indexOf(order[1]);
    const second = corpus.indexOf(order[2]);
    return first >= 0 && second >= 0 && first < second;
  }

  // 新颖约束规则集（count / ratio / words / format / custom / copy 六类）
  if (evaluateNovelConstraint(constraint, data)) return true;

  return false;
}

/** Explicit successor; old required-field and pattern-name contracts remain replayable. */
export const reviewedStructuredOutputEvaluator:Evaluator={...structuredOutputEvaluator,version:'schema_compliance_v7',compatibleVersions:[],aliases:[]};
export const reviewedRegexOutputEvaluator:Evaluator={...reviewedStructuredOutputEvaluator,version:'schema_compliance_v8'};

/** 拆 `a.b[].c` → ["a.b", "c"]；无字段部分时返回数组路径本身。 */
function splitFieldPath(spec: string): [string, string] {
  const trimmed = spec.trim().replace(/\[\]/g, '');
  const cut = trimmed.lastIndexOf('.');
  if (cut <= 0) return [trimmed, ''];
  return [trimmed.slice(0, cut), trimmed.slice(cut + 1)];
}

function asArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return null;
}

/** JSON 类型判定（区别于 JS 的 typeof）。 */
function matchesJsonType(value: unknown, expected: string): boolean {
  if (expected === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (expected === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (expected === 'boolean') return typeof value === 'boolean';
  if (expected === 'null') return value === null;
  if (expected === 'array') return Array.isArray(value);
  if (expected === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (expected === 'string') return typeof value === 'string';
  return false;
}

function countDecimals(value: number): number {
  if (!Number.isFinite(value)) return -1;
  const text = String(value);
  if (text.includes('e') || text.includes('E')) return -1;
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

function compareValues(left: unknown, right: unknown): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  const a = String(left ?? '');
  const b = String(right ?? '');
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * 跨字段规则语言：
 *   equal:a,b | different:a,b | nonempty:a
 *   equals-sum:<target>=<term>+<term>-<term>   （数值恒等式，容差 0.011 覆盖分位舍入）
 * 每个路径位置都接受 `a||b` 备选写法。
 */
function evaluateCrossFieldRule(rule: string, data: unknown): boolean {
  const separator = rule.indexOf(':');
  if (separator < 0) return false;
  const kind = rule.slice(0, separator).trim();
  const payload = rule.slice(separator + 1);
  if (!payload) return false;

  if (kind === 'nonempty') {
    const value = getPathAny(data, payload.trim());
    return value !== undefined && value !== null && value !== '';
  }

  if (kind === 'equals-sum') {
    const eq = payload.indexOf('=');
    if (eq < 0) return false;
    const target = getPathAny(data, payload.slice(0, eq).trim());
    if (typeof target !== 'number' || !Number.isFinite(target)) return false;
    const computed = evaluateNumericExpression(payload.slice(eq + 1), data);
    if (computed === null) return false;
    return Math.abs(target - computed) <= 0.011;
  }

  const parts = payload.split(',');
  if (parts.length !== 2) return false;
  const left = getPathAny(data, parts[0].trim());
  const right = getPathAny(data, parts[1].trim());
  if (left === undefined || right === undefined) return false;
  if (kind === 'equal') return left === right;
  if (kind === 'different') return left !== right;
  return false;
}

/**
 * 新颖约束规则集（对齐 IFBench arXiv:2507.02833 的「OOD 可验证约束」配方：
 * 约束必须程序化可验证、且不在模型的既有模板分布里，否则会被背下来）。
 * 类别取自其分类法：count / ratio / words / format / custom / copy。
 */
function evaluateNovelConstraint(constraint: string, data: unknown): boolean {
  // count 类：带谓词的计数（例：恰好 7 条 status=failed）
  const whereEq = constraint.match(/^whereEq:([^=]+)=([^:]+):(>=|<=|==|>|<)(\d+)$/);
  if (whereEq) {
    const [arrayPath, field] = splitFieldPath(whereEq[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null) return false;
    const target = parseConstraintLiteral(whereEq[2]);
    const hits = rows.filter((row) => pick(row, field) === target).length;
    const n = Number(whereEq[4]);
    switch (whereEq[3]) {
      case '>=': return hits >= n;
      case '<=': return hits <= n;
      case '>': return hits > n;
      case '<': return hits < n;
      default: return hits === n;
    }
  }

  // ratio 类：某谓词命中数占全体的比例
  const whereRatio = constraint.match(/^whereRatio:([^=]+)=([^:]+):(\d+)\/(\d+)(?::([\d.]+))?$/);
  if (whereRatio) {
    const [arrayPath, field] = splitFieldPath(whereRatio[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const target = parseConstraintLiteral(whereRatio[2]);
    const hits = rows.filter((row) => pick(row, field) === target).length;
    const wanted = Number(whereRatio[3]) / Number(whereRatio[4]);
    const tol = whereRatio[5] ? Number(whereRatio[5]) : 0.011;
    return Math.abs(hits / rows.length - wanted) <= tol;
  }

  // custom 类：复合键唯一（排班/去重场景的基本约束）
  const uniqueTuple = constraint.match(/^uniqueTuple:([^=]+)=(.+)$/);
  if (uniqueTuple) {
    const rows = asArray(getPathAny(data, uniqueTuple[1].trim()));
    if (rows === null || rows.length === 0) return false;
    const fields = uniqueTuple[2].split(',').map((f) => f.trim()).filter(Boolean);
    const seen = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify(fields.map((f) => pick(row, f)));
      if (seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  }

  // custom 类：多重集相等（值域必须与给定集合完全一致，不多不少）
  const setEquals = constraint.match(/^setEquals:([^=]+)=(.+)$/);
  if (setEquals) {
    const [arrayPath, field] = splitFieldPath(setEquals[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null) return false;
    const actual = rows.map((row) => String(pick(row, field)));
    const pool = setEquals[2].split(',').map((v) => v.trim()).filter(Boolean);
    if (actual.length !== pool.length) return false;
    for (const value of actual) {
      const idx = pool.indexOf(value);
      if (idx < 0) return false;
      pool.splice(idx, 1);
    }
    return pool.length === 0;
  }

  // custom 类：数组中指定元素的前后顺序（约束满足题的关键判据）
  const beforeInArray = constraint.match(/^beforeInArray:([^=]+)=(.+)\|(.+)$/);
  if (beforeInArray) {
    const [arrayPath, field] = splitFieldPath(beforeInArray[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null) return false;
    const values = rows.map((row) => String(pick(row, field)));
    const first = values.indexOf(beforeInArray[2].trim());
    const second = values.indexOf(beforeInArray[3].trim());
    return first >= 0 && second >= 0 && first < second;
  }

  // format 类：键序严格降序 / 键长度上限
  const keyOrderDesc = constraint.match(/^keyOrderDesc:(.+)$/);
  if (keyOrderDesc) {
    const node = getPathAny(data, keyOrderDesc[1].trim());
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    const keys = Object.keys(node as Record<string, unknown>);
    if (keys.length < 2) return false;
    for (let i = 1; i < keys.length; i++) if (keys[i - 1] <= keys[i]) return false;
    return true;
  }

  const keyLengthMax = constraint.match(/^keyLengthMax:([^=]+)=(\d+)$/);
  if (keyLengthMax) {
    const container = getPathAny(data, keyLengthMax[1].trim());
    const limit = Number(keyLengthMax[2]);
    const objects = Array.isArray(container) ? container : [container];
    if (objects.length === 0) return false;
    return objects.every((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      const keys = Object.keys(item as Record<string, unknown>);
      return keys.length > 0 && keys.every((k) => k.length <= limit);
    });
  }

  // 数值格式：整倍约束
  const multipleOf = constraint.match(/^multipleOf:([^=]+)=([\d.]+)$/);
  if (multipleOf) {
    const [arrayPath, field] = splitFieldPath(multipleOf[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const step = Number(multipleOf[2]);
    if (!(step > 0)) return false;
    return rows.every((row) => {
      const value = pick(row, field);
      if (typeof value !== 'number') return false;
      const quotient = value / step;
      return Math.abs(quotient - Math.round(quotient)) <= 1e-9;
    });
  }

  // 结构完整性：子树内不得出现 null / 嵌套深度精确值 / 节点计数
  const noNulls = constraint.match(/^noNulls:(.+)$/);
  if (noNulls) {
    const scope = noNulls[1].trim();
    const target = scope === '.' || scope === '' ? data : getPathAny(data, scope);
    if (target === undefined) return false;
    return countNulls(target) === 0;
  }

  const depthEquals = constraint.match(/^depthEquals:([^=]+)=(\d+)$/);
  if (depthEquals) {
    const scope = depthEquals[1].trim();
    const target = scope === '.' || scope === '' ? data : getPathAny(data, scope);
    if (target === undefined) return false;
    return measureDepth(target) === Number(depthEquals[2]);
  }

  // 树/图类结构：对象节点数与叶子数（递归 schema 题的规模判据）
  const nodeCount = constraint.match(/^nodeCount:([^=]+)=(\d+)$/);
  if (nodeCount) {
    const scope = nodeCount[1].trim();
    const target = scope === '.' || scope === '' ? data : getPathAny(data, scope);
    if (target === undefined) return false;
    const stats = countNodes(target);
    return stats.nodes === Number(nodeCount[2]);
  }

  const leafCount = constraint.match(/^leafCount:([^=]+)=(\d+)$/);
  if (leafCount) {
    const scope = leafCount[1].trim();
    const target = scope === '.' || scope === '' ? data : getPathAny(data, scope);
    if (target === undefined) return false;
    const stats = countNodes(target);
    return stats.leaves === Number(leafCount[2]);
  }

  // words 类：数组元素的字符串字段**不得**匹配给定正则（负面约束，模型极易违反）
  const notMatchAll = constraint.match(/^notMatchAll:([^:]+):(.+)$/);
  if (notMatchAll) {
    const [arrayPath, field] = splitFieldPath(notMatchAll[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    let pattern: RegExp;
    try {
      pattern = new RegExp(notMatchAll[2]);
    } catch {
      return false;
    }
    return rows.every((row) => {
      const value = pick(row, field);
      return typeof value !== 'string' || !pattern.test(value);
    });
  }

  // words 类：每个元素的字符串**字符互不重复**（IFBench 的 "use only unique words" 同族约束）
  const uniqueCharsAll = constraint.match(/^uniqueCharsAll:([^=]+)$/);
  if (uniqueCharsAll) {
    const [arrayPath, field] = splitFieldPath(uniqueCharsAll[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    return rows.every((row) => {
      const value = pick(row, field);
      if (typeof value !== 'string' || value.length === 0) return false;
      return new Set([...value]).size === [...value].length;
    });
  }

  // count 类：某个字符在所有元素里的出现总次数
  const charCount = constraint.match(/^charCount:([^=]+)=(.):(>=|<=|==)(\d+)$/);
  if (charCount) {
    const [arrayPath, field] = splitFieldPath(charCount[1]);
    const rows = asArray(getPathAny(data, arrayPath));
    if (rows === null || rows.length === 0) return false;
    const target = charCount[2];
    let hits = 0;
    for (const row of rows) {
      const value = pick(row, field);
      if (typeof value !== 'string') continue;
      for (const ch of value) if (ch === target) hits++;
    }
    const n = Number(charCount[4]);
    switch (charCount[3]) {
      case '>=': return hits >= n;
      case '<=': return hits <= n;
      default: return hits === n;
    }
  }

  // copy 类：值与 JSON 字面量逐字节相等（转义/特殊字符正确性的唯一可靠判据）
  const deepEq = constraint.match(/^deepEq:([^=]+)=(.+)$/);
  if (deepEq) {
    const actual = getPathAny(data, deepEq[1].trim());
    if (actual === undefined) return false;
    return jsonEquivalent(actual, deepEq[2]);
  }

  // Exact fixture values with JSON object key order ignored. Arrays remain ordered.
  const jsonEq = constraint.match(/^jsonEq:([^=]+)=(.+)$/);
  if (jsonEq) {
    const actual = getPathAny(data, jsonEq[1].trim());
    if (actual === undefined) return false;
    try { return sameJsonValue(actual, JSON.parse(jsonEq[2])); }
    catch { return false; }
  }

  // 嵌在 JSON 字段里的 CSV 字符串：解析该子串后再断言单元格（RFC4180 往返）
  const csvField = constraint.match(/^csvField:([^:]+):(\d+):(\d+):(.+)$/);
  if (csvField) {
    const text = getPathAny(data, csvField[1].trim());
    if (typeof text !== 'string' || text.length === 0) return false;
    const parsedCsv = parseByFormat('csv', text);
    const rows = (parsedCsv.parsed as { rows?: unknown[][] } | undefined)?.rows;
    if (!Array.isArray(rows)) return false;
    const row = rows[Number(csvField[2])];
    if (!Array.isArray(row)) return false;
    const cell = row[Number(csvField[3])];
    if (typeof cell !== 'string') return false;
    try {
      return new RegExp(csvField[4], 's').test(cell);
    } catch {
      return false;
    }
  }

  // RFC 6901：文档内声明的 JSON Pointer 必须真正解析到给定值。
  // 这是唯一能同时考「指针转义（~0/~1）」与「文档结构自洽」的判据。
  const pointer = constraint.match(/^jsonPointer:([^=]+)=(.+)$/);
  if (pointer) {
    const pointerText = getPathAny(data, pointer[1].trim());
    if (typeof pointerText !== 'string') return false;
    const resolved = resolveJsonPointer(data, pointerText);
    if (resolved === undefined) return false;
    return jsonEquivalent(resolved, pointer[2]);
  }

  return false;
}

/** 与 JSON 字面量比较（解析失败时退化为字符串比较）。 */
function jsonEquivalent(actual: unknown, literal: string): boolean {
  let expected: unknown;
  try {
    expected = JSON.parse(literal);
  } catch {
    expected = literal;
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function sameJsonValue(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual) || Array.isArray(expected)) {
    return Array.isArray(actual) && Array.isArray(expected)
      && actual.length === expected.length && actual.every((item, index) => sameJsonValue(item, expected[index]));
  }
  if (actual !== null && expected !== null && typeof actual === 'object' && typeof expected === 'object') {
    const left = actual as Record<string, unknown>;
    const right = expected as Record<string, unknown>;
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length && leftKeys.every((key) =>
      Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]));
  }
  return actual === expected;
}

/** RFC 6901 JSON Pointer 解析（`~1` → `/`，`~0` → `~`，空串指向根）。 */
function resolveJsonPointer(document: unknown, pointer: string): unknown {
  if (pointer === '') return document;
  if (!pointer.startsWith('/')) return undefined;
  let current: unknown = document;
  for (const rawToken of pointer.slice(1).split('/')) {
    const token = rawToken.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(token)) return undefined;
      current = current[Number(token)];
    } else if (current !== null && typeof current === 'object') {
      current = (current as Record<string, unknown>)[token];
    } else {
      return undefined;
    }
    if (current === undefined) return undefined;
  }
  return current;
}

function coerceLiteral(raw: string): unknown {
  const text = raw.trim();
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return text;
}

/**
 * 解析规则里的字面量：先尝试 JSON（支持带引号的字符串、对象、数组），失败再退化。
 * 否则 `valueEq:x="valid"` 会把引号也当成值的一部分，永远匹配不上。
 */
function parseConstraintLiteral(raw: string): unknown {
  const text = raw.trim();
  if (text.startsWith('"') || text.startsWith('[') || text.startsWith('{')) {
    try {
      return JSON.parse(text);
    } catch {
      // 落到下面的宽松解析
    }
  }
  return coerceLiteral(text);
}

/**
 * 从数组元素上取值。`field` 为空表示「元素本身就是标量」（如 setEquals:rooms=A,B,C），
 * 此时直接返回元素；否则取该字段。
 */
function pick(row: unknown, field: string): unknown {
  if (!field) return row;
  if (row === null || typeof row !== 'object') return undefined;
  return (row as Record<string, unknown>)[field];
}

function countNulls(value: unknown, seen = new Set<unknown>()): number {
  if (value === null) return 1;
  if (typeof value !== 'object') return 0;
  if (seen.has(value)) return 0;
  seen.add(value);
  let total = 0;
  for (const child of Array.isArray(value) ? value : Object.values(value as Record<string, unknown>)) {
    total += countNulls(child, seen);
  }
  return total;
}

/** 嵌套深度：标量记 0，空容器记 0，否则 1 + 子节点最大深度。 */
function measureDepth(value: unknown): number {
  if (value === null || typeof value !== 'object') return 0;
  const children = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  if (children.length === 0) return 0;
  let best = 0;
  for (const child of children) best = Math.max(best, measureDepth(child));
  return best + 1;
}

/** 统计子树中的对象节点数与叶子数（数组不计为节点，只作为容器继续下探）。 */
function countNodes(value: unknown, seen = new Set<unknown>()): { nodes: number; leaves: number } {
  if (value === null || typeof value !== 'object') return { nodes: 0, leaves: 1 };
  if (seen.has(value)) return { nodes: 0, leaves: 0 };
  seen.add(value);
  if (Array.isArray(value)) {
    let nodes = 0;
    let leaves = 0;
    for (const child of value) {
      const sub = countNodes(child, seen);
      nodes += sub.nodes;
      leaves += sub.leaves;
    }
    return { nodes, leaves };
  }
  const children = Object.values(value as Record<string, unknown>);
  let nodes = 1;
  let leaves = 0;
  for (const child of children) {
    const sub = countNodes(child, seen);
    nodes += sub.nodes;
    leaves += sub.leaves;
  }
  return { nodes, leaves };
}

/** 计算 `<term>+<term>-<term>` 形式的数值表达式；任一项不是数字则返回 null。 */
function evaluateNumericExpression(expression: string, data: unknown): number | null {
  const terms = expression.split(/(?=[+-])/).map((term) => term.trim()).filter(Boolean);
  if (terms.length === 0) return null;
  let total = 0;
  for (const term of terms) {
    const sign = term.startsWith('-') ? -1 : 1;
    const path = term.replace(/^[+-]/, '').trim();
    const value = getPathAny(data, path);
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    total += sign * value;
  }
  return total;
}

function checkOutputDiscipline(
  output: string,
  policy: 'raw_only' | 'fenced_allowed',
  allowedFenceLanguages: string[],
  wrappedOrTrailing: boolean,
): number {
  const trimmed = output.trim();
  if (!trimmed) return 0;

  // 围栏按「开/关」成对切换统计：只有开围栏的语言有意义，
  // 结束围栏不带语言，若也计入会污染白名单判定。
  const fenceLanguages: string[] = [];
  let insideFence = false;
  for (const line of trimmed.split(/\r?\n/)) {
    const match = line.match(/^```([\w-]*)/);
    if (!match) continue;
    if (!insideFence) {
      fenceLanguages.push((match[1] || '').toLowerCase());
      insideFence = true;
    } else {
      insideFence = false;
    }
  }
  const hasFence = fenceLanguages.length > 0;

  if (policy === 'fenced_allowed') {
    if (!hasFence) return wrappedOrTrailing ? 50 : 100;
    const allowed = allowedFenceLanguages.map((lang) => lang.toLowerCase());
    const allAllowed = allowed.length === 0 || fenceLanguages.every((lang) => allowed.includes(lang));
    if (!allAllowed) return 20;
    return wrappedOrTrailing ? 70 : 100;
  }

  if (hasFence) return 0;
  return wrappedOrTrailing ? 0 : 100;
}

function weightedMeasuredScore(
  scores: Record<string, number>,
  evidence: Record<string, AxisEvidence>,
  weights: Record<string, number>,
): number {
  let numerator = 0;
  let denominator = 0;
  for (const [axis, weight] of Object.entries(weights)) {
    if (evidence[axis] === 'unmeasured' || scores[axis] === undefined) continue;
    numerator += scores[axis] * weight;
    denominator += weight;
  }
  return denominator === 0 ? 0 : Math.round(numerator / denominator);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
