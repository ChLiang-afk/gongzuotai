#!/usr/bin/env python3
"""Turn the hourly hotspot snapshot into reviewable, source-linked story briefs."""

import argparse
import json
import os
import re
import tempfile
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
if __package__:
    from .credit_policy import scope, NOISE
else:
    from credit_policy import scope, NOISE
from fetch_hot import categorize_fin_title, daily_finance, usable_snapshot

CST = timezone(timedelta(hours=8))
TERMS = ("房贷", "贷款", "征信", "经营贷", "公积金", "信用卡", "负债", "逾期", "利率", "LPR", "担保", "税贷", "消费贷")
EXCLUDE = ("彩票", "赌博", "代孕", "明星", "演员", "去世", "死亡", "感染", "脱发")
PLATFORM_SEARCH = {
    "微博": "https://s.weibo.com/weibo?q=", "知乎": "https://www.zhihu.com/search?type=content&q=",
    "抖音": "https://www.douyin.com/search/", "今日头条": "https://www.toutiao.com/search/?keyword=",
    "百度": "https://www.baidu.com/s?wd=", "小红书": "https://www.xiaohongshu.com/search_result?keyword=",
    "哔哩哔哩": "https://search.bilibili.com/all?keyword=", "快手": "https://www.kuaishou.com/search/video?searchKey=",
    "微信": "https://weixin.sogou.com/weixin?type=2&query=", "雪球": "https://xueqiu.com/k?q=",
    "新浪财经": "https://search.sina.com.cn/?q=", "虎嗅": "https://www.huxiu.com/search.html?s=",
}


def relevant(title):
    text = title.lower()
    return any(term.lower() in text for term in TERMS) and not any(term in text for term in EXCLUDE)


def _find_balanced_span(text, start_idx):
    stack = []
    in_string = False
    escape = False
    for i in range(start_idx, len(text)):
        ch = text[i]
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = True
        elif ch in ('"', "'"):
            if not in_string:
                in_string = ch
            elif in_string == ch:
                in_string = False
        elif not in_string:
            if ch in ("[", "{"):
                stack.append(ch)
            elif ch in ("]", "}"):
                if not stack:
                    return -1
                last = stack.pop()
                if (ch == "]" and last != "[") or (ch == "}" and last != "{"):
                    return -1
                if not stack:
                    return i + 1
    return -1


def read_platforms(page):
    if page.lstrip().startswith("{"):
        return json.loads(page)["platforms"]
    start_idx = page.find("var HOT_PLATFORMS")
    if start_idx == -1:
        raise ValueError("HOT_PLATFORMS snapshot not found")
    bracket_start = page.find("[", start_idx)
    end_idx = _find_balanced_span(page, bracket_start)
    if end_idx == -1:
        raise ValueError("HOT_PLATFORMS array unbalanced")
    return json.loads(page[bracket_start:end_idx])


def hot_items(page, now, supplement=False):
    platforms = read_platforms(page)
    if supplement and not any(g.get("name") == "个贷日报" and usable_snapshot(g, now) for g in platforms):
        daily = daily_finance(now)
        if daily:
            platforms.append({"name":"个贷日报","fin":True,"items":daily,
                              "updated":now.strftime("%Y-%m-%d %H:%M")})
    for group in platforms:
        platform = group.get("name", "")
        if not usable_snapshot(group, now):
            continue
        if not group.get("fin") and platform not in PLATFORM_SEARCH:
            continue
        for rank, raw in enumerate(group.get("items", []), 1):
            title = raw.get("t", "") if isinstance(raw, dict) else str(raw)
            item = raw if isinstance(raw, dict) else {}
            url = str(item.get("u") or "")
            if not url.startswith(("https://", "http://")):
                url = PLATFORM_SEARCH[platform] + quote(title) if platform in PLATFORM_SEARCH else ""
            if item.get("pub") and str(item["pub"])[:10] < (now.date()-timedelta(days=6)).isoformat():
                continue
            if title and url and categorize_fin_title(title) and not any(term in title for term in EXCLUDE):
                yield {
                    "platform": platform,
                    "rank": rank,
                    "hot_title": title,
                    "search_url": url,
                    "source": item.get("source") or platform,
                    "published_at": item.get("pub") or "",
                    "issue": item.get("issue") or "",
                    "summary": item.get("summary") or "",
                }


def article_candidates(snapshot, now):
    for item in snapshot.get("articles", []):
        if not relevant(str(item.get("title", ""))):
            continue
        try:
            when = datetime.fromisoformat(str(item.get("published_at", "")).replace(" ", "T")).replace(tzinfo=CST)
        except ValueError:
            continue
        if not now - timedelta(days=14) <= when <= now + timedelta(days=1):
            continue
        url = str(item.get("url", ""))
        if not url.startswith("https://"):
            continue
        yield {
            "title": item["title"],
            "publisher": item.get("author", ""),
            "published_at": item["published_at"],
            "baseline": item.get("baseline"),
            "surgeRatio": item.get("surgeRatio"),
            "url": url,
        }


def build(index_text, snapshot, now, supplement=False, hot_rows=None):
    articles = list(article_candidates(snapshot, now))
    seen = set()
    briefs = []
    for hot in (hot_rows if hot_rows is not None else hot_items(index_text, now, supplement)):
        title = hot["hot_title"]
        key = re.sub(r"\W+", "", title.lower())
        if key in seen:
            continue
        seen.add(key)
        terms = [term for term in TERMS if term.lower() in title.lower()]
        related = [a for a in articles if any(term.lower() in a["title"].lower() for term in terms)][:3]
        briefs.append({
            "topic": title,
            "platform": hot["platform"],
            "rank": hot["rank"],
            "trend_search_url": hot["search_url"],
            "source": hot["source"],
            "published_at": hot["published_at"],
            "issue": hot["issue"],
            "reading": related,
            "writing_angle": "解释该话题与借款人或小微企业主的关系；先核实原始消息、日期和适用地区。",
            "status": "needs_fact_check",
            "auto_publish_eligible": False,
        })
    briefs.sort(key=lambda x: (not bool(x["reading"]), x["rank"], x["platform"]))
    return {
        "generated_at": now.isoformat(timespec="seconds"),
        "count": len(briefs),
        "policy": "热点和搜索结果仅作选题线索；未经官方原始资料核实，不得自动生成事实性结论或发布。",
        "briefs": briefs[:30],
    }


def daily_search(root, now):
    """Searchable leads only. Keep archive dates separate from publisher verification."""
    today = now.date()
    results = {}
    for offset in range(30):
        issue = (today - timedelta(days=offset)).isoformat()
        path = root / "daily" / "archive" / (issue + ".json")
        if not path.exists():
            continue
        try:
            doc = json.loads(path.read_text(encoding="utf8"))
            if doc.get("date") != issue:
                continue
            for row in doc["items"]:
                stamp = row.get("dateNote") or ""
                url = row.get("url") or ""
                try:
                    day = datetime.strptime(stamp, "%Y-%m-%d").date()
                    parts = urlsplit(url)
                except (TypeError, ValueError):
                    continue
                if not 0 <= (today-day).days < 30 or day.isoformat() > issue:
                    continue
                if parts.scheme not in ("https", "http") or not parts.hostname or parts.username or parts.password:
                    continue
                if not row.get("title") or NOISE.search(row["title"]) or url in results:
                    continue
                results[url] = dict(title=row["title"], source=row.get("source") or parts.hostname,
                    url=url, issue=issue, pub=day.isoformat(), clock="", tier="日报线索",
                    summary=re.sub("<[^>]*>", "", row.get("summary") or "")[:700])
        except (OSError, ValueError, KeyError, AttributeError, TypeError) as exc:
            print("Skipped invalid daily issue", issue, type(exc).__name__)
    return dict(updated=now.strftime("%Y-%m-%d %H:%M"), items=[dict(r,**scope(r)) for r in results.values()])


def write_atomic(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".editorial-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
        os.chmod(temporary, 0o644)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    root = Path(__file__).resolve().parents[1]
    feed = root / "hot-feed.json"
    parser.add_argument("--index", type=Path, default=feed if feed.exists() else root / "index.html")
    parser.add_argument("--articles", type=Path, default=root / "lowfan.json")
    parser.add_argument("--output", type=Path, default=root / "editorial_queue.json")
    args = parser.parse_args()
    from topic_library import refresh
    now = datetime.now(CST)
    write_atomic(args.output.with_name("credit-daily.json"), daily_search(root, now))
    index_text = args.index.read_text(encoding="utf-8")
    snapshot = {}  # Historical popularity snapshots are not evidence for credit policy.
    rows = list(hot_items(index_text, now, supplement=True))
    from credit_index import refresh as refresh_index, refresh_lpr
    refresh_lpr(args.output.with_name("lpr.json"), now, write_atomic)
    index = refresh_index(args.output.with_name("credit-index.json"), now, write_atomic, rows)
    trusted = [dict(hot_title=x["title"], platform=x["tier"], source=x["source"], rank=i,
                    published_at=x["pub"], issue="", search_url=x["url"], summary="")
               for i,x in enumerate(index.get("items",[]),1)
               if x["pub"] >= (now.date()-timedelta(days=6)).isoformat() and categorize_fin_title(x["title"])]
    trusted.sort(key=lambda x:x["platform"]!="官方发布")
    for i,row in enumerate(trusted,1):
        row["rank"]=i
    result = build(index_text, snapshot, now, hot_rows=trusted)
    if result["briefs"]:
        write_atomic(args.output, result)
        print("saved", result["count"], "relevant topics; showing", len(result["briefs"]))
    else:
        print("no relevant topics; existing queue preserved")
    refresh(args.output.with_name("topic-library.json"), trusted, snapshot, now, write_atomic)
