(function (global) {
  'use strict';

  var STORAGE_KEY = 'flowcraft_studio_state_v1';

  var DOMAINS = [
    '全部', '财经', '商业', '科技', '职场', '教育', '健康', '生活',
    '情感', '文化', '读书', '设计', '摄影', '家居', '美食', '旅行', '其他'
  ];

  var BASELINE_BUCKETS = [
    { key: 'all', label: '全部基线' },
    { key: 'lt100', label: '100 以下' },
    { key: '100-500', label: '100-500' },
    { key: '500-1000', label: '500-1000' },
    { key: '1000-3000', label: '1000-3000' },
    { key: 'gt3000', label: '3000 以上' }
  ];

  var TIME_WINDOWS = [
    { key: '3h', label: '3小时内' },
    { key: '12h', label: '12小时内' },
    { key: '1d', label: '1天内' },
    { key: '2d', label: '2天内' },
    { key: '3d', label: '3天内' },
    { key: '7d', label: '7天内' },
    { key: 'all', label: '全部时间' },
    { key: 'custom', label: '自定义' }
  ];

  var SORT_OPTIONS = [
    { key: 'hotScore', label: '综合爆文分' },
    { key: 'surgeRatio', label: '爆发倍率' },
    { key: 'reads', label: '阅读量' },
    { key: 'comments', label: '评论量' },
    { key: 'likes', label: '点赞量' },
    { key: 'publishedAt', label: '发布时间' }
  ];

  function isoHoursAgo(h) {
    return new Date(Date.now() - h * 3600000).toISOString();
  }

  function createInitialArticles() {
    return [
      {
        id: 'art-1',
        title: '普通家庭真正拉开财务差距的，往往不是工资，而是这3笔“反直觉预算”',
        account: '微光财务笔记',
        domain: '财经',
        reads: 96400,
        likes: 3420,
        comments: 418,
        isOriginal: true,
        snapshotDate: '2026-12-03',
        publishedAt: isoHoursAgo(14),
        history90d: [780, 920, 640, 1120, 880, 950, 1020, 14500, 810, 870],
        hookType: '反常识 + 痛点对照',
        summary: '用具体家庭账本案例切入，打破“拼命省奶茶钱”的误区，强调大额固定支出决策与应急现金流管理。'
      },
      {
        id: 'art-2',
        title: 'AI 工具用了半年后我发现：真正淘汰人的不是技术，而是“不会拆解问题”',
        account: '灰犀牛手记',
        domain: '科技',
        reads: 74200,
        likes: 2980,
        comments: 312,
        isOriginal: true,
        snapshotDate: '2026-12-03',
        publishedAt: isoHoursAgo(9),
        history90d: [1200, 1450, 980, 1100, 1600, 1340, 1520, 1280],
        hookType: '行业焦虑转实操方法',
        summary: '从真实办公报错案例出发，给出“目标拆解-约束声明-结果校验”三步 Prompt 框架，收藏率极高。'
      },
      {
        id: 'art-3',
        title: '离职空窗期第 90 天：我没有去卷大厂，而是把业余清单做成了稳定副业',
        account: '松果成长录',
        domain: '职场',
        reads: 58900,
        likes: 2150,
        comments: 289,
        isOriginal: true,
        snapshotDate: '2026-12-03',
        publishedAt: isoHoursAgo(22),
        history90d: [380, 420, 510, 490, 360, 440, 610, 470, 520],
        hookType: '真实故事 + 可复制路径',
        summary: '以时间线复盘 90 天从零接单的踩坑清单，评论区共鸣强烈，带动大量转发。'
      },
      {
        id: 'art-4',
        title: '为什么越懂事的孩子，长大后越容易在亲密关系里委屈自己？',
        account: '晚风心理局',
        domain: '情感',
        reads: 88300,
        likes: 4120,
        comments: 605,
        isOriginal: true,
        snapshotDate: '2026-12-03',
        publishedAt: isoHoursAgo(2),
        history90d: [2100, 1850, 2400, 1980, 2300, 2050, 2240],
        hookType: '情绪共鸣 + 自我投射',
        summary: '精准命中“高敏感与讨好型人格”群体，结尾附带3个建立边界的微练习，互动率突破 6%。'
      },
      {
        id: 'art-5',
        title: '别再盲目买昂贵补剂了：体检报告上这 4 个指标，吃对家常菜就能稳住',
        account: '邻家食养志',
        domain: '健康',
        reads: 63500,
        likes: 2640,
        comments: 194,
        isOriginal: false,
        snapshotDate: '2026-12-03',
        publishedAt: isoHoursAgo(41),
        history90d: [1400, 1650, 1320, 1580, 1720, 1490],
        hookType: '避坑指南 + 实用清单',
        summary: '对照常见体检异常指标做通俗科普，适合家庭群转发，长尾阅读强。'
      },
      {
        id: 'art-6',
        title: '小县城开一家只做“周末主题”的社区书店，半年回本的底层账本',
        account: '在地商业观察',
        domain: '商业',
        reads: 41800,
        likes: 1520,
        comments: 176,
        isOriginal: true,
        snapshotDate: '2026-12-03',
        publishedAt: isoHoursAgo(54),
        history90d: [220, 310, 180, 290, 260, 240, 350, 275],
        hookType: '反常识小店样本',
        summary: '拆解房租、客单价、社群复购与周末活动坪效，吸引大量轻创业人群关注。'
      },
      {
        id: 'art-7',
        title: '把家里 80% 闲置清理掉之后，我整理出了这份“零纠结收纳法则”',
        account: '留白日常',
        domain: '生活',
        reads: 35600,
        likes: 1840,
        comments: 142,
        isOriginal: true,
        snapshotDate: '2026-12-02',
        publishedAt: isoHoursAgo(80),
        history90d: [650, 720, 580, 800, 690, 740],
        hookType: '极简对比 + 可抄作业',
        summary: '前后实拍对比+按使用频次划分动线，视觉直观，点赞收藏比高。'
      },
      {
        id: 'art-8',
        title: '给非设计出身的内容人：套用这 3 套“杂志感文字封面”，点击率翻倍',
        account: '版式实验室',
        domain: '设计',
        reads: 29400,
        likes: 1390,
        comments: 98,
        isOriginal: true,
        snapshotDate: '2026-12-02',
        publishedAt: isoHoursAgo(96),
        history90d: [3100, 3450, 2980, 3200, 3510, 3300],
        hookType: '工具干货 + 即拿即用',
        summary: '拆解字号比例、留白边距和撞色组合，贴合图文作者封面痛点。'
      }
    ];
  }

  var VISUAL_ITEMS = [
    { id: 'v-1', type: 'image', pool: 'today', title: '35岁以后才明白：最好的养生不是吃补品，而是少做这5件内耗的事', account: '静气生活社', domain: '健康', reads: 52400, likes: 2890, publishedAt: isoHoursAgo(10), color: 'linear-gradient(155deg,#1e3a8a,#0d9488)', coverTag: '大字情绪金句' },
    { id: 'v-2', type: 'image', pool: 'today', title: '极简主义第3年：这8类东西我再也不会买回家', account: '留白日常', domain: '生活', reads: 43100, likes: 2140, publishedAt: isoHoursAgo(16), color: 'linear-gradient(155deg,#334155,#0f172a)', coverTag: '清单对比封面' },
    { id: 'v-3', type: 'image', pool: 'history', title: '一个人住的小出租屋，花300元改造出杂志感阅读角', account: '微居手记', domain: '家居', reads: 61800, likes: 3420, publishedAt: isoHoursAgo(65), color: 'linear-gradient(155deg,#9a3412,#d97706)', coverTag: '前后改造实拍' },
    { id: 'v-4', type: 'image', pool: 'history', title: '读完这4本冷门历史书，突然看懂了当下的周期规律', account: '青灯书房', domain: '读书', reads: 38900, likes: 1960, publishedAt: isoHoursAgo(90), color: 'linear-gradient(155deg,#4c1d95,#2563eb)', coverTag: '书单拼图流' },
    { id: 'v-5', type: 'image', pool: 'today', title: '新手做副业最容易踩的6个信息差陷阱（附避坑对照表）', account: '灰犀牛手记', domain: '职场', reads: 47200, likes: 2310, publishedAt: isoHoursAgo(19), color: 'linear-gradient(155deg,#065f46,#047857)', coverTag: '手写体对比图' },
    { id: 'vd-1', type: 'video', pool: 'today', title: '下班后15分钟搞定一人食快手晚饭，不用洗一堆锅', account: '阿木小灶', fans: 4200, domain: '美食', reads: 184000, likes: 9600, publishedAt: isoHoursAgo(8), color: 'linear-gradient(155deg,#7c2d12,#ea580c)', coverTag: '4.2k粉 · 18.4w播' },
    { id: 'vd-2', type: 'video', pool: 'today', title: '把老家闲置阳台改成小茶室，花费不到600块', account: '山风木作', fans: 2800, domain: '生活', reads: 142000, likes: 8120, publishedAt: isoHoursAgo(13), color: 'linear-gradient(155deg,#1e293b,#475569)', coverTag: '2.8k粉 · 14.2w播' },
    { id: 'vd-3', type: 'video', pool: 'today', title: '普通人手机拍出电影感逆光人像，只需要调这2个参数', account: '光影小陈', fans: 6100, domain: '摄影', reads: 119000, likes: 6430, publishedAt: isoHoursAgo(20), color: 'linear-gradient(155deg,#312e81,#4f46e5)', coverTag: '6.1k粉 · 11.9w播' }
  ];

  var TRENDS_DATA = [
    {
      platform: '科技与开源',
      items: [
        { id: 'tr-1', title: '本地优先（Local-First）Web 应用架构重新受到开发者青睐', heat: '284万热度', url: 'https://news.ycombinator.com' },
        { id: 'tr-2', title: '多智能体工作流在内容自动化生产中的真实落地成本评测', heat: '192万热度', url: 'https://github.com/trending' },
        { id: 'tr-3', title: '轻量化边缘推理与个人知识库检索实战', heat: '145万热度', url: 'https://juejin.cn' }
      ]
    },
    {
      platform: '社会与消费讨论',
      items: [
        { id: 'tr-4', title: '年轻人开始流行“反向消费”：宁愿花钱买时间也不囤便宜货', heat: '760万热度', url: 'https://www.zhihu.com' },
        { id: 'tr-5', title: '为什么越来越多小店选择只营业周五到周日？', heat: '512万热度', url: 'https://weibo.com' },
        { id: 'tr-6', title: '跨城通勤与混合办公下的个人时间管理新趋势', heat: '318万热度', url: 'https://www.douban.com' }
      ]
    },
    {
      platform: '职场与效率',
      items: [
        { id: 'tr-7', title: '“一人公司”如何利用自动化工具替代传统外包链路', heat: '420万热度', url: 'https://www.zhihu.com' },
        { id: 'tr-8', title: '年底复盘季：怎样写出让领导和自己都看得进去的工作总结', heat: '298万热度', url: 'https://www.bilibili.com' },
        { id: 'tr-9', title: '35岁职场转型期，哪些隐性经验最容易被低估？', heat: '241万热度', url: 'https://weibo.com' }
      ]
    }
  ];

  var TOPIC_MATRIX = [
    { id: 'tp-1', cat: '职场效率', sub: '个体成长与转型', angle: '反常识', title: '别再盲目考证了：真正决定你跳槽溢价的，是这 3 项可迁移作品集', why: '打破“堆证书”惯性认知，直接给出可执行替代路径。' },
    { id: 'tp-2', cat: '职场效率', sub: '个体成长与转型', angle: '实操清单', title: '打工人每天省下 1 小时的“信息降噪工作流”配置清单', why: '具体到可落地的步骤，读者看完容易收藏转发。' },
    { id: 'tp-3', cat: '家庭与理财', sub: '消费与家庭预算', angle: '痛点避坑', title: '看似省钱实则最烧钱的 5 种伪精打细算，你中了几条？', why: '强互动自检型选题，评论区极易引发对号入座讨论。' },
    { id: 'tp-4', cat: '家庭与理财', sub: '消费与家庭预算', angle: '情绪共鸣', title: '月薪过万却依然攒不下钱的背后：我们都在为“补偿心理”买单', why: '把冷冰冰的记账上升到情绪价值共鸣，转发率高。' },
    { id: 'tp-5', cat: 'AI与创作', sub: '自媒体起号', angle: '反常识', title: '写不出爆款不是因为文笔差，而是你把 80% 时间花错了地方', why: '直击创作者核心焦虑，把重点拉回“选题与结构”。' },
    { id: 'tp-6', cat: 'AI与创作', sub: '自媒体起号', angle: '实操清单', title: '新手从 0 起号前 14 天测试指南：用最小成本验证赛道正反馈', why: '明确周期与测试指标，降低新人启动门槛。' }
  ];

  var INITIAL_ACCOUNTS = [
    { id: 'ac-1', name: '微光财务笔记', niche: '极简、存钱', month: '2026-11', avgReads: '1.2万', freq: '周更3篇', monetize: '专栏 + 理财科普合作', note: '擅长用家庭真实账本做标题对比，复读率高' },
    { id: 'ac-2', name: '灰犀牛手记', niche: '科技、效率', month: '2026-11', avgReads: '1.8万', freq: '周更2篇', monetize: '效率工具社群 + 课程', note: '技术概念生活化翻译，每篇必配操作截图或流程清单' },
    { id: 'ac-3', name: '在地商业观察', niche: '小众创业、民生', month: '2026-11', avgReads: '9,800', freq: '周更2篇', monetize: '商业案例专栏', note: '专挖三四线小店真实盈亏模型，故事性强' },
    { id: 'ac-4', name: '晚风心理局', niche: '情感、成长', month: '2026-10', avgReads: '2.4万', freq: '周更4篇', monetize: '情感咨询 + 书单带货', note: '金句密度高，结尾固定设计互动提问拉升评论' }
  ];

  function createDefaultState() {
    return {
      theme: 'light',
      railCollapsed: false,
      algoParams: Object.assign({}, global.FlowEngine.DEFAULT_PARAMS),
      articles: createInitialArticles(),
      benchmarkAccounts: INITIAL_ACCOUNTS.slice(),
      savedItems: [
        { id: 'sv-1', type: '选题', title: '别再盲目考证了：真正决定你跳槽溢价的，是这 3 项可迁移作品集', source: '选题矩阵库' }
      ],
      drafts: [
        {
          id: 'dr-1',
          title: '爆款结构复盘模板（可复用）',
          content: '1. 标题公式：[具体人群] + [反常识结论] + [可量化收益/数字]\n2. 开头前150字：抛一个真实痛点场景，不要讲大道理\n3. 中段推进：3个小标题，每个小标题用“结论 + 案例 + 动作”结构\n4. 结尾钩子：留一个低门槛提问，引导读者在评论区分享经历。'
        }
      ],
      draftVersions: []
    };
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      return Object.assign(createDefaultState(), JSON.parse(raw));
    } catch (e) {
      return createDefaultState();
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  global.FlowData = {
    DOMAINS: DOMAINS,
    BASELINE_BUCKETS: BASELINE_BUCKETS,
    TIME_WINDOWS: TIME_WINDOWS,
    SORT_OPTIONS: SORT_OPTIONS,
    VISUAL_ITEMS: VISUAL_ITEMS,
    TRENDS_DATA: TRENDS_DATA,
    TOPIC_MATRIX: TOPIC_MATRIX,
    loadState: loadState,
    saveState: saveState,
    escapeHtml: escapeHtml,
    uid: function (prefix) {
      return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    }
  };
})(window);
