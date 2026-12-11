#!/usr/bin/env python3
"""Set a private password for the workbench draft bridge."""

import getpass
import hashlib
import json
import os
import secrets
import subprocess
import tempfile
from pathlib import Path

ENV_FILE = Path("/etc/gongzuotai-wechat.env")
AUTH_FILE = Path("/var/lib/gongzuotai/auth.json")


def update_password(path, password):
    if len(password) < 5 or len(password) > 18:
        raise ValueError("密码须为 5–18 个字符")
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 300_000)
    password_hash = "pbkdf2_sha256$" + salt.hex() + "$" + digest.hex()
    session_key = secrets.token_hex(32)
    lines = [line for line in path.read_text(encoding="utf-8").splitlines()
             if not line.startswith(("WORKBENCH_PASSWORD_HASH=", "WORKBENCH_SESSION_KEY=", "WECHAT_AUTH_URL="))]
    lines += ["WORKBENCH_PASSWORD_HASH='" + password_hash + "'", "WORKBENCH_SESSION_KEY=" + session_key]
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=".gongzuotai-auth-", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write("\n".join(lines) + "\n")
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def main():
    if os.geteuid() != 0:
        raise SystemExit("请以服务器 root 用户运行")
    password = getpass.getpass("设置工作台密码（5–18 位，输入不显示）：")
    confirmation = getpass.getpass("再次输入工作台密码：")
    if password != confirmation:
        raise SystemExit("两次输入不一致，未保存")
    try:
        if AUTH_FILE.exists():
            salt = os.urandom(16)
            digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 300_000)
            state = {"password_hash": "pbkdf2_sha256$" + salt.hex() + "$" + digest.hex(), "session_key": secrets.token_hex(32)}
            AUTH_FILE.write_text(json.dumps(state), encoding="utf-8")
            os.chmod(AUTH_FILE, 0o600)
        else:
            update_password(ENV_FILE, password)
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from None
    subprocess.run(["systemctl", "restart", "gongzuotai-wechat.service"], check=True)
    print("工作台密码已设置，旧登录会话已失效。")


if __name__ == "__main__":
    main()
