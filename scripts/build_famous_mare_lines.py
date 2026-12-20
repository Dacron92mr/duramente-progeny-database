"""Publish the reviewed Japanese and imported mare lines without copying the horse catalogue.

python3 scripts/build_famous_mare_lines.py /path/to/famous-mare-lines [--check]
With no source directory, --check validates the published file against the current catalogue.
"""
import argparse
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlparse

from news_names import HK_TO_SC

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'data/famous_mare_lines.json'
DUAL = {'stacelita', 'malpensa', 'listen', 'loves-only-me', 'donna-blini'}
EMPTY = {'biwa-heidi', 'reve-doscar', 'azeri'}
INCOMPLETE = {142, 200, 477, 478}
REGIONS = {'德国': 6, '英国与爱尔兰': 7, '法国': 6, '北美': 9, '南美': 5, '澳新': 5}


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


# Short catalogue headings. The longer source names remain searchable.
HEADINGS = {
    'peroxide': '气槽与同源旁支', 'florries-cup': '小岩井 · 百年母系',
    'ballet-queen': '日本打吡与皋月赏家族', 'beautiful-dreamer': '小岩井 · 两代樱花赏',
    'shinko-lovely': '一哩冠军的家族', 'antique-value': '织女星与同源旁支',
    'astonishment': '小岩井 · 菊花赏兄弟', 'fancimine': '短途与长途的同源分支',
    'propontis': '小岩井 · 两支经典赛母系', 'helen-surf': '小岩井 · 长途与一哩',
    'enora': '刚劲力与德国橡树家族', 'scoubidou': '活快美韵母系',
    'seresta': '阿根廷的泥草双线', 'la-charmante': '阿根廷橡树家族',
    'yankee-rose': '自由岛母系', 'more-than-sacred': '坚韧力母系',
    'shrilly': '澳洲老系的日本两支', 'mowen': '领衔母系',
    'atab': '贤德之君母系', 'memorial-life': '钻彩母系',
    'vain-gold': '蒙面家族', 'musical-romance': '心快意快母系',
    'mi-sueno': '心倾慕母系', 'tizly': '北部玄驹与甜蜜时刻',
    'salomina': '战舞者母系', 'serienholde': '速度大师母系',
    'subtle-change': '曼哈顿咖啡母系', 'catherineofaragon': 'Monevassia 的女儿线',
    'why': '约克郡橡树冠军的旁支', 'quan-am': '法国橡树冠军的女儿线',
    'zakia': '法国凯旋门冠军家族', 'liliside': '雍容白荷母系',
    'lune-d-or': '气自豪母系', 'life-for-sale': '野田幻想与自家专属',
    'malacostumbrada': '拉丁城市母系', 'shamrocker': '塔斯曼海两岸的姐妹',
    'mosheen': '大场面母系', 'dubai-majesty': '大帝与艾恩遗迹母系',
    'wavell-avenue': '攻必胜母系', 'weep-no-more': '喜极之泪母系',
    'sheave': '肯塔基橡树冠军的同母弟', 'skia': '初日高升母系',
    'baldwina': '樱花赏冠军的姐妹支',
}

# Reading-length edits of the longer entries in the two supplied studies.
LEADS = {
    'soninke': '日本打吡、英国拿骚锦标和安田纪念的冠军，分别出自ソニンク的三个分支。大鸣大放与这三支都留下了后代。',
    'crafty-wife': 'カンパニー与东瀛佐敦都曾在东京赢得秋季天皇赏，两匹马的母亲是全姐妹。大鸣大放也与这个家族留下了四匹产驹。',
    'scarlet-ink': '大和主将与大和赤骥同出スカーレットブーケ。大鸣大放的两匹同族产驹各走一支，到了根母这一代才与他们会合。',
    'kirov-premiere': '西沙里奥赢下美国橡树，回国后又育出三匹一级赛雄马。大鸣大放配到的是她在澳洲出生的妹妹サバンナズチョイス。',
    'katies': '爱尔兰一千坚尼冠军 Katies 的女儿们把母线带进日本。亚马逊一支留下三匹大鸣大放产驹，赏月一支则经他的同母姐妹延续。',
    'life-for-sale': '母亲在阿根廷长途泥地赛夺冠，女儿野田幻想在日本草地一哩成名。她与大鸣大放所生的自家专属，擅长的又是草地二千二百米。',
    'shamrocker': 'Shamrocker 在澳洲赢下坚尼与打吡，妹妹 Rock Diva 则在新西兰拿下两哩的奥克兰杯。',
    'weep-no-more': 'Crosswinds 仅出赛一次，却育出了阿什兰锦标冠军 Weep No More 和草地分级赛赢家 Current。',
    'mowen': '母亲在札幌赢过二千六百米，领衔在阪神又赢下三千米的菊花赏和三千二百米的春季天皇赏。沿母线上溯至 Lora，还能遇见金号角。',
    'vain-gold': '美国母马 Vain Gold 的女儿在京都赢下天鹅锦标。传到マスクオフ这一代，她先后育出了假面歌姬与蒙面舞会。',
    'more-than-sacred': '外祖母赢过二千六百米，母亲在二千四百米的新西兰橡树夺冠。坚韧力又把家族的胜程延伸到京都三千米。',
    'ballet-queen': 'バレークイーン的儿子与外孙赢过日本打吡和两届皋月赏。这里的八匹产驹都来自女儿グレースアドマイヤ这一支。',
    'peroxide': '大鸣大放的外祖母是气槽。四匹同族产驹中，有一匹的母系也经过气槽，另两匹则在她的母亲ダイナカール处交会。',
    'stacelita': '胜多利大的女儿触动心弦和外孙女星映天下，相隔五年在东京赢下日本橡树。星映天下出自另一女 Southern Stars。',
    'florries-cup': '特别周与伏特加都出自シラオキ一支。沿另一支トサモアー往下找，还能遇见大阪杯冠军丽冠花环和她的同母马レイフル。',
    'wind-in-her-hair': '大震撼的姐妹各自延续了母线。レディブロンド一支出了金之霸，ランズエッジ一支的蕾丽宫与ドゥラドーレス同母。',
    'loves-only-me': '愈战愈劲与唯独爱你、不挠真钢同母。另外两匹则出自它们的同母姐姐ラッドルチェンド，母线相差一代。',
    'malpensa': '在阿根廷，Malpensa 的三场一级赛胜仗横跨草地与泥地。到了日本，儿子里见光钻赢下菊花赏，女儿マルケッサ育出尽得真传和冠军战衣。',
    'listen': '大鸣大放先与アスコルティ育出アスコルターレ，随后又与她的母亲 Listen 育出跑车男儿。两匹相差一个辈分。',
    'donna-blini': '贵妇人连夺两届日本杯，女儿吉典娜又赢得伊丽莎白女王杯。大鸣大放的女儿ヘンリエッタ与贵妇人同母。',
    'subtle-change': '曼哈顿咖啡的全妹マンハッタンセレブ，是这匹未命名牝马的外祖母。再往上，母线与ビワハイジ在 Santa Luciana 处相接。',
    'atab': '贤德之君的父系经 Kingmambo，母系经 East of the Moon，两条路径在第四代重逢于 Miesque。',
    'shrilly': '生于 1925 年的澳洲母马 Shrilly 在日本留下两条母线。バーデンヴァイラー与コマノジェネシス沿不同分支上溯，在第一シユリリー会合。',
    'liliside': '雍容白荷从宝冢纪念走到澳洲觉士盾，又回国夺下有马纪念。她的同母弟星象古盘，父亲是大鸣大放。',
    'baldwina': 'Baldwina 的女儿サンシャイン育出サングラデーション。英国出生的另一女 Baldovina 则经 Memorial Life 延续出钻彩。',
}


def intro(key, original):
    text = zh(LEADS.get(key, original))
    if key in LEADS or len(text) <= 74:
        return text
    # Retain complete sentences, never truncate a name or quote.
    sentences = re.findall(r'[^。]+。', text)
    pair = ''.join(sentences[:2])
    return pair if len(pair) <= 74 else sentences[0]


def canonical(key):
    return 'stacelita' if key == 'southern-stars' else key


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


def representatives(family, records, catalogue):
    known = {n['name'] for n in family['representatives']}
    for record in records:
        name = record.get('nameJa') or record['name']
        if name in known:
            continue
        known.add(name)
        if name in catalogue:
            entry = {'name': name, 'foalId': catalogue[name]}
        else:
            win = zh(record.get('exampleWin') or record['performance'])
            entry = dict(name=name, nameZh=zh(record.get('nameZh') or record.get('name_zh') or ''),
                         performance=win, grade=record.get('grade') or notable_grade(win))
        family['representatives'].append(entry)
        family['sources'].extend(record[k] for k in ('source', 'nameSource') if record.get(k))


def new_family(key, title, original, number, description):
    return dict(id=key, nameZh=HEADINGS.get(key, zh(title)), original=original, familyNumber=number,
                japan=False, region=None, intro=intro(key, description), aliases=[], sources=[],
                representatives=[], members=[], branches=[])


def build(japan, overseas, horses):
    lines = {}
    names = {h['name']: h['id'] for h in horses.values()}
    require({f['id'] for f in japan['families'] if not f['members']} == EMPTY, 'Empty families changed')
    for f in japan['families']:
        key = f['id']
        if not f['members'] or f['parentId']:
            continue
        original = f['nameJa'].split('・')[0].split('（')[0].removesuffix('系')
        if key == 'rosa-nay':
            original = f['focusMare']
        line = new_family(key, f['nameZh'], original, f['familyNumber'], f['introZh'])
        line['japan'] = True
        line['aliases'].extend([f['nameZh'], f['nameJa'], f['focusMare'], *f.get('aliases', [])])
        line['sources'].extend(f['sources'])
        representatives(line, f['champions'] + f['otherGrade1'], names)
        for m in f['members']:
            i = m['foalId']
            crosses = [dict(name=c['name'], label=c['label']) for c in m.get('crosses', [])]
            line['members'].append(checked_member(
                horses, i, m['nameJa'], m['dam'], japan['foals'][str(i)]['netkeibaId'],
                m['damPath'], m['completeToAnchor'], crosses, m['evidence']))
        lines[key] = line

    for f in japan['families']:
        if not f['parentId']:
            continue
        line = lines[f['parentId']]
        line['branches'].append(dict(id=f['id'], name=f['focusMare'], nameZh=f['nameZh'],
                                     foalIds=[m['foalId'] for m in f['members']]))
        line['sources'].extend(f['sources'])
        representatives(line, f['champions'], names)

    for f in overseas['families']:
        key = canonical(f['id'])
        mare = f['imported_mare']
        if key not in lines:
            lines[key] = new_family(key, f['name_zh'], mare['name_en'], f['family_number'], f['intro_zh'])
        line = lines[key]
        require(f['family_number'] == line['familyNumber'] and not line['region'], key)
        line['region'] = f['region']
        if key == 'stacelita':
            line['original'] = 'Stacelita · Southern Stars'
        elif line['japan']:
            line['original'] = mare['name_en']
        line['aliases'].extend([f['id'], f['name_zh'], mare['name_ja'], mare['name_en']])
        line['sources'].extend(s['url'] for s in f['sources'])
        members = {m['foalId']: m for m in line['members']}
        for m in f['matches']:
            i = m['id']
            member = checked_member(horses, i, m['name_ja'], m['dam_ja'], m['netkeiba_id'],
                                    m['maternal_path'], True, international_crosses(m), m['profile_urls'])
            if i in members:
                old = members[i]
                path = old['damPath']
                require(member['damPath'][:len(path)] == path, f"Conflicting pedigrees #{i}")
                member['sources'] = list(dict.fromkeys(old['sources'] + member['sources']))
            members[i] = member
        line['members'] = list(members.values())
        representatives(line, f['notable_horses'], names)

    for line in lines.values():
        line['sources'] = list(dict.fromkeys(line['sources']))
        line['aliases'] = list(dict.fromkeys(zh(a) for a in line['aliases'] if a))
    topics = {
        'Miesque': ('miesque', 'Miesque', '两条女儿线，父系同经 Kingmambo',
                    '贤德之君经 East of the Moon，在两边的第四代遇见 Miesque，形成 4×4。愈战愈劲经 Monevassia，母方近一代，是 3×4。'),
        'Schwarzblaurot': ('schwarzgold', 'Schwarzgold', '德国 S 系的五条母线',
                          '星映天下与活快美韵的母线，在 Schwarzgold 的女儿 Schwarzblaurot 处相接。沿另三支还能找到战舞者和速度大师各自的同母妹，以及曼哈顿咖啡家族。'),
        'バルドウィナ': ('baldwina', 'Baldwina', '从法国到英日两支',
                    '钻彩经英国出生的 Baldovina 一支回到 Baldwina。另一支由日本出生的サンシャイン直接配大鸣大放，育出サングラデーション。'),
    }
    relatives = {223: '战舞者的同母妹', 323: '速度大师的同母妹', 647: '曼哈顿咖啡全妹的外孙女'}
    features = []
    for ancestor, (key, name, title, lead) in topics.items():
        source, = [t for t in overseas['shared_ancestor_index'] if t['ancestor'] == ancestor]
        branches = []
        for b in source['branches']:
            group = dict(familyId=canonical(b['family_id']), foalIds=b['foal_ids'])
            if ancestor == 'Schwarzblaurot' and b['foal_ids'][0] in relatives:
                group['relation'] = relatives[b['foal_ids'][0]]
            branches.append(group)
        features.append(dict(id=key, name=name, ancestor=ancestor, title=title, intro=lead, branches=branches))
    result = dict(families=list(lines.values()), features=features,
                  hkCharacters={chr(k): chr(v) for k, v in HK_TO_SC.items()})
    validate(result, horses)
    return result


def validate(data, horses):
    lines = {line['id']: line for line in data['families']}
    require(len(lines) == len(data['families']) == 61, 'Expected 61 distinct families')
    require({k for k, f in lines.items() if f['japan'] and f['region']} == DUAL, 'Shared families')
    require(not (set(lines) & (EMPTY | {'shiraoki', 'southern-stars'})), 'Duplicate or empty family')
    require(Counter(f['region'] for f in lines.values() if f['region']) == REGIONS, 'Overseas regions')
    membership = {}
    for key, line in lines.items():
        require(line['members'] and line['intro'] and len(line['representatives']) >= 2, key)
        require(line['japan'] or line['region'], key)
        urls = list(line['sources'])
        for member in line['members']:
            i = member['foalId']
            require(i in horses and i not in membership, f'Missing or duplicate foal #{i}')
            path = member['damPath']
            require(path[0] == horses[i]['dam'], f'Dam mismatch #{i}')
            require((i in INCOMPLETE) == ('…' in path) == (not member['completeToAnchor']), f'Gap #{i}')
            membership[i] = key
            urls.extend(member['sources'])
        require(urls and all(urlparse(url).scheme == 'https' and urlparse(url).hostname for url in urls), key)
    require(len(membership) == 116 and membership[647] == 'subtle-change', 'Unique foal count or #647')
    require(sum(len(f['members']) for f in lines.values() if f['japan']) == 79, 'Japan count')
    require(sum(len(f['members']) for f in lines.values() if f['region']) == 46, 'Overseas count')
    branch, = lines['florries-cup']['branches']
    require(branch['id'] == 'shiraoki' and set(branch['foalIds']) == {624, 667} and
            all(membership[i] == 'florries-cup' for i in branch['foalIds']), 'Shiraoki branch')
    expected = {'miesque': (5, 9), 'schwarzgold': (5, 5), 'baldwina': (2, 2)}
    require([t['id'] for t in data['features']] == list(expected), 'Shared ancestors')
    for topic in data['features']:
        ids = set()
        for branch in topic['branches']:
            for i in branch['foalIds']:
                key = branch['familyId']
                require(membership[i] == key and i not in ids, f'Incorrect feature branch #{i}')
                member = next(m for m in lines[key]['members'] if m['foalId'] == i)
                require(topic['ancestor'] in member['damPath'], f'Unverified ancestor #{i}')
                ids.add(i)
        require((len(topic['branches']), len(ids)) == expected[topic['id']], topic['id'])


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
    print(f"Verified {len(data['families'])} families and 116 distinct foals.")


if __name__ == '__main__':
    main()
