"""Build the public topic library from existing, public editorial inputs only."""
import json
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from urllib.parse import urlsplit
from fetch_hot import categorize_fin_title

SLOTS = (7, 14, 20)
DAILY_LIMIT = {7: 24, 14: 27, 20: 30}
CATEGORY_LIMIT = 140
EXCLUDE = re.compile(r"逾期.{0,5}(旷工|返岗|取件|报名|作废)|助贷招商|包下款|包过|赌球|彩票|无视征信|点击领取|私信我|无条件放款|游戏攻略|游戏负债|股票行情|减肥|明星八卦|家破人亡|翻身指南|拿捏不了|白送钱|^事关.{1,8}[，！：].{0,3}(?:公布|发布|消息)[！!。]?$|扛不住了|美联储|欧洲央行|英国央行|日本央行|科威特央行|韩国央行")
SPECIAL = [
    ("金融反诈", r"反诈|贷款骗局|电诈|金融诈骗|贷款诈骗|非法集资|刷流水|骗贷|虚假征信"),
    ("监管处罚", r"罚款|被罚|罚单|罚没|行政处罚|处罚决定"),
    ("金融反诈", r"签约中心.{0,10}骗局"),
    ("助贷行业", r"助贷|贷款中介|贷款服务费|贷款经纪|担保费"),
    ("信用卡", r"信用卡|账单分期|最低还款|透支额度"),
    ("公积金个税", r"公积金|商转公|个税|个人所得税|专项附加扣除"),
    ("经营贷实操", r"经营贷|经营性贷款|续贷|小微贷款|小微企业融资|普惠小微|创业担保贷款"),
    ("房抵贷", r"房抵|房贷|房产抵押|按揭|住房贷款|首付比例"),
    ("征信风控", r"征信|信用报告|信用记录|多头借贷|银行风控|失信被执行人"),
    ("负债管理", r"债务|催收|欠款|借款人.{0,10}逾期|逾期.{0,8}(还款|欠款|协商|借款|网贷|罚息|催收)|个人负债|负债人|网贷逾期|贷款逾期|不良贷款"),
    ("银行业务解读", r"银行.{0,14}(授信|审批|额度|贷款|利率|流水|存款|净利|净息差|限额|放款|拒贷)|银行存款|存单|储户|提前还贷|银行理财"),
    ("信贷政策", r"央行|金融监管总局|降息|降准|信贷政策|货币政策|贷款贴息|LPR"),
]
MAP = {"房贷公积金":"房抵贷","征信负债":"负债管理","经营贷":"经营贷实操",
       "信用卡消费贷":"银行业务解读","金融政策":"信贷政策","银行信贷":"银行业务解读"}


def classify(title):
    if EXCLUDE.search(title):
        return None
    base = categorize_fin_title(title)
    for cat, pattern in SPECIAL:
        if re.search(pattern, title, re.I) and (cat != "监管处罚" or base):
            return cat
    return MAP.get(base,base)


def normalize(title):
    text = unicodedata.normalize("NFKC",title).casefold()
    text = re.sub(r"^(?:快讯|最新消息|最新|突发|重磅|注意)[！!:：\s]+","",text)
    return re.sub(r"[^\w%+.-]", "", text)


def shingles(text):
    return {text[i:i+2] for i in range(len(text)-1)}


def slot_at(now):
    for hour in reversed(SLOTS):
        if now.hour >= hour:
            return now.replace(hour=hour,minute=0,second=0,microsecond=0)
    return (now-timedelta(days=1)).replace(hour=20,minute=0,second=0,microsecond=0)


def candidates(hot, snapshot, now):
    for row in hot:
        yield dict(title=row["hot_title"], source=row["source"], platform=row["platform"],
                   url=row["search_url"], pub=row["published_at"], issue=row["issue"],
                   summary=row.get("summary",""),kind="日报" if row["issue"] else "热榜")
    for row in snapshot.get("articles",[]):
        if not isinstance(row,dict) or not row.get("author"):
            continue
        pub = str(row.get("published_at") or "")[:10]
        if not (now.date()-timedelta(days=6)).isoformat() <= pub <= now.date().isoformat():
            continue
        yield dict(title=row.get("title",""), source=row["author"], platform=row.get("source",""),
                   url=row.get("url",""),pub=pub,issue="",kind="文章",
                   summary=row.get("summary",""),reads=row.get("read_count"),ratio=row.get("surgeRatio"))


def refresh(path, hot, snapshot, now, write):
    previous = json.loads(path.read_text("utf-8")) if path.exists() else {"items":[]}
    slot = slot_at(now)
    label = slot.strftime("%Y-%m-%d %H:%M")
    day = slot.date().isoformat()
    if previous.get("slot","") >= label:
        return
    old = previous["items"]
    today_count = sum(x["added"][:10]==day for x in old)
    remaining = max(0, DAILY_LIMIT[slot.hour]-today_count)
    urls, titles = set(), set()
    similar = defaultdict(list)

    def remember(row):
        title = normalize(row["title"])
        urls.add(row["url"].split("#")[0])
        titles.add(title)
        similar[tuple(re.findall(r"\d+(?:\.\d+)?",title))].append(shingles(title))

    for item in old:
        remember(item)
    groups = defaultdict(list)
    for entry in candidates(hot,snapshot,now):
        title = re.sub(r"\s+"," ",str(entry["title"])).strip()
        if title.startswith("【") and "】" in title:
            headline = title[1:title.index("】")]
            if len(headline) >= 12:
                title = headline
        if not 7 <= len(title) <= 70 or title.endswith(("…", "...")):
            continue
        if re.search(r"美国|日本|韩国|加拿大|英国|澳洲|澳大利亚|新西兰|科威特|欧元区|欧洲央行|美联储", title + str(entry["summary"] or "")[:80]) and re.search(r"房贷|央行|住房贷款|按揭",title):
            continue
        cat = classify(title)
        if not cat or not isinstance(entry["url"], str):
            continue
        try:
            parsed = urlsplit(entry["url"])
            if parsed.scheme not in {"https","http"} or not parsed.hostname or parsed.username or parsed.password:
                continue
        except (ValueError,TypeError):
            continue
        entry["title"] = title
        entry["cat"] = cat
        entry["summary"] = re.sub("<[^>]+>","",str(entry["summary"] or ""))[:340]
        entry["added"] = now.strftime("%Y-%m-%d %H:%M")
        official = parsed.hostname.endswith((".gov.cn",".pbccrc.org.cn"))
        entry["reason"] = "官方原文" if official else {"日报":"个贷日报收录","热榜":"平台热榜入选","文章":"近期同业文章"}[entry["kind"]]
        reads = entry.get("reads")
        if isinstance(reads,int) and reads > 0:
            entry["reason"] += f" · 采集时阅读 {reads:,}"
        score = (100 if official else 50 if entry["kind"]!="文章" else 0)
        score += min(15,(reads or 0)//3000) if isinstance(reads,int) else 0
        if isinstance(entry.get("ratio"), (float, int)) and entry["ratio"] >= 2:
            score += 7
        entry["priority"] = score
        groups[cat].append(entry)
    for group in groups.values():
        group.sort(key=lambda r:(r["priority"],r["pub"],r["issue"]),reverse=True)
    added = []
    while groups and len(added)<remaining:
        for cat in sorted(groups,key=lambda c:groups[c][0]["priority"],reverse=True):
            group=groups[cat]
            row=group.pop(0)
            if not group:
                del groups[cat]
            canonical=normalize(row["title"])
            if row["url"].split("#")[0] in urls or canonical in titles:
                continue
            grams=shingles(canonical)
            nums=tuple(re.findall(r"\d+(?:\.\d+)?",canonical))
            if any(2*len(other & grams) >= .83*(len(other)+len(grams)) for other in similar[nums]):
                continue
            remember(row)
            added.append(row)
            if len(added)>=remaining:
                break
    if not added and (not old or not hot and not snapshot.get("articles")):
        print("No qualifying sources yet. Retrying on the next run.")
        return
    counts=Counter()
    kept=[]
    for row in added+old:
        if counts[row["cat"]] < CATEGORY_LIMIT:
            kept.append(row)
            counts[row["cat"]]+=1
    write(path,{"version":1,"slot":label,"updated":now.strftime("%Y-%m-%d %H:%M"),
                "new":len(added),"categories":dict(counts),"items":kept})
    print(f"topic library {label}: {len(added)} new, {len(kept)} total")

