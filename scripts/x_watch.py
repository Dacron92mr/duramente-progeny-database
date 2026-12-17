"""Public account discovery. A watch or nickname is a lead, never proof of identity."""

import re
import unicodedata


# Keys are stable catalogue identities, not a list of horses to assign to an
# account's posts. This also scopes a targeted refresh (e.g. --horse-id 675).
WATCHES = {
    "nxm7e": {8: "アイコンテーラー"},
    "tohoku_bokujo": {675: "コンセンティメント"},
    "kmym_bokujo": {617: "ジェルメ"},
    "nit_horse": {437: "ララプロフォン"},
    "kyouwafarm": {660: "サンサルテーション"},
    "shiraoifarm": {36: "サーマルソアリング", 177: "ポルテーニャ", 221: "ヴィスパメンテ"},
    "uma_fromnts": {689: "ルージュグレイシア"},
    "qujoqifzqtronje": {53: "ルース", 577: "ヒロシゲハート"},
    "tanikawastud": {9: "ドゥラエレーデ"},
    "fujisawa_eg": {292: "スズカサンサン", 442: "イシズエ"},
    "ous_vet_horse": {305: "ソクラテス"},
    "lqgvlzbdbmgysco": {593: "ヒシエレノア"},
    "blooming_hc": {157: "スノームーン"},
    "kandai_uma": {170: "ミッキーラッキー"},
    "amb_hidaka": {253: "アカデミー"},
    "9zzf4": {259: "ラヴィエント"},
    "maijifarm": {522: "レステッツァ"},
    "naoyauma": {392: "ニジイロノコマ"},
    "thoroughb_ret": {305: "ソクラテス"},
    "yanofarm1": {67: "ダークエクリプス"},
    "tfc_koushiki": {111: "ドゥラリス", 617: "ジェルメ"},
    "fujiko_r_fujiko": {292: "スズカサンサン", 442: "イシズエ"},
    "aiboku": {584: "バスク"},
    "sakamotobokujo": {215: "トンジンチ"},
    "ami_nsym": {24: "ニシノティアモ"},
    "shi_mo_ko_be": {191: "サトノディーバ", 404: "アレグリッシモ"},
    "js_companyjp": {40: "シュガークン"},
    "flugel_aiba": {660: "サンサルテーション"},
    "inseltcofficial": {94: "ドゥラエテルノ"},
    "seiun0005": {24: "ニシノティアモ"},
    "mission_shige": {31: "エルゲルージ"},
    "dmm_banusy": {32: "キングスコール", 149: "ラストレガシー", 151: "グランデスフィーダ"},
    "umaya55": {679: "レッドアウェイク"},
}

# Source-local calling names. A matching clue or attached image/video sends
# the original to review only. A foal is NOT another name for its dam.
# The date is the earliest possible appearance (JST), not an event date.
CALL_NAMES = {
    "tohoku_bokujo": [
        (675, "コンセちゃん", "2026-02-08", r"ジャックドール産駒|コンセンティメント2026"),
    ],
    "kmym_bokujo": [
        (617, "ドゥラ子", "2019-01-30", r"ジェルメ|牧場|母さん|お産|繁殖"),
        (617, "サリー", "2024-03-17", r"ジェルメ|サリオス"),
        (617, "マイちゃん", "2025-03-20", r"ジェルメ|シュネルマイスター"),
    ],
    "naoyauma": [
        (392, "コマ太郎", "2025-04-09", r"ニジイロノコマ|トワリングブルー|マテラスカイ|初子|人を乗せ"),
        (392, "コマ次郎", "2026-05-07", r"ニジイロノコマ|ミッキーアイル|繁殖オーナーズ"),
    ],
    "thoroughb_ret": [(305, "ソクちゃま", "2023-09-01", r"ソクラテス|ドゥラメンテ産駒|リトレーニング")],
    "uma_fromnts": [(689, "ルージュお嬢様", "2026-01-01", r"引退競走馬|馬房|乾草|ルージュグレイシア")],
    "ami_nsym": [(24, "ティアちゃん", "2021-01-01", r"ニシノティアモ|中山牝馬|福島記念")],
    "kandai_uma": [(170, "ミッキー", "2026-06-10", r"ミッキーラッキー|障害|馬房|馬術|もうひとミッキー")],
}
for publisher in ("fujisawa_eg", "fujiko_r_fujiko"):
    CALL_NAMES[publisher] = [
        (292, "かりん", "2026-03-05", r"スズカサンサン|タワーオブロンドン|芦毛"),
        (442, "らんぼ", "2026-03-08", r"イシズエ|イスラボニータ|イスラっぽい"),
        (292, "すしこ", "2019-01-01", r"スズカサンサン|タワーオブロンドン"),
    ]


def call_name_leads(text, account, horses, day):
    body = unicodedata.normalize("NFKC", text)
    handle = account.lstrip("@").casefold()
    media = re.search(r"(?:^|\s)(?:https?://)?pic\.(?:twitter|x)\.com/\w+", body)
    leads = {}
    for hid, label, earliest, clue in CALL_NAMES.get(handle, ()):
        if day < earliest or horses.get(hid, {}).get("name") != WATCHES[handle][hid]:
            continue
        boundary = r"(?<![ァ-ヺーA-Za-z0-9@])" + re.escape(label) + r"(?![ァ-ヺーA-Za-z0-9])"
        if re.search(boundary, body) and (media or re.search(clue, body)):
            leads[hid] = label
    return leads


def watch_batch(names, now, *, targeted=False):
    """The two daily scans cover four more accounts per turn, within the seven-day lookback."""
    eligible = {}
    for account, anchors in WATCHES.items():
        members = [hid for hid, name in anchors.items() if name in names.get(hid, ())]
        if members:
            eligible[account] = members
    if targeted or len(eligible) <= 5:
        return eligible
    rotating = [key for key in eligible if key != "nxm7e"]
    start = (now.date().toordinal() * 2 + now.hour // 12) * 4
    selected = {rotating[(start + i) % len(rotating)] for i in range(4)}
    return {k: v for k, v in eligible.items() if k == "nxm7e" or k in selected}
