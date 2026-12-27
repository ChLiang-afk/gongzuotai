#!/usr/bin/env python3
"""Build an atomic, baseline-aware article discovery snapshot for lowfan.json."""

import argparse
import html
import json
import math
import os
import random
import re
import statistics
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urljoin, urlparse

import requests
from bs4 import BeautifulSoup

CST = timezone(timedelta(hours=8))
KEYWORDS = ("房贷", "贷款", "征信", "经营贷", "公积金", "信用卡", "负债", "逾期")
LARGE_ACCOUNTS = (
    "人民日报", "新华社", "央视", "新华网", "中国新闻网", "中国日报", "光明网",
    "澎湃新闻", "界面新闻", "财联社", "北京日报", "虎嗅", "36氪", "第一财经", "21世纪经济报道"
)
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
TIMEOUT = 18
MAX_AGE_DAYS = 14
BASELINE_ALPHA = 0.35


def clean(value):
    text = BeautifulSoup(html.unescape(str(value or "")), "html.parser").get_text(" ", strip=True)
    return re.sub(r"\s+", " ", text).strip()


def image_url(value):
    value = html.unescape(str(value or "")).strip()
    if value.startswith("//"):
        value = "https:" + value
    if value.startswith("http://"):
        value = "https://" + value[7:]
    return value if value.startswith("https://") else ""


def is_large(author):
    return any(name in author for name in LARGE_ACCOUNTS)


def infer_domain(title, keyword=""):
    text = f"{title} {keyword}"
    if any(k in text for k in ("房贷", "经营贷", "公积金", "征信", "利率", "银行", "金融", "负债", "理财")):
        return "财经"
    if any(k in text for k in ("创业", "小店", "商业", "副业", "营收")):
        return "商业"
    if any(k in text for k in ("AI", "模型", "代码", "工具", "科技")):
        return "科技"
    if any(k in text for k in ("职场", "简历", "裁员", "加薪")):
        return "职场"
    return "其他"


def compute_baseline(history_reads, alpha=BASELINE_ALPHA):
    valid = [max(0, int(x)) for x in (history_reads or []) if isinstance(x, (int, float)) and x > 0]
    if not valid:
        return {"median": 500, "mean": 500, "baseline": 500}
    med = statistics.median(valid)
    avg = statistics.mean(valid)
    baseline = max(1, round(max(med, avg * alpha)))
    return {"median": round(med), "mean": round(avg), "baseline": baseline}


def fresh(date_value, now):
    try:
        dt = datetime.fromisoformat(str(date_value).replace(" ", "T")).replace(tzinfo=CST)
    except (TypeError, ValueError):
        return False
    return now - timedelta(days=MAX_AGE_DAYS) <= dt <= now + timedelta(days=1)


def parse_sogou(page, keyword, now):
    soup = BeautifulSoup(page, "html.parser")
    if "请输入验证码" in page or "antispider" in page or "访问过于频繁" in page:
        raise ValueError("Sogou anti-bot page")
    result = []
    for li in soup.select("ul.news-list > li"):
        title_link = li.select_one("div.txt-box h3 a")
        author_node = li.select_one("span.all-time-y2")
        if not title_link or not author_node:
            continue
        title = clean(title_link)
        author = clean(author_node)
        if not title or is_large(author):
            continue
        stamp = re.search(r"timeConvert\(['\"](\d{10})['\"]\)", str(li))
        if not stamp:
            continue
        date = datetime.fromtimestamp(int(stamp.group(1)), CST).strftime("%Y-%m-%d %H:%M")
        if not fresh(date, now):
            continue
        link = urljoin("https://weixin.sogou.com", html.unescape(title_link.get("href", "")))
        if not link.startswith("https://weixin.sogou.com/link?"):
            continue
        img = li.select_one("div.img-box img")
        summary = li.select_one("p.txt-info")
        result.append({
            "source": "微信搜索",
            "title": title,
            "author": author,
            "account": author,
            "domain": infer_domain(title, keyword),
            "published_at": date,
            "url": link,
            "image": image_url(img.get("src") if img else ""),
            "summary": clean(summary)[:180] if summary else "",
            "read_count": None,
            "keyword": keyword,
            "isOriginal": True,
            "followers_verified": False,
        })
    return result


def embedded_cards(page):
    for script in re.findall(r"<script\b[^>]*>(.*?)</script>", page, re.I | re.S):
        if "article_url" not in script or "data:" not in script:
            continue
        pos = script.find("data:") + len("data:")
        try:
            card, _ = json.JSONDecoder().raw_decode(script[pos:].lstrip())
        except (ValueError, TypeError):
            continue
        if isinstance(card, dict):
            yield card


def parse_toutiao(page, keyword, now):
    result = []
    for card in embedded_cards(page):
        candidates = card.get("display") if isinstance(card.get("display"), list) else [card]
        for item in candidates:
            if not isinstance(item, dict) or item.get("has_video") is not False:
                continue
            url = str(item.get("article_url") or "")
            host = urlparse(url).hostname or ""
            if host not in ("toutiao.com", "www.toutiao.com", "article.zlink.toutiao.com"):
                continue
            title = clean(item.get("title") or card.get("title"))
            author = clean(item.get("media_name") or card.get("media_name"))
            date = str(item.get("datetime") or card.get("datetime") or "")[:16]
            if not title or not author or is_large(author) or not fresh(date, now):
                continue
            try:
                reads = int(item.get("read_count") or 0)
            except (ValueError, TypeError):
                reads = 0
            result.append({
                "source": "今日头条",
                "title": title,
                "author": author,
                "account": author,
                "domain": infer_domain(title, keyword),
                "published_at": date,
                "url": url,
                "image": image_url(item.get("image_url")),
                "summary": clean(item.get("abstract") or item.get("summary") or card.get("summary"))[:180],
                "read_count": reads,
                "reads": reads,
                "keyword": keyword,
                "isOriginal": True,
                "followers_verified": False,
            })
    return result


def fetch(session, url):
    response = session.get(
        url,
        headers={"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9", "Referer": "https://www.sogou.com/"},
        timeout=TIMEOUT,
    )
    response.raise_for_status()
    if not response.text.strip():
        raise ValueError("empty response body")
    return response.text


def atomic_write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(payload, stream, ensure_ascii=False, separators=(",", ":"))
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def article_key(item):
    return (item["source"], item.get("author",""), re.sub(r"\W+", "", item["title"]), item.get("published_at","")[:10])


def enrich_with_baseline(articles, history_path, now):
    # Keep one observation per hour and one baseline value per distinct article.
    stamp = int(now.timestamp())
    try:
        saved = json.loads(history_path.read_text(encoding="utf-8"))
        history = {k:v for k,v in saved.items() if v["last"] >= stamp - 90*86400}
    except (ValueError, TypeError, AttributeError, KeyError, OSError):
        history = {}
    def identity(item):
        return json.dumps(article_key(item), ensure_ascii=False)
    for it in articles:
        ident = identity(it)
        value = it.get("read_count")
        record = history.get(ident)
        if it.pop("_observed", False) and isinstance(value,int) and value > 0:
            record = history.setdefault(ident, {"author":article_key(it)[:2],"samples":[]})
            samples = [x for x in record["samples"] if stamp-27*3600 <= x[0] and x[0]//3600 != stamp//3600]
            record.update(last=stamp, reads=value, samples=samples+[[stamp,value]])
        it["growth24"] = None
        it["observedAt"] = ""
        if record:
            it["read_count"] = record["reads"]
            last = record["last"]
            it["observedAt"] = datetime.fromtimestamp(last, CST).strftime("%Y-%m-%d %H:%M")
            near = [x for x in record["samples"] if 23*3600 <= last-x[0] <= 25*3600]
            if near and stamp-last <= 2*3600:
                old = min(near,key=lambda x:abs(last-x[0]-86400))
                it["growth24"] = record["reads"]-old[1]
    by_author = {}
    for ident,row in history.items():
        by_author.setdefault(tuple(row["author"]),[]).append((row["last"],ident,row["reads"]))
    for it in articles:
        ident = identity(it)
        other = by_author.get(article_key(it)[:2],[]) if it.get("author") else []
        series = [v for _,key,v in sorted(other,reverse=True) if key != ident][:30]
        baseline = compute_baseline(series)["baseline"] if series else None
        reads = it.get("read_count") or 0
        ratio = round(reads / baseline,1) if reads and baseline else None
        it.update(history90d=series, baseline=baseline, reads=reads, surgeRatio=ratio,
                  hotScore=round(math.log2(1+(ratio or 0))*18+math.log10(1+reads)*8,1),
                  snapshotDate=now.strftime("%Y-%m-%d"))
    atomic_write_json(history_path,history)


def collect(output, now, sleep=True):
    session = requests.Session()
    by_source = {"微信搜索": [], "今日头条": []}
    success = {"微信搜索": 0, "今日头条": 0}
    errors = []
    search_pause = ""

    for keyword in KEYWORDS:
        for page_no in (1, 2):
            if search_pause:
                break
            url = f"https://weixin.sogou.com/weixin?type=2&ie=utf8&query={quote(keyword)}&page={page_no}"
            try:
                found = parse_sogou(fetch(session, url), keyword, now)
                by_source["微信搜索"].extend(found)
                success["微信搜索"] += 1
            except (requests.RequestException, ValueError) as exc:
                if str(exc) == "Sogou anti-bot page" or getattr(getattr(exc, "response", None), "status_code", 0) in (403, 429):
                    search_pause = "来源限制访问，本轮暂停"
                elif str(exc) == "empty response body":
                    search_pause = "来源返回空数据，本轮暂停"
                errors.append(f"微信搜索 {keyword}/{page_no}: {search_pause or type(exc).__name__}")
            if sleep:
                time.sleep(random.uniform(1.5, 3.5))

        url = f"https://so.toutiao.com/search?keyword={quote(keyword)}"
        try:
            found = parse_toutiao(fetch(session, url), keyword, now)
            by_source["今日头条"].extend(found)
            success["今日头条"] += 1
        except (requests.RequestException, ValueError) as exc:
            errors.append(f"今日头条 {keyword}: {type(exc).__name__}")

    old = {}
    if output.exists():
        try:
            old = json.loads(output.read_text(encoding="utf-8"))
        except (ValueError, OSError):
            old = {}
    if not isinstance(old, dict):
        old = {}
    old_items = old.get("articles", [])

    for source in by_source:
        for it in by_source[source]:
            it["_observed"] = True
        by_source[source].extend(
            item for item in old_items
            if item.get("source") == source and fresh(item.get("published_at"), now)
        )

    seen = set()
    articles = []
    for item in sorted(sum(by_source.values(), []), key=lambda x: (x["published_at"], bool(x.get("_observed")), x.get("read_count") or 0), reverse=True):
        key = article_key(item)
        if key in seen:
            continue
        seen.add(key)
        articles.append(item)

    if not articles:
        raise RuntimeError("No fresh articles; existing snapshot preserved")
    articles = articles[:200]

    history_path = output.parent / "data" / "article_observations_v2.json"
    enrich_with_baseline(articles, history_path, now)

    previous_success = old.get("source_last_success", {})
    source_last_success = {
        source: (now.isoformat(timespec="seconds") if success[source] else previous_success.get(source, old.get("generated_at", "")))
        for source in by_source
    }
    payload = {
        "generated_at": now.isoformat(timespec="seconds"),
        "article_count": len(articles),
        "image_count": sum(bool(item.get("image")) for item in articles),
        "source_success": success,
        "source_notes": {"微信搜索": search_pause} if search_pause else {},
        "source_last_success": source_last_success,
        "articles": articles,
    }
    atomic_write_json(output, payload)
    print(f"saved {len(articles)} articles, {payload['image_count']} images; requests: {success}; errors: {len(errors)}")
    for error in errors:
        print(error, file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "lowfan.json")
    parser.add_argument("--no-sleep", action="store_true", help="Skip sleep for local fixture tests")
    args = parser.parse_args()
    if "--output" in sys.argv or args.no_sleep:
        collect(args.output, datetime.now(CST), sleep=not args.no_sleep)
    else:
        print("Low-follower discovery retired. No automatic collection.")
