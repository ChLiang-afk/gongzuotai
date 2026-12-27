import unittest

from bs4 import BeautifulSoup
from automation.credit_index import penalty_rows


class PenaltyTest(unittest.TestCase):
    def parse(self, decision, reason="贷款管理不到位"):
        html = f"""<table>
        <tr><th>主要违法违规行为</th><th>当事人名称</th><th>行政处罚内容</th></tr>
        <tr><td>{reason}</td><td>示例银行股份有限公司甲支行、乙支行及相关责任人</td>
        <td>{decision}</td></tr></table>"""
        return penalty_rows(BeautifulSoup(html, "html.parser"))

    def test_branch_amounts_exclude_individuals(self):
        cases = self.parse("对示例银行股份有限公司甲支行罚款10万元；对示例银行股份有限公司乙支行罚款15万元，对某某给予警告并罚款2万元。")
        self.assertEqual([(c["bank"], c["fine"]) for c in cases], [
            ("示例银行股份有限公司甲支行", "10万元"),
            ("示例银行股份有限公司乙支行", "15万元")])

    def test_no_guessing(self):
        self.assertEqual(self.parse("合计罚款20万元"), [])
        self.assertEqual(self.parse("对其他银行罚款10万元"), [])
        self.assertEqual(self.parse("对示例银行股份有限公司甲支行罚款10万元", "保险销售违规"), [])
