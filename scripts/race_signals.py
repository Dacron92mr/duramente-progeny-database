"""Discover recent starters in the official JRA meeting reports and NAR results CSV."""
import csv
from datetime import datetime, timedelta
from io import BytesIO, StringIO
import re
import unicodedata
from zipfile import ZipFile

JRA = 'https://www.jra.go.jp/datafile/seiseki/report/'
NAR = 'https://www.keiba.go.jp/KeibaWeb/DataDownload/RaceDataDownload'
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


def jra_pdf_starters(blob):
    from pdfminer.high_level import extract_text
    return jra_starters(extract_text(BytesIO(blob), maxpages=64))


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
        for day, pdf in meetings:
            doc = {'name': record['name'], 'date': day, 'url': pdf}
            record['documents'].append(doc)
            blob = read_source(doc, client.get_bytes)
            if blob is None:
                continue
            starters = parse_source(doc['name'], pdf, jra_pdf_starters, blob)
            course_key = re.search(r'-\d+([a-z]+)\d+\.pdf$', pdf, re.I)[1].lower()
            if course_key not in JRA_COURSES:
                raise ValueError(f"JRA results {pdf}: unknown racecourse {course_key}")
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
    return signals, sources
