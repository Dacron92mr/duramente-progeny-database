import { escapeHtml as html } from './format.mjs';

// Keep the result text local to each view. Only an actual placing gets a podium colour.
export function finishBadge(place, label = place, context = '') {
  const rank = [null, 'first', 'second', 'third'][Number(place)];
  const classes = ['finish', rank, context].filter(Boolean).join(' ');
  return `<span class="${html(classes)}">${html(label)}</span>`;
}

// Only explicit grade codes qualify; Jpn and jumping codes keep their own identity.
export function gradeClass(value) {
  const normalized = String(value || '').normalize('NFKC').toUpperCase();
  const code = { GI: 'G1', GII: 'G2', GIII: 'G3' }[normalized] || normalized;
  if (/^(?:JPN|J\.?G)(?:[123]|I{1,3})$/.test(code)) return 'grade-special';
  if (/^(?:L|LR|LISTED|OP|OPEN|オープン|公开赛|(?:地方)?重[赏賞])$/.test(code)) return 'grade-open';
  return /^G[123]$/.test(code) ? `grade-${code.toLowerCase()}` : 'grade-other';
}
export function affiliationBadge(value) {
  if (!value) return '—';
  const type = value === '美浦' ? 'miho' : value === '栗東' ? 'ritto' : value === '海外' ? 'overseas' : 'local';
  return `<span class="region ${type}" aria-label="所属：${html(value)}">${html(value)}</span>`;
}
// Share the same explicit annotations between inline results and the aligned win column.
const levelPattern = /[（(]((?:Jpn|J[.]?G|G)(?:III|II|I|[123ⅠⅡⅢ])|[123１２３]勝クラス|[123]勝級|OP|Listed|LR?|(?:地方)?重[赏賞]|オープン|1600万下|1000万下|500万下)[）)]/gi;

// Convert the displayed numeral only. Keep the original code in records and filters.
function gradeText(value) {
  return String(value || '').normalize('NFKC')
    .replace(/^(G|J\.?G|JPN)(I{1,3}|[123])$/i, (_, system, number) => {
      const prefix = { G: 'G', JG: 'J.G', JPN: 'Jpn' }[system.replace('.', '').toUpperCase()];
      return prefix + (Number(number) || number.length);
    })
    .replace('勝クラス', '胜级').replace('勝級', '胜级').replace('オープン', '公开赛').replace('重賞', '重赏');
}

export function gradePill(level) {
  const label = gradeText(level);
  return `<span class="grade-pill ${gradeClass(level)}" title="本场比赛的赛事等级">${html(label)}</span>`;
}

export function raceLabel(value) {
  return html(String(value || '—')).replace(levelPattern, (_, level) => ' ' + gradePill(level));
}

export function achievementBadge(value, label = value) {
  return `<span class="achievement grade-pill ${gradeClass(value)}" title="最高成就：数据库原分类；具体赛事体系见比赛记录">${html(gradeText(label) || '—')}</span>`;
}

// Exact summary annotations reconciled to their winning race records.
const majorWinAnnotations = new Map([
  ["23'佐賀記念(G3)", "23'佐賀記念(JpnIII)"], // NAR 202355020909
  ["22'JBCレディスクラシック(G1)", "22'JBCレディスクラシック(JpnI)"], // NAR 202235110310
]);
const horseWinAnnotations = new Map([
  ["8:JBCレディスクラシック", "JBCレディスクラシック(JpnI)"], // NAR 202311034409
  ["10:25'小倉日経賞()", "25'小倉日経賞(OP)"], // JRA 202510010611
]);

export function majorWinLabel(value, horse = {}, { leadingGrade = false, grade = horse.major_win_grade ?? horse.major_win_evidence?.grade } = {}) {
  const annotated = horseWinAnnotations.get(`${horse.id}:${value}`) || majorWinAnnotations.get(value) || value;
  const verified = value === horse.major_win ? grade : null;
  if (!leadingGrade && !verified) return raceLabel(annotated);
  const text = String(annotated || '—').replace(/[（(]\s*[）)]/g, '');
  const [level] = text.matchAll(levelPattern);
  const badgeGrade = verified || level?.[1];
  let name = level ? text.replace(level[0], '').trim() : text;
  if (verified) name = name.replace(/[（(]G[）)]$/i, '').trim();
  const badge = badgeGrade ? gradePill(badgeGrade) : '';
  if (!leadingGrade) return `${html(name)} ${badge}`;
  return `<span class="win-grade" data-grade="${html(badgeGrade || '')}">${badge}</span><span class="win-name${name.length > 17 ? ' long-win' : ''}">${html(name)}</span>`;
}
