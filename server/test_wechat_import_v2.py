import io
import json
import tempfile
import threading
import unittest
import urllib.error
import zipfile
from pathlib import Path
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


class DraftImportTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.jobs = v2.DraftJobs(self.directory / "jobs.sqlite")
        self.upload = Mock(return_value=IMAGE_URL)
        self.submit = Mock(return_value="wechat-draft")

    def execute(self, parts=None):
        return v2.execute(parts if parts is not None else fixture(), self.jobs, self.upload, self.submit, app.WeChatError)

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


if __name__ == "__main__":
    unittest.main()
