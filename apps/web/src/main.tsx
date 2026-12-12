import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import App from './App';
import { ThemeProvider, useTheme } from './theme';
import { LanguageProvider, useLanguage } from './i18n';
import './global.css';
import './workspace.css';
import './navigation.css';

const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

function subscribeToMotion(listener: () => void) {
  motionPreference.addEventListener('change', listener);
  return () => motionPreference.removeEventListener('change', listener);
}

function ThemedApp() {
  const reduceMotion = React.useSyncExternalStore(subscribeToMotion, () => motionPreference.matches);
  const { mode } = useTheme();
  const dark = mode === 'dark';
  const colors = dark ? {
    paper: '#10121c', surface: '#1a1e2d', quiet: '#232639', line: '#343951',
    ink: '#eff0fc', muted: '#b6bed9', placeholder: '#a3acca', accent: '#b3acff',
    accentHover: '#cbc6ff', onAccent: '#171531', focus: '#b3acff44',
  } : {
    paper: '#f6f7fb', surface: '#ffffff', quiet: '#f6f7fc', line: '#dce0ec',
    ink: '#181c30', muted: '#535b74', placeholder: '#707994', accent: '#5549d9',
    accentHover: '#4438c7', onAccent: '#ffffff', focus: '#5549d928',
  };
  const { lang } = useLanguage();

  return (
    <ConfigProvider
      locale={lang === 'en' ? enUS : zhCN}
      theme={{
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          fontFamily: '"Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif',
          fontSize: 14,
          colorPrimary: colors.accent,
          colorLink: colors.accent,
          colorLinkHover: colors.accentHover,
          colorTextLightSolid: colors.onAccent,
          colorText: colors.ink,
          colorTextSecondary: colors.muted,
          colorTextTertiary: colors.muted,
          colorTextPlaceholder: colors.placeholder,
          colorTextDisabled: colors.muted,
          colorBgBase: colors.paper,
          colorBgLayout: colors.paper,
          colorBgContainer: colors.surface,
          colorBgContainerDisabled: colors.quiet,
          colorBgElevated: colors.surface,
          colorBorder: colors.line,
          colorBorderSecondary: colors.line,
          borderRadius: 8,
          controlHeight: 38,
          controlHeightLG: 44,
          motion: !reduceMotion,
          motionDurationFast: '0.12s',
          motionDurationMid: '0.18s',
          motionDurationSlow: '0.24s',
          wireframe: false,
        },
        components: {
          Tooltip: { colorBgSpotlight: '#292b45', colorTextLightSolid: '#fff' },
          Button: { fontWeight: 650, primaryShadow: 'none', defaultShadow: 'none', paddingInline: 15 },
          Card: { headerHeight: 52, headerFontSize: 15 },
          Tabs: { titleFontSize: 14, horizontalItemGutter: 24, inkBarColor: colors.accent },
          Table: {
            headerBg: colors.quiet,
            headerColor: colors.muted,
            rowHoverBg: colors.quiet,
            borderColor: colors.line,
            cellPaddingBlock: 12,
            cellPaddingInline: 14,
          },
          Input: { activeShadow: `0 0 0 2px ${colors.focus}` },
          Alert: { defaultPadding: '12px 14px', withDescriptionPadding: '12px 14px' },
        },
      }}
    >
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ConfigProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <LanguageProvider>
        <ThemedApp />
      </LanguageProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
