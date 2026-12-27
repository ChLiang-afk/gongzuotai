#!/usr/bin/env python3
"""Admin-only bridge from the static workbench to WeChat Official Account drafts."""

import html
import base64
from dataclasses import dataclass, field
from functools import partial
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import wechat_import_v2 as v2


HOST = "127.0.0.1"
PORT = int(os.getenv("WECHAT_DRAFT_PORT", "18801"))
PUBLIC_ORIGIN = os.getenv("WECHAT_PUBLIC_ORIGIN", "https://jjhbsai.com").rstrip("/")
PASSWORD_HASH = os.getenv("WORKBENCH_PASSWORD_HASH", "")
SESSION_KEY = os.getenv("WORKBENCH_SESSION_KEY", "")
AUTH_FILE = Path(os.getenv("WORKBENCH_AUTH_FILE", "/var/lib/gongzuotai/auth.json"))
APP_ID = os.getenv("WECHAT_APP_ID", "")
APP_SECRET = os.getenv("WECHAT_APP_SECRET", "")
THUMB_MEDIA_ID = os.getenv("WECHAT_THUMB_MEDIA_ID", "")
WECHAT_API = "https://api.weixin.qq.com"
MAX_REQUEST = 120_000

_token = ""
_token_until = 0.0
_token_lock = threading.Lock()
_login_lock = threading.Lock()
_editor_lock = threading.Lock()
_login_failures = {}
_gpt_token_lock = threading.Lock()
_v2_slots = threading.BoundedSemaphore(2)
_accounts_lock = threading.Lock()
_extra_token_lock = threading.Lock()
_extra_tokens = {}
ACCOUNT_NAMES = {"a": "居间好帮手", "b": "公众号 B", "c": "公众号 C"}
EXTRA_ROUTE = re.compile(r"/gpt/v2/accounts/([bc])/(settings|import/preview|import/commit)")


@dataclass(frozen=True)
class OfficialAccount:
    slot: str
    name: str
    appid: str
    secret: str = field(repr=False)
    cover_id: str = ""


def accounts_file():
    return AUTH_FILE.with_name("wechat-extra-accounts.json")


def extra_accounts():
    try:
        return json.loads(accounts_file().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}


def extra_account(slot):
    entry = extra_accounts().get(slot)
    return OfficialAccount(slot, **entry) if entry else None


def save_extra_account(slot, payload):
    if slot not in ("b", "c") or not isinstance(payload, dict):
        raise v2.invalid("公众号配置不正确")
    if not _accounts_lock.acquire(blocking=False):
        raise v2.ImportErrorV2("account_busy", "正在保存公众号配置，请稍后再试", 429)
    try:
        accounts = extra_accounts()
        old = accounts.get(slot, {})
        name = payload.get("name", "")
        appid = payload.get("appid", "")
        secret = payload.get("secret", "")
        cover_id = payload.get("cover_id", "")
        if any(not isinstance(value, str) for value in (name, appid, secret, cover_id)):
            raise v2.invalid("公众号配置不正确")
        name, appid, secret, cover_id = (value.strip() for value in (name, appid, secret, cover_id))
        name = name or old.get("name") or ACCOUNT_NAMES[slot]
        appid = appid or old.get("appid", "")
        if appid == old.get("appid"):
            secret = secret or old.get("secret", "")
            cover_id = cover_id or old.get("cover_id", "")
        if len(name) > 32 or any(ord(char) < 32 for char in name):
            raise v2.invalid("公众号名称须为 1–32 字符")
        if not re.fullmatch(r"wx[A-Za-z0-9]{16}", appid) or not re.fullmatch(r"[A-Za-z0-9]{32,64}", secret):
            raise v2.invalid("请填写有效的公众号 AppID 和 AppSecret")
        if cover_id and not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", cover_id):
            raise v2.invalid("预设封面素材编号格式不正确")
        if appid == APP_ID or any(other.get("appid") == appid for key, other in accounts.items() if key != slot):
            raise v2.ImportErrorV2("account_already_linked", "该 AppID 已配置在另一个入口", 409)
        candidate = OfficialAccount(slot, name, appid, secret, cover_id)
        # Verify the credential and this account's draft permission without creating an article.
        token = extra_access_token(candidate, force=True)
        result = wechat_json("/cgi-bin/draft/count", token)
        if not isinstance(result.get("total_count"), int):
            raise WeChatError("invalid_draft_count", "微信未返回草稿权限检查结果")
        accounts[slot] = {"name": name, "appid": appid, "secret": secret, "cover_id": cover_id}
        path = accounts_file()
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as handle:
                temporary = Path(handle.name)
                json.dump(accounts, handle, ensure_ascii=False)
            os.replace(temporary, path)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)
        return candidate
    finally:
        _accounts_lock.release()


def gpt_token_path(version=1):
    filename = "gpt-draft-v2-token.sha256" if version == 2 else "gpt-draft-token.sha256"
    return AUTH_FILE.with_name(filename)


def gpt_token_matches(header, version=1):
    prefix = "gzt2_" if version == 2 else "gzt_"
    match = re.fullmatch(r"(?i:Bearer) (" + prefix + r"[A-Za-z0-9_-]{43})", header or "")
    if not match:
        return False
    try:
        expected = gpt_token_path(version).read_text(encoding="ascii").strip()
    except OSError:
        return False
    return hmac.compare_digest(expected, hashlib.sha256(match[1].encode("ascii")).hexdigest())


def rotate_gpt_token(version=1):
    token = ("gzt2_" if version == 2 else "gzt_") + secrets.token_urlsafe(32)
    path = gpt_token_path(version)
    temporary = None
    with _gpt_token_lock:
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="ascii", dir=path.parent, delete=False) as handle:
                temporary = Path(handle.name)
                handle.write(hashlib.sha256(token.encode("ascii")).hexdigest())
            os.replace(temporary, path)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)
    return token


def auth_values():
    try:
        return json.loads(AUTH_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"password_hash": PASSWORD_HASH, "session_key": SESSION_KEY}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def password_matches(password):
    try:
        algorithm, salt, digest = auth_values()["password_hash"].split("$")
        if algorithm != "pbkdf2_sha256" or len(password) > 18:
            return False
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 300_000)
        return hmac.compare_digest(actual, bytes.fromhex(digest))
    except (ValueError, TypeError):
        return False


def new_session():
    session_key = auth_values()["session_key"]
    expires = str(int(time.time()) + 7 * 86400)
    nonce = base64.urlsafe_b64encode(os.urandom(18)).decode().rstrip("=")
    value = expires + "." + nonce
    signature = hmac.new(session_key.encode(), value.encode(), hashlib.sha256).hexdigest()
    return value + "." + signature


def admin_authorized(cookie_header):
    state = auth_values()
    if not state.get("session_key") or not state.get("password_hash"):
        return False
    match = re.search(r"(?:^|;\s*)gongzuotai-session=([^;]+)", cookie_header or "")
    if not match:
        return False
    try:
        expires, nonce, signature = match.group(1).split(".")
        if int(expires) <= time.time() or int(expires) > time.time() + 7 * 86400 or not re.fullmatch(r"[A-Za-z0-9_-]{24}", nonce):
            return False
        expected = hmac.new(state["session_key"].encode(), (expires + "." + nonce).encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature)
    except ValueError:
        return False


def configured():
    return bool(APP_ID and APP_SECRET and THUMB_MEDIA_ID)


class WeChatError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def wechat_json(path, token=None, payload=None):
    if path == "/cgi-bin/stable_token":
        query = {}
    else:
        query = {"access_token": token} if token else {"grant_type": "client_credential", "appid": APP_ID, "secret": APP_SECRET}
    url = WECHAT_API + path + ("?" + urllib.parse.urlencode(query) if query else "")
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "gongzuotai-wechat-drafts/1"},
        method="POST" if body is not None else "GET",
    )
    open_request = urllib.request.build_opener(NoRedirect).open if path == "/cgi-bin/stable_token" else urllib.request.urlopen
    with open_request(request, timeout=15) as response:
        raw = response.read(1_000_001)
    if len(raw) > 1_000_000:
        raise WeChatError("large_response", "微信接口返回数据过大")
    try:
        result = json.loads(raw)
    except (ValueError, UnicodeError):
        raise WeChatError("invalid_response", "微信接口返回格式异常") from None
    if not isinstance(result, dict):
        raise WeChatError("invalid_response", "微信接口返回格式异常")
    if result.get("errcode") not in (None, 0):
        raise WeChatError(result["errcode"], result.get("errmsg", "微信接口拒绝请求"))
    return result


def access_token(force=False):
    global _token, _token_until
    with _token_lock:
        if not force and _token and time.time() < _token_until:
            return _token
        result = wechat_json("/cgi-bin/token")
        token = result.get("access_token")
        if not token:
            raise WeChatError("no_token", "微信未返回 access_token")
        _token = token
        _token_until = time.time() + max(60, int(result.get("expires_in", 7200)) - 300)
        return _token


def extra_access_token(account, force=False):
    fingerprint = hashlib.sha256((account.appid + ":" + account.secret).encode("ascii")).digest()
    with _extra_token_lock:
        cached = _extra_tokens.get(account.slot)
        if cached and not force and cached[0] == fingerprint and time.time() < cached[2]:
            return cached[1]
        result = wechat_json("/cgi-bin/stable_token", payload={
            "grant_type": "client_credential", "appid": account.appid, "secret": account.secret,
            "force_refresh": False,
        })
        token, seconds = result.get("access_token"), result.get("expires_in", 7200)
        if not isinstance(token, str) or not token or not isinstance(seconds, int) or seconds <= 0:
            raise WeChatError("no_token", "微信未返回接口凭据")
        _extra_tokens[account.slot] = (fingerprint, token, time.time() + max(0, seconds - 300))
        return token


ALLOWED_TAGS = {"section", "p", "span", "strong", "em", "h2", "h3", "blockquote", "ul", "ol", "li", "br"}
ALLOWED_CSS = {"max-width", "margin", "padding", "padding-left", "color", "font-family", "font-size", "font-weight", "line-height", "background", "border-left", "border-bottom", "border-top", "text-align", "text-decoration"}


class SafeArticle(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.stack = []

    def handle_starttag(self, tag, attrs):
        if tag not in ALLOWED_TAGS or any(k != "style" for k, _ in attrs):
            raise ValueError("正文包含不支持的标签或属性")
        style = dict(attrs).get("style", "")
        if style:
            if len(style) > 600 or not re.fullmatch(r"[a-zA-Z0-9#%.,;:()'\" /_-]+", style) or re.search(r"url\s*\(|expression\s*\(|@import", style, re.I):
                raise ValueError("正文包含不安全的样式")
            for declaration in style.split(";"):
                if declaration.strip() and declaration.split(":", 1)[0].strip().lower() not in ALLOWED_CSS:
                    raise ValueError("正文包含不支持的样式")
        self.parts.append("<" + tag + (" style=\"" + html.escape(style, quote=True) + "\"" if style else "") + ">")
        if tag != "br":
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        if tag != "br" or attrs:
            raise ValueError("正文包含不支持的自闭合标签")
        self.parts.append("<br>")

    def handle_endtag(self, tag):
        if not self.stack or self.stack[-1] != tag:
            raise ValueError("正文标签没有正确闭合")
        self.stack.pop()
        self.parts.append("</" + tag + ">")

    def handle_data(self, data):
        self.parts.append(html.escape(data))

    def handle_comment(self, data):
        raise ValueError("正文不能包含注释")


def validate_article(payload):
    if not isinstance(payload, dict):
        raise ValueError("请求格式不正确")
    title = payload.get("title", "")
    content = payload.get("content", "")
    if not isinstance(title, str) or not title.strip() or len(title.strip()) > 32:
        raise ValueError("公众号标题须为 1–32 个字符")
    if not isinstance(content, str) or not content.strip() or len(content) > 20_000:
        raise ValueError("正文为空或超过 2 万字符")
    parser = SafeArticle()
    parser.feed(content)
    parser.close()
    if parser.stack or not parser.parts:
        raise ValueError("正文标签没有正确闭合")
    cleaned = "".join(parser.parts)
    if len(cleaned.encode("utf-8")) > 1_000_000:
        raise ValueError("正文超过微信接口大小限制")
    return title.strip(), cleaned


def add_draft(title, content, *, cover_id=None, cover=None, account=None):
    thumb_id = cover_id or (account.cover_id if account else THUMB_MEDIA_ID)
    article = {
        "article_type": "news",
        "title": title,
        "content": content,
        "thumb_media_id": thumb_id,
        "need_open_comment": 0,
        "only_fans_can_comment": 0,
    }
    if cover_id and cover:
        article["pic_crop_235_1"] = cover.crop(2.35)
        article["pic_crop_1_1"] = cover.crop(1)
    for attempt in range(2):
        try:
            token = extra_access_token(account, force=attempt > 0) if account else access_token(force=attempt > 0)
            result = wechat_json("/cgi-bin/draft/add", token, {"articles": [article]})
            media_id = result.get("media_id")
            if not media_id:
                raise WeChatError("no_media_id", "微信未返回草稿编号")
            return media_id
        except WeChatError as exc:
            if exc.code not in (40001, 40014, 42001) or attempt:
                raise


def upload_article_image(image, *, account=None):
    if account:
        result = upload_image_to_wechat(image, "/cgi-bin/media/uploadimg", "image", account=account)
    else:
        result = upload_image_to_wechat(image, "/cgi-bin/media/uploadimg", "image")
    return result.get("url")


def upload_draft_cover(image, *, account=None):
    if account:
        result = upload_image_to_wechat(image, "/cgi-bin/material/add_material", "cover", {"type": "image"}, account=account)
    else:
        result = upload_image_to_wechat(image, "/cgi-bin/material/add_material", "cover", {"type": "image"})
    return result.get("media_id")


def upload_image_to_wechat(image, endpoint, purpose, extra_query=None, *, account=None):
    image = v2.image_for_wechat(image, v2.WECHAT_COVER_LIMIT if purpose == "cover" else v2.WECHAT_IMAGE_LIMIT)
    boundary = "gongzuotai-" + secrets.token_hex(20)
    filename = purpose + (".png" if image.mime == "image/png" else ".jpg")
    body = (
        (f'--{boundary}\r\nContent-Disposition: form-data; name="media"; filename="{filename}"\r\n'
         f"Content-Type: {image.mime}\r\n\r\n").encode("ascii")
        + image.data + f"\r\n--{boundary}--\r\n".encode("ascii")
    )
    for attempt in range(2):
        token = extra_access_token(account, force=attempt > 0) if account else access_token(force=attempt > 0)
        query = urllib.parse.urlencode({"access_token": token, **(extra_query or {})})
        request = urllib.request.Request(
            WECHAT_API + endpoint + "?" + query,
            data=body, headers={"Content-Type": f"multipart/form-data; boundary={boundary}"}, method="POST",
        )
        with urllib.request.build_opener(NoRedirect).open(request, timeout=10) as response:
            raw = response.read(65_537)
        if len(raw) > 65_536:
            raise ValueError("invalid_upload_response")
        result = json.loads(raw)
        if not isinstance(result, dict):
            raise ValueError("invalid_upload_response")
        code = result.get("errcode")
        if code in (None, 0):
            return result
        if code not in (40001, 40014, 42001) or attempt:
            raise WeChatError(code, "微信拒绝上传图片")


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        if self.path.startswith("/gpt/v2/"):
            self.log_message("GPT v2 %s %s", self.command, code)
            return
        super().log_request(code, size)

    def send_json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json(self, limit=4096):
        length = int(self.headers.get("Content-Length", "0"))
        if length < 1 or length > limit:
            raise ValueError("请求大小不正确")
        return json.loads(self.rfile.read(length))

    def editor_sync(self, save=False):
        """One encrypted, versioned archive per workbench admin. No access by GPT tokens."""
        if not admin_authorized(self.headers.get("Cookie", "")):
            return self.send_json(401, {"error": "login_required"})
        if save and (self.headers.get("Origin") != PUBLIC_ORIGIN or
                     self.headers.get_content_type() != "application/json"):
            return self.send_json(403, {"error": "invalid_origin_or_type"})
        path = AUTH_FILE.with_name("editor-sync-v1.json")
        if save:
            try:
                data = self.read_json(MAX_REQUEST)
                if not isinstance(data, dict) or type(data.get("revision")) is not int:
                    raise ValueError()
                for key, low, high in (("iv", 12, 12), ("salt", 16, 16), ("blob", 17, 88000)):
                    if not isinstance(data.get(key), str) or not low <= len(base64.b64decode(data[key], validate=True)) <= high:
                        raise ValueError()
            except (TypeError, ValueError):
                return self.send_json(400, {"error": "invalid_archive"})
        try:
            with _editor_lock:
                current = json.loads(path.read_text("utf-8")) if path.exists() else {"revision": 0}
                if not save:
                    result = current
                    code = 200
                elif data["revision"] != current["revision"] or (current["revision"] and current["salt"] != data["salt"]):
                    result, code = {"error": "archive_changed"}, 409
                else:
                    record = {key: data[key] for key in ("iv", "salt", "blob")}
                    record["revision"] = current["revision"] + 1
                    tmp = None
                    try:
                        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False, encoding="utf-8") as fp:
                            tmp = Path(fp.name)
                            json.dump(record, fp)
                            fp.flush()
                            os.fsync(fp.fileno())
                        os.replace(tmp, path)
                    finally:
                        if tmp is not None:
                            tmp.unlink(missing_ok=True)
                    result, code = {"revision": record["revision"]}, 200
        except (OSError, KeyError, ValueError, TypeError):
            return self.send_json(503, {"error": "archive_unavailable"})
        return self.send_json(code, result)

    def owner_page(self, importing):
        if not admin_authorized(self.headers.get("Cookie", "")):
            self.send_response(302)
            self.send_header("Cache-Control", "private, no-store")
            self.send_header("Location", "/gongzuotai/owner-login.html" + ("#import" if importing else "#mine"))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        root = Path(__file__).resolve().parents[1]
        try:
            parts = json.loads((root / "api/templates/owner.json").read_text("utf8"))
            if importing:
                page = parts["import"]
            else:
                page = (root / "index.html").read_text("utf8")
                page = page.replace("<head>", '<head><base href="/gongzuotai/">', 1)
                for name in ("panels", "nav", "dialogs", "mine", "typeset"):
                    marker = ("/*OWNER_" + name + "*/" if name in ("mine", "typeset")
                              else "<!--OWNER_" + name + "-->")
                    if page.count(marker) != 1:
                        raise ValueError("invalid owner page")
                    page = page.replace(marker, parts[name], 1)
        except (OSError, KeyError, ValueError):
            return self.send_json(503, {"error": "owner_page_unavailable"})
        data = page.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        page_path = self.path.partition("?")[0]
        if page_path in ("/owner", "/owner-import"):
            return self.owner_page(page_path == "/owner-import")
        if self.path == "/editor-sync":
            return self.editor_sync()
        if self.path == "/gpt/v2/accounts":
            if not admin_authorized(self.headers.get("Cookie", "")):
                return self.send_json(401, {"error": "login_required"})
            try:
                extras = extra_accounts()
            except (OSError, ValueError):
                return self.send_json(503, {"error": "accounts_unavailable"})
            result = [{"id": "a", "name": ACCOUNT_NAMES["a"], "configured": configured(),
                       "has_preset_cover": bool(THUMB_MEDIA_ID)}]
            for slot in ("b", "c"):
                entry = extras.get(slot, {})
                result.append({"id": slot, "name": entry.get("name", ACCOUNT_NAMES[slot]), "configured": bool(entry),
                               "appid": entry.get("appid", ""), "has_preset_cover": bool(entry.get("cover_id"))})
            return self.send_json(200, {"accounts": result})
        if self.path == "/gpt/v2/token":
            if not admin_authorized(self.headers.get("Cookie", "")):
                return self.send_json(401, {"error": "login_required"})
            return self.send_json(200, {"active": gpt_token_path(2).is_file()})
        if self.path != "/status":
            return self.send_json(404, {"error": "not_found"})
        authorized = admin_authorized(self.headers.get("Cookie", ""))
        state = auth_values()
        result = {"configured": configured(), "login_ready": bool(state.get("password_hash") and state.get("session_key")), "setup_ready": bool(state.get("setup_code_hash") and state.get("setup_expires", 0) > time.time()), "authorized": authorized}
        if authorized:
            result["gpt_token_active"] = gpt_token_path().is_file()
        self.send_json(200, result)

    def do_POST(self):
        if self.path == "/editor-sync":
            return self.editor_sync(save=True)
        if self.path.startswith("/gpt/v2/"):
            return self.handle_v2()
        if self.path == "/gpt/v1/drafts":
            if not gpt_token_matches(self.headers.get("Authorization")):
                return self.send_json(401, {"error": "invalid_token", "message": "需要有效的 GPT 草稿访问令牌"})
            return self.save_draft(gpt=True)
        if self.path not in ("/draft", "/login", "/logout", "/setup", "/gpt/token", "/gpt/token/revoke"):
            return self.send_json(404, {"error": "not_found"})
        if self.headers.get("Origin") != PUBLIC_ORIGIN:
            return self.send_json(403, {"error": "invalid_origin"})
        if self.path in ("/gpt/token", "/gpt/token/revoke"):
            if not admin_authorized(self.headers.get("Cookie", "")):
                return self.send_json(401, {"error": "login_required"})
            try:
                if self.path.endswith("/revoke"):
                    with _gpt_token_lock:
                        gpt_token_path().unlink(missing_ok=True)
                    return self.send_json(200, {"active": False})
                return self.send_json(200, {"active": True, "token": rotate_gpt_token()})
            except OSError:
                return self.send_json(503, {"error": "token_storage_unavailable"})
        if self.path == "/setup":
            state = auth_values()
            if state.get("password_hash") or state.get("setup_expires", 0) < time.time():
                return self.send_json(403, {"error": "setup_unavailable"})
            try:
                data = self.read_json()
                code = data.get("code", "")
                password = data.get("password", "")
                if not isinstance(code, str) or not isinstance(password, str) or len(password) < 5 or len(password) > 18:
                    raise ValueError()
                if not hmac.compare_digest(hashlib.sha256(code.encode()).hexdigest(), state.get("setup_code_hash", "")):
                    raise ValueError()
            except (ValueError, TypeError, json.JSONDecodeError):
                return self.send_json(401, {"error": "invalid_setup", "message": "设置码或密码不正确"})
            salt = os.urandom(16)
            digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 300_000)
            replacement = {"password_hash": "pbkdf2_sha256$" + salt.hex() + "$" + digest.hex(), "session_key": os.urandom(32).hex()}
            temporary = AUTH_FILE.with_suffix(".tmp")
            try:
                temporary.write_text(json.dumps(replacement), encoding="utf-8")
                os.chmod(temporary, 0o600)
                os.replace(temporary, AUTH_FILE)
            except OSError:
                return self.send_json(503, {"error": "setup_write_failed"})
            self.send_json(200, {"login_ready": True})
            return
        if self.path == "/login":
            state = auth_values()
            if not state.get("password_hash") or not state.get("session_key"):
                return self.send_json(503, {"error": "login_not_configured"})
            key = self.headers.get("X-Real-IP", self.client_address[0])
            now = time.time()
            with _login_lock:
                attempts = [t for t in _login_failures.get(key, []) if now - t < 900]
                _login_failures[key] = attempts
                if len(attempts) >= 8:
                    return self.send_json(429, {"error": "too_many_attempts", "message": "尝试过多，请 15 分钟后重试"})
            try:
                data = self.read_json()
                password = data.get("password", "")
                if not isinstance(password, str) or not password_matches(password):
                    raise ValueError("密码错误")
            except (ValueError, TypeError, json.JSONDecodeError):
                with _login_lock:
                    _login_failures.setdefault(key, []).append(now)
                return self.send_json(401, {"error": "invalid_password", "message": "工作台密码不正确"})
            with _login_lock:
                _login_failures.pop(key, None)
            self.send_response(200)
            self.send_header("Set-Cookie", "gongzuotai-session=" + new_session() + "; Path=/gongzuotai/api/wechat/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b'{"authorized":true}')
            return
        if self.path == "/logout":
            self.send_response(200)
            self.send_header("Set-Cookie", "gongzuotai-session=; Path=/gongzuotai/api/wechat/; Max-Age=0; HttpOnly; Secure; SameSite=Strict")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b'{"authorized":false}')
            return
        if not admin_authorized(self.headers.get("Cookie", "")):
            return self.send_json(401, {"error": "login_required"})
        return self.save_draft()

    def handle_v2(self):
        path = self.path
        extra_route = EXTRA_ROUTE.fullmatch(path)
        if extra_route:
            slot, operation = extra_route.groups()
            if self.headers.get("Origin") != PUBLIC_ORIGIN:
                return self.send_json(403, {"error": "invalid_origin"})
            if not admin_authorized(self.headers.get("Cookie", "")):
                return self.send_json(401, {"error": "login_required", "message": "请先登录工作台"})
            if operation == "settings":
                return self.save_account_settings(slot)
            try:
                account = extra_account(slot)
            except (OSError, ValueError, TypeError):
                return self.send_json(503, {"error": "accounts_unavailable", "message": "公众号配置暂不可读取"})
            if not account:
                return self.send_json(503, {"error": "wechat_not_configured", "message": "请先配置所选公众号"})
            return self.import_v2("/gpt/v2/" + operation, account)
        if path == "/gpt/v2/drafts":
            if not gpt_token_matches(self.headers.get("Authorization"), 2):
                return self.send_json(401, {"error": "invalid_token", "message": "需要有效的 v2 图文导入令牌"})
        elif path in ("/gpt/v2/import", "/gpt/v2/import/preview", "/gpt/v2/import/commit",
                      "/gpt/v2/token", "/gpt/v2/token/revoke"):
            if self.headers.get("Origin") != PUBLIC_ORIGIN:
                return self.send_json(403, {"error": "invalid_origin"})
            if not admin_authorized(self.headers.get("Cookie", "")):
                return self.send_json(401, {"error": "login_required", "message": "请先登录工作台"})
            try:
                if self.path == "/gpt/v2/token":
                    return self.send_json(200, {"active": True, "token": rotate_gpt_token(2)})
                if self.path == "/gpt/v2/token/revoke":
                    with _gpt_token_lock:
                        gpt_token_path(2).unlink(missing_ok=True)
                    return self.send_json(200, {"active": False})
            except OSError:
                return self.send_json(503, {"error": "token_storage_unavailable", "message": "令牌无法保存"})
        else:
            return self.send_json(404, {"error": "not_found"})
        if not configured():
            return self.send_json(503, {"error": "wechat_not_configured", "message": "公众号接口尚未配置"})
        return self.import_v2(path)

    def save_account_settings(self, slot):
        try:
            payload = self.read_json()
            account = save_extra_account(slot, payload)
        except v2.ImportErrorV2 as exc:
            return self.send_json(exc.status, exc.payload)
        except WeChatError as exc:
            message = v2.wechat_reason(exc.code) if isinstance(exc.code, int) else ""
            if not message and exc.code in (40013, 40125):
                message = "微信拒绝该 AppID 或 AppSecret"
            return self.send_json(502, {"error": "account_verification_failed",
                                        "message": message or "微信未通过公众号权限检查",
                                        "wechat_code": exc.code})
        except (ValueError, UnicodeError):
            return self.send_json(400, {"error": "invalid_settings", "message": "公众号配置格式不正确"})
        except OSError:
            return self.send_json(503, {"error": "account_settings_failed", "message": "无法验证或保存公众号配置"})
        return self.send_json(200, {"id": slot, "name": account.name, "configured": True,
                                    "appid": account.appid, "has_preset_cover": bool(account.cover_id)})

    def import_v2(self, path, account=None):
        if not _v2_slots.acquire(blocking=False):
            return self.send_json(429, {"error": "import_busy", "message": "已有导入在处理，请用同一防重复标识稍后重试"})
        try:
            if path in ("/gpt/v2/import/preview", "/gpt/v2/import/commit"):
                session = re.search(r"(?:^|;\s*)gongzuotai-session=([^;]+)", self.headers.get("Cookie", ""))
                if not session:
                    return self.send_json(401, {"error": "login_required", "message": "请先登录工作台"})
                owner_value = session[1]
                if account:
                    owner_value += ":" + account.slot + ":" + account.appid
                owner = hashlib.sha256(owner_value.encode("utf-8")).hexdigest()
                previews = v2.ImportPreviews(AUTH_FILE.with_name("draft-import-v22-previews.sqlite3"))
            if path == "/gpt/v2/import/commit":
                try:
                    body = self.read_json()
                except (ValueError, UnicodeError):
                    raise v2.invalid("提交数据不正确") from None
                parts = v2.package_files(previews.get(owner, body.get("preview_id") if isinstance(body, dict) else None))
            else:
                parts = self.read_v2_parts()
            if path in ("/gpt/v2/import", "/gpt/v2/import/preview"):
                if parts.keys() != {"package"}:
                    raise v2.invalid("请选择一个完整图文 ZIP 文件")
                package = parts["package"]
                parts = v2.package_files(package)
                if path.endswith("/preview"):
                    article = v2.prepare(parts)
                    if account and not account.cover_id and not article.cover:
                        raise v2.invalid("这个公众号尚未设置预设封面，请上传带专属封面的 ZIP", stage="cover_validation")
                    cover = article.cover
                    cover_data = {"width": cover.width, "height": cover.height, "preview": cover.preview()} if cover else None
                    return self.send_json(200, {
                        "preview_id": previews.put(owner, package), "expires_in": previews.ttl,
                        "title": article.title, "template": article.template, "images": len(article.images),
                        "cover": cover_data,
                    })
            if account:
                account_key = hashlib.sha256(account.appid.encode("ascii")).hexdigest()[:20]
                result = v2.execute(parts, v2.DraftJobs(AUTH_FILE.with_name("draft-import-v2-" + account_key + ".sqlite3")),
                                    partial(upload_article_image, account=account), partial(add_draft, account=account),
                                    WeChatError, upload_cover=partial(upload_draft_cover, account=account),
                                    require_cover=not account.cover_id)
            else:
                result = v2.execute(parts, v2.DraftJobs(AUTH_FILE.with_name("draft-import-v2.sqlite3")),
                                    upload_article_image, add_draft, WeChatError, upload_cover=upload_draft_cover)
            return self.send_json(200, result)
        except v2.ImportErrorV2 as exc:
            return self.send_json(exc.status, exc.payload)
        except (OSError, sqlite3.Error, ImportError):
            return self.send_json(503, {"error": "import_unavailable", "message": "导入服务暂不可用，请用原防重复标识重试"})
        finally:
            _v2_slots.release()

    def read_v2_parts(self):
        value = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,9}", value) or int(value) <= 0:
            raise v2.ImportErrorV2("invalid_size", "上传请求须提供有效的 Content-Length", 413)
        if int(value) > v2.MAX_BODY:
            raise v2.size_error("上传请求（含表单）", int(value), v2.MAX_BODY)
        data = self.rfile.read(int(value))
        if len(data) != int(value):
            raise v2.invalid("上传内容不完整")
        return v2.read_parts(self.headers.get("Content-Type", ""), data)

    def save_draft(self, gpt=False):
        if not configured():
            return self.send_json(503, {"error": "wechat_not_configured"})
        try:
            payload = self.read_json(MAX_REQUEST)
            if gpt and isinstance(payload, dict):
                mode = payload.get("format", "text")
                if mode not in ("text", "html"):
                    raise ValueError("正文格式须为 text 或 html")
                raw = payload.get("content")
                if mode == "text" and isinstance(raw, str) and raw.strip():
                    paragraphs = re.split(r"\n[ \t]*\n+", raw.strip().replace("\r\n", "\n"))
                    payload["content"] = "".join("<p>" + html.escape(paragraph).replace("\n", "<br>") + "</p>" for paragraph in paragraphs)
            title, content = validate_article(payload)
            media_id = add_draft(title, content)
            return self.send_json(200, {"media_id": media_id})
        except (ValueError, json.JSONDecodeError) as exc:
            return self.send_json(400, {"error": "invalid_article", "message": str(exc)})
        except WeChatError as exc:
            return self.send_json(502, {"error": "wechat_rejected", "code": exc.code, "message": str(exc)[:160]})
        except (urllib.error.URLError, TimeoutError, OSError):
            return self.send_json(502, {"error": "wechat_unavailable", "message": "连接微信接口失败，请稍后重试"})


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
