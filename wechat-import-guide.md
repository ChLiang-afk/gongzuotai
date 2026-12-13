# GPT 完整图文导入 V2.1

登录 [导入页](https://jjhbsai.com/gongzuotai/wechat-import.html) 上传 ZIP 或生成专用 v2 令牌。令牌只允许新建草稿。把令牌放在客户端的认证设置中。

## ZIP 结构

压缩包根目录放 manifest.json 和 article.html，图片放 images/ 目录。文本使用 UTF-8。最多 10 张静态 JPG 或 PNG，原图每张最大 10 MB，ZIP 最大 20 MB，解压后总量最大 60 MB（MB 按 1,048,576 字节计算）。原图保留，存入微信草稿时自动生成符合接口大小限制的上传副本。

manifest.json 示例：

    {
      "title": "这里填写公众号草稿标题",
      "template": "2.1",
      "idempotency_key": "article-20261212-001",
      "images": [
        {
          "id": "chart-1",
          "file": "images/chart.png",
          "description": "图片替代文字",
          "caption": "显示在图片下方的配文"
        }
      ]
    }

article.html 示例：

    <!doctype html>
    <html lang="zh-CN">
    <head><meta charset="utf-8"><title>这里填写公众号草稿标题</title></head>
    <body>
      <h1>这里填写公众号草稿标题</h1>
      <p>普通段落。<strong>黑色加粗观点</strong>，<strong data-role="key">红色加粗重点</strong>。</p>
      <h2>自动编号的蓝色小标题</h2>
      <p>{{image:chart-1}}</p>
      <section data-role="knowledge"><p>知识框里的说明。</p></section>
    </body>
    </html>

图片占位符须独占一段。每张图在图片清单和正文中各出现一次。提供实际图片文件。固定模板会替换输入的行内样式。

## REST

上传使用 multipart/form-data。图片字段名与清单的 file 一致。

    curl -fsS 'https://jjhbsai.com/gongzuotai/api/wechat/gpt/v2/drafts' \
      -H "Authorization: Bearer $GONGZUOTAI_V2_TOKEN" \
      -F 'manifest.json=@manifest.json;type=application/json' \
      -F 'article.html=@article.html;type=text/html' \
      -F 'images/chart.png=@images/chart.png;type=image/png'

成功返回 media_id。duplicate 为 true 表示返回原草稿。超时后，请用原图文包和原防重复标识重试。若返回 result_unknown，先到公众号草稿箱核对结果。只支持文本调用的客户端可以打包 ZIP，再使用网页上传。
