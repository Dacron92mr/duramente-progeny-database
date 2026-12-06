const japanClock = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function dateText(day) {
  if (!day) return '日期待考';
  const [year, month, date] = day.split('-');
  return year + '年' + (month ? Number(month) + '月' : '') + (date ? Number(date) + '日' : '');
}

export function syncTime(value) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { day: value, label: dateText(value) };
  const instant = new Date(String(value).replace(/(\.\d{3})\d+/, '$1'));
  if (Number.isNaN(instant.getTime())) return null;
  const parts = Object.fromEntries(japanClock.formatToParts(instant).map(p => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  return { day, label: `${dateText(day)} ${parts.hour}:${parts.minute} JST` };
}

export function xPost(value) {
  if (/[\s\\]/.test(String(value))) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i.test(url.hostname)) return null;
  const match = url.pathname.match(/^\/(\w{1,15}|i\/web)\/status\/([1-9]\d{0,18})(?:\/(?:photo|video)\/[1-4])?\/?$/);
  if (!match) return null;
  if (/^(home|intent|search|explore|settings|messages)$/i.test(match[1])) return null;
  const handle = match[1] === 'i/web' || match[1] === 'i' ? '' : match[1];
  return { handle, href: `https://x.com/${handle || 'i/web'}/status/${match[2]}` };
}

export function sourceCredit(label, post) {
  const handle = post?.handle;
  if (handle && !String(label || '').toLowerCase().includes('@' + handle.toLowerCase())) {
    return [label, '@' + handle].filter(Boolean).join(' · ');
  }
  return label || '';
}
