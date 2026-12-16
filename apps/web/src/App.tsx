import { Routes, Route, Navigate, Link } from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Alert, Drawer, Skeleton, Tooltip } from 'antd';
import {
  DashboardOutlined,
  MenuOutlined,
  PlayCircleOutlined,
  HistoryOutlined,
  AppstoreOutlined, DatabaseOutlined, AuditOutlined, DeploymentUnitOutlined,
  SettingOutlined,
  BarChartOutlined,
  MonitorOutlined,
  MoonOutlined, SunOutlined, MenuUnfoldOutlined, MenuFoldOutlined, RightOutlined,
  TrophyOutlined,
  FileSearchOutlined,
  DollarOutlined,
} from '@ant-design/icons';
import { useLocation } from 'react-router-dom';
import QuickSearch from './components/QuickSearch';
import { useTheme } from './theme';
import { useLanguage } from './i18n';
import MonitorHome from './pages/MonitorHome';
import PageIntro from './components/PageIntro';
const preload: Record<string, () => Promise<unknown>> = {};
const Dashboard = lazy(() => import('./pages/Dashboard'));
const EvalCreate = lazy(preload['/eval/create'] = () => import('./pages/EvalCreate'));
const EvalHistory = lazy(preload['/eval/history'] = () => import('./pages/EvalHistory'));
const EvalDetail = lazy(() => import('./pages/EvalDetail'));
const ReviewedTreeRun = lazy(() => import('./pages/ReviewedTreeRun'));
const EvalLive = lazy(preload['/eval/live'] = () => import('./pages/EvalLive'));
const EvalBatchLive = lazy(() => import('./pages/EvalBatchLive'));
const Scenarios = lazy(preload['/scenarios'] = () => import('./pages/Scenarios'));
const Calibration = lazy(preload['/calibration'] = () => import('./pages/Calibration'));
const ModelConfig = lazy(preload['/settings'] = () => import('./pages/ModelConfig'));
const ModelCompare = lazy(preload['/compare'] = () => import('./pages/CompareModels'));
const Report = lazy(() => import('./pages/Report'));
const ReportList = lazy(preload['/reports'] = () => import('./pages/ReportList'));
const Leaderboard = lazy(preload['/leaderboard'] = () => import('./pages/Leaderboard'));
const ModelValue = lazy(preload['/value'] = () => import('./pages/ModelValue'));
const GoExperiments=lazy(()=>import('./pages/GoExperiments'));
const GoSix60 = lazy(preload['/go'] = ()=>import('./pages/GoSix60'));
const Office = lazy(preload['/office'] = ()=>import('./pages/Office'));

const navigation = [
  { title: ['工作台', 'Workspace'], items: [
    { key: '/', icon: <DashboardOutlined />, label: 'menu.dashboard' },
  ] },
  { title: ['评测运行', 'Runs'], items: [
    { key: '/eval/create', icon: <PlayCircleOutlined />, label: 'menu.create' },
    { key: '/eval/live', icon: <MonitorOutlined />, label: 'menu.live' },
    { key: '/eval/history', icon: <HistoryOutlined />, label: 'menu.history' },
  ] },
  { title: ['结果分析', 'Analysis'], items: [
    { key: '/reports', icon: <FileSearchOutlined />, label: 'menu.reports' },
    { key: '/compare', icon: <BarChartOutlined />, label: 'menu.compare' },
    { key: '/leaderboard', icon: <TrophyOutlined />, label: 'menu.leaderboard' },
    { key: '/value', icon: <DollarOutlined />, label: 'menu.value' },
  ] },
  { title: ['题库与复核', 'Question bank & review'], items: [
    { key: '/scenarios', icon: <DatabaseOutlined />, label: 'menu.scenarios' },
    { key: '/calibration', icon: <AuditOutlined />, label: 'menu.calibration' },
  ] },
  { title: ['专项评测', 'Specialized suites'], items: [
    { key: '/office', icon: <AppstoreOutlined />, label: 'menu.office' },
    { key: '/go', icon: <DeploymentUnitOutlined />, label: 'menu.go' },
  ] },
  { title: ['设置', 'Settings'], items: [
    { key: '/settings', icon: <SettingOutlined />, label: 'menu.settings' },
  ] },
];

const pages = navigation.flatMap(group => group.items.map(item => ({ ...item, group: group.title })));

export default function App() {
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('zxbench-compact-nav') === '1');
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { window.scrollTo(0, 0); }, [location.pathname]);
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
    if (location.pathname.startsWith('/go/')) return '/go';
    if (location.pathname.startsWith('/report/')) return '/reports';
    if (location.pathname.startsWith('/eval/') && location.pathname !== '/eval/create' && location.pathname !== '/eval/history' && location.pathname !== '/eval/live') return '/eval/history';
    return location.pathname;
  };

  const selectedKey = getSelectedKey();
  const currentPage = pages.find(page => page.key === selectedKey);
  const currentTitle = t(currentPage?.label || 'common.appName');
  const zh = lang === 'zh';
  const toggleTitle = collapsed ? (zh ? '展开侧栏' : 'Expand sidebar') : (zh ? '收起侧栏' : 'Collapse sidebar');
  const themeTitle = mode === 'dark' ? (zh ? '切换至浅色' : 'Use light theme') : (zh ? '切换至深色' : 'Use dark theme');
  useEffect(() => { document.title = currentTitle + ' · ZXBench'; }, [currentTitle]);

  const isMonitor = selectedKey === '/eval/live';
  const brand = <Link aria-label="ZXBench" className="workspace-brand" to="/" onClick={() => setMenuOpen(false)}>
    <span className="workspace-mark" aria-hidden="true"><i /><i /><i /></span><span className="brand-name">ZXBench</span>
  </Link>;
  const menu = <nav className="workspace-navigation" aria-label={lang === 'zh' ? '主导航' : 'Main navigation'}>
    {navigation.map(group => <div className="navigation-group" key={group.title[1]}>
      <p>{group.title[lang === 'zh' ? 0 : 1]}</p>
      {group.items.map(item => <Link key={item.key} to={item.key} onPointerEnter={() => void preload[item.key]?.()} onFocus={() => void preload[item.key]?.()} title={t(item.label)} aria-label={t(item.label)}
        className="workspace-link" aria-current={selectedKey === item.key ? 'page' : undefined}
        onClick={() => setMenuOpen(false)}>
        <span className="workspace-nav-icon" aria-hidden="true">{item.icon}</span><span>{t(item.label)}</span>
      </Link>)}
    </div>)}
  </nav>;

  return (
    <div className={`swiss-layout zx-workspace${collapsed ? ' nav-compact' : ''}`}>
      <a className="workspace-skip" href="#workspace-content">{lang === 'zh' ? '跳至主要内容' : 'Skip to main content'}</a>
      <aside className="swiss-sider">{brand}{menu}</aside>
      <Drawer open={menuOpen} onClose={() => setMenuOpen(false)} placement="left"
        rootClassName="workspace-drawer" title={brand} width={285} styles={{ body: { padding: 0 } }}>
        {menu}
      </Drawer>
      <div className="swiss-main">
        <header className="swiss-header">
          <div className="swiss-header-title">
            <button className="workspace-menu-button" type="button" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
              <MenuOutlined /> {lang === 'zh' ? '菜单' : 'Menu'}
            </button>
            <button type="button" className="sidebar-toggle" aria-label={toggleTitle} title={toggleTitle}
              aria-expanded={!collapsed} onClick={() => {
                localStorage.setItem('zxbench-compact-nav', collapsed ? '0' : '1');
                setCollapsed(!collapsed);
              }}>
              {collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            </button>
            {currentPage && <span className="workspace-crumb">{currentPage.group[zh ? 0 : 1]} <RightOutlined /></span>}
            <span className="workspace-title">{currentTitle}</span>
          </div>
          <div className="swiss-header-actions">
            <QuickSearch pages={pages} />
            <Tooltip title={lang === 'zh' ? 'Switch to English' : '切换为中文'}>
              <button className="theme-toggle language-toggle" onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}>
                {lang === 'zh' ? 'EN' : '中'}
              </button>
            </Tooltip>
            <Tooltip title={themeTitle}>
              <button className="theme-toggle" aria-pressed={mode === 'dark'} aria-label={lang === 'zh' ? '深色主题' : 'Dark theme'} onClick={toggle}>
                {mode === 'dark' ? <SunOutlined /> : <MoonOutlined />}
              </button>
            </Tooltip>
          </div>
        </header>

        <main id="workspace-content" tabIndex={-1} className={`swiss-content${isMonitor ? ' workspace-monitor' : ''}`}>
          <Suspense fallback={<Skeleton active paragraph={{ rows: 5 }} />}>
          <div className="route-scene" key={location.pathname}>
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
            <Route path="/go" element={<Suspense fallback={<div>加载围棋评测…</div>}><GoSix60 experimentsAvailable={features?.go} /></Suspense>} />
            <Route path="/go/experiments" element={features?.go
              ? <Suspense fallback={<Skeleton active />}><GoExperiments /></Suspense>
              : features && <><PageIntro title={lang === 'zh' ? '围棋实验工作台' : 'Go experiment workspace'} actions={<Link className="workspace-action" to="/go">{lang === 'zh' ? '返回围棋六维评测' : 'Back to six-axis assessment'}</Link>} />
                {missing(lang === 'zh' ? '围棋实验' : 'Go experiment')}</>} />
            <Route path="/compare" element={<ModelCompare />} />
            <Route path="/value" element={<ModelValue />} />
            <Route path="/settings" element={<ModelConfig />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
          </div>
          </Suspense>
        </main>
      </div>
    </div>
  );
}
