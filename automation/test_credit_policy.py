import unittest
from automation.credit_policy import classify


def row(title, source="中国银行", tier="官方发布"):
    return classify(dict(title=title,source=source,tier=tier))


class PolicyTest(unittest.TestCase):
    def test_noise(self):
        for title in ["信用卡系统升级公告","贷款积分抽奖活动","信用卡产品卡面调整","股票增持专项贷款",
                      "权益调整","信用卡保险服务","贷款中心招聘","贷款宣传获奖","基金销售公告",
                      "关于调整信用卡快捷支付交易限额","关于暂停部分信用卡服务的公告"]:
            self.assertIsNone(row(title),title)

    def test_priority(self):
        for title in ["个人经营性贷款利率调整","关于信用卡收费标准调整","小微企业贷款准入调整",
                      "提前还款规则修订","关于信用卡分期业务协议变更","信用卡征信服务条款调整"]:
            self.assertEqual(row(title)["grade"],"A",title)
        self.assertEqual(row("个人经营贷产品公告")["grade"],"B")
        self.assertEqual(row("个人经营贷利率调整","证券时报","媒体报道")["grade"],"C")

    def test_scope(self):
        self.assertEqual(row("广州分行房贷利率调整")["regions"],["广州"])
        self.assertEqual(row("关于调整贷款利率的公告")["regions"],[])
        self.assertEqual(row("全国贷款市场报价利率公告","中国人民银行")["regions"],["全国"])
        self.assertNotIn("全国",row("关于全国部分地区试点个人贷款业务","中国人民银行")["regions"])
