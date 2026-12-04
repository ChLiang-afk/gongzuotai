#!/usr/bin/env python3
"""Fetch multi-platform hot lists cleanly into data/hot.json and data/history_state.json."""

import argparse
import json
import os
import re
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import requests
except ImportError:
    print("requests not installed. Please run: pip install requests")
    sys.exit(1)

CST = timezone(timedelta(hours=8))


class MappingHistoryStore:
    def __init__(self, filepath):
        self.filepath = Path(filepath)
        self.history = []
        if self.filepath.exists():
            try:
                self.history = json.loads(self.filepath.read_text(encoding="utf-8"))
            except Exception as exc:
                print(f"Warning: failed loading history: {exc}")

    def get_last_fin(self):
        return self.history[-1].get("fin", []) if self.history else []

    def get_last_timestamp(self):
        return self.history[-1].get("timestamp") if self.history else None

    def save_round(self, pinned_items, fin_groups):
        state = {
            "timestamp": datetime.now(CST).strftime("%Y-%m-%d %H:%M"),
            "pinned": pinned_items,
            "fin": fin_groups,
        }
        self.history.append(state)
        self.history = self.history[-2:]
        atomic_write_json(self.filepath, self.history)


def atomic_write_json(path, payload):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".hot-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def categorize_fin_title(title):
    low = title.lower()
    if any(k in low for k in ("罚单", "罚款", "监管", "证监会", "银保监", "金管局", "违规", "禁止", "处分", "警告")):
        return "监管处罚"
    if any(k in low for k in ("经营贷", "企业贷", "小微", "个体户", "续贷", "无还本", "延期")):
        return "经营贷实操"
    if any(k in low for k in ("公积金", "个税", "税务", "养老金")):
        return "公积金个税"
    if any(k in low for k in ("征信", "风控", "黑名单", "逾期", "老赖", "限高", "法拍", "不良")):
        return "征信风控"
    if any(k in low for k in ("房抵", "抵押", "按揭", "房贷", "首付", "楼市", "二手房", "房地产")):
        return "房抵贷"
    if any(k in low for k in ("贷款", "lpr", "利率", "央行", "降息", "准备金", "信贷", "银行", "放款", "降准")):
        return "信贷政策"
    return None


def parse_fin_title(title):
    title = re.sub(r"<[^>]+>", "", str(title or "")).strip()
    match = re.search(r"【(.*?)】", title)
    if match and len(match.group(1)) <= 40:
        return match.group(1).strip()
    title = title.split("。")[0]
    return (title[:37] + "...").strip() if len(title) > 40 else title.strip()


def fetch_tunbang_platform(name, rank, color, url):
    try:
        resp = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=15)
        resp.raise_for_status()
        html = resp.text
    except Exception as exc:
        print(f"Failed to fetch {name}: {exc}")
        return None

    m_time = re.search(r"数据更新于\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})", html)
    updated = m_time.group(1) if m_time else datetime.now(CST).strftime("%Y-%m-%d %H:%M")

    items = []
    m_list = re.search(r'<ol[^>]*id="list"[^>]*>(.*?)</ol>', html, re.DOTALL)
    if m_list:
        for li in re.findall(r'<li[^>]*class="row"[^>]*>(.*?)</li>', m_list.group(1), re.DOTALL):
            t_match = re.search(r'<a[^>]*class="row-title"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', li, re.DOTALL)
            h_match = re.search(r'<span[^>]*class="hot"[^>]*>(.*?)</span>', li, re.DOTALL)
            if t_match:
                u = t_match.group(1).replace("&amp;", "&").strip()
                t = re.sub(r"<[^>]+>", "", t_match.group(2)).strip()
                h = re.sub(r"<[^>]+>", "", h_match.group(1)).strip() if h_match else ""
                if t and u:
                    items.append({"t": t, "h": h, "u": u})

    if not items:
        return None
    return {"name": name, "rank": rank, "color": color, "live": True, "updated": updated, "items": items}


def fetch_tunbang(old_by_name):
    platforms_def = [
        ("微博", "热搜", "#c0452f", "https://www.tunbang.com/hot/weibo/"),
        ("知乎", "热榜", "#1772d6", "https://www.tunbang.com/hot/zhihu/"),
        ("抖音", "热榜", "#3a3f4a", "https://www.tunbang.com/hot/douyin/"),
        ("今日头条", "热榜", "#d43a2f", "https://www.tunbang.com/hot/toutiao/"),
        ("百度", "热搜", "#315efb", "https://www.tunbang.com/hot/baidu/"),
        ("哔哩哔哩", "热门", "#e56a9a", "https://www.tunbang.com/hot/bilibili/"),
        ("豆瓣", "热议", "#4a9e4d", "https://www.tunbang.com/hot/douban-group/"),
        ("虎扑", "热帖", "#b03a2e", "https://www.tunbang.com/hot/hupu/"),
        ("快手", "热议", "#e07b24", "https://www.tunbang.com/hot/kuaishou/"),
    ]
    results = []
    for name, rank, color, url in platforms_def:
        data = fetch_tunbang_platform(name, rank, color, url)
        if data:
            results.append(data)
        elif old_by_name and name in old_by_name:
            results.append(old_by_name[name])
    return results


def fetch_fin_sina(seen):
    items = []
    try:
        resp = requests.get("https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=50&zhibo_id=152", headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
        data = resp.json()
        for item in data.get("result", {}).get("data", {}).get("feed", {}).get("list", []):
            title = item.get("rich_text") or item.get("docurl")
            if not title:
                continue
            url = item.get("docurl", "")
            try:
                ext_url = (json.loads(item.get("ext") or "{}") or {}).get("docurl", "")
                if ext_url:
                    url = ext_url
            except Exception:
                pass
            if not url or "finance.sina.com.cn/" not in url:
                continue
            title = parse_fin_title(title)
            cat = categorize_fin_title(title)
            if cat and title not in seen:
                seen.add(title)
                items.append({"t": title, "c": cat, "u": url})
        return items or None
    except Exception as exc:
        print(f"Sina fetch error: {exc}")
        return None


def fetch_fin_tunbang(url, seen):
    try:
        resp = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
        resp.raise_for_status()
        items = []
        m_list = re.search(r'<ol[^>]*id="list"[^>]*>(.*?)</ol>', resp.text, re.DOTALL)
        if m_list:
            for li in re.findall(r'<li[^>]*class="row"[^>]*>(.*?)</li>', m_list.group(1), re.DOTALL):
                t_match = re.search(r'<a[^>]*class="row-title"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', li, re.DOTALL)
                if t_match:
                    u = t_match.group(1).replace("&amp;", "&").strip()
                    t = parse_fin_title(re.sub(r"<[^>]+>", "", t_match.group(2)).strip())
                    cat = categorize_fin_title(t)
                    if cat and t not in seen:
                        seen.add(t)
                        items.append({"t": t, "c": cat, "u": u})
        return items or None
    except Exception as exc:
        print(f"Tunbang Fin fetch error {url}: {exc}")
        return None


def fetch_finance(store):
    sources = [
        {"name": "新浪财经", "rank": "7×24快讯", "color": "#f26522"},
        {"name": "36氪热榜", "rank": "热榜", "color": "#0056ff", "tb_url": "https://www.tunbang.com/hot/36kr/"},
        {"name": "虎嗅", "rank": "热榜", "color": "#b8860b", "tb_url": "https://www.tunbang.com/hot/huxiu/"},
    ]
    last_fin = {g["name"]: g for g in store.get_last_fin() if "name" in g}
    groups = []
    seen = set()

    for s in sources:
        name = s["name"]
        items = fetch_fin_sina(seen) if name == "新浪财经" else fetch_fin_tunbang(s["tb_url"], seen)
        if not items:
            if name in last_fin:
                groups.append(last_fin[name])
        else:
            groups.append({
                "name": name,
                "rank": s["rank"],
                "color": s["color"],
                "live": True,
                "fin": True,
                "updated": datetime.now(CST).strftime("%Y-%m-%d %H:%M"),
                "items": items,
            })
    return [], groups


def update_hot_json(repo_root):
    root = Path(repo_root)
    hot_path = root / "data" / "hot.json"
    store = MappingHistoryStore(root / "data" / "history_state.json")

    old_by_name = {}
    if hot_path.exists():
        try:
            existing = json.loads(hot_path.read_text(encoding="utf-8"))
            old_by_name = {p["name"]: p for p in existing.get("platforms", []) if "name" in p}
        except Exception:
            old_by_name = {}

    tb_data = fetch_tunbang(old_by_name)
    pinned, fin_groups = fetch_finance(store)
    store.save_round(pinned, fin_groups)

    now_str = datetime.now(CST).strftime("%Y-%m-%d %H:%M")
    payload = {
        "updated": now_str,
        "platforms": fin_groups + tb_data,
    }
    atomic_write_json(hot_path, payload)
    print(f"Updated {hot_path} at {now_str} with {len(payload['platforms'])} platforms")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", default=".", help="Root directory of the repo")
    args = parser.parse_args()
    update_hot_json(args.repo_root)
