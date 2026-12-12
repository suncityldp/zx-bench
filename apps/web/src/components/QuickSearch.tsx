import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from 'antd';
import { ArrowRightOutlined, BlockOutlined, HistoryOutlined, SearchOutlined } from '@ant-design/icons';
import { useLanguage } from '../i18n';

interface Page {
  key: string;
  label: string;
  group: string[];
  icon: ReactNode;
}

export default function QuickSearch({ pages }: { pages: Page[] }) {
  const { lang, t } = useLanguage();
  const zh = lang === 'zh';
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const prompt = zh ? '搜索页面、模型或评测' : 'Find pages, models or runs';
  const term = query.trim();
  const options = [
    { key: '/eval/create?addModel=1', label: t('model.add'), group: zh ? '快捷操作' : 'Action', icon: <BlockOutlined /> },
    ...pages.map(page => ({ ...page, group: page.group[zh ? 0 : 1], label: t(page.label) })),
  ].filter(item => (item.label + ' ' + item.group + ' ' + item.key).toLowerCase().includes(term.toLowerCase()));
  if (term) options.push({
    key: '/eval/history?q=' + encodeURIComponent(term),
    label: zh ? '查找“' + term + '”相关评测' : 'Find runs matching “' + term + '”',
    group: t('menu.history'),
    icon: <HistoryOutlined />,
  });
  const selected = Math.min(index, options.length - 1);

  function show() {
    setQuery('');
    setIndex(0);
    setOpen(true);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.key.toLowerCase() !== 'k' ||
        !(event.ctrlKey || event.metaKey) || document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      show();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function go(key: string) {
    setOpen(false);
    navigate(key);
  }

  return <>
    <button className="quick-trigger" type="button" aria-label={prompt} aria-haspopup="dialog"
      aria-keyshortcuts="Control+k Meta+k" onClick={show}>
      <SearchOutlined /><span>{zh ? '快速搜索' : 'Quick search'}</span>
      <kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
    </button>
    <Modal open={open} footer={null} closable={false} width={540} className="quick-search"
      aria-label={prompt} onCancel={() => setOpen(false)} afterOpenChange={visible => {
        if (visible) {
          input.current?.focus();
          document.getElementById('quick-options')?.scrollTo(0, 0);
        }
      }}>
      <div className="quick-input">
        <SearchOutlined />
        <input ref={input} type="text" role="combobox" aria-label={prompt} autoComplete="off"
          aria-controls="quick-options" aria-expanded="true" aria-activedescendant={'quick-' + selected}
          placeholder={prompt} value={query} onChange={event => {
            setQuery(event.target.value);
            setIndex(0);
            document.getElementById('quick-options')?.scrollTo(0, 0);
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') go(options[selected].key);
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            const next = (selected + delta + options.length) % options.length;
            setIndex(next);
            document.getElementById('quick-' + next)?.scrollIntoView({ block: 'nearest' });
          }} />
        <button type="button" aria-label={zh ? '关闭搜索' : 'Close search'} onClick={() => setOpen(false)}>Esc</button>
      </div>
      <div id="quick-options" role="listbox" aria-label={prompt}>
        {options.map((option, i) => <div role="option" id={'quick-' + i} key={option.key}
          aria-selected={selected === i} onPointerMove={() => setIndex(i)} onClick={() => go(option.key)}>
          {option.icon}<span>{option.label}</span><small>{option.group}</small><ArrowRightOutlined />
        </div>)}
      </div>
    </Modal>
  </>;
}
