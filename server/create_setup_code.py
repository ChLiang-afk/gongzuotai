#!/usr/bin/env python3
"""Create a one-time workbench password setup code. Run as root on the server."""

import hashlib
import json
import os
import pwd
import secrets
import time
from pathlib import Path

AUTH_DIR = Path("/var/lib/gongzuotai")
AUTH_FILE = AUTH_DIR / "auth.json"


def main():
    if os.geteuid() != 0:
        raise SystemExit("请以 root 运行")
    if AUTH_FILE.exists() and json.loads(AUTH_FILE.read_text()).get("password_hash"):
        raise SystemExit("工作台密码已设置，不再生成首次设置码")
    account = pwd.getpwnam("gongzuotai")
    AUTH_DIR.mkdir(mode=0o700, exist_ok=True)
    os.chown(AUTH_DIR, account.pw_uid, account.pw_gid)
    os.chmod(AUTH_DIR, 0o700)
    code = secrets.token_urlsafe(18)
    state = {"setup_code_hash": hashlib.sha256(code.encode()).hexdigest(), "setup_expires": int(time.time()) + 86400}
    AUTH_FILE.write_text(json.dumps(state), encoding="utf-8")
    os.chown(AUTH_FILE, account.pw_uid, account.pw_gid)
    os.chmod(AUTH_FILE, 0o600)
    print(code)


if __name__ == "__main__":
    main()
