"""Page through ID-checked public horse news archives, then publish individually reviewed accounts."""

import argparse
from collections import Counter
from datetime import date, datetime
from hashlib import sha256
import html
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

from build_major_win_grades import race_grade
from build_updates import build
from ingest_x_news import _insert, data_lock, save_json
from news_feeds import JST, safe_web
from news_kinds import EDITORIAL_KINDS
from weekly_sync import Client, SourceUnavailable

ROOT = Path(__file__).resolve().parents[1]
LEDGER = Path('.github/sync/history_backfill.json')
CATALOG_ROOT = 'https://db.sp.netkeiba.com/horse/horse_news.html'
API = 'https://nknewsapi.sp.netkeiba.com/'
TOPICS = {
    'reported_update': r'お披露目|見学会|ゲート試験|乗り運動|馬房入り',
    'stud_show': r'種牡馬展示|スタリオン展示|スタリオンパレード|展示会',
    'progeny_sale': r'初年度産駒.*(セリ|セール|落札)',
    'stud_arrival': r'種牡馬|スタッドイン|スタッド入り',
    'covering': r'種付|受胎|交配',
    'foaling': r'初仔|初子|初産駒|誕生|出産',
    'broodmare_arrival_report': r'繁殖入り|繁殖牝馬',
    'retirement': r'引退|登録抹消|お披露目|見学|一般公開',
    'riding_club_arrival': r'乗馬|馬術|余生',
    'leading_debut': r'誘導馬',
    'health_update': r'放牧|帰厩|骨折|療養|手術|調教再開|復帰|復帰戦',
    'planned_start': r'次走|始動|出走予定|遠征|渡航|入厩',
}


class NoRedirect(HTTPRedirectHandler):
    # A redirect is a new robots decision. The archive scanner only uses fixed endpoints.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


CAREER_KINDS = {
    'stud_arrival',
    'covering',
    'foaling',
    'broodmare_arrival_report',
    'retirement',
    'riding_club_arrival',
    'leading_debut',
    'equestrian_result',
    'stud_show',
    'progeny_sale',
}


def read(path):
    return json.loads(path.read_text())


GRADED_WINS = {'G1', 'G2', 'G3', 'JpnI', 'JpnII', 'JpnIII', '地方重赏', 'J.G1', 'J.G2', 'J.G3'}
PERFORMANCE_REASONS = ('graded_winner', 'listed_winner', 'open_winner', 'three_win_class_winner')


def performance_reason(achievement, grades):
    if achievement in GRADED_WINS or GRADED_WINS.intersection(grades):
        return 'graded_winner'
    if achievement == 'Listed' or 'L' in grades:
        return 'listed_winner'
    if achievement == 'Open' or 'OP' in grades:
        return 'open_winner'
    if achievement == '3勝クラス' or '3胜级' in grades:
        return 'three_win_class_winner'


def make_queue(horses, black, notable, winning_grades=None):
    entries = []
    for horse in horses:
        dam, identity = horse.get('dam_netkeiba_id'), horse.get('netkeiba_id')
        reasons = []
        if horse['breeding_role'] == 'Stud Record':
            reasons.append('registered_stallion')
        for collection, champion in ((black, True), (notable, False)):
            for sibling in collection.get('dams', {}).get(dam, []):
                if (
                    sibling.get('relation', 'sibling') != 'sibling'
                    or not (sibling.get('netkeiba_id') or sibling.get('catalogue_id'))
                    or (identity and sibling.get('netkeiba_id') == identity)
                    or sibling.get('localId') == horse['id']
                    or sibling['name'] == horse['name']
                ):
                    continue
                if champion and not any(
                    e['grade'] in {'G1', 'GI', 'Jpn1', 'JpnI'} and e['finish'] == 1
                    for e in sibling['evidence']
                ):
                    continue
                reasons.append(('champion_sibling:' if champion else 'notable_sibling:') + sibling['name'])
        tier = 1
        performance = performance_reason(horse.get('achievement_class'), (winning_grades or {}).get(horse['id'], ()))
        if performance:
            if not reasons:
                tier = 2
            reasons.append(performance)
        if not reasons and horse['breeding_role'] == 'Progeny Record':
            tier = 3
            reasons.append('registered_broodmare')
        if reasons:
            entries.append(
                dict(
                    horse_id=horse['id'],
                    name=horse['name'],
                    netkeiba_id=identity,
                    dam_netkeiba_id=dam,
                    tier=tier,
                    reasons=reasons,
                )
            )
    return sorted(
        entries, key=lambda r: (r['tier'], 'registered_stallion' not in r['reasons'], r['horse_id'])
    )


def queue(root):
    data = root / 'data'
    horses = read(data / 'horses.json')
    winning_grades = {}
    for horse in horses:
        profile = data / 'horses' / f"{horse['id']}.json"
        if profile.exists():
            detail = read(profile)
            if detail['horse']['netkeiba_id'] != horse['netkeiba_id'] or detail['horse']['id'] != horse['id']:
                raise ValueError('race archive identity differs from the catalogue')
            winning_grades[horse['id']] = {
                race_grade(r) for r in detail['races'] if r.get('finish') == 1 and r.get('race_name')
            }
    return make_queue(horses, read(data / 'black_type_siblings.json'),
                      read(data / 'notable_siblings.json'), winning_grades)


def archive_url(horse):
    return CATALOG_ROOT + '?' + urlencode({'id': horse['netkeiba_id']})


def verify_archive(page, horse):
    identity = re.search(r'<meta property="og:url" content="https://db.netkeiba.com/horse/(\d+)/"', page)
    keyword = re.search(r'_data\.keyword\s*=\s*("(?:\\.|[^"\\])*")', page)
    if (
        not identity
        or identity[1] != horse['netkeiba_id']
        or not keyword
        or html.unescape(json.loads(keyword[1])) != horse['name']
    ):
        raise ValueError('archive_identity_unverified')


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.articles = {}
        self.end = False

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if values.get('id') in ('last_page', 'EmptyMessage'):
            self.end = True
        if tag != 'a' or not values.get('title'):
            return
        url = urlsplit(values.get('href', ''))
        query = parse_qs(url.query)
        article_id = query.get('no', [''])[0]
        if (
            url.hostname == 'news.sp.netkeiba.com'
            and query.get('pid') == ['news_view']
            and article_id.isdigit()
        ):
            self.articles[article_id] = values['title'].strip()


def scan_page(client, horse, number):
    # This is the public site's own "more news" request. Its keyword search also
    # returns relatives and namesakes, so every lead requires a second identity check.
    query = dict(
        pid='api_get_db_article_search2',
        keyword=horse['name'],
        limit=10,
        page=number,
        link_type='m',
        article_type='n',
        input='UTF-8',
        output='jsonp',
        article_type_category='horse',
        callback='news',
    )
    body = client.get(API + '?' + urlencode(query))
    wrapped = re.fullmatch(r'\s*news\((.*)\);?\s*', body, re.S)
    if not wrapped:
        raise ValueError('unexpected_archive_response')
    fragments = json.loads(wrapped[1])
    if not isinstance(fragments, list) or not all(isinstance(f, str) for f in fragments):
        raise ValueError('unexpected_article_list')
    parser = Links()
    parser.feed(''.join(fragments))
    if not parser.articles and not parser.end:
        raise ValueError('unrecognized_article_markup')
    return parser.articles, parser.end


def classify_titles(row, articles):
    merged = {lead['url']: lead for lead in row.get('candidates', [])}
    for article_id, title in articles.items():
        kinds = [topic for topic, pattern in TOPICS.items() if re.search(pattern, title)]
        if kinds:
            url = 'https://news.netkeiba.com/?pid=news_view&no=' + article_id
            match = 'named' if row['identity'][2] in title else 'archive_only'
            merged[url] = dict(
                merged.get(url, {}), url=url, headline=title, topics=kinds, identity_match=match
            )
    row['candidates'] = sorted(merged.values(), key=lambda lead: lead.get('identity_match') == 'archive_only')


def recheck(root):
    path = root / LEDGER
    with data_lock(path.parent):
        state = read(path)
        for row in state['horses'].values():
            ids = {article_id for page in row.get('article_pages', {}).values() for article_id in page}
            classify_titles(row, {i: state['article_titles'][i] for i in sorted(ids)})
        save_json(path, state)


def identity(row):
    return [row['horse_id'], row['netkeiba_id'], row['name'], row['dam_netkeiba_id']]


def scan(root, tier, limit, pages, client, restart=False, stallions_only=False, capture=False, performance=False, retry_errors=False):
    path = root / LEDGER
    path.parent.mkdir(parents=True, exist_ok=True)
    state = read(path) if path.exists() else {'horses': {}}
    records = state['horses']
    targets = [
        r
        for r in queue(root)
        if (any(reason in PERFORMANCE_REASONS for reason in r['reasons']) if performance else r['tier'] == tier)
        and (not stallions_only or 'registered_stallion' in r['reasons'])
    ]
    for r in targets:
        key = str(r['horse_id'])
        prior = records.get(key, {})
        if prior.get('identity') != identity(r):
            prior = {}
        records[key] = dict(prior, identity=identity(r), tier=r['tier'], reasons=r['reasons'])

    def order(r):
        status = records[str(r['horse_id'])]
        return (status.get('last_checked', ''), r['reasons'][0] != 'registered_stallion', r['horse_id'])

    def missing_pages(row):
        return sorted(int(n) for n in row.get('checked_pages', {}) if n not in row.get('article_pages', {}))

    selected = [
        r
        for r in sorted(targets, key=order)
        if (
            missing_pages(records[str(r['horse_id'])])
            if capture
            else restart
            or records[str(r['horse_id'])].get('status') not in ('archive_end', 'missing_identity')
        )
    ]
    if retry_errors:
        selected = [h for h in selected if records[str(h['horse_id'])].get('last_error')
                    or records[str(h['horse_id'])].get('revisit_error')]
    for horse in selected[:limit]:
        row = records[str(horse['horse_id'])]
        row['last_checked'] = datetime.now(JST).isoformat(timespec='seconds')
        if not re.fullmatch(r'\d{10}', horse['netkeiba_id'] or ''):
            row['status'] = 'missing_identity'
            save_json(path, state)
            continue
        row['archive_url'] = archive_url(horse)
        start = 1 if restart else row.get('next_page', 1)
        initial_status = row.get('status')
        visit = missing_pages(row)[:pages] if capture else range(start, start + pages)
        try:
            verify_archive(client.get(row['archive_url']), horse)
            for number in visit:
                articles, end = scan_page(client, horse, number)
                state.setdefault('article_titles', {}).update(articles)
                row.setdefault('article_pages', {})[str(number)] = list(articles)
                classify_titles(row, articles)
                row.setdefault('checked_pages', {})[str(number)] = len(articles)
                row.setdefault('group_headlines_checked', {})[str(number)] = row['last_checked'][:10]
                # Rechecking old pages never rewinds the running history cursor.
                if not capture:
                    was_end = initial_status == 'archive_end' and number < row.get('next_page', 1) - 1
                    row['next_page'] = max(row.get('next_page', 1), number + 1)
                    row['status'] = 'archive_end' if end or was_end else 'more_pages'
                    row.pop('revisit_error', None)
                row.pop('last_error', None)
                save_json(path, state)
                if end:
                    break
        except (SourceUnavailable, OSError, ValueError) as error:
            if (restart or capture) and initial_status in ('more_pages', 'archive_end'):
                row['status'] = initial_status
                row['revisit_error'] = str(error)[:220]
            else:
                row['status'] = 'source_unavailable'
                row['last_error'] = str(error)[:220]
        save_json(path, state)
        print(horse['horse_id'], horse['name'], row['status'], len(row.get('candidates', [])), flush=True)
    return Counter(records[str(h['horse_id'])].get('status', 'waiting') for h in targets)


def link_key(url):
    parts = urlsplit(url)
    query = parse_qs(parts.query)
    if parts.hostname in ('news.netkeiba.com', 'news.sp.netkeiba.com') and query.get('pid') == ['news_view']:
        number = query.get('no', [''])[0]
        if number.isdigit():
            return 'netkeiba-news:' + number
    return parts._replace(fragment='').geturl()


def editorial_url(url):
    if not isinstance(url, str) or not safe_web(url):
        return False
    parts = urlsplit(url)
    return parts.scheme == 'https' and parts.hostname != 'news.google.com'


def review_status(root):
    state = read(root / LEDGER)['horses']
    news = read(root / 'data/horse_news.json')['events']
    reports = {}
    links = {}
    for item in news:
        horse = str(item['horse_id'])
        if item['id'].startswith('history-'):
            reports.setdefault(horse, []).append(item['id'])
        for url in [item.get('source_url'), *item.get('supporting_sources', [])]:
            if url:
                links[horse, link_key(url)] = item['id']
    summary = []
    for horse, row in state.items():
        leads = row.get('candidates', [])
        pending = [c for c in leads if not c.get('review_note') and (horse, link_key(c['url'])) not in links]
        summary.append(
            dict(
                horse_id=int(horse),
                name=row['identity'][2],
                archive=row.get('status', 'waiting'),
                reviewed_events=reports.get(horse, []),
                leads=len(leads),
                pending=[c['url'] for c in pending if c.get('identity_match') != 'archive_only'],
                awaiting_identity=[c['url'] for c in pending if c.get('identity_match') == 'archive_only'],
                awaiting_event_date=[
                    c['url'] for c in leads if c.get('review_decision') == 'date_unconfirmed'
                ],
            )
        )
    return summary


def record_decision(root, horse_id, url, note, decision='dismissed'):
    path = root / LEDGER
    if not note.strip():
        raise ValueError('an editorial reason is required')
    with data_lock(path.parent):
        state = read(path)
        row = state['horses'].get(str(horse_id), {})
        candidate = next((c for c in row.get('candidates', []) if link_key(c['url']) == link_key(url)), None)
        if candidate is None:
            raise ValueError('unknown horse/article candidate')
        candidate['review_decision'] = decision
        candidate['review_note'] = note.strip()
        candidate['last_reviewed'] = datetime.now(JST).date().isoformat()
        save_json(path, state)


def ingest(root, reviewed, today):
    # Hold the same lock as the live editors through deduplication and propagation.
    with data_lock(root / 'data'):
        added = _insert(root / 'data', reviewed_records(root, reviewed, today))
        build(root, today.isoformat())
    return added


def reviewed_records(root, reviewed, today):
    # Scan priority is not an editorial eligibility rule. A verified newspaper
    # interview can refer to any catalogued runner with a stable identity.
    targets = {r['id']: r for r in read(root / 'data/horses.json')}
    known = read(root / 'data/horse_news.json')['events']

    def fact_key(row):
        return (
            row['horse_id'],
            row.get('event_date') or row.get('date'),
            row.get('event_kind') or '',
            row['title'].strip(),
        )

    facts = {fact_key(r) for r in known}
    seen = {
        (r['horse_id'], link_key(u), r.get('event_date') or r.get('date'))
        for r in known
        for u in [r['source_url'], *r.get('supporting_sources', [])]
    }
    entries = []
    for item in reviewed:
        h = targets.get(item['horse_id'])
        if not h or not h['netkeiba_id'] or h['netkeiba_id'] != item['netkeiba_id']:
            raise ValueError('review does not match catalogue identity')
        kind = item.get('date_kind', 'event')
        if kind not in ('event', 'publication'):
            raise ValueError('unknown archive date kind')
        publication = kind == 'publication'
        if publication and (item.get('event_date') is not None or item.get('event_kind') != 'reported_update'):
            raise ValueError('publication-only reports cannot assert a dated milestone')
        day = item.get('published_at' if publication else 'event_date')
        if not day:
            raise ValueError('check event and publication dates')
        when = date.fromisoformat(day)
        pub = date.fromisoformat(item['published_at']) if item.get('published_at') is not None else None
        if (
            when > today
            or (pub is not None and not when <= pub <= today)
            or when.isoformat() != day
            or (pub is not None and pub.isoformat() != item['published_at'])
        ):
            raise ValueError('check event and publication dates')
        url = item['source_url']
        extra = item.get('supporting_sources', [])
        if (
            not editorial_url(url)
            or not isinstance(extra, list)
            or not all(map(editorial_url, extra))
            or item['event_kind'] not in {*TOPICS, *EDITORIAL_KINDS}
            or any(
                not item.get(k, '').strip()
                for k in ('date_evidence', 'identity_evidence', 'source_name', 'title')
            )
        ):
            raise ValueError('review needs an original source, identity, actual date and a news topic')
        key = (h['id'], link_key(url), day)
        fact = fact_key(dict(item, date=day))
        if key in seen or fact in facts:
            continue
        seen.update((h['id'], link_key(u), day) for u in [url, *extra])
        facts.add(fact)
        article = sha256(f"{h['netkeiba_id']}:{link_key(url)}:{when}".encode()).hexdigest()[:20]
        entry = {
            k: item[k]
            for k in (
                'horse_id',
                'netkeiba_id',
                'source_url',
                'source_name',
                'title',
                'event_kind',
                'identity_evidence',
                'date_evidence',
            )
        }
        if not publication:
            entry['event_date'] = day
        if pub is not None:
            entry['published_at'] = pub.isoformat()
        if extra:
            entry['supporting_sources'] = list(
                dict.fromkeys(u for u in extra if link_key(u) != link_key(url))
            )
        entry.update(
            id='history-' + article,
            date=when.isoformat(),
            date_kind=kind,
            category='career' if item['event_kind'] in CAREER_KINDS else 'news',
            date_basis='按原文刊发日期，未确定具体发生日。' if publication else '按来源记载的事件日期。',
            verified_at=today.isoformat(),
            historical=(today - when).days > 30,
        )
        entries.append(entry)
    return entries


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='cmd', required=True)
    commands.add_parser('queue')
    commands.add_parser('recheck', help='apply the current topics to cached archive titles offline')
    commands.add_parser(
        'status', help='list archive coverage, published reports and unresolved leads per horse'
    )
    reject = commands.add_parser(
        'review-lead', aliases=['dismiss'], help='record a review decision on an archived candidate'
    )
    reject.add_argument(
        '--decision',
        choices=('dismissed', 'duplicate', 'support', 'verified', 'date_unconfirmed'),
        default='dismissed',
    )
    reject.add_argument('horse_id', type=int)
    reject.add_argument('url')
    reject.add_argument('note')
    run = commands.add_parser('scan')
    run.add_argument('--stallions', action='store_true', help='restrict this visit to registered stallions')
    run.add_argument('--retry-errors', action='store_true', help='retry only unavailable archives or failed revisits')
    run.add_argument('--performance', action='store_true', help='include graded, Listed, open and three-win class winners across tiers')
    run.add_argument('--tier', type=int, choices=(1, 2, 3), default=1)
    run.add_argument('--limit', type=int, default=5)
    run.add_argument('--pages', type=int, default=2, help='page budget per horse in this visit')
    replay = run.add_mutually_exclusive_group()
    replay.add_argument(
        '--capture', action='store_true', help='cache uncaptured pages of previously visited archives'
    )
    replay.add_argument(
        '--restart', action='store_true', help='revisit archive heads while retaining previous leads'
    )
    publish = commands.add_parser('ingest')
    publish.add_argument('reviewed', type=Path)
    args = parser.parse_args()
    if args.cmd == 'queue':
        print(json.dumps(queue(ROOT), ensure_ascii=False, indent=2))
    elif args.cmd == 'recheck':
        recheck(ROOT)
    elif args.cmd == 'status':
        print(json.dumps(review_status(ROOT), ensure_ascii=False, indent=2))
    elif args.cmd in ('review-lead', 'dismiss'):
        record_decision(ROOT, args.horse_id, args.url, args.note, args.decision)
    elif args.cmd == 'scan':
        if not 1 <= args.limit <= 100 or not 1 <= args.pages <= 20:
            parser.error('limit must be 1–100 and pages must be 1–20')
        directory = (ROOT / LEDGER).parent
        directory.mkdir(parents=True, exist_ok=True)
        client = Client(min_interval=2, opener=build_opener(NoRedirect()).open)
        with data_lock(directory):
            print(
                scan(
                    ROOT,
                    args.tier,
                    args.limit,
                    args.pages,
                    client,
                    args.restart,
                    args.stallions,
                    args.capture,
                    args.performance,
                    args.retry_errors,
                )
            )
    else:
        print('added', ingest(ROOT, read(args.reviewed), datetime.now(JST).date()))


if __name__ == '__main__':
    main()
