"""Public-page adapters. No positional scraping, authentication or challenge bypass."""
from html.parser import HTMLParser
import html
import re
import unicodedata
from datetime import datetime, timezone
from urllib.parse import urljoin

def clean(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', html.unescape(str(value or ''))))

def text(value):
    return html.unescape(re.sub('<[^>]+>', '', value)).strip()

class Tables(HTMLParser):
    def __init__(self):
        super().__init__(); self.tables=[]; self.stack=[]; self.cell=None; self.row=None
    def handle_starttag(self, tag, attrs):
        attrs=dict(attrs)
        if tag == 'table':
            table={'attrs':attrs,'rows':[]}; self.tables.append(table); self.stack.append(table)
        elif tag == 'tr' and self.stack: self.row=[]
        elif tag in ('td','th') and self.row is not None:
            self.cell={'text':'','links':[],'attrs':attrs}; self.row.append(self.cell)
        elif tag == 'a' and self.cell is not None: self.cell['links'].append(attrs.get('href',''))
    def handle_data(self, data):
        if self.cell is not None: self.cell['text'] += data
    def handle_endtag(self, tag):
        if tag in ('td','th'): self.cell=None
        elif tag == 'tr' and self.stack and self.row is not None:
            self.stack[-1]['rows'].append(self.row); self.row=None
        elif tag == 'table' and self.stack: self.stack.pop()

class JbisSireIndexGrids(HTMLParser):
    """Read JBIS' div-based generation and racing-year grids by hierarchy."""
    def __init__(self):
        super().__init__(); self.depth=0; self.target=None; self.target_depth=None; self.inner_depth=None
        self.row=None; self.row_depth=None; self.cell=None; self.cell_depth=None
        self.rows={'crops':[],'annual':[]}
    def handle_starttag(self, tag, attrs):
        if tag!='div': return
        self.depth+=1; classes=set(dict(attrs).get('class','').split())
        if 'data-7-1' in classes or 'data-7-2' in classes:
            self.target='crops' if 'data-7-1' in classes else 'annual';self.target_depth=self.depth
        elif self.target and 'data-7__inner' in classes:
            self.inner_depth=self.depth
        elif self.inner_depth and self.depth==self.inner_depth+1:
            self.row=[];self.row_depth=self.depth
        elif self.row is not None and self.depth==self.row_depth+1:
            self.cell=[];self.cell_depth=self.depth
    def handle_data(self, data):
        if self.cell is not None: self.cell.append(data)
    def handle_endtag(self, tag):
        if tag!='div': return
        if self.cell_depth==self.depth:
            self.row.append(clean(''.join(self.cell)));self.cell=None;self.cell_depth=None
        if self.row_depth==self.depth:
            self.rows[self.target].append(self.row);self.row=None;self.row_depth=None
        if self.inner_depth==self.depth: self.inner_depth=None
        if self.target_depth==self.depth: self.target=None;self.target_depth=None
        self.depth-=1

def _integer(value):
    value=clean(value).replace(',','')
    if not re.fullmatch(r'\d+',value): raise ValueError('invalid JBIS integer')
    return int(value)

def _decimal(value):
    value=clean(value)
    if not re.fullmatch(r'\d+(?:\.\d+)?',value): raise ValueError('invalid JBIS index')
    return float(value)

def _yen(value):
    value=clean(value).replace(',','')
    if not re.fullmatch(r'\d+円',value): raise ValueError('invalid JBIS yen amount')
    return int(value[:-1])

def parse_jbis_sire_indices(page, sire_name='ドゥラメンテ'):
    """Parse official weekly AEI/CPI values without deriving missing denominators."""
    identity(page,{'name':sire_name})
    parser=JbisSireIndexGrids();parser.feed(page)
    crop_rows=parser.rows['crops'];annual_rows=parser.rows['annual']
    crop_header=['種付年度','種付頭数','生産頭数','血統登録頭数','出走頭数','勝馬頭数','入着頭数','2歳勝馬頭数','重賞勝馬頭数','収得賞金']
    annual_header=['年度','出走頭数','出走回数','勝馬頭数','勝鞍回数','重賞勝馬','重賞勝鞍','1着賞金','重賞賞金','収得賞金']
    if not crop_rows or crop_rows[0][:10]!=crop_header or not crop_rows[0][10].startswith('AEI'):
        raise ValueError('JBIS crop index headers changed')
    if not annual_rows or annual_rows[0][:10]!=annual_header or not annual_rows[0][10].startswith('AEI') or annual_rows[0][11]!='重賞AEI':
        raise ValueError('JBIS annual index headers changed')
    crops=[]
    for row in crop_rows[1:]:
        if not row or not re.fullmatch(r'\d{4}',row[0]): continue
        if len(row)!=11: raise ValueError('JBIS crop index row changed')
        crops.append({'covering_year':_integer(row[0]),'birth_year':_integer(row[0])+1,'mares':_integer(row[1]),
            'foals':_integer(row[2]),'registrations':_integer(row[3]),'starters':_integer(row[4]),
            'winners':_integer(row[5]),'placers':_integer(row[6]),'two_year_old_winners':_integer(row[7]),
            'graded_winners':_integer(row[8]),'earnings_yen':_yen(row[9]),'aei':_decimal(row[10])})
    crop_total=next((row for row in crop_rows if row and row[0]=='合計'),None)
    if not crop_total or len(crop_total)!=9: raise ValueError('JBIS crop total row changed')
    annual=[]
    for row in annual_rows[1:]:
        if not row or not re.fullmatch(r'\d{4}',row[0]): continue
        if len(row)!=12: raise ValueError('JBIS annual index row changed')
        annual.append({'year':_integer(row[0]),'starters':_integer(row[1]),'starts':_integer(row[2]),
            'winners':_integer(row[3]),'wins':_integer(row[4]),'graded_winners':_integer(row[5]),
            'graded_wins':_integer(row[6]),'first_prize_yen':_yen(row[7]),'graded_prize_yen':_yen(row[8]),
            'earnings_yen':_yen(row[9]),'aei':_decimal(row[10]),'graded_aei':_decimal(row[11])})
    annual_total=next((row for row in annual_rows if row and row[0]=='合計'),None)
    if not annual_total or len(annual_total)!=12: raise ValueError('JBIS annual total row changed')
    cpi_values=[_decimal(value) for value in re.findall(r'CPI.*?=\s*(\d+(?:\.\d+)?)',page,re.S)]
    if not cpi_values or len(set(cpi_values))!=1: raise ValueError('JBIS CPI missing or inconsistent')
    date_match=re.search(r'中央：\s*(\d{4})年(\d{1,2})月(\d{1,2})日現在',page)
    if not date_match: raise ValueError('JBIS update date missing')
    source_date=datetime(*(int(value) for value in date_match.groups())).date().isoformat()
    crop_aei=_decimal(crop_total[-1]);annual_aei=_decimal(annual_total[-2]);cpi=cpi_values[0]
    crop_earnings=_yen(crop_total[-2]);annual_earnings=_yen(annual_total[9])
    if len(crops)<5 or len(annual)<2 or crop_earnings!=annual_earnings: raise ValueError('JBIS index totals failed validation')
    for rows, year_key in ((crops, 'covering_year'), (annual, 'year')):
        if len({row[year_key] for row in rows}) != len(rows):
            raise ValueError('Duplicate year in JBIS index table')
        if sum(row['earnings_yen'] for row in rows) != crop_earnings:
            raise ValueError('JBIS earnings do not match the published total')
    indices = [crop_aei, annual_aei, *(row['aei'] for row in crops + annual)]
    if any(not 0<=value<=20 for value in indices) or not 0<cpi<=20: raise ValueError('JBIS index outside expected range')
    return {
        'source':{'name':'JBIS-Search','url':'https://www.jbis.or.jp/horse/0001151936/sire/generation/thorough_c/','updated_at':source_date},
        'summary':{'crop_aei':crop_aei,'annual_aei':annual_aei,'cpi':cpi,
            'aei_cpi_ratio':round(crop_aei/cpi,2),'starters':_integer(crop_total[2]),'earnings_yen':crop_earnings},
        'crops':crops,'annual':annual,
        'definitions':{
            'aei':'产驹平均收得奖金与同期全部出赛马平均收得奖金之比；1.00为同期平均。',
            'cpi':'配种母马与其他种牡马所生兄弟马的平均收得奖金与同期全部出赛马平均收得奖金之比。',
            'ratio':'AEI÷CPI，由本站根据JBIS公布值计算，用于并列观察产驹表现与母群质量。'
        }
    }

class SourceAccessChallenge(ValueError):
    """An upstream challenge or access-limit page replaced the expected response."""

def check_access_challenge(page):
    # Links to access help and third-party captcha assets occur on ordinary pages.
    # Require an interstitial widget or an explicit message in the visible page.
    if re.search(r'window\._cf_chl_opt\b|<script\b[^>]*\bsrc=["\']/cdn-cgi/challenge-platform/'
                 r'|<(?:form|div|input)\b[^>]*\bid=["\']cf-chl-[^"\']+', page, re.I):
        raise SourceAccessChallenge('Cloudflare challenge page')
    if re.search(r'<form\b[^>]*\b(?:id|name)=["\'](?:challenge-form|captcha(?:[_-]form)?)["\']'
                 r'|<form\b[^>]*\baction=["\'](?:/[^"\']*/)?/?captcha(?:["\'/?])', page, re.I):
        raise SourceAccessChallenge('CAPTCHA challenge form')

    # Do not search inside anchors, script bodies, URLs, or unrelated prose.
    message = (r'(?:(?:HTTP\s+)?(?:403|429)\s*[-:]?\s*)?'
               r'(?:captcha|access denied|too many requests|access limit(?: exceeded)?'
               r'|アクセス制限(?:中)?|(?:現在|ただいま)?[、 ]*アクセス(?:が集中|が制限され)'
               r'(?:して|されて|て|し)?(?:おります|います)?)[.。!！]?')
    match = re.search(r'<(title|h[12]|p|div|body)\b[^>]*>\s*(' + message +
                      r')\s*</\1\s*>', page, re.I)
    if match:
        raise SourceAccessChallenge(f'access limit message: {match[2]}')
    if re.fullmatch(r'\s*' + message + r'\s*', page, re.I):
        raise SourceAccessChallenge('plain-text access limit message')

def identity(page, horse):
    check_access_challenge(page)
    title=re.search(r'<title[^>]*>(.*?)</title>',page,re.S|re.I)
    if not title or clean(horse['name']) not in clean(text(title.group(1))):
        raise ValueError('horse identity missing or mismatched')

def money(value):
    value=clean(value).replace(',','')
    if value in ('','-','--'): return None
    if not re.fullmatch(r'(?:\d+(?:\.\d+)?億)?(?:\d+(?:\.\d+)?万)?(?:\d+(?:\.\d+)?)?円',value):
        raise ValueError('unrecognized earnings unit')
    result=0.0
    for unit,multiplier in [('億',10000),('万',1)]:
        match=re.search(r'(\d+(?:\.\d+)?)'+unit,value)
        if match: result += float(match.group(1))*multiplier
    if '億' not in value and '万' not in value: result=float(value[:-1])/10000
    return round(result,4)

def parse_profile(page, horse, source):
    identity(page,horse)
    if source == 'jbis':
        match=re.search(r'<dt>\s*総賞金\s*</dt>\s*<dd[^>]*>(.*?)</dd>',page,re.S)
        if not match: raise ValueError('JBIS earnings field missing')
        amount=money(text(match.group(1)))
        if amount is None: raise ValueError('JBIS earnings empty')
        return {'earnings_jbis':amount}
    parser=Tables();parser.feed(page)
    tables=[t for t in parser.tables if 'プロフィール' in t['attrs'].get('summary','')]
    if not tables: raise ValueError('netkeiba profile table missing')
    fields={clean(row[0]['text']): text(row[1]['text']) for table in tables for row in table['rows'] if len(row)==2}
    result={}
    for label,key in [('通算成績','career_summary'),('主な勝鞍','major_win')]:
        if fields.get(label): result[key]=fields[label]
    amounts=[money(v) for k,v in fields.items() if k.startswith('獲得賞金')]
    if not amounts or any(v is None for v in amounts): raise ValueError('earnings fields incomplete')
    # Source-labelled affiliation only; never infer a stable from a race venue.
    trainer=re.fullmatch(r'(.+?)\s*[(（]([^()（）]+)[)）]',fields.get('調教師',''))
    if trainer:
        result['trainer']=clean(trainer.group(1))
        result['affiliation']=clean(trainer.group(2))
        region=result['affiliation']
        result['trainer_region']=region if region in ('美浦','栗東') else '地方' if region in ('大井','川崎','船橋','浦和','北海道','岩手','金沢','笠松','愛知','兵庫','高知','佐賀') else horse.get('trainer_region')
    if fields.get('馬主'): result['owner']=fields['馬主']
    result['earnings_netkeiba']=round(sum(amounts),4)
    return result

def parse_races(page, horse, *, check_sectionals=True):
    identity(page,horse)
    parser=Tables();parser.feed(page)
    table=next((t for t in parser.tables if '競走戦績' in t['attrs'].get('summary','')),None)
    if not table or not table['rows']: raise ValueError('race table missing')
    headers=[clean(c['text']) for c in table['rows'][0]]
    required=['日付','開催','レース名','着順','距離','頭数','騎手','斤量','馬体重','上り','賞金']
    if any(headers.count(k)!=1 for k in required): raise ValueError('race headers changed')
    output=[]
    for cells in table['rows'][1:]:
        if len(cells)!=len(headers): raise ValueError('race row/header length mismatch')
        row={key:cells[i] for i,key in enumerate(headers)}
        get=lambda key: text(row.get(key,{}).get('text',''))
        date=get('日付')
        parsed=datetime.strptime(date,'%Y/%m/%d').date()
        if parsed > datetime.now(timezone.utc).date(): raise ValueError('future race result')
        race_id=next((re.search(r'/race/([0-9A-Za-z]+)/',u).group(1) for u in row['レース名']['links'] if re.search(r'/race/([0-9A-Za-z]+)/',u)),None)
        if not race_id: raise ValueError('race ID missing')
        finish_text=get('着順');finish_match=re.match(r'^(\d+)',finish_text)
        finish=int(finish_match.group(1)) if finish_match else None
        distance=clean(get('距離'));match=re.fullmatch(r'([芝ダ障])([0-9]+)',distance)
        if not match: raise ValueError('invalid distance')
        numeric=lambda key: float(get(key).replace(',','')) if re.fullmatch(r'[\d,]+(?:\.\d+)?',get(key)) else None
        result={'source':'netkeiba','race_id':race_id,'race_url':f'https://db.netkeiba.com/race/{race_id}/','race_date':date,
            'race_name':get('レース名'),'meeting':get('開催'),'finish':finish,'surface':match[1],'distance_m':int(match[2]),'distance':distance,
            'field_size':int(numeric('頭数')) if numeric('頭数') is not None else None,'jockey':get('騎手'),'carried_weight':numeric('斤量'),
            'body_weight':get('馬体重'),'last_3f':numeric('上り'),'corners':get('通過'),'pace':get('ペース'),
            'prize':numeric('賞金'),'time':get('タイム'),'margin':get('着差'),'track_condition':get('馬場'),
            'weather':get('天気'),'race_no':int(numeric('R') or 0),'odds':numeric('オッズ'),'popularity':numeric('人気'),
            'bracket':numeric('枠番'),'horse_number':numeric('馬番'),'winner_or_runner_up':get('勝ち馬(2着馬)'),
            'finish_note':finish_text if finish is None and finish_text else None}
        if not 400<=result['distance_m']<=8000: raise ValueError('distance outside supported range')
        if result['field_size'] is not None and not 1<=result['field_size']<=100: raise ValueError('invalid field size')
        if finish is not None and (finish<1 or (result['field_size'] is not None and finish>result['field_size'])): raise ValueError('finish exceeds field size')
        last_3f_min=10 if result['surface']=='障' else 20
        if check_sectionals and result['last_3f'] is not None and not last_3f_min<=result['last_3f']<=65: raise ValueError('last 3f outside supported range')
        output.append(result)
    if len({r['race_id'] for r in output}) != len(output): raise ValueError('duplicate race IDs')
    return output

def parse_dynamic_races(payload, horse):
    """Parse the same public JSON fragment used by netkeiba's own horse page."""
    import json
    check_access_challenge(payload)
    data=json.loads(payload)
    if data.get('status')!='OK' or not isinstance(data.get('data'),str):raise ValueError('dynamic race source unavailable')
    fragment=data['data']
    parser=Tables();parser.feed(fragment)
    table=next((t for t in parser.tables if clean(horse['name'])+'の競走戦績'==clean(t['attrs'].get('summary'))),None)
    if not table:raise ValueError('dynamic horse identity missing or mismatched')
    return parse_races('<title>'+html.escape(horse['name'])+'</title>'+fragment,horse)

class CareerCountMismatch(ValueError):
    """The profile and result pages disagree about the number of starts."""

def reconcile_race_sources(static, dynamic, career):
    """Only combine matching histories. Reject stale/conflicting snapshots before publication."""
    left={r['race_id']:r for r in static};right={r['race_id']:r for r in dynamic}
    for key in left.keys() & right.keys():
        if any(left[key].get(f)!=right[key].get(f) for f in ['race_date','finish','distance_m']):
            raise ValueError('race snapshots disagree; retry after source refresh')
    merged={**left,**right}
    for key in left.keys() & right.keys():
        merged[key]={**left[key],**{k:v for k,v in right[key].items() if v is not None}}
    expected=re.match(r'^(\d+)戦',clean(career))
    # Career counts exclude withdrawals/cancellations; compare actual starters.
    starts=sum(r.get('finish') is not None or clean(r.get('finish_note')) in ['中','中止','失','失格'] for r in merged.values())
    if expected and starts!=int(expected[1]):raise CareerCountMismatch(f'career/race count mismatch: profile={int(expected[1])}, parsed_starts={starts}, rows={len(merged)}; source may be stale or truncated')
    return sorted(merged.values(),key=lambda r:r['race_date'],reverse=True)

def jra_result_rows(rows, width):
    """Expand explicit row spans while rejecting shifted or ambiguous columns."""
    carried = {}
    for cells in rows:
        row = [None] * width
        for column, (cell, remaining) in list(carried.items()):
            row[column] = cell
            if remaining == 1:
                del carried[column]
            else:
                carried[column] = (cell, remaining - 1)
        for cell in cells:
            try:
                column = row.index(None)
                attrs = cell.get('attrs', {})
                span = int(attrs.get('rowspan', '1'))
                if not 1 <= span <= 8 or int(attrs.get('colspan', '1')) != 1:
                    raise ValueError()
            except ValueError:
                raise ValueError('JRA graded row shape changed') from None
            row[column] = cell
            if span > 1:
                carried[column] = (cell, span - 1)
        if None in row:
            raise ValueError('JRA graded row shape changed')
        yield row
    if carried:
        raise ValueError('JRA graded table ended inside a row span')

def parse_jra_winners(page, year):
    """Official annual graded-results index, header-mapped and fail closed."""
    from datetime import date
    parser=Tables();parser.feed(page)
    table=next((t for t in parser.tables if t['rows'] and '優勝馬' in [clean(c['text']) for c in t['rows'][0]]),None)
    if not table:raise ValueError('JRA graded winners table unavailable')
    headers=[clean(c['text']) for c in table['rows'][0]]
    required=['月日','レース名','競馬場','優勝馬','結果']
    if any(headers.count(k)!=1 for k in required):raise ValueError('JRA graded headers changed')
    output=[]
    for cells in jra_result_rows(table['rows'][1:], len(headers)):
        row=dict(zip(headers,cells));winner=clean(row['優勝馬']['text'])
        if not winner or winner in ['—','-']:continue
        md=re.search(r'(\d+)月(\d+)日',row['月日']['text'])
        links=[u for u in row['結果']['links'] if '/datafile/seiseki/' in u]
        if not md or not links:raise ValueError('JRA winner without dated result source')
        output.append({'name':winner,'date':date(year,int(md[1]),int(md[2])).strftime('%Y/%m/%d'),'race':clean(row['レース名']['text']),'course':clean(row['競馬場']['text']),'source_url':urljoin('https://www.jra.go.jp',links[0])})
    if not output:
        raise ValueError('JRA graded winners table has no completed results')
    return output

def verify_known_winners(winners, horses, detail_for):
    """Do not claim a successful refresh while an official known win is absent."""
    names={clean(h['name']):h for h in horses};checked=[]
    for winner in winners:
        horse=names.get(clean(winner['name']))
        if not horse:continue
        rows=detail_for(horse['id']).get('races',[])
        if not any(r.get('race_date')==winner['date'] and r.get('finish')==1 and winner['course'] in str(r.get('meeting','')) for r in rows):
            raise ValueError(f"official graded win missing: {horse['name']} {winner['date']} {winner['source_url']}")
        checked.append({'horse_id':horse['id'],**winner})
    return checked
