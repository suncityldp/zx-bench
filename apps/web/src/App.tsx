import { Routes, Route, Navigate, Link } from 'react-router-dom';
import { lazy,Suspense,useEffect,useState } from 'react';
import { Alert, Skeleton, Tooltip } from 'antd';
import {
  DashboardOutlined,
  PlayCircleOutlined,
  HistoryOutlined,
  FileTextOutlined,
  SettingOutlined,
  BarChartOutlined,
  MonitorOutlined,
  BulbOutlined,
  BulbFilled,
  TrophyOutlined,
  FileSearchOutlined,
  DollarOutlined,
} from '@ant-design/icons';
import { useLocation } from 'react-router-dom';
import { useTheme } from './theme';
import { useLanguage } from './i18n';
import MonitorHome from './pages/MonitorHome';
const Dashboard = lazy(() => import('./pages/Dashboard'));
const EvalCreate = lazy(() => import('./pages/EvalCreate'));
const EvalHistory = lazy(() => import('./pages/EvalHistory'));
const EvalDetail = lazy(() => import('./pages/EvalDetail'));
const ReviewedTreeRun = lazy(() => import('./pages/ReviewedTreeRun'));
const EvalLive = lazy(() => import('./pages/EvalLive'));
const EvalBatchLive = lazy(() => import('./pages/EvalBatchLive'));
const Scenarios = lazy(() => import('./pages/Scenarios'));
const Calibration = lazy(() => import('./pages/Calibration'));
const ModelConfig = lazy(() => import('./pages/ModelConfig'));
const ModelCompare = lazy(() => import('./pages/CompareModels'));
const Report = lazy(() => import('./pages/Report'));
const ReportList = lazy(() => import('./pages/ReportList'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
const ModelValue = lazy(() => import('./pages/ModelValue'));
const GoExperiments=lazy(()=>import('./pages/GoExperiments'));
const GoSix60=lazy(()=>import('./pages/GoSix60'));
const Office=lazy(()=>import('./pages/Office'));

const menuItems = [
  { key: '/', icon: <DashboardOutlined />, label: 'menu.dashboard' },
  { key: '/eval/create', icon: <PlayCircleOutlined />, label: 'menu.create' },
  { key: '/eval/live', icon: <MonitorOutlined />, label: 'menu.live' },
  { key: '/eval/history', icon: <HistoryOutlined />, label: 'menu.history' },
  { key: '/reports', icon: <FileSearchOutlined />, label: 'menu.reports' },
  { key: '/leaderboard', icon: <TrophyOutlined />, label: 'menu.leaderboard' },
  { key: '/scenarios', icon: <FileTextOutlined />, label: 'menu.scenarios' },
  { key: '/calibration', icon: <FileSearchOutlined />, label: 'menu.calibration' },
  { key: '/office', icon: <FileTextOutlined />, label: 'menu.office' },
  { key: '/go', icon: <PlayCircleOutlined />, label: 'menu.go' },
  { key: '/compare', icon: <BarChartOutlined />, label: 'menu.compare' },
  { key: '/value', icon: <DollarOutlined />, label: 'menu.value' },
  { key: '/settings', icon: <SettingOutlined />, label: 'menu.settings' },
];

const pageTitles: Record<string, string> = {
  '/': 'menu.dashboard',
  '/eval/create': 'menu.create',
  '/eval/live': 'menu.live',
  '/eval/history': 'menu.history',
  '/reports': 'menu.reports',
  '/leaderboard': 'menu.leaderboard',
  '/scenarios': 'menu.scenarios',
  '/calibration': 'menu.calibration',
  '/office': 'menu.office',
  '/go': 'menu.go',
  '/compare': 'menu.compare',
  '/value': 'menu.value',
  '/settings': 'menu.settings',
};

export default function App() {
  const location = useLocation();
  const { mode, toggle } = useTheme();
  const { t, lang, setLang } = useLanguage();
  const [features,setFeatures]=useState<{office:boolean;go:boolean}|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    fetch('/api/runtime-features',{signal:abort.signal}).then(response=>response.json()).then(response=>{
      setFeatures(response.success?response.data:{office:false,go:false});
    }).catch(error=>{if(error.name!=='AbortError')setFeatures({office:false,go:false});});
    return ()=>abort.abort();
  },[]);
  const missing=(name:string)=><Alert showIcon type="info" message={lang==='zh'
    ? name+'资源尚未安装' : name+' resources are not installed'} />;

  const getSelectedKey = () => {
    if (location.pathname.startsWith('/eval/live')) return '/eval/live';
    if (location.pathname.startsWith('/eval/batch')) return '/eval/live';
    if (location.pathname.startsWith('/report/')) return '/reports';
    if (location.pathname.startsWith('/eval/') && location.pathname !== '/eval/create' && location.pathname !== '/eval/history' && location.pathname !== '/eval/live') return '/eval/history';
    return location.pathname;
  };

  const selectedKey = getSelectedKey();
  const currentTitle = t(pageTitles[selectedKey] || 'common.appName');

  return (
    <div className="swiss-layout">

      {/* ===== Swiss Sidebar ===== */}
      <aside className="swiss-sider">
        <div className="swiss-sider-logo">
          <div className="logo-mark">ZX</div>
          <div className="logo-text">
            智秀大模型评测
          </div>
        </div>
        <nav className="swiss-sider-menu">
          {menuItems.map((item) => (
            <Link
              key={item.key}
              to={item.key}
              className={`swiss-menu-item ${selectedKey === item.key ? 'active' : ''}`}
              aria-current={selectedKey === item.key ? 'page' : undefined}
            >
              {item.icon}
              <span>{t(item.label)}</span>
            </Link>
          ))}
        </nav>
      </aside>

      {/* ===== Main Area ===== */}
      <div className="swiss-main">
        <header className="swiss-header">
          <div className="swiss-header-title">
            <span className="header-accent"></span>
            {currentTitle}
          </div>
          <div className="swiss-header-actions">
            <Tooltip title={lang === 'zh' ? 'Switch to English' : '切换为中文'}>
              <button className="theme-toggle" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')} style={{ marginRight: 8 }}>
                {lang === 'zh' ? 'EN' : '中'}
              </button>
            </Tooltip>
            <Tooltip title={mode === 'dark' ? '切换到亮色' : '切换到暗色'}>
              <button className="theme-toggle" onClick={toggle}>
                {mode === 'dark' ? <BulbFilled /> : <BulbOutlined />}
              </button>
            </Tooltip>
          </div>
        </header>

        <main className="swiss-content">
          <Suspense fallback={<Skeleton active paragraph={{ rows: 5 }} />}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/eval/create" element={<EvalCreate />} />
            <Route path="/eval/development/:id" element={<ReviewedTreeRun />} />
            <Route path="/eval/live" element={<MonitorHome />} />
            <Route path="/eval/live/:id" element={<EvalLive />} />
            <Route path="/eval/batch/:groupName" element={<EvalBatchLive />} />
            <Route path="/eval/history" element={<EvalHistory />} />
            <Route path="/eval/:id" element={<EvalDetail />} />
            <Route path="/report/:id" element={<Report />} />
            <Route path="/reports" element={<ReportList />} />
            <Route path="/leaderboard" element={features?<Leaderboard officeEnabled={features.office} />:null} />
            <Route path="/scenarios" element={<Scenarios />} />
            <Route path="/calibration" element={<Calibration />} />
            <Route path="/office" element={features?.office?<Suspense fallback={<div>正在加载办公评测…</div>}><Office /></Suspense>:features?missing(lang==='zh'?'办公评测':'Office assessment'):null} />
            <Route path="/go" element={<Suspense fallback={<div>加载围棋评测…</div>}><GoSix60 /></Suspense>} />
            <Route path="/go/experiments" element={features?.go?<Suspense fallback={<div>正在加载围棋实验…</div>}><GoExperiments /></Suspense>:features?missing(lang==='zh'?'围棋实验':'Go experiment'):null} />
            <Route path="/compare" element={<ModelCompare />} />
            <Route path="/value" element={<ModelValue />} />
            <Route path="/settings" element={<ModelConfig />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
