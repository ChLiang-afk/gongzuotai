#!/usr/bin/env python3
"""Privately enter the Official Account AppSecret on the server."""

import getpass
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path


ENV_FILE = Path("/etc/gongzuotai-wechat.env")
SERVICE = "gongzuotai-wechat.service"


def replace_secret(path, secret):
    if not re.fullmatch(r"[A-Za-z0-9]{32,64}", secret):
        raise ValueError("AppSecret 应为 32–64 位英文字母或数字")
    original = path.read_text(encoding="utf-8")
    updated, count = re.subn(r"^WECHAT_APP_SECRET=.*$", "WECHAT_APP_SECRET=" + secret, original, count=1, flags=re.M)
    if count != 1:
        raise ValueError("配置文件缺少 WECHAT_APP_SECRET 项")
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=".gongzuotai-wechat-", delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(updated)
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def main():
    if os.geteuid() != 0:
        raise SystemExit("请以服务器 root 用户运行")
    secret = getpass.getpass("粘贴公众号 AppSecret（输入不会显示）：").strip()
    try:
        replace_secret(ENV_FILE, secret)
    except (OSError, ValueError) as exc:
        raise SystemExit(str(exc)) from None
    subprocess.run(["systemctl", "restart", SERVICE], check=True)
    print("AppSecret 已安全保存并重启接口。请回到聊天告诉我『已录入』，我来完成封面和联调。")


if __name__ == "__main__":
    main()
