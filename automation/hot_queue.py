#!/usr/bin/env python3
"""Cross-reference data/hot.json and data/lowfan.json into data/editorial_queue.json."""

import argparse
import json
import os
import re
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

CST = timezone(timedelta(hours=8))
TERMS = ("房贷", "贷款", "征信", "经营贷", "公积金", "信用卡", "负债", "逾期", "利率", "LPR", "担保", "税贷", "消费贷")
EXCLUDE = ("彩票", "赌博", "代孕", "明星", "演员", "去世", "死亡", "感染", "脱发")
PLATFORM_SEARCH = {
    "微博": "https://s.weibo.com/weibo?q=",
    "知乎": "https://www.zhihu.com/search?type=content&q=",
    "抖音": "https://www.douyin.com/search/",
    "今日头条": "https://www.toutiao.com/search/?keyword=",
    "百度": "https://www.baidu.com/s?wd=",
    "哔哩哔哩": "https://search.bilibili.com/all?keyword=",
    "豆瓣": "https://www.douban.com/search?q=",
    "快手": "https://www.kuaishou.com/search/video?searchKey=",
    "新浪财经": "https://search.sina.com.cn/?q=",
    "36氪热榜": "https://36kr.com/search/articles/",
    "虎嗅": "https://www.huxiu.com/search.html?s=",
}


def relevant(title):
    text = title.lower()
    return any(term.lower() in text for term in TERMS) and not any(term in text for term in EXCLUDE)


def load_hot_items(hot_json_path):
    if not hot_json_path.exists():
        return []
    payload = json.loads(hot_json_path.read_text(encoding="utf-8"))
    rows = []
    for group in payload.get("platforms", []):
        platform = group.get("name", "")
        if platform not in PLATFORM_SEARCH:
            continue
        for rank, item in enumerate(group.get("items", []), 1):
            title = item.get("t", "") if isinstance(item, dict) else str(item)
            url = item.get("u", "") if isinstance(item, dict) else ""
            if title and relevant(title):
                rows.append({
                    "platform": platform,
                    "rank": rank,
                    "hot_title": title,
                    "direct_url": url,
                    "search_url": PLATFORM_SEARCH[platform] + quote(title),
                })
    return rows


def load_article_candidates(snapshot, now):
    out = []
    for item in snapshot.get("articles", []):
        title = str(item.get("title", ""))
        if not relevant(title):
            continue
        try:
            when = datetime.fromisoformat(str(item.get("published_at", "")).replace(" ", "T")).replace(tzinfo=CST)
        except ValueError:
            continue
        if not now - timedelta(days=14) <= when <= now + timedelta(days=1):
            continue
        url = str(item.get("url", ""))
        if url and not url.startswith("https://"):
            continue
        out.append({
            "title": title,
            "publisher": item.get("author", ""),
            "published_at": item.get("published_at", ""),
            "baseline": item.get("baseline"),
            "surgeRatio": item.get("surgeRatio"),
            "url": url,
        })
    return out


def build(hot_json_path, snapshot, now):
    articles = load_article_candidates(snapshot, now)
    seen = set()
    briefs = []
    for hot in load_hot_items(hot_json_path):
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
            "direct_url": hot["direct_url"],
            "trend_search_url": hot["search_url"],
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
    parser.add_argument("--hot", type=Path, default=root / "data" / "hot.json")
    parser.add_argument("--articles", type=Path, default=root / "data" / "lowfan.json")
    parser.add_argument("--output", type=Path, default=root / "data" / "editorial_queue.json")
    args = parser.parse_args()
    snapshot = json.loads(args.articles.read_text(encoding="utf-8")) if args.articles.exists() else {"articles": []}
    result = build(args.hot, snapshot, datetime.now(CST))
    if result["briefs"]:
        write_atomic(args.output, result)
        print("saved", result["count"], "relevant topics")
    else:
        print("no relevant topics matched; skipped overwrite")
