#!/usr/bin/env python3
"""List permanent image materials or upload one as the draft cover.

Run with WECHAT_APP_ID and WECHAT_APP_SECRET in the environment. No credentials
or access tokens are printed.
"""

import json
import mimetypes
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from wechat_drafts import APP_ID, APP_SECRET, WECHAT_API, WeChatError, access_token, wechat_json


def list_images():
    result = wechat_json(
        "/cgi-bin/material/batchget_material",
        access_token(),
        {"type": "image", "offset": 0, "count": 20},
    )
    for item in result.get("item", []):
        print(item.get("media_id", ""), item.get("name", ""))
    if not result.get("item"):
        print("没有现成的永久图片素材。可运行 upload 上传封面图。")


def upload_image(filename):
    path = Path(filename)
    media_type = mimetypes.guess_type(path.name)[0]
    if media_type not in ("image/jpeg", "image/png", "image/gif", "image/bmp"):
        raise ValueError("仅支持 JPG、PNG、GIF、BMP 图片")
    data = path.read_bytes()
    if not data or len(data) > 2_000_000:
        raise ValueError("封面图不能为空且必须小于 2 MB")
    boundary = "----gongzuotai-cover-boundary"
    name = path.name.encode("ascii", "ignore").decode("ascii") or "cover.png"
    body = (
        ("--" + boundary + "\r\nContent-Disposition: form-data; name=\"media\"; filename=\"" + name + "\"\r\n"
         "Content-Type: " + media_type + "\r\n\r\n").encode("ascii")
        + data + ("\r\n--" + boundary + "--\r\n").encode("ascii")
    )
    url = WECHAT_API + "/cgi-bin/material/add_material?" + urllib.parse.urlencode({"access_token": access_token(), "type": "image"})
    request = urllib.request.Request(url, data=body, headers={"Content-Type": "multipart/form-data; boundary=" + boundary}, method="POST")
    with urllib.request.urlopen(request, timeout=20) as response:
        result = json.loads(response.read(1_000_001))
    if result.get("errcode") not in (None, 0):
        raise WeChatError(result["errcode"], result.get("errmsg", "上传封面失败"))
    media_id = result.get("media_id")
    if not media_id:
        raise WeChatError("no_media_id", "微信未返回封面素材 ID")
    print(media_id)


if __name__ == "__main__":
    if not APP_ID or not APP_SECRET:
        print("请先从 /etc/gongzuotai-wechat.env 加载 WECHAT_APP_ID 和 WECHAT_APP_SECRET", file=sys.stderr)
        raise SystemExit(2)
    try:
        if len(sys.argv) == 2 and sys.argv[1] == "list":
            list_images()
        elif len(sys.argv) == 3 and sys.argv[1] == "upload":
            upload_image(sys.argv[2])
        else:
            print("用法：wechat_cover.py list | upload /path/to/cover.png", file=sys.stderr)
            raise SystemExit(2)
    except WeChatError as exc:
        print("微信接口错误 %s：%s" % (exc.code, str(exc)), file=sys.stderr)
        raise SystemExit(1) from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        print("访问微信接口或读取封面图失败；请检查 IP 白名单、网络和文件路径。", file=sys.stderr)
        raise SystemExit(1) from None
