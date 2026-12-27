"""Refresh the workbench's public financial headlines every ten minutes."""
import re
import html
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup
from hot_queue import CST, write_atomic
from fetch_hot import cls_telegrams

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / "flash-news.json"


def cls():
    for item in cls_telegrams():
        stamp=datetime.fromtimestamp(int(item["ctime"]),CST)
        title=item.get("title")
        if not title:
            body=re.sub(r"^财联社\d+月\d+日电[，,]?", "", item.get("content") or "")
            title=re.split(r"[。！？\n]", body)[0][:74]
        yield title, "https://www.cls.cn/detail/"+str(item["id"]), stamp


def yicai():
    r=requests.get("https://www.yicai.com/api/ajax/getbrieflist?page=1&pagesize=20&type=0&id=0&action=mix",timeout=(4,10))
    r.raise_for_status()
    for item in r.json():
        if not item.get("LiveTitle") or not item.get("CreateDate"):
            continue
        stamp=datetime.fromisoformat(item["CreateDate"])
        yield item["LiveTitle"],item.get("ShareUrl"),stamp.astimezone(CST) if stamp.tzinfo else stamp.replace(tzinfo=CST)


def stcn():
    r=requests.get("https://www.stcn.com/article/list.html?type=kx",timeout=(4,10),
                   headers={"Referer":"https://www.stcn.com/article/list/kx.html","X-Requested-With":"XMLHttpRequest"})
    r.raise_for_status()
    for item in r.json()["data"]:
        if item.get("title") and item.get("show_time") and item.get("web_url"):
            yield item["title"],urljoin(r.url,item["web_url"]),datetime.fromtimestamp(int(item["show_time"]),CST)


def cnfin():
    r=requests.get("https://www.cnfin.com/",timeout=(4,10))
    r.raise_for_status()
    for block in BeautifulSoup(r.content.decode("utf8"),"html.parser").select(".zxlist-text-cont"):
        a=block.select_one("h3 a[href]")
        dt=block.select_one(".report_footer")
        if a and dt:
            match=re.search(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d",dt.get_text())
            if match:
                yield a.get_text(strip=True),urljoin(r.url,a["href"]),datetime.fromisoformat(match[0]).replace(tzinfo=CST)


SOURCES={"财联社":(cls,"www.cls.cn"),"第一财经":(yicai,"m.yicai.com"),
         "证券时报":(stcn,"www.stcn.com"),"新华财经":(cnfin,"www.cnfin.com")}
FORMAT="%Y-%m-%d %H:%M:%S"


def collect(name):
    read,host=SOURCES[name]
    rows=[]
    try:
        for title,url,stamp in read():
            if not title or not url:
                continue
            link=urlsplit(url)
            if link.scheme!="https" or link.netloc!=host or stamp>datetime.now(CST):
                continue
            title=re.sub(r"\s+"," ",html.unescape(re.sub("<[^>]*>","",title))).strip()
            if len(title)<5:
                continue
            rows.append(dict(title=title[:150],source=name,url=url,published=stamp.strftime(FORMAT)))
    except Exception as err:
        print(name,type(err).__name__)
        return []
    return rows


def run(path=TARGET):
    old=json.loads(path.read_text("utf8")) if path.exists() else {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        feeds=dict(zip(SOURCES,pool.map(collect,SOURCES)))
    now=datetime.now(CST)
    checked=now.strftime(FORMAT)
    cutoff=(now-timedelta(hours=48)).strftime(FORMAT)
    merged={r["url"]:r for r in old.get("items",[]) if r["published"]>=cutoff}
    status={}
    for name,rows in feeds.items():
        last=old.get("sources",{}).get(name,{}).get("success","")
        fresh=[r for r in rows if r["published"]>=cutoff]
        for row in fresh:
            merged[row["url"]]=row
        status[name]=dict(ok=bool(fresh),success=checked if fresh else last)
    kept=[]
    seen=set()
    for row in sorted(merged.values(),key=lambda r:r["published"],reverse=True):
        key=(row["source"],re.sub(r"\W+","",row["title"]),row["published"][:10])
        if key in seen:
            continue
        seen.add(key)
        kept.append(row)
    write_atomic(path,dict(checked=checked,sources=status,items=kept))
    print(checked,{name:len(rows) for name,rows in feeds.items()},len(kept),"headlines")


if __name__=="__main__":
    run()
