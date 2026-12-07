"""Resolve the catalogue's selected win against this horse's first-place finishes."""
import json
from pathlib import Path
import re
from unicodedata import normalize

from catalogue import write_catalogue
from analytics_core import canonical_racecourse

# Japanese source pages use shorter names in their results than in the horse summary.
RESULT_NAMES = {
    '阪神スプリングジャンプ': '阪神スプリングJ',
    '兵庫ゴールドT': '兵庫ゴールドトロフィ',
    'フジノウェーブ記念': 'フジノウェーブ記念競',
    '阪神牝馬S': 'サンスポ杯阪神牝馬S',
    '2022ワールドオールスタージョッキーズ第3戦': 'オールスターJ第3戦',
}
# These abbreviated local results omit the official card's condition.
OFFICIAL_CARDS = {
    '202344022105': ('初出赛', 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable'
                      '?k_babaCode=20&k_raceDate=2023%2F02%2F21&k_raceNo=5'),
    '202042042401': ('新马', 'https://sp.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable'
                      '?k_babaCode=18&k_raceDate=2020%2F04%2F24&k_raceNo=1'),
    '202548103108': ('地方条件', 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable'
                      '?k_babaCode=24&k_raceDate=2025%2F10%2F31&k_raceNo=8'),
}
GRADE = r'(?:Jpn|J\.?G|G)(?:III|II|I|[123])'
CONDITION = rf'(?:{GRADE}|G|重賞|L|Listed|OP|オープン|[1-3]勝クラス|未出走|新馬|未勝利|[A-C][^()]*|[2-4](?:歳|上)[^()]*|)'
SUFFIX = re.compile(rf'\(({CONDITION})\)$', re.I)
LOCAL_CLASS = re.compile(r'(?:^|\()(?:サラ系)?[A-C](?:$|[0-9一二三四五六七八九組)])|[ABC][1-9][一二三四五六七八九]?$|[2-4]歳')


def race_key(name):
    """Keep seasonal qualifiers such as 天皇賞(春) when removing condition annotations."""
    name = re.sub(r'\s+', '', normalize('NFKC', name)).removeprefix('JRAウルトラプレミアム')
    while SUFFIX.search(name):
        name = SUFFIX.sub('', name)
    return name.removesuffix('競走')


def race_grade(race):
    name = normalize('NFKC', race['race_name'])
    course = canonical_racecourse(race.get('meeting'))[1]
    if race.get('race_id') in OFFICIAL_CARDS:
        return OFFICIAL_CARDS[race['race_id']][0]
    # A title can include a second suffix for the age group, e.g. (OP)(3上).
    for level in re.findall(r'\(([^()]+)\)', name):
        graded = re.fullmatch(r'(Jpn|J\.?G|G)(III|II|I|[123])', level, re.I)
        if graded:
            system, numeral = graded.groups()
            n = {'I':1, 'II':2, 'III':3}.get(numeral.upper()) or int(numeral)
            if system.lower() == 'jpn':
                return 'Jpn' + ('I' * n)
            return ('G' if system.upper() == 'G' else 'J.G') + str(n)
        if level in ('OP', 'オープン'):
            return 'OP'
        if level in ('L', 'Listed'):
            return 'L'
        if level == '重賞' and course == 'NAR':
            return '地方重赏'
        klass = re.fullmatch(r'([123])勝クラス', level)
        if klass:
            return klass[1] + '胜级'
    generic = re.fullmatch(r'(?:障害)?[2-4]歳(?:以上)?\s*([123]勝クラス|未勝利|新馬|OP)', name)
    if generic:
        return generic[1].replace('勝クラス','胜级').replace('未勝利','未胜利').replace('新馬','新马')
    if course == 'Overseas' and re.search(r'\b(?:Mdn|Maiden)\b', name, re.I):
        return '未胜利'
    if course == 'NAR':
        if 'JRA交流' in name:
            return '地方交流'
        if '(未出走)' in name:
            return '初出赛'
        age = re.search(r'(?:^|\()([234])歳', name)
        if re.search(r'(?<![A-Z])[A-C](?:[1-9]|[一二三四五六七八九]|\))', name):
            return '地方条件'
        if age:
            return age[1] + '岁组'
        if LOCAL_CLASS.search(name):
            return '地方条件'
    return None


def win_evidence(horse, races):
    title = normalize('NFKC', horse.get('major_win') or '').strip()
    if not title:
        return None
    year = re.match(r"^(\d\d)'", title)
    wanted = race_key(title[year.end():] if year else title)
    wanted = RESULT_NAMES.get(wanted, wanted)
    if not wanted:
        return None
    winners = []
    for row in races:
        if row.get('finish') != 1 or not row.get('race_id') or not row.get('race_name'):
            continue
        identity = row.get('data') or {}
        if identity.get('netkeiba_id') and horse.get('netkeiba_id') and str(identity['netkeiba_id']) != str(horse['netkeiba_id']):
            continue
        if identity.get('horse_id') is not None and str(identity['horse_id']) != str(horse['id']):
            continue
        if year and (row.get('race_date') or '')[2:4] != year[1]:
            continue
        winners.append((race_key(row['race_name']), row))
    matches = [row for key, row in winners if key == wanted]
    if not matches:
        # netkeiba's narrow results column truncates long names, including sponsor titles.
        matches = [row for key, row in winners if row.get('source') == 'netkeiba'
                   and len(key) >= 8 and wanted.startswith(key)]
    if not matches:
        return None
    levels = {race_grade(row) for row in matches}
    # Repeated undated conditions can identify a grade without identifying one edition.
    if len(levels) > 1 and all(level in {'地方条件', '2岁组', '3岁组', '4岁组'} for level in levels):
        return {'grade': '地方条件', 'race_ids': sorted({row['race_id'] for row in matches})}
    if len(levels) != 1 or None in levels:
        return None
    evidence = {'grade': levels.pop(), 'race_ids': sorted({row['race_id'] for row in matches})}
    if len(matches) == 1 and matches[0]['race_id'] in OFFICIAL_CARDS:
        evidence['source_url'] = OFFICIAL_CARDS[matches[0]['race_id']][1]
    return evidence


def build(data, horses=None):
    path = data / 'horses.json'
    if horses is None:
        horses = json.loads(path.read_text())
    evidence = {}
    for horse in horses:
        detail = json.loads((data / 'horses' / f"{horse['id']}.json").read_text())
        if detail['horse']['id'] != horse['id'] or detail['horse'].get('netkeiba_id') != horse.get('netkeiba_id'):
            raise ValueError(f"Wrong detail for horse {horse['id']}")
        result = win_evidence(horse, detail['races'])
        if result:
            horse['major_win_grade'] = result['grade']
            evidence[str(horse['id'])] = result
        else:
            horse.pop('major_win_grade', None)
    write_catalogue(path, horses)
    (data / 'major_win_evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    build(Path(__file__).resolve().parents[1] / 'data')
