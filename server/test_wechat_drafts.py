import json
import hashlib
import time
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import configure_secret
import configure_workbench_password
import wechat_drafts as app


class DraftBridgeTests(unittest.TestCase):
    def test_web_setup_and_login(self):
        with tempfile.TemporaryDirectory() as folder:
            state_file = Path(folder) / "auth.json"
            code = "test-one-time-code"
            state_file.write_text(json.dumps({"setup_code_hash": hashlib.sha256(code.encode()).hexdigest(), "setup_expires": time.time() + 300}))
            server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            with patch.object(app, "AUTH_FILE", state_file):
                try:
                    base = "http://127.0.0.1:%s" % server.server_port
                    headers = {"Origin": app.PUBLIC_ORIGIN, "Content-Type": "application/json"}
                    request = urllib.request.Request(base + "/setup", data=json.dumps({"code": code, "password": "12345"}).encode(), headers=headers, method="POST")
                    with urllib.request.urlopen(request) as response:
                        self.assertEqual(response.status, 200)
                    request = urllib.request.Request(base + "/login", data=json.dumps({"password": "12345"}).encode(), headers=headers, method="POST")
                    with urllib.request.urlopen(request) as response:
                        self.assertEqual(response.status, 200)
                        cookie = response.headers["Set-Cookie"].split(";", 1)[0]
                    self.assertTrue(app.admin_authorized(cookie))
                    self.assertFalse(app.admin_authorized("geoflow-session=old"))
                finally:
                    server.shutdown()
                    server.server_close()

    def test_workbench_password_and_session(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "wechat.env"
            path.write_text("WECHAT_APP_ID=wx123\nWECHAT_AUTH_URL=old\n", encoding="utf-8")
            configure_workbench_password.update_password(path, "private-test-pass")
            values = dict(line.split("=", 1) for line in path.read_text().splitlines() if "=" in line)
            password_hash = values["WORKBENCH_PASSWORD_HASH"].strip("'")
            with patch.object(app, "AUTH_FILE", Path(folder) / "auth.json"), patch.object(app, "PASSWORD_HASH", password_hash), patch.object(app, "SESSION_KEY", values["WORKBENCH_SESSION_KEY"]):
                self.assertTrue(app.password_matches("private-test-pass"))
                self.assertFalse(app.password_matches("wrong-password"))
                self.assertTrue(app.admin_authorized("gongzuotai-session=" + app.new_session()))
                self.assertFalse(app.admin_authorized("geoflow-session=old"))
            self.assertNotIn("WECHAT_AUTH_URL", values)

    def test_secret_helper_replaces_only_secret(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "wechat.env"
            path.write_text("WECHAT_APP_ID=wx123\nWECHAT_APP_SECRET=\nWECHAT_THUMB_MEDIA_ID=cover\n", encoding="utf-8")
            configure_secret.replace_secret(path, "a" * 32)
            self.assertEqual(path.read_text(encoding="utf-8"), "WECHAT_APP_ID=wx123\nWECHAT_APP_SECRET=" + "a" * 32 + "\nWECHAT_THUMB_MEDIA_ID=cover\n")
            with self.assertRaises(ValueError):
                configure_secret.replace_secret(path, "invalid")

    def test_generated_markup_is_accepted_and_scripts_are_rejected(self):
        title, markup = app.validate_article({
            "title": "测试标题",
            "content": '<section style="max-width:100%;margin:0"><p style="font-size:16px">测试<strong>加粗</strong><br/></p></section>',
        })
        self.assertEqual(title, "测试标题")
        self.assertIn("<strong>加粗</strong>", markup)
        legacy_list = '<section><ul style="margin:0;padding-left:20px;font-size:16px;"><li>项目</li></ul></section>'
        self.assertEqual(app.validate_article({"title": "旧版列表", "content": legacy_list})[1], legacy_list)
        for content in ("<script>alert(1)</script>", '<p onclick="alert(1)">正文</p>', '<p style="background:url(evil)">正文</p>'):
            with self.subTest(content=content), self.assertRaises(ValueError):
                app.validate_article({"title": "测试标题", "content": content})

    def test_draft_request_requires_origin_and_admin_session(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = "http://127.0.0.1:%s/draft" % server.server_port
        body = json.dumps({"title": "测试", "content": "<p>正文</p>"}).encode()
        try:
            for headers, expected in (({}, 403), ({"Origin": app.PUBLIC_ORIGIN}, 401)):
                request = urllib.request.Request(url, data=body, headers=headers, method="POST")
                with self.assertRaises(urllib.error.HTTPError) as raised:
                    urllib.request.urlopen(request, timeout=3)
                self.assertEqual(raised.exception.code, expected)
        finally:
            server.shutdown()
            server.server_close()

    def test_wechat_token_and_draft_payload(self):
        calls = []

        def fake_json(path, token=None, payload=None):
            calls.append((path, token, payload))
            if path.endswith("/token"):
                return {"access_token": "test-token", "expires_in": 7200}
            return {"media_id": "draft-id"}

        with patch.object(app, "wechat_json", side_effect=fake_json), patch.object(app, "THUMB_MEDIA_ID", "cover-id"):
            app._token = ""
            self.assertEqual(app.add_draft("测试", "<p>正文</p>"), "draft-id")
        self.assertEqual(calls[1][2]["articles"][0]["thumb_media_id"], "cover-id")
        self.assertEqual(calls[1][1], "test-token")

    def test_authorized_post_returns_draft_id(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = "http://127.0.0.1:%s/draft" % server.server_port
        body = json.dumps({"title": "测试标题", "content": "<section><p>正文</p></section>"}).encode()
        request = urllib.request.Request(url, data=body, headers={"Origin": app.PUBLIC_ORIGIN}, method="POST")
        try:
            with patch.object(app, "admin_authorized", return_value=True), patch.object(app, "configured", return_value=True), patch.object(app, "add_draft", return_value="new-draft-id") as add:
                with urllib.request.urlopen(request, timeout=3) as response:
                    self.assertEqual(response.status, 200)
                    self.assertEqual(json.load(response)["media_id"], "new-draft-id")
                add.assert_called_once_with("测试标题", "<section><p>正文</p></section>")
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
