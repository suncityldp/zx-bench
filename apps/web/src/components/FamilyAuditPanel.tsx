import { useRef, useState } from 'react';
import { Alert, Button, Card, Table } from 'antd';
import { parseFamilyAuditView } from './familyAuditView';
import { formatScore } from '../utils/formatScore';

const fmtAuditNumber = (value: number | null | undefined) => (value == null ? '—' : formatScore(value));

const categoryLabel: Record<string, string> = { substantive_business_decision: '业务处置错误',
  substantive_representation: '表示错误', substantive_information_condition: '信息条件错误',
  amount_only: '仅金额错误', amount_related: '金额（伴随业务问题）', proof_only: '仅证明问题',
  arithmetic_only: '仅计算问题', boundary_only: '边界问题', unknown: '未知' };

export interface FamilyAuditPanelProps {
  initialReport?: unknown;
  initialFilename?: string;
}

export default function FamilyAuditPanel({ initialReport, initialFilename = '' }: FamilyAuditPanelProps = {}) {
  const [initial] = useState(() => {
    if (initialReport === undefined) return { report: null, error: '' };
    try { return { report: parseFamilyAuditView(initialReport), error: '' }; }
    catch (e) { return { report: null, error: e instanceof Error ? e.message : '读取报告失败' }; }
  });
  const [report, setReport] = useState<ReturnType<typeof parseFamilyAuditView> | null>(initial.report);
  const [error, setError] = useState(initial.error);
  const [filename, setFilename] = useState(initial.report ? initialFilename : '');
  const sequence = useRef(0);
  return <Card title="题族配对区分度审计" style={{ marginBottom: 24 }}>
    <p>选择离线审计生成的 report.json，文件在浏览器内解析。已有分数观察、配置级比较与严格推断分别展示。</p>
    <input type="file" accept=".json,application/json" aria-label="读取区分度审计报告" onChange={async event => {
      const file = event.target.files?.[0], id = ++sequence.current;
      setReport(null); setError(''); setFilename('');
      if (!file) return;
      try {
        if (file.size > 20 * 1024 * 1024) throw Error('报告超过20MB，请使用精简审计报告');
        const parsed = parseFamilyAuditView(JSON.parse(await file.text()));
        if (id === sequence.current) { setReport(parsed); setFilename(file.name); }
      } catch (e) { if (id === sequence.current) setError(e instanceof Error ? e.message : '读取报告失败'); }
    }} />
    {error && <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} />}
    {report && <>
      <p>{filename} · {report.version} · {report.left} 对 {report.right}</p>
      {report.recordedErrorSummary && <Alert type="info" showIcon
        message={`已有要求级结果：${report.recordedErrorSummary.recordedErrorDifferenceItems}题存在业务／表示／条件错误记录差异；${report.recordedErrorSummary.unmeasuredItems}题尚无完整要求级对照。`}
        description={`结果证据覆盖${report.recordedErrorSummary.evidencePairedItems}/${report.recordedErrorSummary.plannedItems}题，涉及${report.recordedErrorSummary.declaredRelatedGroups}个声明的相关组。此项描述已记录错误，双方都未全对也可能有差异；无此类记录不等于核心能力通过。判断不同也不证明独立的认知原因，数值误差传播与分组权重放大须另外说明。不同运行条件、相关题族和未做独立确认的限制保留，原70%／10%验收未改。`} />}
      <Alert type="info" showIcon message={`严格推断：${report.conclusion === 'measurement_invalid' ? '尚未满足严格配对条件' : report.conclusion === 'insufficient_evidence' ? '证据不足，尚不能作总体推断' : report.conclusion}。已有答卷的得分和错误证据仍在下方展示。`} description={`严格区间：${report.interval ? `[${fmtAuditNumber(report.interval.low)}, ${fmtAuditNumber(report.interval.high)}]` : '未给区间'}；${report.reasons.join('；')}`} />
      <Table size="small" pagination={false} rowKey="label" dataSource={[
        { label: '已有结果观察（非受控因果差）', ...report.observed },
        { label: '配置级可比结果（仅描述）', ...report.configured },
        { label: '严格配对', ...report.strict },
      ]} columns={[
        { title: '口径', dataIndex: 'label' }, { title: '配对数', render: (_, x) => x.pairedItems === undefined ? '旧格式未提供' : `${x.pairedItems}/${x.plannedItems}` },
        { title: '题族数', dataIndex: 'familyCount' }, { title: '净分差（左−右）', dataIndex: 'itemMeanDelta', render: fmtAuditNumber },
        { title: '严格整题成败不一致率', dataIndex: 'discordanceRate', render: fmtAuditNumber }, { title: '净胜率', dataIndex: 'netWinRate', render: fmtAuditNumber },
        { title: '左独有成功', dataIndex: 'leftOnlySuccess' }, { title: '右独有成功', dataIndex: 'rightOnlySuccess' },
        { title: '共同成功', dataIndex: 'bothSuccess' }, { title: '共同失败', dataIndex: 'bothFailure' },
      ]} scroll={{ x: 1100 }} />
      <p>无效/缺失原因：{report.failures.map(x => `${x.reason}: ${x.count}`).join('；') || '无'}</p>
      {report.runConditions.length > 0 && <>
        <h3>原记录中的执行条件</h3>
        <p>以下是当时保存的配置，不用当前设置倒填。思考预算、档位和保留思考均为请求值，不代表后端执行保证或已证明跨请求回传；未记录的精确版本、费用、环境和采样条件保持未知。可比性与排除原因仍以上方各口径为准。</p>
        <Table size="small" rowKey="id" dataSource={report.runConditions} pagination={{ pageSize: 8 }} scroll={{ x: 1200 }} columns={[
          { title: '配置', dataIndex: 'model' },
          { title: '执行位置', render: (_, x) => x.executionClass === 'local' ? '本地' : x.executionClass === 'cloud' ? '云端' : '未记录' },
          { title: '精确模型版本', render: (_, x) => x.modelVersion ?? '未知，未按别名补造' },
          { title: '思考请求', render: (_, x) => [x.thinking.enabled === null ? '启用状态未记录' : x.thinking.enabled ? '启用' : '关闭',
            x.thinking.requestedBudgets.length ? `请求预算${x.thinking.requestedBudgets.join('／')}` : '',
            x.thinking.effort ? `请求档位${x.thinking.effort}` : '',
            x.thinking.preserveRequested === null ? '' : `请求保留思考：${x.thinking.preserveRequested ? '是' : '否'}`].filter(Boolean).join('；') },
          { title: '原记录耗时', render: (_, x) => x.elapsedMs === null ? '未知' : `${(x.elapsedMs / 1000).toFixed(1)}秒` },
          { title: '实际费用', render: (_, x) => x.cost === null ? '未知' : `${x.cost.amount} ${x.cost.currency}` },
          { title: '题目、身份与证据', render: (_, x) => <details><summary>{x.unmatched ? '未匹配当前题目版本等身份' : '原配置及输入摘要'}</summary>
            <p>{x.question ?? '题目未知'}@{x.version ?? '版本未知'} · 重复编号{x.repetition ?? '未知'}</p><p>{x.configurationId ?? '配置身份未记录'}</p>
            <p>题面：{x.promptHash ?? '未记录完整摘要'}</p><p>预算：{x.budgetHash ?? '未记录完整摘要'}</p><p>工具：{x.toolsHash ?? '未记录完整摘要'}</p>
            <p>环境：{x.environmentHash ?? '未知'}</p><p>采样：{x.samplingHash ?? '未知'}</p><p>{x.evidence ?? '来源未记录'}</p>
          </details> },
        ]} />
      </>}
      <Table size="small" rowKey="key" dataSource={report.items} pagination={{ pageSize: 8 }} scroll={{ x: 1100 }} columns={[
        { title: '题目与版本', render: (_, x) => `${x.id}@${x.version}` }, { title: '题族', dataIndex: 'family' }, { title: '评分版本', dataIndex: 'scorer' },
        { title: '左得分', dataIndex: 'left', render: fmtAuditNumber }, { title: '右得分', dataIndex: 'right', render: fmtAuditNumber },
        { title: '业务／条件错误记录差异', render: (_, x) => x.recordedErrorDifference === null ? '未判定／证据不完整' : x.recordedErrorDifference ? '有差异（不代表归因已证）' : '无已记录差异' },
        { title: '严格排除原因', render: (_, x) => x.exclusions.join('；') || '无' },
        { title: '配置级排除原因', render: (_, x) => x.configurationExclusions.join('；') || '无' },
      ]} />
      {report.diagnosticRows.length > 0 && <>
        <h3>要求级错误诊断</h3>
        <p>业务／表示／条件错误与金额、证明、计算、边界问题分开。这里展示保存的客观检查或文本评审，不改变原得分、整题成败或正式验收口径；“未记录该类错误”不等于能力认证。一个上游错误可能影响多个判断和分数组，不能把它们当作多个独立认知缺陷。理由可能包含解法，仅供私有审阅。</p>
        <Table size="small" rowKey="key" dataSource={report.diagnosticRows} pagination={{ pageSize: 8 }} scroll={{ x: 1000 }} columns={[
          { title: '题目', dataIndex: 'question' }, { title: '配置', dataIndex: 'model' }, { title: '得分', dataIndex: 'score', render: fmtAuditNumber },
          { title: '严格整题通过', render: (_, x) => x.strictPass === null ? '未知' : x.strictPass ? '是' : '否' },
          { title: '已记录实质错误', render: (_, x) => x.substantive === null ? '未知／未判定' : x.substantive ? '有' : '无此类记录' },
          { title: '结果来源', dataIndex: 'verdictKind' },
          { title: '错误类别', render: (_, x) => x.available ? x.categories.map(c => categoryLabel[c] ?? c).join('；') || '无错误记录' : '无已绑定的要求结果' },
          { title: '归因限制', render: (_, x) => x.attributionLimit ? <details><summary>有已绑定说明；独立原因未证</summary><p>{x.attributionLimit.explanation}</p><p>涉及要求：{x.attributionLimit.requirements.join('；')}</p><p>{x.attributionLimit.receipt}</p></details> : '未提供独立归因证据' },
          { title: '具体依据', render: (_, x) => <details><summary>已有判定与来源</summary>{x.reasons.map((reason, i) => <p key={i}>{reason}</p>)}<p>{x.receipt}</p></details> },
        ]} />
      </>}
      {report.historyRows.length > 0 && <>
        <h3>保留的历史结果</h3>
        <p>以下原记录未删除或重评；本次配对仅使用另行明确授权的执行记录，不能将补齐当作取最好或独立重复。</p>
        <Table size="small" rowKey="key" dataSource={report.historyRows} pagination={false} columns={[
          { title: '配置', dataIndex: 'model' }, { title: '原状态', dataIndex: 'state' }, { title: '原得分', dataIndex: 'score', render: fmtAuditNumber },
          { title: '分开呈现的依据', dataIndex: 'reason' }, { title: '原证据', dataIndex: 'evidence' },
        ]} />
      </>}
      <details><summary>结论限制</summary>{report.limitations.map((text, i) => <p key={i}>{text}</p>)}</details>
      <Button style={{ marginTop: 12 }} onClick={() => { ++sequence.current; setReport(null); setFilename(''); }}>清除报告</Button>
    </>}
  </Card>;
}
