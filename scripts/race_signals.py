"""Discover recent starters in the official JRA meeting reports and NAR results CSV."""
import csv
from datetime import datetime, timedelta
from html import escape
from io import BytesIO, StringIO
import re
import unicodedata
from zipfile import ZipFile
from sync_sources import Tables, check_access_challenge, clean

JRA = 'https://www.jra.go.jp/datafile/seiseki/report/'
NAR = 'https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload'
SIRE_RESULTS = 'https://db.netkeiba.com/horse/select.html?id=2012104511&mode=en&type=sire&year='
JRA_COURSES = dict(sapporo='札幌', hakodate='函館', fukushima='福島', niigata='新潟', tokyo='東京',
                   nakayama='中山', chukyo='中京', kyoto='京都', hanshin='阪神', kokura='小倉')


def jra_meetings(page, year, start, end):
    sections = re.split(r'<h3[^>]*>\s*(\d{1,2})月(\d{1,2})日[^<]*</h3>', page, flags=re.I)
    if len(sections) < 4:
        raise ValueError('JRA calendar has no dated result sections')
    meetings = []
    for m, d, body in zip(sections[1::3], sections[2::3], sections[3::3]):
        day = datetime(year, int(m), int(d)).date()
        if not start <= day <= end:
            continue
        # The directory also contains betting totals and a second course-based index.
        body = re.split(r'<h[12][\s>]', body, maxsplit=1, flags=re.I)[0]
        links = re.findall(r'href="('+str(year)+r'/'+str(year)+r'-\d+[a-z]+\d+\.pdf)"', body, re.I)
        meetings.extend((day.isoformat(), JRA+path) for path in dict.fromkeys(links))
    return meetings


def jra_starters(text):
    # JRA embeds fullwidth digits and the gelding marker as CIDs in some meeting PDFs.
    text = unicodedata.normalize('NFKC', text)
    text = re.sub(r'\(cid:(98(?:7[2-9]|8[01]))\)', lambda m: str(int(m[1])-9872), text)
    rows = re.findall(r'(?:\(cid:\d+\)|\d)\s+([ァ-ヺー][ァ-ヺー \t　]*?)\s+(牡|牝|セ|せん|\(cid:8\))\s*(\d{1,2})', text)
    if not rows:
        raise ValueError('JRA result PDF contains no recognizable starter rows')
    return {(re.sub(r'\s+', '', name), 'セン' if sex in ('せん','セ','(cid:8)') else sex, int(age))
            for name,sex,age in rows}



def nar_starters(blob, month, start, end, by_name, url):
    with ZipFile(BytesIO(blob)) as z:
        info = z.getinfo(month+'_horselist.csv')
        if info.file_size > 32_000_000:
            raise ValueError('NAR horse results exceed size limit')
        rows = csv.DictReader(StringIO(z.read(info).decode('utf-8-sig')))
        required = {'馬名', '父馬名', '母馬名', '生年月日', '競走年月日', '競馬場', 'レース番号', '着順'}
        if not required.issubset(rows.fieldnames or []):
            raise ValueError('NAR result columns changed')
        signals = []
        for row in rows:
            if row['父馬名'] != 'ドゥラメンテ' or not row['着順'].strip():
                continue
            horse = by_name.get(row['馬名'])
            if not horse or horse['dam'] != row['母馬名'] or (horse.get('foal_birth_date') or '').replace('-', '') != row['生年月日']:
                continue
            day = datetime.strptime(row['競走年月日'], '%Y%m%d').date()
            if start <= day <= end:
                signals.append({'horse_id': horse['id'], 'date': day.isoformat(), 'course': row['競馬場'],
                                'finish': row['着順'].strip(), 'race_no': row['レース番号'], 'source': 'NAR', 'url': url})
        return signals


def read_source(record, request):
    """Keep unavailable official documents eligible for the next rotation."""
    try:
        body = request(record['url'])
    except (OSError, RuntimeError) as exc:
        record.update(status='failed', detail=str(exc))
        return None
    except (UnicodeError, LookupError) as exc:
        raise ValueError(f"{record['name']} {record['url']}: {exc}") from exc

    # Some official download pages return a notice with HTTP 200 before publication.
    sample = body[:8192]
    if isinstance(sample, bytes):
        sample = sample.decode('utf-8', errors='ignore')
    if not body or (sample.lstrip().startswith('<') and re.search(
            r'(?:<title[^>]*>|<h[1-3][^>]*>|<p[^>]*>)\s*(?:404\b|'
            r'(?:ただいま|現在)?(?:準備中|公開準備中|データ準備中)|'
            r'該当するデータ(?:はありません|がありません))', sample, re.I)):
        record.update(status='failed', detail='官方成绩文件尚未发布')
        return None
    return body


def parse_source(name, url, parser, *args):
    # A downloaded document that fails validation must reach the sync failure report.
    try:
        return parser(*args)
    except Exception as exc:
        raise ValueError(f'{name} {url}: {exc}') from exc


class UnreadableMeeting(ValueError):
    """A JRA meeting PDF with an unusable embedded character map."""


def jra_pdf_starters(blob):
    from pdfminer.high_level import extract_text
    # Some reports have a readable meeting heading but unmapped glyphs throughout
    # the race tables. Do not mistake an arbitrary parser failure for this format.
    first = extract_text(BytesIO(blob), maxpages=1)
    if (re.search(r'第\d+回\s*\S+競馬\s*第\d+日', first)
            and first.count('\ufffd') >= 100 and first.count('(cid:') >= 100
            and not re.search('[牝牡]', first)):
        raise UnreadableMeeting('JRA result PDF has an unreadable character map')
    return jra_starters(extract_text(BytesIO(blob), maxpages=64))


def sire_page(page, year, meetings, by_id, url):
    check_access_challenge(page)
    headings = [clean(s) for s in re.findall(r'<h[12]\b[^>]*>(.*?)</h[12]>', page, re.S | re.I)]
    if 'ドゥラメンテ' not in headings or f'抽出[中央種牡馬{year}年度出走レース]' not in headings:
        raise ValueError('unexpected sire or race index')
    parser = Tables()
    parser.feed(page)
    tables = [t['rows'] for t in parser.tables if t['attrs'].get('summary') == 'レース検索結果']
    if len(tables) != 1 or len(tables[0]) < 2:
        raise ValueError('sire result table missing')
    header, *rows = tables[0]
    fields = [clean(c['text']) for c in header]
    if any(fields.count(k) != 1 for k in ('日付', '開催', '馬名', 'レース名', '着順')):
        raise ValueError('sire result columns changed')
    found, dates = [], []
    for cells in rows:
        if len(cells) != len(fields):
            raise ValueError('sire result row length changed')
        row = dict(zip(fields, cells))
        day = datetime.strptime(clean(row['日付']['text']), '%Y/%m/%d').date().isoformat()
        if not day.startswith(str(year)) or (dates and day > dates[-1]):
            raise ValueError('unexpected sire index date order')
        dates.append(day)
        meeting = clean(row['開催']['text'])
        if (day, meeting) not in meetings:
            continue
        horse_link = re.fullmatch(r'(?:https://db\.netkeiba\.com)?/horse/(\d{10})/', next(iter(row['馬名']['links']), ''))
        race_link = re.fullmatch(r'(?:https://db\.netkeiba\.com)?/race/(\d{12})/', next(iter(row['レース名']['links']), ''))
        horse = horse_link and by_id.get(horse_link[1])
        if not horse or clean(horse['name']) != clean(row['馬名']['text']) or not race_link:
            raise ValueError('sire result identity mismatch')
        found.append(dict(horse_id=horse['id'], date=day, course=meetings[day, meeting],
                          source='netkeiba sire', url=url, race_id=race_link[1],
                          finish=clean(row['着順']['text'])))
    return found, dates


def sire_starters(page, year, meetings, horses, url, read_next=None):
    """Use the sire index only to select profiles. Never import a result from it."""
    by_id = {str(h['netkeiba_id']): h for h in horses if h.get('netkeiba_id')}
    days = [day for day, _ in meetings]
    found, previous, newest = [], None, None
    current = url
    for number in range(1, 11):
        rows, dates = sire_page(page, year, meetings, by_id, current)
        if previous and dates[0] > previous:
            raise ValueError('unexpected sire index page order')
        found.extend(rows)
        newest = newest or dates[0]
        previous = dates[-1]
        if previous < min(days) or len(dates) < 20:
            return found, newest >= max(days)
        # Only request a known, same-year URL explicitly linked by the previous page.
        current = f'{url}&page={number+1}'
        if not read_next or number == 10 or f'href="{escape(current)}"' not in page:
            break
        page = read_next(current)
        if not page:
            break
    # A truncated index can supply leads, but cannot move the checkpoint.
    return found, False


def weekend_starters(client, day, horses, *, required=None):
    """Discover runners while JRA meeting PDFs lag. Never publish from a race card."""
    url = f'https://www.jra.go.jp/keiba/calendar{day:%Y}/{day:%m}/{day:%m%d}.html'
    source = dict(name='netkeiba race', date=day.isoformat(), url=url, documents=[])
    program = read_source(source, client.get_bytes)
    if program is None:
        return [], source
    text = unicodedata.normalize('NFKC', program.decode('utf-8'))
    day_pattern = rf'{day.year}年0?{day.month}月0?{day.day}日'
    if not re.search(day_pattern + r'[^<]*競馬番組', text):
        raise ValueError('JRA race program date mismatch')
    codes = {course: index for index, course in enumerate(JRA_COURSES.values(), 1)}
    meetings = re.findall(r'<div class="main">(\d+)回(\S+?)第?(\d+)日</div>(.*?)(?=<div class="main">|$)', text, re.S)
    if not meetings:
        raise ValueError('JRA race program contains no meetings')
    roster = {str(h['netkeiba_id']): h for h in horses if h.get('netkeiba_id')}
    signals = []
    seen = set()
    for meet, course, number, body in meetings:
        key = f'{int(meet)}{course}{int(number)}'
        if required and key not in required:
            continue
        seen.add(key)
        races = re.findall(r'<th scope="row" class="num">(\d+)<span>レース</span></th>(.*?)</tr>', body, re.S)
        if course not in codes or not races or [int(n) for n, _ in races] != list(range(1, len(races)+1)):
            raise ValueError('unexpected JRA program layout')
        for n, description in races:
            if re.search(r'<p class="race_class">2歳(?!以上)', description) and day.year > 2024:
                continue  # Last Duramente crop was born in 2022.
            race_id = f'{day.year}{codes[course]:02}{int(meet):02}{int(number):02}{int(n):02}'
            card = dict(url=f'https://race.netkeiba.com/race/result.html?race_id={race_id}', name=source['name'])
            source['documents'].append(card)
            raw = read_source(card, client.get_bytes)
            if raw is None:
                continue
            page = raw.decode('utf-8')
            check_access_challenge(page)
            if not re.search(day_pattern + rf'\s*{course}{int(n)}R', page):
                raise ValueError('result date, course or race number mismatch')
            parser = Tables()
            parser.feed(page)
            tables = [t['rows'] for t in parser.tables if t['attrs'].get('summary') == '全着順']
            if len(tables) != 1 or len(tables[0]) < 2:
                raise ValueError('result table missing')
            header, *rows = tables[0]
            if [clean(c['text']) for c in header[:5]] != ['着順', '枠', '馬番', '馬名', '性齢']:
                raise ValueError('result columns changed')
            for cells in rows:
                if len(cells) != len(header):
                    raise ValueError('result row length changed')
                if clean(cells[0]['text']) in ('取消', '除外'):
                    continue
                link = next(iter(cells[3]['links']), '')
                match = re.fullmatch(r'(?:https://db\.netkeiba\.com)?/horse/(\d{10})/?', link)
                if not match:
                    raise ValueError('missing runner identity')
                horse = roster.get(match[1])
                if not horse:
                    continue
                if (clean(cells[3]['text']) != horse['name'] or
                        clean(cells[4]['text'])[1:] != str(day.year - horse['birth_year'])):
                    raise ValueError('netkeiba race identity mismatch')
                signals.append(dict(horse_id=horse['id'], date=day.isoformat(), course=course,
                                    race_id=race_id, race_no=n, finish=clean(cells[0]['text']),
                                    source=source['name'], url=card['url']))
            card['status'] = 'ok'
    if required and seen != required:
        raise ValueError('JRA program does not match unreadable meeting')
    source.update(matches=len(signals),
                  status='ok' if all(c['status'] == 'ok' for c in source['documents']) else 'partial')
    return signals, source


def discovery_window(today, meta):
    # Thursday morning to Monday morning spans five Japanese racing dates.
    checkpoint = meta.get('last_complete_race_discovery')
    if checkpoint:
        previous = datetime.strptime(checkpoint, '%Y-%m-%d').date()
        return max(5, (today - previous).days + 1)
    return 5


def discover(client, horses, today, window=5):
    start = today - timedelta(days=window-1)
    by_name = {h['name']: h for h in horses if h.get('netkeiba_id')}
    signals, sources = [], []
    months = sorted({(today-timedelta(days=n)).strftime('%Y%m') for n in range(window)})
    for month in months:
        url = f'{NAR}?type=monthly&k_year={month[:4]}&k_month={int(month[4:])}'
        record = {'name': 'NAR results', 'url': url}
        sources.append(record)
        archive = read_source(record, client.get_bytes)
        if archive is None:
            continue
        found = parse_source(record['name'], url, nar_starters, archive, month, start, today, by_name, url)
        signals.extend(found)
        record.update(status='ok', matches=len(found))
    for year in range(start.year, today.year+1):
        url = JRA + str(year) + '.html'
        record = {'name': 'JRA results', 'url': url, 'documents': []}
        sources.append(record)
        calendar = read_source(record, client.get)
        if calendar is None:
            continue
        meetings = parse_source(record['name'], url, jra_meetings, calendar, year, start, today)
        unreadable = {}
        for day, pdf in meetings:
            doc = {'name': record['name'], 'date': day, 'url': pdf}
            record['documents'].append(doc)
            blob = read_source(doc, client.get_bytes)
            if blob is None:
                continue
            meet, course_key, number = re.search(r'-(\d+)([a-z]+)(\d+)\.pdf$', pdf, re.I).groups()
            course_key = course_key.lower()
            if course_key not in JRA_COURSES:
                raise ValueError(f"JRA results {pdf}: unknown racecourse {course_key}")
            try:
                starters = jra_pdf_starters(blob)
            except UnreadableMeeting as exc:
                course = JRA_COURSES[course_key]
                unreadable[day, f'{int(meet)}{course}{int(number)}'] = course
                doc.update(status='unreadable', detail=str(exc))
                continue
            except Exception as exc:
                raise ValueError(f"JRA results {pdf}: {exc}") from exc
            selected = []
            for name, sex, age in sorted(starters):
                horse = by_name.get(name)
                if not horse or horse.get('birth_year') != year-age: continue
                if sex == '牝' and horse.get('sex') != '牝' or sex != '牝' and horse.get('sex') == '牝': continue
                selected.append({'horse_id': horse['id'], 'date': day, 'source': 'JRA', 'url': pdf,
                                 'course': JRA_COURSES[course_key], 'official_age': age, 'official_sex': sex})
            signals.extend(selected)
            doc.update(status='ok', starter_names=len(starters), matches=len(selected))
        record['status'] = 'partial' if any(d['status'] != 'ok' for d in record['documents']) else 'ok'
        if unreadable:
            index = SIRE_RESULTS + str(year)
            fallback = {'name': 'netkeiba sire', 'url': index}
            sources.append(fallback)
            page = read_source(fallback, client.get)
            def read_next(next_url):
                doc = {'name': fallback['name'], 'url': next_url}
                fallback.setdefault('documents', []).append(doc)
                body = read_source(doc, client.get)
                if body:
                    doc['status'] = 'ok'
                return body
            covered = False
            if page is not None:
                found, covered = parse_source(fallback['name'], index, sire_starters, page, year,
                                              unreadable, horses, index, read_next)
                signals.extend(found)
                fallback.update(status='ok' if covered else 'partial', matches=len(found))
            if not covered:
                # A PDF URL may exist before either its text or the sire index is usable.
                # Revisit all affected dates in the window, even on a midweek catch-up.
                cards = []
                for iso in sorted({key[0] for key in unreadable}):
                    required = {key for stamp, key in unreadable if stamp == iso}
                    rows, source = weekend_starters(client, datetime.fromisoformat(iso).date(),
                                                    horses, required=required)
                    signals.extend(rows)
                    sources.append(source)
                    cards.append(source)
                if all(source['status'] == 'ok' for source in cards):
                    covered = True
                    fallback.update(status='fallback', via='netkeiba race')
            if covered and all(d['status'] in ('ok', 'unreadable') for d in record['documents']):
                record['status'] = 'fallback'
    yesterday = today - timedelta(days=1)
    if today.weekday() in (0, 6) and yesterday >= start and not any(
        doc['date'] == yesterday.isoformat() for s in sources if s['name'] == 'JRA results'
        for doc in s['documents']
    ):
        found, extra = weekend_starters(client, yesterday, horses)
        signals.extend(found)
        sources.append(extra)
    return signals, sources
