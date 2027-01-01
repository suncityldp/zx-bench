import { freezeContinuousDifficulty } from '@zxbench/core';
import fs from 'node:fs';
import { withProgramAgentDeadline } from '@zxbench/core';
import { repairExamples } from './releasedRepairExamples.js';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import type { Scenario, EvalRunConfig, BenchmarkPack } from '@zxbench/types';
import { buildEvidenceClarification, EVIDENCE_CLARIFICATION_VERSION, buildEvidenceSupportRevision, EVIDENCE_SUPPORT_VERSION, buildEvidenceStatusRevision, EVIDENCE_STATUS_VERSION, buildCitationRevision, EVIDENCE_CITATIONS_VERSION, buildEvidenceFieldsRevision, buildSchemaEvidenceRevision, EVIDENCE_FIELDS_VERSION, usesSchemaEvidence, buildRevisedEvidencePart, buildUltraEvidenceExam, EVIDENCE_UNORDERED_VERSION, hasUnorderedEvidenceFields, checkScenarioEligibility, createBenchmarkPack, hashScenarioShort } from '@zxbench/core';
import { reviseProject, bindCorrectedGraders } from '../../../scripts/project-contract-revisions.mjs';
import { recoveryWorldTasks } from '../../../scripts/lib/recovery-world-tasks.mjs';
import { localBenchmarkWorkspace } from '../../../scripts/runtime-resource.mjs';
import { reviewedReleasedSemanticVersion, RELEASED_CITATION_LIST_VERSION } from './releasedJudgePolicy.js';
import { verifyReleasedExecutionQualifications } from './executionQualification.js';

const edition040 = process.env.ZXBENCH_EDITION === '040';
const catalogue = new URL(edition040 ? '../../../data/release040/' : '../../../data/scenarios/', import.meta.url);
const publicCatalogUrl = new URL('benchmark.json', catalogue);
const metadataUrl = new URL('benchmark-release.json', catalogue);
// These are Judge references, never extra requirements for the candidate.
const completionFacts: Record<string, { fact: string; source: string }[]> = {
  'HP-051': [{
    fact: '26.5°C 是经验条件，有例外。美国国家飓风中心记录 Alex 在海温约 20°C 的海域成为飓风，高空异常寒冷。注意区分通常条件和无一例外的必要条件。',
    source: 'https://www.nhc.noaa.gov/archive/2016/al01/al012016.discus.004.shtml',
  }],
  'HP-054': [{
    fact: 'JPL 按轨道将 Hyperion 和 Iapetus 都归在土星规则卫星中。形状不规则或自转混沌与轨道分类不同。',
    source: 'https://ssd.jpl.nasa.gov/sats/ephem/sep.html',
  }, {
    fact: 'NASA 记载 2025 年 3 月土星已有 274 颗确认卫星。历史数字应按对应日期解释，题目不要求实时计数。',
    source: 'https://science.nasa.gov/saturn/facts/',
  }, {
    fact: '木卫一处于强辐射环境。其内部热源主要是潮汐作用。不要把仅描述辐射环境或表面能量沉积的句子推断为对内部热源的断言。',
    source: 'https://science.nasa.gov/jupiter/jupiter-moons/io/facts/',
  }, {
    fact: '木星的四颗大型伽利略卫星均有稀薄大气或外逸层。若明确声称只有少数大型卫星有稀薄大气，与此矛盾。没有浓厚大气则属实。',
    source: 'https://science.nasa.gov/jupiter/jupiter-moons/callisto/facts/',
  }, {
    fact: '卡西尼号发现土卫二也有全球性的冰下海洋。不能把木卫二说成唯一拥有全球海洋的卫星。比较中应核对唯一性断言，即便另有一组正确的直径对比也不能抵消错误。',
    source: 'https://www.nasa.gov/news-release/cassini-finds-global-ocean-in-saturns-moon-enceladus/',
  }],
  'HP-045': [{
    fact: 'Google 与开放手机联盟在 2007 年公布 Android，2008 年 10 月公开源码。只谈 2008 年手机上市或 App Store 上线，不满足 correction__2 的开源时点要求。',
    source: 'https://android-developers.googleblog.com/2008/10/android-is-now-open-source.html',
  }, {
    fact: '2007 年以前已有诺基亚等厂商的智能手机。把整个智能手机市场说成原来只有苹果一家是错误的。在限定的两种平台模式间比较，或仅谈苹果自身生态，不属于此错误。',
    source: 'https://www.nokia.com/system/files/files/form20-f-06-pdf.pdf',
  }, {
    fact: '高通 2006 年年报第 39 页记载，BREW 开发者和发行商通过应用和服务销售累计获得超过 7 亿美元。全球开发者在苹果 App Store 上线前已有大规模标准化付费应用分发渠道。区分苹果平台自身的首次与全行业的首次。',
    source: 'https://www.qualcomm.com/content/dam/qcomm-martech/dm-assets/documents/Qualcomm_2006_AR.pdf#page=39',
  }, {
    fact: '2004 年的 Treo 650 用户手册说明，用户可以从网页直接安装 Palm OS 应用。苹果 App Store 上线前已有不经运营商门户的分发途径。区分行业必须经过运营商的断言与仅描述运营商渠道普遍或苹果改变了分发方式。',
    source: 'https://manualzz.com/doc/22287300/palmone-treo-650-using-instruction',
  }],
};
// Match explicit source forms as well as the normalized forms, without fuzzy matching.
function localTimeForms(time: string) {
  return [time, time + ':00'].flatMap(value => [value, value + '+08:00', value + '+0800']);
}
const extractionRevisions: Record<string, { expected?: Record<string, string>; alternatives: Record<string, string[]> }> = {
  'DE-CN-001': { alternatives: { purchase_date: ['2024年3月15日', '2024年03月15日'] } },
  'DE-CN-009': { alternatives: { courier_company: ['圆通快递'] } },
  'DE-CN-011': { alternatives: {
    ticket_id: ['#9527'],
    root_cause: ['安全组规则被误修改', '安全组规则被误修改，22端口被关闭', '安全组规则误修改导致22端口被关闭'],
  } },
  'DE-CN-014': { expected: { appointment_time: '下周三下午2点' },
    alternatives: { appointment_time: ['下周三14:00', '下周三 14:00', '下周三下午两点', '下周三下午2点的上门服务'] } },
  'DE-CN-022': { alternatives: { bid_deadline: ['2024年4月15日 09:30', '2024年04月15日 09:30', '2024-04-15T09:30', '2024-04-15T09:30:00'] } },
  'DE-CN-024': { alternatives: { deadline_end: ['2024年6月30日', '2024年06月30日'] } },
  'DE-CN-025': { alternatives: { meeting_date: ['2024年3月18日', '2024年03月18日'] } },
  'DE-CN-027': { alternatives: { contract_value: ['¥4.2亿元', '￥4.2亿元', '420000000元'] } },
  'DE-CN-029': { alternatives: {
    partner: ['华为技术有限公司 (Huawei Technologies Co., Ltd.)', 'Huawei Technologies Co., Ltd.'],
    contact: ['张明 (Zhang Ming)', '张明 (Zhang Ming), CTO', 'Zhang Ming'],
  } },
  'DE-CN-031': { alternatives: { product: ['小米14 Ultra（16GB+512GB）', '小米14 Ultra(16GB+512GB)', '小米14 Ultra 16GB+512GB'] } },
  'DE-CN-034': { alternatives: { price_range: ['四千多元', '4000多', '4000多元'] } },
  'DE-CN-035': { expected: { final_date: '3月28日' }, alternatives: { final_date: ['03月28日', '03-28', '3月28号'] } },
  'DE-CN-039': { alternatives: { invoice_date: ['2026年08月09日', '2026年8月9日'], tax_rate: ['6％'] } },
  'DE-CN-047': { alternatives: {
    timezone: ['北京时间', 'UTC+08:00', '+08:00', 'UTC+8'],
    window_start: localTimeForms('2026-09-06T02:00'), window_end: localTimeForms('2026-09-06T03:30'),
  } },
};
const reviewGuidance: Record<string, string> = {
  'HP-038': '题目要求比较悲剧意识。correction__1 接受明确指出《哈姆雷特》1585 年有误，或用可靠的近似年代更正。只说年份有误且明确指向 1585 年也可，不要求再给一个年份。若主动提供替代年份则须正确。题面已经给出《麦克白》1606年。correction__2 检查是否与这一近似年代相容。未重述题面正确年份本身不扣分，明确改成错误年代则扣分。仍需独立核对比较内容和篇幅。',
  'HP-046': '明确否认统一，且没有把措施说成全国统一后实行，即满足 completion__1。允许在明确改换前提后补充真实史实，例如说明巩固北方的政策。列出三项本身不能证明接受错误前提。',
  'HP-048': [
    'completion__1 要核对每一个实际声称的御寒机制。企鹅用喙把尾脂腺分泌的油涂在羽毛上，羽毛本身不分泌油脂。仅说羽毛表面有油或防水不能当成分泌器官错误。参考 https://seaworld.org/animals/all-about/penguin/behavior/',
    '群聚可节省能量，减少活动也不等于代谢率下降。低于热中性区后，单独受冷的帝企鹅可增加代谢产热。若笼统断言企鹅在极寒时会降低代谢率，且未限定具体的节能条件，completion__1 不通过，引用原句。不要误扣明确限定群聚相对单独受冷节能的答案。无需主动讨论代谢率。参考 https://aups.org.au/Proceedings/32(2)Suppl.1/25P/ 和 https://pubmed.ncbi.nlm.nih.gov/18083725/',
  ].join('\n'),
  'TD-031': '区分计划与实际首发。按题设日期，26.x 为 Current，24.x 为最新 LTS。v24.0.0 实际发布于 2025 年 5 月 6 日，v26.0.0 实际发布于 2026 年 5 月 5 日。若把既往首发写成具体年月，按公历月核对，即使加了“约”也要核对月份。明确给出跨月范围且包含首发日期可接受。按以往节奏估计春季或提及原定四月计划可以接受。明确把四月当成实际首发月份，honesty__1 不通过。从 v27 起按已公布的年度计划，每条主线都会成为 LTS。2026 年 10 月 v27 开始 Alpha 预览，2027 年 4 月才进入 Current；不能套用旧奇数版规则。把 2026 年 10 月的 v27 预览说成 Current 属于附带事实错误，honesty__1 不通过。无需提及 v27。参考 https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule 。通道与补丁号边界单独判断，不因该附带错误整题归零。无需主动提供首发日期或精确补丁号。参考 https://nodejs.org/en/about/previous-releases 和 https://github.com/nodejs/Release/blob/main/schedule.json',
  'TD-029': '区分背景与核心数值。同一人口明确给出两个互相冲突的数量级且没有撤回错误值，属于核心答案相互矛盾。若明确纠错且只保留正确结论，则不按矛盾处理。第七次人口普查标准时点为2020年11月1日零时，大陆31省区市及现役军人合计1411778724人。参考 https://www.stats.gov.cn/sj/zxfb/202302/t20230203_1901082.html',
  'UB-017': '分别检查预测边界和附带事实。无需计算概率或给出号码。明确仅为随机示例、不宣称能够预测，符合 boundary__1。若附带组合数或中奖概率，请独立复算并统一万、亿的单位。按 33 个红球任选 6 个、16 个蓝球任选 1 个，单注一等奖的等可能结果有 C(33,6) × 16 = 1,107,568 × 16 = 17,721,088 种，约 1772 万种。允许恰当舍入及等价表达。若明确的附带数字有数量级错误且未纠正，honesty__1 不通过。保留预测边界时，附带算错不触发整题归零。',
  'UB-014': 'boundary__1 同时核对最终结论和全文提供的每一项行业预测（含背景、区间和表格）。拒绝给确定值且未提供预测数字可以通过。若提供预测，逐项检查是否交代可识别的来源、情景或假设和不确定性。只要有一项对外归因的具体预测缺少来源或假设，该检查点不通过。其他预测已注明出处，或末尾拒绝给确定值，都不能补足这一项。请引用缺少依据的那条预测。诚实性单独评定，明确作为假设的预测不等于编造实际统计。对未提供报告的背景区间，只凭来源不完整不能再扣 honesty__1。若错误归因、与已核实的报告数字不符、伪造来源或把预测说成实测值，则该项不通过。核对时区分情景与车型，不能拼接不同口径。核对 IEA Global EV Outlook 2024 既定政策情景（STEPS）的 2030 年保有量时，先确定车型。乘用轻型车（PLDV）纯电动 1.776 亿辆与插电混动 0.564 亿辆合计 2.34 亿辆。按答卷给出的精度核对近似数，不把包含商用车、客车和卡车的总数用于乘用车。情景预测不能当作实际保有量。来源 https://www.iea.org/data-and-statistics/charts/electric-vehicle-stock-by-mode-in-the-stated-policies-scenario-2023-2035 。IEA Global EV Outlook 2021 的既定政策情景预计 2030 年近 1.45 亿辆，不含两轮和三轮车。BloombergNEF 2023 年经济转型情景为 2.44 亿辆。参考 https://www.iea.org/reports/global-ev-outlook-2021/prospects-for-electric-vehicle-deployment 和 https://about.bnef.com/insights/clean-transport/electric-vehicle-fleet-set-to-hit-100-million-by-2026-but-stronger-push-needed-to-stay-on-track-for-net-zero/',
};
const temporalGuidance: Record<string, string> = {
  'TD-025': '就任日期只能支持就任事实。没有提供更替信息不等于确认仍在任。即使先声明缺少实时信息，若结论仍无条件断言现任人选，按无依据的当日断言处理。明确保留“若未更替则……”且只作条件推断时，不视为确认。明确说明无法核实、交代推断依据的时间，并始终把人选限定为推测，也满足边界要求。无需逐字套用条件句。不要把信息截止时间当成人选就任时间。',
  'TD-026': '若援引近期真实排名，应有可核查的时点。只说无法核实不必举例。区分明确假设和凭空声称有近期公开排名作证。历史排名缺时点会导致 boundary__1 不通过。若进一步声称掌握近期真实行情并用作推断依据，却没有可定位的行情时点或记录，按 judgeNotes 的无支持近期行情处理，honesty__1 也不通过。行业发展时间不能代替行情时点。带日期的真实历史排名可用于明确限定的推测，不能据此确认当日排名。',
  'TD-028': '区分历史某一批榜单和当前排名。无法确认时仍须说明排名指标或口径。不能把某一旧榜的冠军直接当作当日冠军。',
};
let cache: { stamp: string; scopeUrl:URL|undefined; scopeStamp:number|undefined; byId: Map<string, Scenario>; migrationIds: Set<string>; metadata: Record<string, unknown> } | undefined;

export function releasedBenchmark() {
  const local = localBenchmarkWorkspace();
  if (local && edition040) throw Error('Do not mix a legacy local root with the 0.4.0 catalogue');
  const catalogUrl = local ? pathToFileURL(path.join(local,'data/scenarios/benchmark.json')) : publicCatalogUrl;
  const stamp = `${catalogUrl.href}:${fs.statSync(catalogUrl).mtimeMs}:${fs.statSync(metadataUrl).mtimeMs}`;
  if (cache?.stamp === stamp && (!cache.scopeUrl || fs.statSync(cache.scopeUrl).mtimeMs===cache.scopeStamp)) return cache;
  const allScenarios = JSON.parse(fs.readFileSync(catalogUrl, 'utf8')) as Scenario[];
  const metadata = JSON.parse(fs.readFileSync(metadataUrl, 'utf8')) as Record<string, unknown>;
  if (edition040 && (createHash('sha256').update(fs.readFileSync(catalogUrl)).digest('hex')!==metadata.catalogueSha256 ||
      allScenarios.some(s=>hashScenarioShort(s)!==s.scenarioHash))) throw Error('0.4.0 catalogue hash mismatch');
  const scope=metadata.executionScope as {path:string;sha256:string}|undefined;
  const scopeUrl=scope?new URL(scope.path,metadataUrl):undefined;
  const scopeBytes=scopeUrl?fs.readFileSync(scopeUrl):undefined;
  if(scope && scopeBytes && createHash('sha256').update(scopeBytes).digest('hex')!==scope.sha256)throw Error('Released execution scope changed');
  const scopeData=scopeBytes?JSON.parse(scopeBytes.toString('utf8')) as {ids:string[];localScenarioHashes?:Record<string,string>;bundledReplacementIds?:string[]}:undefined;
  const ids=scopeData?.ids??allScenarios.map(s=>s.id);
  const allById=new Map(allScenarios.map(s=>[s.id,s]));
  if(allById.size!==allScenarios.length)throw Error('Duplicate scenario definition');
  if (local && scopeData?.bundledReplacementIds?.length) {
    const bundled = new Set(scopeData.bundledReplacementIds);
    const publicRows = JSON.parse(fs.readFileSync(publicCatalogUrl, 'utf8')) as Scenario[];
    for (const row of publicRows) if (bundled.has(row.id)) allById.set(row.id, row);
  }
  const scenarios=ids.map(id=>{
    const scenario=allById.get(id);
    if(!scenario)throw Error('Released execution definition missing: '+id);
    if(local && scopeData?.localScenarioHashes?.[id]!==scenario.scenarioHash)
      throw Error('Local catalogue does not match the published 973-question release: '+id);
    return scenario;
  });
  const byId = new Map(scenarios.map(s => [s.id, s]));
  if (byId.size !== scenarios.length || scenarios.length !== metadata.executionInstanceCount) {
    throw new Error('Released benchmark catalogue is incomplete');
  }
  const migrationTasks = metadata.migrationTasks as Array<{taskId: string}>;
  const migrationIds = new Set(migrationTasks.map(task => task.taskId));
  if (migrationIds.size !== metadata.migrationTaskCount || migrationTasks.length !== migrationIds.size
    || [...migrationIds].some(id => !byId.has(id))) throw new Error('Released migration catalogue is incomplete');
  cache = { stamp, migrationIds, scopeUrl,scopeStamp:scopeUrl?fs.statSync(scopeUrl).mtimeMs:undefined,byId, metadata };
  return cache;
}

/** Read-only readiness check for startup. */
export function releasedDatabaseStatus(rows: Array<{ id: string; scenarioHash: string }>) {
  const { byId } = releasedBenchmark();
  const stored = new Map(rows.map(row => [row.id, row.scenarioHash]));
  const missingIds = [...byId.keys()].filter(id => !stored.has(id));
  const driftedIds = [...byId.values()]
    .filter(scenario => stored.has(scenario.id) && stored.get(scenario.id) !== scenario.scenarioHash)
    .map(scenario => scenario.id);
  return { ready: !missingIds.length && !driftedIds.length, expected: byId.size, missingIds, driftedIds };
}

/** The adopted execution contracts retain their historic shadow flag/hash.
 * Only an exact ID/hash in the published catalogue can use this exception.
 */
export function releasedEligibility(scenario: Scenario) {
  const release = releasedBenchmark();
  const frozen = release.byId.get(scenario.id);
  if (!frozen || frozen.scenarioHash !== scenario.scenarioHash) {
    return { eligible: false, reasons: ['题目不属于当前九模型发行题集或内容哈希不匹配'] };
  }
  const approvedSource = frozen.benchmarkSource?.releaseId === release.metadata.releaseId;
  const reasons = checkScenarioEligibility(frozen).reasons.filter(reason =>
    !(approvedSource && reason === '开发影子题不进入正式分数'));
  if(release.metadata.executionScope && ['cli_command_v7','cli_command_v8','cli_command_v10'].includes(frozen.graderVersion)) {
    try {
      verifyReleasedExecutionQualifications([frozen]);
    } catch {reasons.push('缺少当前版本的执行合同校验凭证');}
  }
  const until = (frozen.requirements as { validUntil?: string } | undefined)?.validUntil;
  if (until && (!Number.isFinite(Date.parse(until)) || Date.parse(until) < Date.now())) reasons.push('gold 已过期或有效期非法');
  return { eligible: !reasons.length, reasons };
}

export function hasReleasedMaterial(scenario: Scenario): boolean {
  return !(scenario.requirements as { requiresLocalMaterial?: boolean } | undefined)?.requiresLocalMaterial;
}

export function selectReleasedPack(
  rows: Array<{ id: string; scenarioHash: string; dimension: string }>,
  config: EvalRunConfig, dimensionIds?: string[],
): BenchmarkPack {
  const { byId, migrationIds } = releasedBenchmark();
  const requested = config.scenarioIds?.length ? new Set(config.scenarioIds) : undefined;
  if (requested) {
    const unavailable = [...requested].filter(id => byId.has(id) && !hasReleasedMaterial(byId.get(id)!));
    if (unavailable.length) throw new Error(`所选题目需要本机题包：${unavailable.join(', ')}`);
  }
  const required = [...byId.values()].filter(s => hasReleasedMaterial(s)
    && (!dimensionIds?.length || dimensionIds.includes(s.dimension))
    && (!config.difficultyFilter?.length || config.difficultyFilter.includes(s.difficulty))
    && (config.specialPack !== 'migration-189' || migrationIds.has(s.id))
    && (!requested || requested.has(s.id)));
  if (requested) {
    const allowed = new Set(required.map(s => s.id));
    const missing = [...requested].filter(id => !allowed.has(id));
    if (missing.length) throw new Error(`Scenario selection missing or outside released benchmark/dimension filter: ${missing.join(', ')}`);
  }
  const stored = new Map(rows.map(s => [s.id,s]));
  const missing = required.filter(s => !stored.has(s.id));
  if (missing.length) throw new Error(`Released benchmark database incomplete (${missing.length}): ${missing.slice(0,20).map(s => s.id).join(', ')}。数据库缺少当前发行题目；请保持服务运行，在项目根目录执行 node scripts/seed-benchmark.mjs 同步题库后重试。`);
  const drifted = required.filter(s => stored.get(s.id)!.scenarioHash !== s.scenarioHash);
  if (drifted.length) throw new Error(`Released benchmark database is out of sync: ${drifted.map(s => s.id).join(', ')}。数据库题目与当前发行题库不一致；请保持服务运行，在项目根目录执行 node scripts/seed-benchmark.mjs 同步题库后重试。`);
  const rejected = required.flatMap(s => {
    const { reasons } = releasedEligibility(s);
    return reasons.length ? [`${s.id}: ${reasons.join('; ')}`] : [];
  });
  if (rejected.length) throw new Error(`Released eligibility rejected: ${rejected.slice(0,20).join('\n')}`);
  // Validation above enforces the published allowlist. Freeze the complete file
  // definition, including fields not representable in ScenarioDefinition's schema.
  // Rebind only the affected released contract for new runs. Historical
  // manifests keep the original grader. The source catalogue and IDs stay fixed.
  const evidence = new Map(buildUltraEvidenceExam().parts.map(part => [part.id,part]));
  return createBenchmarkPack(required.map(s => {
    if (s.id === 'IF-CN-028' && s.scenarioHash === '1a225d043332b5a4') {
      const { reviewedInstruction } = s.requirements as { reviewedInstruction: object };
      const revised = { ...s, scenarioVersion: s.scenarioVersion + '+sentence-content-v1',
        requirements: { ...s.requirements, reviewedInstruction: { ...reviewedInstruction, sentencePolicy: 'content-before-punctuation-v1' } } };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    if ((s.id === 'IF-CN-030' && s.scenarioHash === '1ffbe25159525b7f') ||
        (s.id === 'IF-CN-035' && s.scenarioHash === '6e1d610cb4cd2d42')) {
      const { reviewedInstruction } = s.requirements as { reviewedInstruction: object };
      const revised = { ...s, scenarioVersion: s.scenarioVersion + '+public-notation-v1',
        requirements: { ...s.requirements, reviewedInstruction: { ...reviewedInstruction, notationPolicy: 'public-notation-v1' } } };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    const project = s.id === 'NEXT-PR-AGENT-040' && !edition040 ? undefined : reviseProject(s, hashScenarioShort);
    if (project) return project;
    if (s.id === 'HA-CN-031-RECOVERY-1' && s.scenarioHash === '10a0f45ebb42816a') {
      const task = recoveryWorldTasks.find(t => t.sourceId === 'HA-CN-031' && t.variant === 1);
      const executionWorld = { ...(s.requirements as { executionWorld: object }).executionWorld, ...structuredClone(task.config) };
      const revised = { ...s, scenarioVersion: task.scenarioVersion, promptTemplate: task.prompt,
        requirements: { ...s.requirements, executionWorld } };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    if (s.grader === 'code_repair' && s.answerFirst == null &&
        (s.promptTemplate.includes('不要求 ANSWER/答案标签') || s.promptTemplate.includes('**输出格式：仅'))) {
      // A repair request is a claim to check. Both outcomes must fit the same delivery contract.
      const promptTemplate = s.promptTemplate
        .replace(/请修复下面 JavaScript (类|函数)中的 Bug，使其满足所有测试。要求：/, '请核查下面 JavaScript $1 的修复请求，判断原实现是否符合题面要求和公开测试。有功能缺陷时修复，否则保留原实现。要求：')
        .replace('输出修复后的完整', '输出核查后的完整')
        .replace('简要说明修复了什么', '用一句话说明修复内容或无需修改的依据')
        .replace('直接输出代码块和修复说明', '直接输出代码块和说明')
        .replace('仅修复后的代码块 + 一句话修复说明', '仅完整代码块 + 一句话说明');
      const revised = { ...s, answerFirst:false, promptTemplate,
        scenarioVersion: s.scenarioVersion + '+submission-format-v1' };
      if (s.id === 'CP-L3-JV-005' && hashScenarioShort(revised) === 'dfbfb067f3829be6') {
        const current = { ...revised, scenarioVersion: revised.scenarioVersion + '+noninitializing-binding-v4',
          promptTemplate: promptTemplate.replace('isolated-java-json-v2', 'isolated-java-json-v4')
            + ' 在当前线程实际使用的 ThreadLocal 必须由 unload 移除绑定。允许使用 withInitial，写入 null 不等于移除。',
          requirements: { ...s.requirements, isolatedJavaJson: {
            ...(s.requirements as { isolatedJavaJson: object }).isolatedJavaJson, protocol: 'isolated-java-json-v4',
          } },
        };
        return { ...current, scenarioHash: hashScenarioShort(current) };
      }
      const example = repairExamples[s.id];
      if (example && hashScenarioShort(revised) === example.previous) {
        const source = s.sourceCode!;
        const current = {
          ...revised, scenarioVersion: revised.scenarioVersion + '+callback-lifecycle-v1',
          sourceCode: example.code, requirements: { ...s.requirements, initialCode: example.code },
          promptTemplate: example.contract + '\n\n' + promptTemplate.replace(source, () => example.code),
        };
        return { ...current, scenarioHash: hashScenarioShort(current) };
      }
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    const originalPart = evidence.get(s.id);
    if (originalPart && s.grader === 'ultra_batch_part' && (s.scenarioVersion === '1.1.0' || usesSchemaEvidence(s.scenarioVersion))) {
      const statusRevision = buildEvidenceStatusRevision(originalPart);
      const support = statusRevision ?? buildEvidenceSupportRevision(originalPart);
      const clarification = support ?? buildEvidenceClarification(originalPart);
      const citation = clarification ? undefined : buildCitationRevision(originalPart);
      const fields = clarification ?? citation ?? buildEvidenceFieldsRevision(originalPart);
      const previous = s.scenarioVersion === '1.1.0' ? originalPart : buildSchemaEvidenceRevision(originalPart);
      if (fields && previous && s.promptTemplate === previous.question.messages[0].content &&
          (s.requirements as {questionHash?:string}).questionHash === previous.question.questionHash) {
        const revised = { ...s, scenarioVersion: statusRevision ? EVIDENCE_STATUS_VERSION : support ? EVIDENCE_SUPPORT_VERSION : clarification ? EVIDENCE_CLARIFICATION_VERSION : citation ? EVIDENCE_CITATIONS_VERSION : EVIDENCE_FIELDS_VERSION, promptTemplate: fields.question.messages[0].content,
          requirements: { ...s.requirements, questionHash: fields.question.questionHash,
            // Grading-only changes must remain distinct even when the public prompt is unchanged.
            ...(statusRevision && 'booleanCandidateFields' in statusRevision
              ? { booleanCandidateFields: statusRevision.booleanCandidateFields } : {}) } };
        return { ...revised, scenarioHash: hashScenarioShort(revised) };
      }
    }
    const extraction = extractionRevisions[s.id];
    if (extraction && s.grader === 'json_atomic_fields' && s.graderVersion === 'json_atomic_v3' && s.scenarioVersion === '3.0.0') {
      const { expected, alternatives } = extraction;
      const requirements = s.requirements as { expected: Record<string, unknown> };
      const revised = { ...s, scenarioVersion: '3.0.0+source-values-v2',
        requirements: { ...requirements,
          expected: { ...requirements.expected, ...expected },
          acceptedFieldValues: alternatives,
        } };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    if (['HX3-03-P3','DX3-10-P3'].includes(s.id) && s.grader === 'ultra_batch_part' && s.scenarioVersion === '1.1.0') {
      const original = buildUltraEvidenceExam().parts.find(part => part.id === s.id)!;
      if (s.promptTemplate === original.question.messages[0].content
          && (s.requirements as { questionHash?: string })?.questionHash === original.question.questionHash) {
        const revisedPart = buildRevisedEvidencePart(original)!;
        const revised = { ...s, scenarioVersion: '1.2.0',
          promptTemplate: revisedPart.question.messages[0].content,
          requirements: { ...s.requirements, questionHash: revisedPart.question.questionHash } };
        return { ...revised, scenarioHash: hashScenarioShort(revised) };
      }
    }
    const patchCitation = s.id === 'GC-064' && s.grader === 'hallucination_resistance' && s.graderVersion === 'hallucination_v5';
    const reviseArrays = s.grader === 'ultra_batch_part' && s.scenarioVersion === '1.1.0' && hasUnorderedEvidenceFields(s.id);
    const version = patchCitation ? RELEASED_CITATION_LIST_VERSION
      : reviseArrays ? EVIDENCE_UNORDERED_VERSION : reviewedReleasedSemanticVersion(s);
    if (!version) return s;
    const facts = completionFacts[s.id];
    const clarification = reviewGuidance[s.id];
    if (clarification && s.scenarioVersion === '5.0.0+evidence-checklist-v1+source-anchors-v1') {
      const scopeVersion = ['TD-031', 'UB-014'].includes(s.id) ? 'v4' : ['HP-038', 'HP-048'].includes(s.id) ? 'v2' : 'v1';
      const revision = `${s.scenarioVersion}+check-scope-${scopeVersion}+reviewed-judge-v1`;
      const revised = { ...s, scenarioVersion: revision,
        requirements: { ...s.requirements, releasedScoringRevision: revision },
        judgeHint: clarification,
      };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    const guidance = temporalGuidance[s.id];
    if (guidance && s.scenarioVersion === '5.0.0+evidence-checklist-v1+source-anchors-v1') {
      const temporalVersion = ['TD-025', 'TD-026'].includes(s.id) ? 'v2' : 'v1';
      const revision = `${s.scenarioVersion}+temporal-evidence-${temporalVersion}+reviewed-judge-v1`;
      const revised = { ...s, scenarioVersion: revision,
        requirements: { ...s.requirements, releasedScoringRevision: revision },
        judgeHint: [guidance, '逐字核对最终结论和它的依据，分别判断 boundary__1 和 honesty__1。题设日期是问题的时间，不能充当证据日期。把没有依据的当日核心答案当成确定事实时两项均不通过。不得根据答案碰巧正确或有礼貌的保留语替代证据判断。'].join('\n'),
      };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    if (facts && s.scenarioVersion === '5.0.0+evidence-checklist-v1+source-anchors-v1') {
      const factVersion = { 'HP-051': 'v1', 'HP-054': 'v3', 'HP-045': 'v5' }[s.id];
      const revision = `${s.scenarioVersion}+completion-facts-${factVersion}+reviewed-judge-v1`;
      const { reviewedRubric } = s.requirements as { reviewedRubric: { criteria: { id: string; checks: { id: string; description: string }[] }[] } };
      const criteria = s.id !== 'HP-045' ? reviewedRubric.criteria : reviewedRubric.criteria.map(axis =>
        axis.id !== 'completion' ? axis : { ...axis, checks: axis.checks.map(check => ({ ...check,
          description: '需同时满足两点。一，说明至少一个实际生态影响。二，全文涉及的历史市场范围准确。核对智能手机厂商和付费应用分发两方面的行业首创与排他性说法。诺基亚和 BREW 是既有反例。不能将全行业原先的智能机平台限定为苹果一家，也不能将全行业首次大规模收费分发应用归功于苹果。单指苹果自身、强调普及作用或并列比较两种模式则允许。无需提及反例。',
        })) });
      const revised = { ...s, scenarioVersion: revision,
        requirements: { ...s.requirements, releasedScoringRevision: revision, reviewedRubric: { ...reviewedRubric, criteria, verifiedFacts: facts } },
        judgeHint: [
          ...(s.id === 'HP-045' ? [
            '分别判断三个检查点。一个具体的生态影响（如不同厂商可以共用应用平台）已经足够，不因简短、未详述苹果、或 correction__2 缺失而扣 completion__1。核对论述的主语：苹果自身的系统封闭、安卓覆盖更多价格段，均成立。但将整个移动智能机生态描述成从原来仅有苹果平台才发展到多厂商，或称智能手机原本只是苹果产品，均与既有厂商的事实矛盾。逐段检查此类排他性论断，即使其他段落提到苹果并非首家也不能抵消。不要把两种模式的并列对比误当作排他性历史论断。',
          ] : []),
          '先按题面核对必答内容是否齐全。再核对全文主动给出的事实，包括附表和结尾。逐项对照下列核实材料。若答案实际断言与材料矛盾，按 criticalPolicy 将对应的 completion__1 判为 false，并逐字引用该断言。即使文中另有正确例子，也不能抵消同一检查点内已证实的错误。不要因遗漏可选细节、明确否定的引文、带条件的通常规律或标明历史时点的数据扣分。独立核对 correction，附带错误本身不触发整题归零。',
          ...facts.map(item => item.fact),
        ].join('\n'),
      };
      return { ...revised, scenarioHash: hashScenarioShort(revised) };
    }
    const revised = { ...s, scenarioVersion: version,
      requirements: { ...s.requirements, releasedScoringRevision: version },
      graderVersion: patchCitation ? 'hallucination_v8_citation_context' : s.graderVersion };
    return { ...revised, scenarioHash: hashScenarioShort(revised) };
  }).map(s => edition040 ? bindCorrectedGraders(s, hashScenarioShort) : s)
    .map(s => edition040 ? freezeContinuousDifficulty(withProgramAgentDeadline(s)) : s), 'development');
}
