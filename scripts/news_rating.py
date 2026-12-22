"""Score what the source actually says. Editorial gates live in the importers."""
from datetime import date
from hashlib import sha256
import re
import unicodedata
from urllib.parse import urlsplit

from x_observations import farm_mentions, horse_context, name_matcher
from x_watch import call_name_leads

MEDIA = re.compile(
    r'JRA|スポニチ(?:競馬Web| Sponichi Annex)?|ラジオNIKKEI|日刊スポーツ|東スポ競馬|'
    r'サンスポ|netkeiba|スポーツ報知|競馬ブック|サンケイスポーツ|デイリースポーツ|'
    r'週刊Gallop Online|UMATOKU \| 馬トク|ウマニティ|競馬ラボ|日本中央競馬会', re.I)
DOMAINS = ('jra.jp', 'jra.go.jp', 'radionikkei.jp', 'netkeiba.com', 'tospo-keiba.jp',
           'nikkansports.com', 'hochi.news', 'sanspo.com', 'sponichi.co.jp', 'umanity.jp')
NOISE = re.compile(r'F\s*1\s*アカデミー|F1ドライバー|KYOJO|マンU|インテルDF|プレミア復帰|'
                   r'移籍市場|(?:スマホ|競馬|オンライン)?ゲーム|ウマ娘|Tシャツ|T恤|T-shirt|球迷|サッカー', re.I)
TURF = re.compile(r'馬術|馬なり|競走|種牡馬|産駒|繁殖|トレセン|調教|レース|追[い込]?切|'
                  r'出資馬|騎手|[調教]師|厩|放牧|騎乗|検疫|ハロン|走路|馬路|馬体|ファーム|スタッド|'
                  r'香港[カ杯]|ターコイズ|出走|乗り運動|障害|牧场|骑师|赛后')
PHOTO = re.compile(r'(?:pic\.(?:twitter|x)\.com/|撮影|近影|写真|動画|実写|实拍|近照|短片|影像|照片)', re.I)
FACT = re.compile(r'レース後コメント|入線後に落馬|繁殖|馬術|種付料|追[い込]?切|併入|調教|実施|計時|出走(?:し|予定|確定|が決)|[0-9]+着|'
                  r'制覇|騎乗|騎手[「(]|調教師|師「|参戦|予備登録|特別登録|(?:頭|馬)が登録|登録馬(?:は|一覧)|登録を(?:済|行)|帰厩|放牧|入厩|到着|'
                  r'休養|療養|骨折|治療|手術|怪我|引退|転厩|種付|交配|種牡馬入り|登録抹消|'
                  r'出産|初仔|誕生|当歳|離乳|受胎|練習|再開|馬体重|[0-9]{3}\s*(?:kg|キロ)|'
                  r'(?:坂路|馬路|走路|馬場|乗り運動).{0,12}(?:開始|駆け|再開|入り|乗り|調教|運動|復帰)|'
                  r'レース予定が決|[0-9]+勝|恢复|开始|已在|完成|快操|归厩|返回|赛后|放牧|休养|出赛|赛前|'
                  r'配种|抵达|到场|退役|训练|牧场|马术|繁殖|初仔|预报名|公布|体重|注销|练马师|骑师|出走|第[一二三四五六七八九十]+名', re.I)
DETAIL = re.compile(r'\d+\s*(?:時|月|日|秒|歳|着|勝|戦|cm|kg|キロ|ハロン|万円|米|公斤)|'
                    r'(?:騎手|師|骑师|练马师).{0,6}[「说]|本日|[牡牝].{0,3}父|撮影|本馬場|競馬場|馬場|見学|スタッド|牧場|牧场', re.I)
PERSONAL = re.compile(r'個人的|私の願望|愚痴|つらすぎ|しんどい|残念|モヤモヤ|ガッカリ|がっかり|おもしろすぎ|笑ってばかり|'
                      r'嬉しいだけ|更新.{0,10}(?:つまら|面白|おもしろ)|悔しい|ショック|ひどすぎ|期待してるだけ|'
                      r'吐槽|失望|我认为|我觉得|气死|好难过|令人无语')
GUESS = re.compile(r'(?:復帰|引退|出走|復活|次走|次戦|来年|放牧|退役|复出|下场|下战|回归).{0,22}'
                   r'(?:だろ|かな|かも|[?？]|欲しい|ほしい|予想|と思う|願い|希望|[猜想])|'
                   r'(?:勝利|なって|走って|出て|して|引退).{0,20}(?:欲しい|ほしい)|'
                   r'(?:して|入って|走って|戻って)くれない(?:か|だろうか)|候補だそう|(?:記念|天皇賞春|ステークス|カップ|次は)[?？]|'
                   r'(?:復帰|引退|出走|次走|次戦).{0,14}(?:でしょう|かなぁ|なのかな|してほしい)|'
                   r'(?:猜测|希望|可能|听说|推测|或许|大概|盼望|估计).{0,15}(?:下场|下战|复出|退役|出战|出赛|参赛|回归)')
# A new rider, a return to the stable and a timed gallop are distinct events.
EVENTS = {
    'stud_arrival': r'(?:スタッド|stud|种马场).{0,20}(?:到着|入厩)|(?:抵达|入场|入厩).{0,22}(?:stud|种马场)',
    'stud': r'種牡馬入り|(?:将|成为|担任|当|转为).{0,10}种牡马',
    'retirement': r'競走馬を引退|引退しました|引退を発表|宣布退役|结束竞赛生涯',
    'birth': r'出産|初仔誕生|产下|诞下|分娩',
    'return': r'帰厩(?:済み|した|しました|「|$)|归厩|返回.{0,10}(?:马房|训练中心)',
    'pasture': r'放牧に|前往.{0,12}放牧',
    'preentry': r'予備登録|预报名|初步报名',
    'rider': r'継続騎乗|コンビ継続|ルメールで|继续.{0,5}(?:策骑|搭档)',
    'entry': r'参戦|出走を目指|参赛计划|备战计划|宣布.{0,10}出战',
    'auction': r'落札|拍下|成交价',
    'hk_arrival': r'香港に到着|抵达香港',
    'withdrawal': r'登録抹消|注销.{0,6}赛籍',
    'hk_result': r'香港(?:カップ|杯).{0,60}(?:[0-9]着|第[一二三四五六七八九十])',
    'gallop': r'追い?切り|追い切っ|快操|试跑|三匹併せ|三驹合练',
}
# A race distance such as 中山の2000m is not a foaling year.
FOAL_YEAR = r'20\d{2}(?!\d|\s*(?:[mM]|メートル|米))'
TOPICS = {k: re.compile(v, re.I) for k, v in EVENTS.items()}


def normalized(value):
    return ' '.join(unicodedata.normalize('NFKC', value or '').split())


def source_digest(text):
    return sha256(normalized(text).encode('utf-8')).hexdigest()


def duplicate_of(text, horse_id, published, events):
    """Match a specific fact on this horse over the preceding three days, not just the horse."""
    if not published or horse_id is None:
        return None
    day = date.fromisoformat(published[:10])
    same = {k for k, exp in TOPICS.items() if exp.search(text)}
    for ev in events:
        when = ev.get('event_date') or ev.get('date') or ev.get('published_at')
        # A month-only archive observation cannot establish a three-day overlap.
        if ev.get('horse_id') != horse_id or not when or len(when) < 10:
            continue
        delta = (day - date.fromisoformat(when[:10])).days
        if not 0 <= delta <= 3:
            continue
        prior = normalized(ev.get('title'))
        if text and text == prior:
            return ev['id']
        # Separate workouts/arrivals and follow-up training can be only a day apart.
        if 'gallop' in same and delta:
            continue
        if same and all(TOPICS[k].search(prior) for k in same):
            return ev['id']
    return None


def score(row, horse, events=(), *, checked='', evidence=False):
    """Return raw points and every signed contribution, before routing.

    checked is the editor's verified fact, never free text from a feed.
    """
    from ingest_x_news import KNOWN_PUBLISHERS

    hid = horse.get('id')
    day = row.get('published_at', '')
    raw = normalized(row.get('source_excerpt') or row.get('title') or row.get('source_text'))
    source = normalized(row.get('source_name'))
    host = (urlsplit(row.get('source_url', '')).hostname or '').lower()
    social = bool(row.get('post_id') or row.get('source_handle') or host in ('x.com', 'twitter.com'))
    verified = row.get('metadata_status') == 'oembed_verified' and 'submitted_author_mismatch' not in row.get('reasons', [])
    handle = row.get('source_handle', '').lstrip('@').lower() if verified else ''
    if social:
        trusted = handle in KNOWN_PUBLISHERS
    else:
        trusted = (any(host == d or host.endswith('.' + d) for d in DOMAINS)
                   or host == 'news.google.com'
                   and bool(MEDIA.fullmatch(source)))
        # A credited wire on Yahoo JP is still a lead. review() requires the original URL.
        if host == 'news.google.com' and source == 'Yahoo!ニュース':
            credit = re.search(r'\(([^()]+)\)\s*-\s*Yahoo!ニュース$', raw)
            trusted = bool(credit and MEDIA.fullmatch(credit[1]))
    name = horse.get('name', '')
    roster = {hid: horse}
    exact = any(n and name_matcher(normalized(n)).search(raw) for n in
                (name, horse.get('name_en'), horse.get('hkjc_name_zh'), *horse.get('riding_names', ())))
    caption = hid in farm_mentions(raw, handle, roster) if trusted else False
    call = hid in call_name_leads(raw, handle, roster, day) if handle and day else False
    media = bool(PHOTO.search(raw) or row.get('has_media'))
    relative = bool(
        name and re.search(re.escape(normalized(name)) + rf'\s*(?:の)?(?:半[妹弟兄姉]|全[妹弟兄姉]|妹|弟|{FOAL_YEAR}|産駒|の仔)', raw)
        or name and re.search(r'(?:母|父|兄|姉)[：:\s]+' + re.escape(normalized(name)), raw)
        or re.search(rf'募集馬|(?:の|仔){FOAL_YEAR}|の\d{2}の募集', raw)
        or (hid in row.get('related_horse_ids', []) and not exact and not call and not caption))
    context = horse_context(raw, handle) or TURF.search(raw) or FACT.search(raw) or (trusted and not social)
    # A birthday in a celebrity headline is not a birth at a stud farm.
    gossip = re.search(r'誕生日会|芸能|芸人|俳優|女優|歌手|タレント|芸能人|娘夫婦|家族ショット|セレブ婚|豪邸|熱愛', raw)
    noise = bool(NOISE.search(raw) or gossip and not TURF.search(raw))
    # A tagged group photo can end with an aside about an entirely different horse.
    fact = bool(FACT.search(raw.partition('ちなみに')[0]) or (caption and media)
                or trusted and re.search(r'(?:が|を|に|の|も|特別)登録(?:した|済み|を|$|[、。\s])', raw))
    subjective = not trusted and bool(PERSONAL.search(raw))
    speculative = not trusted and bool(GUESS.search(raw))
    duplicate = duplicate_of(raw, hid, day, events)
    identity, info = {}, {}
    if exact:
        identity['full_name'] = 34
    elif caption:
        identity['farm_caption'] = 32
    elif call:
        identity['local_call_name'] = 24
    elif hid and (hid in row.get('matched_horse_ids', []) or hid in row.get('horse_ids', [])):
        identity['body_match'] = 23
    if context:
        identity['equine_context'] = 16
    if checked and evidence and not exact:
        identity['checked_identity'] = 34
    if checked and evidence and not context:
        identity["verified_context"] = 16
    if noise:
        identity['wrong_domain'] = -60
    if relative and not caption:
        identity['relative_only'] = -55
    if trusted:
        info['publisher'] = 19
    if fact:
        info['reported_fact'] = 23
    elif media and context:
        info['field_media'] = 19
    if DETAIL.search(raw) or media:
        info['detail'] = 6
    if checked and evidence and (FACT.search(checked) or PHOTO.search(checked)):
        info['verified_fact'] = 38
    # A photograph can be useful even when the author also wonders about the next race.
    if subjective or speculative:
        mixed = fact and media and bool(re.search(r'\d{3}\s*(?:kg|キロ)|見学|乗り運動|坂路|走路|再開', raw, re.I))
        info['mixed_opinion' if mixed else 'speculation' if speculative else 'personal'] = -10 if mixed else -45
    if duplicate:
        info['repeat_3d'] = -60
    if noise or relative and not caption:
        info['unrelated_fact'] = -45
    if re.search(r'期待(?:$|\s|\()|競馬まとめ|登録馬】|馬券発売|出走予定馬|展望|次走想定|オッズ|予想印', raw):
        info['preview'] = -35
    a, b = [max(0, min(50, sum(r.values()))) for r in (identity, info)]
    result = dict(identity=a, objectivity=b, score=a + b, identity_rules=identity, information_rules=info)
    if duplicate:
        result['duplicate_of'] = duplicate
    return result


# Rounded midpoints of the gaps measured by scripts/tests/news_calibration.json.
# 0–50 noise, 69–79 field reports, 94–98 official reports. Do not tune against the live queue.
REVIEW_MIN = 60
READY_MIN = 87
DECISIONS = '.github/sync/news_decisions.json'


def assess(row, horse, events=(), *, checked='', evidence=False, reject_reason=''):
    rating = score(row, horse, events, checked=checked, evidence=evidence)
    if reject_reason:
        rating['information_rules']['editor_excluded'] = -50
        rating.update(objectivity=0, score=rating['identity'])
    points = rating['score']
    rating['status'] = ('auto_ready' if points >= READY_MIN else
                        'rejected' if checked or reject_reason else
                        'needs_review' if points >= REVIEW_MIN else 'auto_rejected')
    return rating


def decision_key(row, hid):
    return f"{row['id']}:{hid}"


def record_decision(log, row, hid, first, *, second=None, reason='', status=None, url=''):
    """Save only IDs and evidence for the decision. Never store original bodies or editor notes."""
    rating = second or first
    if not reason:
        reason = ', '.join(key for field in ('identity_rules', 'information_rules')
                           for key, value in rating[field].items() if value < 0) or 'insufficient_evidence'
    item = dict(status=status or rating['status'], reason=reason, rating=first)
    if second:
        item.update(review_score=second['score'], review_rating=second)
    if row.get('published_at'):
        item['published_at'] = row['published_at']
    if url or row.get('source_url'):
        item['source_url'] = url or row['source_url']
    log[decision_key(row, hid)] = item


def bucket(row, ratings):
    """Keep per-horse scores. A multi-horse post never supplies a blanket approval."""
    best = max(ratings.values(), key=lambda r: r['score'])
    result = dict(row, status=best['status'], score=best['score'], ratings=ratings)
    if 'auto_review' in result:
        result['auto_review'] = {k:v for k,v in result['auto_review'].items() if k in ratings}
        if not result['auto_review']:
            result.pop('auto_review')
    return result


def score_post(row, roster, events, log):
    """Called under the archive lock. Offline originals are still waiting for a source."""
    if row.get('metadata_status') != 'oembed_verified' or 'submitted_author_mismatch' in row.get('reasons', []):
        return row
    ids = (row.get('unreviewed_horse_ids') or row.get('matched_horse_ids') or
           row.get('related_horse_ids') or row.get('hinted_horse_ids') or [0])
    ratings = {}
    for hid in ids:
        key = decision_key(row, hid)
        if key in log:
            continue
        # Only the first sentence is persisted. Do not silently demote a post
        # whose identity or objective facts are in the omitted part. On approval
        # we fetch the full original and check recent duplicates again.
        prior = row.get('ratings', {}).get(str(hid))
        digest = row.get('source_digest')
        if prior and digest and source_digest(row.get('source_excerpt')) != digest:
            ratings[str(hid)] = prior
            continue
        rating = assess(row, roster.get(hid, {}), events)
        if rating['status'] == 'auto_rejected':
            record_decision(log, row, hid, rating, url=row['source_url'])
        else:
            ratings[str(hid)] = rating
    return bucket(row, ratings) if ratings else None
