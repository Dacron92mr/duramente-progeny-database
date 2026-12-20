"""Build the on-demand breeding synopsis. Full stud records stay in the individual files."""
import argparse
from datetime import date
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import urlsplit

from news_names import brief_name

DATA = Path(__file__).resolve().parents[1] / 'data'
ROLES = {'Stud Record': 'stallion', 'Progeny Record': 'broodmare'}
CATEGORIES = {*ROLES.values(), 'leading', 'teaser', 'university_equestrian', 'equestrian', 'aftercare', 'ceremonial'}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def valid_url(url):
    parts = urlsplit(url or '')
    return parts.scheme == 'https' and bool(parts.hostname and (parts.path.strip('/') or parts.query))


def validate_entries(horses, careers, news):
    evidence = {item['id']: item for item in news}
    for key, row in careers.items():
        horse = horses.get(key)
        if not horse or not horse.get('netkeiba_id') or any(
            row.get(field) != horse[field] for field in ('netkeiba_id', 'name', 'dam')
        ) or row.get('sire') != 'ドゥラメンテ':
            raise ValueError(f'Identity mismatch #{key}')
        group = row['category']
        if group not in CATEGORIES or ROLES.get(horse['breeding_role'], group) != group or not row.get('events'):
            raise ValueError(f'Unresolved career #{key}')
        seen = set()
        for event in row['events']:
            reference = event['source_url']
            day = date.fromisoformat(event['date'])
            if (event['status'] not in ('announced', 'confirmed') or not event['summary']
                    or not event['source_name'] or not valid_url(reference)
                    or (day, reference) in seen or date.fromisoformat(event['verified_at']) < date.fromisoformat(event.get('announced_at', event['date']))):
                raise ValueError(f'Invalid or repeated evidence #{key} {reference}')
            seen.add((day, reference))
            if event.get('news_id'):
                item = evidence[event['news_id']]
                when = item.get('published_at') if event.get('date_kind') == 'publication' else item.get('event_date')
                if (item['horse_id'] != int(key) or item['netkeiba_id'] != row['netkeiba_id']
                        or item.get('event_kind') != event.get('event_kind')
                        or item['source_url'] != reference or event['date'] != (when or item['date'])):
                    raise ValueError(f'News mismatch #{key} {reference}')


def record_day(value):
    match = re.fullmatch(r'(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})', value or '')
    return date(*map(int, match.groups())) if match else None


def sire(value):
    return re.sub(r'\s*\([A-Z]{2,3}\)$', '', unicodedata.normalize('NFKC', value or ''))


def broodmare_summary(record):
    # The source also lists export notes as coverings, and empty seasons as foals.
    covers = [row for row in record['coverings'] if record_day(row['cover_date']) and row['stallion_name']]
    births = [row for row in record['foals'] if record_day(row['birth_date']) or '生後直死' in row['birth_date']]
    stats = {'covers': len(covers), 'foals': len(births)}
    if covers:
        cover = max(covers, key=lambda row: record_day(row['cover_date']))
        stats.update(year=cover['cover_year'], partner=sire(cover['stallion_name']))
    if births:
        latest = max(births, key=lambda row: row['result_year'])
        stats.update(foal_year=latest['result_year'], foal_sire=sire(latest['sire_name']),
                     foal_sex=latest['sex'], neonatal_loss='生後直死' in latest['birth_date'])
    if record.get('cessation'):
        stats['closed'] = record['cessation']['reason']
    if not covers and not births:
        for item in record['news']:
            if item.get('event_kind') == 'broodmare_expectation' and valid_url(item.get('url')):
                stats.update(report=item['article'], source=item['url'])
                if item.get('placement_year') and item.get('placement_farm') and valid_url(item.get('placement_source')):
                    stats.update(placement_year=item['placement_year'], placement_farm=item['placement_farm'],
                                 placement_source=item['placement_source'])
                break
    return stats


def build(data=DATA):
    roster = read(data / 'horses.json')
    horses = {str(h['id']): h for h in roster}
    careers = read(data / 'post_racing_careers.json')['horses']
    if len(horses) != len(roster):
        raise ValueError('Duplicate catalogue IDs')
    validate_entries(horses, careers, read(data / 'horse_news.json')['events'])
    result = {}
    for key, horse in horses.items():
        role = ROLES.get(horse['breeding_role'])
        if not role and key not in careers:
            continue
        summary = {'netkeiba_id': horse['netkeiba_id']}
        result[key] = summary
        if horse.get('hkjc_name_zh'):
            summary['zh'] = brief_name(horse)
        if not role:
            continue
        detail = read(data / 'horses' / (key + '.json'))
        if detail['horse']['netkeiba_id'] != horse['netkeiba_id'] or detail['horse']['id'] != horse['id']:
            raise ValueError(f'Wrong dossier #{key}')
        record, = [s for s in detail['stud'] if s['role'] == role]
        if role == 'broodmare':
            summary.update(broodmare_summary(record))
        elif record['fees']:
            fee = max(record['fees'], key=lambda row: row['year'])
            if fee.get('fee_text'):
                summary.update(fee_year=fee['year'], fee=fee.get('fee_terms') or fee['fee_text'])
                if valid_url(fee.get('source_url')):
                    summary.update(source_url=fee['source_url'], source_name=fee.get('source_name') or '配种费')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    rows = build()
    target = DATA / 'second_careers.json'
    content = '{\n' + ',\n'.join('  ' + json.dumps(k) + ':' + json.dumps(row, ensure_ascii=False, separators=(',', ':'))
                                for k, row in rows.items()) + '\n}\n'
    if args.check:
        if target.read_text(encoding='utf-8') != content:
            raise SystemExit('Refresh the index with python3 scripts/build_second_careers.py')
    else:
        target.write_text(content, encoding='utf-8')
    print(f'Second careers verified for {len(rows)} horses')
