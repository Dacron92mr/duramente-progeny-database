"""Read completed native X browser searches, keeping query coverage and observed posts separate."""

import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit
from x_watch import call_name_leads


def name_matcher(name):
    """Match a catalogue name without attributing substrings of longer names or words."""
    name = unicodedata.normalize("NFKC", name)
    kana = "ァ-ヺーヽヾ"

    def edge(char, before):
        alphabet = (
            kana
            if re.fullmatch("[" + kana + "]", char)
            else "0-9A-Za-z" if char.isascii() and char.isalnum() else ""
        )
        if not alphabet:
            return ""
        return ("(?<![" if before else "(?![") + alphabet + "])"

    return re.compile(edge(name[0], True) + re.escape(name) + edge(name[-1], False))


EQUINE = re.compile(
    r"競馬|竞马|赛马|賽馬|競走|马场|馬場|調教|调教|馬房|厩舎|騎手|骑师|調教師|练马师|"
    r"馬主|马主|出資馬|愛馬|爱马|馬術|马术|乗馬|誘導馬|ポニー|引退馬|種牡馬|種付|配種|配种|"
    r"繁殖牝馬|繁殖入り|産駒|产驹|幼驹|初仔|牧場|牧场|放牧|馬体|馬身|馬齢|牝馬|牡馬|"
    r"競走馬|サラブレッド|新馬|出走|騎乗|着差|入厩|退厩|坂路|返し馬|パドック|蹄鉄|"
    r"馬運車|馬番|単勝|複勝|馬券|馬連|三連単|三連複|本馬場|出馬表|馬名|登録抹消|"
    r"ジャパンカップ|日本ダービー|有馬記念|天皇賞|菊花賞|桜花賞|オークス|宝塚記念|"
    r"重賞|ステークス|[芝砂]\s*[１２３0-9]{3,4}|ダート|[牡牝騸]\s*[0-9]|"
    r"(?:東京|中山|京都|阪神|中京|札幌|函館|福島|小倉|新潟|大井|船橋|川崎|浦和|水沢|盛岡|高知|金沢|佐賀|園田|姫路|笠松|名古屋|門別|帯広)\s*[0-9]{1,2}\s*R|"
    r"(?i:\b(?:racehorse|thoroughbred|jockey|stallion|broodmare|colt|filly|foal|stud farm|horse racing)\b)|[🐎🏇🐴]"
)
# Farm captions require account evidence even when searchable in the UI. The same keys drive
# discovery, browser observations and the final check against the original author.
FARM_CAPTIONS = {
    (8, "アイコンテーラー"): {"nxm7e": "アイコンT"},  # Hokkaido Racing Partners LLC
}

# These accounts regularly show horses on the farm/at the stable with a name-only caption.
EQUINE_PUBLISHERS = {
    "nxm7e",  # Hokkaido Racing Partners LLC, foal photographs
    "shiraoifarm",
    "tanikawastud",
    "js_companyjp",
    "tfc_koushiki",
    "dmm_banusy",
    "keiba_kawasaki",
    "kmym_bokujo", "tohoku_bokujo", "fujisawa_eg", "kyouwafarm", "shi_mo_ko_be",
    "nit_horse", "kandai_uma", "ous_vet_horse", "uma_fromnts", "thoroughb_ret",
    "aiboku", "ami_nsym", "blooming_hc", "qujoqifzqtronje", "amb_hidaka",
    "sakamotobokujo", "maijifarm", "inseltcofficial",
}


def horse_context(text, account=""):
    return bool(
        EQUINE.search(unicodedata.normalize("NFKC", text or ""))
        or (account or "").lstrip("@").lower() in EQUINE_PUBLISHERS
    )


def farm_mentions(text, account, horses):
    """Bind an anchored farm nickname to a horse or its explicitly described foal."""
    author = (account or "").lstrip("@").casefold()
    body = unicodedata.normalize("NFKC", text or "")
    found = {}
    for (hid, name), captions in FARM_CAPTIONS.items():
        caption = captions.get(author)
        if not caption or author not in EQUINE_PUBLISHERS or horses.get(hid, {}).get("name") != name:
            continue
        # Do not match e.g. a T-shirt, an account bio, an unrelated longer name,
        # or just a dam in another horse's pedigree. Years can touch the final T.
        pattern = r"(?:^|[\s、。！？!?「『(])#?" + re.escape(caption)
        for match in re.finditer(pattern, body, re.I):
            tail = body[match.end():].lstrip()
            foal = re.match(r"(?:の)?(?:当歳|当才|初仔|仔馬|20\d{2}(?![0-9A-Za-z]))", tail)
            mare = re.match(r"(?:[、。!！]|[はがのと])", tail)
            if foal or (mare and re.search(r"お疲れ様|[0-9]歳|帰厩|放牧|出走|引退|繁殖|種付|出産|産駒|馬体|牧場", tail[:90])):
                found[hid] = caption
                break
    return found


def post_body(hit):
    text = hit.get("text") or ""
    stamp = hit.get("visible_stamp")
    before, sep, body = text.partition(stamp) if stamp else ("", "", "")
    return unicodedata.normalize("NFKC", body if sep and len(before) < 180 else text)


def pedigree_mention(text, name):
    text = unicodedata.normalize("NFKC", text)
    literal = re.escape(unicodedata.normalize("NFKC", name))
    if re.search(literal + r"(?:の)?(?:20[0-9]{2}|[0-9]{2})(?=$|[\s()「」『』、。・#牡牝])", text):
        return "母名加年份的子驹称呼"
    if re.search(literal + r"\s*(?:の)?(?:産駒|初仔|仔馬)", text):
        return "提及其子代"
    if re.search(r"(?:父|母)\s*[:：]?\s*#?" + literal, text):
        return "列为父母马或母父"
    return ""


def curated_sources(news):
    out = {}
    for row in news:
        source = urlsplit(row.get("source_url") or "")
        match = re.search(r"/status/([0-9]{1,19})(?:/|$)", source.path)
        if (
            row.get("verified_at")
            and source.hostname in ("x.com", "www.x.com", "twitter.com", "www.twitter.com")
            and match
        ):
            out.setdefault(match[1], set()).add(int(row["horse_id"]))
    return out


def responses(root, horses, include_excluded=False, curated=None):
    """The manifest is only a query plan. Only individual saved browser responses are observations."""
    curated = curated or {}
    window = root / "window.json"
    window_start = None
    if window.is_file():
        window_start = datetime.fromisoformat(json.loads(window.read_text(encoding="utf-8"))["start"])
        if window_start.tzinfo is None:
            raise ValueError("Capture window must specify a timezone")
    manifest = root / "manifest.json"
    if not manifest.is_file():
        return []
    plan = {row["i"]: row for row in json.loads(manifest.read_text(encoding="utf-8"))}
    supplemental = root / "supplemental-manifest.json"
    if supplemental.is_file():
        for row in json.loads(supplemental.read_text(encoding="utf-8")):
            if row["i"] in plan and plan[row["i"]] != row:
                raise ValueError("Duplicate native query number")
            plan[row["i"]] = row
    projection = root / "query-observations.json"
    documented = {}
    if projection.is_file():
        for q in json.loads(projection.read_text(encoding="utf-8")):
            documented[(q["i"], q["query"], q["observed_at"], q["search_url"])] = q

    out = []
    names = {hid: name_matcher(h["name"]) for hid, h in horses.items()}
    for path in sorted((root / "batches").glob("*.json")):
        snapshot = json.loads(path.read_text(encoding="utf-8"))
        task = plan.get(snapshot.get("i"))
        if not task or task["query"] != snapshot.get("query"):
            continue
        link = urlsplit(snapshot.get("search_url") or "")
        valid_origin = (
            link.scheme == "https"
            and link.hostname in ("x.com", "www.x.com", "twitter.com")
            and link.path.rstrip("/") == "/search"
        )
        status = snapshot.get("status") if valid_origin else "error"
        members = {int(h) for h, _ in task["members"]}
        # Account-only searches can show other horses and non-horse posts. A mention is a
        # search association, not editorial confirmation; preserve the other posts for account lookup.
        eligible = members or set(horses)
        hits = []
        excluded = set()
        aliases_by_post = {}
        evidence = documented.get(
            (task["i"], task["query"], snapshot.get("observed_at"), snapshot.get("search_url")), {}
        )
        cutoff = (
            datetime.fromisoformat(snapshot["observed_at"].replace("Z", "+00:00"))
            if snapshot.get("observed_at")
            else None
        )
        # Each historical query can cover a different set of Japanese calendar dates.
        jst = timezone(timedelta(hours=9))
        start_day, end_day = task.get("start_jst"), task.get("end_jst")
        lower = datetime.fromisoformat(start_day).replace(tzinfo=jst) if start_day else window_start
        upper = datetime.fromisoformat(end_day).replace(tzinfo=jst) + timedelta(days=1) if end_day else None
        loaded_partial = status == "error" and valid_origin and snapshot.get("query_box_matches") is True
        if status == "results" or loaded_partial:
            for hit in snapshot.get("posts", []):
                url = urlsplit(hit.get("url") or hit.get("link") or "")
                pid = re.search(r"/status/([0-9]{1,19})(?:/|$)", url.path)
                if not pid or url.hostname not in {"x.com", "www.x.com", "twitter.com"}:
                    continue
                stamp = datetime.fromtimestamp(((int(pid[1]) >> 22) + 1288834974657) / 1000, timezone.utc)
                if not cutoff or stamp > cutoff or (lower and stamp < lower) or (upper and stamp >= upper):
                    excluded.add(pid[1])
                    continue
                text = post_body(hit)
                matches = sorted(hid for hid in eligible if names[hid].search(text))
                confirmed = sorted(set(curated.get(pid[1], set())) & horses.keys())
                # Accept a documented alias only when it matches this dated browser capture, its exact post and its text.
                original = hit.get("url") or hit.get("link")
                context = horse_context(text, hit.get("account"))
                projected_ids = set(evidence.get("matching_rendered_posts", {}).get(original, []))
                aliases = {
                    str(h): label
                    for h, label in evidence.get("alias_rendered_posts", {}).get(original, {}).items()
                    if int(h) in eligible
                    and int(h) in projected_ids
                    and context
                    and any(name_matcher(word).search(text) for word in label.split(", ") if word)
                }
                account = (hit.get("account") or "").lstrip("@").casefold()
                leads = {}
                if account and url.path.casefold().startswith(f"/{account}/status/"):
                    leads = call_name_leads(text, account, horses, stamp.astimezone(jst).date().isoformat())
                    for hid, label in farm_mentions(text, account, horses).items():
                        if hid in eligible:
                            aliases[str(hid)] = label
                    for hid, label in leads.items():
                        if hid in eligible:
                            aliases[str(hid)] = label
                if aliases:
                    aliases_by_post[pid[1]] = aliases
                qualifying = sorted(set(matches if context else []).union(confirmed, map(int, aliases)))
                relations = {
                    h: hint for h in qualifying if (hint := pedigree_mention(text, horses[h]["name"]))
                }
                for hid in (leads.keys() & set(qualifying)) - set(matches):
                    relations[hid] = "账号内昵称，待核对原帖与马匹身份"
                hits.append(
                    dict(
                        hit,
                        name_match_ids=matches,
                        horse_ids=qualifying,
                        verified_source_horse_ids=confirmed,
                        pedigree_mentions=relations,
                    )
                )
        out.append(
            dict(
                i=task["i"],
                kind=task["kind"],
                query=task["query"],
                members=members,
                search_url=snapshot.get("search_url", ""),
                observed_at=snapshot.get("observed_at", ""),
                status=status,
                start_jst=start_day or (window_start.date().isoformat() if window_start else None),
                end_jst=end_day or (cutoff.astimezone(jst).date().isoformat() if cutoff else None),
                posts=hits,
                **({"aliases_by_post": aliases_by_post} if aliases_by_post else {}),
                **({"excluded": excluded} if include_excluded else {}),
            )
        )
    return out
