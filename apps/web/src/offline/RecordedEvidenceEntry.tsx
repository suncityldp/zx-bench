import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import FamilyAuditPanel from '../components/FamilyAuditPanel';

interface SavedReport {
  id: string;
  label: string;
  scope: string;
  report: unknown;
}

const reports: SavedReport[] = JSON.parse(document.getElementById('saved-reports')!.textContent!);

function RecordedEvidenceEntry() {
  const [selection, setSelection] = useState({ index: 0, revision: 0 });
  const selected = reports[selection.index];
  return <ConfigProvider theme={{ token: { colorPrimary: '#234f83', borderRadius: 8 } }}>
    <header>
      <span className="eyebrow">ZXBench · 已保存的测评证据</span>
      <h1>直接查看分数、真实错误和未知</h1>
      <p>数学题已观察到云／本地的条件与表示错误差异；已测的两项业务来源尚未显示两云的实质差异。</p>
      <p className="scope-note">以下报告会复用同一批轨迹，报告数量不是独立题数。原120题／67母组／119非基础及70%／10%验收尚未通过。</p>
    </header>
    <nav aria-label="选择已保存报告">
      {reports.map((entry, index) => <button key={entry.id} type="button"
        aria-pressed={index === selection.index}
        onClick={() => setSelection(previous => ({ index, revision: previous.revision + 1 }))}>
        {entry.label}
      </button>)}
    </nav>
    <main>
      <section className="selection-context" aria-live="polite">
        <h2>{selected.label}</h2>
        <p>{selected.scope}</p>
      </section>
      <FamilyAuditPanel key={selected.id + ':' + selection.revision}
        initialReport={selected.report} initialFilename={selected.label} />
    </main>
    <footer>私有审阅材料，判定理由可能包含解法；请勿发送给候选模型。此文件不提供模型调用、重评分或发布操作。</footer>
  </ConfigProvider>;
}

createRoot(document.getElementById('root')!).render(<RecordedEvidenceEntry />);
