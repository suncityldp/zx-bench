import { useEffect, useState } from 'react';
import { Alert, Button, Card, Descriptions, Space, Table, Typography } from 'antd';

import FreeboardResults,{type FreeboardStudy} from './FreeboardResults';
import GoReadingProfile, { type GoReadingStudy } from './GoReadingProfile';

import GoSixProfile, {type SixDimensions} from './GoSixProfile';

type Tactics = {
  model: string;
  measuredMothers: number;
  optimalMoves: number;
  exactValues: number;
  knownValues: number;
  optimalLines: number;
};
const protocols = {
  raw: '直接回答',
  'legal-tool': '推理模式 · 合法着工具',
  'legal-tool-fast': '快速模式 · 合法着工具',
  'legal-tool-fast-verified': '快速模式 · 显示合法着并纠正一次',
  'legal-tool-fast-indexed': '快速模式 · 合法着编号',
  'legal-tool-fast-indexed-final': '快速模式 · 读取末行合法着编号',
};
type Arena = {
  id: string;
  protocol: keyof typeof protocols;
  model: string;
  first: string;
  state: string;
  winner: string | null;
  plies: number;
  recoveredSubmissions: number;
};
type TacticalStudy = { mothers: number; pairedMothers: number };
type Iter17Report = {
  fivePly?: TacticalStudy & { models: Tactics[] };
  tactics: Tactics[];
  games: Arena[];
  ratingQualified: boolean;
} & TacticalStudy;

function TacticalResults({ study, models }: { study: TacticalStudy; models: Tactics[] }) {
  return <>
    <Descriptions size="small" column={2}>
      <Descriptions.Item label="母题">{study.mothers}</Descriptions.Item>
      <Descriptions.Item label="两模型均完成">{study.pairedMothers}</Descriptions.Item>
    </Descriptions>
    <Table size="small" pagination={false} rowKey="model" dataSource={models} scroll={{ x: 540 }} columns={[
      { title: '模型', dataIndex: 'model' },
      { title: '最优落子', render: (_, row) => row.measuredMothers ? row.optimalMoves + ' / ' + row.measuredMothers : '—' },
      { title: '分支预测正确', render: (_, row) => row.knownValues ? row.exactValues + ' / ' + row.knownValues : '—' },
      { title: '最优路线证明', dataIndex: 'optimalLines' },
    ]}/>
  </>;
}

export default function GoIter17Report() {
  const [report, setReport] = useState<Iter17Report>();
  const [unavailable, setUnavailable] = useState(false);
  const [profiles, setProfiles] = useState<GoReadingStudy[]>([]);
  const [free,setFree]=useState<FreeboardStudy[]>([]);
  const [six,setSix]=useState<{model:string;dimensions:SixDimensions}[]>([]);
  useEffect(() => {
    const control = new AbortController();
    fetch('/api/go/iter17', { signal: control.signal }).then(async response => {
      if (response.status === 404) return;
      if (!response.ok) throw Error('report unavailable');
      const result = await response.json();
      if (result.success) { setReport(result.data); setProfiles(result.profiles ?? []); setSix(result.six??[]);setFree(result.freeboard??[]); }
    }).catch(() => {
      if (!control.signal.aborted) setUnavailable(true);
    });
    return () => control.abort();
  }, []);
  if (!report) return unavailable ? <Alert type="warning" message="围棋专项报告暂时无法读取" /> : null;
  return <Card title="围棋专项 · 同题验证" extra={<Button href="/api/go/iter17">原始报告</Button>}>
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      {free.map(f=><FreeboardResults key={f.model} study={f}/>)}
      {six.map(s=><GoSixProfile key={s.model} title={s.model+' · 已有答卷'} dimensions={s.dimensions}/>)}
      {profiles.length > 0 && <GoReadingProfile studies={profiles} />}
      {profiles.length === 0 && <><Typography.Text strong>三手战术</Typography.Text>
      <TacticalResults study={report} models={report.tactics}/></>}
      {profiles.length === 0 && report.fivePly && <>
        <Typography.Text strong>五手战术</Typography.Text>
        <TacticalResults study={report.fivePly} models={report.fivePly.models}/>
      </>}
      <Typography.Text>战术成绩限于题目给定的着法和分支。</Typography.Text>
      {report.games.length > 0 && <Table size="small" pagination={false} rowKey="id"
        dataSource={report.games} scroll={{ x: 730 }} columns={[
          { title: '模型', dataIndex: 'model' }, { title: '模型执子', dataIndex: 'first' },
          { title: '对局方式', render: (_, row) => protocols[row.protocol] },
          { title: '状态', dataIndex: 'state' }, { title: '胜方', render: (_, row) => row.winner ?? '待定' },
          { title: '已落子手数', dataIndex: 'plies' },
          { title: '纠正成功', dataIndex: 'recoveredSubmissions' },
        ]}/>}
      {!report.ratingQualified && <Typography.Text type="secondary">整局对照按实测展示，正式评级待验证对局覆盖和精度。</Typography.Text>}
    </Space>
  </Card>;
}
