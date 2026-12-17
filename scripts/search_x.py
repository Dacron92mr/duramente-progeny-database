"""Local, read-only search for the Duramente catalogue. Start with python3 scripts/search_x.py."""

import argparse
import json
import html
import unicodedata
import os
import re
import sys
import shutil
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from x_observations import FARM_CAPTIONS
from x_watch import CALL_NAMES, WATCHES

# The same source runs inside a checkout and in a portable tool/data directory.
HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data" if HERE.name == "scripts" else HERE / "data"
NATIVE = DATA

JST = timezone(timedelta(hours=9))
UTC = timezone.utc
X_HOSTS = {"x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"}
HANDLE = re.compile(r"[A-Za-z0-9_]{1,15}")
X_STATUS = re.compile(r"/([A-Za-z0-9_]{1,15})/status/([0-9]{1,19})(?:/|$)")
DOCS = {
    "query": "https://docs.x.com/x-api/posts/search/integrate/build-a-query",
    "archive": "https://docs.x.com/x-api/posts/search-all-posts",
    "recent": "https://docs.x.com/x-api/posts/search-recent-posts",
}
USAGE = {
    "GET /health": "服务和本机凭据配置状态。令牌权限以实际请求为准。",
    "GET /verified": "查询资料库中已核实的 X 原帖，可按 horse、horse_id、from、start、end 筛选。",
    "GET /observed": "查询此次在 X 官网检索时浏览器实际观察并关联到该马的原帖快照。",
    "GET /search": "使用本机 X_BEARER_TOKEN 实时查询官方 API。horse、horse_id 或 from 至少一个，可选 start、end、max_results、next_token。",
    "马名": "horse 接受资料库中的日文名或英文名，忽略大小写、全半角和空格。",
    "日期": "YYYY-MM-DD 用日本时间，起止日期均包含；带时区 ISO 8601 则为精确时刻，含起点且不含终点。日期均按发帖时间筛选。",
    "分页": "实时结果每次取一页，请沿 next_url 继续。每页可取 10–100 条，默认 20。",
    "实例": {
        "シュガークン · Arrow Stud 已核实原帖": "/verified?"
        + urlencode({"horse": "シュガークン", "from": "JS_CompanyJP"}),
        "Sugar Kun · 本次在 X 官网看到的原帖": "/observed?horse=Sugar+Kun",
        "シュガークン · 通过官方 API 查询这 30 天": "/search?"
        + urlencode({"horse": "シュガークン", "start": "2026-11-07", "end": "2026-12-06"}),
        "单查 Arrow Stud 账号": "/verified?from=JS_CompanyJP",
        "北海道当岁驹 · @nxm7e 的アイコンテーラー与简称アイコンT": "/search?horse_id=8&from=nxm7e",
    },
    "X文档": DOCS,
}


def home_html():
    notes = "".join(
        "<p><strong>" + html.escape(key) + "</strong>　" + html.escape(value) + "</p>"
        for key, value in USAGE.items()
        if isinstance(value, str)
    )
    links = "".join(
        '<li><a href="' + html.escape(url, quote=True) + '">' + html.escape(label) + "</a></li>"
        for label, url in USAGE["实例"].items()
    )
    return (
        '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        "<title>产驹资料库 · X 查询</title><style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui;"
        "max-width:46rem;margin:clamp(1.5rem,6vw,5rem) auto;padding:0 1.25rem}li{margin:.5rem 0}</style>"
        "<main><h1>产驹资料库 · X 查询</h1><ul>"
        + links
        + "</ul>"
        + notes
        + '<p><a href="/health">服务状态</a></p></main></html>'
    )


def search_links_html(problem):
    links = [
        ("在 X 官网打开实时搜索", problem["web_search_url"]),
        ("查看本次站内检索快照", problem["local_queries"]["observed"]),
        ("查看档案已核实原帖", problem["local_queries"]["verified"]),
    ]
    items = "".join(
        '<li><a rel="noreferrer" href="'
        + html.escape(url, quote=True)
        + '">'
        + html.escape(label)
        + "</a></li>"
        for label, url in links
    )
    return (
        '<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
        "<title>X 查询</title><style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui;max-width:46rem;"
        "margin:3rem auto;padding:0 1.25rem}li{margin:.6rem 0}</style><main><h1>X 查询</h1><p>"
        + html.escape(problem["message"])
        + "</p><ul>"
        + items
        + "</ul><p>"
        + html.escape(problem["web_date_note"])
        + "</p><p>"
        + html.escape(problem["start_time"])
        + " — "
        + html.escape(problem["end_time"])
        + "</p><p><code>"
        + html.escape(problem["code"])
        + '</code></p><a href="/">回到查询入口</a></main></html>'
    )


def name_key(name):
    return "".join(unicodedata.normalize("NFKC", name).casefold().split())


class Problem(Exception):
    def __init__(self, status, code, message, **fields):
        self.status = status
        self.body = dict(code=code, message=message, **fields)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def iso(value):
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def time_limit(value, end=False):
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            moment = datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=JST)
            return moment + timedelta(days=end)
        t = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if t.tzinfo is None:
            raise ValueError()
        return t
    except (ValueError, OverflowError):
        raise Problem(400, "invalid_date", "日期应为 YYYY-MM-DD，或附有时区的 ISO 8601 时刻。")


def posted(url):
    link = urlsplit(url or "")
    status = X_STATUS.match(link.path) if link.hostname in X_HOSTS else None
    if not status:
        return None
    handle, pid = status.groups()
    stamp = datetime.fromtimestamp(((int(pid) >> 22) + 1288834974657) / 1000, UTC)
    return dict(
        id=pid,
        author_handle=handle,
        created_at=stamp.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        published_date_jst=stamp.astimezone(JST).date().isoformat(),
        url=f"https://x.com/{handle}/status/{pid}",
    )


def arguments(search, live):
    allowed = {"horse", "horse_id", "from", "start", "end"}
    if live:
        allowed.update({"max_results", "next_token", "endpoint"})
    try:
        values = parse_qs(search, keep_blank_values=True, strict_parsing=True, max_num_fields=12)
    except ValueError:
        raise Problem(400, "invalid_parameters", "查询参数格式有误。")
    if values.keys() - allowed or any(len(v) != 1 or not v[0] for v in values.values()):
        raise Problem(400, "invalid_parameters", "请使用支持的参数，每项填写一个非空值。")
    p = {k: v[0] for k, v in values.items()}
    if "from" in p:
        p["from"] = p["from"].removeprefix("@")
        if not HANDLE.fullmatch(p["from"]):
            raise Problem(400, "invalid_account", "from 请输入 X 用户名。")
    if "horse_id" in p and not re.fullmatch(r"[1-9][0-9]{0,8}", p["horse_id"]):
        raise Problem(400, "invalid_horse", "horse_id 请输入正整数。")
    if "next_token" in p and not re.fullmatch(r"[A-Za-z0-9_.=\-]{1,2048}", p["next_token"]):
        raise Problem(400, "invalid_cursor", "分页令牌格式有误。")
    if "max_results" in p and (
        not re.fullmatch(r"[0-9]{1,3}", p["max_results"]) or not 10 <= int(p["max_results"]) <= 100
    ):
        raise Problem(400, "invalid_page_size", "max_results 范围为 10–100。")
    if "endpoint" in p and p["endpoint"] not in ("all", "recent"):
        raise Problem(400, "invalid_endpoint", "endpoint 仅接受 all 或 recent。")
    return p


def filtered(period, value):
    timestamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    start, end = period
    return (start is None or start <= timestamp) and (end is None or timestamp < end)


def x_get(url, token):
    request = Request(
        url, headers={"Authorization": "Bearer " + token, "User-Agent": "Duramente-local-review/1.0"}
    )
    try:
        with build_opener(NoRedirect()).open(request, timeout=18) as response:
            payload = response.read(4_000_001)
            if len(payload) > 4_000_000:
                raise ValueError("size")
            obj = json.loads(payload)
    except HTTPError as error:
        with error:
            if error.code == 429:
                retry = error.headers.get("Retry-After", "")
                reset = error.headers.get("x-rate-limit-reset", "")
                if not retry.isdigit() and reset.isdigit():
                    retry = str(max(0, int(reset) - int(datetime.now(UTC).timestamp())))
                raise Problem(
                    429,
                    "x_rate_limited",
                    "X 暂时限制请求频率。",
                    retry_after_seconds=int(retry) if retry.isdigit() else None,
                )
            if error.code in (401, 403):
                raise Problem(
                    403,
                    "x_access_denied" if error.code == 403 else "x_token_rejected",
                    "X 拒绝了本次请求的凭据或访问权限。",
                    upstream_status=error.code,
                )
            if error.code == 402:
                raise Problem(402, "x_payment_required", "X 提示应用额度或计费条件未满足。")
            if error.code == 400:
                raise Problem(400, "x_invalid_request", "X 拒绝了查询参数或分页令牌。")
            raise Problem(502, "x_upstream_error", "X 上游暂时无法提供有效响应。", upstream_status=error.code)
    except (TimeoutError, URLError, OSError):
        raise Problem(503, "x_unavailable", "当前无法连接 X 官方 API。")
    except (ValueError, UnicodeError):
        raise Problem(502, "x_invalid_response", "X 返回的数据无法读取。")
    if not isinstance(obj, dict) or not isinstance(obj.get("meta"), dict):
        raise Problem(502, "x_invalid_response", "X 未返回搜索结果的分页信息。")
    return obj


def capture_directories(native):
    """Accept portable snapshot files, raw collection directories, or the review search directory."""
    values = native if isinstance(native, (tuple, list)) else (native,)
    directories = []
    for value in values:
        root = Path(value)
        if root.is_file() and root.name == "observations.json":
            root = root.parent
        collections = [
            root / name for name in ("native", "native-history") if (root / name / "manifest.json").is_file()
        ]
        directories.extend(collections or [root])
    return tuple(dict.fromkeys(directories))


def read_collection(directory, horses, news):
    portable = directory / "observations.json"
    if portable.is_file():
        saved = read_json(portable)
        captures = {q["i"]: dict(q, posts=[]) for q in saved["queries"]}
        for row in saved["posts"]:
            url = f"https://x.com/{row['author']}/status/{row['id']}"
            for index, horse_ids in row["matches"]:
                captures[index]["posts"].append(dict(url=url, horse_ids=horse_ids))
        return list(captures.values())
    if not (directory / "manifest.json").is_file():
        return []
    from x_observations import curated_sources, responses

    return responses(directory, horses, curated=curated_sources(news))


def native_responses(directories, horses, news):
    captures = {}
    for directory in capture_directories(directories):
        for capture in read_collection(directory, horses, news):
            collection = capture.get("collection") or directory.name
            batch = capture.get("batch_index", capture["i"])
            key = (collection, batch, capture["query"], capture["observed_at"])
            captures[key] = dict(capture, collection=collection, batch_index=batch)
    # An export uses its own array indices. The originating collection, batch and time survive re-export.
    return [dict(capture, i=i) for i, capture in enumerate(captures.values())]


def export_snapshot(app, directory):
    directory.mkdir(parents=True, exist_ok=True)
    horses = {int(k): {key: h.get(key) for key in ("id", "name", "name_en")} for k, h in app.horses.items()}
    fields = (
        "id",
        "horse_id",
        "event_date",
        "event_period",
        "date_kind",
        "published_at",
        "date_precision",
        "date",
        "verified_at",
        "title",
        "source_name",
        "source_url",
        "supporting_sources",
    )
    news = [
        {k: n[k] for k in fields if k in n}
        for n in read_json(app.data / "horse_news.json")["events"]
        if posted(n.get("source_url")) and n.get("verified_at")
    ]
    questions, posts = [], {}
    for q in native_responses(app.native, horses, news):
        questions.append({k: sorted(v) if k == "members" else v for k, v in q.items() if k != "posts"})
        for hit in q["posts"]:
            original = posted(hit.get("url") or hit.get("link"))
            if not hit["horse_ids"] or not original:
                continue
            entry = posts.setdefault(
                original["id"], dict(id=original["id"], author=original["author_handle"], matches={})
            )
            entry["matches"].setdefault(q["i"], set()).update(hit["horse_ids"])
    for entry in posts.values():
        entry["matches"] = [[index, sorted(ids)] for index, ids in sorted(entry["matches"].items())]
    outputs = {
        "horses.json": list(horses.values()),
        "horse_news.json": {"events": news},
        "observations.json": {"queries": questions, "posts": list(posts.values())},
    }
    for name, value in outputs.items():
        path = directory / name
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        temp.replace(path)
    return dict(horses=len(horses), verified=len(news), queries=len(questions), observed=len(posts))


class Search:
    def __init__(self, data=DATA, native=NATIVE, fetch=x_get, clock=lambda: datetime.now(UTC)):
        self.data = data
        self.native = capture_directories(native)
        self.fetch = fetch
        self.clock = clock
        self.horses = {str(h["id"]): h for h in read_json(data / "horses.json")}
        self.names = {}
        for hid, h in self.horses.items():
            for name in (h["name"], h.get("name_en")):
                if name:
                    self.names.setdefault(name_key(name), set()).add(hid)

    def resolve_horse(self, p):
        if "horse_id" in p and p["horse_id"] not in self.horses:
            raise Problem(404, "horse_not_found", "资料库中没有这个编号。")
        if "horse" not in p:
            return
        raw = p["horse"]
        if not name_key(raw) or len(raw) > 200 or any(unicodedata.category(c) == "Cc" for c in raw):
            raise Problem(400, "invalid_horse", "horse 请输入完整日文名或英文名。")
        matches = self.names.get(name_key(raw), set())
        if not matches:
            raise Problem(404, "horse_not_found", "资料库中没有这个日文名或英文名。")
        if len(matches) > 1:
            candidates = [
                {k: self.horses[h].get(k) for k in ("id", "name", "name_en")}
                for h in sorted(matches, key=int)
            ]
            raise Problem(
                409, "ambiguous_horse", "同名记录有多匹，请单独使用其中一个 horse_id。", candidates=candidates
            )
        hid = next(iter(matches))
        if p.get("horse_id", hid) != hid:
            raise Problem(409, "horse_conflict", "马名与 horse_id 对应到不同档案。")
        p["horse_id"] = hid

    def local(self, path, p, period):
        hid, handle = p.get("horse_id"), p.get("from", "").lower()
        by_id = {}
        coverage = {}
        if path == "/verified":
            for n in read_json(self.data / "horse_news.json")["events"]:
                if not n.get("verified_at") or (hid and str(n["horse_id"]) != hid):
                    continue
                post = posted(n.get("source_url"))
                if (
                    post
                    and (not handle or post["author_handle"].lower() == handle)
                    and filtered(period, post["created_at"])
                ):
                    v = by_id.setdefault(post["id"], dict(post, articles=[]))
                    # A publication-only photo has no observed event day, even if its archive key is a full date.
                    dated = n.get("date") if n.get("date_kind") != "publication" else None
                    v["articles"].append(
                        dict(
                            horse_id=n["horse_id"],
                            event_id=n["id"],
                            date_kind=n.get("date_kind"),
                            published_at=n.get("published_at"),
                            event_date=n.get("event_date") or (dated if len(dated or "") == 10 else None),
                            event_period=n.get("event_period") or dated,
                            summary=n["title"],
                            source=n["source_name"],
                            verified_at=n["verified_at"],
                            supporting_sources=n.get("supporting_sources", []),
                        )
                    )
            source = "local_verified"
        else:
            catalogue = {int(k): v for k, v in self.horses.items()}
            captures = native_responses(
                self.native, catalogue, read_json(self.data / "horse_news.json")["events"]
            )
            coverage = dict(
                snapshot_available=bool(captures),
                capture_collections=sorted({c["collection"] for c in captures}),
                saved_native_queries=len(captures),
                native_queries_returned=sum(c["status"] in ("results", "empty") for c in captures),
            )
            if not captures:
                coverage["message"] = (
                    "尚未加载站内查询记录。启动时可用 --native 指定验收包的 x-api/data 目录。"
                )
            if hid:
                relevant = [c for c in captures if int(hid) in c["members"]]
                coverage.update(
                    horse_keyword_queries=len(relevant),
                    horse_keyword_queries_returned=sum(c["status"] in ("results", "empty") for c in relevant),
                )
            if handle:
                coverage["account_queries_returned"] = sum(
                    c["status"] in ("results", "empty")
                    and re.search(r"(?:^|\s)from:" + re.escape(handle) + r"(?:$|\s)", c["query"], re.I)
                    is not None
                    for c in captures
                )
            for capture in captures:
                for hit in capture["posts"]:
                    if not hit["horse_ids"] or (hid and int(hid) not in hit["horse_ids"]):
                        continue
                    post = posted(hit.get("url") or hit.get("link"))
                    if (
                        post
                        and (not handle or post["author_handle"].lower() == handle)
                        and filtered(period, post["created_at"])
                    ):
                        v = by_id.setdefault(post["id"], dict(post, horse_ids=[], queries=[]))
                        v["horse_ids"] = sorted(set(v["horse_ids"]).union(hit["horse_ids"]))
                        ref = dict(
                            collection=capture["collection"],
                            batch_index=capture["batch_index"],
                            capture_status=capture["status"],
                            start_jst=capture.get("start_jst"),
                            end_jst=capture.get("end_jst"),
                            query=capture["query"],
                            search_url=capture["search_url"],
                            observed_at=capture["observed_at"],
                        )
                        alias = capture.get("aliases_by_post", {}).get(post["id"])
                        if alias:
                            ref["unverified_alias_candidates"] = alias
                        if ref not in v["queries"]:
                            v["queries"].append(ref)
            source = "local_observed"
        posts = sorted(by_id.values(), key=lambda x: int(x["id"]), reverse=True)
        return dict(source=source, live=False, count=len(posts), data=posts, **coverage)

    def live(self, p):
        if not (p.get("horse_id") or p.get("from")):
            raise Problem(400, "missing_query", "请指定 horse、horse_id 或 from。")
        terms = []
        if "horse_id" in p:
            h = self.horses[p["horse_id"]]
            names = dict.fromkeys(n for n in (h["name"], h.get("name_en")) if n and n.strip())
            variants = ['"' + n.replace('"', " ").strip() + '"' for n in names]
            for handle, caption in FARM_CAPTIONS.get((h["id"], h["name"]), {}).items():
                if "from" not in p:
                    variants.append(f'("{caption}" from:{handle})')
                elif p["from"].lower() == handle:
                    variants.append(f'"{caption}"')
            for handle, entries in CALL_NAMES.items():
                if WATCHES[handle].get(h["id"]) != h["name"]:
                    continue
                for hid, label, _, _ in entries:
                    if hid != h["id"]:
                        continue
                    if "from" not in p:
                        variants.append(f'("{label}" from:{handle})')
                    elif p["from"].lower() == handle:
                        variants.append(f'"{label}"')
            terms.append("(" + " OR ".join(variants) + ")")
        if "from" in p:
            terms.append("from:" + p["from"])
        query = " ".join(terms)
        now = self.clock()
        available = now.replace(microsecond=0) - timedelta(seconds=30)
        end = time_limit(p["end"], True) if "end" in p else available
        # Today's date includes the period already observed; X cannot search the future.
        if end > available:
            if p.get("end") == now.astimezone(JST).date().isoformat():
                end = available
            else:
                raise Problem(400, "future_end", "实时查询的截止时间应在当前时刻之前。")
        start = time_limit(p["start"]) if "start" in p else end - timedelta(days=30)
        if start >= end:
            raise Problem(400, "invalid_range", "截止时间应晚于开始时间。")
        eligible = start >= now - timedelta(days=7)
        endpoint = p.get("endpoint", "recent" if eligible else "all")
        if endpoint == "recent" and not eligible:
            raise Problem(400, "archive_required", "该时间范围需要 X 全档案搜索。")
        args = {
            "query": query,
            "start_time": iso(start),
            "end_time": iso(end),
            "max_results": p.get("max_results", "20"),
            "tweet.fields": "created_at,author_id,note_tweet",
            "expansions": "author_id",
            "user.fields": "username,name",
        }
        if "next_token" in p:
            args["next_token"] = p["next_token"]
        local_params = {k: p[k] for k in ("horse", "horse_id", "from") if k in p}
        local_params.update(start=args["start_time"], end=args["end_time"])
        local_links = {name: "/" + name + "?" + urlencode(local_params) for name in ("observed", "verified")}
        stop_utc = end.astimezone(UTC)
        until = stop_utc.date()
        if stop_utc.hour or stop_utc.minute or stop_utc.second or stop_utc.microsecond:
            until += timedelta(days=1)
        query_days = (
            query + " since:" + start.astimezone(UTC).date().isoformat() + " until:" + until.isoformat()
        )
        alternatives = dict(
            endpoint=endpoint,
            local_queries=local_links,
            start_time=args["start_time"],
            end_time=args["end_time"],
            web_search_url="https://x.com/search?" + urlencode({"q": query_days, "f": "live"}),
            web_date_note="X 网页按整日检索，日期向外覆盖该范围。下列 API 起止时间以 UTC 精确到秒。",
        )
        token = os.environ.get("X_BEARER_TOKEN", "").strip()
        if not token:
            raise Problem(
                503,
                "x_token_not_configured",
                "本机尚未配置 X_BEARER_TOKEN。",
                **alternatives,
            )
        try:
            payload = self.fetch(
                "https://api.x.com/2/tweets/search/" + endpoint + "?" + urlencode(args), token
            )
        except Problem as error:
            if error.status in (403, 503):
                error.body.update(alternatives)
            raise
        next_token = payload["meta"].get("next_token")
        following = None
        if next_token:
            frozen = dict(
                p, start=args["start_time"], end=args["end_time"], next_token=next_token, endpoint=endpoint
            )
            following = "/search?" + urlencode(frozen)
        return dict(
            source="x_api",
            live=True,
            endpoint=endpoint,
            query=query,
            start_time=args["start_time"],
            end_time=args["end_time"],
            data=payload.get("data", []),
            includes=payload.get("includes", {}),
            meta=payload["meta"],
            errors=payload.get("errors", []),
            next_url=following,
        )

    def request(self, path, search):
        if path == "/":
            return USAGE
        if path == "/health":
            return {
                "status": "ok",
                "token_configured": bool(os.environ.get("X_BEARER_TOKEN", "").strip()),
                "catalogue_horses": len(self.horses),
                "local_verified": (self.data / "horse_news.json").is_file(),
                "native_snapshots": sum(
                    (
                        len(read_json(root / "observations.json")["queries"])
                        if (root / "observations.json").is_file()
                        else len(list((root / "batches").glob("*.json")))
                    )
                    for root in self.native
                ),
                "portable_snapshot": any((root / "observations.json").is_file() for root in self.native),
            }
        if path not in ("/search", "/verified", "/observed"):
            raise Problem(404, "not_found", "接口不存在。")
        p = arguments(search, path == "/search")
        self.resolve_horse(p)
        if path == "/search":
            return self.live(p)
        period = (
            time_limit(p["start"]) if "start" in p else None,
            time_limit(p["end"], True) if "end" in p else None,
        )
        if all(period) and period[0] >= period[1]:
            raise Problem(400, "invalid_range", "截止时间应晚于开始时间。")
        return self.local(path, p, period)


def make_server(port, app=None):
    app = app or Search()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            status = 200
            html_page = None
            browser_html = "text/html" in self.headers.get("Accept", "")
            try:
                authority = self.headers.get("Host", "").lower()
                if authority.split(":")[0] not in ("localhost", "127.0.0.1") or (
                    self.headers.get("Sec-Fetch-Site") == "cross-site"
                    and not (
                        self.headers.get("Sec-Fetch-Mode") == "navigate"
                        and self.headers.get("Sec-Fetch-User") == "?1"
                    )
                ):
                    raise Problem(403, "local_access_only", "此接口仅接受本机请求。")
                if (
                    self.headers.get("Origin")
                    and urlsplit(self.headers["Origin"]).netloc.lower() != authority
                ):
                    raise Problem(403, "local_access_only", "此接口仅接受同源浏览器请求。")
                if len(self.path) > 8192:
                    raise Problem(414, "query_too_long", "查询字符串过长。")
                target = urlsplit(self.path)
                result = app.request(target.path, target.query)
                if target.path == "/" and browser_html:
                    html_page = home_html()
            except Problem as err:
                status, result = err.status, err.body
                if browser_html and result.get("web_search_url"):
                    html_page = search_links_html(result)
            except (OSError, ValueError, KeyError):
                status, result = 500, {
                    "code": "unreadable_local_data",
                    "message": "本机证据文件暂时无法读取。",
                }
            body = (
                html_page if html_page is not None else json.dumps(result, ensure_ascii=False, indent=2)
            ).encode("utf-8")
            self.send_response(status)
            self.send_header(
                "Content-Type",
                ("text/html" if html_page is not None else "application/json") + "; charset=utf-8",
            )
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if status == 429 and result.get("retry_after_seconds") is not None:
                self.send_header("Retry-After", str(result["retry_after_seconds"]))
            self.end_headers()
            self.wfile.write(body)

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8783)
    parser.add_argument(
        "--snapshot", type=Path, help="独立快照目录，含 horses.json、horse_news.json 与 observations.json"
    )
    parser.add_argument(
        "--native",
        type=Path,
        action="append",
        help="读取站内快照。可重复传入，或给出含 native 与 native-history 的检索目录",
    )
    export = parser.add_mutually_exclusive_group()
    export.add_argument("--export-snapshot", type=Path, help="导出最小可携带快照，然后退出")
    export.add_argument("--export-tool", type=Path, help="将当前服务及最小快照导出为可独立运行的本地工具")
    options = parser.parse_args()
    data = options.snapshot or DATA
    native = options.native or options.snapshot or NATIVE
    if options.native:
        for root in capture_directories(native):
            if not any((root / name).is_file() for name in ("observations.json", "manifest.json")):
                parser.error(
                    "--native 应指向独立 observations.json、单一原始快照或含 native 与 native-history 的目录"
                )
    app = Search(data, native)
    if options.export_tool:
        target = options.export_tool.resolve()
        counts = export_snapshot(app, target / "data")
        for source, filename in (
            (Path(__file__), "server.py"),
            (HERE / "x_observations.py", "x_observations.py"),
            (HERE / "x_watch.py", "x_watch.py"),
        ):
            if source.resolve() != (target / filename).resolve():
                shutil.copyfile(source, target / filename)
        print(json.dumps(counts, ensure_ascii=False))
        sys.exit(0)
    if options.export_snapshot:
        print(json.dumps(export_snapshot(app, options.export_snapshot), ensure_ascii=False))
        sys.exit(0)
    with make_server(options.port, app) as service:
        print(f"http://127.0.0.1:{service.server_port}/", flush=True)
        try:
            service.serve_forever()
        except KeyboardInterrupt:
            pass
