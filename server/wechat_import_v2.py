"""Validated, idempotent full-article imports for the WeChat draft bridge."""

import hashlib
import base64
import html
import io
import json
import logging
import re
import secrets
import sqlite3
import time
import urllib.parse
import zipfile
import zlib
from contextlib import closing
from dataclasses import dataclass, field, replace
from email import policy
from email.parser import BytesParser
from html.parser import HTMLParser

MAX_PACKAGE = 20 * 1024 * 1024
MAX_BODY = MAX_PACKAGE + 64 * 1024
MAX_IMAGE = 10 * 1024 * 1024
MAX_COVER = MAX_IMAGE
MAX_UNPACKED = 60 * 1024 * 1024
WECHAT_IMAGE_LIMIT = 999_999
# Current permanent image material limit, type=image (not the 64 KB thumb type).
# https://developers.weixin.qq.com/doc/service/api/material/permanent/api_addmaterial
WECHAT_COVER_LIMIT = 10_000_000
MAX_HTML = 120_000
COVER_FILES = {"cover.jpg", "cover.jpeg", "cover.png"}
IMAGE_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")
PLACEHOLDER = re.compile(r"\{\{image:([A-Za-z0-9_-]{1,40})\}\}")
IMAGE_NAME = re.compile(r"images/([A-Za-z0-9_.-]{1,80})\.(jpg|jpeg|png)", re.I)
IDEMPOTENCY_KEY = re.compile(r"[A-Za-z0-9_.-]{8,128}")
BODY = "font-size:17px;color:#333333;line-height:1.5;"
PARAGRAPH = BODY + "margin:0 0 15px 0;text-indent:0;"
HEADING = "font-size:18px;color:#163C65;font-weight:bold;line-height:1.5;margin:0 0 15px 0;"
TAGS = {"html", "head", "body", "meta", "title", "article", "div", "section", "p", "h1", "h2", "h3",
        "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "del", "mark", "span", "br", "hr",
        "ul", "ol", "li", "blockquote", "aside"}
VOID = {"meta", "br", "hr"}
HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
INLINE = {"strong", "b", "em", "i", "u", "s", "del", "mark", "span", "br"}
LOGGER = logging.getLogger("gongzuotai.import")


class ImportErrorV2(Exception):
    def __init__(self, code, message, status=400, **details):
        super().__init__(message)
        self.status = status
        self.payload = {"error": code, "message": message, **details}


def invalid(message, **details):
    return ImportErrorV2("invalid_import", message, **details)


def size_error(filename, actual, limit, **details):
    return ImportErrorV2("invalid_size",
        f"文件「{filename}」实际 {actual / (1024 * 1024):.2f} MB（{actual:,} 字节），"
        f"允许最大 {limit / (1024 * 1024):.2f} MB（{limit:,} 字节）",
        413, filename=filename, actual_bytes=actual, max_bytes=limit, **details)


@dataclass
class Node:
    tag: str
    role: str = ""
    children: list = field(default_factory=list)


class ArticleParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("")
        self.stack = [self.root]

    def handle_decl(self, decl):
        if decl.lower() != "doctype html":
            raise invalid("只接受 HTML 文档声明")

    def handle_pi(self, data):
        raise invalid("正文包含不支持的处理指令")

    def unknown_decl(self, data):
        raise invalid("正文包含不支持的声明")

    def handle_starttag(self, tag, attrs):
        if tag not in TAGS:
            raise invalid("正文含不支持的标签，请用 {{image:图片ID}} 插入图片")
        role = ""
        for key, value in attrs:
            if key == "data-role" and value in {"key", "core", "knowledge"}:
                role = value
            elif key not in {"style", "class", "id", "lang", "dir", "charset", "name", "content"}:
                raise invalid("正文含不支持的属性")
        node = Node(tag, role)
        self.stack[-1].children.append(node)
        if tag not in VOID:
            if len(self.stack) >= 40:
                raise invalid("HTML 嵌套过深")
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        if tag not in VOID:
            raise invalid("HTML 标签未完整闭合")
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag in VOID or len(self.stack) < 2 or self.stack[-1].tag != tag:
            raise invalid("HTML 标签未正确闭合")
        self.stack.pop()

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def text_of(nodes):
    return "".join(node if isinstance(node, str) else text_of(node.children) for node in nodes)


def top_level(nodes):
    for node in nodes:
        if isinstance(node, Node) and node.tag in {"head", "title", "meta"}:
            continue
        if isinstance(node, Node) and node.tag in {"html", "body", "article", "section", "div"} and not node.role:
            yield from top_level(node.children)
        elif not isinstance(node, str) or node.strip():
            yield node


def parse_article(source, title):
    if not isinstance(source, str) or not source.strip() or len(source.encode()) > MAX_HTML:
        raise invalid("HTML 正文为空或过大")
    parser = ArticleParser()
    parser.feed(source)
    parser.close()
    if len(parser.stack) != 1:
        raise invalid("HTML 标签未正确闭合")
    blocks = list(top_level(parser.root.children))
    normalize = lambda value: " ".join(value.split())
    if blocks and normalize(text_of(blocks[:1])) == normalize(title):
        blocks.pop(0)
    if not text_of(blocks).strip():
        raise invalid("去掉重复标题后正文为空")
    return blocks


class Renderer:
    def __init__(self, images, urls):
        self.images = images
        self.urls = urls
        self.used = set()
        self.heading_number = 0

    def image(self, image_id):
        if image_id not in self.images:
            raise invalid("正文占位符没有对应图片", image_id=image_id)
        if image_id in self.used:
            raise invalid("同一图片占位符重复，请分配不同的图片 ID", image_id=image_id)
        self.used.add(image_id)
        item = self.images[image_id]
        source = html.escape(self.urls.get(image_id, ""), quote=True)
        alt = html.escape(item.description, quote=True)
        caption = html.escape(item.caption)
        content = f'<img src="{source}" alt="{alt}" style="display:block;max-width:100%;height:auto;margin:0 auto;">'
        if caption:
            content += f'<p style="font-size:13px;color:#666666;line-height:1.5;text-align:center;margin:6px 0 0 0;">{caption}</p>'
        return '<section style="text-align:center;margin:0 0 15px 0;">' + content + "</section>"

    def inline(self, nodes):
        result = []
        for node in nodes:
            if isinstance(node, str):
                if "{{image:" in node:
                    raise invalid("图片占位符须独占一段，例如 <p>{{image:chart-1}}</p>")
                result.append(html.escape(node))
                continue
            if node.tag not in INLINE:
                raise invalid("段落或标题内含不支持的嵌套标签")
            if node.tag == "br":
                result.append("<br>")
                continue
            content = self.inline(node.children)
            if node.role == "key" or node.tag == "mark":
                result.append('<strong style="color:#A72A2A;font-weight:bold;">' + content + "</strong>")
            elif node.role == "core" or node.tag in {"strong", "b"}:
                result.append('<strong style="color:#000000;font-weight:bold;">' + content + "</strong>")
            elif node.tag in {"em", "i"}:
                result.append("<em>" + content + "</em>")
            elif node.tag in {"u", "s", "del"}:
                decoration = "underline" if node.tag == "u" else "line-through"
                result.append(f'<span style="text-decoration:{decoration};">{content}</span>')
            else:
                result.append(content)
        return "".join(result)

    def block(self, node):
        if isinstance(node, str):
            marker = PLACEHOLDER.fullmatch(node.strip())
            return self.image(marker[1]) if marker else f'<p style="{PARAGRAPH}">{self.inline([node])}</p>'
        if node.tag == "p" and all(isinstance(child, str) for child in node.children):
            marker = PLACEHOLDER.fullmatch(text_of(node.children).strip())
            if marker:
                return self.image(marker[1])
        if node.tag in HEADINGS:
            self.heading_number += 1
            contents = list(node.children)
            if contents and isinstance(contents[0], str):
                contents[0] = re.sub(r"^\s*\d+[、.)．]\s*", "", contents[0])
            return f'<h2 style="{HEADING}">{self.heading_number}、{self.inline(contents)}</h2>'
        if node.role == "knowledge" or node.tag == "aside":
            content = self.children(node.children)
            return f'<section style="{BODY}background-color:#F0F4F8;padding:12px;margin:0 0 15px 0;">{content}</section>'
        if node.tag == "blockquote":
            return f'<blockquote style="{PARAGRAPH}padding:8px;border-left:3px solid #163C65;">{self.children(node.children)}</blockquote>'
        if node.tag in {"ul", "ol"}:
            items = [child for child in node.children if not isinstance(child, str) or child.strip()]
            if any(not isinstance(child, Node) or child.tag != "li" for child in items):
                raise invalid("列表内只接受 li 条目")
            content = "".join(f'<li style="{BODY}">{self.children(item.children, wrap_inline=False)}</li>' for item in items)
            return f'<{node.tag} style="{PARAGRAPH}padding-left:22px;">{content}</{node.tag}>'
        if node.tag == "hr":
            return '<section style="border-top:1px solid #d9e0e7;margin:0 0 15px 0;"><br></section>'
        if node.tag in {"section", "div", "article"}:
            return self.children(node.children)
        if node.tag == "p":
            inline = self.inline([Node("span", node.role, node.children)]) if node.role else self.inline(node.children)
        else:
            inline = self.inline([node])
        return f'<p style="{PARAGRAPH}">{inline}</p>'

    def children(self, nodes, wrap_inline=True):
        result, pending = [], []
        for node in nodes:
            if (isinstance(node, str) and not PLACEHOLDER.fullmatch(node.strip())) or (isinstance(node, Node) and node.tag in INLINE):
                pending.append(node)
                continue
            if pending:
                if text_of(pending).strip():
                    inline = self.inline(pending)
                    result.append(f'<p style="{PARAGRAPH}">{inline}</p>' if wrap_inline else inline)
                pending = []
            result.append(self.block(node))
        if text_of(pending).strip():
            inline = self.inline(pending)
            result.append(f'<p style="{PARAGRAPH}">{inline}</p>' if wrap_inline else inline)
        return "".join(result)

    def article(self, blocks):
        result = f'<section style="{BODY}">' + self.children(blocks) + "</section>"
        if self.used != self.images.keys():
            raise invalid("有图片没有对应的正文占位符", image_ids=sorted(self.images.keys() - self.used))
        if len(result) >= 20_000 or len(result.encode()) >= 1_000_000:
            raise invalid("排版后的 HTML 超过微信草稿正文上限")
        return result


@dataclass
class ArticleImage:
    filename: str
    description: str
    caption: str
    mime: str
    data: bytes


@dataclass
class Cover:
    filename: str
    mime: str
    data: bytes
    width: int
    height: int

    def crop(self, ratio):
        fraction_x = min(1, self.height * ratio / self.width)
        fraction_y = min(1, self.width / (self.height * ratio))
        coordinates = ((1 - fraction_x) / 2, (1 - fraction_y) / 2,
                       (1 + fraction_x) / 2, (1 + fraction_y) / 2)
        return "_".join(f"{value:.6f}".rstrip("0").rstrip(".") for value in coordinates)

    def preview(self):
        from PIL import Image, ImageOps
        with Image.open(io.BytesIO(self.data)) as image:
            image = ImageOps.exif_transpose(image)
            image.thumbnail((900, 420))
            output = io.BytesIO()
            if "A" in image.getbands() or "transparency" in image.info:
                background = Image.new("RGB", image.size, "white")
                rgba = image.convert("RGBA")
                background.paste(rgba, mask=rgba.getchannel("A"))
                image = background
            image.convert("RGB").save(output, "JPEG", quality=90)
        return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")


@dataclass
class PreparedArticle:
    title: str
    key: str
    blocks: list
    images: dict
    digest: str
    template: str
    cover: Cover | None = None


def inspect_image(filename, data, image_id, *, cover=False):
    from PIL import Image, UnidentifiedImageError

    def error(message):
        return invalid(message, image_id=image_id, stage="cover_validation" if cover else "image_validation")

    if len(data) > MAX_IMAGE:
        raise size_error(filename, len(data), MAX_IMAGE, image_id=image_id,
                         stage="cover_validation" if cover else "image_validation")
    if not data:
        raise error(f"图片「{filename}」为空文件")
    expected = "PNG" if filename.lower().endswith(".png") else "JPEG"
    try:
        with Image.open(io.BytesIO(data), formats=["PNG", "JPEG"]) as picture:
            if picture.format != expected:
                raise error(f"图片「{filename}」的实际格式与扩展名不符")
            if picture.width * picture.height > 20_000_000:
                raise error(f"图片「{filename}」实际 {picture.width}×{picture.height} 像素，"
                            "允许最大 20,000,000 像素")
            if getattr(picture, "is_animated", False):
                raise error("正文图片须为静态 JPG 或 PNG")
            picture.verify()
        with Image.open(io.BytesIO(data), formats=["PNG", "JPEG"]) as picture:
            picture.load()
            width, height = picture.size
            orientation = picture.getexif().get(274, 1) if cover else 1
    except (OSError, SyntaxError, ValueError, UnidentifiedImageError, Image.DecompressionBombError):
        raise error("图片内容损坏或格式不正确") from None
    mime = "image/png" if expected == "PNG" else "image/jpeg"
    if not cover:
        return mime
    if orientation in (5, 6, 7, 8):
        width, height = height, width
    if width < 900 or height < 380 or abs(width / height / 2.35 - 1) > 0.02:
        raise error("封面须接近 2.35:1（容差 2%），至少 900×380 像素，推荐 1792×763")
    return Cover(filename, mime, data, width, height)


def image_for_wechat(image, limit):
    """Create an upload copy only when WeChat requires it, keeping original bytes intact."""
    from PIL import Image, ImageOps
    with Image.open(io.BytesIO(image.data)) as source:
        rotated_cover = isinstance(image, Cover) and source.getexif().get(274, 1) != 1
        if len(image.data) <= limit and not rotated_cover:
            return image
        picture = ImageOps.exif_transpose(source)
        if image.mime == "image/png":
            output = io.BytesIO()
            picture.save(output, "PNG", optimize=True)
            if len(output.getvalue()) <= limit:
                return replace(image, data=output.getvalue())
        if "A" in picture.getbands() or "transparency" in picture.info:
            rgba = picture.convert("RGBA")
            rgb = Image.new("RGB", picture.size, "white")
            rgb.paste(rgba, mask=rgba.getchannel("A"))
            picture = rgb
        else:
            picture = picture.convert("RGB")
        for _ in range(16):
            for quality in (95, 92, 90, 85, 80, 75):
                output = io.BytesIO()
                picture.save(output, "JPEG", quality=quality, subsampling=0)
                data = output.getvalue()
                if len(data) <= limit:
                    return replace(image, data=data, mime="image/jpeg",
                                   filename=image.filename.rsplit(".", 1)[0] + ".jpg")
            width, height = picture.size
            if max(width, height) <= 320:
                break
            picture = picture.resize((max(1, round(width * .8)), max(1, round(height * .8))),
                                     Image.Resampling.LANCZOS)
    raise size_error(image.filename, len(image.data), limit, stage="image_processing")


def read_parts(content_type, data):
    if not re.fullmatch(r'multipart/form-data;\s*boundary=(?:"[A-Za-z0-9_+./:=? -]{1,70}"|[A-Za-z0-9_+./:=?-]{1,70})', content_type, re.I):
        raise ImportErrorV2("unsupported_media_type", "请选择 multipart/form-data 文件上传", 415)
    parsed = BytesParser(policy=policy.default).parsebytes(
        b"Content-Type: " + content_type.encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + data
    )
    if not parsed.is_multipart() or parsed.defects:
        raise invalid("文件上传格式不完整")
    parts = {}
    for part in parsed.iter_parts():
        if len(parts) >= 13 or part.defects or part.is_multipart() or part.get_content_disposition() != "form-data":
            raise invalid("上传字段数量过多或格式不正确")
        name = part.get_param("name", header="content-disposition")
        if not name or name in parts:
            raise invalid("上传字段缺少名称或重复")
        if part.get("Content-Transfer-Encoding"):
            raise invalid("文件须使用原始字节上传")
        parts[name] = part.get_payload(decode=True)
        if name == "package" and len(parts[name]) > MAX_PACKAGE:
            raise size_error(part.get_filename() or "图文 ZIP", len(parts[name]), MAX_PACKAGE)
    return parts


class LayoutParser(ArticleParser):
    """Convert standalone HTML packages to the existing V2.2 input format."""

    aliases = {"main": "article", "a": "span", "figure": "section", "figcaption": "p"}

    def __init__(self):
        super().__init__()
        self.images = {}
        self.small_paragraphs = set()
        self.titles = []

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            fields = dict(attrs)
            if len(fields) != len(attrs) or fields.keys() - {"src", "alt", "style", "width", "height", "class"}:
                raise invalid("正文图片含不支持或重复的属性")
            path = (fields.get("src") or "").removeprefix("./")
            if not IMAGE_NAME.fullmatch(path):
                raise invalid("正文图片须引用包内 images/ 下的 JPG 或 PNG 文件")
            if len(self.images) >= 10:
                raise invalid("正文配图最多 10 张")
            image_id = f"img{len(self.images) + 1}"
            self.images[image_id] = {"id": image_id, "file": path, "description": fields.get("alt") or ""}
            self.stack[-1].children.append(Node("img", image_id))
            return
        if tag == "a":
            # Retain visible source text only. Never fetch or emit the URL.
            attrs = [(k, v) for k, v in attrs if k not in {"href", "target", "rel"}]
        mapped = self.aliases.get(tag, tag)
        super().handle_starttag(mapped, attrs)
        if mapped in VOID:
            return
        node = self.stack[-1]
        node.tag = tag  # Check original opening/closing pairs before conversion.
        if tag in ("title", "h1"):
            self.titles.append(node)
        if tag == "p" and re.search(r"(?:^|;)\s*font-size\s*:\s*1[0-4]px\s*(?:;|$)", dict(attrs).get("style") or "", re.I):
            self.small_paragraphs.add(id(node))

    def handle_startendtag(self, tag, attrs):
        if tag == "img":
            return self.handle_starttag(tag, attrs)
        super().handle_startendtag(tag, attrs)

    def serialize(self, node):
        if isinstance(node, str):
            if "{{image:" in node:
                raise invalid("使用图片占位符时请同时提供 manifest.json")
            return html.escape(node)
        if node.tag == "img":
            return "{{image:" + node.role + "}}"
        if node.tag in VOID:
            return f"<{node.tag}>"
        tag = self.aliases.get(node.tag, node.tag)
        children = node.children
        if tag in ("section", "div"):
            items = [n for n in children if not isinstance(n, str) or n.strip()]
            if (len(items) == 2 and isinstance(items[0], Node) and items[0].tag == "img"
                    and isinstance(items[1], Node) and (items[1].tag == "figcaption" or id(items[1]) in self.small_paragraphs)
                    and all(isinstance(n, str) for n in items[1].children)):
                self.images[items[0].role]["caption"] = text_of(items[1].children).strip()
                children = items[:1]
        content = "".join(self.serialize(child) for child in children)
        if tag in HEADINGS - {"h1"}:
            content = re.sub(r"^\s*[一二三四五六七八九十百]+、\s*", "", content)
        role = f' data-role="{node.role}"' if node.role else ""
        return f"<{tag}{role}>{content}</{tag}>"


def normalize_layout(parts):
    try:
        source = parts["article.html"].decode("utf-8-sig")
    except UnicodeError:
        raise invalid("article.html 须使用 UTF-8 编码") from None
    parser = LayoutParser()
    parser.feed(source)
    parser.close()
    if len(parser.stack) != 1:
        raise invalid("HTML 标签未正确闭合")
    titles = {" ".join(text_of(n.children).split()) for n in parser.titles}
    titles.discard("")
    if len(titles) != 1:
        raise invalid("未提供 manifest.json，请在 article.html 中填写一致的 title 或 h1 标题")
    normalized = "".join(parser.serialize(n) for n in parser.root.children).encode()
    metadata = {"title": titles.pop(), "template": "2.2", "images": list(parser.images.values())}
    referenced = {entry["file"] for entry in metadata["images"]}
    covers = [name for name in parts if name.removeprefix("images/") in COVER_FILES]
    if referenced.intersection(covers):
        raise invalid("封面与正文图片请分开命名，正文图片不能使用 cover 文件名")
    if len(covers) > 1:
        raise invalid("找到多个候选封面，请只保留一张 cover.jpg、cover.jpeg 或 cover.png")
    if covers:
        filename = covers[0].removeprefix("images/")
        parts[filename] = parts.pop(covers[0])
        metadata["cover"] = {"file": filename}
    for name in referenced:
        if name not in parts:
            raise invalid(f"正文引用的图片「{name}」缺失", filename=name)
    parts["article.html"] = normalized
    # Stable across repacking, file order and changes to the ignored readme.
    identity = [metadata, [(name, hashlib.sha256(parts[name]).hexdigest()) for name in sorted(parts)]]
    metadata["idempotency_key"] = "layout-" + hashlib.sha256(json.dumps(identity).encode()).hexdigest()
    parts["manifest.json"] = json.dumps(metadata, ensure_ascii=False).encode()
    return parts


def package_files(data):
    if len(data) > MAX_PACKAGE:
        raise size_error("图文 ZIP", len(data), MAX_PACKAGE)
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            members = archive.infolist()
            if len(members) > 14:
                raise invalid("ZIP 内最多允许 14 个条目")
            total = sum(item.file_size for item in members)
            if total > MAX_UNPACKED:
                raise size_error("ZIP 解压后全部文件", total, MAX_UNPACKED)
            names = {member.filename for member in members}
            if len(names) != len(members):
                raise invalid("ZIP 内不能包含重复名称")
            layout = "article.html" in names and "manifest.json" not in names
            result = {}
            for member in members:
                name = member.filename
                if member.orig_filename != name:
                    raise invalid("ZIP 内含无效的文件路径")
                if (member.external_attr >> 16) & 0o170000 == 0o120000:
                    raise invalid("ZIP 内不允许符号链接")
                if member.flag_bits & 1:
                    raise invalid(f"文件「{name}」已加密，请使用未加密的 ZIP", filename=name)
                if member.is_dir() and name == "images/" and not member.file_size:
                    continue
                note = layout and name in {"使用说明.txt", "README.txt"}
                if not note and name not in {"manifest.json", "article.html"} | COVER_FILES and not IMAGE_NAME.fullmatch(name):
                    raise invalid(f"ZIP 含不支持的文件「{name}」，请核对图文包目录和文件名", filename=name)
                limit = 32_768 if note or name == "manifest.json" else MAX_HTML if name == "article.html" else MAX_IMAGE
                if member.file_size > limit:
                    raise size_error(name, member.file_size, limit)
                with archive.open(member) as item:
                    result[name] = item.read(limit + 1)
                if len(result[name]) > limit:
                    raise size_error(name, len(result[name]), limit)
                if sum(map(len, result.values())) > MAX_UNPACKED:
                    raise size_error("ZIP 解压后全部文件", sum(map(len, result.values())), MAX_UNPACKED)
            if layout:
                result.pop("使用说明.txt", None)
                result.pop("README.txt", None)
                return normalize_layout(result)
            return result
    except (zipfile.BadZipFile, zlib.error, OSError, NotImplementedError, RuntimeError, EOFError):
        raise invalid("ZIP 无法读取，请使用未加密的标准 ZIP") from None


def prepare(parts):
    try:
        manifest = parts.pop("manifest.json")
        if len(manifest) > 32_768:
            raise size_error("manifest.json", len(manifest), 32_768)
        metadata = json.loads(manifest.decode("utf-8-sig"))
        source_data = parts.pop("article.html")
        if len(source_data) > MAX_HTML:
            raise size_error("article.html", len(source_data), MAX_HTML)
        source = source_data.decode("utf-8-sig")
    except (KeyError, UnicodeError, ValueError):
        raise invalid("需要 UTF-8 编码的 manifest.json 和 article.html") from None
    if not isinstance(metadata, dict):
        raise invalid("manifest.json 须为 JSON 对象")
    title = metadata.get("title")
    key = metadata.get("idempotency_key")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 32 or any(ord(ch) < 32 for ch in title.strip()):
        raise invalid("公众号标题须为 1–32 个字符")
    title = title.strip()
    template = metadata.get("template")
    if template not in ("2.1", "2.2"):
        raise invalid("模板编号须为 2.1 或 2.2")
    if not isinstance(key, str) or not IDEMPOTENCY_KEY.fullmatch(key):
        raise invalid("防重复标识须为 8–128 位字母、数字、点、横线或下划线")
    listing = metadata.get("images")
    if not isinstance(listing, list) or len(listing) > 10:
        raise invalid("images 须为数组，最多 10 张")
    images = {}
    for entry in listing:
        if not isinstance(entry, dict):
            raise invalid("图片清单格式不正确")
        image_id, filename = entry.get("id"), entry.get("file")
        if not isinstance(image_id, str) or not IMAGE_ID.fullmatch(image_id) or image_id in images:
            raise invalid("图片 ID 缺失、无效或重复")
        if not isinstance(filename, str) or not IMAGE_NAME.fullmatch(filename):
            raise invalid("图片文件须位于 images/，格式为 JPG 或 PNG", image_id=image_id)
        description, caption = entry.get("description", ""), entry.get("caption", "")
        if any(not isinstance(value, str) or len(value) > 250 for value in (description, caption)):
            raise invalid("图片说明和配文各最多 250 字", image_id=image_id)
        if filename not in parts:
            raise invalid("图片文件缺失或被重复使用", image_id=image_id)
        data = parts.pop(filename)
        mime = inspect_image(filename, data, image_id)
        images[image_id] = ArticleImage(filename, description, caption, mime, data)
    cover = None
    if "cover" in metadata:
        value = metadata["cover"]
        filename = value.get("file") if isinstance(value, dict) else None
        if not isinstance(filename, str) or filename not in COVER_FILES:
            raise invalid("cover.file 须为根目录的 cover.jpg、cover.jpeg 或 cover.png", stage="cover_validation")
        if filename not in parts:
            raise invalid("清单中的封面文件缺失", stage="cover_validation")
        cover_data = parts.pop(filename)
        cover = inspect_image(filename, cover_data, "cover", cover=True)
    if parts:
        name = next(iter(parts))
        raise invalid(f"文件「{name}」未被正文或清单引用，请检查文件名和图片位置", filename=name)
    blocks = parse_article(source, title)
    canonical = Renderer(images, {}).article(blocks)
    fingerprint = [title, canonical, sorted(
        (name, hashlib.sha256(item.data).hexdigest()) for name, item in images.items()
    )]
    if cover:
        fingerprint.append({"cover": hashlib.sha256(cover_data).hexdigest()})
    digest = hashlib.sha256(json.dumps(fingerprint, ensure_ascii=False).encode()).hexdigest()
    return PreparedArticle(title, key, blocks, images, digest, template, cover)


class DraftJobs:
    def __init__(self, database):
        self.database = database

    def reserve(self, key, digest):
        run_id = secrets.token_hex(8)
        with closing(sqlite3.connect(self.database, timeout=5)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS draft_jobs (
                key TEXT PRIMARY KEY, digest TEXT NOT NULL, state TEXT NOT NULL,
                media_id TEXT, run_id TEXT NOT NULL)""")
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute("SELECT digest,state,media_id,run_id FROM draft_jobs WHERE key=?", (key,)).fetchone()
            if not existing:
                db.execute("INSERT INTO draft_jobs VALUES (?, ?, 'uploading', NULL, ?)", (key, digest, run_id))
                return run_id, None
            old_digest, state, media_id, old_run = existing
            if old_digest != digest:
                raise ImportErrorV2("idempotency_conflict", "同一防重复标识对应了不同的内容", 409)
            if state == "saved":
                return old_run, media_id
            if state == "retryable":
                db.execute("UPDATE draft_jobs SET state='uploading', run_id=? WHERE key=?", (run_id, key))
                return run_id, None
            error = "result_unknown" if state in {"submitting", "unknown"} else "import_in_progress"
            raise ImportErrorV2(error, "该请求正在处理或需要到公众号草稿箱核对，请勿换标识重提", 409, request_id=old_run)

    def set_state(self, key, run_id, state, media_id=None):
        with closing(sqlite3.connect(self.database, timeout=5)) as db, db:
            db.execute("UPDATE draft_jobs SET state=?, media_id=? WHERE key=? AND run_id=?",
                       (state, media_id, key, run_id))


class ImportPreviews:
    """Short-lived validated ZIPs, scoped to the workbench login that uploaded them."""

    ttl = 20 * 60

    def __init__(self, database):
        self.database = database

    def put(self, owner, package):
        identifier = secrets.token_urlsafe(24)
        expires = int(time.time()) + self.ttl
        with closing(sqlite3.connect(self.database, timeout=5)) as db, db:
            db.execute("PRAGMA secure_delete=ON")
            db.execute("""CREATE TABLE IF NOT EXISTS import_previews (
                identifier TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL, package BLOB NOT NULL)""")
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM import_previews WHERE expires <= ?", (int(time.time()),))
            count, total = db.execute("SELECT COUNT(*),coalesce(SUM(length(package)),0) FROM import_previews").fetchone()
            if count >= 32 or total + len(package) > 40 * 1024 * 1024:
                raise ImportErrorV2("preview_busy", "预览空间暂满，请稍后再试", 429)
            db.execute("INSERT INTO import_previews VALUES (?, ?, ?, ?)", (identifier, owner, expires, package))
        return identifier

    def get(self, owner, identifier):
        if not isinstance(identifier, str) or not re.fullmatch(r"[A-Za-z0-9_-]{32}", identifier):
            raise invalid("预览编号无效")
        if not self.database.is_file():
            raise ImportErrorV2("preview_expired", "预览已过期，请重新选择原 ZIP", 404)
        with closing(sqlite3.connect(self.database, timeout=5)) as db, db:
            db.execute("PRAGMA secure_delete=ON")
            now = int(time.time())
            db.execute("DELETE FROM import_previews WHERE expires <= ?", (now,))
            row = db.execute("SELECT package FROM import_previews WHERE identifier=? AND owner=?",
                             (identifier, owner)).fetchone()
        if row is None:
            raise ImportErrorV2("preview_expired", "预览已过期或登录已切换，请重新选择原 ZIP", 404)
        return row[0]


def safe_image_url(value):
    if not isinstance(value, str) or len(value) > 1024:
        return None
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme in {"http", "https"} and parsed.netloc in {"mmbiz.qpic.cn", "mmbiz.qlogo.cn"} and parsed.path:
        return urllib.parse.urlunsplit(("https", parsed.netloc, parsed.path, parsed.query, ""))
    return None


def wechat_reason(code):
    return {
        40001: "微信调用凭据无效", 40014: "微信调用凭据无效", 42001: "微信调用凭据过期",
        40004: "微信不接受该图片格式", 40006: "图片超过微信大小限制",
        40164: "服务器 IP 不在微信白名单", 45002: "内容超过微信长度限制",
        45009: "超过微信接口调用额度", 48001: "公众号未获该接口权限",
    }.get(code, "")


def execute(parts, jobs, upload, submit, known_rejection, upload_cover=None, *, require_cover=False):
    draft = prepare(parts)
    if require_cover and not draft.cover:
        raise invalid("这个公众号尚未设置预设封面，请上传带专属封面的 ZIP", stage="cover_validation")
    title, key, blocks, images, digest = draft.title, draft.key, draft.blocks, draft.images, draft.digest
    cover_result = {}
    if draft.template == "2.2" or draft.cover:
        cover_result["cover_source"] = "custom" if draft.cover else "preset"
    request_id, saved = jobs.reserve(key, digest)
    if saved:
        return {"status": "saved", "media_id": saved, "request_id": request_id, "duplicate": True,
                "images": len(images), **cover_result}
    urls = {}
    try:
        for image_id, image in images.items():
            try:
                urls[image_id] = safe_image_url(upload(image))
                if not urls[image_id]:
                    raise ValueError("invalid_wechat_image_url")
            except (known_rejection, OSError, ValueError) as exc:
                LOGGER.warning("request=%s stage=image_upload", request_id)
                code = exc.code if isinstance(exc, known_rejection) else None
                reason = wechat_reason(code) if isinstance(code, int) else ""
                if not reason:
                    reason = "微信未返回有效图片地址" if isinstance(exc, ValueError) else "微信接口请求失败"
                raise ImportErrorV2("image_upload_failed", reason + "，未创建草稿", 502,
                                    stage="image_upload", image_id=image_id, wechat_code=code,
                                    request_id=request_id) from None
        content = Renderer(images, urls).article(blocks)
        cover_id = None
        if draft.cover:
            try:
                cover_id = upload_cover(draft.cover) if upload_cover else None
                if not isinstance(cover_id, str) or not cover_id:
                    raise ValueError("missing_cover_media_id")
            except (known_rejection, OSError, ValueError) as exc:
                LOGGER.warning("request=%s stage=cover_upload", request_id)
                code = exc.code if isinstance(exc, known_rejection) else None
                reason = wechat_reason(code) if isinstance(code, int) else ""
                if not reason:
                    reason = "微信未返回有效封面素材编号" if isinstance(exc, ValueError) else "微信封面素材接口请求失败"
                raise ImportErrorV2("cover_upload_failed", reason + "，未创建草稿", 502,
                                    stage="cover_upload", wechat_code=code, request_id=request_id) from None
    except ImportErrorV2:
        jobs.set_state(key, request_id, "retryable")
        raise
    jobs.set_state(key, request_id, "submitting")
    try:
        if draft.cover:
            media_id = submit(title, content, cover_id=cover_id, cover=draft.cover)
        else:
            media_id = submit(title, content)
        if not isinstance(media_id, str) or not media_id:
            raise ValueError("missing_media_id")
    except (known_rejection, OSError, ValueError) as exc:
        code = exc.code if isinstance(exc, known_rejection) else None
        LOGGER.warning("request=%s stage=draft_add", request_id)
        if isinstance(code, int) and not isinstance(code, bool) and code > 0:
            jobs.set_state(key, request_id, "retryable")
            raise ImportErrorV2("wechat_draft_rejected", wechat_reason(code) or "微信拒绝创建草稿", 502, stage="draft_add",
                                wechat_code=code, request_id=request_id) from None
        jobs.set_state(key, request_id, "unknown")
        raise ImportErrorV2("result_unknown", "微信回执不明确，请先到公众号草稿箱核对", 502,
                            stage="draft_add", request_id=request_id) from None
    jobs.set_state(key, request_id, "saved", media_id)
    LOGGER.info("request=%s stage=saved", request_id)
    return {"status": "saved", "media_id": media_id, "request_id": request_id, "duplicate": False,
            "images": len(images), **cover_result}
