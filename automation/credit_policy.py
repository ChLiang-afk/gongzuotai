"""Shared eligibility and geography for credit search, including old cached records."""
import re

BANKS = {"中国银行","建设银行","农业银行","工商银行","邮储银行","中信银行","平安银行"}
CITIES = "深圳 广州 东莞 佛山 惠州 武汉 北京 上海 杭州 成都 南京 重庆 天津 苏州 珠海 中山 江门 兰州 宁波 厦门 福州 青岛 济南 郑州 合肥 长沙 沈阳 西安 宜春 吉安 萍乡 南昌 长春 太原 庆阳 莆田".split()
NOISE = re.compile(
    r"系统.{0,6}(维护|升级|切换)|暂停.{0,10}服务|网点.{0,6}(搬迁|迁址|停业)|招聘|抽奖|积分|满减|立减|卡面|卡样|权益|纪念[币钞]|贵金属|"
    r"基金销售|保险服务|保险销售|理财产品|托管业务|采购|招标|中标|档案整理|获奖|荣获|领导视察|调研|座谈会|会议在|工作会议|宣讲|党建|机关干部|应急响应|应急响|双随机|信用修复公告（|精神学习|获评|开幕式|新闻发布会预告|"
    r"增持|回购专项|股东借款|担保额度预计|为.{0,12}子公司.{0,12}担保|上市公司.{0,12}担保|资本公积|盈余公积|"
    r"内部渠道|内部消息|保证放款|无条件放款|包批|秒批|免审核|限时抢|扫码申请|抽好礼|新客专享|美联储|日本央行|欧洲央行|以色列央行")
TOPIC = re.compile(
    r"贷款|信贷|房贷|房抵贷|借贷|按揭|抵押贷|信用贷|车贷|助贷|经营贷|消费贷|网贷|税贷|票贷|小微贷|普惠金融|"
    r"消费金融|个人融资|小微企业融资|融资担保|住房公积金|商转公|首付比例|信用卡|借款|征信|信用报告|信用修复|"
    r"还款|逾期|催收|不良资产|个人债务|LPR|货币政策|存款利率|降准|降息|金融消费者|金融监管总局发布|金融监管局发布|金融纠纷|金融领域纠纷|金融.{0,5}诈骗|"
    r"反诈|住宅销售价格|商品住宅|房地产市场|居民收入|个人信息保护",re.I)
CHANGE = re.compile("调整|修订|变更|修改|启用|实施|新规|利率|费率|收费|还款|协议|条款|领用合约|章程|额度|定价|贴息|展期|延期|征信|担保|准入|提前结清|LPR",re.I)


def classify(row):
    title = row["title"]
    source = row["source"]
    if NOISE.search(title):
        return None
    bank = source in BANKS
    if not TOPIC.search(title):
        return None
    if "公积金管理中心" in source and not re.search("贷款|还款|缴存|提取|商转公|利率|额度|首付",title):
        return None
    if bank and re.search("快捷支付|支付限额|刷卡礼|礼遇|联名卡发行|尊享|有奖|礼品|专属福利|促销",title):
        return None
    if bank and not CHANGE.search(title) and not re.search("贷款产品|贷款业务|信贷产品|贷款服务|经营贷|房抵贷|消费贷|税贷|票贷",title):
        return None
    media = row["tier"] != "官方发布"
    grade = "C" if media else "B" if bank and not CHANGE.search(title) else "A"
    return dict(row, grade=grade, kind="媒体报道" if media else "银行公告" if bank else "公共机构", **scope(row))


def scope(row):
    title = row["title"]
    source = row["source"]
    text = title + (" "+source if "公积金" in source or "分行" in source else "")
    cities = [c for c in CITIES if c in text]
    if cities:
        return dict(regions=cities, scope="、".join(cities))
    if re.search(r"分行|支行|监管分局|监管局|公积金中心|本市|本省|当地|分中心|部分城市|试点城市",text):
        return dict(regions=[], scope="地方信息")
    if (row["tier"]=="官方发布" and source in {"中国政府网","中国人民银行","国家金融监督管理总局","中国人民银行征信中心","国家统计局"}
            and re.search("全国|贷款市场报价利率|货币政策委员会",title)
            and not re.search("试点|部分地区|分支机构",title)):
        return dict(regions=["全国"], scope="全国")
    return dict(regions=[],scope="")
