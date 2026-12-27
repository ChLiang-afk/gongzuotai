import json
import unittest
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from daily.publish import CST, eligible, supplement


class SourceTest(unittest.TestCase):
    now = datetime(2026, 12, 23, 9, tzinfo=CST)

    def row(self, n, **changes):
        return dict(dict(tier="官方发布", title="信用卡收费调整"+str(n),
                         url=f"https://www.boc.cn/test/{n}", pub="2026-12-22"), **changes)

    def test_origin_date_theme(self):
        rejected = [self.row(1, url="https://www.boc.cn.example.org/test"),
                    self.row(2, pub="2026-12-20", clock="08:59"),
                    self.row(3, pub="2026-12-24"), self.row(4, title="信用卡新春礼遇"),
                    self.row(5, tier="媒体报道"), self.row(6, title="系统维护调整"),
                    self.row(7, pub=""), self.row(8, title="银行招聘")]
        self.assertEqual(eligible(self.now, rejected), [])
        self.assertEqual(len(eligible(self.now, [self.row(9)])), 1)

    def test_history_and_limit(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)
            (path/"2026-12-22.json").write_text(json.dumps({"items":[self.row(0)]}),encoding="utf8")
            data={"items":[self.row(1)]}
            rows=eligible(self.now,[self.row(i) for i in range(8)])
            supplement(data,self.now,path,rows)
            self.assertEqual([r["url"] for r in data["items"]],[self.row(i)["url"] for i in (1,2,3,4)])

    def test_duplicate_lpr(self):
        with TemporaryDirectory() as tmp:
            data={"items":[self.row(1,title="本月LPR公布")]}
            row=self.row(2,title="贷款市场报价利率",url="https://www.pbc.gov.cn/test")
            supplement(data,self.now,Path(tmp),eligible(self.now,[row]))
            self.assertEqual(len(data["items"]),1)
