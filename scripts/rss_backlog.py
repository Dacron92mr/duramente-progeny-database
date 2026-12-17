"""Keep slow or briefly unavailable status lookups separate from the media scan."""

from datetime import datetime, timedelta
from pathlib import Path
from http.client import HTTPException

from ingest_x_news import data_lock, post_id, read_json, save_json

LOOKUP_LIMIT = 24


def advance(root: Path, posts, stamp, lookup=None):
    from ingest_x_news import ingest_x_post

    lookup = lookup or ingest_x_post
    data = root / 'data'
    file = root / '.github/sync/x_rss_queue.json'
    now = datetime.fromisoformat(stamp)
    blank = {'pending': {}, 'done': {}}
    counts = {}
    unavailable = {'x_watch': 0, 'x_rss': 0}

    def source_key(post):
        return 'x_watch' if post.get('watch') else 'x_rss'

    with data_lock(data):
        state = read_json(file, blank)
        # Completed IDs remain while the feed still lists them, even on a quiet farm account.
        state['done'] = {
            key: seen
            for key, seen in state['done'].items()
            if now - datetime.fromisoformat(seen) < timedelta(days=90)
        }
        for post in posts:
            key = post_id(post['url'])
            if key in state['done']:
                state['done'][key] = max(state['done'][key], stamp)
            else:
                state['pending'].setdefault(key, dict(first_seen=stamp, attempts=0, **post))
        if posts or file.exists():
            file.parent.mkdir(parents=True, exist_ok=True)
            save_json(file, state)
        due = sorted(
            (row for row in state['pending'].values() if row.get('next_try', '') <= stamp),
            key=lambda row: (row['first_seen'], row.get('next_try', ''), row['url']),
        )[:LOOKUP_LIMIT]
    for post in due:
        try:
            result = lookup(
                post['url'],
                data_dir=data,
                source_text=post['source_text'],
                require_horse_match=not post['horse_ids'],
                origin='watch' if post.get('watch') else 'rss',
                reviewed=False,
                rebuild=False,
            )
        except HTTPException:
            result = {'status': 'pending', 'metadata_status': 'oembed_transport_unavailable'}
        except ValueError:
            result = {'status': 'invalid'}
        status = result['status']
        counts[status] = counts.get(status, 0) + 1
        # Only an unavailable original is retried. Identities awaiting human review are already durable.
        retry = (
            result.get('metadata_status', '').startswith('oembed_')
            and result['metadata_status'] != 'oembed_verified'
        )
        if retry or status == 'invalid':
            unavailable[source_key(post)] += 1
        with data_lock(data):
            state = read_json(file, blank)
            key = post_id(post['url'])
            if retry:
                counts['metadata_unavailable'] = counts.get('metadata_unavailable', 0) + 1
                row = state['pending'].get(key)
                if row:
                    row['attempts'] += 1
                    row['next_try'] = (
                        now + timedelta(hours=min(168, 6 * 2 ** min(row['attempts'] - 1, 5)))
                    ).isoformat()
            else:
                state['pending'].pop(key, None)
                state['done'][key] = stamp
            save_json(file, state)
        if result.get('metadata_status') in ('oembed_http_401', 'oembed_http_403', 'oembed_http_429'):
            break  # Keep the other links queued until a later scheduled run.
    waiting = read_json(file, blank)['pending'].values()
    return counts, {key: (failed, sum(source_key(row) == key for row in waiting))
                    for key, failed in unavailable.items()}
