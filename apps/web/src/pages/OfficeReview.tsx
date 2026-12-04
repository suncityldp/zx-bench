import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Card,Checkbox,Form,Input,Select,Space,Table,Typography} from 'antd';
import type {OfficeWorkflowRun,OfficeWorkflowReviewRequirement} from '@zxbench/types';

const labels:Record<string,string>={pass:'通过',fail:'发现问题',review_required:'待复核',unmeasured:'未测'};
const categories:Record<string,string>={product:'产品', 'execution-environment':'执行环境',adapter:'操作适配器',scorer:'评分器','task-library':'题库与参考',undetermined:'尚不能归类'};
const certainties:Record<string,string>={observed:'已观察',supported:'有证据支持',confirmed:'已确认所述问题',unresolved:'原因未确定'};
const methods:Record<string,string>={'artifact-inspection':'交付内容检查','native-application':'目标应用实际操作','input-protection-observation':'实际输入保护观察'};
const lines=(v:string)=>v.split('\n').map(s=>s.trim()).filter(Boolean);
async function api<T>(url:string,method:string,data:unknown):Promise<T>{
  const binary=data instanceof File,response=await fetch(url,{method,headers:{'X-ZXBench-Office-Action':'1','Content-Type':binary?'application/octet-stream':'application/json'},body:binary?data:JSON.stringify(data)});
  const result=await response.json();if(!response.ok||!result.success)throw Error(result.error??'OFFICE_WORKFLOW_UNAVAILABLE');return result.data;
}
export default function OfficeReview({run,onUpdated}:{run:OfficeWorkflowRun;onUpdated:(r:OfficeWorkflowRun)=>void}){
  const [form]=Form.useForm(),[requirementId,setRequirementId]=useState(run.acceptanceSummary?.pendingRequirementIds[0]??run.evaluation?.requirements[0]?.id),[busy,setBusy]=useState(false),[error,setError]=useState(''),[attested,setAttested]=useState(false);
  const key=useRef<{body:string;id:string}>();
  const decision=Form.useWatch('decision',form),certainty=Form.useWatch('certainty',form),selectedEvidence=Form.useWatch('evidenceIds',form) as string[]|undefined;
  useEffect(()=>{
    const prior=run.reviewSummary?.requirements.find(r=>r.requirementId===requirementId);
    const issue=prior?.issue;
    form.setFieldsValue({decision:prior?.decision??'review_required',method:prior?.method??'artifact-inspection',summary:prior?.summary??'',scope:prior?.scope??'',evidenceIds:prior?.evidenceIds??[],
      category:issue?.category??'undetermined',certainty:issue?.status??'unresolved',expected:issue?.expected??'',hypothesis:issue?.hypothesis??'',
      alternatives:issue?.alternatives.join('\n')??'',unknowns:issue?.unknowns.join('\n')??'',nextAction:issue?.nextAction??'',repairStatus:issue?.repairStatus??'尚未修复',confirmation:issue?.confirmation?.observation??''});
    setAttested(false);
  },[run.id,run.reviewSummary?.id,requirementId,form]);
  const perform=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  const submit=async()=>{
    const v=await form.validateFields();
    const item:OfficeWorkflowReviewRequirement={requirementId:requirementId!,decision:v.decision,method:v.method,summary:v.summary,scope:v.scope,evidenceIds:v.evidenceIds??[]};
    if(v.decision==='fail')item.issue={category:v.category,status:v.certainty,observed:v.summary,expected:v.expected,hypothesis:v.hypothesis,alternatives:lines(v.alternatives),unknowns:lines(v.unknowns),nextAction:v.nextAction,repairStatus:v.repairStatus,
      ...(v.certainty==='confirmed'?{confirmation:{observation:v.confirmation,evidenceIds:v.evidenceIds}}:{})};
    const payload={reviewer:v.reviewer,expectedReviewId:run.reviewSummary?.id??null,...run.reviewBinding,requirements:[item]};
    const body=JSON.stringify(payload);if(key.current?.body!==body)key.current={body,id:crypto.randomUUID()};
    const result=await api<OfficeWorkflowRun>(`/api/office/runs/${run.id}/reviews`,'POST',{...payload,idempotencyKey:key.current!.id});
    onUpdated(result);key.current=undefined;setAttested(false);
  };
  const review=run.reviewSummary;
  return <Card title="独立复核记录" size="small" style={{marginTop:16}} data-testid="office-review">
    <Alert type="info" showIcon message="逐项补证，追加修订，首次判定保留"
      description="填写者及其独立性尚未认证；这里核对证据文件和交付的绑定，不自动证明复核事实或根因。未复核项继续保留，人工复核不开放正式计分。" />
    {error&&<Alert style={{marginTop:12}} type="error" message="复核未保存" description={error==='OFFICE_WORKFLOW_REVIEW_STALE'?'已有更新的复核记录，请先刷新运行记录，核对后重新填写。':error.includes('REVIEW_EVIDENCE')?'请上传并选择本次运行的有效证据。':error.includes('REVIEW_METHOD')?'该项通过需要相应的目标应用操作或实际输入保护观察。':`请检查分项、证据与归因信息，原件和首次判定未改动（${error}）。`} />}
    <Typography.Paragraph style={{marginTop:12}}>
      {run.acceptanceSummary&&<>当前合并验收：<strong>{labels[run.acceptanceSummary.decision]}</strong> · 待处理 {run.acceptanceSummary.pendingRequirementIds.length} 项 · 已复用机器判定 {run.acceptanceSummary.reusedMachineRequirementIds.length} 项。<br/></>}
      {review?<>累计人工复核：<strong>{labels[review.decision]}</strong> · 已覆盖 {review.requirements.length}/{review.totalRequirements} 项 · 最新填写者 {review.reviewer}</>:<>尚未保存人工复核；首次机器验收仍单独保留。</>}
    </Typography.Paragraph>
    <Table size="small" rowKey="id" pagination={false} scroll={{x:600}} dataSource={run.evaluation?.requirements} columns={[
      {title:'验收项',render:(_,r)=>`${r.id} · ${r.description??r.kind}`},
      {title:'首次机器判定',render:(_,r)=>labels[r.decision]??r.decision},
      {title:'累计人工复核',render:(_,r)=>{const row=review?.requirements.find(q=>q.requirementId===r.id);return row?(labels[row.decision]??row.decision):'尚未复核';}},
      {title:'当前采用结论',render:(_,r)=>{const row=run.acceptanceSummary?.requirements.find(q=>q.requirementId===r.id);return row?`${labels[row.decision]??row.decision} · ${row.basis==='operator-review'?'人工复核':'首次机器判定'}`:'未汇总';}},
    ]} />
    {review&&<><h4>当前逐项复核依据</h4>{review.requirements.map(row=><details key={row.requirementId} style={{marginBottom:12}}>
      <summary>{row.requirementId} · {labels[row.decision]} · {methods[row.method]}</summary><p>{row.summary}</p><p>适用范围：{row.scope}</p>
      <ul>{row.evidenceIds.map(id=>{const proof=run.reviewEvidence.find(e=>e.id===id);return <li key={id}>{proof?<a href={proof.downloadUrl}>{proof.name}</a>:id}</li>;})}</ul>
      {row.issue&&<><p>{categories[row.issue.category]} · {certainties[row.issue.status]} · 修复状态：{row.issue.repairStatus}</p>
        <p>预期：{row.issue.expected}</p><p>当前解释：{row.issue.hypothesis}</p><p>其他可能：{row.issue.alternatives.join('；')}</p>
        <p>尚不确定：{row.issue.unknowns.join('；')}</p><p>下一步：{row.issue.nextAction}</p>
        {row.issue.confirmation&&<p>区分性观察：{row.issue.confirmation.observation}</p>}</>}
    </details>)}</>}
    <h4>复核证据</h4>
    <p><label>上传截图、诊断记录或复核副本（单文件16MiB，原交付另行保留）<br/><input type="file" aria-label="上传复核证据" accept=".png,.jpg,.jpeg,.pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json" multiple disabled={busy} onChange={e=>{
      const files=Array.from(e.target.files??[]);e.target.value='';void perform(async()=>{for(const file of files)onUpdated(await api<OfficeWorkflowRun>(`/api/office/runs/${run.id}/review-evidence/${encodeURIComponent(file.name)}`,'PUT',file));});
    }} /></label></p>
    <ul>{run.reviewEvidence.map(e=><li key={e.id}><a href={e.downloadUrl}>{e.name}</a> · {e.bytes.toLocaleString()} 字节<details><summary>完整性信息</summary><code>{e.sha256}</code></details></li>)}</ul>
    <details><summary>填写或修订一个验收项</summary>
      <Form form={form} layout="vertical" style={{marginTop:16}} disabled={busy}>
        <Form.Item label="填写者" name="reviewer" rules={[{required:true,whitespace:true,max:120}]}><Input aria-label="复核填写者" maxLength={120} /></Form.Item>
        <Form.Item label="验收项"><Select aria-label="复核验收项" value={requirementId} onChange={setRequirementId} options={run.evaluation?.requirements.map(r=>({value:r.id,label:`${r.id} · ${r.description??r.kind}`}))} /></Form.Item>
        <Space wrap align="start">
          <Form.Item label="分项结论" name="decision" rules={[{required:true}]}><Select aria-label="复核分项结论" style={{width:160}} options={Object.keys(labels).map(k=>({value:k,label:labels[k]}))} /></Form.Item>
          <Form.Item label="核验方式" name="method" rules={[{required:true}]}><Select aria-label="复核核验方式" style={{width:220}} options={Object.keys(methods).map(k=>({value:k,label:methods[k]}))} /></Form.Item>
        </Space>
        <Form.Item label="实际观察与判断依据" name="summary" rules={[{required:true,whitespace:true,max:2000}]}><Input.TextArea aria-label="复核实际观察" maxLength={2000} rows={2} /></Form.Item>
        <Form.Item label="适用范围（文件、页码/单元格、应用、环境及未覆盖部分）" name="scope" rules={[{required:true,whitespace:true,max:2000}]}><Input.TextArea aria-label="复核适用范围" maxLength={2000} rows={2} /></Form.Item>
        <Form.Item label="关联证据（通过或失败均需证据）" name="evidenceIds"><Select aria-label="选择复核证据" mode="multiple" options={run.reviewEvidence.map(e=>({value:e.id,label:e.name}))} /></Form.Item>
        {decision==='fail'&&<>
          <Space wrap align="start"><Form.Item label="问题类别" name="category" rules={[{required:true}]}><Select aria-label="问题类别" style={{width:180}} options={Object.keys(categories).map(k=>({value:k,label:categories[k]}))} /></Form.Item>
            <Form.Item label="归因确定程度" name="certainty" rules={[{required:true}]}><Select aria-label="归因确定程度" style={{width:180}} options={Object.keys(certainties).map(k=>({value:k,label:certainties[k]}))} /></Form.Item></Space>
          {([['expected','预期结果'],['hypothesis','当前解释'],['alternatives','其他可能（每行一项）'],['unknowns','尚不确定（每行一项）'],['nextAction','下一步验证或修复'],['repairStatus','修复状态']] as const).map(([name,label])=><Form.Item key={name} label={label} name={name} rules={[{required:true,whitespace:true,max:2000}]}><Input.TextArea aria-label={label} maxLength={2000} rows={2} /></Form.Item>)}
          {certainty==='confirmed'&&<Form.Item label="区分性观察（说明证据排除了什么）" name="confirmation" rules={[{required:true,whitespace:true,max:2000}]}><Input.TextArea aria-label="区分性观察" maxLength={2000} rows={2} /></Form.Item>}
        </>}
        <p><Checkbox checked={attested} disabled={busy} onChange={e=>setAttested(e.target.checked)}>我已检查本次冻结交付及所选证据，知道修订会保留历史记录</Checkbox></p>
        <Button type="primary" disabled={busy||!attested||(['pass','fail'].includes(decision)&&!selectedEvidence?.length)} loading={busy} onClick={()=>void perform(submit)}>追加保存逐项复核</Button>
      </Form>
    </details>
    {!!run.reviewHistory.length&&<details style={{marginTop:16}}><summary>全部复核修订（{run.reviewHistory.length}）</summary><ol>{run.reviewHistory.map(r=><li key={r.id}>
      <p>{r.createdAt} · {r.reviewer} · {r.amendedRequirementIds.join('、')} · 当时累计：{labels[r.decision]}</p>
      <p>修订标识：<code>{r.id}</code></p><code>SHA-256 {r.sha256}</code>
      <ul>{r.requirements.map(item=><li key={item.requirementId}>{item.requirementId}：{labels[item.decision]} · {item.summary} · 范围：{item.scope}</li>)}</ul>
    </li>)}</ol></details>}
  </Card>;
}
