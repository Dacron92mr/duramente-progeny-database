"""Publish dated archive events and a small sidebar edition from the accepted horse records."""
import argparse
import hashlib
import json
import os
import re
import tempfile
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from analytics_core import canonical_racecourse, effective_surface

SCHEMA = 2
RECENT_LIMIT = 3
RECENT_BYTES = 5000
GRADE = re.compile(r'\((?:G|J\.?G|JPN)(?:I{1,3}|[123])\)|\((?:L|LR|LISTED)\)', re.I)
SPECIAL = re.compile(r'(?:特別|ステークス|賞|杯|記念|[SC])(?:\((?:[1-3]勝クラス|OP|[0-9]+万下)\))?$')
X_HOSTS = {'x.com', 'twitter.com', 'www.x.com', 'www.twitter.com', 'mobile.twitter.com'}


def read(path, default):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else default


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n'


def digest(value):
    return hashlib.sha256(compact(value).encode()).hexdigest()[:24]


def day(value):
    match = re.fullmatch(r'(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})', str(value or '').strip())
    if match:
        try:
            return date(*map(int, match.groups())).isoformat()
        except ValueError:
            pass
    return None


def historical_period(value, precision):
    if precision == 'year' and re.fullmatch(r'[1-9]\d{3}', str(value)):
        return value
    if precision == 'month' and re.fullmatch(r'[1-9]\d{3}-(?:0[1-9]|1[0-2])', str(value)):
        return value
    return None


def backfill(occurred, recorded):
    return not occurred or (date.fromisoformat(recorded) - date.fromisoformat(occurred)).days > 30


def editorial_race(race):
    name = unicodedata.normalize('NFKC', race.get('race_name') or '').strip()
    finish = race.get('finish')
    if not isinstance(finish, int) or not 1 <= finish <= 3:
        return False
    if GRADE.search(name):
        return True
    if finish != 1 or canonical_racecourse(race.get('meeting'))[1] != 'JRA':
        return False
    # Named class/OP races and named special prizes exclude generic age/class contests.
    named_class = re.fullmatch(r'(.+?)\((?:[1-3]勝クラス|OP|[0-9]+万下)\)', name)
    return bool(SPECIAL.search(name) or (named_class and not re.match(r'^(?:障害)?[2-9]歳', named_class[1])))


def event(horse, kind, key, occurred, title, url, *, featured=False, category=None, source=None, status=None):
    if not url or urlsplit(url).scheme != 'https' or not urlsplit(url).hostname:
        return None
    return dict(id=f"{horse['id']}:{kind}:{key}", horse_id=horse['id'], horse_name=horse['name'],
                type=kind, category=category or kind, event_date=day(occurred), title=title,
                source_url=url, source_name=source or urlsplit(url).hostname, status=status, featured=bool(featured))


def race_fields(race):
    course, jurisdiction, _ = canonical_racecourse(race.get('meeting'))
    return dict(course=course if jurisdiction != 'Unknown' else '', surface=effective_surface(race),
                distance_m=race.get('distance_m'), race_name=race.get('race_name'),
                placing=race.get('finish') or race.get('finish_note'))


def race_index_row(race):
    # Only abbreviate a URL when we can recreate the exact original on the client.
    fields = race_fields(race)
    key, url = race.get('race_id'), race.get('race_url')
    row = [day(race.get('race_date')), key, fields['course'], fields['surface'],
           fields['distance_m'], fields['race_name'], fields['placing']]
    if not key or url != f'https://db.netkeiba.com/race/{key}/':
        row.append(url)
    return row


def race_event(horse, race):
    url = race.get('race_url')
    key = race.get('race_id') or digest(url or [race.get('race_date'), race.get('meeting'), race.get('race_no')])
    placing = f"{race['finish']}着" if race.get('finish') else race.get('finish_note') or '赛果补充'
    source = {'netkeiba': 'netkeiba', 'breednet': 'Breednet'}.get(race.get('source'))
    item = event(horse, 'race', key, race.get('race_date'), f"{race.get('race_name') or '赛果'} · {placing}", url,
                 featured=editorial_race(race), source=source)
    if item:
        item.update(race_fields(race))
    return item


def dated_key(url, occurred):
    return digest([url, day(occurred)])


def report_key(row):
    # A source announcement keeps its identity when an editor corrects the date or its wording.
    # Separate facts from the same source can carry explicit, author-assigned event IDs.
    return row.get('id') or digest(row.get('source_url'))


def news_key(row):
    url = urlsplit(row.get('source_url') or '')
    if url.hostname in X_HOSTS:
        status = re.search(r'/status/(\d+)', url.path)
        if status:
            return f'x-{status[1]}'
    return row['id']


def reported_events(horse, news, careers, registrations):
    for row in news:
        if horse.get('netkeiba_id'):
            matches = str(row.get('netkeiba_id')) == str(horse['netkeiba_id'])
        else:
            identity = row.get('catalog_identity') or {}
            matches = not row.get('netkeiba_id') and all(
                horse.get(key) and identity.get(key) == horse[key] for key in ('name', 'dam', 'foal_birth_date')
            )
        if not matches:
            continue
        url = row.get('source_url') or ''
        category = 'x' if urlsplit(url).hostname in X_HOSTS else 'career' if row.get('category') == 'career' else 'news'
        date_kind = row.get('date_kind')
        occurred = None if date_kind == 'publication' else row.get('event_date') or row.get('date') or row.get('published_at')
        item = event(horse, 'news', news_key(row), occurred, row['title'], url, category=category,
                     featured=True, source=row.get('source_name'), status=row.get('status'))
        if item and not item['event_date'] and historical_period(occurred, row.get('date_precision')):
            item['event_period'] = occurred
        if item and day(row.get('published_at')):
            item['published_at'] = day(row['published_at'])
        if item:
            if row.get('supporting_sources'):
                item['supporting_sources'] = row['supporting_sources']
            if date_kind in ('event', 'publication'):
                item['date_kind'] = date_kind
            for field in ('scheduled_for', 'event_kind', 'source_registry', 'sire_name', 'foal_name', 'foal_number', 'foal_sex', 'service_year'):
                if row.get(field) is not None:
                    item[field] = row[field]
        yield item, row.get('historical',False)
    for kind, rows in [('career', careers), ('registration', registrations)]:
        for row in rows:
            title = row.get('summary') or ''
            if kind == 'registration':
                title = ' · '.join(filter(None, (row.get('title'), title)))
            url = row.get('source_url')
            item = event(horse, kind, report_key(row), row.get('date'), title, url,
                         category='career', source=row.get('source_name'), status=row.get('status'), featured=True)
            if item and row.get('news_id'):
                item['_news_id'] = row['news_id']
            yield item, False


def breeding_events(horse, profiles):
    for profile in profiles:
        url = profile.get('studbook_url')
        source = profile.get('source_name') or '血统书'
        for row in profile.get('fees', []):
            if row.get('fee_text'):
                year = row['year']
                item = event(horse, 'breeding', f'fee-{year}', row.get('date'), f"{year} 年配种费 · {row['fee_text']}",
                            row.get('source_url') or url, category='career', featured=True, source=source)
                if item:
                    yield dict(item, event_kind='stud_fee', service_year=year)
        for row in profile.get('stallion_stats', []):
            year = row['year']
            facts = [f'{label} {row[key]}' for key, label in [('bred_total','配种'),('births','出生'),('registered_total','登记')]
                     if row.get(key) is not None]
            if facts:
                yield event(horse, 'breeding', f'stud-{year}', row.get('date'), f"{year} 年供用记录 · " + ' / '.join(facts),
                            row.get('source_url') or url, category='career', featured=True, source=source)
        foal_keys = defaultdict(int)
        for row in sorted(profile.get('foals', []), key=lambda record: compact(record.get('foal_number') or record.get('foal_name') or '')):
            year = row['result_year']
            facts = [row.get('foal_name'), row.get('sire_name'), row.get('birth_date'), row.get('sex'), row.get('note')]
            identity = [year, day(row.get('birth_date')), normalized_name(row.get('sire_name')), row.get('sex'), row.get('foal_number')]
            signature = digest(identity)
            foal_keys[signature] += 1
            key = f'foal-{signature}-{foal_keys[signature]}'
            item = event(horse, 'breeding', key, row.get('birth_date'), f"{year} 年生产记录 · " + ' / '.join(filter(None, facts)),
                        row.get('source_url') or url, category='career', featured=True, source=source)
            if item:
                yield dict(item,event_kind='foaling',sire_name=row.get('sire_name'),foal_name=row.get('foal_name'),
                           foal_number=row.get('foal_number'),foal_sex=row.get('sex'))
        for row in profile.get('coverings', []):
            when = day(row.get('cover_date'))
            sire = row.get('stallion_name') or ''
            key = digest([row.get('cover_year'), when, normalized_name(sire)])
            facts = [sire, row.get('result')]
            item = event(horse, 'breeding', 'cover-' + key, when, f"{row['cover_year']} 年配种记录 · " + ' / '.join(filter(None, facts)),
                        row.get('source_url') or url, category='career', featured=True, source=row.get('source_name') or source)
            if item:
                yield dict(item,event_kind='covering',sire_name=sire)


def normalized_name(value):
    name = unicodedata.normalize('NFKC', str(value or '')).strip()
    return re.sub(r'\s*\([A-Z]{2,3}\)$', '', name)


def breeding_group(item):
    kind = item.get('event_kind')
    if kind == 'stud_fee' and item.get('service_year'):
        return (item['horse_id'], kind, str(item['service_year']))
    origin = urlsplit(item['source_url']).hostname or ''
    jairs = item.get('source_registry') == 'JAIRS' or origin.removeprefix('www.') == 'studbook.jp'
    if jairs and kind in ('covering', 'foaling') and item.get('event_date'):
        return (item['horse_id'], 'jairs', kind, item['event_date'])
    return None


def same_breeding_subject(first, second):
    sexes = {'牡':'M','♂':'M','牝':'F','♀':'F'}
    for field in ('sire_name','foal_name','foal_number','foal_sex'):
        a, b = normalized_name(first.get(field)), normalized_name(second.get(field))
        if field == 'foal_sex':
            a, b = sexes.get(a,a), sexes.get(b,b)
        if field == 'foal_name':
            a = '' if '未登録' in a else a
            b = '' if '未登録' in b else b
        if a and b and a != b:
            return False
    return True


def breeding_aliases(news, records):
    # JAIRS list links and individual profile URLs identify the same studbook. Fees use the
    # service season irrespective of whether the notice came from the farm or its representative.
    reports, facts = defaultdict(list), defaultdict(list)
    for items, groups in [(news, reports), (records, facts)]:
        for item in items:
            if not item:
                continue
            group = breeding_group(item)
            if group:
                groups[group].append(item)
    aliases = {}
    for group in reports.keys() & facts.keys():
        matches = {fact['id']:[report['id'] for report in reports[group] if same_breeding_subject(fact,report)]
                   for fact in facts[group]}
        for fact in facts[group]:
            candidates = matches[fact['id']]
            # Ambiguity (e.g. same-day twins with no distinct recorded identifiers) is never guessed.
            if len(candidates) == 1 and sum(candidates[0] in ids for ids in matches.values()) == 1:
                aliases[fact['id']] = candidates[0]
    return aliases


def affiliation_events(horse, entries):
    previous = {}
    fields = ('trainer', 'owner', 'affiliation')
    for row in sorted(entries, key=lambda r: r.get('date') or r.get('observed_at') or ''):
        # Dated race/club evidence anchors the profile, not an announcement of a transfer.
        if row.get('kind') == 'historical_observation':
            continue
        current = {field: row[field] for field in fields if row.get(field)}
        changed = any(key in previous and previous[key] != value for key,value in current.items())
        previous.update(current)
        if not changed and row.get('kind') not in {'transfer','ownership_change'}:
            continue
        url = row.get('source_url')
        when = row.get('date')
        key = dated_key(url, when or row.get('observed_at'))
        item = event(horse, 'affiliation', key, when, '所属变更 · ' + ' / '.join(current.values()), url,
                     category='news', source=row.get('source_name'))
        if item and not when and row.get('kind') == 'observation' and row.get('news_id'):
            item['_news_id'] = row['news_id']
        yield item


def migrate(events):
    archive = {}
    for row in sorted(events, key=lambda e: e['recorded_at']):
        row = dict(row)
        kind = row['type']
        if 'category' not in row:
            if kind == 'race':
                row['id'] = re.sub(r':[0-9a-f]{8}$', '', row['id'])
            elif kind in ('career','registration'):
                row['id'] = f"{row['horse_id']}:{kind}:" + digest(row.get('source_url'))
            elif kind == 'news':
                row['id'] = f"{row['horse_id']}:news:" + news_key(dict(row,id=row['id'].split(':',2)[-1]))
            row['category'] = 'race' if kind == 'race' else 'news' if kind in ('news','affiliation') else 'career'
            row['source_name'] = urlsplit(row.get('source_url') or '').hostname
            # Re-evaluate eligibility using current primary data, never retain broad legacy winner flags.
            row['featured'] = False
        previous = archive.get(row['id'])
        if previous:
            row['recorded_at'] = previous['recorded_at']
        archive[row['id']] = row
    return archive


def display_day(row):
    return row.get('published_at') if row.get('date_kind') == 'publication' else row.get('event_date')


def recent_edition(events, today, archive_version=""):
    selected, horses = [], set()
    edition_day = date.fromisoformat(today)
    for row in events:
        when = display_day(row)
        if not row['featured'] or row['historical'] or not when or when > today or row['horse_id'] in horses:
            continue
        full = len(selected) == RECENT_LIMIT
        if full:
            if any(e['category'] == 'x' for e in selected) or (edition_day - date.fromisoformat(when)).days >= 7:
                break
            if row['category'] != 'x':
                continue
        # Give a recent verified original post a place in the edition, keeping chronological order.
        edition = selected[:-1] if full else selected
        item = dict(row)
        item['title'] = item['title'] if len(item['title']) <= 100 else item['title'][:99].rstrip() + '…'
        if len(compact({'archive_version': archive_version, 'events': edition + [item]}).encode()) >= RECENT_BYTES:
            continue
        selected = edition + [item]
        horses.add(row['horse_id'])
        if full:
            break
    return {'archive_version': archive_version, 'events': selected}


def save(path, text):
    # Atomic replacement also lets a retry recover if the previous run stopped between outputs.
    if path.exists() and path.read_bytes() == text.encode():
        return
    with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=path.parent, delete=False) as tmp:
        tmp.write(text)
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, path)


def save_profile_news(data, news):
    folder = data / 'horse_news'
    folder.mkdir(exist_ok=True)
    buckets = [{} for _ in range(32)]
    fields = ('title', 'source_url', 'source_name', 'published_at', 'date_basis', 'date_kind', 'scheduled_for', 'historical', 'event_kind',
              'netkeiba_id', 'catalog_identity', 'supporting_sources')
    for horse_id, rows in news.items():
        buckets[int(horse_id) % len(buckets)][horse_id] = [
            dict({field: row[field] for field in fields if field in row}, date=row.get('event_date') or row.get('date')) for row in rows
        ]
    for index, bucket in enumerate(buckets):
        save(folder / f'{index}.json', compact(bucket))


def build(root, today=None, *, data_dir=None):
    today = today or datetime.now(timezone.utc).date().isoformat()
    date.fromisoformat(today)
    data = Path(data_dir) if data_dir is not None else root / 'data'
    state_path = data / 'updates_state.json'
    old = read(state_path, {})
    current = old.get('_schema') == SCHEMA
    state = {'_schema': SCHEMA}
    archive = migrate(read(data / 'updates.json', {'events': []})['events'])
    news_path = data / 'horse_news.json'
    withdrawn_news = {key for key, row in archive.items() if row['type'] == 'news'} if news_path.is_file() else set()
    news = {}
    for row in read(news_path, {'events': []})['events']:
        news.setdefault(str(row['horse_id']), []).append(row)
    careers = read(data / 'post_racing_careers.json', {'horses': {}})['horses']
    registrations = read(data / 'career_history_verified.json', {'horses': {}})['horses']
    affiliations = read(data / 'career_history.json', {'horses': {}})['horses']

    results = {}

    def publish(item, historical=False):
        if not item:
            return
        previous = archive.get(item['id'])
        recorded = previous['recorded_at'] if previous else today
        item['recorded_at'] = recorded
        item['historical'] = bool(historical or backfill(display_day(item), recorded))
        archive[item['id']] = item

    def merge_evidence(key, preferred, explicit_backfill):
        earlier = archive.pop(key, None)
        if earlier and earlier['recorded_at'] < preferred['recorded_at']:
            preferred['recorded_at'] = earlier['recorded_at']
            preferred['historical'] = explicit_backfill or backfill(display_day(preferred), preferred['recorded_at'])

    for horse in read(data / 'horses.json', []):
        hid = str(horse['id'])
        def trusted_rows(catalog, field):
            record = catalog.get(hid, {})
            linked = record.get('netkeiba_id')
            return record.get(field, []) if not linked or str(linked) == str(horse.get('netkeiba_id')) else []
        reports = []
        social_posts = {}
        horse_news = news.get(hid, [])
        news_keys = {r['id']:f'{hid}:news:{news_key(r)}' for r in horse_news}
        published_news = {}
        cited_records = {
            (r['corroborates_event_id'], url, day(r.get('event_date') or r.get('date'))): news_key(r)
            for r in horse_news if r.get('corroborates_event_id')
            for url in r.get('supporting_sources', [])
        }
        explicit_backfills = set()
        for item, historical in reported_events(horse, horse_news, trusted_rows(careers,'events'), trusted_rows(registrations,'registration')):
            if item:
                if item['type'] == 'news':
                    published_news[item['id']] = item
                # The same original post may also be cited in registration and retirement records.
                if item['category'] == 'x':
                    social_posts[news_key(item)] = item
                elif item['type'] in ('career','registration'):
                    linked = published_news.get(news_keys.get(item.pop('_news_id', None)))
                    claim = (item['id'], item['source_url'], item['event_date'])
                    preferred = social_posts.get(cited_records.get(claim, news_key(item)))
                    if linked and linked['source_url'] == item['source_url'] and item['event_date'] and (
                        item['event_date'] in (linked['event_date'], linked.get('published_at'))
                    ):
                        preferred = linked
                    if preferred:
                        merge_evidence(item['id'], preferred, preferred['id'] in explicit_backfills)
                        continue
                publish(item, historical)
                withdrawn_news.discard(item['id'])
                reports.append(item)
                if historical:
                    explicit_backfills.add(item['id'])

        detail = read(data / 'horses' / f'{hid}.json', {})
        if detail.get('races'):
            results[hid] = [horse['name'], [race_index_row(r) for r in detail['races']]]
        breedings = list(breeding_events(horse, detail.get('stud', [])))
        aliases = breeding_aliases(reports, breedings)
        groups = (
            (race_event(horse, race) for race in detail.get('races', [])),
            breedings,
            affiliation_events(horse, trusted_rows(affiliations, 'affiliations')),
        )
        before = old.get(hid, {})
        after = {}
        for items in groups:
            for item in items:
                if not item:
                    continue
                key = item['id']
                # A club roster can confirm the new stable without dating the transfer.
                # Fold only an explicitly linked, cited observation into the same horse's news.
                if '_news_id' in item:
                    linked = published_news.get(news_keys.get(item.pop('_news_id')))
                    if linked and item['source_url'] in linked.get('supporting_sources', []):
                        merge_evidence(key, linked, linked['id'] in explicit_backfills)
                        continue
                # Ignore transport/observation timestamps, full raw JSON, array order, odds and auxiliary fields.
                signature = digest([item['title'], item['event_date'], item['category'], item['featured']])
                after[key] = signature
                if key in aliases:
                    report = archive[aliases[key]]
                    merge_evidence(key, report, report['id'] in explicit_backfills)
                    continue
                changed = current and before.get(key) != signature
                if not current and item['type'] == 'race' and 'races' in before:
                    # Legacy state indexed race IDs even though its full-row fingerprints were noisy.
                    race_id = key.split(':', 2)[2]
                    changed = race_id not in before['races']
                if key in archive or changed:
                    publish(item)
        state[hid] = after

    for key in withdrawn_news:
        del archive[key]
    events = sorted(archive.values(), key=lambda e: (display_day(e) or e.get('event_period') or '', e['recorded_at'], e['id']), reverse=True)
    feed = {'events': events, 'date_note': '按事件发生或消息发布的日期排列。收录日期另存，日期不详的资料归入历史补录。'}
    # One event per line keeps a reviewable version history without shipping pretty-print overhead.
    entries = ',\n'.join('    ' + compact(row).rstrip('\n') for row in events)
    archive_text = '{\n  "events": [\n' + entries + '\n  ],\n  "date_note": ' + compact(feed['date_note']).rstrip('\n') + '\n}\n'
    results_text = compact(results)
    save(data / 'race_results.json', results_text)
    save(data / 'updates.json', archive_text)
    save(data / 'updates_recent.json', compact(recent_edition(events, today, hashlib.sha256((archive_text + results_text).encode()).hexdigest()[:16])))
    save_profile_news(data, news)
    state_text = ',\n'.join('  ' + json.dumps(key) + ': ' + compact(value).rstrip('\n') for key,value in state.items())
    save(state_path, '{\n' + state_text + '\n}\n')
    return feed


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--date', help='Archive recording day (YYYY-MM-DD), defaults to UTC today')
    args = parser.parse_args()
    build(Path(__file__).resolve().parents[1], args.date)
