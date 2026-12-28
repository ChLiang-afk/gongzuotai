import os
import sys
import re
import json
import argparse
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import quote_plus, urlsplit

# User requested: pip install requests
try:
    import requests
except ImportError:
    print("requests not installed. Please run: pip install requests")
    sys.exit(1)

CST = timezone(timedelta(hours=8))
DISABLED_PLATFORMS = {"虎扑", "快手"}
MAX_SNAPSHOT_AGE = timedelta(hours=24)


def usable_snapshot(group, now=None):
    if group.get("name") in DISABLED_PLATFORMS or not group.get("items"):
        return False
    try:
        updated = datetime.strptime(group.get("source_updated") or group["updated"], "%Y-%m-%d %H:%M").replace(tzinfo=CST)
    except (KeyError, TypeError, ValueError):
        return False
    age = (now or datetime.now(CST)) - updated
    return timedelta(minutes=-5) <= age <= MAX_SNAPSHOT_AGE

def atomic_json(path, payload, mode=0o644):
    path=Path(path)
    fd,name=tempfile.mkstemp(dir=path.parent,prefix=".gzt-")
    try:
        with os.fdopen(fd,"w",encoding="utf8") as out:
            json.dump(payload,out,ensure_ascii=False,separators=(",",":"))
            out.flush()
            os.fsync(out.fileno())
        os.chmod(name,mode)
        os.replace(name,path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


class MappingHistoryStore:
    def __init__(self, filepath="data/history_state.json"):
        self.filepath = filepath
        self.history = []
        self._load()
        
    def _load(self):
        if os.path.exists(self.filepath):
            try:
                with open(self.filepath, 'r', encoding='utf-8') as f:
                    self.history = json.load(f)
            except Exception as e:
                print(f"Error loading history: {e}")
                
    def get_last_pinned(self):
        if self.history and len(self.history) > 0:
            return self.history[-1].get("pinned", [])
        return []
        
    def get_last_fin(self):
        if self.history and len(self.history) > 0:
            return self.history[-1].get("fin", [])
        return []

    def get_last_timestamp(self):
        if self.history and len(self.history) > 0:
            return self.history[-1].get("timestamp")
        return None

    def save_round(self, pinned_items, fin_groups):
        state = {
            "timestamp": datetime.now(CST).strftime("%Y-%m-%d %H:%M"),
            "pinned": pinned_items,
            "fin": fin_groups
        }
        self.history.append(state)
        self.history = self.history[-2:]
        os.makedirs(os.path.dirname(self.filepath), exist_ok=True)
        atomic_json(self.filepath,self.history,0o600)

def load_rules():
    text = (Path(__file__).resolve().parents[1] / "finance-rules.js").read_text("utf-8")
    rows = json.loads(text.split("window.FINANCE_RULES =", 1)[1].strip().rstrip(";"))
    return [(name, re.compile(pattern, re.I)) for name, pattern in rows]


RULES = load_rules()


def categorize_fin_title(title):
    return next((name for name, pattern in RULES if pattern.search(title)), None)


def daily_finance(now):
    """Use the existing public daily archive. Preserve the issue and article dates."""
    groups = {}
    for offset in range(3):
        issue = (now.date() - timedelta(days=offset)).isoformat()
        try:
            path = Path(__file__).resolve().parents[1] / "daily" / "archive" / (issue+".json")
            if not path.is_file():
                continue
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or data.get("date") != issue or not isinstance(data.get("items"), list):
                continue
            for row in data["items"]:
                if not isinstance(row, dict):
                    continue
                title = str(row.get("title") or "").strip()[:240]
                url = str(row.get("url") or "").strip()
                category = categorize_fin_title(title)
                if not category or (title, url) in groups or not url.startswith("https://") or not urlsplit(url).hostname:
                    continue
                date = str(row.get("dateNote") or "")
                published = date if re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}", date) else ""
                if published and not (now.date() - timedelta(days=6)).isoformat() <= published <= now.date().isoformat():
                    continue
                source = str(row.get("source") or urlsplit(url).hostname)[:60]
                item = {"t": title, "u": url, "c": category, "issue": issue, "source": source,
                        "summary": re.sub("<[^>]*>", "", str(row.get("summary") or ""))[:450]}
                if published:
                    item["pub"] = published
                groups[title, url] = item
        except (OSError, TypeError, ValueError) as exc:
            print("Daily archive unavailable", issue, type(exc).__name__)
    return list(groups.values())[:60]


def normalize_finance(groups):
    clean = []
    for group in groups:
        items = []
        for item in group.get("items", []):
            category = categorize_fin_title(item.get("t", ""))
            if category:
                items.append(dict(item, c=category))
        if items:
            clean.append(dict(group, items=items))
    return clean


def parse_fin_title(title):
    title = re.sub(r'<[^>]+>', '', title).strip()
    match = re.search(r'【(.*?)】', title)
    if match and len(match.group(1)) <= 40:
        return match.group(1).strip()
        
    title = title.split('。')[0]
    title = title[:180]
    return title.strip()

def _format_heat(value):
    if value is None or value == "":
        return ""
    try:
        number = int(float(str(value).replace(",", "")))
    except (TypeError, ValueError):
        return str(value)
    if number >= 10000:
        return f"{number / 10000:.1f}".rstrip("0").rstrip(".") + "万"
    return str(number)

def _get_json(url, referer):
    response = requests.get(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
            "Referer": referer,
            "Accept": "application/json, text/plain, */*",
        },
        timeout=15,
    )
    response.raise_for_status()
    return response.json()

def _live_group(name, rank, color, items):
    if not items:
        return None
    now = datetime.now(CST).strftime("%Y-%m-%d %H:%M")
    return {
        "name": name,
        "rank": rank,
        "color": color,
        "live": True,
        "stale": False,
        "updated": now,
        "items": items,
    }

def fetch_weibo():
    url = "https://weibo.com/ajax/side/hotSearch"
    try:
        payload = _get_json(url, "https://weibo.com/")
        rows = payload.get("data", {}).get("realtime", [])
        items = []
        for row in rows:
            title = str(row.get("note") or row.get("word") or "").strip()
            if not title:
                continue
            items.append({
                "t": title,
                "h": _format_heat(row.get("num") or row.get("raw_hot") or row.get("hot")),
                "u": "https://s.weibo.com/weibo?q=" + quote_plus(str(row.get("word") or title)),
            })
        return _live_group("微博", "热搜", "#c0452f", items)
    except Exception as exc:
        print(f"Failed direct fetch 微博: {exc}")
        return None

def fetch_zhihu():
    url = "https://api.zhihu.com/topstory/hot-list?limit=30"
    try:
        payload = _get_json(url, "https://www.zhihu.com/hot")
        items = []
        for row in payload.get("data", []):
            target = row.get("target") or {}
            title = str(target.get("title") or "").strip()
            question_id = target.get("id")
            if not title or not question_id:
                continue
            items.append({
                "t": title,
                "h": str(target.get("detail_text") or _format_heat(target.get("trend"))),
                "u": f"https://www.zhihu.com/question/{question_id}",
            })
        return _live_group("知乎", "热榜", "#1772d6", items)
    except Exception as exc:
        print(f"Failed direct fetch 知乎: {exc}")
        return None

def fetch_douyin():
    url = "https://www.douyin.com/aweme/v1/web/hot/search/list/?device_platform=webapp&aid=6383&channel=channel_pc_web&detail_list=1&source=6&main_billboard_count=5"
    try:
        payload = _get_json(url, "https://www.douyin.com/")
        rows = payload.get("data", {}).get("word_list", [])
        items = []
        for row in rows:
            title = str(row.get("word") or "").strip()
            if not title:
                continue
            sentence_id = row.get("sentence_id")
            link = f"https://www.douyin.com/hot/{sentence_id}" if sentence_id else "https://www.douyin.com/search/" + quote_plus(title)
            items.append({"t": title, "h": _format_heat(row.get("hot_value")), "u": link})
        return _live_group("抖音", "热榜", "#3a3f4a", items)
    except Exception as exc:
        print(f"Failed direct fetch 抖音: {exc}")
        return None

def fetch_toutiao():
    url = "https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc"
    try:
        payload = _get_json(url, "https://www.toutiao.com/")
        items = []
        for row in payload.get("data", []):
            title = str(row.get("Title") or row.get("QueryWord") or "").strip()
            if not title:
                continue
            link = row.get("Url") or "https://www.toutiao.com/search/?keyword=" + quote_plus(title)
            items.append({"t": title, "h": _format_heat(row.get("HotValue")), "u": link})
        return _live_group("今日头条", "热榜", "#d43a2f", items)
    except Exception as exc:
        print(f"Failed direct fetch 今日头条: {exc}")
        return None

DIRECT_PLATFORM_FETCHERS = {
    "微博": fetch_weibo,
    "知乎": fetch_zhihu,
    "抖音": fetch_douyin,
    "今日头条": fetch_toutiao,
}

def fetch_tunbang_platform(name, rank, color, url):
    try:
        r = requests.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=15)
        r.raise_for_status()
        html = r.text
    except Exception as e:
        print(f"Failed to fetch {name}: {e}")
        return None
        
    m_time = re.search(r'数据更新于\s*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})', html)
    source_updated = m_time.group(1) if m_time else None
    now = datetime.now(CST)
    now_str = now.strftime("%Y-%m-%d %H:%M")
    stale = False
    if source_updated:
        try:
            source_dt = datetime.strptime(source_updated, "%Y-%m-%d %H:%M").replace(tzinfo=CST)
            stale = now - source_dt > timedelta(hours=2)
        except ValueError:
            stale = False
        
    items = []
    m_list = re.search(r'<ol[^>]*id="list"[^>]*>(.*?)</ol>', html, re.DOTALL)
    if m_list:
        list_html = m_list.group(1)
        lis = re.findall(r'<li[^>]*class="row"[^>]*>(.*?)</li>', list_html, re.DOTALL)
        for li in lis:
            t_match = re.search(r'<a[^>]*class="row-title"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', li, re.DOTALL)
            h_match = re.search(r'<span[^>]*class="hot"[^>]*>(.*?)</span>', li, re.DOTALL)
            
            if t_match:
                u = t_match.group(1).replace('&amp;', '&').strip()
                t = re.sub(r'<[^>]+>', '', t_match.group(2)).strip()
                h = re.sub(r'<[^>]+>', '', h_match.group(1)).strip() if h_match else ""
                
                if t and u:
                    items.append({"t": t, "h": h, "u": u})
                    
    if items:
        return {
            "name": name,
            "rank": rank,
            "color": color,
            "live": True,
            "stale": stale,
            "updated": source_updated or now_str,
            "checked_at": now_str,
            "source_updated": source_updated,
            "items": items
        }
    return None

def fetch_tunbang(old_by_name=None):
    # Keep platform order stable across refreshes.
    platforms_def = [
        ("微博", "热搜", "#c0452f", "https://www.tunbang.com/hot/weibo/"),
        ("知乎", "热榜", "#1772d6", "https://www.tunbang.com/hot/zhihu/"),
        ("抖音", "热榜", "#3a3f4a", "https://www.tunbang.com/hot/douyin/"),
        ("今日头条", "热榜", "#d43a2f", "https://www.tunbang.com/hot/toutiao/"),
        ("百度", "热搜", "#315efb", "https://www.tunbang.com/hot/baidu/"),
        ("哔哩哔哩", "热门", "#e56a9a", "https://www.tunbang.com/hot/bilibili/"),
        ("豆瓣", "热议", "#4a9e4d", "https://www.tunbang.com/hot/douban-group/"),
    ]
    
    results = []
    for p in platforms_def:
        direct_fetch = DIRECT_PLATFORM_FETCHERS.get(p[0])
        data = direct_fetch() if direct_fetch else None
        if data and usable_snapshot(data):
            results.append(data)
            continue

        data = fetch_tunbang_platform(*p)
        if data and usable_snapshot(data):
            if data.get("stale"):
                print(f"Warning: {p[0]} source snapshot is stale since {data.get('source_updated')}")
            results.append(data)
        elif old_by_name and p[0] in old_by_name and usable_snapshot(old_by_name[p[0]]):
            # Keep only recent fallback data, with its original timestamp.
            print(f"Warning: {p[0]} fetch failed, keeping previous round")
            fallback = dict(old_by_name[p[0]])
            fallback["stale"] = True
            fallback["stale_reason"] = "live sources unavailable"
            results.append(fallback)
        else:
            print(f"Warning: {p[0]} fetch failed, no previous data, skipping")
    return results

def cls_telegrams():
    """Read the timestamped public list embedded in the mobile telegraph page."""
    response = requests.get("https://m.cls.cn/telegraph", timeout=(4,10))
    response.raise_for_status()
    text = response.content.decode("utf8")
    marker = re.search(r"__NEXT_DATA__\s*=\s*",text)
    if not marker:
        raise ValueError("No public telegraph list")
    page,_ = json.JSONDecoder().raw_decode(text,marker.end())
    for row in page["props"]["initialState"]["roll_data"]:
        if not isinstance(row,dict) or not str(row.get("id","")).isdigit() or not row.get("ctime"):
            continue
        if (row.get("ad") or {}).get("id") or row.get("is_ad"):
            continue
        yield row


def fetch_fin_cls(seen):
    items = []
    pinned = []
    try:
        for item in cls_telegrams():
            title = item.get('title') or item.get('content')
            if not title: continue
            title = parse_fin_title(title)
            url = f"https://www.cls.cn/detail/{item.get('id')}"
            
            cat = categorize_fin_title(title)
            if cat and title not in seen:
                seen.add(title)
                is_pinned = str(item.get("is_top",0)) == "1"
                if is_pinned and len(pinned) < 3:
                    ctime = item.get('ctime')
                    if ctime:
                        pub = datetime.fromtimestamp(int(ctime), CST).strftime("%Y-%m-%d %H:%M")
                    else:
                        pub = ""
                    pinned.append({"t": title, "c": cat, "u": url, "pin": True, "pub": pub})
                else:
                    items.append({"t": title, "c": cat, "u": url, "pub":datetime.fromtimestamp(int(item["ctime"]),CST).strftime("%Y-%m-%d %H:%M")})
        return items, pinned
    except Exception as e:
        print(f"CLS fetch error: {e}")
        return None, None

def fetch_fin_sina(seen):
    items = []
    try:
        r = requests.get("https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=50&zhibo_id=152", headers={"User-Agent": "Mozilla/5.0"}, timeout=10)
        data = r.json()
        for item in data.get('result', {}).get('data', {}).get('feed', {}).get('list', []):
            title = item.get('rich_text') or item.get('docurl')
            if not title: continue
            
            # Top-level docurl is now the sina.cn mobile detail page
            # (finance.sina.cn/7x24/detail-....d.html), which the hot-plaza
            # rules forbid: on phones it jumps to the bank channel page.
            # The desktop article address lives inside ext as docurl:
            # finance.sina.com.cn/7x24/<date>/doc-<id>.shtml (verified
            # 2026-11-27 12:27 CST: opens as its own page, title matches).
            # /roll/ is kept as a fallback for older items.
            url = item.get('docurl', '')
            try:
                ext_url = (json.loads(item.get('ext') or '{}') or {}).get('docurl', '')
            except Exception:
                ext_url = ''
            if ext_url:
                url = ext_url
            if not url or 'finance.sina.com.cn/' not in url or not re.search(r'/(roll|7x24)/\d{4}-\d{2}-\d{2}/doc-[a-zA-Z0-9_-]+\.shtml', url):
                continue
                
            title = parse_fin_title(title)
            cat = categorize_fin_title(title)
            if cat and title not in seen:
                seen.add(title)
                record = {"t": title, "c": cat, "u": url}
                published = str(item.get("create_time") or "")
                if re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}", published):
                    record["pub"] = published[:16]
                items.append(record)
        return items if items else None
    except Exception as e:
        print(f"Sina fetch error: {e}")
        return None

def fetch_fin_tunbang(url, seen):
    group = fetch_tunbang_platform("", "", "", url)
    if not group or not usable_snapshot(group):
        return None
    items = []
    for row in group["items"]:
        title = parse_fin_title(row["t"])
        category = categorize_fin_title(title)
        if category and title not in seen:
            seen.add(title)
            items.append({"t": title, "c": category, "u": row["u"]})
    group["items"] = items
    return group


def fetch_finance(store):
    # Aggregator sources must retain their source timestamps.
    sources = [
        {"name": "财联社", "rank": "电报", "color": "#c0392b"},
        {"name": "新浪财经", "rank": "7×24快讯", "color": "#f26522"},
        {"name": "36氪热榜", "rank": "热榜", "color": "#0056ff", "tb_url": "https://www.tunbang.com/hot/36kr/"},
        {"name": "虎嗅", "rank": "热榜", "color": "#b8860b", "tb_url": "https://www.tunbang.com/hot/huxiu/"}
    ]
    
    last_fin = store.get_last_fin()
    last_fin_dict = {g["name"]: g for g in last_fin if "name" in g}
    
    new_fin_groups = []
    pinned = []
    pinned_fresh = False
    
    for s in sources:
        name = s["name"]
        items = None
        source_group = None
        
        if name == "财联社":
            items, p = fetch_fin_cls(set())
            if p is not None and len(p) > 0:
                pinned = p
                pinned_fresh = True
        elif name == "新浪财经":
            items = fetch_fin_sina(set())
        else:
            source_group = fetch_fin_tunbang(s["tb_url"], set())
            items = source_group["items"] if source_group else None
            
        if items is None or len(items) == 0:
            print(f"Warning: {name} fetch empty or failed, using history")
            previous = last_fin_dict.get(name, {})
            has_source_time = "tb_url" not in s or bool(previous.get("source_updated"))
            if has_source_time and usable_snapshot(previous):
                fallback = dict(last_fin_dict[name])
                fallback["stale"] = True
                new_fin_groups.append(fallback)
            else:
                # No data and no history: skip the group entirely.
                # Never write an empty finance group to the page.
                print(f"Warning: {name} has no history, skipping group")
        else:
            new_fin_groups.append({
                "name": name,
                "rank": s["rank"],
                "color": s["color"],
                "live": True,
                "fin": True,
                "updated": source_group["updated"] if source_group else datetime.now(CST).strftime("%Y-%m-%d %H:%M"),
                "source_updated": source_group.get("source_updated") if source_group else None,
                "stale": source_group.get("stale", False) if source_group else False,
                "items": items
            })
            
    now = datetime.now(CST)
    daily = daily_finance(now)
    if daily:
        new_fin_groups.append({"name": "个贷日报", "rank": "近三期", "fin": True,
                               "updated": now.strftime("%Y-%m-%d %H:%M"), "items": daily})
    elif usable_snapshot(last_fin_dict.get("个贷日报", {})):
        new_fin_groups.append(dict(last_fin_dict["个贷日报"], stale=True))
    return pinned, normalize_finance(new_fin_groups), pinned_fresh

def _find_balanced_json_span(text, start_idx):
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
        elif ch == '"' or ch == "'":
            if not in_string:
                in_string = ch
            elif in_string == ch:
                in_string = False
        elif not in_string:
            if ch in ['[', '{']:
                stack.append(ch)
            elif ch in [']', '}']:
                if not stack: return -1
                last = stack.pop()
                if (ch == ']' and last != '[') or (ch == '}' and last != '{'):
                    return -1
                if not stack:
                    return i + 1
    return -1

def _load_existing_platforms(html):
    """Read the previous JSON snapshot as data only."""
    start_idx = html.find('var HOT_PLATFORMS')
    if start_idx == -1:
        return {}
    bracket_start = html.find('[', start_idx)
    end_idx = _find_balanced_json_span(html, bracket_start)
    if end_idx == -1:
        return {}
    try:
        groups = json.loads(html[bracket_start:end_idx])
        return {g["name"]: g for g in groups if "name" in g}
    except Exception:
        pass
    print("Warning: previous snapshot is not JSON, no fallback used")
    return {}


def compare_ranks(groups, previous):
    for group in groups:
        if group.get("fin"):
            continue
        old = previous.get(group["name"], {})
        before = old.get("source_updated") or old.get("updated")
        current = group.get("source_updated") or group.get("updated")
        ranks = {it["t"]: i for i, it in enumerate(old.get("items", []), 1)
                 if isinstance(it, dict) and it.get("t")}
        for i, it in enumerate(group.get("items", []), 1):
            if not isinstance(it, dict):
                continue
            it.pop("rank_delta", None)
            it.pop("rank_since", None)
            if (before and current and before < current and not group.get("stale")
                    and usable_snapshot(old) and it.get("t") in ranks):
                it["rank_delta"] = ranks[it["t"]] - i
                it["rank_since"] = before


def update_document(repo_root):
    index_path = os.path.join(repo_root, "index.html")
    if not os.path.exists(index_path):
        print(f"Error: {index_path} not found")
        sys.exit(1)
        
    output=Path(repo_root)/"hot-feed.json"
    state_dir=Path(os.environ.get("GZT_STATE_DIR",Path(repo_root)/"data"))
    store=MappingHistoryStore(str(state_dir/"hot-history.json"))
    # Capture the previous round's timestamp BEFORE save_round() appends
    # the new one; it is what the pinned strip shows when pinned items
    # come from history.
    prev_timestamp = store.get_last_timestamp()

    with open(index_path, 'r', encoding='utf-8') as f:
        html = f.read()
    old_by_name = _load_existing_platforms(html)
    if output.exists():
        try:
            old_by_name={g["name"]:g for g in json.loads(output.read_text("utf8"))["platforms"]}
        except (OSError,TypeError,ValueError,KeyError):
            print("Cannot read previous feed, using bundled fallback")
    
    print("Fetching Tunbang...")
    tb_data = fetch_tunbang(old_by_name)
    compare_ranks(tb_data, old_by_name)
    
    print("Fetching Finance...")
    pinned, fin_groups, pinned_fresh = fetch_finance(store)
    


    now_str = datetime.now(CST).strftime("%Y-%m-%d %H:%M")
    final_fin_groups = []
    if pinned:
        if pinned_fresh:
            pinned_updated = now_str
        else:
            # Pinned came from history: show when that data was fetched,
            # not "now", so the strip never pretends old items are fresh.
            pinned_updated = prev_timestamp or now_str
        final_fin_groups.append({
            "name": "财联社置顶",
            "rank": "置顶",
            "color": "#c8102e",
            "live": True,
            "fin": True,
            "pinned": True,
            "updated": pinned_updated,
            "items": pinned[:3]
        })
        
    final_fin_groups.extend(fin_groups)
    
    final_platforms = [group for group in final_fin_groups + tb_data if usable_snapshot(group)]
    
    if not any(not g.get("stale") for g in tb_data):
        raise RuntimeError("No live hot lists; previous feed preserved")
    store.save_round(pinned,fin_groups)
    atomic_json(output,dict(updated=now_str,platforms=final_platforms))
    print("Published hot-feed.json",now_str)
    print(f"Tunbang platforms fetched: {len(tb_data)}")
    for d in tb_data:
        items = d.get('items', [])
        count = len(items)
        if count > 0:
            first = items[0]['t'][:10]
            last = items[-1]['t'][:10]
            print(f" - {d['name']}: {count} items. First: {first}... Last: {last}...")
        else:
            print(f" - {d['name']}: 0 items.")
            
    print(f"Finance groups: {len(fin_groups)}")
    for g in fin_groups:
        print(f" - {g['name']}: {len(g.get('items', []))} items")
        
    print(f"Pinned items: {len(pinned)}")
    for p in pinned:
        print(f" - Pinned: {p['t']} (pub: {p.get('pub', '')})")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo-root", default=".", help="Root directory of the repo")
    args = parser.parse_args()
    update_document(args.repo_root)
