"""Discover recent starters in the official JRA meeting reports and NAR results CSV."""
import csv
from datetime import datetime, timedelta
from io import BytesIO, StringIO
import re
import unicodedata
from zipfile import ZipFile, BadZipFile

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


def discover(client, horses, today, window=4):
    start = today - timedelta(days=window-1)
    by_name = {h['name']: h for h in horses if h.get('netkeiba_id')}
    signals, sources = [], []
    months = sorted({(today-timedelta(days=n)).strftime('%Y%m') for n in range(window)})
    for month in months:
        url = f'{NAR}?type=monthly&k_year={month[:4]}&k_month={int(month[4:])}'
        record = {'name':'NAR results', 'url':url}
        try:
            found = nar_starters(client.get_bytes(url), month, start, today, by_name, url)
            signals.extend(found);record.update(status='ok', matches=len(found))
        except (ValueError, KeyError, OSError, RuntimeError, BadZipFile) as exc:
            record.update(status='failed', detail=str(exc))
        sources.append(record)
    for year in range(start.year, today.year+1):
        url = JRA+str(year)+'.html';record={'name':'JRA results','url':url,'documents':[]}
        try:
            from pdfminer.high_level import extract_text
            from pdfminer.pdfexceptions import PDFException
            meetings = jra_meetings(client.get(url), year, start, today)
            for day, pdf in meetings:
                doc = {'date':day, 'url':pdf};record['documents'].append(doc)
                try:
                    starters = jra_starters(extract_text(BytesIO(client.get_bytes(pdf)), maxpages=64))
                    course = JRA_COURSES[re.search(r'-\d+([a-z]+)\d+\.pdf$',pdf)[1]]
                    selected = []
                    for name,sex,age in sorted(starters):
                        h = by_name.get(name)
                        if not h or h.get('birth_year') != year-age: continue
                        if sex == '牝' and h.get('sex') != '牝' or sex != '牝' and h.get('sex') == '牝': continue
                        selected.append({'horse_id':h['id'], 'date':day,'source':'JRA','url':pdf,
                                         'course':course,'official_age':age,'official_sex':sex})
                    signals.extend(selected)
                    doc.update(status='ok', starter_names=len(starters), matches=len(selected))
                except (KeyError, ValueError, OSError, RuntimeError, EOFError, PDFException) as exc:
                    doc.update(status='failed', detail=str(exc))
            record['status'] = 'partial' if any(d['status'] != 'ok' for d in record['documents']) else 'ok'
        except (ImportError, ValueError, OSError, RuntimeError) as exc:
            record.update(status='failed',detail=str(exc))
        sources.append(record)
    return signals, sources
