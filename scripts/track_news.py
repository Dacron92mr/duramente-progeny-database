"""Collect news leads for every catalogue horse, then replay or review them on the latest checkout."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from http.client import HTTPException
import json
import os
from pathlib import Path
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit

from build_updates import build, save
from news_kinds import EDITORIAL_KINDS
from x_watch import watch_batch
from news_names import validate_brief
from news_rating import DECISIONS, assess, bucket, decision_key, record_decision, score_post
from news_feeds import (
    PUBLISHERS,
    JST,
    catalog_names,
    farm_index_entries,
    feed_settings,
    fetch,
    jra_entries,
    lead_id,
    match_entry,
    matchers,
    rss_entries,
    safe_web,
    search_url,
    x_permalink,
)

ROOT = Path(__file__).resolve().parents[1]
MEDIA_QUEUE = '.github/sync/media_candidates.json'


def read(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    save(path, json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def checked_feed(job, download):
    # Count a search window once, even if a transient failure needs a second request.
    # Never retry access restrictions, invalid feeds or optional private bridges.
    delays = (2, 8) if job['key'] == 'keywords' else ()
    for attempt in range(len(delays) + 1):
        try:
            if job['key'] == 'x_watch':
                return farm_index_entries(job['handle'], download), '', attempt
            body = download(job['url'])
            entries = jra_entries(body) if job['label'] == 'JRA' else rss_entries(body)
            return entries, '', attempt
        except (ValueError, OSError, HTTPException, SyntaxError) as exc:
            transient = (exc.code in (408, 500, 502, 503, 504) if isinstance(exc, HTTPError)
                         else isinstance(exc, (OSError, HTTPException)))
            if not transient or attempt == len(delays):
                error = 'HTTP ' + str(exc.code) if isinstance(exc, HTTPError) else type(exc).__name__
                return [], error, attempt
            time.sleep(delays[attempt])


def checked_jobs(jobs, pool, download):
    # One index host, one policy check. Don't fan out profile requests or
    # continue down the watchlist through a rate limit. Media/RSS are independent.
    regular = [job for job in jobs if job['key'] != 'x_watch']
    yield from zip(regular, pool.map(lambda job: checked_feed(job, download), regular))
    cache = {}
    stopped = ''

    def profile_download(url):
        if url not in cache:
            if cache and download is fetch:
                time.sleep(2)
            cache[url] = download(url)
        return cache[url]

    for job in jobs:
        if job['key'] != 'x_watch':
            continue
        result = ([], stopped, 0) if stopped else checked_feed(job, profile_download)
        if result[1] in ('HTTP 401', 'HTTP 403', 'HTTP 429') or not cache:
            stopped = result[1] or 'policy unavailable'
        yield job, result


def collect(root, raw_x='', *, download=fetch, now=None, days=7, horse_ids=None):
    fixed_time = now is not None
    now = (now or datetime.now(JST)).astimezone(JST)
    start = now.date() - timedelta(days=days - 1)
    horses = read(root / 'data/horses.json', [])
    news = read(root / 'data/horse_news.json', {})['events']
    names = catalog_names(horses, news)
    if horse_ids:
        unknown = set(horse_ids) - names.keys()
        if unknown:
            raise ValueError('unknown horse IDs: ' + str(sorted(unknown)))
        names = {k: v for k, v in names.items() if k in horse_ids}
    if not names or days < 1:
        raise ValueError('invalid catalogue or lookback')
    patterns = matchers(names)
    ids = sorted(names)
    jobs = [dict(key='media', label=name, url=url, members=ids) for name, url in PUBLISHERS.items()]
    groups = [ids[i : i + 8] for i in range(0, len(ids), 8)]

    def keyword_job(group):
        terms = [term for hid in group for term in names[hid]]
        return dict(
            key='keywords', label='Google News JP', url=search_url(terms, start, now.date()), members=group
        )

    jobs.extend(keyword_job(group) for group in groups)
    try:
        bridges = feed_settings(raw_x)
        config_error = False
    except ValueError:
        bridges, config_error = [], True
    jobs.extend(
        dict(key='x_rss', label='X RSS ' + str(i), url=url, members=ids) for i, url in enumerate(bridges, 1)
    )

    stats = {k: dict(attempts=0, ok=0, entries=0, matched=0) for k in ('media', 'keywords', 'x_rss')}
    # Independent of private RSS configuration. Keep the publisher scope out of
    # ordinary horse-name queries, where a shorthand could refer to anything.
    from ingest_x_news import archived_statuses
    watches = watch_batch(names, now, targeted=bool(horse_ids))
    known_posts = archived_statuses(news) if watches else set()
    if watches:
        stats['x_watch'] = dict(attempts=0, ok=0, entries=0, matched=0)
        jobs.extend(dict(key='x_watch', label='@' + handle, handle=handle, members=members)
                    for handle, members in watches.items())
    checks, media, social, queried = [], {}, {}, set()
    with ThreadPoolExecutor(max_workers=3) as pool:
        while jobs:
            followups = []
            for job, (entries, error, retries) in checked_jobs(jobs, pool, download):
                key = job['key']
                state = stats[key]
                state['attempts'] += 1
                state['entries'] += len(entries)
                item = dict(source=job['label'], entries=len(entries), error=error)
                if retries:
                    item['retries'] = retries
                    state['retries'] = state.get('retries', 0) + retries
                if key == 'keywords':
                    item['horse_ids'] = job['members']
                checks.append(item)
                if error:
                    continue
                state['ok'] += 1
                if key == 'keywords':
                    queried.update(job['members'])
                    if len(entries) >= 95 and len(job['members']) > 1:
                        group = job['members']
                        mid = len(group) // 2
                        followups.extend(keyword_job(part) for part in (group[:mid], group[mid:]))
                # Keyword results must actually name a horse, including when a feed ignores OR terms.
                relevant = {hid: patterns[hid] for hid in job['members']}
                for entry in entries:
                    published = entry['published_at'] or ''
                    if published and (
                        (key != 'x_rss' and published[:10] < start.isoformat())
                        or published[:10] > now.date().isoformat()
                        or (len(published) > 10 and datetime.fromisoformat(published) > now)
                    ):
                        continue
                    if key == 'x_watch':
                        url = entry['url']
                        if all((hid, url.rsplit('/', 1)[1]) in known_posts for hid in job['members']):
                            continue
                        # Original oEmbed text and author are required even when an
                        # index claims a match. Reuse RSS deduplication and backoff.
                        social.setdefault(url, dict(url=url, source_text='', horse_ids=[],
                                                    published_at=published[:10], watch=True))
                        state['matched'] += 1
                        continue
                    matches, topics = match_entry(entry, relevant)
                    if key == 'x_rss':
                        url = x_permalink(entry, job['url'])
                        if not url:
                            continue
                        social[url] = dict(
                            url=url,
                            source_text=(entry['title'] + ' ' + entry['text']).strip()[:600],
                            horse_ids=matches,
                            published_at=published[:10],
                        )
                    else:
                        if not matches or not topics or not entry['title']:
                            continue
                        url = entry['url']
                        row = media.setdefault(
                            url,
                            dict(
                                id=lead_id(url),
                                source_url=url,
                                title=entry['title'],
                                source_name=entry['source'] or job['label'],
                                published_at=published[:10],
                                horse_ids=[],
                                topics=[],
                                discovered_via=key,
                            ),
                        )
                        row['horse_ids'] = sorted(set(row['horse_ids']) | set(matches))
                        row['topics'] = sorted(set(row['topics']) | set(topics))
                    state['matched'] += 1
            jobs = followups
    if config_error:
        stats['x_rss']['attempts'] = 1
        checks.append(dict(source='X RSS', error='invalid configuration', entries=0))
    labels = {'media': '媒体、牧场与马术机构', 'keywords': 'Google News JP', 'x_rss': 'X RSS',
              'x_watch': 'X 关注账号'}
    sources = []
    for key, s in stats.items():
        status = (
            'not_configured'
            if not s['attempts']
            else 'ok' if s['ok'] == s['attempts'] else 'partial' if s['ok'] else 'failed'
        )
        detail = (
            '可选来源，尚未配置'
            if status == 'not_configured'
            else f"{s['ok']}/{s['attempts']} 个检索窗口返回 · {s['matched']} 次匹配"
        )
        if key == 'x_rss' and status != 'not_configured':
            detail = f"{s['ok']}/{s['attempts']} 个订阅响应 · {s['matched']} 条原帖链接"
        if key == 'x_watch':
            accounts = '、'.join('@' + name for name in watches)
            detail = f"{accounts} · {s['ok']}/{s['attempts']} 个公开索引返回 · {s['matched']} 条待比对链接"
        if key == 'media':
            detail += '。' + '、'.join(
                r['source'] + ('（未取得）' if r['error'] else '')
                for r in checks
                if r['source'] in PUBLISHERS
            )
        if key == 'keywords':
            if s.get('retries'):
                detail += f" · 重试 {s['retries']} 次"
            failures = sorted({r['error'] for r in checks if r.get('horse_ids') and r['error']})
            if failures:
                detail += ' · 未返回原因 ' + '、'.join(failures)
        sources.append(dict(key=key, name=labels[key], status=status, detail=detail, **s))
    return dict(
        finished_at=(now if fixed_time else datetime.now(JST)).isoformat(),
        start=start.isoformat(),
        end=now.date().isoformat(),
        scanned_horses=len(ids),
        keyword_horses=len(queried),
        sources=sources,
        checks=checks,
        media=list(media.values()),
        x=list(social.values()),
    )


def candidates(root):
    """Names for discovery may include a documented riding name, never search-only nicknames."""
    from ingest_x_news import riding_aliases
    horses = read(root / 'data/horses.json', [])
    catalog = read(root / 'data/horse_news.json', {})['events']
    aliases = riding_aliases(horses, catalog)
    return {h['id']: dict(h, riding_names=aliases.get(h['id'], ())) for h in horses}


def merge_media(root, entries):
    catalog = read(root / 'data/horse_news.json', {})['events']
    known = {
        (e['horse_id'], url)
        for e in catalog
        for url in [e['source_url'], *e.get('supporting_sources', []), e.get('discovery_url')]
    }
    previous = read(root / MEDIA_QUEUE, {'items': []})
    resolved = previous.get('resolved', {})
    queue = {r['id']: r for r in previous['items']}
    before = set(queue)
    for row in entries:
        if row['id'] not in queue:
            queue[row['id']] = dict(row)
        else:
            prior = queue[row['id']]
            prior['horse_ids'] = sorted(set(prior['horse_ids']) | set(row['horse_ids']))
            prior['topics'] = sorted(set(prior['topics']) | set(row['topics']))
    # On replay, an article already reviewed for one horse may still be about another.
    result = []
    roster = candidates(root)
    log = read(root / DECISIONS, {})
    initial = len(log)
    for row in queue.values():
        ratings = {}
        for hid in row['horse_ids']:
            if ((hid, row['source_url']) in known or hid in resolved.get(row['id'], [])
                    or decision_key(row, hid) in log):
                continue
            rating = assess(row, roster[hid], catalog)
            if rating['status'] == 'auto_rejected':
                record_decision(log, row, hid, rating)
            else:
                ratings[str(hid)] = rating
        if ratings:
            result.append(bucket(dict(row, horse_ids=list(map(int, ratings))), ratings))
    if len(log) != initial:
        write(root / DECISIONS, log)
    previous['items'] = sorted(result, key=lambda r: (-r['score'], r['id']))
    write(root / MEDIA_QUEUE, previous)
    return len({r['id'] for r in result} - before), len(result)


def rescore(root):
    """Reclassify both existing queues without a network request or a public news write."""
    from ingest_x_news import data_lock, refresh_pending_count
    from collections import Counter
    data = root / 'data'
    with data_lock(data):
        before = set(read(root / DECISIONS, {}))
        merge_media(root, [])
        roster = candidates(root)
        events = read(data / 'horse_news.json', {})['events']
        log = read(root / DECISIONS, {})
        pending = read(data / 'horse_news_pending.json', {'items': []})
        pending['items'] = [kept for r in pending['items'] if (kept := score_post(r, roster, events, log))]
        if set(log) != before:
            write(root / DECISIONS, log)
        write(data / 'horse_news_pending.json', pending)
        refresh_pending_count(data, pending['items'])
        rows = read(root / MEDIA_QUEUE, {})['items'] + pending['items']
        return dict(Counter(r.get('status', 'awaiting_source') for r in rows),
                    auto_rejected=len(set(log) - before))


def reject(root, key, horse_id, reason, *, second=None, status=None):
    """Resolve only the reviewed horse. Siblings and shared posts remain independent."""
    from ingest_x_news import data_lock, refresh_pending_count
    if not reason.strip():
        raise ValueError('provide a review reason')
    path = root / ('data/horse_news_pending.json' if key.startswith('x-') else MEDIA_QUEUE)
    with data_lock(root / 'data'):
        log = read(root / DECISIONS, {})
        if f'{key}:{horse_id}' in log:
            return 'duplicate'
        state = read(path, {'items': []})
        row = next((r for r in state['items'] if r['id'] == key), None)
        if not row or str(horse_id) not in row.get('ratings', {}):
            raise ValueError('unknown candidate and horse')
        first = row['ratings'].pop(str(horse_id))
        second = second or assess(row, candidates(root).get(horse_id, {}),
                        read(root / 'data/horse_news.json', {})['events'], reject_reason=reason)
        record_decision(log, row, horse_id, first, second=second, reason=reason, status=status)
        if not row['ratings']:
            state['items'].remove(row)
        else:
            field = 'unreviewed_horse_ids' if key.startswith('x-') else 'horse_ids'
            row[field] = list(map(int, row['ratings']))
            row.update(bucket(row, row['ratings']))
        write(root / DECISIONS, log)
        write(path, state)
        refresh_pending_count(root / 'data', read(root / 'data/horse_news_pending.json', {'items': []})['items'])
    return 'rejected'


def apply(root, scan):
    from ingest_x_news import data_lock

    data = root / 'data'
    with data_lock(data):
        added, media_count = merge_media(root, scan['media'])
    statuses = {}
    sources = [dict(row) for row in scan['sources']]
    active = {s['key']: s for s in sources if s['key'] in ('x_rss', 'x_watch') and s['status'] != 'not_configured'}
    if active:
        from rss_backlog import advance

        statuses, queues = advance(root, scan['x'], scan['finished_at'])
        for key, source in active.items():
            unavailable, remaining = queues[key]
            if unavailable:
                source['status'] = 'partial'
                source['detail'] += f' · {unavailable} 条原帖有待核对'
            if remaining:
                source['detail'] += f' · {remaining} 条待查原文'
    results = [s['status'] for s in sources if s['status'] != 'not_configured']
    state = (
        'success'
        if all(s == 'ok' for s in results)
        else 'failed' if all(s == 'failed' for s in results) else 'partial'
    )
    finished = scan['finished_at']
    with data_lock(data):
        old = read(data / 'news_sync_meta.json', {})
        pending = read(data / 'horse_news_pending.json', {'items': []})['items']
        media_count = len(read(root / MEDIA_QUEUE, {'items': []})['items'])
        latest = not old.get('last_attempt_at') or datetime.fromisoformat(finished) >= datetime.fromisoformat(
            old['last_attempt_at']
        )
        meta = dict(old)
        if latest:
            meta.update(
                last_attempt_at=finished,
                last_attempt_status=state,
                sources=sources,
                scanned_horses=scan['scanned_horses'],
                keyword_horses=scan['keyword_horses'],
            )
        success = meta.get('last_success_at')
        if state == 'success' and (
            not success or datetime.fromisoformat(finished) > datetime.fromisoformat(success)
        ):
            success = finished
        meta.update(last_success_at=success, pending_count=media_count + len(pending))
        write(data / 'news_sync_meta.json', meta)
    return dict(
        media_added=added, media_pending=media_count, x=dict(statuses), x_pending=len(pending), status=state
    )


def review(
    root,
    key,
    horse_id,
    summary,
    event_date='',
    publication_only=False,
    source_url='',
    published_at='',
    source_name='',
    event_kind='reported_update',
    *, defer_build=False,
):
    from ingest_x_news import data_lock, upsert_news

    queue_state = read(root / MEDIA_QUEUE, {'items': []})
    queue = queue_state['items']
    existing = read(root / 'data/horse_news.json', {})['events']
    if f'{key}:{horse_id}' in read(root / DECISIONS, {}) or horse_id in queue_state.get('resolved', {}).get(key, []) or any(
        e.get('discovery_id') == key and e['horse_id'] == horse_id for e in existing
    ):
        if not defer_build:
            build(root, datetime.now(JST).date().isoformat())
            finish_review(root)
        return 'duplicate'
    row = next((r for r in queue if r['id'] == key), None)
    if not row or horse_id not in row['horse_ids']:
        raise ValueError('choose one of the candidate horse IDs')
    if event_kind not in EDITORIAL_KINDS:
        raise ValueError('unknown verified event kind')
    if not summary.strip() or bool(event_date) == bool(publication_only):
        raise ValueError('provide a summary and either the actual event date or publication-only')
    pub = published_at or row['published_at']
    url = source_url or row['source_url']
    if not safe_web(url) or urlsplit(url).scheme != 'https' or urlsplit(url).hostname in {'news.google.com', 'news.yahoo.co.jp'}:
        raise ValueError('enter the original publisher URL after checking the article')
    day = date.fromisoformat(pub if publication_only else event_date)
    today = datetime.now(JST).date()
    if day > today or (pub and (date.fromisoformat(pub) < day or date.fromisoformat(pub) > today)):
        raise ValueError('check publication and event date; future plans belong in the summary')
    h = next(h for h in read(root / 'data/horses.json', []) if h['id'] == horse_id)
    if (
        source_url
        and urlsplit(source_url).hostname != urlsplit(row['source_url']).hostname
        and not source_name.strip()
    ):
        raise ValueError('name the publisher of the verified original')
    validate_brief(summary, h, catalogue=read(root / 'data/horses.json', []))
    if urlsplit(url).hostname in ('x.com','twitter.com','www.x.com','www.twitter.com'):
        raise ValueError('verify X originals via the X importer')
    first = row.get('ratings', {}).get(str(horse_id)) or assess(row, h, existing)
    second = assess(row, h, existing, checked=summary, evidence=True)
    if second['status'] != 'auto_ready':
        return reject(root, key, horse_id, '复核后未达到发布分数', second=second)
    entry = dict(
        id=f'{lead_id(url)}-{horse_id}',
        horse_id=horse_id,
        netkeiba_id=h.get('netkeiba_id'),
        title=summary.strip(),
        category='news',
        event_kind=event_kind,
        date=day.isoformat(),
        source_url=url,
        source_name=source_name.strip() or row['source_name'],
        verified_at=today.isoformat(),
        published_at=pub,
        historical=(today - day).days > 30,
        discovery_id=key,
        discovery_url=row['source_url'],
        date_kind='publication' if publication_only else 'event',
        date_basis='按报道发布日期，具体发生日未披露。' if publication_only else '按来源披露的实际发生日期。',
    )
    if not h.get('netkeiba_id'):
        entry['catalog_identity'] = {k: h[k] for k in ('name', 'dam', 'foal_birth_date')}
    if event_date:
        entry['event_date'] = day.isoformat()
    duplicate = any(
        e['horse_id'] == horse_id
        and url in (e['source_url'], *e.get('supporting_sources', []))
        and (e.get('event_date') or e.get('date') or e.get('published_at')) == day.isoformat()
        for e in existing
    )
    if duplicate:
        with data_lock(root / 'data'):
            state = read(root / MEDIA_QUEUE, {'items': []})
            resolved = state.setdefault('resolved', {})
            resolved[key] = sorted(set(resolved.get(key, [])) | {horse_id})
            write(root / MEDIA_QUEUE, state)
        inserted = 0
    else:
        inserted = upsert_news(root / 'data', [entry])
    with data_lock(root / 'data'):
        log = read(root / DECISIONS, {})
        record_decision(log, row, horse_id, first, second=second, reason='verified_original',
                        status='published' if inserted else 'duplicate', url=url)
        write(root / DECISIONS, log)
    if not defer_build:
        build(root, today.isoformat())
        finish_review(root)
    return 'published' if inserted else 'duplicate'


def corroborate(root, key, horse_id, existing_id, source_url='', *, defer_build=False):
    """Attach the checked original to an existing event without publishing the same fact twice."""
    from ingest_x_news import data_lock

    data = root / 'data'
    with data_lock(data):
        state = read(root / MEDIA_QUEUE, {'items': []})
        candidate = next((r for r in state['items'] if r['id'] == key and horse_id in r['horse_ids']), None)
        news = read(data / 'horse_news.json', {})
        entry = next(
            (e for e in news['events'] if e['horse_id'] == horse_id and e['id'] == existing_id), None
        )
        if not entry:
            raise ValueError('choose an existing event for the same horse')
        links = [entry['source_url'], *entry.get('supporting_sources', [])]
        if candidate:
            url = source_url or candidate['source_url']
            if (
                not safe_web(url)
                or urlsplit(url).scheme != 'https'
                or urlsplit(url).hostname in {'news.google.com', 'news.yahoo.co.jp'}
            ):
                raise ValueError('verify and provide the original publisher URL')
            changed = url not in links
            if changed:
                entry.setdefault('supporting_sources', []).append(url)
                write(data / 'horse_news.json', news)
            log = read(root / DECISIONS, {})
            first = candidate.get('ratings', {}).get(str(horse_id))
            if first:
                record_decision(log, candidate, horse_id, first, status='corroborated', reason=existing_id, url=url)
                write(root / DECISIONS, log)
            if url != candidate['source_url']:
                resolutions = state.setdefault('resolved', {})
                resolutions[key] = sorted(set(resolutions.get(key, [])) | {horse_id})
                write(root / MEDIA_QUEUE, state)
        elif key in {lead_id(link) for link in links} or (
            source_url in links and horse_id in state.get('resolved', {}).get(key, [])
        ):
            changed = False
        else:
            raise ValueError('choose a matching media candidate')
    if not defer_build:
        build(root, datetime.now(JST).date().isoformat())
        finish_review(root)
    return 'corroborated' if changed else 'duplicate'


def finish_review(root):
    from ingest_x_news import data_lock

    data = root / 'data'
    with data_lock(data):
        _, count = merge_media(root, [])
        meta = read(data / 'news_sync_meta.json', {})
        if meta:
            meta['pending_count'] = count + len(
                read(data / 'horse_news_pending.json', {'items': []})['items']
            )
            write(data / 'news_sync_meta.json', meta)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('rescore')
    exclude = commands.add_parser('reject')
    exclude.add_argument('--candidate', required=True)
    exclude.add_argument('--horse-id', type=int, required=True)
    exclude.add_argument('--reason', required=True)
    scan = commands.add_parser('collect')
    scan.add_argument('--out', required=True, type=Path)
    scan.add_argument('--days', type=int, default=7)
    scan.add_argument('--horse-id', action='append', type=int)
    commit = commands.add_parser('apply')
    commit.add_argument('--input', required=True, type=Path)
    support = commands.add_parser('corroborate')
    support.add_argument('--candidate', required=True)
    support.add_argument('--horse-id', required=True, type=int)
    support.add_argument('--existing-id', required=True)
    support.add_argument('--source-url', default='')
    edit = commands.add_parser('review')
    edit.add_argument('--candidate', required=True)
    edit.add_argument('--horse-id', required=True, type=int)
    edit.add_argument('--summary', required=True)
    edit.add_argument('--source-url', default='')
    edit.add_argument('--source-name', default='')
    edit.add_argument('--event-kind', choices=EDITORIAL_KINDS, default='reported_update')
    edit.add_argument('--published-at', default='')
    timing = edit.add_mutually_exclusive_group(required=True)
    timing.add_argument('--event-date', default='')
    timing.add_argument('--publication-only', action='store_true')
    args = parser.parse_args()
    if args.command == 'collect':
        result = collect(
            args.root, os.environ.get('TWITTER_RSS_FEEDS', ''), days=args.days, horse_ids=args.horse_id
        )
        write(args.out, result)
        result = {k: result[k] for k in ('start', 'end', 'scanned_horses', 'keyword_horses', 'sources')}
    elif args.command == 'rescore':
        result = rescore(args.root)
    elif args.command == 'reject':
        result = reject(args.root, args.candidate, args.horse_id, args.reason)
    elif args.command == 'apply':
        result = apply(args.root, read(args.input, {}))
    elif args.command == 'corroborate':
        result = corroborate(args.root, args.candidate, args.horse_id, args.existing_id, args.source_url)
    else:
        result = review(
            args.root,
            args.candidate,
            args.horse_id,
            args.summary,
            args.event_date,
            args.publication_only,
            args.source_url,
            args.published_at,
            args.source_name,
            args.event_kind,
        )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
