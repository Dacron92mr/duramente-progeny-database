"""Match dated international results by dam + sibling, never by a race prefix alone."""
import json
import re
import unicodedata
from datetime import datetime
from urllib.parse import urlsplit

from analytics_core import canonical_racecourse

# Only sourced flat Group/Grade results are recognised automatically at these
# Part I venues. Individual races elsewhere and all foreign Listed races require
# a dated catalogue entry. A country or a domestic OP label is not a designation.
PART_I = {
    'Meydan', 'Sha Tin', 'Keeneland', 'York', 'Ascot', 'ParisLongchamp',
    'Deauville', 'Flemington', 'Bendigo', 'Cranbourne', 'Sandown-Lakeside',
}
# The racecourse map covers only venues visited by the local roster. Include
# additional venues in other siblings' records without adding pins to that map.
OTHER_FLAT_COURSES = {
    'Del Mar', 'デルマー', 'Santa Anita', 'Santa Anita Park', 'サンタアニタ',
    'Belmont Park', 'ベルモントパーク', 'Saratoga', 'サラトガ', 'Aqueduct', 'アケダクト',
    'Churchill Downs', 'チャーチルダウンズ', 'Gulfstream Park', 'ガルフストリームパーク',
    'Woodbine', 'ウッドバイン', 'Curragh', 'The Curragh', 'カラ', 'Leopardstown', 'レパーズタウン',
    'Newmarket', 'ニューマーケット', 'Epsom', 'エプソム', 'Goodwood', 'グッドウッド',
    'Chantilly', 'シャンティイ', 'Saint-Cloud', 'サンクルー', 'Longchamp',
    'Baden-Baden', 'バーデンバーデン', 'Hoppegarten', 'ホッペガルテン', 'Hamburg', 'ハンブルク',
    'Royal Randwick', 'Randwick', 'ランドウィック', 'Caulfield', 'コーフィールド',
    'Moonee Valley', 'ムーニーバレー', 'Rosehill', 'ローズヒル', 'フレミントン',
}
GRADES = {'GI':'G1', 'GII':'G2', 'GIII':'G3'}
ORDER = {'G1': 1, 'G2': 2, 'G3': 3, 'L': 4, 'LR': 4}


def evidence_order(event):
    grade = event.get('catalogue_designation') or event['grade']
    return (event['finish'] != 1, ORDER.get(grade, 5), event['finish'],
            -int(event['date'].replace('/', '')))


def url_ok(url):
    parts = urlsplit(url or '')
    return bool(parts.scheme == 'https' and parts.hostname and parts.path not in ('', '/')
                and not re.search(r'\s', url))


def local_result(race):
    finish = race.get('finish')
    if type(finish) is not int or not 1 <= finish <= 3 or not url_ok(race.get('race_url')):
        return None
    day = race.get('race_date') or ''
    name = unicodedata.normalize('NFKC', race.get('race_name') or '').strip()
    grade = re.search(r'[（(](G(?:III|II|I|[123])|L)[）)]$', name)
    if not grade or race.get('surface') not in ('芝', 'ダ', 'AW', '合成', '合成跑道'):
        return None
    if not re.fullmatch(r'\d{4}/\d{2}/\d{2}', day) or day < '2007/01/01':
        return None
    meeting = (race.get('meeting') or '').strip()
    course, jurisdiction, _ = canonical_racecourse(meeting)
    datetime.strptime(day, '%Y/%m/%d')
    if jurisdiction != 'JRA':
        known = (jurisdiction == 'Overseas' and course in PART_I) or meeting in OTHER_FLAT_COURSES
        if not known or grade[1] == 'L':
            return None
    return dict(date=day, race=name, grade=GRADES.get(grade[1], grade[1]), finish=finish,
                source_url=race['race_url'])


def merge_result(row, event):
    # A horse can have only one result on the same date in this catalogue.
    old = next((r for r in row['evidence'] if r['date'] == event['date']), None)
    if not old:
        row['evidence'].append(dict(event))
        return
    if old['finish'] != event['finish'] or old['grade'] != event['grade']:
        raise ValueError(f"Conflicting result {row['name']} {event['date']}")
    if event.get('international'):
        # Keep the original result link as well as the international authority.
        previous = old['source_url']
        old.update(event)
        if previous != event['source_url']:
            old['result_source'] = previous


def runner_id(row):
    return row.get('netkeiba_id') or row['catalogue_id']


def internationals(data, catalogue):
    """Reapply the independent register even if the domestic audit has no race history."""
    register = json.loads((data/'sibling_race_designations.json').read_text())
    roster = json.loads((data/'horses.json').read_text())
    dams = {h['dam_netkeiba_id']: h['dam'] for h in roster if h.get('dam_netkeiba_id')}
    local = {h['netkeiba_id']: h for h in roster if h.get('netkeiba_id')}
    indexed_dams = {runner_id(row): dam for dam, rows in catalogue['dams'].items() for row in rows}
    seen = set()
    for entry in register.get('international', []):
        dam, key = entry['dam_id'], runner_id(entry)
        if (not key or key in seen or indexed_dams.get(key, dam) != dam
                or not entry['name'] or not dam or dams.get(dam) != entry['dam']
                or (entry.get('netkeiba_id') and not re.fullmatch(r'[a-z0-9]{10}', key))
                or (entry.get('catalogue_id') and not key.startswith(f"{dam}-{entry['birth_year']}-"))
                or not url_ok(entry['identity_source']) or not entry['evidence']):
            raise ValueError(f'Invalid international identity: {key} / {dam}')
        seen.add(key)
        rows = catalogue['dams'].setdefault(dam, [])
        row = next((r for r in rows if runner_id(r) == key), None)
        if row is None:
            if any(r['name'] == entry['name'] for r in rows):
                raise ValueError(f'Unresolved matching sibling: {key} / {dam}')
            row = {k:v for k,v in entry.items() if k not in ('dam', 'dam_id', 'evidence')}
            row['evidence'] = []
            rows.append(row)
        if row['name'] != entry['name'] or str(row['birth_year']) != str(entry['birth_year']):
            raise ValueError(f'Mismatched sibling: {key} / {dam}')
        if entry.get('name_en'):
            row['name_en'] = entry['name_en']
        if key in local:
            h = local[key]
            if h['dam_netkeiba_id'] != dam or h['name'] != row['name']:
                raise ValueError(f'Mismatched local horse: {key} / {dam}')
            row['localId'] = h['id']
            races = json.loads((data/'horses'/f"{h['id']}.json").read_text())['races']
            sources = {r['race_date']: r for r in races}
        dates = set()
        for e in entry['evidence']:
            day = e['date']
            date = datetime.strptime(day, '%Y/%m/%d')
            if (date.strftime('%Y/%m/%d') != day or date.year < int(entry['birth_year']) + 2
                    or not e.get('country') or day in dates or e['grade'] not in ('G1','G2','G3','L') or not e['race']
                    or type(e['finish']) is not int or not 1 <= e['finish'] <= 3
                    or not url_ok(e['source_url'])
                    or (('designation_source' in e or e['grade'] == 'L')
                        and not url_ok(e.get('designation_source')))):
                raise ValueError(f'Invalid international result: {key} / {day}')
            dates.add(day)
            if key in local:
                race = sources.get(day, {})
                result = local_result(race)
                # Listed and individually accredited races at Part II venues are
                # admissible only via this dated register, never by suffix alone.
                if (race.get('finish') != e['finish'] or not url_ok(race.get('race_url'))
                        or canonical_racecourse(race['meeting'])[1] in ('JRA', 'NAR')
                        or not race.get('meeting') or race.get('surface') == '障'
                        or (result and result['grade'] != e['grade'])
                        or (not result and not url_ok(e.get('designation_source')))):
                    raise ValueError(f'Local race conflicts with international result: {key} / {day}')
                if result:
                    merge_result(row, result)
            merge_result(row, {**e, 'international': True})
    for rows in catalogue['dams'].values():
        for row in rows:
            row['evidence'].sort(key=evidence_order)
    catalogue['international_checked_at'] = register['international_checked_at']
    return catalogue
