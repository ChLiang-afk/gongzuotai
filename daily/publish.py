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


BANK_HOSTS = {"www.boc.cn","www.abchina.com","www.psbc.com","www.citicbank.com","bank.pingan.com"}
PUBLIC_HOSTS = {"www.nfra.gov.cn","www.pbc.gov.cn","www.gov.cn","www.pbccrc.org.cn",
                "gjj.gz.gov.cn","gjj.wuhan.gov.cn","www.stats.gov.cn"}


def official_rows(now):
    # Reuse the workbench's publisher-dated feed. No media or daily leads.
    try:
        response=requests.get("https://jjhbsai.com/gongzuotai/credit-index.json",timeout=8,allow_redirects=False)
        if response.status_code!=200:
            return []
        payload=response.json()
        rows=payload.get("items",[]) if isinstance(payload,dict) else []
    except (ValueError,requests.RequestException) as exc:
        print("Official supplement unavailable:",type(exc).__name__)
        return []
    return eligible(now,rows) if isinstance(rows,list) else []


def eligible(now,rows):
    result=[]
    for row in rows:
        if not isinstance(row,dict) or row.get("tier")!="官方发布" or not isinstance(row.get("url"),str):
            continue
        try:
            url=urlsplit(row["url"])
            stamp=datetime.fromisoformat(row["pub"]+"T"+(row.get("clock") or "00:00")+":00+08:00")
            title=row["title"].strip()
        except (TypeError,ValueError,KeyError,AttributeError):
            continue
        if (url.scheme!="https" or url.netloc not in PUBLIC_HOSTS|BANK_HOSTS or url.path in {"","/"}
                or not now-timedelta(hours=72)<=stamp<=now):
            continue
        if re.search("抽奖|优惠活动|促销|礼遇|积分兑换|系统维护|行政处罚信息公开表",title):
            continue
        if url.hostname in BANK_HOSTS and not re.search("调整|变更|下调|暂停|恢复|利率|费率|还款|贴息|收费",title):
            continue
        if not any(re.search(pattern,title,re.I) for _,pattern in TAGS):
            continue
        result.append(dict(title=title,url=row["url"],source=row.get("source") or url.hostname,
                           tier="T1.5" if url.hostname in BANK_HOSTS else "T1",pubDate=stamp.isoformat()))
    return sorted(result,key=lambda x:x["pubDate"],reverse=True)


def supplement(data,now,archive,rows):
    extras=digest(now,rows,archive)["items"]
    def key(s):
        return re.sub(r'[\W_]+','',s).lower()
    urls={r.get("url") for r in data["items"]}
    titles={key(r["title"]) for r in data["items"]}
    added=0
    def is_lpr(t):
        return "lpr" in t or "贷款市场报价利率" in t
    previous_lpr=False
    if any(is_lpr(key(r["title"])) for r in extras):
        for i in range(1,8):
            path=archive/f"{now.date()-timedelta(days=i)}.json"
            if path.exists() and any(is_lpr(key(r["title"])) for r in json.loads(path.read_text(encoding="utf8"))["items"]):
                previous_lpr=True
                break
    for item in extras:
        title=key(item["title"])
        if is_lpr(title) and (previous_lpr or any(is_lpr(t) for t in titles)):
            continue
        if item["url"] in urls or title in titles or any(min(len(t),len(title))>=12 and (t in title or title in t) for t in titles):
            continue
        data["items"].append(item)
        titles.add(title)
        urls.add(item["url"])
        added+=1
        if added==3:
            break
    return data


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
                and doc["items"] and all(isinstance(i,dict) and isinstance(i.get("title"),str)
                    and i["title"].strip() and isinstance(i.get("url"),str)
                    and re.match(r"^https?://[^/\s]+/",i["url"]) for i in doc["items"])):
            data = doc
    except (requests.RequestException, ValueError) as exc:
        print("Editorial edition unavailable:", type(exc).__name__)
    if not data:
        if target.exists() or now.hour < 7:
            return
        try:
            subprocess.run(["node","scripts/collect.js"], cwd=ROOT, check=True, timeout=155)
            rows = json.loads((ROOT/"data/collected.json").read_text(encoding="utf8"))["items"]
        except (OSError,subprocess.SubprocessError,ValueError,KeyError) as exc:
            print("Digest collector unavailable:",type(exc).__name__)
            rows=[]
        data = digest(now, official_rows(now)+rows, archive)
    else:
        data = supplement(data,now,archive,official_rows(now))
    if data["items"]:
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(data,ensure_ascii=False),encoding="utf8")
        tmp.replace(target)
        print(issue, len(data["items"]), data.get("edition","editorial"))
    else:
        print("No qualified items; keep most recent edition")


if __name__ == "__main__":
    publish(datetime.now(CST))
