import io
import json
import os
import tempfile
import threading
import sys
import unittest
from datetime import datetime
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit, urlencode
from urllib.request import Request, urlopen

# The official checkout and the portable review package use the same API source.
if (Path(__file__).resolve().parents[1] / "search_x.py").is_file():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import search_x as api
else:
    import server as api
from datetime import timezone

UTC = timezone.utc
DATA, Search, make_server, export_snapshot = api.DATA, api.Search, api.make_server, api.export_snapshot


class SearchHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.native = Path(cls.tmp.name)
        (cls.native / "batches").mkdir()
        (cls.native / "window.json").write_text(json.dumps({"start": "2026-11-07T00:00:00+09:00"}))
        q = 'from:JS_CompanyJP "シュガークン" since:2026-11-06 until:2026-12-07'
        manifest = [
            dict(
                i=2,
                kind="group",
                members=[
                    [40, "シュガークン"],
                    [1, "タイトルホルダー"],
                    [6, "ルガル"],
                    [249, "ノブ"],
                    [44, "ヒビキ"],
                ],
                query=q,
            )
        ]
        (cls.native / "manifest.json").write_text(json.dumps(manifest))
        post = {
            "url": "https://x.com/JS_CompanyJP/status/2128380497256751293",
            "text": "シュガークン 2027",
            "account": "JS_CompanyJP",
        }

        def at(utc):
            return str((int(datetime.fromisoformat(utc).timestamp() * 1000) - 1288834974657) << 22)

        older = dict(post, url="https://x.com/JS_CompanyJP/status/" + at("2026-11-06T14:59:59+00:00"))
        later = dict(post, url="https://x.com/JS_CompanyJP/status/" + at("2026-12-06T02:01:00+09:00"))
        partial = dict(
            post,
            url="https://x.com/race_fan/status/2128380497256751294",
            account="race_fan",
            text="競馬 モズノブリンはガルガルしてる",
        )
        band = dict(
            post,
            url="https://x.com/music_fan/status/2128380497256751295",
            account="music_fan",
            visible_stamp="11月25日",
            text="競馬大好き @music_fan 11月25日 ヒビキ のライブ、最高だった",
        )
        (cls.native / "batches/002.json").write_text(
            json.dumps(
                dict(
                    i=2,
                    query=q,
                    search_url="https://x.com/search?q=example",
                    status="results",
                    posts=[post, older, later, partial, band],
                    observed_at="2026-12-06T02:00:00+09:00",
                )
            )
        )
        cls.app = Search(DATA, cls.native, clock=lambda: datetime(2026, 12, 6, 2, 0, tzinfo=UTC))
        cls.server = make_server(0, cls.app)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:" + str(cls.server.server_port)

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()
        cls.tmp.cleanup()

    def get(self, path):
        try:
            response = urlopen(self.base + path, timeout=4)
        except HTTPError as error:
            response = error
        with response:
            return response.status, json.load(response), response.headers

    def test_local_verified_uses_post_date_and_account_only(self):
        status, rows, _ = self.get("/verified?from=NETKEIBA&horse_id=3&start=2026-12-04&end=2026-12-04")
        self.assertEqual((status, rows["live"], rows["count"]), (200, False, 1))
        post = rows["data"][0]
        self.assertEqual(
            (post["id"], post["articles"][0]["event_date"]), ("2128640434696327405", "2026-12-03")
        )
        _, account, _ = self.get("/verified?from=%40JS_CompanyJP")
        self.assertIn("2128380497256751293", [r["id"] for r in account["data"]])

    def test_observed_only_links_body_mentions_in_a_group(self):
        _, rows, _ = self.get("/observed?from=JS_CompanyJP&horse_id=40")
        self.assertEqual((rows["source"], rows["count"]), ("local_observed", 1))
        self.assertEqual(rows["data"][0]["horse_ids"], [40])
        for hid in (1, 6, 249, 44):
            self.assertEqual(self.get("/observed?horse_id=" + str(hid))[1]["count"], 0)
        self.assertEqual(self.get("/observed?horse_id=40&end=2026-11-06")[1]["count"], 0)

    def test_farm_shorthand_is_scoped_to_its_publisher(self):
        def query(extra):
            status, reason, _ = self.get("/search?horse_id=8" + extra)
            self.assertEqual(status, 503)
            return parse_qs(urlsplit(reason["web_search_url"]).query)["q"][0].split(" since:")[0]

        with patch.dict(os.environ, {"X_BEARER_TOKEN": ""}):
            self.assertEqual(query(""), '("アイコンテーラー" OR "Icon Tailor" OR ("アイコンT" from:nxm7e))')
            self.assertEqual(query("&from=%40NXM7E"), '("アイコンテーラー" OR "Icon Tailor" OR "アイコンT") from:NXM7E')
            self.assertEqual(query("&from=other"), '("アイコンテーラー" OR "Icon Tailor") from:other')
        self.assertEqual(self.get("/verified?" + urlencode({"horse":"アイコンT"}))[0], 404)

    def test_owner_call_names_are_not_global_search_terms(self):
        with patch.dict(os.environ, {"X_BEARER_TOKEN": ""}):
            def query(extra):
                status, error, _ = self.get("/search?horse_id=392" + extra)
                self.assertEqual(status, 503)
                return parse_qs(urlsplit(error["web_search_url"]).query)["q"][0]
            self.assertIn('("コマ太郎" from:naoyauma)', query(''))
            self.assertIn('"コマ次郎"', query('&from=naoyauma'))
            self.assertNotIn('コマ太郎', query('&from=other'))

    def test_native_farm_captions_require_matching_account_and_url(self):
        from x_observations import responses, horse_context
        self.assertTrue(horse_context('アイコンT当歳(牝、父エピファネイア)', '@NXM7E'))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'batches').mkdir()
            task = dict(i=1, kind='account', members=[], query='from:nxm7e')
            (root / 'manifest.json').write_text(json.dumps([task]))
            entries = [
                dict(account=owner, url=f'https://x.com/{path}/status/{2034941631351464385+i}',
                     text='アイコンＴ2026(牝、父エピファネイア)')
                for i, (owner, path) in enumerate([('@NXM7E','nxm7e'), ('other','other'), ('nxm7e','other')])
            ]
            batch = dict(task, search_url='https://x.com/search?q=from%3Anxm7e', status='results',
                         posts=entries, observed_at='2026-03-21T00:00:00+09:00')
            (root/'batches/1.json').write_text(json.dumps(batch))
            capture, = responses(root, {8: dict(name='アイコンテーラー')})
            self.assertEqual([item['horse_ids'] for item in capture['posts']], [[8], [], []])
            self.assertEqual(capture['aliases_by_post'], {'2034941631351464385': {'8':'アイコンT'}})
            changed, = responses(root, {8: dict(name='別の馬')})
            self.assertFalse(any(item['horse_ids'] for item in changed['posts']))

    def test_foal_photo_has_no_shoot_date_in_catalogue_or_portable_search(self):
        filters = "horse_id=8&from=nxm7e&start=2026-12-17&end=2026-12-17"
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            export_snapshot(self.app, path)
            for app in (self.app, Search(path, path)):
                posts = app.request("/verified", filters)["data"]
                post, = [p for p in posts if p["id"] == "2133494713139483065"]
                article, = post["articles"]
                self.assertEqual((article["date_kind"], article["published_at"]), ("publication", "2026-12-17"))
                self.assertIsNone(article["event_date"])
                self.assertIsNone(article["event_period"])
                self.assertTrue(any(url.startswith("https://www.studbook.jp/") for url in article["supporting_sources"]))

    def test_portable_snapshot_excludes_source_text_and_works_without_raw_capture(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            counts = export_snapshot(self.app, out)
            self.assertEqual((counts["horses"], counts["observed"]), (len(self.app.horses), 1))
            self.assertNotIn("シュガークン 2027", (out / "observations.json").read_text())
            self.assertFalse(any("Authorization" in f.read_text() for f in out.glob("*.json")))
            app = Search(out, out)
            self.assertTrue(app.request("/health", "")["portable_snapshot"])
            self.assertEqual(
                app.request("/observed", "horse_id=40")["data"][0]["author_handle"], "JS_CompanyJP"
            )
            self.assertGreater(app.request("/verified", "from=JS_CompanyJP")["count"], 0)

    def test_combined_history_and_recent_native_keep_independent_query_provenance(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            import shutil

            shutil.copytree(self.native, folder / "native")
            historical = folder / "native-history"
            (historical / "batches").mkdir(parents=True)
            q = dict(
                i=2,
                kind="targeted",
                members=[[1, "タイトルホルダー"], [591, "ケルボヌール"]],
                query='"タイトルホルダー" from:umanowa since:2025-09-20 until:2025-09-22',
                start_jst="2025-09-21",
                end_jst="2025-09-21",
            )
            (historical / "manifest.json").write_text(json.dumps([q]))
            post = dict(
                url="https://x.com/umanowa/status/1969686087754006558",
                account="umanowa",
                text="タイトルホルダー が札幌競馬場に来場",
            )
            outside = dict(post, url="https://x.com/JS_CompanyJP/status/2128380497256751293")
            saved = dict(
                q,
                observed_at="2026-12-06T04:30:00+09:00",
                status="results",
                search_url="https://x.com/search?q=history",
                posts=[post, outside],
            )
            alias_url = "https://x.com/example_horse/status/1969686087754006559"
            alias_post = dict(url=alias_url, account="example_horse", text="馬術 ポケットロケット の記録")
            saved["posts"].append(alias_post)
            projection = dict(
                saved,
                matching_rendered_posts={alias_url: [591]},
                alias_rendered_posts={alias_url: {"591": "ポケットロケット"}},
            )
            (historical / "query-observations.json").write_text(json.dumps([projection]))
            (historical / "batches/002.json").write_text(json.dumps(saved))
            app = Search(DATA, folder)
            for search in (app, Search(DATA, [folder / "native", historical])):
                result = search.request(
                    "/observed", "horse_id=1&from=umanowa&start=2025-09-21&end=2025-09-21"
                )
                self.assertEqual((result["count"], result["saved_native_queries"]), (1, 2))
                origin = result["data"][0]["queries"][0]
                self.assertEqual(
                    (origin["collection"], origin["batch_index"], origin["end_jst"]),
                    ("native-history", 2, "2025-09-21"),
                )
                self.assertEqual(search.request("/observed", "horse_id=1&start=2026-11-07")["count"], 0)
                self.assertEqual(search.request("/observed", "horse_id=40&start=2026-11-07")["count"], 1)
            dest = folder / "portable"
            export_snapshot(app, dest)
            restored = Search(dest, dest)
            for search in (restored, app):
                (item,) = search.request("/observed", "horse_id=591")["data"]
                self.assertEqual(
                    item["queries"][0]["unverified_alias_candidates"], {"591": "ポケットロケット"}
                )
                self.assertEqual(search.request("/verified", "from=example_horse")["count"], 0)
            self.assertEqual(
                restored.request("/observed", "from=umanowa"), app.request("/observed", "from=umanowa")
            )

    def test_missing_native_data_reports_the_snapshot_requirement(self):
        with tempfile.TemporaryDirectory() as folder:
            result = Search(DATA, Path(folder)).request("/observed", "horse=Sugar+Kun")
            self.assertFalse(result["snapshot_available"])
            self.assertEqual(result["saved_native_queries"], 0)
            self.assertIn("--native", result["message"])

    def test_token_missing_and_validation(self):
        with patch.dict(os.environ, {"X_BEARER_TOKEN": ""}):
            self.assertEqual(self.get("/health")[1]["token_configured"], False)
            status, row, _ = self.get("/search?horse_id=40&start=2026-11-07&end=2026-12-06")
            self.assertEqual((status, row["code"], row["endpoint"]), (503, "x_token_not_configured", "all"))
        for path in (
            "/search",
            "/search?from=test%20OR%20secret",
            "/search?from=a&from=b",
            "/search?from=a&start=garbage",
            "/search?from=a&next_token=%3Bbad",
            "/search?horse_id=1&max_results=9",
            "/search?horse_id=2&start=2026-01-01&endpoint=recent",
            "/search?from=b&end=2099-01-01",
        ):
            with self.subTest(path=path):
                self.assertEqual(self.get(path)[0], 400)
        self.assertEqual(self.get("/search?horse_id=999999")[0], 404)

    def test_live_full_archive_and_pagination_freeze_window(self):
        calls = []

        def success(url, token):
            self.assertEqual(token, "stub-ephemeral")
            calls.append(url)
            return (
                {"data": [{"id": "123"}], "meta": {"result_count": 1, "next_token": "V2P2"}}
                if len(calls) == 1
                else {"meta": {"result_count": 0}}
            )

        with patch.dict(os.environ, {"X_BEARER_TOKEN": "stub-ephemeral"}), patch.object(
            self.app, "fetch", success
        ):
            status, first, _ = self.get(
                "/search?horse_id=40&from=JS_CompanyJP&start=2026-11-07&end=2026-12-06"
            )
            self.assertEqual((status, first["source"], first["endpoint"]), (200, "x_api", "all"))
            self.assertNotIn("stub-ephemeral", json.dumps(first))
            self.assertNotIn("stub-ephemeral", calls[0])
            self.assertEqual(urlsplit(calls[0]).hostname, "api.x.com")
            first_args = parse_qs(urlsplit(calls[0]).query)
            self.assertEqual(first_args["query"], ['("シュガークン" OR "Sugar Kun") from:JS_CompanyJP'])
            self.assertEqual(first_args["start_time"], ["2026-11-06T15:00:00Z"])
            self.assertEqual(first_args["end_time"], ["2026-12-06T01:59:30Z"])
            self.assertIsNone(self.get(first["next_url"])[1]["next_url"])
            self.assertEqual(parse_qs(urlsplit(calls[1]).query), dict(first_args, next_token=["V2P2"]))
            _, recent, _ = self.get("/search?from=JS_CompanyJP&start=2026-12-05")
            self.assertEqual(recent["endpoint"], "recent")
            _, old_day, _ = self.get("/search?from=JS_CompanyJP&start=2025-06-01&end=2025-06-01")
            self.assertEqual(old_day["endpoint"], "all")

    def test_japanese_and_english_horse_names_at_each_route(self):
        for name in ("シュガークン", "ｼｭｶﾞｰｸﾝ", "ｓＵＧＡＲ　Ｋｕｎ", "  sugar   Kun  "):
            for route in ("/observed", "/verified"):
                with self.subTest(name=name, route=route):
                    code, data, _ = self.get(route + "?" + urlencode({"horse": name, "horse_id": 40}))
                    self.assertEqual(code, 200)
                    self.assertGreater(data["count"], 0)
        with patch.dict(os.environ, {"X_BEARER_TOKEN": ""}):
            code, error, _ = self.get(
                "/search?"
                + urlencode(
                    {"horse": "Sugar Kun", "from": "JS_CompanyJP", "start": "2026-11-07", "end": "2026-12-06"}
                )
            )
            self.assertEqual((code, error["endpoint"]), (503, "all"))
            for route, link in error["local_queries"].items():
                params = parse_qs(urlsplit(link).query)
                self.assertEqual(urlsplit(link).path, "/" + route)
                self.assertEqual(
                    (params["horse"], params["horse_id"], params["from"]),
                    (["Sugar Kun"], ["40"], ["JS_CompanyJP"]),
                )
                self.assertEqual(self.get(link)[0], 200)

    def test_horse_name_unknown_conflict_ambiguity_and_clickable_examples(self):
        self.assertEqual(self.get("/verified?horse=unknown")[0], 404)
        code, err, _ = self.get("/verified?horse=Sugar+Kun&horse_id=1")
        self.assertEqual((code, err["code"]), (409, "horse_conflict"))
        with patch.dict(self.app.names, {"double": {"1", "40"}}):
            code, err, _ = self.get("/observed?horse=Double")
            self.assertEqual((code, err["code"]), (409, "ambiguous_horse"))
            self.assertEqual([h["id"] for h in err["candidates"]], [1, 40])
        with urlopen(Request(self.base + "/", headers={"Accept": "text/html"}), timeout=4) as response:
            self.assertIn("text/html", response.headers["Content-Type"])
            page = response.read().decode()
            self.assertIn('href="/observed?horse=Sugar+Kun"', page)
            self.assertIn("シュガークン · Arrow Stud", page)

    def test_missing_token_offers_clickable_official_web_query_covering_exact_bounds(self):
        path = "/search?horse=Sugar+Kun&from=JS_CompanyJP&start=2026-11-07&end=2026-12-05"
        with patch.dict(os.environ, {"X_BEARER_TOKEN": ""}):
            status, reason, _ = self.get(path)
            self.assertEqual(status, 503)
            link = urlsplit(reason["web_search_url"])
            self.assertEqual((link.scheme, link.hostname, link.path), ("https", "x.com", "/search"))
            self.assertEqual(
                parse_qs(link.query),
                {
                    "q": [
                        '("シュガークン" OR "Sugar Kun") from:JS_CompanyJP since:2026-11-06 until:2026-12-06'
                    ],
                    "f": ["live"],
                },
            )
            self.assertEqual(
                (reason["start_time"], reason["end_time"]), ("2026-11-06T15:00:00Z", "2026-12-05T15:00:00Z")
            )
            with self.assertRaises(HTTPError) as raised:
                urlopen(Request(self.base + path, headers={"Accept": "text/html"}), timeout=4)
            with raised.exception as response:
                self.assertEqual(response.status, 503)
                page = response.read().decode()
                self.assertIn('href="https://x.com/search?', page)
                self.assertIn('href="/observed?', page)
                self.assertIn("X 网页按整日检索", page)

    def test_upstream_access_and_rate_errors_survive_http_without_fallback(self):
        for upstream, status, code in [
            (401, 403, "x_token_rejected"),
            (403, 403, "x_access_denied"),
            (429, 429, "x_rate_limited"),
            (402, 402, "x_payment_required"),
            (503, 502, "x_upstream_error"),
        ]:
            with self.subTest(upstream=upstream):
                headers = Message()
                headers["Retry-After"] = "73"
                exc = HTTPError(
                    "https://api.x.com/", upstream, "error", headers, io.BytesIO(b"sensitive diagnostic")
                )
                with patch.dict(os.environ, {"X_BEARER_TOKEN": "stub-ephemeral"}), patch.object(
                    api, "build_opener"
                ) as fetch:
                    fetch.return_value.open.side_effect = exc
                    actual, row, result_headers = self.get("/search?horse_id=40")
                    self.assertEqual((actual, row["code"]), (status, code))
                    self.assertNotIn("sensitive diagnostic", json.dumps(row))
                    self.assertEqual(fetch.return_value.open.call_count, 1)
                    if upstream == 429:
                        self.assertEqual(result_headers["Retry-After"], "73")


if __name__ == "__main__":
    unittest.main(verbosity=2)
