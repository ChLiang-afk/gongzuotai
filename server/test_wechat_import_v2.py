import io
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from http.server import ThreadingHTTPServer
from unittest.mock import Mock, patch

from PIL import Image

import wechat_drafts as app
import wechat_import_v2 as v2

TITLE = "光大银行长春分行被罚326.7万元，银行查询个人征信有哪些红线？"
BODY = f"""<!doctype html><html><head><title>{TITLE}</title></head><body>
<h1>{TITLE}</h1><p><strong data-role="key">326.7万元</strong>，<strong>核心观点</strong></p>
<h2>1、第一条</h2><section data-role="knowledge"><p>知识框</p></section>
<p>{{{{image:chart}}}}</p><h2>第二条</h2><p>第二段。</p></body></html>"""
IMAGE_URL = "http://mmbiz.qpic.cn/mmbiz_png/fake/0?wx_fmt=png"


def fixture(source=BODY):
    buffer = io.BytesIO()
    Image.new("RGB", (16, 16), "#163C65").save(buffer, "PNG")
    manifest = {"title": TITLE, "template": "2.1", "idempotency_key": "test-article-001",
                "images": [{"id": "chart", "file": "images/chart.png", "caption": "配文 <校验>", "description": "说明"}]}
    return {"manifest.json": json.dumps(manifest, ensure_ascii=False).encode(),
            "article.html": source.encode(), "images/chart.png": buffer.getvalue()}


def cover_fixture(size=(1792, 763), color="#163C65", suffix="png"):
    parts = fixture()
    metadata = json.loads(parts["manifest.json"])
    metadata.update(template="2.2", cover={"file": "cover." + suffix})
    parts["manifest.json"] = json.dumps(metadata, ensure_ascii=False).encode()
    buffer = io.BytesIO()
    Image.new("RGB", size, color).save(buffer, "PNG" if suffix == "png" else "JPEG")
    parts["cover." + suffix] = buffer.getvalue()
    return parts


def zip_bytes(parts):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in parts.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def multipart(parts):
    boundary = "workbench-test-boundary"
    data = b"".join(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode() +
                    content + b"\r\n" for name, content in parts.items()) + f"--{boundary}--\r\n".encode()
    return data, f"multipart/form-data; boundary={boundary}"


class DraftImportTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.jobs = v2.DraftJobs(self.directory / "jobs.sqlite")
        self.upload = Mock(return_value=IMAGE_URL)
        self.submit = Mock(return_value="wechat-draft")
        self.upload_cover = Mock(return_value="permanent-cover")

    def execute(self, parts=None):
        return v2.execute(parts if parts is not None else fixture(), self.jobs, self.upload, self.submit,
                          app.WeChatError, upload_cover=self.upload_cover)

    def test_template_zip_and_duplicate(self):
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            for name, data in fixture().items():
                archive.writestr(name, data)
        result = self.execute(v2.package_files(buffer.getvalue()))
        self.assertEqual(result["media_id"], "wechat-draft")
        title, content = self.submit.call_args.args
        self.assertEqual(title, TITLE)
        self.assertNotIn(TITLE, content)
        for signature in ('font-size:17px;color:#333333;line-height:1.5;', "margin:0 0 15px 0",
                          "#163C65", "#A72A2A", "#000000", "#F0F4F8", "1、第一条", "2、第二条",
                          IMAGE_URL.replace("http:", "https:"), "配文 &lt;校验&gt;", "text-align:center"):
            self.assertIn(signature, content)
        self.assertTrue(self.execute()["duplicate"])
        self.upload.assert_called_once()
        self.submit.assert_called_once()
        with self.assertRaisesRegex(v2.ImportErrorV2, "不同的内容"):
            self.execute(fixture(BODY.replace("第二段。", "新正文。")))

    def test_image_failure_keeps_draft_empty_and_can_retry(self):
        self.upload.side_effect = app.WeChatError(48001, "denied")
        with self.assertRaises(v2.ImportErrorV2) as failure:
            self.execute()
        self.assertEqual(failure.exception.payload["image_id"], "chart")
        self.assertEqual(failure.exception.payload["wechat_code"], 48001)
        self.submit.assert_not_called()
        self.upload.side_effect = None
        self.assertEqual(self.execute()["status"], "saved")

    def test_unknown_draft_result_does_not_retry_creation(self):
        self.submit.side_effect = urllib.error.HTTPError("https://api.weixin.qq.com/", 502, "gateway failure", None, None)
        for _ in range(2):
            with self.assertRaises(v2.ImportErrorV2) as failure:
                self.execute()
            self.assertEqual(failure.exception.payload["error"], "result_unknown")
        self.submit.assert_called_once()

    def test_concurrent_request_cannot_duplicate(self):
        entered, finish = threading.Event(), threading.Event()
        def blocked_upload(_image):
            entered.set()
            if not finish.wait(5):
                raise TimeoutError
            return IMAGE_URL
        self.upload.side_effect = blocked_upload
        result = []
        worker = threading.Thread(target=lambda: result.append(self.execute()), daemon=True)
        worker.start()
        try:
            self.assertTrue(entered.wait(5))
            with self.assertRaises(v2.ImportErrorV2) as failure:
                self.execute()
            self.assertEqual(failure.exception.payload["error"], "import_in_progress")
        finally:
            finish.set()
            worker.join(5)
        self.assertEqual(result[0]["media_id"], "wechat-draft")
        self.submit.assert_called_once()

    def test_invalid_html_image_and_zip_rejected_before_upload(self):
        broken_image = fixture()
        broken_image["images/chart.png"] = b"not a picture"
        cases = (broken_image, fixture(BODY.replace("{{image:chart}}", "{{image:missing}}")),
                 fixture(BODY.replace("<h2>", '<h2 onclick="alert(1)">')),
                 fixture(BODY.replace("<h2>", '<img src="https://example.com/a.png"><h2>')))
        for parts in cases:
            with self.subTest(), self.assertRaises(v2.ImportErrorV2):
                self.execute(parts)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("../article.html", "text")
        with self.assertRaises(v2.ImportErrorV2):
            v2.package_files(buffer.getvalue())
        self.upload.assert_not_called()
        self.submit.assert_not_called()

    def test_multipart_and_independent_tokens(self):
        parts = fixture()
        boundary = "workbench-test-boundary"
        body = b"".join(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode() +
                        data + b"\r\n" for name, data in parts.items()) + f"--{boundary}--\r\n".encode()
        self.assertEqual(v2.read_parts(f"multipart/form-data; boundary={boundary}", body), parts)
        with patch.object(app, "AUTH_FILE", self.directory / "auth.json"):
            old = "Bearer " + app.rotate_gpt_token()
            new = "Bearer " + app.rotate_gpt_token(2)
            self.assertTrue(app.gpt_token_matches(old))
            self.assertTrue(app.gpt_token_matches(new, 2))
            self.assertFalse(app.gpt_token_matches(old, 2))
            self.assertFalse(app.gpt_token_matches(new))

    def test_custom_cover_zip_keeps_format_and_same_id_cannot_replace_cover(self):
        parts = cover_fixture()
        result = self.execute(v2.package_files(zip_bytes(parts)))
        self.assertEqual(result["cover_source"], "custom")
        title, content = self.submit.call_args.args
        self.assertEqual(title, TITLE)
        self.assertNotIn(TITLE, content)
        for token in ("17px", "#a72a2a", "#163c65", "#f0f4f8", IMAGE_URL[7:], "配文 &lt;校验&gt;"):
            self.assertIn(token, content.lower())
        options = self.submit.call_args.kwargs
        self.assertEqual(options["cover_id"], "permanent-cover")
        cover = options["cover"]
        self.assertEqual(cover.data, parts["cover.png"])
        self.assertEqual(cover.crop(1), "0.287109_0_0.712891_1")
        self.assertTrue(cover.preview().startswith("data:image/jpeg;base64,"))
        self.assertTrue(self.execute(cover_fixture())["duplicate"])
        with self.assertRaisesRegex(v2.ImportErrorV2, "不同的内容"):
            self.execute(cover_fixture(color="#A72A2A"))
        self.upload_cover.assert_called_once()
        self.submit.assert_called_once()

    def test_old_record_fingerprint_is_unchanged_and_no_cover_uses_preset(self):
        parts = fixture()
        old = v2.prepare(dict(parts))
        original = [old.title, v2.Renderer(old.images, {}).article(old.blocks),
                    [(name, v2.hashlib.sha256(item.data).hexdigest()) for name, item in old.images.items()]]
        expected = v2.hashlib.sha256(json.dumps(original, ensure_ascii=False).encode()).hexdigest()
        self.assertEqual(old.digest, expected)
        run_id, _ = self.jobs.reserve(old.key, expected)
        self.jobs.set_state(old.key, run_id, "saved", "preexisting-v21-draft")
        self.assertEqual(self.execute(fixture())["media_id"], "preexisting-v21-draft")
        meta = json.loads(parts["manifest.json"])
        meta.update(template="2.2", idempotency_key="new-v22-preset")
        parts["manifest.json"] = json.dumps(meta).encode()
        result = self.execute(parts)
        self.assertEqual(result["cover_source"], "preset")
        self.assertEqual(self.submit.call_args.kwargs, {})
        self.upload_cover.assert_not_called()

    def test_missing_or_invalid_cover_never_uploads_or_submits(self):
        missing = cover_fixture()
        missing.pop("cover.png")
        wrong_type = cover_fixture()
        wrong_type["cover.png"] = cover_fixture(suffix="jpg")["cover.jpg"]
        for parts in (missing, wrong_type, cover_fixture(size=(900, 900))):
            with self.subTest(), self.assertRaises(v2.ImportErrorV2) as failure:
                self.execute(parts)
            self.assertEqual(failure.exception.payload["stage"], "cover_validation")
        self.upload.assert_not_called()
        self.upload_cover.assert_not_called()
        self.submit.assert_not_called()

    def test_cover_upload_failure_never_creates_draft_then_safe_retry(self):
        self.upload_cover.side_effect = app.WeChatError(48001, "denied")
        with self.assertRaises(v2.ImportErrorV2) as failure:
            self.execute(cover_fixture(suffix="jpg"))
        self.assertEqual(failure.exception.payload["error"], "cover_upload_failed")
        self.assertEqual(failure.exception.payload["wechat_code"], 48001)
        self.submit.assert_not_called()
        self.upload_cover.side_effect = None
        self.assertEqual(self.execute(cover_fixture(suffix="jpg"))["cover_source"], "custom")
        self.submit.assert_called_once()

    def test_wechat_cover_payload_uses_permanent_id_and_both_crops(self):
        cover = v2.prepare(cover_fixture()).cover
        with patch.object(app, "THUMB_MEDIA_ID", "preset"), patch.object(app, "access_token", return_value="mock"), \
             patch.object(app, "wechat_json", return_value={"media_id": "draft"}) as wechat:
            app.add_draft("test", "<p>body</p>")
            article = wechat.call_args.args[2]["articles"][0]
            self.assertEqual(article["thumb_media_id"], "preset")
            self.assertNotIn("pic_crop_1_1", article)
            app.add_draft("test", "<p>body</p>", cover_id="cover", cover=cover)
            article = wechat.call_args.args[2]["articles"][0]
            self.assertEqual(wechat.call_args.args[0], "/cgi-bin/draft/add")
            self.assertEqual(article["thumb_media_id"], "cover")
            for field, target in (("pic_crop_235_1", 2.35), ("pic_crop_1_1", 1)):
                x1, y1, x2, y2 = map(float, article[field].split("_"))
                self.assertAlmostEqual(cover.width * (x2 - x1) / (cover.height * (y2 - y1)), target, places=4)
        with patch.object(app, "upload_image_to_wechat", return_value={"media_id": "new-cover"}) as upload:
            self.assertEqual(app.upload_draft_cover(cover), "new-cover")
            upload.assert_called_once_with(cover, "/cgi-bin/material/add_material", "cover", {"type": "image"})

    def test_authenticated_http_preview_commit_and_rest_replay(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        origin = {"Origin": app.PUBLIC_ORIGIN}
        session_a = dict(origin, Cookie="gongzuotai-session=A")
        session_b = dict(origin, Cookie="gongzuotai-session=B")
        state_file = self.directory / "auth.json"
        package = cover_fixture()

        def post(path, body, content_type, headers):
            request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/gpt/v2/{path}", data=body,
                                             headers={"Content-Type": content_type, **headers}, method="POST")
            try:
                with urllib.request.urlopen(request, timeout=5) as response:
                    return response.status, json.load(response)
            except urllib.error.HTTPError as error:
                return error.code, json.load(error)

        with patch.object(app, "AUTH_FILE", state_file), patch.object(app, "configured", return_value=True), \
             patch.object(app, "admin_authorized", side_effect=lambda cookie: cookie in {session_a["Cookie"], session_b["Cookie"]}), \
             patch.object(app, "upload_article_image", self.upload), patch.object(app, "upload_draft_cover", self.upload_cover), \
             patch.object(app, "add_draft", self.submit):
            body, mime = multipart({"package": zip_bytes(package)})
            self.assertEqual(post("import/preview", body, mime, origin)[0], 401)
            code, preview = post("import/preview", body, mime, session_a)
            self.assertEqual(code, 200)
            self.assertEqual((preview["title"], preview["template"], preview["images"]), (TITLE, "2.2", 1))
            self.assertEqual(preview["cover"]["width"], 1792)
            self.submit.assert_not_called()
            confirmation = json.dumps({"preview_id": preview["preview_id"]}).encode()
            self.assertEqual(post("import/commit", confirmation, "application/json", session_b)[0], 404)
            code, saved = post("import/commit", confirmation, "application/json", session_a)
            self.assertEqual((code, saved["duplicate"], saved["cover_source"]), (200, False, "custom"))
            api_body, api_type = multipart(package)
            old = "Bearer " + app.rotate_gpt_token()
            # Authentication rejects the request before reading a file body.
            self.assertEqual(post("drafts", b"", api_type, {"Authorization": old})[0], 401)
            new = "Bearer " + app.rotate_gpt_token(2)
            code, replay = post("drafts", api_body, api_type, {"Authorization": new})
            self.assertEqual((code, replay["duplicate"], replay["media_id"]), (200, True, saved["media_id"]))
            self.submit.assert_called_once()

    def test_secondary_account_config_verifies_permission_and_keeps_credentials_private(self):
        state_file = self.directory / "auth.json"
        setting = {"name":"测试公众号 B", "appid":"wx000000000000000b", "secret":"B" * 32}
        with patch.object(app, "AUTH_FILE", state_file), patch.object(app, "APP_ID", "wx000000000000000a"), \
             patch.object(app, "extra_access_token", return_value="secondary-test-token"), \
             patch.object(app, "wechat_json", return_value={"total_count": 0}) as verify:
            result = app.save_extra_account("b", setting)
            self.assertEqual(result.appid, setting["appid"])
            self.assertNotIn(setting["secret"], repr(result))
            verify.assert_called_once_with("/cgi-bin/draft/count", "secondary-test-token")
            self.assertEqual(app.extra_account("b"), result)
            self.assertIsNone(app.extra_account("c"))
            with self.assertRaises(v2.ImportErrorV2):
                app.save_extra_account("c", setting)

    def test_extra_account_uses_only_its_credentials_and_cover(self):
        b = app.OfficialAccount("b", "B", "wx000000000000000b", "B" * 32, "cover-b")
        c = app.OfficialAccount("c", "C", "wx000000000000000c", "C" * 32, "cover-c")
        def answer(path, token=None, payload=None):
            if path == "/cgi-bin/stable_token":
                return {"access_token": payload["appid"][-1] + "-token", "expires_in": 7200}
            return {"media_id":"new-draft"}
        with patch.object(app, "_extra_tokens", {}), patch.object(app, "wechat_json", side_effect=answer) as wechat:
            app.add_draft("title","<p>body</p>", account=b)
            app.add_draft("title","<p>body</p>", account=c)
            app.add_draft("title","<p>body</p>", account=b)
            self.assertEqual(wechat.call_args_list[0].kwargs["payload"]["appid"], b.appid)
            self.assertEqual(wechat.call_args_list[2].kwargs["payload"]["appid"], c.appid)
            for call, designated in zip([wechat.call_args_list[i] for i in (1,3,4)], (b,c,b)):
                self.assertEqual(call.args[1], designated.slot + "-token")
                self.assertEqual(call.args[2]["articles"][0]["thumb_media_id"], designated.cover_id)

    def test_http_account_selection_separates_previews_and_duplicate_keys(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        state_file = self.directory / "auth.json"
        b = app.OfficialAccount("b", "B", "wx000000000000000b", "B" * 32, "cover-b")
        c = app.OfficialAccount("c", "C", "wx000000000000000c", "C" * 32, "")
        mixed = {"Origin": app.PUBLIC_ORIGIN, "Cookie": "gongzuotai-session=A"}

        def send(route, data=None, mime="application/json", headers=mixed):
            url = f"http://127.0.0.1:{server.server_port}/gpt/v2/{route}"
            request = urllib.request.Request(url, data=data, headers={"Content-Type": mime, **headers})
            try:
                with urllib.request.urlopen(request, timeout=5) as response:
                    return response.status, json.load(response)
            except urllib.error.HTTPError as error:
                return error.code, json.load(error)

        def click_preview(slot, data):
            body, mime = multipart({"package": zip_bytes(data)})
            code, answer = send(f"accounts/{slot}/import/preview", body, mime)
            return code, answer

        with patch.object(app, "AUTH_FILE", state_file), patch.object(app, "configured", return_value=True), \
             patch.object(app, "admin_authorized", side_effect=lambda cookie: cookie == mixed["Cookie"]), \
             patch.object(app, "upload_article_image", self.upload), patch.object(app, "upload_draft_cover", self.upload_cover), \
             patch.object(app, "add_draft", self.submit):
            self.assertEqual(send("accounts", headers={})[0], 401)
            self.assertEqual(send("accounts/b/import/preview", b"")[0], 503)
            app.accounts_file().write_text(json.dumps({
                account.slot: {key: getattr(account,key) for key in ("name", "appid", "secret", "cover_id")}
                for account in (b, c)
            }))
            code, accounts = send("accounts")
            self.assertEqual(code, 200)
            self.assertNotIn("secret", json.dumps(accounts))
            self.assertEqual(click_preview("c", fixture())[0], 400)
            code, b_info = click_preview("b", cover_fixture())
            self.assertEqual(code, 200)
            confirmation = json.dumps({"preview_id": b_info["preview_id"]}).encode()
            self.assertEqual(send("accounts/c/import/commit", confirmation)[0], 404)
            self.assertEqual(send("import/commit", confirmation)[0], 404)
            self.assertFalse(send("accounts/b/import/commit", confirmation)[1]["duplicate"])
            self.assertTrue(send("accounts/b/import/commit", confirmation)[1]["duplicate"])
            code, c_info = click_preview("c", cover_fixture())
            self.assertEqual(code, 200)
            self.assertFalse(send("accounts/c/import/commit", json.dumps({"preview_id": c_info["preview_id"]}).encode())[1]["duplicate"])
            self.assertEqual([call.kwargs["account"].slot for call in self.submit.call_args_list], ["b", "c"])
            self.assertEqual([call.kwargs["account"].slot for call in self.upload_cover.call_args_list], ["b", "c"])


if __name__ == "__main__":
    unittest.main()
