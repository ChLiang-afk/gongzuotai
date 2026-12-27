"""Publisher-dated credit search. No search engine timestamps or user input."""
import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup
if __package__:
    from .credit_policy import classify
else:
    from credit_policy import classify

# The selectors bind each date to one entry on the publisher's own list.
LISTS = [
    ("中国人民银行","https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/index.html","td.unline",".hui12"),
    ("中国人民银行征信中心","https://www.pbccrc.org.cn/zcfg/index.html","li","span.time"),
    ("国家统计局","https://www.stats.gov.cn/sj/zxfb/","li","span"),
    ("广州住房公积金管理中心","https://gjj.gz.gov.cn/gg/tzgg/","li","span.time"),
    ("中国银行","https://www.boc.cn/bcservice/bi2/","li","span"),
    ("农业银行","https://www.abchina.com/cn/CreditCard/AboutUs/Update/","span.details_rightC",".details_rightD"),
    ("农业银行","https://www.abchina.com/cn/PersonalServices/svcbulletin/","span.details_rightC",".details_rightD"),
    ("邮储银行","https://www.psbc.com/cn/gyyc/zygg/","li","span"),
    ("邮储银行","https://www.psbc.com/cn/grfw/xyk/xxplzq/xxplzqywgg/","li","span"),
    ("中信银行","https://www.citicbank.com/common/servicenotice/","li","span"),
    ("平安银行","https://bank.pingan.com/about/gonggao/","a[otitle]","span.date"),
    ("中国人民银行","https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index.html","td:has(.newslist_style)",".hui12"),
    ("中国银行","https://www.boc.cn/custserv/bi2/","li","span"),
    ("中国银行","https://www.boc.cn/fimarkets/lilv/fd32/","li","span"),
    ("武汉住房公积金管理中心","https://gjj.wuhan.gov.cn/","li","span.date"),
    ("新华网","https://www.news.cn/money/","div.txt",".time"),
    ("新华财经","https://www.cnfin.com/","div.zxlist-text-cont",".report_footer"),
    ("21世纪经济报道","https://www.21jingji.com/channel/finance/","div.news > a[href]",".title span"),
]
NFRA = "国家金融监督管理总局"
STATE = "中国政府网"
MEDIA = {"新华网","新华财经","21世纪经济报道"}
DATE = re.compile(r'(?<!\d)(20\d{2}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?(?!\d)')


def get(url):
    response = requests.get(url,timeout=(4,8),allow_redirects=False)
    if response.status_code != 200:
        raise ValueError("publisher unavailable")
    return response.content.decode("utf-8-sig")


def html_list(name, url, selector, stamp_selector):
    doc = BeautifulSoup(get(url),"html.parser")
    for block in doc.select(selector):
        anchors=[block] if block.name=="a" else block.select("a[href]")
        date=block.select_one(stamp_selector)
        if not anchors or date is None:
            continue
        a=anchors[0]
        if len(block.select(stamp_selector)) != 1:
            continue
        title=a.get("title") or a.get("otitle") or a.get_text(" ",strip=True)
        target=urljoin(url,a["href"])
        host=urlsplit(target).hostname
        if host != urlsplit(url).hostname and not (name=="21世纪经济报道" and host=="m.21jingji.com"):
            continue
        stamp = date.get_text(" ",strip=True).replace(".", "-")
        if host=="gjj.gz.gov.cn" and target.startswith("http://"):
            target="https://"+target[7:]
        if name=="农业银行" and re.fullmatch(r"[0-9]{2}-[0-9]{2}",stamp):
            match = re.search(r"/(20[0-9]{2})[0-9]{2}/t[0-9]{8}_",target)
            if match:
                stamp=match[1]+"-"+stamp
        yield title,target,stamp


def regulation(item):
    url=f"https://www.nfra.gov.cn/cbircweb/static/itemDoc/{item}/getDocListByItemid_18_1_PUBLISHDATE"
    for row in json.loads(get(url))["data"]["rows"]:
        if row.get("titleLink") or row.get("isDownload"):
            continue
        doc=int(row["docId"])
        link=f"https://www.nfra.gov.cn/cn/view/pages/ItemDetail.html?docId={doc}&itemId={item}"
        yield row["docSubtitle"],link,row["publishDate"]


def state():
    for row in json.loads(get("https://www.gov.cn/zhengce/zuixin/ZUIXINZHENGCE.json")):
        if urlsplit(row["URL"]).hostname == "www.gov.cn":
            yield row["TITLE"],row["URL"],row["DOCRELPUBTIME"]


def load_index(path):
    try:
        return json.loads(path.read_text("utf8"))
    except (FileNotFoundError,ValueError):
        return {}


LPR_URL = "https://www.boc.cn/fimarkets/lilv/fd32/201310/t20131031_2591219.html"


def parse_lpr(html, today):
    doc = BeautifulSoup(html, "html.parser")
    for table in doc.select("table"):
        rows = table.select("tr")
        if not rows:
            continue
        header = [cell.get_text(strip=True) for cell in rows[0].select("th,td")]
        if header != ["LPR报价", "1年期", "5年期以上"]:
            continue
        for row in rows[1:]:
            fields = [cell.get_text(strip=True) for cell in row.select("td")]
            if len(fields)!=3:
                continue
            stamp, one, five = fields
            if not re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}", stamp):
                continue
            if datetime.strptime(stamp,"%Y-%m-%d").date()>today:
                continue
            if not all(re.fullmatch(r"[0-9]{1,2}[.][0-9]{2}%", x) and float(x[:-1])>0 for x in (one,five)):
                raise ValueError("Incomplete LPR quote")
            return dict(pub=stamp,one=one,five=five,url=LPR_URL)
    raise ValueError("LPR table unavailable")


def refresh_lpr(path, now, write):
    old = load_index(path)
    try:
        response = requests.get(LPR_URL, timeout=(4,8), allow_redirects=False)
        response.raise_for_status()
        quote = parse_lpr(response.content.decode("utf-8"), now.date())
        if quote["pub"] < old.get("pub",""):
            raise ValueError("Older LPR quote")
        quote["checked"] = now.strftime("%Y-%m-%d %H:%M")
        write(path,quote)
        return quote
    except (ValueError, requests.RequestException, OSError) as exc:
        print("Kept previous LPR quote:",type(exc).__name__)
        return old


ARCHIVE_HOSTS={
    "finance.sina.cn":"新浪财经","finance.sina.com.cn":"新浪财经","news.sina.com.cn":"新浪新闻",
    "finance.ifeng.com":"凤凰财经","gs.ifeng.com":"凤凰网甘肃","liaon.ifeng.com":"凤凰网辽宁",
    "news.ifeng.com":"凤凰网","www.yicai.com":"第一财经","www.stcn.com":"证券时报",
    "www.nbd.com.cn":"每日经济新闻","www.news.cn":"新华网","www.21jingji.com":"21世纪经济报道",
    "www.pbc.gov.cn":"中国人民银行","www.gov.cn":STATE,"www.pbccrc.org.cn":"中国人民银行征信中心",
    "www.chinatax.gov.cn":"国家税务总局","gjj.wuhan.gov.cn":"武汉住房公积金管理中心",
    "gjj.gz.gov.cn":"广州住房公积金管理中心","www.boc.cn":"中国银行",
    "www.ccb.com":"建设银行","www.icbc.com.cn":"工商银行","www.abchina.com":"农业银行",
}


def verify(row):
    url=row["search_url"]
    u=urlsplit(url)
    if u.scheme!="https" or u.netloc not in ARCHIVE_HOSTS or "\\" in url or len(url)>500:
        return
    with requests.get(url,timeout=(3,5),allow_redirects=False,stream=True) as r:
        if r.status_code!=200 or "text/html" not in r.headers.get("Content-Type",""):
            return
        doc=BeautifulSoup(r.raw.read(256000,decode_content=True),"html.parser")
    values={str(m.get("name") or m.get("property")).lower():m.get("content","")
            for m in doc.select("meta[content]")}
    value=next((values[k] for k in ("pubdate","article:published_time","og:published_time",
                 "bytedance:published_time","datepublished","publishdate") if values.get(k)),None)
    if not value:
        return
    stamp=datetime.fromisoformat(value.replace("Z","+00:00"))
    if stamp.tzinfo:
        from datetime import timezone
        stamp=stamp.astimezone(timezone(timedelta(hours=8)))
    title=values.get("articletitle") or values.get("og:title") or (doc.title.get_text(strip=True) if doc.title else "")
    if len(title)<6 or len(title)>180:
        return
    return dict(title=title,source=ARCHIVE_HOSTS[u.netloc],url=url,pub=stamp.date().isoformat(),
                clock=stamp.strftime("%H:%M") if len(value)>10 else "",
                tier="官方发布" if u.hostname.endswith((".gov.cn",".pbccrc.org.cn",".boc.cn",".icbc.com.cn",".abchina.com",".ccb.com")) else "媒体报道")


CREDIT_TERMS = ("个人经营性贷款","经营贷","个人贷款","住房贷款","消费贷款","贷款管理","信用卡","征信","信贷资金")


def penalty_rows(soup):
    # Only accept explicit, institution-specific fines in the same table row.
    cases = []
    for table in soup.select("table"):
        columns = None
        for tr in table.select("tr"):
            cells = [re.sub(r"\s+", "", c.get_text(strip=True)) for c in tr.find_all(["td","th"], recursive=False)]
            keys = ("当事人名称","主要违法违规行为","行政处罚内容")
            if all(k in cells for k in keys):
                columns = [cells.index(k) for k in keys]
                continue
            if not columns or max(columns) >= len(cells):
                continue
            party, reason, decision = (cells[i] for i in columns)
            if not any(t in reason for t in CREDIT_TERMS):
                continue
            for clause in re.split(r"[，；;。]", decision):
                m = re.fullmatch(r"对([^、，；。]{2,80}银行(?:股份有限公司|有限责任公司)?(?:[\u4e00-\u9fff]{1,20}(?:分行|支行))?)(?:处以|处)?罚款(?:人民币)?(\d+(?:\.\d+)?万?元)", clause)
                if not m:
                    continue
                bank, fine = m.groups()
                # A second branch may be abbreviated in the party column.
                parent = bank.split("股份有限公司")[0]+"股份有限公司"
                if bank not in party and not (parent in party and bank.startswith(parent) and bank[len(parent):] in party.split("及")[0].split("、")):
                    continue
                case = dict(bank=bank, fine=fine, reason=reason)
                if case not in cases:
                    cases.append(case)
    return cases


def penalty_detail(doc):
    detail=json.loads(get(f"https://www.nfra.gov.cn/cbircweb/DocInfo/SelectByDocId?docId={doc}"))["data"]
    if str(detail["docId"])!=str(doc):
        raise ValueError("docId")
    soup=BeautifulSoup(detail["docClob"],"html.parser")
    text=soup.get_text("",strip=True)
    return [k for k in CREDIT_TERMS if k in text], penalty_rows(soup)


def local_penalties():
    for title,url,stamp in list(regulation(4293))[:6]:
        doc=int(url.split("docId=")[1].split("&")[0])
        try:
            terms,cases=penalty_detail(doc)
            if terms:
                yield title+"（涉及"+"、".join(terms[:2])+"）",url,stamp,cases
        except (ValueError,KeyError,TypeError,requests.RequestException):
            continue


def refresh(path,now,write,hot):
    old=load_index(path)
    if old.get("policy")==2 and old.get("updated","")[:13] == now.strftime("%Y-%m-%d %H"):
        return old
    cutoff=(now.date()-timedelta(days=29)).isoformat()
    jobs=[(name,html_list,(name,url,selector,stamp)) for name,url,selector,stamp in LISTS]
    jobs.extend([(NFRA,local_penalties,()),(NFRA,regulation,(915,)),(NFRA,regulation,(861,)),(STATE,state,())])
    def collect(job):
        name,read,params=job
        records=[]
        seen=0
        try:
            for title,url,stamp,*extra in read(*params):
                match=DATE.search(stamp or "")
                title=" ".join((title or "").split())
                parsed=urlsplit(url)
                if not match or len(title)<5 or parsed.scheme!="https" or parsed.username or parsed.password:
                    continue
                day,clock=match.groups()
                try:
                    dt=datetime.strptime(day+" "+(clock or "00:00"),"%Y-%m-%d %H:%M")
                except ValueError:
                    continue
                seen+=1
                if day<cutoff or dt>now.replace(tzinfo=None):
                    continue
                records.append(dict(title=title,url=url,source=name,pub=day,clock=clock or "",
                                    tier="媒体报道" if name in MEDIA else "官方发布"))
                if read is local_penalties:
                    records[-1]["penalties"]=extra[0]
        except Exception as exc:
            print("credit source unavailable",name,type(exc).__name__)
        return name,seen,records
    entries={x["url"]:x for x in old.get("items",[]) if cutoff<=x["pub"]<=now.date().isoformat()}
    sources=set()
    with ThreadPoolExecutor(max_workers=5) as pool:
        for name,seen,records in pool.map(collect,jobs):
            if seen:
                sources.add(name)
            for row in records:
                entries[row["url"]]=row
        def check(row):
            try:
                return verify(row)
            except Exception:
                return None
        pending={x["search_url"]:x for x in hot if x.get("issue") and x["search_url"] not in entries}
        for row in pool.map(check,list(pending.values())[:30]):
            if row and cutoff<=row["pub"] and row["pub"]+" "+row["clock"]<=now.strftime("%Y-%m-%d %H:%M"):
                entries[row["url"]]=row
                sources.add(row["source"])
    flash=load_index(path.with_name("flash-news.json"))
    hosts={"财联社":"www.cls.cn","第一财经":"m.yicai.com","证券时报":"www.stcn.com","新华财经":"www.cnfin.com"}
    for name,health in flash.get("sources",{}).items():
        if name in hosts and health.get("ok"):
            sources.add(name)
    for item in flash.get("items",[]):
        url=item.get("url","")
        match=DATE.fullmatch(item.get("published",""))
        if not match or not url.startswith("https://") or urlsplit(url).netloc!=hosts.get(item.get("source")):
            continue
        day,clock=match.groups()
        if cutoff<=day<=now.date().isoformat() and item["published"]<=now.strftime("%Y-%m-%d %H:%M:%S"):
            entries.setdefault(url,dict(title=item["title"],url=url,source=item["source"],pub=day,clock=clock or "",tier="媒体报道"))
    if not sources or not entries:
        print("No fresh credit feeds; previous index preserved")
        return old
    items=sorted(filter(None,map(classify,entries.values())),key=lambda x:(x["pub"],x["clock"]),reverse=True)
    result=dict(policy=2,updated=now.strftime("%Y-%m-%d %H:%M"),sources=sorted(sources),items=items)
    write(path,result)
    print("credit index",len(items),"items from",len(sources),"publishers")
    return result
