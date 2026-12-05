import { applyShellTheme, bindSidebar, renderLibraryShell, syncSidebarButton } from './library-shell.mjs';
import { mountCommandPalette } from './command-palette.mjs';
import { readPreference } from './preferences.mjs';
import { mountRecentUpdates, mountSyncFootnote, mountUpdateHistory } from './updates.mjs';

renderLibraryShell('updates');
bindSidebar();
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !document.body.classList.contains('nav-open') || document.querySelector(':popover-open')) return;
  document.body.classList.remove('nav-open');
  syncSidebarButton();
  document.querySelector('#sidebarToggle').focus();
});
const theme = document.querySelector('#themeMode');
applyShellTheme(readPreference('duramente-theme', 'system'), false);
theme.addEventListener('change', () => applyShellTheme(theme.value));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (theme.value === 'system') applyShellTheme('system', false);
});

async function fetchData(name) {
  const response = await fetch(`./data/${name}`, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

let horses;
const openCommand = mountCommandPalette({
  getHorses: async () => horses ||= await fetchData('horses.json'),
  select(command) {
    if (command.url) { location.assign(command.url); return; }
    const query = new URLSearchParams(command.filters || (command.horse ? { horse: command.horse } : { view: command.view }));
    location.assign(`./?${query}`);
  },
});
document.querySelector('#archiveCommand').addEventListener('click', openCommand);
window.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault(); openCommand();
  }
});

mountRecentUpdates(document.querySelector('#sidebarUpdates'), fetchData);
mountSyncFootnote(document.querySelector('#syncFootnote'), fetchData);
const host = document.querySelector('#updates');
async function load() {
  try { mountUpdateHistory(host, await fetchData('updates.json')); }
  catch {
    host.innerHTML = '<p role="alert">暂时无法读取动态。<button type="button">重试</button></p>';
    host.querySelector('button').onclick = load;
  }
}
load();
