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
    paper: '#152122', surface: '#1d3030', quiet: '#233937', line: '#3b524b',
    ink: '#edf1eb', muted: '#b7cbc1', placeholder: '#9eb5a9', accent: '#a1dcc7',
    accentHover: '#b9e7d5', onAccent: '#142522', focus: '#a1dcc744',
  } : {
    paper: '#f5f4ef', surface: '#faf9f4', quiet: '#ecf0e8', line: '#d4d9d0',
    ink: '#172728', muted: '#52645d', placeholder: '#61756c', accent: '#00675f',
    accentHover: '#004c46', onAccent: '#ffffff', focus: '#00675f28',
  };
  const { lang } = useLanguage();

  return (
    <ConfigProvider
      locale={lang === 'en' ? enUS : zhCN}
      theme={{
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          fontFamily: '"Inter", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif',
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
          borderRadius: 6,
          controlHeight: 36,
          controlHeightLG: 44,
          motion: !reduceMotion,
          motionDurationFast: '0.12s',
          motionDurationMid: '0.18s',
          motionDurationSlow: '0.24s',
          wireframe: false,
        },
        components: {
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
