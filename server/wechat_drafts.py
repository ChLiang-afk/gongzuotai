#!/usr/bin/env python3
"""Admin-only bridge from the static workbench to WeChat Official Account drafts."""

import html
import base64
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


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
_login_failures = {}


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
    query = {"access_token": token} if token else {"grant_type": "client_credential", "appid": APP_ID, "secret": APP_SECRET}
    url = WECHAT_API + path + "?" + urllib.parse.urlencode(query)
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json; charset=utf-8", "User-Agent": "gongzuotai-wechat-drafts/1"},
        method="POST" if body is not None else "GET",
    )
    with urllib.request.urlopen(request, timeout=15) as response:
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


def add_draft(title, content):
    article = {
        "article_type": "news",
        "title": title,
        "content": content,
        "thumb_media_id": THUMB_MEDIA_ID,
        "need_open_comment": 0,
        "only_fans_can_comment": 0,
    }
    for attempt in range(2):
        try:
            result = wechat_json("/cgi-bin/draft/add", access_token(force=attempt > 0), {"articles": [article]})
            media_id = result.get("media_id")
            if not media_id:
                raise WeChatError("no_media_id", "微信未返回草稿编号")
            return media_id
        except WeChatError as exc:
            if exc.code not in (40001, 40014, 42001) or attempt:
                raise


class Handler(BaseHTTPRequestHandler):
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

    def do_GET(self):
        if self.path != "/status":
            return self.send_json(404, {"error": "not_found"})
        authorized = admin_authorized(self.headers.get("Cookie", ""))
        state = auth_values()
        self.send_json(200, {"configured": configured(), "login_ready": bool(state.get("password_hash") and state.get("session_key")), "setup_ready": bool(state.get("setup_code_hash") and state.get("setup_expires", 0) > time.time()), "authorized": authorized})

    def do_POST(self):
        if self.path not in ("/draft", "/login", "/logout", "/setup"):
            return self.send_json(404, {"error": "not_found"})
        if self.headers.get("Origin") != PUBLIC_ORIGIN:
            return self.send_json(403, {"error": "invalid_origin"})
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
        if not configured():
            return self.send_json(503, {"error": "wechat_not_configured"})
        try:
            payload = self.read_json(MAX_REQUEST)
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
