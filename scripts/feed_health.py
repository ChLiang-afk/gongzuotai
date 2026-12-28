"""Check publisher snapshots, not just whether cron started."""
import json
import os
import sys
import syslog
from datetime import datetime, timezone, timedelta
from pathlib import Path

state=Path(os.environ["GZT_STATE_DIR"])
now=datetime.now(timezone(timedelta(hours=8)))
issues=[]
for name,key,limit in [
    ("hot-feed","updated",75),("flash-news","checked",35),
    ("credit-index","updated",145),("credit-daily","updated",145),
    ("topic-library","updated",840),("lpr","checked",180)
]:
    try:
        doc=json.loads(Path(name+".json").read_text("utf8"))
        stamp=datetime.fromisoformat(doc[key]).replace(tzinfo=now.tzinfo)
        if not timedelta(0)<=now-stamp<timedelta(minutes=limit):
            issues.append(name+" stale")
        if name=="hot-feed":
            if not any(not g.get("fin") and not g.get("stale") and g["items"] for g in doc["platforms"]):
                issues.append("no fresh hot lists")
        elif name!="lpr" and not doc["items"]:
            issues.append(name+" empty")
        elif name=="flash-news" and not any(s["ok"] for s in doc["sources"].values()):
            issues.append("no flash sources")
    except (OSError,KeyError,TypeError,ValueError,AttributeError):
        issues.append(name+" unreadable")
if now.hour>=9:
    mark=state/"daily.ok"
    if not mark.exists() or not mark.read_text().startswith(now.date().isoformat()):
        issues.append("daily collection incomplete")
result={"checked":now.isoformat(),"issues":issues}
tmp=state/"health.tmp"
tmp.write_text(json.dumps(result),encoding="utf8")
tmp.replace(state/"health.json")
print(result)
if issues:
    syslog.openlog("gongzuotai-feeds")
    syslog.syslog(syslog.LOG_WARNING,", ".join(issues))
    sys.exit(1)
