"""Collect one public X status via its official oEmbed. Only reviewed records enter the public feed."""
import argparse
import fcntl
import json
import os
import re
import tempfile
import unicodedata
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from news_kinds import EDITORIAL_KINDS
from x_observations import farm_mentions, name_matcher, pedigree_mention
from x_watch import WATCHES, call_name_leads
from news_names import validate_brief
from news_rating import DECISIONS, PHOTO, assess, record_decision, score_post, source_digest

ROOT = Path(__file__).resolve().parents[1]
JST = timezone(timedelta(hours=9))
X_HOSTS = {'x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'}
HANDLE = r'[A-Za-z0-9_]{1,15}'
STATUS_PATH = re.compile(rf'/(?:({HANDLE})/status|i/web/status)/([1-9][0-9]{{0,18}})(?:/(?:photo|video)/[1-4])?/?')
BLOCKED_HANDLES = {'i', 'home', 'intent', 'search', 'explore', 'settings', 'messages'}
OEMBED = 'https://publish.twitter.com/oembed?'
REFERENCE = re.compile(r'(?:https?://(?:www\.)?(?:mobile\.)?(?:twitter|x)\.com/[^\s]+/status/|\bRT\s+@|引用(?:元|ポスト)|引用ツイート)', re.I)
# Roles established from the catalogue's prior editorial review. New publishers can be
# confirmed per submission with an independent identity/source reference and an editor's note.
KNOWN_PUBLISHERS = {
    'nxm7e',  # Hokkaido Racing Partners LLC
    'shiraoifarm', 'tanikawastud', 'dmm_banusy', 'tfc_koushiki', 'jra_special',
    'jra_niigata', 'sogafarm', 'kimurabokujo', 'keiba_kawasaki', 'sponichikeiba',
    'yanofarm1', 'fujisawa_eg', 'adachi_bokujo', 'shi_mo_ko_be', 'tohoku_bokujo',
    'aiboku', 'nit_horse', 'kandai_uma', 'ous_vet_horse', 'ami_nsym',
    'kmym_bokujo', 'thoroughb_ret', 'uma_fromnts', 'kyouwafarm', 'blooming_hc',
    'qujoqifzqtronje', 'amb_hidaka', 'sakamotobokujo', 'maijifarm', 'inseltcofficial',
    'goku_uma', 'hochi_keiba', 'umakeiba_com', 'iwatekeiba', 'js_companyjp',
}


def clean(value, maximum):
    if not isinstance(value, str):
        raise ValueError('Expected plain text')
    if len(value) > maximum or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', value):
        raise ValueError('Text too long or contains control characters')
    return ' '.join(value.split())


def split_status(url):
    value = clean(url, 1600)
    if re.search(r'\s|\\', value):
        raise ValueError('Invalid X status URL')
    parts = urlsplit(value)
    match = STATUS_PATH.fullmatch(parts.path)
    if parts.scheme != 'https' or parts.netloc.lower() not in X_HOSTS or not match:
        raise ValueError('Expected an https://x.com/handle/status/ID or twitter.com status link')
    handle, identifier = match.groups()
    # Pre-Snowflake IDs do not encode time. The entire progeny catalogue postdates this era.
    if len(identifier) < 13:
        raise ValueError('This legacy status ID does not reliably encode a publication date')
    if handle and handle.lower() in BLOCKED_HANDLES:
        raise ValueError('Invalid status author')
    instant = disclosure_time(identifier)
    if instant > datetime.now(JST) + timedelta(minutes=5):
        raise ValueError('Status ID has a future publication time')
    return handle or '', identifier


def canonical_url(url):
    handle, identifier = split_status(url)
    prefix = handle or 'i/web'
    return f'https://x.com/{prefix}/status/{identifier}'


def post_id(url):
    return split_status(url)[1]


def disclosure_time(identifier):
    millis = (int(identifier) >> 22) + 1288834974657
    return datetime.fromtimestamp(millis / 1000, timezone.utc).astimezone(JST)


class MetadataUnavailable(Exception):
    """The linked post was unavailable or the official response could not identify it."""


class OfficialRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlsplit(newurl)
        if parsed.scheme == 'https' and parsed.netloc in ('publish.x.com', 'publish.twitter.com') and parsed.path == '/oembed':
            return super().redirect_request(req, fp, code, msg, headers, newurl)
        return None


class PostText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.paragraph = False
        self.done = False
        self.chunks = []
        self.links = []
        self.anchor = None

    def handle_starttag(self, tag, attrs):
        if tag == 'p' and not self.done:
            self.paragraph = True
        elif self.paragraph and tag == 'br':
            self.chunks.append(' ')
        elif self.paragraph and tag == 'a':
            self.anchor = (dict(attrs).get('href', ''), len(self.chunks))

    def handle_endtag(self, tag):
        if tag == 'a' and self.paragraph and self.anchor is not None:
            href, start = self.anchor
            self.links.append((href, ''.join(self.chunks[start:])))
            self.anchor = None
        if tag == 'p' and self.paragraph:
            self.paragraph = False
            self.done = True

    def handle_data(self, data):
        if self.paragraph:
            self.chunks.append(data)


def fetch_metadata(url):
    link = canonical_url(url)
    query = urlencode({'url': link, 'omit_script': 'true', 'dnt': 'true', 'hide_thread': 'true'})
    request = Request(OEMBED + query, headers={'Accept': 'application/json', 'User-Agent': 'DuramenteLibrary/1.0'})
    try:
        with build_opener(OfficialRedirect()).open(request, timeout=8) as response:
            payload = response.read(131073)
        if len(payload) > 131072:
            raise MetadataUnavailable('oembed_response_too_large')
        record = json.loads(payload)
        if not isinstance(record, dict):
            raise ValueError()
        source_handle, source_id = split_status(record['url'])
        account_url = urlsplit(record['author_url'])
        account = account_url.path.strip('/')
        if (account_url.scheme != 'https' or account_url.netloc.lower() not in X_HOSTS
                or not re.fullmatch(HANDLE, account) or account.lower() in BLOCKED_HANDLES
                or source_id != post_id(link) or source_handle.lower() != account.lower()):
            raise MetadataUnavailable('oembed_identity_mismatch')
        parser = PostText()
        parser.feed(record['html'])
        body = ' '.join(''.join(parser.chunks).split())
        if not body:
            raise MetadataUnavailable('oembed_text_unavailable')
        return {'handle': account, 'author_name': clean(record['author_name'], 160),
                'text': body[:5000], 'url': f'https://x.com/{account}/status/{source_id}',
                'reference': bool(REFERENCE.search(body) or any(
                    REFERENCE.search(href) or (urlsplit(href).hostname == 't.co' and 'pic.twitter.com/' not in label
                                               and 'pic.x.com/' not in label)
                    for href, label in parser.links))}
    except HTTPError as exc:
        raise MetadataUnavailable(f'oembed_http_{exc.code}') from exc
    except (TimeoutError, OSError, URLError, HTTPException) as exc:
        raise MetadataUnavailable('oembed_unavailable') from exc
    except (TypeError, KeyError, ValueError) as exc:
        raise MetadataUnavailable('oembed_invalid_response') from exc


def read_json(path, default):
    return json.loads(path.read_text(encoding='utf-8')) if path.exists() else default


@contextmanager
def data_lock(data_dir):
    # The directory inode survives atomic file replacement. No lock files enter the archive.
    fd = os.open(data_dir, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def save_json(path, value):
    with tempfile.NamedTemporaryFile('w', encoding='utf-8', dir=path.parent, delete=False) as temp:
        try:
            json.dump(value, temp, indent=2, ensure_ascii=False, allow_nan=False)
            temp.write('\n')
            temp.flush()
            os.fchmod(temp.fileno(), 0o644)
        except BaseException:
            os.unlink(temp.name)
            raise
    os.replace(temp.name, path)


def x_identity(row, url=None):
    try:
        return (int(row['horse_id']), post_id(url or row['source_url']))
    except (KeyError, TypeError, ValueError):
        return None


def archived_statuses(rows):
    """A follow-up photo cited in a story is already accounted for on that horse."""
    return {
        key for row in rows for url in [row.get('source_url'), *row.get('supporting_sources', [])]
        if url and 'status/' in url and (key := x_identity(row, url))
    }


def _insert(data_dir, records):
    path = data_dir / 'horse_news.json'
    data = read_json(path, {'events': []})
    roster = {h['id']: h for h in read_json(data_dir / 'horses.json', [])}
    ids = {row['id']: row for row in data['events']}
    social = archived_statuses(data['events'])
    count = 0
    for row in records:
        if any(not row.get(key) for key in ('id', 'horse_id', 'date', 'title', 'source_url', 'source_name')):
            raise ValueError('Incomplete news record')
        old = ids.get(row['id'])
        if old and str(old['horse_id']) != str(row['horse_id']):
            raise ValueError('News ID already belongs to another horse')
        key = x_identity(row)
        if old or key and key in social:
            continue
        profile = roster.get(row['horse_id'])
        if not profile or (profile.get('netkeiba_id') and profile['netkeiba_id'] != row.get('netkeiba_id')):
            raise ValueError('news identity mismatch')
        validate_brief(row['title'], profile, catalogue=roster.values(),
                       personal=row.get('category') == 'x' and row.get('source_handle', '').lstrip('@').lower() not in KNOWN_PUBLISHERS)
        row = dict(row)
        if row.get('date_kind') in ('event', 'publication') and 'historical' not in row and row.get('verified_at'):
            when = row['published_at'] if row['date_kind'] == 'publication' else row['event_date']
            if (date.fromisoformat(row['verified_at']) - date.fromisoformat(when)).days > 30:
                row['historical'] = True
        data['events'].append(row)
        ids[row['id']] = row
        social.update(archived_statuses([row]))
        count += 1
    if count:
        save_json(path, data)
    return count


def upsert_news(data_dir, records):
    """Append reviewed media/X news idempotently without altering an editor's existing record."""
    data_dir = Path(data_dir)
    with data_lock(data_dir):
        return _insert(data_dir, records)


def normalized(value):
    return ' '.join(unicodedata.normalize('NFKC', str(value or '')).casefold().split())


@lru_cache(maxsize=8192)
def word(name):
    return name_matcher(name)


def own_names(horse):
    return {normalized(horse.get(key)) for key in ('name', 'name_en', 'hkjc_name_zh')} - {''}


def riding_aliases(horses, records):
    roster = {h['id']: h for h in horses}
    aliases = {}
    for row in records:
        name = normalized(row.get('riding_name'))
        horse = roster.get(row.get('horse_id'))
        if not name or not horse or not row.get('verified_at'):
            continue
        if horse.get('netkeiba_id'):
            same_horse = row.get('netkeiba_id') == horse['netkeiba_id']
        else:
            identity = row.get('catalog_identity') or {}
            same_horse = all(horse.get(k) and identity.get(k) == horse[k] for k in ('name', 'dam', 'foal_birth_date'))
        if same_horse:
            aliases.setdefault(horse['id'], set()).add(name)
    return aliases


def refresh_pending_count(data_dir, x_items):
    # Call while the shared data directory is locked, including when recovering an interrupted write.
    from track_news import MEDIA_QUEUE
    media = read_json(data_dir.parent / MEDIA_QUEUE, {'items': []})['items']
    count = len(media) + len(x_items)
    path = data_dir / 'news_sync_meta.json'
    meta = read_json(path, {})
    if meta.get('pending_count') != count:
        meta['pending_count'] = count
        save_json(path, meta)


def identify(horses, text, hint, aliases=None):
    text = normalized(text)
    hint = normalized(hint)
    matches, indirect, hinted = set(), set(), set()
    for horse in horses:
        hid = int(horse['id'])
        names = own_names(horse) | (aliases or {}).get(hid, set())
        if hint and (hint in names or hint in (str(hid), f'#{hid}')):
            hinted.add(hid)
        for name in names:
            if word(name).search(text):
                if pedigree_mention(text, name):
                    indirect.add(hid)
                else:
                    matches.add(hid)
        dam = normalized(horse.get('dam'))
        year = str(horse.get('birth_year') or '')
        if dam and word(dam).search(text):
            # Dam alone is a family lead. Dam + year of birth is a foal identifier.
            if year.isdigit() and re.search(re.escape(dam) + r'(?:の)?(?:' + year + '|' + year[-2:] + r')(?!\d)', text):
                matches.add(hid)
            else:
                indirect.add(hid)
    return matches, indirect - matches, hinted


def snippet(text):
    text = re.sub(r'(?:https?://|pic\.twitter\.com/)\S+', '', text).strip()
    sentence = re.split(r'(?<=[。！？!?])\s*', text, maxsplit=1)[0]
    return sentence if len(sentence) <= 96 else sentence[:95].rstrip() + '…'


def evidence_url(value):
    if not value:
        return ''
    value = clean(value, 800)
    parsed = urlsplit(value)
    if (parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password
            or re.search(r'\s|\\', value)):
        raise ValueError('Source reference must be an https URL')
    return value


def foal_reference(data_dir, horse, caption, text, published):
    """Consult the dam's own Stud Book snapshot, scoped to this foal and year."""
    body = unicodedata.normalize('NFKC', text)
    match = re.search(re.escape(caption) + r'\s*(?:の)?(当歳|当才|20\d{2})(?:\s*\(([^)]*)\))?', body, re.I)
    if not match:
        return '', False
    year = int(match[1]) if match[1].isdigit() else published.year
    detail = read_json(data_dir / 'horses' / f"{horse['id']}.json", {})
    identity = detail.get('horse', {})
    if not horse.get('netkeiba_id') or any(identity.get(k) != horse.get(k) for k in ('id', 'name', 'netkeiba_id')):
        return '', False
    records = [
        (book['studbook_url'], foal)
        for book in detail.get('stud', [])
        if book.get('role') == 'broodmare' and book.get('source_name') == 'Japan Stud Book'
        and book.get('studbook_url', '').startswith('https://www.studbook.jp/')
        for foal in book.get('foals', []) if foal.get('result_year') == year
    ]
    if len(records) != 1:
        return '', False
    url, foal = records[0]
    description = match[2] or ''
    sex = re.search(r'[牡牝]', description)
    sire = re.search(r'父\s*[:・]?\s*([ァ-ヺー]+)', description)
    birth = re.search(r'(\d{4})年(\d{1,2})月(\d{1,2})日生', description)
    registered = re.fullmatch(r'(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})', foal.get('birth_date') or '')
    conflict = bool(
        (sex and foal.get('sex') and foal['sex'] != {'牡': '♂', '牝': '♀'}[sex[0]])
        or (sire and normalized(foal.get('sire_name')).split('(')[0].strip() != normalized(sire[1]))
        or (birth and registered and tuple(map(int, birth.groups())) != tuple(map(int, registered.groups())))
    )
    return url, conflict


def ingest_x_post(url, *, data_dir, note='', horse='', event_date='', reviewed=False,
                  source_text='', origin='manual', source_evidence='', event_kind='reported_update',
                  require_horse_match=False, rebuild=False, fetcher=None):
    """RSS items are candidates. A reviewed first-hand source and unambiguous attribution can publish."""
    data_dir = Path(data_dir)
    link = canonical_url(url)
    supplied_handle, identifier = split_status(link)
    note = clean(note, 400)
    hint = clean(str(horse or ''), 100)
    source_text = clean(source_text, 1600)
    origin = clean(origin, 100)
    source_evidence = evidence_url(source_evidence)
    event_kind = event_kind or 'reported_update'
    if event_kind not in EDITORIAL_KINDS:
        raise ValueError('Unknown editorial event kind')
    published = disclosure_time(identifier)
    if event_date:
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', event_date):
            raise ValueError('Event date must be ISO YYYY-MM-DD')
        date.fromisoformat(event_date)
    horses = read_json(data_dir / 'horses.json', [])
    if not horses:
        raise ValueError('Horse catalogue unavailable')
    metadata = None
    failed = ''
    try:
        metadata = (fetcher or fetch_metadata)(link)
    except MetadataUnavailable as exc:
        failed = str(exc)
    text = metadata['text'] if metadata else source_text
    aliases = riding_aliases(horses, read_json(data_dir / 'horse_news.json', {'events': []})['events'])
    direct, family, hinted = identify(horses, text, hint, aliases)
    hints_in_note = set()
    if note and not direct:
        hints_in_note = identify(horses, note, '', aliases)[0]
    author = metadata['handle'] if metadata else ''
    # Only oEmbed can vouch for the author. A pasted URL, RSS caption, editor's
    # note or quoted post must never activate another account's shorthand.
    same_author = not supplied_handle or supplied_handle.casefold() == author.casefold()
    roster = {int(h['id']): dict(h, riding_names=aliases.get(h['id'], ())) for h in horses}
    captions = {}
    leads = {}
    media_only = False
    if metadata and same_author and not metadata.get('reference'):
        leads = call_name_leads(text, author, roster, published.date().isoformat())
        family.update(leads.keys() - direct)
        # A silent clip may be a follow-up to a named post. Surface the URL for
        # thread review without inferring *any* horse from the account alone.
        media_only = bool(origin == 'watch' and author.casefold() in WATCHES
                          and re.fullmatch(r'(?:\s*(?:https?://)?pic\.(?:twitter|x)\.com/\w+\s*)+', text))
    if metadata and same_author and author.casefold() in KNOWN_PUBLISHERS and not metadata.get('reference'):
        captions = farm_mentions(text, author, roster)
        direct.update(captions)
        family.difference_update(direct)
    chosen = next(iter(hinted)) if hint and len(hinted) == 1 else next(iter(direct)) if not hint and len(direct) == 1 else None
    reasons = []
    registry = ''
    if chosen in captions:
        registry, conflict = foal_reference(data_dir, roster[chosen], captions[chosen], text, published)
        if conflict and not (reviewed and hint and note and source_evidence == registry):
            reasons.append('foal_details_require_review')
    if failed:
        reasons.append(failed)
    if metadata and not same_author:
        reasons.append('submitted_author_mismatch')
    planning_language = re.search(r'予定|预定|預定|计划|計画|預計|planned|scheduled', note or text, re.I)
    planned = bool(event_date and planning_language)
    if event_date > published.date().isoformat() and not planned:
        reasons.append('future_event_requires_planned_note')
    if not reviewed:
        reasons.append('editor_review_required')
    if leads and not direct and not (hint and note and source_evidence):
        reasons.append('publisher_nickname_requires_evidence')
    if media_only and not (hint and note and source_evidence):
        reasons.append('media_requires_thread_review')
    if not hint and len(direct) > 1:
        reasons.append('multiple_horses')
    if hint and len(hinted) != 1:
        reasons.append('ambiguous_or_unknown_hint')
    corroborated_photo = bool(reviewed and hint and len(hinted) == 1 and not direct and note and source_evidence)
    if chosen is None or (chosen not in direct and not corroborated_photo):
        reasons.append('horse_attribution_unconfirmed')
    if metadata and metadata.get('reference') and not (hint and note and source_evidence):
        reasons.append('quoted_or_reposted_attribution_requires_evidence')
    if metadata and author.casefold() not in KNOWN_PUBLISHERS and not (source_evidence and note):
        reasons.append('publisher_role_unverified')
    if source_evidence:
        try:
            same_post = post_id(source_evidence) == identifier
        except ValueError:
            same_post = False
        if same_post:
            reasons.append('independent_source_required')
    title = note
    if not title and (reviewed or not snippet(text)):
        reasons.append('missing_summary')
    result = {'post_id': identifier, 'source_url': metadata['url'] if metadata else link,
              'matched_horse_ids': sorted(direct), 'related_horse_ids': sorted(family),
              'hinted_horse_ids': sorted(hinted | hints_in_note), 'metadata_status': failed or 'oembed_verified'}
    if author:
        result.update(source_handle='@' + author, published_at=published.date().isoformat(),
                      published_at_jst=published.isoformat(timespec='milliseconds'))
    else:
        result['id_timestamp_jst'] = published.isoformat(timespec='milliseconds')
    if origin == 'watch' and (failed or not same_author):
        # The retry queue handles outages. Never make an unverified index hit
        # (including retweets of another account) into an editorial candidate.
        return dict(result, status='pending' if failed else 'ignored', changed=False)
    with data_lock(data_dir):
        pending_path = data_dir / 'horse_news_pending.json'
        pending = read_json(pending_path, {'items': []})
        pending_id = f'x-{identifier}'
        previous = next((row for row in pending['items'] if row['id'] == pending_id), None)
        events = read_json(data_dir / 'horse_news.json', {'events': []})['events']
        audit_path = data_dir.parent / DECISIONS
        log = read_json(audit_path, {})
        def save_log():
            audit_path.parent.mkdir(parents=True, exist_ok=True)
            save_json(audit_path, log)

        existing = {hid for hid, pid in archived_statuses(events)
                    if pid == identifier}
        duplicate = (chosen is not None and chosen in existing) or (not hint and bool(direct) and direct <= existing)
        if not hint and not direct and not family and metadata and same_author and len(existing) == 1:
            chosen, = existing
            duplicate = True
        if require_horse_match and metadata and not direct and not family and not existing and not media_only:
            # Retire a failed automatic lookup once the actual original proves unrelated.
            # An editor's photo attribution can still be reviewed with supporting material.
            discard = bool(previous and set(previous.get('origins', [])) == {'rss'}
                           and not previous.get('note') and not previous.get('horse_hint'))
            if discard:
                pending['items'].remove(previous)
                save_json(pending_path, pending)
            refresh_pending_count(data_dir, pending['items'])
            return dict(result, status='ignored', changed=discard)
        lead = dict(result, id=pending_id, source_excerpt=text, has_media=bool(PHOTO.search(text)))
        decision = log.get(f'{pending_id}:{chosen}', {})
        if not duplicate and decision.get('status') in ('rejected', 'auto_rejected'):
            return dict(result, status=decision['status'], changed=False)
        if chosen and not reasons and not duplicate:
            validated = roster[chosen]
            validate_brief(title, validated, catalogue=horses, personal=author.casefold() not in KNOWN_PUBLISHERS)
            first = (previous or {}).get('ratings', {}).get(str(chosen)) or assess(lead, validated, events)
            second = assess(lead, validated, events, checked=title, evidence=True)
            if second['status'] == 'rejected':
                record_decision(log, lead, chosen, first, second=second, url=lead['source_url'])
                save_log()
                if previous:
                    remaining_row = score_post(previous, roster, events, log)
                    pending['items'].remove(previous)
                    if remaining_row:
                        pending['items'].append(remaining_row)
                    save_json(pending_path, pending)
                    refresh_pending_count(data_dir, pending['items'])
                return dict(result, status='rejected', changed=True, review_score=second['score'])
        if duplicate or (require_horse_match and existing and not direct and not hint):
            result.update(status='duplicate', horse_id=chosen)
        elif reasons:
            row = dict(previous or {}, id=pending_id, **result)
            # Preserve a previously verified source and human notes when a bridge retries or fails.
            if previous and previous.get('metadata_status') == 'oembed_verified' and failed:
                for key in ('source_url', 'metadata_status', 'source_handle', 'published_at', 'published_at_jst',
                            'matched_horse_ids', 'related_horse_ids'):
                    if key in previous:
                        row[key] = previous[key]
            for key, value in (('note', note), ('horse_hint', hint), ('source_text', snippet(source_text)),
                               ('event_date', event_date), ('source_evidence', source_evidence)):
                if value:
                    row[key] = value
            if event_kind != 'reported_update':
                row['requested_kind'] = event_kind
            if metadata:
                row['source_excerpt'] = snippet(metadata['text'])
                row['has_media'] = lead['has_media']
                row['source_digest'] = source_digest(text)
            if row.get('metadata_status') == 'oembed_verified':
                row.pop('id_timestamp_jst', None)
            else:
                for field in ('source_handle', 'published_at', 'published_at_jst'):
                    row.pop(field, None)
            row['last_attempt_status'] = result['metadata_status']
            row['origins'] = sorted(set((previous or {}).get('origins', [])) | {origin})
            row['reasons'] = list(dict.fromkeys(reasons))
            # Rate the original body once. Preserve a concise excerpt and signed reasons only.
            if metadata and same_author and (not reviewed or reasons == ['missing_summary']):
                before = len(log)
                scored = score_post(dict(row, source_excerpt=lead['source_excerpt']), roster, events, log)
                if len(log) != before:
                    save_log()
                if not scored:
                    if previous:
                        pending['items'].remove(previous)
                        save_json(pending_path, pending)
                        refresh_pending_count(data_dir, pending['items'])
                    return dict(result, status='auto_rejected', changed=len(log) != before or bool(previous))
                row.update({k:scored[k] for k in ('ratings','status','score')})
            elif not metadata or not same_author:
                if row.get('metadata_status') != 'oembed_verified' or not same_author and metadata:
                    row['status'] = 'awaiting_source'
                    row.pop('ratings', None)
                    row.pop('score', None)
            if row != previous:
                pending['items'] = [i for i in pending['items'] if i['id'] != pending_id] + [row]
                save_json(pending_path, pending)
            refresh_pending_count(data_dir, pending['items'])
            return dict(result, status='pending', reasons=row['reasons'], changed=row != previous)
        else:
            profile = next(h for h in horses if int(h['id']) == chosen)
            occurred = event_date if not planned else ''
            record = {'id': f'x-{identifier}-horse-{chosen}', 'horse_id': chosen, 'date': occurred or result['published_at'],
                      'published_at': result['published_at'], 'published_at_jst': result['published_at_jst'],
                      'date_kind': 'event' if occurred else 'publication',
                      'date_basis': '日期取自原帖所述事项。' if occurred else '按原帖发布日期排列，具体发生日未注明。', 'source_url': metadata['url'],
                      'source_name': f"{metadata['author_name']} · @{author}", 'source_handle': '@' + author,
                      'category': 'x', 'title': title, 'verified_at': datetime.now(JST).date().isoformat(),
                      'event_kind': 'reported_update' if planned or not occurred and planning_language else event_kind,
                      'ingest_origin': origin, 'source_review': 'known_publisher' if author.casefold() in KNOWN_PUBLISHERS else 'corroborated'}
            if occurred:
                record['event_date'] = occurred
            if planned:
                record['scheduled_for'] = event_date
                record['date_basis'] = '按原帖发布日期排列，预定日期由来源披露。'
            references = list(dict.fromkeys(filter(None, (source_evidence, registry))))
            if references:
                record['supporting_sources'] = references
            if profile.get('netkeiba_id'):
                record['netkeiba_id'] = profile['netkeiba_id']
            else:
                record['catalog_identity'] = {key: profile.get(key) for key in ('name', 'dam', 'foal_birth_date')}
                if not all(record['catalog_identity'].values()):
                    raise ValueError('Incomplete catalogue identity')
            _insert(data_dir, [record])
            record_decision(log, lead, chosen, first, second=second, reason='verified_original',
                            status='published', url=lead['source_url'])
            save_log()
            result.update(status='published', horse_id=chosen, review_score=second['score'])
        resolved = existing | ({chosen} if chosen else set())
        remaining = direct - resolved
        if previous:
            remaining |= set(previous.get('unreviewed_horse_ids', [])) - resolved
            remaining |= set(previous.get('hinted_horse_ids', [])) - resolved
        covered = bool(chosen in existing or (direct and direct <= existing)
                       or (require_horse_match and existing and not hint and previous and
                           set(previous.get('origins', [])) == {'rss'} and not previous.get('note')))
        if previous and (result['status'] == 'published' or covered):
            if remaining:
                previous.update(unreviewed_horse_ids=sorted(remaining), reasons=['other_horses_require_review'])
                rest = score_post(dict(previous, source_excerpt=lead['source_excerpt']), roster, events, log)
                save_log()
                if rest and 'ratings' in rest:
                    previous.update({k:rest[k] for k in ('ratings', 'status', 'score')})
                elif not rest:
                    pending['items'].remove(previous)
            else:
                pending['items'].remove(previous)
            save_json(pending_path, pending)
        refresh_pending_count(data_dir, pending['items'])
        if rebuild:
            from build_updates import build
            build(data_dir.parent, data_dir=data_dir)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--url')
    group.add_argument('--issue-event', type=Path, help='A maintainer-authorized GitHub event file')
    parser.add_argument('--data-dir', type=Path, default=ROOT / 'data')
    parser.add_argument('--horse', '--horse-id', default='')
    parser.add_argument('--note', default='')
    parser.add_argument('--event-date', default='')
    parser.add_argument('--event-kind', choices=EDITORIAL_KINDS, default='reported_update')
    parser.add_argument('--source-evidence', default='')
    parser.add_argument('--reviewed', action='store_true', help='Confirm that a human has verified the source and claim')
    parser.add_argument('--no-build', action='store_true')
    args = parser.parse_args()
    try:
        if args.issue_event:
            from x_news_issue import parse_issue
            values = parse_issue(read_json(args.issue_event, {}))
        else:
            values = {key: getattr(args, key) for key in ('url', 'horse', 'note', 'event_date', 'source_evidence', 'event_kind')}
        result = ingest_x_post(**values, data_dir=args.data_dir, reviewed=args.reviewed, rebuild=not args.no_build)
    except ValueError as exc:
        parser.exit(2, f'Invalid submission: {exc}\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
