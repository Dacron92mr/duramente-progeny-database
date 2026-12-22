"""Read publisher, RSS bridge and Japanese name-search feeds as editorial leads."""

from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from html.parser import HTMLParser
import json
import re
import unicodedata
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser
import xml.etree.ElementTree as ET

from x_observations import name_matcher

JST = timezone(timedelta(hours=9))
USER_AGENT = 'DuramenteProgenyLibrary/1.0 (public horse news feeds)'
JRA = 'https://www.jra.go.jp/news/'
RADIO = 'https://www.radionikkei.jp/keiba_article/rss.xml'
PUBLISHERS = {
    'JRA': JRA,
    'ラジオNIKKEI': RADIO,
    'ジェイエス・アロースタッド': 'https://www.jscompany.jp/info/feed',
    '関西大学スポーツ振興グループ': 'https://www.kansai-u.ac.jp/sports/result.xml',
}
TOPICS = {
    'breeding': r'繁殖|種牡馬|種付|種付け|交配|配種|受胎|出産|誕生|初仔|初子|離乳|産駒|スタッド|種馬場|種付料',
    'aftercare': r'乗馬|乗用馬|馬術|障害飛越|誘導馬|セカンドキャリア|リトレーニング|養老|引退馬|乗用|譲渡|馬術部',
    'retirement': r'引退|登録抹消|退厩|移籍|転厩',
    'health': r'負傷|骨折|休養|休み明け|復帰|復活|復調|回復|故障|放牧|帰厩|入厩|検疫|到着|脚元|獣医|治療|手術',
    'post_race': r'レース後|レースを終え|騎手のコメント|落馬|レース回顧',
    'plans': r'出走|出馬|次走|参戦|回避|取消|遠征|調整|追い切り|追い切っ|坂路|登録馬|特別登録|頭が登録|目指|目標|見送|向かう|予定',
    'farm': r'牧場|放牧地|青草|馬房|繋養|見学会',
}
RULES = [(name, re.compile(pattern)) for name, pattern in TOPICS.items()]


def safe_web(value):
    try:
        url = urlsplit(value)
        return bool(
            url.hostname and url.scheme in ('http', 'https') and not url.username and not url.password
        )
    except (ValueError, AttributeError):
        return False


def fetch(url):
    if not safe_web(url):
        raise ValueError('invalid feed address')
    request = Request(url, headers={'User-Agent': USER_AGENT})
    with urlopen(request, timeout=15) as response:
        if not safe_web(response.geturl()):
            raise ValueError('unexpected redirect')
        body = response.read(4_000_001)
    if len(body) > 4_000_000:
        raise ValueError('feed exceeds 4 MB')
    return body


class Plain(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain(value):
    p = Plain()
    p.feed(value)
    return ' '.join(' '.join(p.parts).split())


def pub_time(value):
    if not value:
        return None
    try:
        stamp = datetime.fromisoformat(value.strip().replace('Z', '+00:00'))
    except ValueError:
        try:
            stamp = parsedate_to_datetime(value)
        except (ValueError, TypeError, OverflowError):
            return None
    if stamp.tzinfo is None:
        return None
    return stamp.astimezone(JST)


def rss_entries(body):
    if re.search(br'<!\s*(?:DOCTYPE|ENTITY)\b', body, re.I):
        raise ValueError('unexpected XML declaration')
    root = ET.fromstring(body)
    local = lambda tag: tag.rsplit('}', 1)[-1]
    if local(root.tag).lower() not in ('rss', 'rdf', 'feed'):
        raise ValueError('expected RSS or Atom')
    rows = []
    for entry in root.iter():
        if local(entry.tag) not in ('item', 'entry'):
            continue
        fields, url = {}, ''
        for part in entry:
            key = local(part.tag)
            val = ''.join(part.itertext()).strip()
            if key == 'link' and part.get('rel', 'alternate') == 'alternate':
                url = part.get('href') or val or url
            elif val:
                fields[key] = val
        link = url or fields.get('guid', '') or fields.get('id', '')
        if not safe_web(link):
            continue
        stamp = pub_time(
            fields.get('pubDate') or fields.get('published') or fields.get('date') or fields.get('updated')
        )
        rows.append(
            dict(
                url=link,
                guid=fields.get('guid') or fields.get('id') or '',
                title=plain(fields.get('title', ''))[:400],
                text=plain(
                    fields.get('description')
                    or fields.get('summary')
                    or fields.get('content')
                    or fields.get('encoded', '')
                )[:3000],
                published_at=stamp.isoformat() if stamp else None,
                source=fields.get('source', '')[:160],
            )
        )
    return rows


def x_permalink(entry, feed_url):
    """Bridges can expose the original status in the GUID, or a same-host Nitter permalink."""
    from ingest_x_news import canonical_url

    for link in (entry['url'], entry.get('guid') or ''):
        try:
            return canonical_url(link)
        except ValueError:
            pass
    parsed = urlsplit(entry['url'])
    if parsed.netloc == urlsplit(feed_url).netloc and re.fullmatch(
        r'/[A-Za-z0-9_]{1,15}/status/[0-9]+/?', parsed.path
    ):
        try:
            return canonical_url('https://x.com' + parsed.path)
        except ValueError:
            pass
    return None


def farm_index_entries(handle, download):
    """Read one public profile as a source of candidate status IDs only, never as evidence."""
    from ingest_x_news import disclosure_time

    if not re.fullmatch(r'[a-z0-9_]{1,15}', handle):
        raise ValueError('invalid profile')
    origin = 'https://www.sotwe.com/'
    url = origin + handle
    rules = RobotFileParser()
    policy = download(origin + 'robots.txt').decode('utf-8')
    if not re.search(r'(?im)^user-agent:', policy):
        raise ValueError('no robots policy')
    rules.parse(policy.splitlines())
    if not rules.can_fetch(USER_AGENT, url):
        raise ValueError('profile unavailable')
    page = download(url).decode('utf-8').replace(r'\u002F', '/')
    if not re.search(r'<title>[^<]*@' + re.escape(handle) + r'\b', page, re.I):
        raise ValueError('unexpected profile')
    # Media links also cover replies where the timeline reuses a parent ID.
    ids = set(re.findall(
        rf'https://(?:x|twitter)\.com/{handle}/status/([1-9][0-9]{{12,18}})\b', page, re.I
    ))
    # Text-only posts have no media permalink. Require both a status record
    # and its matching visible timestamp. Never run scripts from an index.
    times = {
        match[1] for match in re.finditer(r'<time datetime="([^"]+)"', page)
        if plain(page[max(0, match.start() - 350):match.start()]).casefold().endswith('@' + handle)
    }
    for pid in re.findall(r'\{id:"([1-9][0-9]{12,18})",retweetCount:', page):
        stamp = disclosure_time(pid).astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')
        if stamp in times:
            ids.add(pid)
    if not ids:
        raise ValueError('no status links on profile')
    return [
        dict(url=f'https://x.com/{handle}/status/{pid}', published_at=disclosure_time(pid).isoformat())
        for pid in sorted(ids, key=int, reverse=True)[:24]
    ]


class JraIndex(HTMLParser):
    """JRA dates its news paths YYYYMM/MMDDnn. These are notice dates."""

    def __init__(self):
        super().__init__()
        self.rows, self.parts = [], []
        self.article = None
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'a':
            match = re.fullmatch(r'/news/(\d{4})(\d\d)/\2(\d\d)\d+\.html', attrs.get('href') or '')
            if match:
                self.article = (urljoin(JRA, match[0]), date(*map(int, match.groups())).isoformat())
                self.parts = []
        if self.article and tag == 'div' and 'txt' in (attrs.get('class') or '').split():
            self.in_title = True

    def handle_data(self, value):
        if self.article and self.in_title:
            self.parts.append(value)

    def handle_endtag(self, tag):
        if tag == 'div':
            self.in_title = False
        if tag == 'a' and self.article:
            url, day = self.article
            if self.parts:
                self.rows.append(
                    dict(url=url, title=''.join(self.parts).strip(), text='', published_at=day, source='JRA')
                )
            self.article = None
            self.in_title = False


def jra_entries(body):
    parser = JraIndex()
    try:
        html = body.decode('utf-8')
    except UnicodeDecodeError:
        html = body.decode('cp932')
    parser.feed(html)
    if not parser.rows:
        raise ValueError('no dated JRA announcements found')
    return parser.rows


def catalog_names(horses, news):
    names = {h['id']: {h['name']} for h in horses}
    for e in news:
        if e.get('riding_name') and e['horse_id'] in names:
            names[e['horse_id']].add(e['riding_name'])
    return names


def search_url(names, start, end):
    terms = ' OR '.join('"' + name.replace('"', '') + '"' for name in sorted(set(names)))
    topic = '競馬 OR 馬術 OR 牧場 OR 乗馬 OR 繁殖 OR 引退馬'
    query = f'({terms}) ({topic}) after:{start-timedelta(days=1)} before:{end+timedelta(days=1)}'
    return 'https://news.google.com/rss/search?' + urlencode(dict(q=query, hl='ja', gl='JP', ceid='JP:ja'))


def feed_settings(raw):
    raw = raw.strip()
    if not raw:
        return []
    values = json.loads(raw) if raw.startswith('[') else re.split(r'[,\n]+', raw)
    if not isinstance(values, list) or not all(isinstance(s, str) for s in values):
        raise ValueError('expected feed addresses')
    return list(dict.fromkeys(s.strip() for s in values if s.strip()))


def matchers(names):
    return {hid: [name_matcher(v) for v in values] for hid, values in names.items()}


def match_entry(entry, patterns):
    text = unicodedata.normalize('NFKC', entry['title'] + ' ' + entry['text'])
    topics = [key for key, rule in RULES if rule.search(text)]
    horses = sorted(hid for hid, ps in patterns.items() if any(p.search(text) for p in ps))
    return horses, topics


def lead_id(url):
    return 'media-' + sha256(url.encode('utf-8')).hexdigest()[:24]
