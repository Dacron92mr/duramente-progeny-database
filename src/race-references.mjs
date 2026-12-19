import { escapeHtml as h } from './format.mjs';
import { icon } from './icons.mjs';

// Race-specific evidence. Never expand a shared prefix or infer a result from the horse's name.
const references = {
  '202136122110': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=11&k_raceDate=2021%2F12%2F21&k_raceNo=10', name: 'みちたん2022年もよろしく賞（C1一組）' },
  '202246122001': { source: '楽天競馬', url: 'https://keiba.rakuten.co.jp/race_card/list/RACEID/202212202218170101', name: 'いちぱーせんと優勝祈願（C2十三）' },
  '202246122008': { source: '楽天競馬', url: 'https://keiba.rakuten.co.jp/race_card/list/RACEID/202212202200000008', name: '楽天競馬で50名様に現金1万円が当たる！賞（B1）' },
  '202246122301': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=22&k_raceDate=2022%2F12%2F23&k_raceNo=1', name: 'いちぱーせんと優勝祈願（C2十三）' },
  '202246122308': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=22&k_raceDate=2022%2F12%2F23&k_raceNo=8', name: '楽天競馬で50名様に現金1万円が当たる！賞（B1六）' },
  '202255091806': { source: 'SPAIA', url: 'https://spaia-keiba.com/nar/race/odds?date=20220918&place=32&race_number=6', name: '佐賀競馬移転開設50周年うまてなし賞（C1）' },
  '2022C8100204': { source: 'Racing Post', url: 'https://www.racingpost.com/results/211/longchamp/2022-10-02/812831' },
  '202346111908': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceList?k_babaCode=22&k_raceDate=2023%2F11%2F19&k_raceNo=8', name: 'K1杯くまの心社長お誕生日（B2二特別編成）' },
  '202347081506': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceList?k_babaCode=23&k_raceDate=2023%2F08%2F15', name: '祝結婚！笹松しいたけカップ（C12）' },
  '2023J0032505': { source: 'Racing Post', url: 'https://www.racingpost.com/results/1231/meydan/2023-03-25/836211' },
  '202435080412': { source: 'SPAIA', url: 'https://spaia-keiba.com/nar/race/table?date=20240804&place=10&race_number=12', name: 'M&Kジョッキーズカップ第2戦（C1）' },
  '202435081207': { source: '楽天競馬', url: 'https://keiba.rakuten.co.jp/race_card/list/RACEID/202408121000000007', name: '楽天競馬×楽天モバイル賞（B1）' },
  '2024AH082104': { source: 'JRA', url: 'https://www.jra.go.jp/keiba/overseas/race/2024ins/kaiko.html' },
  '2024H1042807': { source: 'JRA', url: 'https://www.jra.go.jp/keiba/overseas/race/2024hkch/cm/kaiko.html' },
  '2024H1120805': { source: 'Racing Post', url: 'https://www.racingpost.com/results/416/sha-tin/2024-12-08/883693' },
  '2024H1120808': { source: 'Racing Post', url: 'https://www.racingpost.com/results/416/sha-tin/2024-12-08/883696' },
  '2024J0033008': { source: 'JRA', url: 'https://www.jra.go.jp/JRADB/accessSS.html?CNAME=pk01sde011012024010108%2F53' },
  '2024J0033009': { source: 'JRA', url: 'https://www.jra.go.jp/JRADB/accessSS.html?CNAME=pk01sde011012024010109%2FE7' },
  '202545091112': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=21&k_raceDate=2025%2F09%2F11&k_raceNo=12', name: 'グリーンチャンネル開局30周年記念（C2五 六）' },
  '202545121912': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=21&k_raceDate=2025%2F12%2F19&k_raceNo=12', name: '47thホワイトクリスマス賞（C1C2）' },
  '2025C4a00605': { source: 'Racing Post', url: 'https://www.racingpost.com/results/206/deauville/2025-08-16/901851' },
  '2025C8020105': { source: 'Racing Post', url: 'https://www.racingpost.com/results/211/longchamp/2025-10-05/895807' },
  '2025H1010105': { source: 'Racing Post', url: 'https://www.racingpost.com/results/416/sha-tin/2025-04-27/894273' },
  '2025H1010108': { source: 'Racing Post', url: 'https://www.racingpost.com/results/416/sha-tin/2025-04-27/894276' },
  '2025J0010107': { source: 'JRA', url: 'https://www.jra.go.jp/JRADB/accessSS.html?CNAME=pk01sde011012025010107%2FAE' },
  '2025J0010108': { source: 'Racing Post', url: 'https://www.racingpost.com/results/1231/meydan/2025-04-05/892070', name: 'ドバイシーマクラシック(GI)' },
  '2025K0a00208': { source: 'JRA', url: 'https://www.jra.go.jp/news/202509/090707.html' },
  '202630110305': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/CompeteTable?k_babaCode=36&k_raceDate=2026%2F11%2F03&k_raceNo=5', name: '北の誇りを解き放て。特別（C3-2 C4-1）' },
  '202630110306': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=36&k_raceDate=2026%2F11%2F03&k_raceNo=6', name: '挑戦する想いを解き放て。特別（C3-2 C4-1）' },
  '202630110311': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=36&k_raceDate=2026%2F11%2F03&k_raceNo=11', name: '北の未来を解き放て。特別（A4-2～B2）' },
  '202636121402': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=11&k_raceDate=2026%2F12%2F14&k_raceNo=2', name: 'オッズPARK最短3分で登録賞（C2十二）' },
  '202636121404': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=11&k_raceDate=2026%2F12%2F14&k_raceNo=4', name: '走れ！オッズPARK賞（C2十組）' },
  '202642112612': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=18&k_raceDate=2026%2F11%2F26&k_raceNo=12', name: '群馬県畜産協会長賞特別（B2B3）' },
  '202644102805': { source: 'NAR', url: 'https://sp.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=20&k_raceDate=2026%2F10%2F28&k_raceNo=5', name: 'アニメで夢を！中野応援賞（C2七 八）' },
  '202645111112': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=21&k_raceDate=2026%2F11%2F11&k_raceNo=12', name: '2026川崎ジョッキーズカップ第5戦（C2）' },
  '202645121510': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=21&k_raceDate=2026%2F12%2F15&k_raceNo=10', name: 'RUNNING HOMETOWN はだの賞（B3）' },
  '202645121812': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=21&k_raceDate=2026%2F12%2F18&k_raceNo=12', name: '48thホワイトクリスマス賞（C1C2）' },
  '202646072805': { source: '楽天競馬', url: 'https://keiba.rakuten.co.jp/race_performance/list/RACEID/202607282219020305', name: 'だいきち不動産設立記念レース（C1三）' },
  '202646101906': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=22&k_raceDate=2026%2F10%2F19&k_raceNo=6', name: '直矢くんと虹ちゃんの結婚式記念（C1八）' },
  '202646110301': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=22&k_raceDate=2026%2F11%2F03&k_raceNo=1', name: '能登復興JBC2026金沢・門別開幕特別（C1C2）' },
  '202646110311': { source: 'NAR', url: 'https://sp.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=22&k_raceDate=2026%2F11%2F03&k_raceNo=11', name: '世界農業遺産「能登の里山里海」賞（B2三特別編成）' },
  '202646111509': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=22&k_raceDate=2026%2F11%2F15&k_raceNo=9', name: 'スマホで投票！楽天競馬特別（C1一）' },
  '202647121802': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=23&k_raceDate=2026%2F12%2F18&k_raceNo=2', name: 'マリステラさんいつもありがとう（C5）' },
  '202648032707': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb_IPAT/TodayRaceInfo/RaceMarkTable_ipat?k_babaCode=24&k_raceDate=2026%2F03%2F27&k_raceNo=7', name: '～高松宮記念～熱い感動を中京で特別（C1b）' },
  '202648102806': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_babaCode=24&k_raceDate=2026%2F10%2F28&k_raceNo=6', name: 'YJSトライアルラウンド名古屋 第1戦（B特別）' },
  '202650111910': { source: 'NAR', url: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_babaCode=27&k_raceDate=2026%2F11%2F19&k_raceNo=10', name: '神河町カーミン特別（C1）' },
  '2026A0010105': { source: 'Racing Post', url: 'https://www.racingpost.com/results/2/ascot/2026-07-25/921399' },
  '2026A0a00603': { source: 'Racing Post', url: 'https://www.racingpost.com/results/2/ascot/2026-06-20/917814' },
  '2026F5010109': { source: 'Racing Post', url: 'https://www.racingpost.com/results/301/keeneland/2026-10-31/929650' },
  '2026H1010109': { source: 'JRA', url: 'https://www.jra.go.jp/keiba/overseas/race/2026hkch/qe2/kaiko.html' },
  '2026H1020108': { source: 'Racing Post', url: 'https://www.racingpost.com/results/416/sha-tin/2026-12-13/935408' },
  '2026J0010105': { source: 'Racing Post', url: 'https://www.racingpost.com/results/1231/meydan/2026-03-28/916047', name: 'アルクオーツスプリント(GI)' },
  '2026P0010107': { source: 'JRA', url: 'https://www.jra.go.jp/news/202602/021504.html' },
};

export function formatMeeting(value) {
  return String(value || '').replace(/^(\d+)([^\d]+)(\d+)$/u, '$2 $1回$3日');
}

export function raceReference(row) {
  const key = row.race_id || (row.race_url || row.source_url || '').match(/\/race\/([a-z0-9]+)\/?/i)?.[1];
  return Object.hasOwn(references, key) ? references[key] : null;
}

export function raceName(row) {
  return raceReference(row)?.name || row.race_name;
}

export function referenceLink(row, className = 'race-reference') {
  const ref = raceReference(row);
  return ref ? `<a class="${h(className)}" data-link-purpose="source" href="${h(ref.url)}" target="_blank" rel="noopener noreferrer">${ref.source} ${icon('external')}</a>` : '';
}
