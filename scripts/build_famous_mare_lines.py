"""Publish the reviewed Japanese and imported mare lines without copying the horse catalogue.

python3 scripts/build_famous_mare_lines.py /path/to/famous-mare-lines [--check]
With no source directory, --check validates the published file against the current catalogue.
"""
import argparse
import json
import re
from collections import Counter
from pathlib import Path
from typing import NamedTuple
from urllib.parse import urlparse

from news_names import HK_TO_SC

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'data/famous_mare_lines.json'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def zh(text):
    # Only apply these substitutions to editorial Chinese. Preserve JBIS spellings in paths.
    return (text.replace('宝塚', '宝冢').replace('女皇伊利沙伯二世杯', '伊丽莎白女王杯')
            .replace('伊丽莎白二世女王杯', '伊丽莎白女王杯').replace('活快美韻', '活快美韵')
            .replace('星象古盤', '星象古盘').replace('日本橡树大赛', '日本橡树')
            .replace('法国橡树大赛', '法国橡树'))


# The order is editorial. The spelling at the end of a path follows the stud book,
# even when modern Japanese uses smaller kana in the public heading.
class Line(NamedTuple):
    title: str
    original: str
    number: str
    anchor: str
    count: int


SELECTION = {
    'miesque': Line('Miesque 系', 'Miesque (USA)', 'F20', 'Miesque', 9),
    'schwarzgold': Line('德国 Schwarzgold（S 系）', 'Schwarzgold (GER)', 'F16-c', 'Schwarzgold', 5),
    'peroxide': Line('气槽一族（ダイナカール系）', 'パロクサイド / ダイナカール / エアグルーヴ系', 'F8-f', 'パロクサイド', 4),
    'wind-in-her-hair': Line('秀发生风系', 'ウインドインハーヘア · Wind in Her Hair (IRE)', 'F2-f', 'ウインドインハーヘア', 6),
    'florries-cup': Line('フロリースカツプ系（含シラオキ系）', 'Florrie’s Cup (GB)', 'F3-l', 'フロリースカツプ', 11),
    'ballet-queen': Line('バレークイーン系', 'Ballet Queen (IRE)', 'F1-l', 'バレークイーン', 8),
    'katies': Line('ケイティーズ（Katies）系', 'Katies (IRE)', 'F7-f', 'Katies', 7),
    'stella-madrid': Line('ステラマドリッド系', 'Stella Madrid (USA)', 'F6-a', 'ステラマドリッド', 5),
    'crafty-wife': Line('クラフティワイフ系', 'Crafty Wife (USA)', 'F9-a', 'クラフテイワイフ', 4),
    'soninke': Line('ソニンク系', 'Soninke (GB)', 'B3', 'ソニンク', 3),
    'beautiful-dreamer': Line('ビューチフルドリーマー系', 'Beautiful Dreamer (GB)', 'F12', 'ビユーチフルドリーマー', 3),
    'rosa-nay': Line('玫瑰一族（ローザネイ系）', 'バラ一族 · Rosa Nay (FR)', 'F1-w', 'ローザネイ', 2),
    'scarlet-ink': Line('绯红一族（スカーレットインク系）', '緋色の一族 · Scarlet Ink (USA)', 'F4-d', 'スカーレツトインク', 2),
    'antique-value': Line('ベガ系（アンティックヴァリュー系）', 'Antique Value (USA)', 'F9-f', 'アンテイツクヴアリユー', 2),
    'royal-sash': Line('ダイナサッシュ系（ロイヤルサッシュ系）', 'Royal Sash (GB)', 'F1-t', 'ロイヤルサツシユ', 2),
    'dancing-key': Line('ダンス一族（ダンシングキイ系）', 'Dancing Key (USA)', 'F7', 'ダンシングキイ', 1),
}

# Import names are branches, not separate families. The German paths all pass
# through Schwarzgold's daughter, the point indexed by the overseas study.
IMPORTS = {
    'miesque': ('Miesque', ('atab', 'loves-only-me', 'catherineofaragon', 'why', 'quan-am')),
    'schwarzgold': ('Schwarzblaurot', ('southern-stars', 'scoubidou', 'salomina', 'serienholde', 'subtle-change')),
}
BRANCH_NOTES = {
    'atab': '贤德之君经 East of the Moon 一支上溯',
    'loves-only-me': '愈战愈劲与唯独爱你、不挠真钢同母',
    'catherineofaragon': 'Catherineofaragon 与 Rumplestiltskin 同母',
    'why': 'Why 与约克郡橡树冠军 Tapestry 是全姐妹',
    'quan-am': '经 Quan Yin 回到 East of the Moon',
    'southern-stars': '星映天下的外祖母是胜多利大',
    'scoubidou': '活快美韵经 Sabrina 一支上溯',
    'salomina': 'サリーチェ是战舞者的同母妹',
    'serienholde': 'シュネルラウフェン是速度大师的同母妹',
    'subtle-change': '外祖母是曼哈顿咖啡的全妹，与ビワハイジ同出 Santa Luciana 一支',
}

# Examples to put first on each merged card. Keep the rest searchable as well.
FEATURED = {
    'miesque': ('Miesque', 'Kingmambo', 'East of the Moon', 'ラヴズオンリーユー'),
    'schwarzgold': ('スタセリタ', 'サリオス', 'シュネルマイスター', 'マンハッタンカフェ'),
}
RELATIONS = {
    'Miesque': 'Kingmambo、East of the Moon 与 Monevassia 的母亲',
    'Kingmambo': 'Miesque 之子，见于大鸣大放的父系',
    'East of the Moon': 'Miesque 之女，Atab 与 Quan Am 的外祖母',
    'Tapestry': 'Rumplestiltskin 之女，与 Why 同父同母',
    'Salomina': 'Serienholde 的母亲与 Salomina 的母亲是同母姐妹',
}

LEADS = {
    'miesque': '九匹产驹都从父系的 Kingmambo、母系的 East of the Moon 或 Monevassia 回到 Miesque。愈战愈劲与ソレンニータ为 3×4，贤德之君等七匹为 4×4。',
    'schwarzgold': '星映天下经 Scheherezade，活快美韵经 Sabrina，另三支经 Suleika。五条母线都汇于 Schwarzgold 的女儿 Schwarzblaurot。',
    'peroxide': '气槽是大鸣大放的外祖母。ムーンファイヤー的母系也经过气槽，形成 3×4 近交。另两匹在气槽的母亲ダイナカール这一代交会。',
    'wind-in-her-hair': '大震撼的姐妹各自延续了母线。レディブロンド一支出了金之霸，ランズエッジ一支的蕾丽宫与ドゥラドーレス同母。',
    'florries-cup': '特别周与伏特加都出自シラオキ一支。顺着トサモアー一支往下找，还能遇见大阪杯冠军丽冠花环和她的同母马レイフル。',
    'ballet-queen': 'バレークイーン的儿子与外孙赢过日本打吡和两届皋月赏。这里的八匹产驹都来自女儿グレースアドマイヤ这一支。',
    'katies': '爱尔兰一千坚尼冠军 Katies 的女儿们把母线带进日本。亚马逊一支留下三匹大鸣大放产驹，赏月一支则经他的同母姐妹延续。',
    'stella-madrid': '觅奇岛与太空陨石先后赢过 NHK 一哩赛。大鸣大放与觅奇岛的母亲育出テネラメンテ，又与太空陨石育出コンドライト。',
    'crafty-wife': 'カンパニー与东瀛佐敦都曾在东京赢得秋季天皇赏，两匹马的母亲是全姐妹。大鸣大放也与这个家族留下了四匹产驹。',
    'soninke': '日本打吡、英国拿骚锦标和安田纪念的冠军，分别出自ソニンク的三个分支。大鸣大放与这三支都留下了后代。',
    'beautiful-dreamer': 'エルプス夺下樱花赏，十六年后，外孙女テイエムオーシャン又在阪神重演这一幕。她后来与大鸣大放育出オーシャンズヨリ。',
    'rosa-nay': '玫瑰帝国赢过日本杯，艳玫华彩赢过秋华赏。两匹冠军的母亲同为ロゼカラー所生。',
    'scarlet-ink': '大和主将与大和赤骥同出スカーレットブーケ。大鸣大放的两匹同族产驹各走一支，到了根母这一代才与他们会合。',
    'antique-value': 'ベガ先后夺下樱花赏和日本橡树，儿子爱慕织姬赢得日本打吡。外孙女织女星又在阪神摘下樱花，她与ライリッズ同母。',
    'royal-sash': 'サッカーボーイ曾在京都称雄一哩，外甥黄金旅程远征沙田赢得香港瓶。大鸣大放的两匹产驹都能沿母线找到ダイナサッシュ。',
    'dancing-key': '周日宁静与ダンシングキイ育出三匹经典赛冠军。ヤマミキララ出自长姐ダンスパートナー这一支。',
}


def checked_member(horses, foal_id, name, dam, netkeiba, path, complete, crosses, sources):
    horse = horses[foal_id]
    require((horse['name'], horse['dam'], horse['netkeiba_id']) == (name, dam, netkeiba),
            f'Foal #{foal_id} identity mismatch')
    require(path[:2] == [name, dam], f'Foal #{foal_id} path mismatch')
    # Store only ancestors. The live horse record supplies the first name, prize and win.
    return dict(foalId=foal_id, damPath=path[1:], completeToAnchor=complete,
                crosses=crosses, sources=sources)


def international_crosses(row):
    text = row.get('crosses_as_recorded') or ''
    pairs = re.findall(r'([^：]+?)\s*：([SM]\d(?:×[SM]\d)+)', text)
    require(text.count('：') == len(pairs), f"Unrecognised cross #{row['id']}")
    labels = []
    for ancestor, form in pairs:
        name = re.sub(r'\([A-Z]{2,3}\)$', '', ancestor.strip())
        # Preserve each recorded side. M3×S4 belongs to the same horse as S4×M3.
        order = sorted(form.split('×'), key=lambda x: x[0] == 'M')
        if not any(x.startswith('S') for x in order):
            continue
        labels.append({'name': name, 'label': '×'.join(order)})
    return labels


def notable_grade(performance):
    # A placing (e.g. G1 runner-up) must not promote a lower-grade winner.
    for part in re.split('[、，]', performance):
        if re.search('亚军|季军|上名|第四', part):
            continue
        match = re.search(r'G[123]|JpnI{1,3}|\bL\b', part)
        if match:
            return match.group()
        if '表列赛' in part:
            return 'L'
    return None


def add_representatives(line, records, catalogue, relative_to=''):
    known = {r['name'] for r in line['representatives']}
    for record in records:
        name = record.get('nameJa') or record['name']
        line['sources'].extend(record[k] for k in ('source', 'nameSource') if record.get(k))
        if name in known:
            continue
        win = zh(record.get('exampleWin') or record['performance'])
        grade = record.get('grade') or notable_grade(win)
        if not grade:
            continue
        known.add(name)
        if name in catalogue:
            entry = dict(name=name, foalId=catalogue[name])
        else:
            name_zh = record.get('nameZh') or record.get('name_zh') or ''
            if name == 'マンハッタンカフェ':
                name_zh = '曼哈顿咖啡'
            # Overseas relationships refer to the individual import, not the merged root.
            relation = (f"{relative_to} 的{record['relationship']}" if relative_to
                        else record['relationZh'])
            entry = dict(name=name, nameZh=zh(name_zh), performance=win, grade=grade,
                         relation=zh(RELATIONS.get(name, relation)))
        line['representatives'].append(entry)


def add_japanese(line, source, foals, horses, names):
    spec = SELECTION[line['id']]
    require(source['focusMare'] == spec.anchor and source['familyNumber'] == spec.number, line['id'])
    line['aliases'].extend([source['nameJa'], *source.get('aliases', [])])
    if line['id'] == 'wind-in-her-hair':
        line['aliases'].extend(['秀髮生風', '风中秀发', '風中秀髮'])
        line['sources'].extend([
            'https://www.horsechinaone.com/news/2016/6518.html',
            'https://racing.hkjc.com/racing/overseas/chinese/20241110/S1/7/expert-column.aspx?para=%2F20241110%2FS1%2F7',
        ])
    line['sources'].extend(source['sources'])
    add_representatives(line, source['champions'] + source['otherGrade1'], names)
    for m in source['members']:
        i = m['foalId']
        crosses = [dict(name=c['name'], label=c['label']) for c in m.get('crosses', [])]
        line['members'].append(checked_member(
            horses, i, m['nameJa'], m['dam'], foals[str(i)]['netkeibaId'],
            m['damPath'], m['completeToAnchor'], crosses, m['evidence']))


def add_import(line, source, expected, japan, horses, names):
    key = source['id']
    spec = SELECTION[line['id']]
    mare = source['imported_mare']
    require(source['family_number'] == spec.number, key)
    branch_name = mare['name_en']
    if key == 'southern-stars':
        branch_name = 'Stacelita / Southern Stars'
        line['aliases'].append('stacelita')
    line['aliases'].append(mare['name_ja'])
    line['sources'].extend(s['url'] for s in source['sources'])
    add_representatives(line, source['notable_horses'], names, mare['name_en'])

    # Use the longer overseas pedigree. Keep the corroborating Japanese sources
    # for the two imports also reviewed in the Japan study.
    overlap = japan.get('stacelita' if key == 'southern-stars' else key)
    other = {}
    if overlap:
        other = {m['foalId']: m for m in overlap['members']}
        require(set(other) == set(expected), f'Conflicting studies for {key}')
        line['sources'].extend(overlap['sources'])
        for r in overlap['champions'] + overlap['otherGrade1']:
            line['sources'].extend(r[k] for k in ('source', 'nameSource') if r.get(k))

    ids = []
    for m in source['matches']:
        i = m['id']
        path = m['maternal_path']
        require(mare['name_ja'] in path[1:], f'Wrong branch for #{i}')
        urls = list(m['profile_urls'])
        if i in other:
            prefix = other[i]['damPath']
            require(path[:len(prefix)] == prefix, f'Conflicting pedigrees #{i}')
            urls.extend(other[i]['evidence'])
        line['members'].append(checked_member(
            horses, i, m['name_ja'], m['dam_ja'], m['netkeiba_id'], path, True,
            international_crosses(m), list(dict.fromkeys(urls))))
        ids.append(i)
    require(sorted(ids) == sorted(expected), f'Inconsistent import branch {key}')
    line['branches'].append(dict(id=key, name=branch_name, mare=mare['name_ja'],
                                 note=BRANCH_NOTES[key], foalIds=ids))


def build(japan, overseas, horses):
    domestic, imports = ({r['id']: r for r in study['families']} for study in (japan, overseas))
    ancestors = {a['ancestor']: a for a in overseas['shared_ancestor_index']}
    names = {h['name']: h['id'] for h in horses.values()}
    lines = []
    for key, spec in SELECTION.items():
        line = dict(id=key, nameZh=spec.title, original=spec.original, familyNumber=spec.number,
                    japan=key not in IMPORTS, intro=LEADS[key], aliases=[], sources=[],
                    representatives=[], members=[], branches=[])
        if key in IMPORTS:
            ancestor, branch_ids = IMPORTS[key]
            expected = {b['family_id']: b['foal_ids'] for b in ancestors[ancestor]['branches']}
            for branch in branch_ids:
                add_import(line, imports[branch], expected[branch], domestic, horses, names)
            priority = {name: i for i, name in enumerate(FEATURED[key])}
            line['representatives'].sort(key=lambda r: priority.get(r['name'], len(priority)))
        else:
            add_japanese(line, domestic[key], japan['foals'], horses, names)
            if key == 'florries-cup':
                branch = domestic['shiraoki']
                require(branch['parentId'] == key, 'Shiraoki parent')
                line['branches'].append(dict(id='shiraoki', name='シラオキ', mare=branch['focusMare'],
                                             note='特别周与伏特加同出这一支',
                                             foalIds=[m['foalId'] for m in branch['members']]))
                line['sources'].extend(branch['sources'])
        line['sources'] = list(dict.fromkeys(line['sources']))
        line['aliases'] = list(dict.fromkeys(zh(a) for a in line['aliases'] if a))
        lines.append(line)
    result = dict(families=lines, hkCharacters={chr(k): chr(v) for k, v in HK_TO_SC.items()})
    validate(result, horses)
    return result


def validate(data, horses):
    require([f['id'] for f in data['families']] == list(SELECTION), 'Expected the 16 selected families')
    membership = {}
    for line in data['families']:
        key = line['id']
        spec = SELECTION[key]
        require((line['nameZh'], line['original'], line['familyNumber']) ==
                (spec.title, spec.original, spec.number), f'Historical heading for {key}')
        require(line['japan'] == (key not in IMPORTS) and line['intro'], key)
        reps = [r for r in line['representatives'] if 'foalId' not in r]
        require(len(reps) >= 2 and all(r['relation'] and r['grade'] for r in reps), key)
        urls = list(line['sources'])
        paths = {}
        for member in line['members']:
            i = member['foalId']
            require(i in horses and i not in membership, f'Missing or duplicate foal #{i}')
            path = member['damPath']
            require(path and path[0] == horses[i]['dam'], f'Dam mismatch #{i}')
            require(path[-1] == spec.anchor and member['completeToAnchor'] and '…' not in path,
                    f'Incomplete path to {key} for #{i}')
            paths[i] = path
            membership[i] = key
            urls.extend(member['sources'])
        require(len(paths) == spec.count, f'Foal count for {key}')
        require(urls and all(urlparse(url).scheme == 'https' and urlparse(url).hostname for url in urls), key)
        for rep in line['representatives']:
            if 'foalId' in rep:
                require(rep['foalId'] in paths and horses[rep['foalId']]['name'] == rep['name'], key)
        branch_ids = set()
        for branch in line['branches']:
            require(branch['foalIds'] and branch['note'], key)
            for i in branch['foalIds']:
                require(i in paths and i not in branch_ids and branch['mare'] in paths[i],
                        f'Incorrect branch for #{i}')
                branch_ids.add(i)
        if key in IMPORTS:
            ancestor, expected = IMPORTS[key]
            require(tuple(b['id'] for b in line['branches']) == expected and branch_ids == set(paths)
                    and all(ancestor in p for p in paths.values()), f'Import branches for {key}')
        elif key == 'florries-cup':
            require([b['id'] for b in line['branches']] == ['shiraoki']
                    and branch_ids == {624, 667}, 'Shiraoki branch')
        else:
            require(not line['branches'], key)
        if key == 'miesque':
            forms = Counter(c['label'] for m in line['members'] for c in m['crosses'] if c['name'] == 'Miesque')
            require(forms == {'S4×M3': 2, 'S4×M4': 7}, 'Miesque crosses')
    require(len(membership) == 74, 'Expected 74 distinct foals')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', nargs='?', type=Path)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    horses = {h['id']: h for h in read(ROOT / 'data/horses.json')}
    if args.directory:
        data = build(read(args.directory / 'japan-famous-mare-lines.json'),
                     read(args.directory / 'overseas-famous-mare-lines.json'), horses)
        text = json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n'
        if args.check:
            require(OUTPUT.read_text(encoding='utf-8') == text, 'Rebuild famous_mare_lines.json')
        else:
            OUTPUT.write_text(text, encoding='utf-8')
    elif args.check:
        data = read(OUTPUT)
        validate(data, horses)
    else:
        parser.error('provide the source directory or use --check')
    count = sum(len(f['members']) for f in data['families'])
    print(f"Verified {len(data['families'])} families and {count} distinct foals.")


if __name__ == '__main__':
    main()
