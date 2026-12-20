import { normalizeSearch as normalize, horseSearchRank } from './filtering.mjs';
import { escapeHtml } from './format.mjs';
import { historyNames } from './life-records.mjs';
import { achievementBadge } from './racing-ui.mjs';
import { icon } from './icons.mjs';

const views = [
  ['产驹列表', 'progeny'], ['种牡马生涯', 'sire'], ['血统分析', 'pedigree'],
  ['生产与繁殖', 'production'], ['第二马生', 'second-career'], ['赛马场', 'racecourse'],
];


const courseAliases = {
  '東京':'东京 東京競馬場 Tokyo', '中山':'Nakayama', '京都':'Kyoto', '阪神':'Hanshin',
  '中京':'Chukyo', '札幌':'Sapporo', '函館':'函馆 Hakodate', '小倉':'小仓 Kokura',
  '福島':'福岛 Fukushima', '新潟':'Niigata', '大井':'Ohi Oi', '盛岡':'盛冈 Morioka',
  '浦和':'Urawa', '船橋':'船桥 Funabashi', '川崎':'Kawasaki', '門別':'门别 Monbetsu',
  '金沢':'金泽 Kanazawa', '水沢':'水泽 Mizusawa', '佐賀':'佐贺 Saga', '園田':'园田 Sonoda',
  'Sha Tin':'沙田 香港', 'Seoul':'首尔 首爾', 'Meydan':'迈丹 美丹', 'Ascot':'雅士谷',
  'York':'约克 約克', 'ParisLongchamp':'巴黎隆尚', 'Deauville':'多维尔 多維爾',
  'Keeneland':'基恩兰 堅蘭', 'Flemington':'弗莱明顿 费明顿', 'King Abdulaziz':'利雅得',
};

function catalogueStatus(horse) {
  if (horse.breeding_role === 'Stud Record') return '种牡马';
  if (horse.breeding_role === 'Progeny Record') return '繁殖母马';
  return ({'現役':'现役','抹消':'登记注销','中央抹消':'中央登记注销','地方抹消':'地方登记注销','現役外':'非现役登记'})[horse.status] || '状态待核';
}

export function commandIndex(horses, courses = []) {
  const pages = views.map(([label, view]) => ({ label, kind: '页面', view }));
  pages.push({ label: '更新履历', kind: '页面', url: './updates.html' });
  const years = [...new Set(horses.map(h => h.birth_year).filter(Boolean))].sort();
  const shortcuts = [
    ...pages,
    { label: '现役', kind: '筛选', filters: { quick: 'active' } },
    { label: '重赏冠军', kind: '筛选', filters: { quick: 'graded' } },
    { label: 'G1 冠军', kind: '筛选', filters: { quick: 'g1' } },
    ...years.map(year => ({ label: year + ' 年出生', kind: '筛选', filters: { year } })),
  ];
  const entries = horses.map(h => ({
    label:h.name, detail:[h.hkjc_name_zh,h.name_en].filter(Boolean).join(' · '),
    aliases:h.search_aliases, names:{name:h.name, name_en:h.name_en, hkjc_name_zh:h.hkjc_name_zh, search_aliases:h.search_aliases}, kind:'产驹', horse:h.id, year:h.birth_year, status:catalogueStatus(h),
    grade:['G1','G2','G3'].includes(h.achievement_class) ? h.achievement_class : '',
  }));
  for (const [key,kind] of [['broodmare_sire','母父'],['trainer','练马师'],['breeder','生产牧场']]) {
    const values = new Set(horses.flatMap(h => key==='trainer' ? historyNames(h,key) : [h[key]]).filter(Boolean));
    for (const label of values) entries.push({label,kind,filters:{[key]:label}});
  }
  for (const course of courses) entries.push({label:course,kind:'赛马场',aliases:courseAliases[course],filters:{course}});
  return [...shortcuts,...entries].map(item => ({
    ...item, search:normalize([item.label,item.kind,item.aliases,item.detail].filter(Boolean).join(' ')),
  }));
}

export function commandResults(query, index) {
  const term = normalize(query);
  if (!term) return index.filter(item=>item.view || item.url || item.kind==='筛选');
  const words = term.split(/[\s:：]+/).filter(Boolean);
  const matches = index.filter(item => words.every(word => item.search.includes(word)));
  const score = item => item.names ? horseSearchRank(item.names, term)
    : normalize(item.label) === term ? 0 : normalize(item.label).startsWith(term) ? 2 : 3;
  return matches.map(item => ({item, rank:score(item)})).sort((a,b) => a.rank - b.rank)
    .slice(0,24).map(({item}) => item);
}

function resultMarkup(item,index) {
  const meta = item.horse ? `<small class="command-meta"><span>${escapeHtml(item.year || '出生年未详')}</span><span>${item.status==='现役'?'<i class="active-horse-dot" aria-hidden="true"></i> ':''}${escapeHtml(item.status)}</span>${item.grade?achievementBadge(item.grade):''}</small>` : '';
  return `<div id="command-${index}" data-index="${index}" role="option"><div><strong${item.horse ? ' class="horse-link"' : ''}>${escapeHtml(item.label)}${item.horse ? icon('arrow-right') : ''}</strong>${meta}${item.detail?`<small class="command-alias">${escapeHtml(item.detail)}</small>`:''}</div><span class="command-kind">${item.kind}</span></div>`;
}

export function mountCommandPalette({ getHorses, getCourses, select }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'command-palette';
  dialog.setAttribute('aria-label', '搜索资料库');
  dialog.innerHTML = `<label>${icon('search')}<span class="sr-only">搜索马名、页面或筛选</span><input type="search" placeholder="搜索马名、人物、牧场或赛马场" role="combobox" aria-expanded="true" aria-controls="commandResults" aria-autocomplete="list" autocomplete="off"></label><div id="commandResults" role="listbox" aria-label="搜索结果"></div><footer class="command-keys"><span><kbd>↑↓</kbd> 选择</span><span><kbd>↵</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></footer>`;
  document.body.append(dialog);
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('[role=listbox]');
  let horses = [], courses = [], index = commandIndex([]), results = [], active = 0;
  let horsesLoaded, coursesLoaded;
  let trigger;
  function close() {
    dialog.close();
    if (trigger?.isConnected && trigger !== document.body) trigger.focus({ preventScroll: true });
    else document.querySelector('#commandOpen, #archiveCommand')?.focus({ preventScroll: true });
  }
  function highlight(index) {
    active = index;
    if (!results.length) { input.removeAttribute('aria-activedescendant'); return; }
    for (const [i, node] of [...list.children].entries()) node.setAttribute('aria-selected', String(i === index));
    input.setAttribute('aria-activedescendant', list.children[index].id);
    list.children[index].scrollIntoView({ block: 'nearest' });
  }
  function render() {
    results = commandResults(input.value, index);
    list.innerHTML = results.map(resultMarkup).join('') || '<p role="status">没有找到匹配项</p>';
    highlight(0);
  }
  function choose(index) {
    if (!results[index]) return;
    close();
    select(results[index]);
  }
  dialog.addEventListener('click', e => {
    const option = e.target.closest('[data-index]');
    if (option) choose(Number(option.dataset.index));
    else if (e.target === dialog) close();
  });
  input.addEventListener('input', render);
  dialog.addEventListener('keydown', e => {
    if (!dialog.open) return;
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); choose(active); }
    if (results.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      highlight((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    }
  });
  return async function open() {
    if (dialog.open) return;
    trigger = document.activeElement;
    input.value = '';
    dialog.showModal();
    input.focus();
    render();
    const refresh = () => {
      const previous = results[active];
      index = commandIndex(horses, courses);
      if (dialog.open) {
        render();
        const retained = results.findIndex(r => r.label === previous?.label && r.kind === previous.kind);
        if (retained > 0) highlight(retained);
      }
    };
    horsesLoaded ||= getHorses().then(data => { horses = data; refresh(); }).catch(() => { horsesLoaded = null; });
    coursesLoaded ||= getCourses().then(data => { courses = data; refresh(); }).catch(() => { coursesLoaded = null; });
  };
}
