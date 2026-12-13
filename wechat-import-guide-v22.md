# GPT 公众号图文 ZIP 生成规范 V2.2

按这份规范生成一篇公众号文章和配图的 ZIP。请交付一个实际可下载的 ZIP 文件，并在打包后核查内容。线上入口沿用 [GPT 完整图文导入页](https://jjhbsai.com/gongzuotai/wechat-import.html)。

## 文件结构

    公众号文章.zip
    ├── manifest.json
    ├── article.html
    ├── cover.jpg
    └── images/
        └── credit-check.png

清单和 HTML 放在 ZIP 根目录。封面是可选的独立文件，正文配图放在 images/。ZIP 可用 Deflate 或普通未压缩格式。不要加外层文件夹、隐藏文件、文件说明、软链接、加密条目或重复路径。HTML 与 JSON 使用 UTF-8，推荐无 BOM。

## 无清单的 HTML 图文包

工作台也能导入根目录有 `article.html`、没有 `manifest.json` 的简易包。标题取自 `title` 或 `h1`，两处都写时须一致。可将一张专属封面 `cover.png`、`cover.jpg` 或 `cover.jpeg` 放在根目录或 `images/`，请勿在正文中引用封面。根目录的 `使用说明.txt` 和 `README.txt` 每份最多 32 KB，只校验文件，不导入文字。

正文配图使用包内相对路径，例如 `<figure><img src="images/chart.png" alt="示意图"><figcaption>图片配文</figcaption></figure>`。不抓取外部图片。导入时按 V2.2 统一排版，来源链接保留可见文字，移除跳转。系统按内容生成防重复标识。同一篇文章重试请使用原包。带清单的标准包继续按下列规则处理。

## 清单

    {
      "title": "个人征信查询的三个核对点",
      "template": "2.2",
      "idempotency_key": "credit-20261212-illustrated-001",
      "cover": {"file": "cover.jpg"},
      "images": [
        {
          "id": "credit-check",
          "file": "images/credit-check.png",
          "description": "征信查询前的核对清单",
          "caption": "授权前核对查询机构、业务用途和授权范围。"
        }
      ]
    }

| 字段 | 要求 |
|---|---|
| title | 必填。公众号标题 1–32 字符。 |
| template | 必填。新包填写字符串 "2.2"；旧包的 "2.1" 仍可导入。两版正文排版相同。 |
| idempotency_key | 必填。8–128 位，限英文、数字、点、横线、下划线。新文章用新值；同一次提交及重试沿用原值。 |
| cover.file | 选填。仅接受根目录的 cover.jpg、cover.jpeg 或 cover.png。使用预设封面时，省略整个 cover 字段和封面文件。 |
| images | 必填数组，最多 10 项。没图填写 []。 |
| images[].id | 图片 ID，1–40 位英文、数字、横线或下划线，不重复。 |
| images[].file | 实际文件，例如 images/credit-check.png，路径须与压缩包完全一致。单个图片文件只登记一次。 |
| images[].description | 图片替代文字，可省略，最多 250 字符。 |
| images[].caption | 图片下方可见配文，可省略，最多 250 字符。 |

## 专属封面规则

- 设计画布推荐 **1792×763 像素**，接近 **2.35:1**。接口要求至少 **900×380 像素**，比例允许相对 2.35:1 偏差 2%。
- 把主要对象放在画面中央的 1:1 区域。1792×763 画布上，中央约 763×763 像素会用于方形预览，左右边缘可安排次要内容。
- 支持能正常解码的静态 JPG、JPEG 或 PNG，原文件最大 10 MB（10,485,760 字节），总像素不超过 20,000,000。文件扩展名须与实际格式一致。用 JPEG 时建议在满足体积的前提下保持较高质量。
- UI 会显示 2.35:1 与中央 1:1 两种裁切预览；草稿提交也带两组居中裁切坐标。服务端不会在封面上添加文字和水印。上传 ZIP 时保存原始图片；提交微信时仅对超出接口限制的图片创建上传副本，封面方向在上传副本中校正。
- 封面上传后会获得微信公众号的永久图片素材 media_id，并关联到本篇草稿。封面失败会提示阶段和微信错误码（若有），不会回落到预设封面或创建草稿。

## 正文与配图

article.html 实例：

    <!doctype html>
    <html lang="zh-CN">
    <head><meta charset="utf-8"><title>个人征信查询的三个核对点</title></head>
    <body>
      <p>授权前，请核对<strong data-role="key">三个要点</strong>。</p>
      <h2>核对查询机构</h2>
      <p><strong>先确认是谁发起查询。</strong></p>
      <p>{{image:credit-check}}</p>
      <h2>确认具体用途</h2>
      <section data-role="knowledge"><p>根据办理业务核对查询用途。</p></section>
      <h2>看清授权范围</h2>
      <p>如有疑问，先向办理机构核实。</p>
    </body>
    </html>

| 功能 | 输入方式与成品样式 |
|---|---|
| 正文 | p。17px，#333333，行距 1.5，段后 15px。左右边距、字间距默认，首行不缩进。 |
| 小标题 | h2。自动编号 1、2、3、，18px、#163C65、加粗。 |
| 重点 | strong data-role="key" 或 mark。#A72A2A、加粗。 |
| 核心观点 | strong。黑色加粗。 |
| 知识框 | section data-role="knowledge" 或 aside。#F0F4F8 底色。 |
| 正文图片 | 每张图写一个独占段落的 {{image:图片ID}}，工作台上传后输出居中、自适应宽度的图片。 |
| 图片配文 | 通过清单的 caption 填写，成品 13px，灰色、居中。 |

正文不要重复写完整文章标题。首个正文块如果与标题完全相同，导入时会移除。禁止把封面写进图片占位符。不要在正文中传 img、脚本、事件属性、外链图片或 Base64。自定义输入样式会被固定模板替换，请用上面的语义标签表达样式意图。

正文图片须为静态 JPG、JPEG 或 PNG，单张最大 10 MB（10,485,760 字节）且不超过 20,000,000 像素。清单、实际文件、正文占位符须一一对应。JSON 最大 32,768 字节；HTML 源文件最大 120,000 字节，排版后 HTML 须少于 20,000 字符且小于 1,000,000 字节。ZIP 文件最大 20 MB（20,971,520 字节），解压后全部文件合计最大 60 MB（62,914,560 字节）。MB 按 1,048,576 字节计算。HTTP 请求额外允许 64 KiB 的表单开销，Nginx 代理上限为 21 MiB。

## 提交前检查

1. 重新解压检查：清单、正文、封面在根目录，正文配图在 images/，没有多包目录或多余文件。
2. 解析 UTF-8 JSON，确认标题不超过 32 字符、template 是字符串、标识合法、文件名与清单一致。
3. 用图像解码器打开每张图片，核对真实格式、像素及字节数。预览封面的横版和中央方形裁切，确认人物、物件和重点没有被截掉。
4. 查找全部 {{image:...}}，确保每个 ID 只占一个段落，并与图片清单逐项匹配。封面不参与正文配图计数。
5. 检查 HTML 正确闭合、正文开头无重复标题、红色重点及知识框均使用正确标记。重新打开 ZIP 校验完整性。
6. 选择 ZIP 后，确认页面显示的文章标题、排版版本、封面预览和正文配图数量，再点「存入公众号草稿箱」。

## 令牌和重复提交

同一标识加相同文章、配图和封面，重复提交会返回原草稿。换封面但继续用已使用的标识会返回 409。遇到回执不明，请先核对公众号草稿箱，避免用新标识盲目重发。

API 路径保持为 POST /gongzuotai/api/wechat/gpt/v2/drafts。使用已有 v2 Bearer 令牌和 multipart/form-data。表单字段名分别为 manifest.json、article.html、cover.jpg 和图片路径，封面缺省则省去该项。手机网页上传使用工作台登录，无需额外配置令牌。

    curl -fsS 'https://jjhbsai.com/gongzuotai/api/wechat/gpt/v2/drafts' \
      -H "Authorization: Bearer $GONGZUOTAI_V2_TOKEN" \
      -F 'manifest.json=@manifest.json;type=application/json' \
      -F 'article.html=@article.html;type=text/html' \
      -F 'cover.jpg=@cover.jpg;type=image/jpeg' \
      -F 'images/credit-check.png=@images/credit-check.png;type=image/png'

工作台保存原始 ZIP 和图片。提交微信时，符合接口限制的正常方向图片保留原始字节。正文图片上传副本控制在 999,999 字节以内，封面永久图片素材上传副本控制在 10,000,000 字节以内；先尝试无损优化，再调整 JPEG 质量，必要时等比缩小。保留封面设计，不添加文字、水印，不裁切原图。超限错误包含 filename、actual_bytes 和 max_bytes。

微信接口要求见[上传图文消息图片](https://developers.weixin.qq.com/doc/service/api/material/permanent/api_uploadimage)和[上传永久素材](https://developers.weixin.qq.com/doc/service/api/material/permanent/api_addmaterial)。
