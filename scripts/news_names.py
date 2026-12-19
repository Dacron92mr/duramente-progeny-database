"""Official catalogue forms only. Do not transliterate Japanese or infer names from aliases."""
import re
from x_observations import name_matcher

# Limited to HKJC name characters in this catalogue. Never apply this map to Japanese prose.
_TRAD = '傳傾兒剛勁勝國園圓堅夢奮嬌寶將專屬島帥強悅愛戰戲掃搖摯時會極機歡氣淚溫滾環發盡盤純統聖聲藍蝕見覓話認變賞賢躍車軍輕達銀銜鑽開陽隊靈韌韻領風飆飛馬駒騰齊熱問現'
_SIMP = '传倾儿刚劲胜国园圆坚梦奋娇宝将专属岛帅强悦爱战戏扫摇挚时会极机欢气泪温滚环发尽盘纯统圣声蓝蚀见觅话认变赏贤跃车军轻达银衔钻开阳队灵韧韵领风飙飞马驹腾齐热问现'
HK_TO_SC = str.maketrans(_TRAD, _SIMP)


def brief_name(horse):
    hk = (horse.get('hkjc_name_zh') or '').strip()
    return hk.translate(HK_TO_SC) if hk else horse['name']


def validate_brief(text, horse, *, personal=False, catalogue=()):
    """A named, edited Chinese brief is required on all new imports. Older records retain their IDs."""
    from news_rating import PERSONAL, GUESS
    expected = brief_name(horse)
    if not name_matcher(expected).search(text):
        raise ValueError(f'请使用档案名「{expected}」撰写中文短讯')
    body = text.replace(expected, '')
    if not re.search(r'[\u4e00-\u9fff]', body) or re.search(r'[ぁ-ゖ]{2,}', body):
        raise ValueError('需要经编辑的中文短讯')
    if re.search(r'我(?:觉得|想|猜|认为|希望|个人)|感觉会|我看|应该会|个人感觉|个人认为|太失望|希望.{0,10}退役|'
                 r'猜测|说不定|听说|据传|大概|没准|或许|可能.{0,12}(?:复出|参赛|出战|回归)|'
                 r'推测|吐槽|有望复出|私心|令人失望|预计.{0,12}(?:复出|复赛)', text) or GUESS.search(text) or PERSONAL.search(text):
        raise ValueError('请删除个人评价、愿望和推测，只保留原文可核实的事实')
    if personal and re.search(r'下[场战站]|复出|目标|力争|计划|预[定计]|将(?:于|在|赴|参加|出战)|瞄准|有望', text):
        raise ValueError('个人来源只收已发生的客观状态，未来安排请查官方出处')
    for other in (horse, *catalogue):
        hk = other.get('hkjc_name_zh')
        if other != horse and not hk:
            continue
        for version in (hk, other['name'], other.get('name_en') if other == horse else ''):
            if version and version != brief_name(other) and name_matcher(version).search(text):
                raise ValueError(f'短讯中的马名请统一为「{brief_name(other)}」')
