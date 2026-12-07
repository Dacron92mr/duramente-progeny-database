import { installChoiceControls, syncChoice } from './choice-controls.mjs';
import { defineLibrarySegments } from './segmented-control.mjs';
import { bindNewsSubmission } from './news-submission.mjs';
import { icon } from './icons.mjs';
import { readPreference, savePreference } from './preferences.mjs';

const sections = [
  ['progeny', '产驹列表', 'collection'], ['sire', '种牡马生涯', 'podium'],
  ['pedigree', '血统分析', 'pedigree'], ['production', '生产与繁殖', 'leaf'],
  ['racecourse', '赛马场', 'course'], ['updates', '更新履历', 'book'],
];

function navItem([view, title, symbol], page) {
  const content = `<span class="nav-symbol">${icon(symbol)}</span><span class="nav-label">${title}</span>`;
  const active = page === view ? 'class="active" aria-current="page"' : '';
  if (page !== 'updates' && view !== 'updates') {
    return `<button data-view="${view}" type="button" title="${title}" ${active}>${content}</button>`;
  }
  const href = view === 'updates' ? './updates.html' : `./?view=${view}`;
  return `<a href="${href}" title="${title}" ${active}>${content}</a>`;
}

export function renderLibraryShell(page) {
  defineLibrarySegments();
  bindNewsSubmission();
  const title = page === 'updates' ? '<span id="viewTitle">更新履历</span>' :
    '<span id="viewTitle" role="heading" aria-level="1">产驹列表</span><span class="context-separator" aria-hidden="true">·</span><span id="resultCount" role="status" aria-live="polite">载入中</span>';
  document.querySelector('#libraryShell').outerHTML = `
    <aside class="app-sidebar" id="appSidebar" aria-label="数据库导航">
      <a class="brand" href="./" aria-label="Duramente 数据库首页">
        <span class="brand-mark" aria-hidden="true">D</span>
        <span class="brand-copy"><strong>Duramente</strong><small>ドゥラメンテ · 大鸣大放</small></span>
      </a>
      <p class="sidebar-label">资料库</p>
      <nav class="main-nav" aria-label="主导航">${sections.map(row => navItem(row, page)).join('')}</nav>
      <section id="sidebarUpdates" class="sidebar-updates" aria-label="精选动态"></section>
      <div class="sidebar-footer" id="syncFootnote"></div>
    </aside>
    <header class="workspace-header">
      <button class="icon-button" id="sidebarToggle" type="button" aria-controls="appSidebar" aria-expanded="true" aria-label="折叠导航侧栏" title="导航侧栏">${icon('sidebar')}</button>
      <div class="workspace-title">${title}</div>
      ${page === 'updates' ? `<button id="archiveCommand" class="icon-button" type="button" aria-label="搜索资料库" title="搜索资料库 (⌘ K)" aria-keyshortcuts="Meta+K Control+K">${icon('search')}</button>` : ''}
      <div class="theme-picker"><select id="themeMode" aria-label="外观模式">
        <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
      </select></div>
    </header>`;
  installChoiceControls(document.body);
}

export function syncSidebarButton() {
  const mobile = matchMedia('(max-width:1000px)').matches;
  const expanded = mobile ? document.body.classList.contains('nav-open') : !document.body.classList.contains('sidebar-collapsed');
  const button = document.querySelector('#sidebarToggle');
  button.setAttribute('aria-expanded', String(expanded));
  button.setAttribute('aria-label', expanded ? '折叠导航侧栏' : '展开导航侧栏');
  document.querySelector('#appSidebar').inert = mobile && !expanded;
}

export function bindSidebar(onResize) {
  const mobile = matchMedia('(max-width:1000px)');
  document.body.classList.toggle('sidebar-collapsed', readPreference('duramente-sidebar', '') === 'collapsed');
  syncSidebarButton();
  mobile.addEventListener('change', syncSidebarButton);
  document.querySelector('#sidebarToggle').addEventListener('click', () => {
    if (mobile.matches) document.body.classList.toggle('nav-open');
    else {
      const collapsed = document.body.classList.toggle('sidebar-collapsed');
      savePreference('duramente-sidebar', collapsed ? 'collapsed' : 'expanded');
    }
    syncSidebarButton();
    if (onResize) requestAnimationFrame(onResize);
  });
}

export function applyShellTheme(preference, persist = true) {
  const next = ['system', 'light', 'dark'].includes(preference) ? preference : 'system';
  const resolved = next === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : next;
  document.documentElement.dataset.themePreference = next;
  document.documentElement.dataset.theme = resolved;
  if (persist) savePreference('duramente-theme', next);
  const field = document.querySelector('#themeMode');
  field.value = next;
  syncChoice(field);
  document.querySelector('meta[name="theme-color"]').content = resolved === 'dark' ? '#161618' : '#F5F5F7';
}
