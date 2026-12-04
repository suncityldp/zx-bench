import {useEffect,useState} from 'react';
import {useNavigate,useParams} from 'react-router-dom';
import {Alert,Button,Descriptions,Space,Spin,Table,Tag} from 'antd';

interface Snapshot {
 id:string;name:string;status:string;
 manifest?:{benchmarkPack?:{hash:string;developmentRevision?:{exposure:string;exposureRevision?:string;relatedFamilyGroups:number;generationAdmitted:boolean};scenarios:Array<{id:string;scenarioVersion:string;tier:string}>}};
}
export default function ReviewedTreeRun(){
 const {id}=useParams();const navigate=useNavigate();
 const [run,setRun]=useState<Snapshot|null>(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;fetch(`/api/runs/${encodeURIComponent(id??'')}`).then(r=>r.json()).then(d=>{
  if(!d.success)throw Error(d.error||'无法读取开发快照');if(active)setRun(d.data);
 }).catch(e=>{if(active)setError(String(e.message));});return()=>{active=false;};},[id]);
 if(error)return <Alert type="error" message={error}/>;
 if(!run)return <Spin/>;
 const pack=run.manifest?.benchmarkPack,revision=pack?.developmentRevision;
 if(!pack||revision?.generationAdmitted!==false||revision.exposureRevision!=='public-development-v1')return <Alert type="error" message="这不是已登记的公开开发快照"/>;
 return <div>
  <h2 className="swiss-page-title">开发题快照已保存</h2>
  <Alert showIcon type="info" message="已暂停，尚未调用模型"
   description="题面和评分版本已固定。这两题属于同一相关题族，已公开用于开发，不作为盲留出；目前没有答卷、能力成绩或排名。"/>
  <div className="swiss-card" style={{marginTop:20}}>
   <Descriptions column={1} items={[
    {key:'name',label:'名称',children:run.name},
    {key:'state',label:'状态',children:<Tag color="gold">{run.status==='paused'?'已暂停':run.status}</Tag>},
    {key:'scope',label:'使用范围',children:'公开开发 · 不纳入正式校准'},
    {key:'family',label:'题目与题族',children:`${pack.scenarios.length} 道题 · ${revision.relatedFamilyGroups} 个相关题族`},
   ]}/>
   <Table size="small" pagination={false} rowKey="id" dataSource={pack.scenarios} scroll={{x:580}} columns={[
    {title:'题目',dataIndex:'id'},
    {title:'版本',dataIndex:'scenarioVersion'},
    {title:'范围',dataIndex:'tier',render:(tier:string)=>tier==='public_dev'?'公开开发':tier},
   ]}/>
   <Space style={{marginTop:20}}><Button onClick={()=>navigate('/eval/create')}>返回创建评测</Button></Space>
  </div>
 </div>;
}
