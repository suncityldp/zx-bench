import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Tag,Typography} from 'antd';
const label=(v:boolean|null)=>v==null?'未测':v?'正确':'错误';
export default function GoPatchDiagnostic(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const load=()=>fetch('/api/go/transition-patch').then(r=>r.json()).then(r=>{if(!r.success)throw Error(r.error);setData(r.data);setError(undefined);}).catch(e=>setError(e.message));
 useEffect(()=>{void load();},[]);
 return <Card title="固定第一手：只报告变化格" extra={<Space><Button onClick={load}>刷新</Button><a href="/api/go/transition-patch/export">导出证据</a></Space>}>
  {error?<Alert type="warning" message={error}/>:!data?<Typography.Text>读取核验结果…</Typography.Text>:<Space direction="vertical" style={{width:'100%'}}>
   <Space wrap><Tag>{data.status}</Tag><Tag>已闭合 {data.completed}/{data.plannedRequests}</Tag><Tag>累计请求 {data.cumulativeRequests}/{data.requestCap}</Tag></Space>
   <Typography.Paragraph>模型只列变化格与被吃原目标；程序仅应用实际声明，不补落子、提子或纠错。两个已暴露开发母题，各模型两次；错误如实计分，缺测未测，不能认证内部机制、总体棋力或原十配对目标。</Typography.Paragraph>
   <Table size="small" pagination={false} rowKey="conditionId" scroll={{x:800}} dataSource={data.measurements?.results??[]} columns={[
    {title:'母题',dataIndex:'motherId'},{title:'模型',dataIndex:'model'},
    ...([['patchValid','变化格有效'],['afterExact','还原棋盘'],['targetSetExact','被吃原目标'],['targetSetConsistentWithAfter','答案自洽'],['formatCompliant','辅助格式']] as const).map(([k,title])=>({title,key:k,render:(_:unknown,r:any)=>label(r.axes[k])})),
    {title:'秒',dataIndex:'elapsedMs',render:(v:number)=>(v/1000).toFixed(1)}
   ]}/>
   <Typography.Text type="secondary">批准的4次后即停；无自动错误重试、补提交、购买或付费回退。旧原棋盘输出成绩保持；供应商用量与估计分列，历史未知用量、余额与实际账单未知保留。</Typography.Text>
  </Space>}
 </Card>;
}
