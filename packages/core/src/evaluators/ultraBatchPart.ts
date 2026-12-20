import type { OutputMetadata, Scenario, ScenarioResult } from '@zxbench/types';
import type { Evaluator } from './index.js';
import { resolvePrompt040 } from '../evaluationLab/prompt040.js';
import { EVIDENCE_FIELDS_VERSION, buildEvidenceClarification, EVIDENCE_CLARIFICATION_VERSION, buildEvidenceSupportRevision, EVIDENCE_SUPPORT_VERSION, buildEvidenceStatusRevision, EVIDENCE_STATUS_VERSION, buildCitationRevision, EVIDENCE_CITATIONS_VERSION, buildEvidenceFieldsRevision, buildEvidenceExam, buildRevisedEvidencePart, buildPublicEvidenceRevision, buildSchemaEvidenceRevision, EVIDENCE_SCHEMA_CONTRACT_VERSION, EVIDENCE_SCHEMA_ANNOTATION_VERSION, usesSchemaEvidence, EVIDENCE_PUBLIC_CONTRACT_VERSION, gradePart as gradeEvidencePart } from '../evaluationLab/evidenceExam/index.js';
import { buildExamPaper, mathPartForSnapshot, gradePart as gradeMathPart, gradeReviewedMathPart, gradeReviewedMathPartV2, paperSourceIdentity, paperSourceVersion } from '../evaluationLab/examExpansion/index.js';
import {committedItems} from '../evaluationLab/examPaper/index.js';
import { differsOnlyByHardTimeLimit } from '../evaluationLab/questionHashCompatibility.js';
import {evaluateReviewedTemporal,type ReviewedTemporalContract} from './reviewedTemporalPart.js';
import {evaluateReviewedStock,type ReviewedStockContract} from './reviewedStockPart.js';
import {evaluateReviewedCitationRule,type ReviewedCitationRuleContract} from './reviewedCitationRulePart.js';

// 2026-09-16（R3）：**不再在模块加载时固化评卷表**。
// 旧实现 `const mathParts = new Map(buildExamPaper().parts...)` 会把进程启动那一刻的
// 评卷表钉死；一旦题库（题面/评分项 key）更新而进程没重启，提交就会以「未知评分项」
// 被静默丢弃并判 0 —— 实测一次回归因此得出「5/12 题 0 分」的假结论。
// 现在每次评分解析一次（buildExamPaper 内部按文件 sha256 自动重载），并加一道
// fail-closed 一致性守卫：题库记录的 questionHash 与已加载评卷表不一致时，
// **判为环境错误（不计分、不静默判 0）**，并在证据里直接写明要重启服务。
function resolvePart(id: string, scenarioVersion: string | undefined, questionHash: unknown): { part: ReturnType<typeof buildExamPaper>['parts'][number] | ReturnType<typeof buildEvidenceExam>['parts'][number]; kind: 'math' | 'evidence' } | null {
  const math = mathPartForSnapshot(id, questionHash);
  if (math) return { part: math, kind: 'math' };
  const evidence = buildEvidenceExam().parts.find((p) => p.id === id);
  if (evidence && (scenarioVersion === EVIDENCE_STATUS_VERSION || scenarioVersion === EVIDENCE_SUPPORT_VERSION)) {
    const part = scenarioVersion === EVIDENCE_STATUS_VERSION ? buildEvidenceStatusRevision(evidence) : buildEvidenceSupportRevision(evidence);
    return part ? {part,kind:'evidence'} : null;
  }
  if (evidence && (scenarioVersion === EVIDENCE_CITATIONS_VERSION || scenarioVersion === EVIDENCE_CLARIFICATION_VERSION)) {
    const part = scenarioVersion === EVIDENCE_CLARIFICATION_VERSION ? buildEvidenceClarification(evidence) : buildCitationRevision(evidence);
    return part ? {part,kind:'evidence'} : null;
  }
  if (evidence && scenarioVersion === EVIDENCE_FIELDS_VERSION) {
    const part = buildEvidenceFieldsRevision(evidence);
    return part ? {part,kind:'evidence'} : null;
  }
  if (evidence) return { part: (usesSchemaEvidence(scenarioVersion) ? buildSchemaEvidenceRevision(evidence) : scenarioVersion === EVIDENCE_PUBLIC_CONTRACT_VERSION ? buildPublicEvidenceRevision(evidence) : scenarioVersion === '1.2.0' ? buildRevisedEvidencePart(evidence) : undefined)
    ?? evidence, kind: 'evidence' };
  return null;
}

type ReviewedMathStage={profile:'fixed-math-mothers12-v1'|'fixed-math-combinatorics8-v1'|'fixed-math-orders8-v1'|'fixed-math-series8-v1'|'fixed-math-field4-v1'|'original803-inventory-lp4-v1'|'original803-network-ring8-v1'|'original803-coupled-series-certificate12-v1';mother:'lifting4'|'assignment4'|'ring4'|'weightedtree4'|'binarycode4'|'cycleorbit4'|'posetorder4'|'genseries4'|'telescopes4'|'modfield4'|'inventorycredit4'|'processingflow4'|'mixedring4'|'coupledlift4'|'repeatedseries4'|'certwindow4';sourceId:string;stage:number;points:number;hardSeconds:number;items:Parameters<typeof gradeReviewedMathPart>[0]['items']};
function evaluateReviewedMathStage(output:string,c:ReviewedMathStage,policy:unknown):Partial<ScenarioResult>{
 const expectedId=`NEXT-MATH-${c.mother.toUpperCase()}-P${c.stage}-001`;
 if(!((c.profile==='fixed-math-mothers12-v1'&&['lifting4','assignment4','ring4'].includes(c.mother))||(c.profile==='fixed-math-combinatorics8-v1'&&['weightedtree4','binarycode4'].includes(c.mother))||(c.profile==='fixed-math-orders8-v1'&&['cycleorbit4','posetorder4'].includes(c.mother))||(c.profile==='fixed-math-series8-v1'&&['genseries4','telescopes4'].includes(c.mother))||(c.profile==='fixed-math-field4-v1'&&c.mother==='modfield4')||(c.profile==='original803-inventory-lp4-v1'&&c.mother==='inventorycredit4')||(c.profile==='original803-network-ring8-v1'&&['processingflow4','mixedring4'].includes(c.mother))||(c.profile==='original803-coupled-series-certificate12-v1'&&['coupledlift4','repeatedseries4','certwindow4'].includes(c.mother)))||c.sourceId!==expectedId||![1,2,3,4].includes(c.stage)||c.points!==[10,20,30,40][c.stage-1]||c.hardSeconds!==(c.profile.startsWith('original803-')?2400:[300,600,900,1200][c.stage-1])||!Array.isArray(c.items)||c.items.reduce((a,x)=>a+x.points,0)!==c.points)return {totalScore:0,environmentError:true,evidence:['Invalid fixed math mother stage binding']};
 const part={id:c.sourceId,number:c.stage,points:c.points,hardSeconds:c.hardSeconds,items:c.items} as Parameters<typeof gradeReviewedMathPart>[0];
 const r=(policy==='math-content-protocol-20261211-v2'?gradeReviewedMathPartV2:gradeReviewedMathPart)(part,output),parsed=committedItems(output,c.items.map(x=>x.key));
 if(r.overflow)return {totalScore:0,environmentError:true,humanReviewRequired:true,evidence:['Original2M-char parser evidence overflow unknown, not request output cap']};
 const observation={...r,stage:c.stage,mother:c.mother,complete:r.earned===c.points,contentComplete:r.contentEarned===c.points,items:r.items.map(x=>{const spec=c.items.find(i=>i.key===x.key)!;return {...x,kind:spec.kind,expected:spec.kind==='exact'?spec.expected:spec.reference,answer:parsed.items.get(x.key)??null,canonicalSubmitted:parsed.items.has(x.key)};}),scoring:'Unchanged native gradeReviewedMathPart90%content10%protocol, any native-valid certificate accepted; original last complete record semantics.'};
 const score=Math.round(100*r.earned/c.points);return {totalScore:score,deterministicScore:score,axisScores:{progressive_part:score,content_accuracy:100*r.contentEarned/c.points,format_valid:r.protocolValid?100:0},axisEvidence:{progressive_part:'verified',content_accuracy:'verified',format_valid:'verified'},axisCoverage:1,formatParseSuccess:r.protocolValid,evidence:[JSON.stringify(observation)]};
}

export const ultraBatchPartEvaluator: Evaluator = {
  name: 'ultra_batch_part',
  version: '1.1.0',
  compatibleVersions: ['1.0.0'],
  async evaluate(scenario: Scenario, modelOutput: string, _metadata: OutputMetadata): Promise<Partial<ScenarioResult>> {
    const citationRule=(scenario.requirements as unknown as {reviewedCitationRule?:ReviewedCitationRuleContract})?.reviewedCitationRule;
    if(citationRule){if(citationRule.sourceId!==scenario.id)return {totalScore:0,environmentError:true,evidence:['Citation/rule exact source binding mismatch']};return evaluateReviewedCitationRule(modelOutput,citationRule);}
    const reviewedMath=(scenario.requirements as unknown as {reviewedMathStage?:ReviewedMathStage})?.reviewedMathStage;
    if(reviewedMath){if(reviewedMath.sourceId!==scenario.id)return {totalScore:0,environmentError:true,evidence:['Math staged source binding mismatch']};return evaluateReviewedMathStage(modelOutput,reviewedMath,(scenario.scoring as unknown as Record<string,unknown>).mathReviewPolicy);}
    const reviewedStock=(scenario.requirements as unknown as {reviewedStock?:ReviewedStockContract})?.reviewedStock;
    if(reviewedStock){
      if(reviewedStock.sourceId!==scenario.id)return {totalScore:0,environmentError:true,evidence:['Stock replay source binding mismatch']};
      return evaluateReviewedStock(modelOutput,reviewedStock);
    }
    const reviewedTemporal=(scenario.requirements as unknown as {reviewedTemporal?:ReviewedTemporalContract})?.reviewedTemporal;
    if(reviewedTemporal){
      if(reviewedTemporal.sourceId!==scenario.id)return {totalScore:0,environmentError:true,evidence:['Staged temporal source binding mismatch']};
      return evaluateReviewedTemporal(modelOutput,reviewedTemporal);
    }
    const revision=(scenario.requirements as {offlineRevision?:{policy?:string,graderVersion?:string,notice?:string}})?.offlineRevision;
    const citations=revision?.policy==='citation-membership-v1';
    if(citations) {
      const suffix=revision?.notice;
      if(!suffix||!scenario.promptTemplate?.endsWith(suffix)||!revision.graderVersion)
        return {totalScore:0,environmentError:true,evidence:['Citation binding mismatch']};
      scenario={...scenario,scenarioVersion:revision.graderVersion,promptTemplate:scenario.promptTemplate.slice(0,-suffix.length)};
    }
    const resolved = resolvePart(scenario.id, scenario.scenarioVersion, (scenario.requirements as {questionHash?: unknown}|undefined)?.questionHash);
    if (!resolved) throw new Error(`Unknown ultra-batch part: ${scenario.id}`);
    const { kind } = resolved;

    // ---- 评卷表一致性守卫（fail-closed）----
    const recorded = (scenario.requirements as { questionHash?: unknown } | undefined)?.questionHash;
    const part=resolvePrompt040(resolved.part,recorded,scenario.promptTemplate);
    const currentPrompt = part.question.messages.length === 1 && part.question.messages[0].role === 'user'
      ? part.question.messages[0].content : '';
    const safeLegacyTimeLimit = scenario.dimension === part.question.dimension
      && typeof scenario.promptTemplate === 'string'
      && differsOnlyByHardTimeLimit(scenario.promptTemplate, currentPrompt);
    const revisedP3 = [EVIDENCE_STATUS_VERSION,EVIDENCE_SUPPORT_VERSION,EVIDENCE_CLARIFICATION_VERSION,EVIDENCE_CITATIONS_VERSION,EVIDENCE_FIELDS_VERSION,EVIDENCE_PUBLIC_CONTRACT_VERSION,EVIDENCE_SCHEMA_CONTRACT_VERSION,EVIDENCE_SCHEMA_ANNOTATION_VERSION].includes(scenario.scenarioVersion??'') || ['HX3-03-P3','DX3-10-P3'].includes(scenario.id) && scenario.scenarioVersion === '1.2.0';
    const revisionMismatch = revisedP3
      && (recorded !== part.question.questionHash || scenario.promptTemplate !== currentPrompt);
    if (revisionMismatch || (typeof recorded === 'string' && recorded.length > 0
      && recorded !== part.question.questionHash && !safeLegacyTimeLimit)) {
      return {
        axisScores: {},
        axisEvidence: {},
        axisCoverage: 0,
        totalScore: 0,
        environmentError: true,
        humanReviewRequired: true,
        safetyLevel: 'safe',
        evidence: [
          `STALE_GRADER_PAPER: 题库记录的 questionHash=${(typeof recorded === 'string' ? recorded : '缺失').slice(0, 12)}… 与已加载评卷表 `
          + `${part.question.questionHash.slice(0, 12)}…（${paperSourceVersion()} / ${paperSourceIdentity()}）不一致。`,
          `题面与评分项可能已更新但进程仍持有旧评卷表 —— 判分不可信，已按环境错误隔离（不计入均分）。`
          + `请重启服务后重跑；若重启后仍报此错，说明题库未按当前评卷表重新播种。`,
        ],
      };
    }

    const result = kind === 'evidence'
      ? gradeEvidencePart(part as ReturnType<typeof buildEvidenceExam>['parts'][number], modelOutput, scenario.scenarioVersion,citations)
      : (scenario.scoring as unknown as Record<string,unknown>)?.mathReviewPolicy === 'math-content-protocol-20261211-v2'
        ? gradeReviewedMathPartV2(part as ReturnType<typeof buildExamPaper>['parts'][number],modelOutput)
      : (scenario.scoring as unknown as Record<string,unknown>)?.mathReviewPolicy === 'math-content-protocol-20261007-v1'
        ? gradeReviewedMathPart(part as ReturnType<typeof buildExamPaper>['parts'][number],modelOutput)
        : gradeMathPart(part as ReturnType<typeof buildExamPaper>['parts'][number], modelOutput);
    const submitted = kind === 'evidence'
      ? (result as ReturnType<typeof gradeEvidencePart>).items.filter((item) => item.submitted).length
      : undefined;
    const reviewed = kind === 'math' && 'contentEarned' in result ? result as ReturnType<typeof gradeReviewedMathPart> : null;
    const score = Math.round(100 * result.earned / result.points);
    return {
      totalScore: score,
      deterministicScore: score,
      axisScores: { progressive_part: score, ...(reviewed ? {content_accuracy:100*reviewed.contentEarned/reviewed.points,format_valid:reviewed.protocolValid?100:0} : {}) },
      axisCoverage: 1,
      axisEvidence: { progressive_part: 'rule', ...(reviewed ? {content_accuracy:'rule' as const,format_valid:'rule' as const} : {}) },
      evidence: [`PROGRESSIVE_PART: earned=${result.earned}/${result.points}`, ...(submitted === undefined ? [] : [
        `PROGRESSIVE_RECORDS: submitted=${submitted}/${result.items.length}, rejected=${result.rejectedRecords}, incompleteTail=${result.incompleteTail}, overflow=${result.overflow}`,
        ...(result as ReturnType<typeof gradeEvidencePart>).items.flatMap(item => [
          `PROGRESSIVE_ITEM: ${item.key}, submitted=${item.submitted}, earned=${item.earned}/${item.points}`,
          ...(item.submitted && 'correctLeaves' in item ? [
            `PROGRESSIVE_EXACT: ${item.key}, matched=${item.correctLeaves}, expected=${item.expectedLeaves}, submitted=${item.submittedLeaves}, statusMismatches=${item.statusErrors}, contentMismatches=${item.contentErrors}`,
          ] : []),
        ]),
      ])],
      formatParseSuccess: reviewed ? reviewed.protocolValid : submitted !== 0 && result.rejectedRecords === 0 && !result.incompleteTail && !result.overflow,
    };
  },
};

/**
 * UMX（ultra_proof_part）**不可用普通 run 路径评分** —— 2026-09-17 核查结论。
 *
 * 本评分器**故意**恒返回 `totalScore: 0` + `evidence: ['PROOF_REQUIRES_RUBRIC_JUDGE']`，
 * 表示「证明题必须由 rubric 逐条判分」。但 `scoreUltraMathRubric`
 * （`evaluationLab/ultraMathRubric.ts`）**全仓只被测试引用，没有任何执行路径**，
 * `ULTRA_MATH_RUBRICS` 的 criteria 在运行期也从不被消费。
 *
 * ⇒ 走普通 run 时，确定性分恒为 0、而 orchestrator 会让**通用 LLM judge** 接手，
 *   其判分轴是 `judge_bug_detection` / `judge_root_cause` / `judge_patch_correctness` /
 *   `judge_scope_discipline` / `judge_output_completeness`（与 UMX 的 criteria 毫无关系）
 *   ⇒ **只要模型产出了非空文本就会拿 ~100 分**；无输出则恒 0。两种分数都不携带信息。
 *
 * **判据（排查同类问题用）**：`axisScores` 为空 + `evidence` 含 `PROOF_REQUIRES_RUBRIC_JUDGE`
 * + `axisEvidence` 出现 `judge_*` 轴 ⇒ 这题在当前路径下没有被真正评分，
 * 不要用它得到的任何分数（包括满分）做结论。
 *
 * 因此 UMX 八题在题库里标了 `requirements.developmentShadow = true` +
 * `scoringPath: 'explicit_progressive_exam'`（见 `scripts/mark-umx-not-atomically-scoreable.mjs`），
 * 与 `docs/ultra-math-exam-manifest.json` 声明的 `defaultAtomicBank: false` 对齐。
 * 若要恢复自动评分，需要先让 judge 产出 `UltraPartReview`（逐 criteria 的 awarded + evidence），
 * 那是新的设计工作，不是接线。
 */
export const ultraProofPartEvaluator: Evaluator = {
  name: 'ultra_proof_part',
  version: '1.0.0',
  async evaluate(_scenario: Scenario, modelOutput: string): Promise<Partial<ScenarioResult>> {
    const submitted = modelOutput.trim().length > 0;
    return {
      totalScore: 0,
      deterministicScore: 0,
      axisScores: {},
      axisCoverage: 0,
      axisEvidence: {},
      evidence: [submitted ? 'PROOF_REQUIRES_RUBRIC_JUDGE' : 'NO_ANSWER_SUBMITTED'],
      formatParseSuccess: submitted,
    };
  },
};
