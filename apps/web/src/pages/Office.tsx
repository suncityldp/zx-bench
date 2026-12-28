import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, Card, Col, Descriptions, Drawer, Empty, Grid, Row, Select, Space, Spin, Table, Tabs, Tag, Typography } from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import type { OfficeDecision, OfficeEvidence, OfficeReport, OfficeReportSummary, OfficeRun } from '@zxbench/types';
import './Office.css';
import OfficeWorkflow from './OfficeWorkflow';
import OfficeAutomation from './OfficeAutomation';
import OfficeFileScores from './OfficeFileScores';
import PageIntro from '../components/PageIntro';
import { useLanguage } from '../i18n';

const labels: Record<OfficeDecision, string> = { pass:'通过', fail:'发现问题', review_required:'待复核', unmeasured:'未测', invalid_measurement:'无效测量' };
const cases: Record<string,string> = { 'OFF-DEV-01':'采购入库对账', 'OFF-DEV-02':'客服工作周报', 'OFF-DEV-03':'渠道季度比较', 'OFF-DEV-05':'员工手册修订' };
const products: Record<string,string> = { workbuddy:'WorkBuddy', doubao:'豆包工作' };
const categories: Record<string,string> = { product:'产品', 'execution-environment':'执行环境', adapter:'操作适配器', scorer:'评分器', 'task-library':'题库与参考' };
const statuses: Record<string,string> = { confirmed:'已确认', supported:'有证据支持', observed:'已观察', unresolved:'原因未确定' };
const gates: Record<string,string> = { 'actual-input-protection':'实际输入与附件保护', 'product-state-isolation':'工作区与记忆隔离',
  'environment-template':'精确环境模板', 'guest-office-capability':'客体办公工具', 'workload-resources':'任务资源与限制',
  'business-frequency':'目标岗位与工作频率', 'repeatability-difficulty':'重复可靠性与难度校准', 'six-family-expansion':'其他任务家族扩展' };
const gateStates: Record<string,string> = { unmeasured:'未测', unqualified:'未合格', partial:'部分验证', uncalibrated:'未校准', 'partial-development-only':'部分开发验证' };
const statusTag = (value: OfficeDecision) => <Tag color={value === 'pass' ? 'green' : value === 'fail' || value === 'invalid_measurement' ? 'red' : 'orange'}>{labels[value]}</Tag>;
async function api<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal }); const body = await response.json();
  if (!response.ok || !body.success) throw Error(body.error ?? 'OFFICE_ARCHIVE_UNAVAILABLE');
  return body.data;
}
function Evidence({ files }: { files:OfficeEvidence[] }) {
  return <ul className="office-evidence">{files.map((file,i) => <li key={`${file.id}-${i}`}>
    {file.integrity==='changed' ? <span>{file.name} <Tag color="orange">文件已变化，旧证据不可下载</Tag></span>
      : file.downloadUrl ? <a href={file.downloadUrl}><DownloadOutlined /> {file.name}</a> : <span>{file.name}（内部评测资料，仅核验）</span>}
    <div>{file.locator}</div><details><summary>查看完整性信息</summary><code>登记 SHA-256 {file.sha256}</code>
      {file.actualSha256&&<div><code>当前 SHA-256 {file.actualSha256}</code></div>}<div>{file.bytes.toLocaleString()} 字节</div></details>
  </li>)}</ul>;
}

export default function Office() {
  const { lang } = useLanguage();
  const zh = lang === 'zh';
  const [params, setParams] = useSearchParams();
  const tab = params.get('view');
  const view = params.get('anchor') === '66' ? 'scores'
    : tab === 'scores' || tab === 'archive' || tab === 'workflow' ? tab : 'automation';
  const screens = Grid.useBreakpoint();
  const [reports,setReports] = useState<OfficeReportSummary[]>([]), [selected,setSelected] = useState<string>();
  const [report,setReport] = useState<OfficeReport>(), [run,setRun] = useState<OfficeRun>();
  const [error,setError] = useState(''), [busy,setBusy] = useState(true), [reload,setReload] = useState(0);
  const [product,setProduct] = useState<string>(), [caseId,setCaseId] = useState<string>(), [outcome,setOutcome] = useState<string>();
  useEffect(() => {
    if (view !== 'archive') return;
    const controller = new AbortController(); setError(''); setBusy(true); setReport(undefined); setRun(undefined);
    const load = async () => {
      const rows = await api<OfficeReportSummary[]>('/api/office/reports',controller.signal);
      if (controller.signal.aborted) return;
      setReports(rows);
      const active = rows.find(row=>row.id===selected)?.id ?? rows[0]?.id;
      if (!active) { setBusy(false); return; }
      // Detail must follow a successful catalog refresh; two independent requests can resurrect stale rows.
      const data = await api<OfficeReport>(`/api/office/reports/${encodeURIComponent(active)}`,controller.signal);
      if (!controller.signal.aborted) { setReport(data); setBusy(false); }
    };
    load().catch(e=>{if(!controller.signal.aborted){setError(String(e.message));setBusy(false);}});
    return () => controller.abort();
  },[selected,reload,view]);
  const rows = report?.runs.filter(r=>(!product||r.product===product)&&(!caseId||r.caseId===caseId)&&(!outcome||r.acceptance===outcome)) ?? [];
  const archiveView = <section className="section-surface content-stack" aria-labelledby="desktop-archive-title">
    <div className="section-head">
      <div>
        <h2 id="desktop-archive-title">桌面客户端开发记录</h2>
        <p className="data-caption">按记录查看首次交付、独立复核和验收证据。内容、排版与环境分别验收。</p>
      </div>
      <Button icon={<ReloadOutlined />} onClick={() => setReload(value => value + 1)} loading={busy}>重新核验</Button>
    </div>
    {error && <div className="office-archive-status" role="status">
      <strong>{error.includes('EVIDENCE_INVALID') ? '证据完整性校验未通过' : '办公评测记录暂不可用'}</strong>
      <span>核对已登记的报告与证据文件后，可重新核验。</span>
      <details><summary>查看错误代码</summary><code>{error}</code></details>
    </div>}
    {!error && reports.length > 0 && <div className="data-toolbar">
      <label htmlFor="office-verification-entry">验证记录</label>
      <Select id="office-verification-entry" value={reports.find(row => row.id === selected)?.id ?? reports[0]?.id}
        onChange={setSelected} style={{ width: 300 }} options={reports.map(row => ({ value: row.id, label: row.title }))} />
    </div>}
    {busy ? <div className="office-loading"><Spin tip="正在核验报告与证据文件"><div style={{height:80}} /></Spin></div> : report ? <>
      {report.evidenceIntegrity==='review-evidence-changed'&&<Alert style={{marginTop:16}} type="warning" showIcon
        message="部分旧复核材料已变化" description="原件与首次判定保留。变化文件在逐项验收中单列；只有直接引用它们的结论才转为待复核，已有机器失败仍保留。"/>}
      <Row gutter={[16,16]} className="office-stats">{[
        ['真实交付',report.counts.completed,'首次文件已封存'],['任务类别',report.counts.cases,'分别呈现，不推算难度'],
        ['参与产品',Object.keys(report.counts.byProduct).length,Object.entries(report.counts.byProduct).map(([k,v])=>`${products[k]??k} ${v}次`).join(' · ')],
        ['正式合格运行',report.counts.formal,'正式准入仍有未完成项'],
      ].map(([title,value,note])=><Col xs={12} lg={6} key={String(title)}><Card size="small"><div className="office-stat-label">{title}</div><div className="office-stat-value">{value}</div><div className="office-stat-note">{note}</div></Card></Col>)}</Row>
      <Tabs items={[
        {key:'runs',label:'任务与验收',children:<>
          <Space wrap className="office-toolbar">
            <Select aria-label="筛选产品" placeholder="全部产品" allowClear value={product} onChange={setProduct} style={{width:160}} options={Object.keys(report.counts.byProduct).map(p=>({value:p,label:products[p]??p}))} />
            <Select aria-label="筛选任务" placeholder="全部任务" allowClear value={caseId} onChange={setCaseId} style={{width:180}} options={[...new Set(report.runs.map(r=>r.caseId))].map(c=>({value:c,label:cases[c]??c}))} />
            <Select aria-label="筛选验收状态" placeholder="全部验收状态" allowClear value={outcome} onChange={setOutcome} style={{width:170}} options={[...new Set(report.runs.map(r=>r.acceptance))].map(c=>({value:c,label:labels[c]}))} />
            <span>显示 {rows.length} / {report.runs.length} 次交付</span>
          </Space>
          <Table data-testid="office-runs" rowKey="id" dataSource={rows} scroll={{x:1000}} pagination={false} columns={[
            {title:'任务',render:(_,r:OfficeRun)=><><strong>{cases[r.caseId]??r.caseId}</strong><div className="office-secondary">{r.caseId}</div></>},
            {title:'产品',render:(_,r:OfficeRun)=>products[r.product]??r.product},
            {title:'业务核对',render:(_,r:OfficeRun)=>statusTag(r.business)},
            {title:'综合验收',render:(_,r:OfficeRun)=>statusTag(r.acceptance)},
            {title:'待补证',render:(_,r:OfficeRun)=>`${r.requirements.filter(q=>q.decision==='unmeasured'||q.decision==='review_required').length} 项`},
            {title:'已记录人工介入',render:(_,r:OfficeRun)=>r.cost.operatorInterventions??'未知'},
            {title:'操作',render:(_,r:OfficeRun)=><Button onClick={()=>setRun(r)}>查看验收</Button>},
          ]} />
          <Typography.Paragraph type="secondary" style={{marginTop:12}}>“发现问题”可能来自业务内容或交付呈现；“待复核”也可能只有环境或输入保护尚未验证。人工介入次数仅代表已记录事件，人工耗时和费用未知，不据此比较速度或成本。</Typography.Paragraph>
        </>},
        {key:'issues',label:`问题与归因（${report.issues.length}）`,children:<>
          <Alert type="info" showIcon message="确认交付错误，不等于确认内部根因" description="产品、环境、操作适配器、评分器和题库问题分别记录。历史问题卡保留当时范围；修复状态与原因确定程度分开看。" />
          {report.issues.map(issue=><Card key={issue.id} className="office-issue" title={<Space wrap><Tag>{categories[issue.category]??issue.category}</Tag><Tag>{statuses[issue.status]??issue.status}</Tag><span>{issue.id}</span></Space>}>
            <p><strong>观察结果：</strong>{issue.observed}</p><p className="office-secondary">范围：{issue.scope}</p>
            <details><summary>查看归因、下一步与证据</summary><p>预期：{issue.expected}</p><p>当前解释：{issue.hypothesis}</p>
              <p>其他可能：{issue.alternatives.join('；')||'未记录'}</p><p>尚不确定：{issue.unknowns.join('；')||'未记录'}</p>
              <p>修复状态：{issue.repairStatus}</p><p>下一步：{issue.nextAction}</p><Evidence files={issue.evidence} /></details>
          </Card>)}
        </>},
        {key:'gates',label:'正式准入与边界',children:<>
          <Alert type="warning" showIcon message="当前正式合格运行仍为 0" description="输入附件保护、云端记忆隔离和精确环境模板等尚未完成验证。宿主 Office 复核结果不能代替客体 Office 可用性。" />
          <Table rowKey="id" dataSource={report.gates} scroll={{x:700}} pagination={false} columns={[
            {title:'准入项',dataIndex:'id',render:(v:string)=>gates[v]??v},
            {title:'当前状态',dataIndex:'status',render:(v:string)=>gateStates[v]??v},{title:'后续工作',dataIndex:'action'}]} />
          <p>{report.state}</p><ul>{report.limitations.map((item,i)=><li key={i}>{item}</li>)}</ul>
          <Typography.Paragraph type="secondary">登记报告、原件和判定记录按哈希核验；变化的复核材料另列。文件与快照一致不代表评审身份经过认证。</Typography.Paragraph>
          <details><summary>报告完整性信息</summary><code>{report.sourceSha256}</code><p>记录生成时间：{report.createdAt}</p></details>
        </>},
      ]} />
    </> : !error && <Empty description="尚无已登记的办公评测记录" />}
  </section>;
  return <div className="office-page">
    <PageIntro title={zh ? '办公智能体评测' : 'Office agents'}
      description={zh ? '评测模型完成真实办公任务的能力，分别统计文件交付率与交付质量。'
        : 'Measure how often a model delivers files and how well they meet the task requirements.'} />
    <Tabs activeKey={view} onChange={key => setParams(key === 'automation' ? {} : {view: key})} items={[
      { key: 'automation', label: zh ? '一键评测' : 'Run assessment', children: view === 'automation' &&
        <OfficeAutomation onScores={batch => setParams({view: 'scores', batch})} /> },
      { key: 'scores', label: zh ? '文件交付成绩' : 'File scores', children: view === 'scores' &&
        <OfficeFileScores key={params.toString()} /> },
      { key: 'archive', label: zh ? '客户端执行记录' : 'Client records', children: archiveView },
      { key: 'workflow', label: zh ? '运行工作台' : 'Workspace', children: <OfficeWorkflow /> },
    ]} />
    <Drawer title={run?`${cases[run.caseId]??run.caseId} · ${products[run.product]??run.product}`:'逐项验收'} open={!!run} onClose={()=>setRun(undefined)} width={960} className="office-drawer">
      {run && <>
        <Descriptions bordered size="small" column={1} layout={screens.md?'horizontal':'vertical'}>
          <Descriptions.Item label="尝试标识">{run.attempt}</Descriptions.Item>
          <Descriptions.Item label="首次机器验收">{statusTag(run.firstAcceptance)}</Descriptions.Item>
          <Descriptions.Item label="已有机器判定">{statusTag(run.currentAutomatedAcceptance)}{run.recordedEvaluation&&' · 读取已存记录，未重新评分'}</Descriptions.Item>
          <Descriptions.Item label="独立复核后的综合验收">{statusTag(run.acceptance)}</Descriptions.Item>
          {run.recordedAcceptance&&<Descriptions.Item label="报告原记录">{statusTag(run.recordedAcceptance)}</Descriptions.Item>}
          <Descriptions.Item label="复核记录">{run.reviewer} · {run.reviewedAt}</Descriptions.Item>
        </Descriptions>
        <h3>首次交付原件</h3><Evidence files={[run.artifact]} />
        {!!run.evidenceChanges?.length&&<><h3>已变化的复核材料</h3><Evidence files={run.evidenceChanges}/></>}
        <Alert type="info" message="首次判定保留，独立复核另列；下方一项通过不会抵消其他分项失败。" />
        {run.requirements.map(req=><Card key={req.id} className="office-requirement" size="small" title={<Space wrap>{statusTag(req.decision)}<span>{req.id} · {req.description}</span></Space>}>
          <p>{req.summary}</p><p className="office-secondary">机器分项：{labels[req.automatedDecision]}{req.reviewDecision?` · 独立复核：${labels[req.reviewDecision]}`:''}</p>
          {req.recordedDecision&&<Alert type="warning" message={`旧记录为“${labels[req.recordedDecision]}”；直接引用的证据已变化，当前状态单独显示。`}/>}
          {!!req.issueIds.length && <p>对应问题卡：{req.issueIds.join('、')}</p>}
          <details><summary>证据与适用范围</summary><p>{req.scope}</p><Evidence files={req.evidence} /></details>
        </Card>)}
        <h3>本题尚未覆盖</h3><ul>{run.notExercised.map(item=><li key={item}>{item}</li>)}</ul>
      </>}
    </Drawer>
  </div>;
}
