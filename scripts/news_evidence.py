"""Retrieve public originals, independently of any text or URL suggested by a model."""
from datetime import datetime
from html import unescape
from http.client import HTTPException
import re
from urllib.parse import urlsplit
from urllib.request import build_opener

from backfill_horse_news import NoRedirect, scan_page
from ingest_x_news import (KNOWN_PUBLISHERS, MetadataUnavailable, disclosure_time,
                           fetch_metadata, split_status)
from news_feeds import JST, plain
from news_rating import normalized, source_digest
from sync_sources import check_access_challenge
from weekly_sync import Client

PUBLISHERS = {
    'www.radionikkei.jp': 'ラジオNIKKEI', 'news.netkeiba.com': 'netkeiba',
    'www.jra.go.jp': 'JRA', 'jra.jp': 'JRA', 'www.jscompany.jp': 'ジェイエス',
    'www.kansai-u.ac.jp': '関西大学', 'www.nikkansports.com': '日刊スポーツ',
}


def headline(value):
    # Strip publisher suffixes, including Google News' second site credit.
    value = re.split(r'\s+-\s+|\|', normalized(value))[0]
    return re.sub(r'\s+', '', value)


def article_text(page, url, row):
    check_access_challenge(page)
    site = urlsplit(url).hostname
    title = re.search(r'<title\b[^>]*>(.*?)</title>', page, re.S | re.I)
    heading = normalized(unescape(title[1])) if title else ''
    if site in ('www.jra.go.jp', 'jra.jp'):
        heading = re.sub(r'\s+JRA$', '', heading)
    if not headline(row['title']) or headline(heading) != headline(row['title']):
        raise ValueError('different headline')
    if site == 'www.radionikkei.jp':
        stamp = re.search(r'articles-time-date">\s*(\d{4}/\d{2}/\d{2})', page)
        day = stamp and stamp[1].replace('/', '-')
        pattern = r'<article class="article-box">(.*?)</article>'
    elif site in ('www.jra.go.jp', 'jra.jp'):
        stamp = re.fullmatch(r'/news/(\d{4})(\d{2})/\2(\d{2})\d+\.html', urlsplit(url).path)
        printed = re.search(r'<p class="date">\s*(\d{4}年\d{1,2}月\d{1,2}日)\s*</p>', page)
        day = stamp and '-'.join(stamp.groups())
        if not printed or datetime.strptime(printed[1], '%Y年%m月%d日').date().isoformat() != day:
            raise ValueError('conflicting JRA posting date')
        pattern = r'<div class="news_body">(.*?)<!--\s*/\[\.?news_body\]\s*-->'
    else:
        stamp = re.search(r'"datePublished"\s*:\s*"([^"]+)"', page)
        day = None
        if stamp:
            published = datetime.fromisoformat(stamp[1].replace('Z', '+00:00'))
            if published.tzinfo:
                day = published.astimezone(JST).date().isoformat()
        pattern = {
            'news.netkeiba.com': r'<!-- ニュース記事 -->(.*?)<!-- ニュース記事 -->',
            'www.nikkansports.com': r'<div id="news" class="article-body[^"]*">(.*?)</div>',
        }.get(site, r'<article\b[^>]*>(.*?)</article>')
    match = re.search(pattern, page, re.S | re.I)
    if not match or not day or day != row['published_at']:
        raise ValueError('missing body or conflicting publication date')
    body = re.sub(r'<(script|style|aside|nav)\b.*?</\1>', '', match[1], flags=re.S | re.I)
    return normalized(plain(body))[:4500]


class Originals:
    """Fetch only preselected domains, without cookies, redirects, or access to the API key."""

    def __init__(self):
        self.client = Client(opener=build_opener(NoRedirect()).open)
        self.headlines = {}
        self.pages = {}

    def resolve(self, row, horse):
        url = row['source_url']
        if urlsplit(url).hostname == 'news.google.com':
            # A Google redirect or a headline alone can never become evidence.
            # Resolve exact titles against the horse's public publisher index.
            if row['source_name'] != 'netkeiba':
                return None
            if horse['id'] not in self.headlines:
                articles, _ = scan_page(self.client, horse, 1)
                self.headlines[horse['id']] = articles
            ids = [k for k, title in self.headlines[horse['id']].items()
                   if headline(title) == headline(row['title'])]
            if len(ids) != 1:
                return None
            url = 'https://news.netkeiba.com/?pid=news_view&no=' + ids[0]
        address = urlsplit(url)
        if address.scheme != 'https' or address.netloc not in PUBLISHERS or re.search(r'[\s\\]', url):
            return None
        if url not in self.pages:
            self.pages[url] = self.client.get(url)
        text = article_text(self.pages[url], url, row)
        if not text:
            return None
        return dict(text=text, url=url, publisher=PUBLISHERS[address.netloc])

    def __call__(self, row, horse):
        try:
            if not row['id'].startswith('x-'):
                return self.resolve(row, horse)
            if row.get('metadata_status') != 'oembed_verified':
                return None
            meta = fetch_metadata(row['source_url'])
            handle, post = split_status(row['source_url'])
            if (meta['url'] != row['source_url'] or '@'+meta['handle'] != row['source_handle']
                    or handle.lower() not in KNOWN_PUBLISHERS or meta['reference']
                    or post != row['post_id'] or row['id'] != 'x-'+post
                    or disclosure_time(post).date().isoformat() != row['published_at']
                    or source_digest(meta['text']) != row.get('source_digest')
                    or row['matched_horse_ids'] != [horse['id']]):
                return None
            return dict(text=normalized(meta['text']), url=meta['url'], publisher='@'+handle, meta=meta)
        except (KeyError, ValueError, RuntimeError, OSError, HTTPException, MetadataUnavailable):
            return None
