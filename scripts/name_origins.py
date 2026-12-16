"""One-off, resumable netkeiba name-origin review. Never run by scheduled syncs.

fetch --progress /path/outside/repo.json --limit 25
apply --progress /path/outside/repo.json --translations /path/outside/reviewed.json

The private translations file maps catalogue IDs to reviewed name, netkeiba_id,
name_origin_ja (copied exactly from progress) and name_origin_zh. Where the
profile has an explicit empty cell, a hand-verified JRA transcription instead
includes jra_url and checked_at. Only approved pairs are published. The compact list and the news stream stay untouched.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import ssl
import tempfile
import time
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener

from sync_sources import Tables, SourceAccessChallenge, clean, identity
from weekly_sync import Client, SourceUnavailable, publish_stage

ROOT = Path(__file__).resolve().parents[1]
LABELS = {'馬名の意味', '馬名由来', '馬名の由来'}


class StopRedirect(HTTPRedirectHandler):
    """Do not send the database request to another endpoint, including login."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        to = urlsplit(newurl)
        raise SourceUnavailable(f'HTTP {code} to {to.hostname}{to.path}. Stopped before following redirect.')


def profile_url(horse):
    number = horse.get('netkeiba_id')
    if not number:
        return None
    if not re.fullmatch(r'[0-9]{10}', number):
        raise ValueError('Invalid netkeiba ID')
    return f'https://db.sp.netkeiba.com/horse/{number}/'


def parse_origin(raw, horse):
    # Some UTF-8 pages contain legacy bytes in an unrelated comments script.
    # Never accept decoding errors in any field we use.
    page = raw.decode('utf-8', errors='replace')
    identity(page, horse)
    canonical = 'https://db.netkeiba.com/horse/' + horse['netkeiba_id'] + '/'
    if not re.search(r'<link\b[^>]*rel=["\']canonical["\'][^>]*href=["\']' +
                     re.escape(canonical) + r'["\']', page, re.I):
        raise ValueError('Unexpected canonical horse ID')
    parser = Tables()
    parser.feed(page)
    for table in parser.tables:
        rows = [(clean(r[0]['text']), r[1]['text'].strip()) for r in table['rows'] if len(r) == 2]
        fields = dict(rows)
        if '生年月日' not in fields or '父' not in fields:
            continue
        if clean(fields['父']) != 'ドゥラメンテ' or not clean(fields['生年月日']).startswith(str(horse['birth_year'])+'年'):
            raise ValueError('Sire or birth year mismatch')
        values = [v for k,v in rows if k in LABELS]
        if len(values) != 1:
            raise ValueError('Missing or ambiguous origin field')
        meaning = values[0]
        if '\ufffd' in meaning or len(meaning) > 250:
            raise ValueError('Invalid origin text')
        return '' if clean(meaning) in ('', '-', '--', '―', '—', '未登録') else meaning
    raise ValueError('Missing profile table')


def read(path):
    return path.read_text(encoding='utf-8')


def save(path, value):
    tmp = path.with_suffix('.part')
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    tmp.replace(path)


def checked(horse, meaning):
    return dict(name=horse['name'], netkeiba_id=horse.get('netkeiba_id'),
                source_url=profile_url(horse), checked_at=datetime.now(timezone.utc).isoformat(timespec='seconds'),
                status=('found' if meaning else 'empty') if profile_url(horse) else 'no_id',
                name_origin_ja=meaning)


def matches(record, horse):
    return (record.get('netkeiba_id') == horse.get('netkeiba_id') and
            record.get('name') == horse['name'] and record.get('source_url') == profile_url(horse))


def fetch(horses, progress, limit, client):
    cache = json.loads(read(progress)) if progress.exists() else {}
    count = 0
    errors = 0
    for horse in horses:
        key = str(horse['id'])
        previous = cache.get(key)
        if previous:
            if not matches(previous, horse):
                raise ValueError(f'Catalogue changed for {key}, review progress first')
            if previous['status'] in ('empty', 'found', 'no_id'):
                continue
        url = profile_url(horse)
        if not url:
            row = checked(horse, '')
        else:
            if count >= limit:
                break
            # The shared client handles robots, request spacing and HTTP errors.
            # Never retry a restriction or challenge, even for a different horse.
            try:
                data = client.get(url, binary=True)
            except URLError as exc:
                # One delayed reconnect on connection timeout or dropped TLS. Never retry HTTP
                # failures, robots, redirections, certificate errors or challenges.
                if not isinstance(exc.reason, (ssl.SSLEOFError, TimeoutError)):
                    raise
                print(f'{key}: Connection lost, pausing 45s before one reconnect', flush=True)
                time.sleep(45)
                data = client.get(url, binary=True)
            count += 1
            try:
                row = checked(horse, parse_origin(data, horse))
                errors = 0
            except SourceAccessChallenge:
                raise
            except ValueError as exc:
                errors += 1
                row = dict(checked(horse, ''), status='review', error=str(exc))
        cache[key] = row
        save(progress, cache)
        if count % 25 == 0 or count <= 5 or errors:
            print(len(cache), key, row['status'], row.get('error', ''), Counter(x['status'] for x in cache.values()), flush=True)
        if errors >= 3:
            raise ValueError('Three consecutive invalid profiles, stopping for review')
    return Counter(x['status'] for x in cache.values())


def apply(root, progress, translations):
    """Validate the entire batch before replacing any file. Replays are no-ops."""
    horses = {str(h['id']): h for h in json.loads(read(root/'data/horses.json'))}
    changed = 0
    with tempfile.TemporaryDirectory() as directory:
        stage = Path(directory)
        target = stage/'data/horses'
        target.mkdir(parents=True)
        for key, review in translations.items():
            row = progress.get(key, {})
            horse = horses.get(key)
            if not horse or not profile_url(horse) or not matches(row, horse):
                raise ValueError(f'{key}: missing verified horse or source')
            if any(review.get(k) != row[k] for k in ('name', 'netkeiba_id')):
                raise ValueError(f'{key}: mismatched review')
            ja, zh = review.get('name_origin_ja'), review.get('name_origin_zh')
            jra = review.get('jra_url')
            if jra:
                # Official JRA search links include both the registration ID and
                # a site-supplied suffix. Never guess a URL from a horse name.
                pattern = (r'https://(?:(?:www|sp|app)\.)?jra\.(?:go\.)?jp/JRADB/accessU\.html\?CNAME=(?:pw01dud|sj01ude)\d{2}'
                           + row['netkeiba_id'] + r'(?:%2[Ff]|/)[0-9A-Fa-f]{2}')
                if row['status'] != 'empty' or row['name_origin_ja'] or not re.fullmatch(pattern, jra):
                    raise ValueError(f'{key}: JRA evidence does not match an empty profile')
                publisher, url, fetched = 'JRA', jra, review.get('checked_at', '')
            else:
                if row['status'] != 'found' or ja != row['name_origin_ja']:
                    raise ValueError(f'{key}: missing or stale original')
                publisher, url, fetched = 'netkeiba', row['source_url'], row['checked_at']
            if not all(isinstance(v, str) and v.strip() and v == v.strip()
                       and '\ufffd' not in v and v not in ('-', '—', '--') for v in (ja, zh)):
                raise ValueError(f'{key}: invalid or incomplete bilingual pair')
            if not re.search('[一-鿿]', zh) or re.search('[ぁ-ゟ]', zh):
                raise ValueError(f'{key}: check Chinese translation')
            if datetime.fromisoformat(fetched).tzinfo is None:
                raise ValueError(f'{key}: missing source time zone')
            path = root/'data/horses'/f'{key}.json'
            detail = json.loads(read(path))
            h = detail['horse']
            if any(h.get(k) != horse.get(k) for k in ('id', 'name', 'birth_year', 'netkeiba_id')):
                raise ValueError(f'{key}: catalogue and profile disagree')
            before = (h.get('name_origin_ja'), h.get('name_origin_zh'))
            if any(before) and before != (ja, zh):
                raise ValueError(f'{key}: refusing to overwrite a different approved pair')
            sources = detail.setdefault('sources', [])
            source = dict(source=publisher, source_horse_id=row['netkeiba_id'],
                          url=url, fetched_at=fetched, field='name_origin_ja')
            if before == (ja, zh) and any(s.get('url') == source['url'] for s in sources):
                continue
            h.update(name_origin_ja=ja, name_origin_zh=zh)
            if not any(s.get('url') == source['url'] for s in sources):
                sources.append(source)
            save(target/path.name, detail)
            changed += 1
        if changed:
            publish_stage(stage, root)
    return changed


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('action', choices=['fetch', 'apply'])
    ap.add_argument('--progress', type=Path, required=True, help='Private JSON file outside the repository')
    ap.add_argument('--translations', type=Path, help='Manually reviewed JSON keyed by catalogue ID')
    ap.add_argument('--limit', type=int, default=25)
    args = ap.parse_args()
    if any(p and p.resolve().is_relative_to(ROOT) for p in (args.progress, args.translations)):
        ap.error('Progress and review files must stay outside the repository')
    if args.action == 'apply':
        if not args.translations:
            ap.error('apply requires --translations')
        changed = apply(ROOT, json.loads(read(args.progress)), json.loads(read(args.translations)))
        print(f'Updated {changed} profiles')
    else:
        if args.limit < 1:
            ap.error('Expected a positive batch size')
        horses = json.loads(read(ROOT/'data/horses.json'))
        client = Client(opener=build_opener(StopRedirect).open)
        print(fetch(horses, args.progress, args.limit, client))


if __name__ == '__main__':
    main()
