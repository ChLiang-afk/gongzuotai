"""One archive for the workbench. An existing editorial edition takes priority."""
import json
import re
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

import requests

ROOT = Path(__file__).resolve().parent
CST = timezone(timedelta(hours=8))
TAGS = [
    ("mortgage", "公积金|房贷|房抵贷|商转公|住房贷款"),
    ("consumer", "消费贷|车贷|信用卡|个人消费|分期付款"),
    ("credit", "征信|信用报告"),
    ("sme", "小微|经营贷|创业担保贷|个体工商户"),
    ("risk", "助贷|非法贷款|网贷|反诈|骗贷|不良贷款"),
    ("bank", "个人贷款|零售信贷|银行贷款|信贷业务|个贷|LPR|贷款市场报价利率"),
]


def digest(now, rows, archive):
    seen = set()
    for i in range(1, 8):
        previous = archive / f"{now.date()-timedelta(days=i)}.json"
        if previous.exists():
            for row in json.loads(previous.read_text(encoding="utf8"))["items"]:
                seen.update([row.get("url"), row.get("title")])
    items = []
    for row in sorted(rows, key=lambda x: str(x.get("tier") or "T9")):
        title, url = row.get("title"), row.get("url")
        if not title or not url or title in seen or url in seen:
            continue
        try:
            u = urlsplit(url)
            stamp = datetime.fromisoformat(row["pubDate"].replace("Z","+00:00")).astimezone(CST)
        except (KeyError, ValueError, TypeError):
            continue
        if u.scheme != "https" or not u.hostname or not now-timedelta(hours=72) <= stamp <= now:
            continue
        cat = next((k for k, pattern in TAGS if re.search(pattern, title, re.I)), None)
        if cat:
            items.append(dict(title=title, url=url, source=row.get("source") or u.hostname,
                              dateNote=str(stamp.date()), category=cat))
            seen.update([title, url])
        if len(items) >= 10:
            break
    return dict(date=str(now.date()), weekday="星期"+"一二三四五六日"[now.weekday()],
                edition="digest", items=items)


def publish(now):
    archive = ROOT / "archive"
    issue = str(now.date())
    target = archive / (issue+".json")
    if target.exists() and json.loads(target.read_text(encoding="utf8")).get("edition") != "digest":
        return
    if now.hour < 6:
        return
    # Optional bridge while the independently published AI edition still exists.
    data = None
    try:
        r = requests.get(f"https://chliang-afk.github.io/gedai-hot/archive/{issue}.json", timeout=8)
        r.raise_for_status()
        doc = r.json()
        if (isinstance(doc, dict) and doc.get("date")==issue and isinstance(doc.get("items"), list)
                and doc["items"] and all(isinstance(i,dict) and i.get("title") for i in doc["items"])):
            data = doc
    except (requests.RequestException, ValueError) as exc:
        print("Editorial edition unavailable:", type(exc).__name__)
    if not data:
        if target.exists() or now.hour < 7:
            return
        subprocess.run(["node","scripts/collect.js"], cwd=ROOT, check=True, timeout=155)
        rows = json.loads((ROOT/"data/collected.json").read_text(encoding="utf8"))["items"]
        data = digest(now, rows, archive)
    if data["items"]:
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(data,ensure_ascii=False),encoding="utf8")
        tmp.replace(target)
        print(issue, len(data["items"]), data.get("edition","editorial"))
    else:
        print("No qualified items; keep most recent edition")


if __name__ == "__main__":
    publish(datetime.now(CST))
