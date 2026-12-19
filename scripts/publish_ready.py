"""Preview ready leads or apply only exact, editor-approved briefs in a staging clone."""
import argparse
from datetime import datetime
import json
from pathlib import Path

from ingest_x_news import ingest_x_post
from news_feeds import JST
from news_names import brief_name, validate_brief
from news_rating import DECISIONS, assess, decision_key, source_digest
from track_news import MEDIA_QUEUE, build, candidates, read, review

ROOT = Path(__file__).resolve().parents[1]


def ready(root):
    roster = candidates(root)
    log = read(root / DECISIONS, {})
    for path in (MEDIA_QUEUE, 'data/horse_news_pending.json'):
        for row in read(root / path, {'items': []})['items']:
            for key, result in row.get('ratings', {}).items():
                hid = int(key)
                if hid not in roster or decision_key(row, hid) in log or result['status'] != 'auto_ready':
                    continue
                yield row, roster[hid]


def preview(root):
    return [dict(candidate=r['id'], horse_id=h['id'], name=brief_name(h), lead_url=r['source_url'],
                 fingerprint=r.get('source_digest') or source_digest(r.get('title', '')),
                 published_at=r['published_at'], source_url='', source_name='', event_date='',
                 summary='', approved=False) for r, h in ready(root)]


def publish(root, approvals):
    """Abort on any stale row. The caller discards the whole isolated copy on failure."""
    if not isinstance(approvals, list) or not approvals:
        raise ValueError('需要非空的已核稿件数组')
    for item in approvals:
        if item.get('approved') is not True:
            raise ValueError('每条短讯都须由编辑确认')
        key, hid = item['candidate'], item['horse_id']
        pair = next(((r, h) for r, h in ready(root) if (r['id'], h['id']) == (key, hid)), None)
        if not pair:
            raise ValueError('线索已处理或该马未达高分')
        row, horse = pair
        if (item['lead_url'], item['published_at'], item['name']) != (
                row['source_url'], row['published_at'], brief_name(horse)):
            raise ValueError('来源、档案或日期已变，请重新核对')
        if item.get('fingerprint') != (row.get('source_digest') or source_digest(row.get('title', ''))):
            raise ValueError('原始线索已更新，请重新核对')
        summary = item['summary'].strip()
        validate_brief(summary, horse)
        event = item.get('event_date', '')
        if event and event > row['published_at']:
            raise ValueError('发生日不可晚于刊发日')
        if key.startswith('x-'):
            # Re-read the original. Even a trusted account cannot substitute for
            # an exact match on the author, reviewed text and horse.
            from ingest_x_news import fetch_metadata
            meta = fetch_metadata(row['source_url'])
            if (meta['url'] != row['source_url'] or '@' + meta['handle'] != row['source_handle']
                    or source_digest(meta['text']) != row.get('source_digest') or meta.get('reference')):
                raise ValueError('原帖或署名已变，请重新核对')
            if hid not in row.get('matched_horse_ids', []):
                raise ValueError('请先独立核实照片或亲属归属')
            evidence = dict(row, source_excerpt=meta['text'])
        else:
            if not item.get('source_name', '').strip() or not item.get('source_url'):
                raise ValueError('需要核对原文和署名')
            evidence = row
        archive = read(root / 'data/horse_news.json', {})['events']
        if assess(evidence, horse, archive)['status'] != 'auto_ready':
            raise ValueError('出现重复或证据已变，请重新核对')
        if key.startswith('x-'):
            status = ingest_x_post(row['source_url'], horse=str(hid), note=summary, event_date=event,
                                   data_dir=root / 'data', fetcher=lambda url: meta, reviewed=True,
                                   origin='reviewed_queue', rebuild=False)['status']
        else:
            status = review(root, key, hid, summary, event_date=event, publication_only=not event,
                            source_url=item['source_url'], source_name=item['source_name'])
        if status != 'published':
            raise ValueError(f'{key} 未通过发布复核，取消整批提交')
    build(root, datetime.now(JST).date().isoformat())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--approved', type=Path)
    args = parser.parse_args()
    if args.approved:
        publish(ROOT, json.loads(args.approved.read_text()))
    else:
        print(json.dumps(preview(ROOT), indent=2, ensure_ascii=False))
