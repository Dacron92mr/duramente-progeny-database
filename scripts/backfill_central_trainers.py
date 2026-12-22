"""Audit dated trainer observations for JRA starters now listed with local stables.

Read the first and last result of each central spell, checking intervening starts
when the trainer changes. A JRA start by a [地] visitor is not a JRA affiliation.
Cache pages outside the site. No network access unless --fetch is given.
"""
import argparse
from datetime import datetime
import gzip
from itertools import groupby
import json
from pathlib import Path
import re

from build_career_history import build
from race_signals import JRA_COURSES
from sync_sources import Tables, check_access_challenge, clean
from weekly_sync import Client

ROOT = Path(__file__).resolve().parents[1]
CENTRAL = set(JRA_COURSES.values())
LOCAL = set('地方 北海道 岩手 愛知 高知 兵庫 佐賀 笠松 大井 川崎 船橋 金沢 浦和 門別 盛岡 水沢 名古屋 園田 姫路'.split())
REGION = {'東': '美浦', '西': '栗東'}
# A race table sometimes abbreviates a five-character name. Corrections must
# be bound to the trainer's own profile ID, never to a surname alone.
TRAINER_NAMES = {
    '00429':'佐々木晶三', '01169':'加藤士津八', '01067':'久保田貴士',
    '01137':'中内田充正', '01187':'西田雄一郎', '01114':'和田正一郎',
    '01058':'大久保龍志', '01138':'浜田多実雄', '01032':'大根田裕之',
}


def track(race):
    return re.sub(r'[0-9回日]', '', race.get('meeting') or '')


def parse_trainer(page, horse, race):
    check_access_challenge(page)
    day = datetime.strptime(race['race_date'], '%Y/%m/%d').date()
    race_id = race['race_id']
    if not re.fullmatch(r'\d{12}', race_id) or race['race_url'] != f'https://db.netkeiba.com/race/{race_id}/':
        raise ValueError('unverified race URL')
    if not re.search(rf'{day.year}年0?{day.month}月0?{day.day}日', page):
        raise ValueError('race date mismatch')
    course = track(race)
    if course in CENTRAL:
        if (int(race_id[:4]) != day.year or int(race_id[4:6]) != list(JRA_COURSES.values()).index(course)+1
                or int(race_id[-2:]) != race['race_no']
                or f'{int(race_id[6:8])}回{course}{int(race_id[8:10])}日' not in page):
            raise ValueError('meeting mismatch')
    elif (course not in LOCAL or int(race_id[-2:]) != race['race_no']
          or race_id[:4] + race_id[6:10] != day.strftime('%Y%m%d')):
        raise ValueError('unknown meeting')
    parser = Tables()
    parser.feed(page)
    table, = [t['rows'] for t in parser.tables if t['attrs'].get('summary') == 'レース結果']
    fields = [clean(c['text']) for c in table[0]]
    if any(fields.count(k) != 1 for k in ('馬名','調教師','馬番','着順')):
        raise ValueError('incomplete or ambiguous result columns')
    name = fields.index('馬名')
    target = '/horse/' + horse['netkeiba_id'] + '/'
    row, = [r for r in table[1:] if len(r) == len(fields) and any(
        u in (target, 'https://db.netkeiba.com'+target) for u in r[name]['links'])]
    cells = dict(zip(fields, row))
    finish = clean(cells['着順']['text'])
    if (clean(cells['馬名']['text']) != clean(horse['name'])
            or finish != str(race.get('finish') or race['finish_note'])
            or int(clean(cells['馬番']['text'])) != race['horse_number']):
        raise ValueError('runner, finish or saddlecloth mismatch')
    cell = cells['調教師']
    link, = cell['links']
    trainer = re.fullmatch(r'(?:https://db\.netkeiba\.com)?/trainer/result/recent/([0-9a-z]{5})/', link)
    marker = re.fullmatch(r'\[([東西地])\](\S+)', clean(cell['text']))
    if not trainer or not marker:
        raise ValueError('missing trainer ID or stable')
    region = REGION.get(marker[1])
    if not region:
        if course in CENTRAL:
            return None
        region = "地方"  # [地] proves a local stable, not the host track.
    label = TRAINER_NAMES.get(trainer[1], marker[2])
    if not label.startswith(marker[2]):
        raise ValueError('inconsistent trainer name')
    result = dict(kind='historical_observation', date=day.isoformat(), trainer=label,
                  affiliation=region, source_name='netkeiba', source_url=race['race_url'],
                  race_id=race_id, trainer_id=trainer[1])
    if label != marker[2]:
        result['trainer_url'] = f'https://db.netkeiba.com/trainer/{trainer[1]}/'
    return result


def spells(races):
    starts = sorted((r for r in races if track(r) in CENTRAL | LOCAL
                     and (r.get('finish') or r.get('finish_note') in ('失', '中'))),
                    key=lambda r:r['race_date'])
    groups = [(central, list(rows)) for central, rows in groupby(starts, lambda r:track(r) in CENTRAL)]
    last = max((i for i, (central, _) in enumerate(groups) if central), default=-1)
    for i, (central, rows) in enumerate(groups[:last+1]):
        if central:
            yield rows
        elif i < last and len(rows) >= 2:
            # Confirm any local spells between central runs on the actual
            # result rows. Central entrants in a local invitational keep [東]/[西].
            for _, same_track in groupby(rows, track):
                yield list(same_track)


def observations(rows, lookup, missing):
    first, last = lookup(rows[0]), lookup(rows[-1])
    if rows[0]['race_url'] in missing or rows[-1]['race_url'] in missing:
        return []
    if len(rows) == 1:
        return [first] if first else []
    if not first or not last or first['trainer_id'] != last['trainer_id']:
        return [result for race in rows if (result := lookup(race))]
    return [first, last]


def backfill(root, cache, *, client=None, apply=False):
    root = root.resolve()
    cache = cache.resolve()
    if cache == root or root in cache.parents:
        raise ValueError('store the audit cache outside the website')
    cache.mkdir(parents=True, exist_ok=True)
    data = root / 'data'
    verified = data / 'career_history_verified.json'
    catalog = json.loads(verified.read_text())
    missing, audit = set(), {}

    for horse in json.loads((data/'horses.json').read_text()):
        if horse.get('affiliation') not in LOCAL:
            continue
        hid = str(horse['id'])
        detail = json.loads((data/'horses'/f'{hid}.json').read_text())
        batches = list(spells(detail['races']))
        if not batches:
            continue
        rows = {}

        def lookup(race):
            rid = race['race_id']
            url = race['race_url']
            if not re.fullmatch(r'\d{12}', rid) or url != f'https://db.netkeiba.com/race/{rid}/':
                raise ValueError('invalid result URL')
            if rid in rows:
                return rows[rid]
            file = cache / (rid + '.gz')
            if not file.exists():
                if not client:
                    missing.add(url)
                    return None
                text = client.get(url)
                check_access_challenge(text)
                rows[rid] = parse_trainer(text, horse, race)
                file.write_bytes(gzip.compress(text.encode()))
            else:
                rows[rid] = parse_trainer(gzip.decompress(file.read_bytes()).decode(), horse, race)
            return rows[rid]

        pending = False
        events = []
        for group in batches:
            events.extend(observations(group, lookup, missing))
            pending |= any(r['race_url'] in missing for r in group)
        if pending or not any(e['affiliation'] in REGION.values() for e in events):
            audit[hid] = 'pending' if pending else 'local_guest'
            continue
        identity = horse['netkeiba_id']
        entry = catalog['horses'].setdefault(hid, {'netkeiba_id':identity})
        if entry['netkeiba_id'] != identity or detail['horse']['netkeiba_id'] != identity:
            raise ValueError(f'horse identity changed for {hid}')
        affiliations = entry.setdefault('affiliations', [])
        for event in events:
            prior = next((x for x in affiliations if x.get('race_id') == event['race_id']), None)
            if not prior:
                affiliations.append(event)
            elif (any(prior[k] != event[k] for k in ('trainer','date'))
                  or prior.get('trainer_id', event['trainer_id']) != event['trainer_id']
                  or (prior['affiliation'] != event['affiliation'] and not (
                      event['affiliation'] == '地方' and prior['affiliation'] in LOCAL
                      and prior.get('affiliation_url', '').startswith('https://www.keiba.go.jp/')))):
                raise ValueError(f'conflicting observations for horse {hid}')
        affiliations.sort(key=lambda e:e.get('date') or e['observed_at'])
        audit[hid] = sorted(events, key=lambda e:e['date'])
    (cache/'missing.json').write_text(json.dumps(sorted(missing)))
    (cache/'report.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2))
    print(f'{len(audit)} profiles, {len(missing)} result pages outstanding')
    if apply:
        if missing:
            raise ValueError('incomplete audit, resume with --fetch')
        verified.write_text(json.dumps(catalog, ensure_ascii=False, indent=2)+'\n')
        build(root)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, required=True)
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    backfill(ROOT, args.cache, client=Client() if args.fetch else None, apply=args.apply)
