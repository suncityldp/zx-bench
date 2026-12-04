import {useEffect,useState} from 'react';
import {Alert,Button,Card,Space,Table,Tag,Typography} from 'antd';
const label=(v:boolean|null)=>v==null?'未测':v?'正确':'错误';
export default function GoTransitionDiagnostic(){
 const [data,setData]=useState<any>(),[error,setError]=useState<string>();
 const load=()=>fetch('/api/go/transition-diagnostic').then(r=>r.json()).then(r=>{if(!r.success)throw Error(r.error);setData(r.data);setError(undefined);}).catch(e=>setError(e.message));
 useEffect(()=>{void load();},[]);
 return <Card title="固定第一手：读盘、提子与目标集合诊断" extra={<Space><Button onClick={load}>刷新</Button><a href="/api/go/transition-diagnostic/export">导出证据</a></Space>}>
  {error?<Alert type="warning" message={error}/>:!data?<Typography.Text>读取核验结果…</Typography.Text>:<Space direction="vertical" style={{width:'100%'}}>
   <Space wrap><Tag>{data.status}</Tag><Tag>已闭合 {data.completed}/{data.plannedRequests}</Tag><Tag>累计请求 {data.cumulativeRequests}/{data.requestCap}</Tag></Space>
   <Typography.Paragraph>两个已暴露开发母题，各模型两次；只执行固定第一手，不作三手搜索。以下定位可观察输出错误，不认证内部思考机制，不建立总体模型排名。辅助格式和四个分量分开记录，缺测保持未测。</Typography.Paragraph>
   <Table size="small" pagination={false} rowKey="conditionId" scroll={{x:800}} dataSource={data.measurements?.results??[]} columns={[
    {title:'母题',dataIndex:'motherId'},{title:'模型',dataIndex:'model'},
    ...([['beforeExact','题面棋盘'],['afterExact','落子后棋盘'],['targetSetExact','被吃原目标'],['targetSetConsistentWithAfter','答案自洽'],['formatCompliant','辅助格式']] as const).map(([k,title])=>({title,key:k,render:(_:unknown,r:any)=>label(r.axes[k])})),
    {title:'秒',dataIndex:'elapsedMs',render:(v:number)=>(v/1000).toFixed(1)}
   ]}/>
   <Typography.Text type="secondary">新请求不超过4；无自动错误重试、补提交或付费回退。余额与实际账单未知；原难题、历史成绩和未闭合用量记录保留。</Typography.Text>
  </Space>}
 </Card>;
}
