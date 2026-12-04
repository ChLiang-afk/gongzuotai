(function () {
  'use strict';

  var Engine = window.FlowEngine;
  var Data = window.FlowData;
  var Studio = window.FlowStudio;
  var esc = Data.escapeHtml;

  var state = Data.loadState();
  var currentView = 'radar';
  var currentVisualType = 'image';
  var currentAgent = 'locator';
  var activeDraftId = state.drafts[0] ? state.drafts[0].id : null;
  var currentDraftMode = 'edit';
  var linkedContextArticle = null;
  var agentHistories = { locator: [], titleLab: [], breakdown: [], rewriter: [] };
  var remoteTrends = null;
  var editorialBriefs = [];
  var writerApiStatus = { available: false, generateUrl: '' };

  var radarFilters = {
    domain: '全部',
    baselineBucket: 'all',
    timeWindow: 'all',
    customStart: '',
    customEnd: '',
    sortBy: 'hotScore',
    keyword: '',
    snapshotDate: 'all',
    originalOnly: false,
    highEngage: false,
    excludeWords: ''
  };

  var trendPlatformFilter = '全部';
  var accountNicheFilter = '全部';

  var VIEW_META = {
    radar: { title: '黑马爆款雷达', sub: '基于 90 天滚动阅读基线，识别小体量账号的异常突破内容' },
    visuals: { title: '视觉封面与视频流', sub: '图文封面双池混排策略与短视频粉丝口径榜单' },
    trends: { title: '全网信号热榜', sub: '跨平台高频热点聚合，自动联动待核实选题队列' },
    topics: { title: '选题矩阵库', sub: '按赛道与心理钩子分类的可复用结构化选题库' },
    accounts: { title: '标杆账号观察池', sub: '按月归档研究优质低粉起号账号的更新与变现模型' },
    workshop: { title: 'AI 创作工坊', sub: '多专家角色协作：支持在线大模型直连与离线结构化引擎' },
    vault: { title: '收藏与草稿箱', sub: '本地多版本草稿管理 + 公众号内联样式一键排版复制' }
  };

  function $(id) {
    return document.getElementById(id);
  }

  function toast(msg) {
    var stack = $('toastStack');
    if (!stack) return;
    var el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(function () { el.remove(); }, 2600);
  }

  function applyShellState() {
    document.documentElement.setAttribute('data-theme', state.theme || 'light');
    $('studioShell').classList.toggle('rail-collapsed', Boolean(state.railCollapsed));
    $('vaultCountPill').textContent = String(state.savedItems.length + state.drafts.length);
  }

  function switchView(view) {
    if (!VIEW_META[view]) return;
    currentView = view;
    document.querySelectorAll('.panel').forEach(function (p) {
      p.classList.toggle('active', p.id === 'view-' + view);
    });
    document.querySelectorAll('.rail-item[data-view]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view);
    });
    $('headerTitle').textContent = VIEW_META[view].title;
    $('headerSub').textContent = VIEW_META[view].sub;
    $('studioShell').classList.remove('mobile-rail-open');
    renderCurrentView();
  }

  function renderCurrentView() {
    if (currentView === 'radar') renderRadar();
    if (currentView === 'visuals') renderVisuals();
    if (currentView === 'trends') renderTrends();
    if (currentView === 'topics') renderTopics();
    if (currentView === 'accounts') renderAccounts();
    if (currentView === 'workshop') renderWorkshop();
    if (currentView === 'vault') renderVault();
  }

  function syncAlgoSliders() {
    var p = state.algoParams;
    $('paramMinReads').value = p.minReads;
    $('paramMaxBaseline').value = p.maxBaseline;
    $('paramMinSurge').value = p.minSurge;
    $('paramMeanAlpha').value = p.meanAlpha;
    $('paramEngageWeight').value = p.engageWeight;

    $('valMinReads').textContent = Number(p.minReads).toLocaleString('zh-CN');
    $('valMaxBaseline').textContent = Number(p.maxBaseline).toLocaleString('zh-CN');
    $('valMinSurge').textContent = Number(p.minSurge).toFixed(1) + '×';
    $('valMeanAlpha').textContent = Number(p.meanAlpha).toFixed(2);
    $('valEngageWeight').textContent = Number(p.engageWeight).toFixed(2);

    $('formulaReadout').textContent =
      '基线 = max(90天中位数, 均值 × ' + Math.round(p.meanAlpha * 100) + '%) ｜ 入榜条件：阅读 ≥ ' +
      Number(p.minReads).toLocaleString('zh-CN') + ' 且 基线 ≤ ' +
      Number(p.maxBaseline).toLocaleString('zh-CN') + ' 且 爆发倍率 ≥ ' +
      Number(p.minSurge).toFixed(1) + '×';
  }

  function renderRadarFilterChips() {
    $('radarDomainChips').innerHTML = Data.DOMAINS.map(function (d) {
      return '<button class="chip ' + (radarFilters.domain === d ? 'active' : '') + '" data-r-domain="' + esc(d) + '">' + esc(d) + '</button>';
    }).join('');

    $('radarBaselineChips').innerHTML = Data.BASELINE_BUCKETS.map(function (b) {
      return '<button class="chip ' + (radarFilters.baselineBucket === b.key ? 'active' : '') + '" data-r-bucket="' + esc(b.key) + '">' + esc(b.label) + '</button>';
    }).join('');

    $('radarTimeChips').innerHTML = Data.TIME_WINDOWS.map(function (t) {
      return '<button class="chip ' + (radarFilters.timeWindow === t.key ? 'active' : '') + '" data-r-time="' + esc(t.key) + '">' + esc(t.label) + '</button>';
    }).join('');

    $('radarCustomDateWrap').hidden = radarFilters.timeWindow !== 'custom';

    $('radarSortChips').innerHTML = Data.SORT_OPTIONS.map(function (s) {
      return '<button class="chip ' + (radarFilters.sortBy === s.key ? 'active' : '') + '" data-r-sort="' + esc(s.key) + '">' + esc(s.label) + '</button>';
    }).join('');

    var dates = ['all'];
    state.articles.forEach(function (a) {
      if (a.snapshotDate && dates.indexOf(a.snapshotDate) === -1) dates.push(a.snapshotDate);
    });
    $('radarSnapshotSelect').innerHTML = dates.map(function (d) {
      return '<option value="' + esc(d) + '">' + (d === 'all' ? '全部批次日期' : '批次 ' + esc(d)) + '</option>';
    }).join('');
    $('radarSnapshotSelect').value = radarFilters.snapshotDate;
  }

  function renderRadar() {
    syncAlgoSliders();
    renderRadarFilterChips();

    var results = Engine.rankAndFilterArticles(state.articles, radarFilters, state.algoParams);
    $('radarCountPill').textContent = String(results.length);
    $('radarResultSummary').textContent = '命中 ' + results.length + ' 篇（池总计 ' + state.articles.length + ' 篇）';

    if (!results.length) {
      $('radarList').innerHTML = '<div class="card muted-text" style="text-align:center;padding:36px;">当前算法阈值或筛选条件下暂无命中文章，试试放宽条件或重置筛选。</div>';
      return;
    }

    $('radarList').innerHTML = results.map(function (item, idx) {
      return '<div class="radar-row-card">' +
        '<div class="radar-rank ' + (idx < 3 ? 'top' : '') + '">' + (idx + 1) + '</div>' +
        '<div class="radar-main">' +
          '<div class="radar-title" data-inspect-article="' + esc(item.id) + '">' + esc(item.title) + '</div>' +
          '<div class="radar-meta">' +
            '<span class="tag-pill">' + esc(item.domain) + '</span>' +
            '<span>账号：' + esc(item.account) + '</span>' +
            '<span>基线：' + item.baseline.toLocaleString('zh-CN') + '</span>' +
            '<span>' + (item.isOriginal ? '原创' : '非原创') + '</span>' +
            '<span>爆文分 ' + item.hotScore + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="radar-metrics">' +
          '<div class="metric-box"><div class="metric-val">' + item.reads.toLocaleString('zh-CN') + '</div><div class="metric-lbl">阅读</div></div>' +
          '<div class="metric-box"><div class="metric-val">' + item.engageRate + '%</div><div class="metric-lbl">互动率</div></div>' +
          '<div class="surge-pill">' + item.surgeRatio + '× 爆发</div>' +
          '<div class="row-actions">' +
            '<button class="btn-outline btn-sm" data-inspect-article="' + esc(item.id) + '">透视</button>' +
            '<button class="btn-accent btn-sm" data-send-workshop="' + esc(item.id) + '">拆解</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function openArticleInspector(articleId) {
    var raw = state.articles.find(function (a) { return a.id === articleId; });
    if (!raw) return;
    var item = Engine.evaluateArticle(raw, state.algoParams);
    $('inspectorTitle').textContent = '算法与结构透视';
    $('inspectorBody').innerHTML =
      '<div><span class="angle-badge">' + esc(item.domain) + ' · ' + esc(item.hookType || '常规切入') + '</span>' +
      '<h3 style="margin-top:8px;font-size:15px;">' + esc(item.title) + '</h3>' +
      '<p class="muted-text" style="margin-top:4px;">账号：' + esc(item.account) + ' · 批次 ' + esc(item.snapshotDate) + '</p></div>' +
      '<div class="stat-grid-2">' +
        '<div class="stat-mini-card"><div class="muted-text">90天中位数</div><strong>' + item.median90d.toLocaleString('zh-CN') + '</strong></div>' +
        '<div class="stat-mini-card"><div class="muted-text">均值 × ' + state.algoParams.meanAlpha + '</div><strong>' + item.weightedMean90d.toLocaleString('zh-CN') + '</strong></div>' +
        '<div class="stat-mini-card"><div class="muted-text">最终账号基线</div><strong>' + item.baseline.toLocaleString('zh-CN') + '</strong></div>' +
        '<div class="stat-mini-card"><div class="muted-text">爆发倍率</div><strong style="color:var(--teal);">' + item.surgeRatio + '×</strong></div>' +
      '</div>' +
      '<div class="stat-mini-card"><div class="muted-text" style="margin-bottom:4px;">历史 90 天采样阅读序列</div>' +
      '<div style="font-size:12px;word-break:break-all;">' + esc((item.history90d || []).join(' , ')) + '</div></div>' +
      '<div><strong style="font-size:13px;">内容逻辑摘要</strong><p style="font-size:13px;color:var(--text-sub);margin-top:4px;">' + esc(item.summary || '暂无摘要') + '</p></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
        '<button class="btn-accent btn-sm" id="inspSaveBtn">收藏到灵感库</button>' +
        '<button class="btn-outline btn-sm" id="inspToWorkshopBtn">带入 AI 工坊二创</button>' +
      '</div>';

    $('inspectorDrawer').hidden = false;
    $('inspSaveBtn').onclick = function () {
      saveInspiration('爆文雷达', item.title, item.account + ' (' + item.surgeRatio + '×)');
    };
    $('inspToWorkshopBtn').onclick = function () {
      linkedContextArticle = item;
      $('inspectorDrawer').hidden = true;
      handoffToWorkshop('breakdown', item.title);
    };
  }

  function renderVisuals() {
    var domainSet = ['全部'];
    Data.VISUAL_ITEMS.forEach(function (v) {
      if (v.type === currentVisualType && domainSet.indexOf(v.domain) === -1) domainSet.push(v.domain);
    });
    var prevDomain = $('visualDomainSelect').value || '全部';
    $('visualDomainSelect').innerHTML = domainSet.map(function (d) {
      return '<option value="' + esc(d) + '">' + esc(d) + '</option>';
    }).join('');
    $('visualDomainSelect').value = domainSet.indexOf(prevDomain) !== -1 ? prevDomain : '全部';

    var kw = ($('visualSearchInput').value || '').trim().toLowerCase();
    var dom = $('visualDomainSelect').value;
    var sortBy = $('visualSortSelect').value;

    var pool = Data.VISUAL_ITEMS.filter(function (v) {
      if (v.type !== currentVisualType) return false;
      if (dom !== '全部' && v.domain !== dom) return false;
      return !kw || v.title.toLowerCase().indexOf(kw) !== -1 || v.account.toLowerCase().indexOf(kw) !== -1;
    }).sort(function (a, b) {
      if (sortBy === 'publishedAt') return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
      return (b[sortBy] || 0) - (a[sortBy] || 0);
    });

    if (currentVisualType === 'image') {
      var todayCnt = pool.filter(function (x) { return x.pool === 'today'; }).length;
      var histCnt = pool.filter(function (x) { return x.pool === 'history'; }).length;
      $('visualPoolBar').textContent = '双池混排模式：当日新增 ' + todayCnt + ' 条 + 历史精选补充 ' + histCnt + ' 条';
    } else {
      $('visualPoolBar').textContent = '短视频口径：直接按作者粉丝量与播放量评估，共 ' + pool.length + ' 条';
    }

    $('visualGrid').innerHTML = pool.map(function (v, idx) {
      return '<div class="visual-card">' +
        '<div class="visual-cover" style="background:' + esc(v.color) + '">' +
          '<span class="cover-rank">#' + (idx + 1) + ' · ' + esc(v.domain) + '</span>' +
          '<div class="cover-headline">' + esc(v.title.slice(0, 26)) + '</div>' +
          '<span class="cover-rank">' + esc(v.coverTag) + '</span>' +
        '</div>' +
        '<div class="visual-card-foot">' +
          '<div class="visual-title">' + esc(v.title) + '</div>' +
          '<div class="visual-stats"><span>' + esc(v.account) + '</span><span>' + v.reads.toLocaleString('zh-CN') + ' 阅读/播</span></div>' +
          '<button class="btn-outline btn-sm" data-visual-use="' + esc(v.title) + '">提取做选题</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderTrends() {
    if (editorialBriefs.length) {
      $('editorialQueueStrip').hidden = false;
      $('editorialQueueStrip').innerHTML =
        '<div class="toolbar-split"><strong>待核实选题队列（来自 hot_queue.py 自动关联）</strong><span class="muted-text">仅作选题线索，发文前请核实原始出处</span></div>' +
        '<div class="queue-items-row">' +
        editorialBriefs.slice(0, 4).map(function (b) {
          return '<button class="chip" data-trend-write="' + esc(b.topic) + '">[' + esc(b.platform) + '] ' + esc(b.topic.slice(0, 26)) + '</button>';
        }).join('') +
        '</div>';
    } else {
      $('editorialQueueStrip').hidden = true;
    }

    var sourceGroups = remoteTrends || Data.TRENDS_DATA;
    var platforms = ['全部'].concat(sourceGroups.map(function (g) { return g.platform; }));
    $('trendPlatformChips').innerHTML = platforms.map(function (p) {
      return '<button class="chip ' + (trendPlatformFilter === p ? 'active' : '') + '" data-trend-plat="' + esc(p) + '">' + esc(p) + '</button>';
    }).join('');

    var kw = ($('trendSearchInput').value || '').trim().toLowerCase();
    var groups = sourceGroups.filter(function (g) {
      return trendPlatformFilter === '全部' || g.platform === trendPlatformFilter;
    });

    $('trendsGrid').innerHTML = groups.map(function (g) {
      var items = (g.items || []).filter(function (it) {
        return !kw || (it.title || '').toLowerCase().indexOf(kw) !== -1;
      });
      return '<div class="trend-col-card">' +
        '<div class="trend-col-head"><span>' + esc(g.platform) + '</span><span class="muted-text">' + items.length + ' 条</span></div>' +
        items.map(function (it, idx) {
          return '<div class="trend-item">' +
            '<div class="trend-item-title">#' + (idx + 1) + ' ' + esc(it.title) + '</div>' +
            '<div class="trend-item-foot">' +
              '<span class="muted-text">' + esc(it.heat || '') + '</span>' +
              '<div class="trend-item-actions">' +
                '<button class="btn-outline btn-sm" data-save-trend="' + esc(it.title) + '">收藏</button>' +
                '<button class="btn-accent btn-sm" data-trend-write="' + esc(it.title) + '">去拆解</button>' +
              '</div>' +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';
    }).join('');
  }

  function initTopicSelectors() {
    var cats = ['全部'].concat(Array.from(new Set(Data.TOPIC_MATRIX.map(function (t) { return t.cat; }))));
    $('topicCategorySelect').innerHTML = cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    syncTopicSubOptions();
  }

  function syncTopicSubOptions() {
    var cat = $('topicCategorySelect').value || '全部';
    var subs = ['全部'];
    Data.TOPIC_MATRIX.forEach(function (t) {
      if ((cat === '全部' || t.cat === cat) && subs.indexOf(t.sub) === -1) subs.push(t.sub);
    });
    $('topicSubSelect').innerHTML = subs.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('');
  }

  function renderTopics() {
    var cat = $('topicCategorySelect').value || '全部';
    var sub = $('topicSubSelect').value || '全部';
    var angle = $('topicAngleSelect').value || 'all';
    var kw = ($('topicSearchInput').value || '').trim().toLowerCase();

    var list = Data.TOPIC_MATRIX.filter(function (t) {
      if (cat !== '全部' && t.cat !== cat) return false;
      if (sub !== '全部' && t.sub !== sub) return false;
      if (angle !== 'all' && t.angle !== angle) return false;
      return !kw || t.title.toLowerCase().indexOf(kw) !== -1 || t.why.toLowerCase().indexOf(kw) !== -1;
    });

    $('topicsGrid').innerHTML = list.map(function (t) {
      return '<div class="topic-card">' +
        '<div><span class="angle-badge">' + esc(t.angle) + ' · ' + esc(t.sub) + '</span></div>' +
        '<div class="topic-title">' + esc(t.title) + '</div>' +
        '<div class="topic-why">' + esc(t.why) + '</div>' +
        '<div class="card-actions-bar">' +
          '<button class="btn-outline btn-sm" data-save-topic="' + esc(t.title) + '">收藏选题</button>' +
          '<button class="btn-accent btn-sm" data-topic-write="' + esc(t.title) + '">带入 AI 二创</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderAccounts() {
    var niches = ['全部'];
    state.benchmarkAccounts.forEach(function (a) {
      if (niches.indexOf(a.niche) === -1) niches.push(a.niche);
    });
    $('accountNicheChips').innerHTML = niches.map(function (n) {
      return '<button class="chip ' + (accountNicheFilter === n ? 'active' : '') + '" data-acc-niche="' + esc(n) + '">' + esc(n) + '</button>';
    }).join('');

    var month = $('accountMonthSelect').value;
    var kw = ($('accountSearchInput').value || '').trim().toLowerCase();
    var list = state.benchmarkAccounts.filter(function (a) {
      if (a.month !== month) return false;
      if (accountNicheFilter !== '全部' && a.niche !== accountNicheFilter) return false;
      return !kw || a.name.toLowerCase().indexOf(kw) !== -1 || (a.note || '').toLowerCase().indexOf(kw) !== -1;
    });

    $('accountsGrid').innerHTML = list.length ? list.map(function (a) {
      return '<div class="account-card">' +
        '<div class="toolbar-split"><strong>' + esc(a.name) + '</strong><span class="angle-badge">' + esc(a.niche) + '</span></div>' +
        '<div class="muted-text">均值阅读：' + esc(a.avgReads || '待统计') + ' · 更新频率：' + esc(a.freq || '周更') + '</div>' +
        '<div style="font-size:12.5px;">变现路径：' + esc(a.monetize || '待观察') + '</div>' +
        '<div style="font-size:12.5px;color:var(--text-sub);">打法特点：' + esc(a.note || '暂无备注') + '</div>' +
      '</div>';
    }).join('') : '<div class="card muted-text">该月份或赛道下暂无观察账号，可点击右上角添加。</div>';
  }

  function renderWorkshop() {
    var agent = Studio.AGENTS[currentAgent];
    document.querySelectorAll('#agentTabs .agent-tab').forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-agent') === currentAgent);
    });
    $('agentDescBar').textContent = agent.desc;
    $('writerBackendBadge').textContent = writerApiStatus.available ? '在线大模型已就绪' : '离线本地引擎';

    var log = agentHistories[currentAgent];
    if (!log.length) {
      log.push({ role: 'bot', text: agent.welcome });
    }
    $('workshopChatLog').innerHTML = log.map(function (msg, idx) {
      var saveBtn = msg.role === 'bot' && idx > 0
        ? '<div style="margin-top:8px;"><button class="btn-outline btn-sm" data-save-draft-idx="' + idx + '">存入草稿箱并排版</button></div>'
        : '';
      return '<div class="chat-bubble ' + msg.role + '">' + esc(msg.text).replace(/\n/g, '<br/>') + saveBtn + '</div>';
    }).join('');
    $('workshopChatLog').scrollTop = $('workshopChatLog').scrollHeight;
    renderLiveTitleScore();
  }

  function renderLiveTitleScore() {
    var res = Studio.scoreTitle($('liveTitleTester').value);
    if (!res) {
      $('liveTitleScoreBox').innerHTML = '<div class="muted-text">等待输入标题…</div>';
      return;
    }
    $('liveTitleScoreBox').innerHTML =
      '<div class="score-big">' + res.score + ' <span style="font-size:13px;font-weight:500;">/ 100</span></div>' +
      res.checks.map(function (c) {
        return '<div class="score-check"><span>' + esc(c.label) + '</span><strong>' + (c.pass ? '✓ 达标' : '待加强') + '</strong></div>';
      }).join('');
  }

  function handoffToWorkshop(agentKey, prefillText) {
    currentAgent = agentKey || 'breakdown';
    switchView('workshop');
    $('workshopInput').value = prefillText || '';
    if (agentKey === 'titleLab') {
      $('liveTitleTester').value = prefillText || '';
      renderLiveTitleScore();
    }
    $('workshopInput').focus();
  }

  function saveInspiration(source, title, extra) {
    if (state.savedItems.some(function (s) { return s.title === title; })) {
      toast('该灵感已在收藏夹中');
      return;
    }
    state.savedItems.unshift({ id: Data.uid('sv'), type: extra || '灵感', title: title, source: source });
    Data.saveState(state);
    applyShellState();
    toast('已收藏到本地资产库');
  }

  function renderVault() {
    $('savedItemsList').innerHTML = state.savedItems.length ? state.savedItems.map(function (s) {
      return '<div class="vault-item">' +
        '<div><div style="font-weight:600;font-size:13px;">' + esc(s.title) + '</div>' +
        '<div class="muted-text">' + esc(s.source) + ' · ' + esc(s.type) + '</div></div>' +
        '<div style="display:flex;gap:6px;">' +
          '<button class="btn-outline btn-sm" data-vault-write="' + esc(s.title) + '">去创作</button>' +
          '<button class="btn-outline btn-sm" data-vault-del="' + esc(s.id) + '">移除</button>' +
        '</div>' +
      '</div>';
    }).join('') : '<div class="muted-text">暂无收藏记录。</div>';

    if (!activeDraftId && state.drafts[0]) activeDraftId = state.drafts[0].id;
    $('draftPills').innerHTML = state.drafts.map(function (d) {
      return '<button class="chip ' + (d.id === activeDraftId ? 'active' : '') + '" data-select-draft="' + esc(d.id) + '">' + esc(d.title || '未命名草稿') + '</button>';
    }).join('');

    var cur = state.drafts.find(function (d) { return d.id === activeDraftId; });
    $('draftTitleInput').value = cur ? cur.title : '';
    $('draftContentInput').value = cur ? cur.content : '';

    document.querySelectorAll('#draftModeTabs .seg-tab').forEach(function (t) {
      t.classList.toggle('active', t.getAttribute('data-dmode') === currentDraftMode);
    });

    $('draftContentInput').hidden = currentDraftMode !== 'edit';
    $('draftTypesetPreview').hidden = currentDraftMode !== 'typeset';
    $('draftVersionsList').hidden = currentDraftMode !== 'versions';

    if (currentDraftMode === 'typeset') {
      $('draftTypesetPreview').innerHTML = Studio.renderWechatTypeset(
        cur ? cur.title : '',
        cur ? cur.content : '',
        $('typesetThemeSelect').value
      );
    }

    if (currentDraftMode === 'versions') {
      var vers = state.draftVersions || [];
      $('draftVersionsList').innerHTML = vers.length ? vers.map(function (v, idx) {
        return '<div class="vault-item">' +
          '<div><div style="font-weight:600;font-size:13px;">' + esc(v.title || '未命名') + '</div>' +
          '<div class="muted-text">' + esc(v.at) + '</div></div>' +
          '<button class="btn-outline btn-sm" data-restore-ver="' + idx + '">恢复此版本</button>' +
        '</div>';
      }).join('') : '<div class="muted-text">尚无保存的历史版本，点击右上角「保存版本」即可建立快照。</div>';
    }
  }

  function openCmdPalette() {
    $('cmdMask').hidden = false;
    $('cmdInput').value = '';
    renderCmdList('');
    $('cmdInput').focus();
  }

  function renderCmdList(q) {
    var kw = (q || '').trim().toLowerCase();
    var items = Object.keys(VIEW_META).map(function (k) {
      return { label: '前往：' + VIEW_META[k].title, sub: '页面', run: function () { switchView(k); } };
    });
    state.articles.forEach(function (a) {
      items.push({
        label: a.title,
        sub: a.domain + ' · ' + a.account,
        run: function () { switchView('radar'); openArticleInspector(a.id); }
      });
    });

    var filtered = items.filter(function (it) {
      return !kw || it.label.toLowerCase().indexOf(kw) !== -1 || it.sub.toLowerCase().indexOf(kw) !== -1;
    }).slice(0, 10);

    $('cmdList').innerHTML = filtered.map(function (it, idx) {
      return '<button class="cmd-row" data-cmd-idx="' + idx + '"><span>' + esc(it.label) + '</span><span class="muted-text">' + esc(it.sub) + '</span></button>';
    }).join('');
    $('cmdList')._items = filtered;
  }

  function hydrateRemoteSnapshots() {
    Studio.detectWriterApi(function (res) {
      writerApiStatus = res;
      if (currentView === 'workshop') renderWorkshop();
    });

    if (window.location.protocol === 'file:') return;

    fetch('data/hot.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (payload) {
        if (!payload || !Array.isArray(payload.platforms) || !payload.platforms.length) return;
        remoteTrends = payload.platforms.map(function (g) {
          return {
            platform: g.name,
            items: (g.items || []).map(function (it, i) {
              return { id: g.name + '-' + i, title: it.t || '', heat: it.h || it.c || '', url: it.u || '' };
            })
          };
        });
        $('trendMetaText').textContent = '已同步线上热榜快照 · 更新于 ' + (payload.updated || '');
        if (currentView === 'trends') renderTrends();
      })
      .catch(function () {});

    fetch('data/lowfan.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (snapshot) {
        if (!snapshot || !Array.isArray(snapshot.articles) || !snapshot.articles.length) return;
        state.articles = snapshot.articles.map(function (a, i) {
          return Object.assign({
            id: a.id || ('lf-' + i),
            account: a.account || a.author || '未知账号',
            domain: a.domain || '其他',
            reads: Number(a.reads || a.read_count || 0),
            likes: Number(a.likes || 0),
            comments: Number(a.comments || 0),
            isOriginal: a.isOriginal !== false,
            snapshotDate: a.snapshotDate || (snapshot.generated_at || '').slice(0, 10) || '2026-12-03',
            publishedAt: a.published_at || a.publishedAt || new Date().toISOString(),
            history90d: Array.isArray(a.history90d) && a.history90d.length ? a.history90d : [500]
          }, a);
        });
        if (currentView === 'radar') renderRadar();
      })
      .catch(function () {});

    fetch('data/editorial_queue.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (q) {
        if (!q || !Array.isArray(q.briefs)) return;
        editorialBriefs = q.briefs;
        if (currentView === 'trends') renderTrends();
      })
      .catch(function () {});
  }

  function bindEvents() {
    document.querySelectorAll('.rail-item[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () { switchView(btn.getAttribute('data-view')); });
    });

    $('railToggleBtn').addEventListener('click', function () {
      state.railCollapsed = !state.railCollapsed;
      Data.saveState(state);
      applyShellState();
    });
    $('mobileNavBtn').addEventListener('click', function () {
      $('studioShell').classList.toggle('mobile-rail-open');
    });
    $('themeSwitchBtn').addEventListener('click', function () {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      Data.saveState(state);
      applyShellState();
    });

    $('toggleAlgoTuningBtn').addEventListener('click', function () {
      $('algoTuningPanel').hidden = !$('algoTuningPanel').hidden;
    });
    [
      ['paramMinReads', 'minReads'],
      ['paramMaxBaseline', 'maxBaseline'],
      ['paramMinSurge', 'minSurge'],
      ['paramMeanAlpha', 'meanAlpha'],
      ['paramEngageWeight', 'engageWeight']
    ].forEach(function (pair) {
      $(pair[0]).addEventListener('input', function () {
        state.algoParams[pair[1]] = Number(this.value);
        Data.saveState(state);
        renderRadar();
      });
    });
    $('resetAlgoParamsBtn').addEventListener('click', function () {
      state.algoParams = Object.assign({}, Engine.DEFAULT_PARAMS);
      Data.saveState(state);
      renderRadar();
      toast('已恢复默认算法口径');
    });

    document.addEventListener('click', function (e) {
      var dom = e.target.closest('[data-r-domain]');
      if (dom) { radarFilters.domain = dom.getAttribute('data-r-domain'); renderRadar(); }

      var bkt = e.target.closest('[data-r-bucket]');
      if (bkt) { radarFilters.baselineBucket = bkt.getAttribute('data-r-bucket'); renderRadar(); }

      var tm = e.target.closest('[data-r-time]');
      if (tm) { radarFilters.timeWindow = tm.getAttribute('data-r-time'); renderRadar(); }

      var srt = e.target.closest('[data-r-sort]');
      if (srt) { radarFilters.sortBy = srt.getAttribute('data-r-sort'); renderRadar(); }

      var insp = e.target.closest('[data-inspect-article]');
      if (insp) openArticleInspector(insp.getAttribute('data-inspect-article'));

      var sw = e.target.closest('[data-send-workshop]');
      if (sw) {
        var found = state.articles.find(function (a) { return a.id === sw.getAttribute('data-send-workshop'); });
        if (found) {
          linkedContextArticle = Engine.evaluateArticle(found, state.algoParams);
          handoffToWorkshop('breakdown', found.title);
        }
      }

      var vu = e.target.closest('[data-visual-use]');
      if (vu) handoffToWorkshop('rewriter', vu.getAttribute('data-visual-use'));

      var tp = e.target.closest('[data-trend-plat]');
      if (tp) { trendPlatformFilter = tp.getAttribute('data-trend-plat'); renderTrends(); }

      var st = e.target.closest('[data-save-trend]');
      if (st) saveInspiration('全网热榜', st.getAttribute('data-save-trend'), '热点');

      var tw = e.target.closest('[data-trend-write]');
      if (tw) handoffToWorkshop('rewriter', tw.getAttribute('data-trend-write'));

      var stp = e.target.closest('[data-save-topic]');
      if (stp) saveInspiration('选题矩阵', stp.getAttribute('data-save-topic'), '选题');

      var tpw = e.target.closest('[data-topic-write]');
      if (tpw) handoffToWorkshop('rewriter', tpw.getAttribute('data-topic-write'));

      var an = e.target.closest('[data-acc-niche]');
      if (an) { accountNicheFilter = an.getAttribute('data-acc-niche'); renderAccounts(); }

      var sd = e.target.closest('[data-save-draft-idx]');
      if (sd) {
        var msg = agentHistories[currentAgent][Number(sd.getAttribute('data-save-draft-idx'))];
        if (msg) {
          var newDraft = { id: Data.uid('dr'), title: 'AI生成-' + Studio.AGENTS[currentAgent].name, content: msg.text };
          state.drafts.unshift(newDraft);
          activeDraftId = newDraft.id;
          currentDraftMode = 'typeset';
          Data.saveState(state);
          applyShellState();
          switchView('vault');
          toast('已存入草稿箱并打开公众号排版预览');
        }
      }

      var vw = e.target.closest('[data-vault-write]');
      if (vw) handoffToWorkshop('rewriter', vw.getAttribute('data-vault-write'));

      var vd = e.target.closest('[data-vault-del]');
      if (vd) {
        var delId = vd.getAttribute('data-vault-del');
        state.savedItems = state.savedItems.filter(function (x) { return x.id !== delId; });
        Data.saveState(state);
        applyShellState();
        renderVault();
      }

      var selDr = e.target.closest('[data-select-draft]');
      if (selDr) { activeDraftId = selDr.getAttribute('data-select-draft'); renderVault(); }

      var rVer = e.target.closest('[data-restore-ver]');
      if (rVer) {
        var ver = (state.draftVersions || [])[Number(rVer.getAttribute('data-restore-ver'))];
        var cur = state.drafts.find(function (d) { return d.id === activeDraftId; });
        if (ver && cur) {
          cur.title = ver.title;
          cur.content = ver.content;
          currentDraftMode = 'edit';
          Data.saveState(state);
          renderVault();
          toast('已恢复该历史版本');
        }
      }

      var cmdRow = e.target.closest('[data-cmd-idx]');
      if (cmdRow) {
        var list = $('cmdList')._items || [];
        var target = list[Number(cmdRow.getAttribute('data-cmd-idx'))];
        $('cmdMask').hidden = true;
        if (target) target.run();
      }
    });

    $('radarKeywordInput').addEventListener('input', function () { radarFilters.keyword = this.value; renderRadar(); });
    $('radarSnapshotSelect').addEventListener('change', function () { radarFilters.snapshotDate = this.value; renderRadar(); });
    $('radarDateStart').addEventListener('change', function () { radarFilters.customStart = this.value; renderRadar(); });
    $('radarDateEnd').addEventListener('change', function () { radarFilters.customEnd = this.value; renderRadar(); });
    $('radarExtraToggleBtn').addEventListener('click', function () { $('radarExtraFilters').hidden = !$('radarExtraFilters').hidden; });
    $('filterOriginalOnly').addEventListener('change', function () { radarFilters.originalOnly = this.checked; renderRadar(); });
    $('filterHighEngage').addEventListener('change', function () { radarFilters.highEngage = this.checked; renderRadar(); });
    $('filterExcludeWords').addEventListener('input', function () { radarFilters.excludeWords = this.value; renderRadar(); });

    $('radarResetBtn').addEventListener('click', function () {
      radarFilters = {
        domain: '全部', baselineBucket: 'all', timeWindow: 'all', customStart: '', customEnd: '',
        sortBy: 'hotScore', keyword: '', snapshotDate: 'all', originalOnly: false, highEngage: false, excludeWords: ''
      };
      $('radarKeywordInput').value = '';
      $('filterOriginalOnly').checked = false;
      $('filterHighEngage').checked = false;
      $('filterExcludeWords').value = '';
      renderRadar();
    });

    document.querySelectorAll('#visualTypeTabs .seg-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        document.querySelectorAll('#visualTypeTabs .seg-tab').forEach(function (t) { t.classList.remove('active'); });
        tab.classList.add('active');
        currentVisualType = tab.getAttribute('data-vtype');
        renderVisuals();
      });
    });
    $('visualSearchInput').addEventListener('input', renderVisuals);
    $('visualDomainSelect').addEventListener('change', renderVisuals);
    $('visualSortSelect').addEventListener('change', renderVisuals);

    $('trendSearchInput').addEventListener('input', renderTrends);
    $('topicCategorySelect').addEventListener('change', function () { syncTopicSubOptions(); renderTopics(); });
    $('topicSubSelect').addEventListener('change', renderTopics);
    $('topicAngleSelect').addEventListener('change', renderTopics);
    $('topicSearchInput').addEventListener('input', renderTopics);

    $('accountSearchInput').addEventListener('input', renderAccounts);
    $('accountMonthSelect').addEventListener('change', renderAccounts);
    $('addBenchmarkAccountBtn').addEventListener('click', function () { $('accountModalMask').hidden = false; });
    $('closeAccountModalBtn').addEventListener('click', function () { $('accountModalMask').hidden = true; });
    $('addAccountForm').addEventListener('submit', function (e) {
      e.preventDefault();
      state.benchmarkAccounts.unshift({
        id: Data.uid('ac'),
        name: $('accFormName').value.trim(),
        niche: $('accFormNiche').value.trim(),
        month: $('accountMonthSelect').value,
        avgReads: '新录入',
        freq: '观察中',
        monetize: '待补充',
        note: $('accFormNote').value.trim()
      });
      Data.saveState(state);
      $('addAccountForm').reset();
      $('accountModalMask').hidden = true;
      renderAccounts();
      toast('已添加到标杆账号观察池');
    });

    document.querySelectorAll('#agentTabs .agent-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        currentAgent = tab.getAttribute('data-agent');
        renderWorkshop();
      });
    });

    $('workshopForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var txt = $('workshopInput').value.trim();
      if (!txt) return;
      agentHistories[currentAgent].push({ role: 'user', text: txt });
      $('workshopInput').value = '';

      if (writerApiStatus.available && currentAgent === 'rewriter') {
        fetch(writerApiStatus.generateUrl, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: txt })
        })
          .then(function (r) {
            if (!r.ok) throw new Error('api_' + r.status);
            return r.json();
          })
          .then(function (res) {
            agentHistories[currentAgent].push({ role: 'bot', text: '# ' + res.title + '\n\n' + res.body });
            renderWorkshop();
          })
          .catch(function () {
            var out = Studio.runAgent(currentAgent, txt, linkedContextArticle);
            agentHistories[currentAgent].push({ role: 'bot', text: out.reply });
            renderWorkshop();
          });
        renderWorkshop();
        return;
      }

      var out = Studio.runAgent(currentAgent, txt, linkedContextArticle);
      agentHistories[currentAgent].push({ role: 'bot', text: out.reply });
      renderWorkshop();
    });

    $('liveTitleTester').addEventListener('input', renderLiveTitleScore);

    // 草稿箱 & 公众号排版
    document.querySelectorAll('#draftModeTabs .seg-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        currentDraftMode = tab.getAttribute('data-dmode');
        renderVault();
      });
    });
    $('typesetThemeSelect').addEventListener('change', function () {
      if (currentDraftMode === 'typeset') renderVault();
    });
    $('saveDraftVersionBtn').addEventListener('click', function () {
      var cur = state.drafts.find(function (d) { return d.id === activeDraftId; });
      if (!cur) return;
      state.draftVersions = state.draftVersions || [];
      state.draftVersions.unshift({
        at: new Date().toLocaleString('zh-CN'),
        title: cur.title,
        content: cur.content
      });
      state.draftVersions = state.draftVersions.slice(0, 20);
      Data.saveState(state);
      toast('已保存历史快照');
      if (currentDraftMode === 'versions') renderVault();
    });
    $('copyRichHtmlBtn').addEventListener('click', function () {
      var cur = state.drafts.find(function (d) { return d.id === activeDraftId; });
      var htmlOut = Studio.renderWechatTypeset(cur ? cur.title : '', cur ? cur.content : '', $('typesetThemeSelect').value);
      if (navigator.clipboard && window.ClipboardItem) {
        var item = new window.ClipboardItem({
          'text/html': new Blob([htmlOut], { type: 'text/html' }),
          'text/plain': new Blob([(cur ? cur.title + '\n\n' + cur.content : '')], { type: 'text/plain' })
        });
        navigator.clipboard.write([item]).then(function () {
          toast('已复制富文本排版，可直接粘贴到公众号后台');
        }).catch(function () {
          toast('复制失败，请切换预览后手动复制');
        });
      } else if (navigator.clipboard) {
        navigator.clipboard.writeText(htmlOut).then(function () {
          toast('已复制 HTML 排版代码');
        });
      }
    });

    $('newDraftBtn').addEventListener('click', function () {
      var dr = { id: Data.uid('dr'), title: '新建草稿', content: '' };
      state.drafts.unshift(dr);
      activeDraftId = dr.id;
      currentDraftMode = 'edit';
      Data.saveState(state);
      applyShellState();
      renderVault();
    });
    function saveDraftChanges() {
      var cur = state.drafts.find(function (d) { return d.id === activeDraftId; });
      if (!cur) return;
      cur.title = $('draftTitleInput').value;
      cur.content = $('draftContentInput').value;
      Data.saveState(state);
    }
    $('draftTitleInput').addEventListener('input', saveDraftChanges);
    $('draftContentInput').addEventListener('input', saveDraftChanges);
    $('exportVaultBtn').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'flowcraft-studio-export.json';
      a.click();
      URL.revokeObjectURL(url);
      toast('已导出全部本地数据');
    });

    $('importDatasetBtn').addEventListener('click', function () { $('importModalMask').hidden = false; });
    $('closeImportModalBtn').addEventListener('click', function () { $('importModalMask').hidden = true; });
    $('fillSampleJsonBtn').addEventListener('click', function () {
      $('importJsonArea').value = JSON.stringify([
        {
          title: '实测数据导入示例：普通人用这套清单管理副业时间，效率翻倍',
          account: '晨星效率志',
          domain: '职场',
          reads: 48500,
          likes: 1920,
          comments: 164,
          isOriginal: true,
          snapshotDate: '2026-12-03',
          publishedAt: new Date().toISOString(),
          history90d: [420, 510, 390, 460, 530, 480],
          summary: '外部导入样本，基线约470，爆发倍率超过100×。'
        }
      ], null, 2);
    });
    $('confirmImportJsonBtn').addEventListener('click', function () {
      try {
        var parsed = JSON.parse($('importJsonArea').value);
        var arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.articles) ? parsed.articles : null);
        if (!arr || !arr.length) throw new Error('需要非空数组或含 articles 字段的对象');
        arr.forEach(function (item) {
          state.articles.unshift({
            id: Data.uid('imp'),
            title: String(item.title || '未命名文章'),
            account: String(item.account || item.author || '未知账号'),
            domain: String(item.domain || '其他'),
            reads: Number(item.reads || item.read_count || 15000),
            likes: Number(item.likes || 400),
            comments: Number(item.comments || 40),
            isOriginal: item.isOriginal !== false,
            snapshotDate: String(item.snapshotDate || '2026-12-03'),
            publishedAt: item.publishedAt || new Date().toISOString(),
            history90d: Array.isArray(item.history90d) && item.history90d.length ? item.history90d : [450, 520, 490, 580],
            summary: String(item.summary || '')
          });
        });
        Data.saveState(state);
        $('importModalMask').hidden = true;
        switchView('radar');
        toast('已导入 ' + arr.length + ' 条数据并完成基线重算');
      } catch (err) {
        toast('解析失败：' + err.message);
      }
    });

    $('closeInspectorBtn').addEventListener('click', function () { $('inspectorDrawer').hidden = true; });
    $('cmdTriggerBtn').addEventListener('click', openCmdPalette);
    $('cmdMask').addEventListener('click', function (e) {
      if (e.target === $('cmdMask')) $('cmdMask').hidden = true;
    });
    $('cmdInput').addEventListener('input', function () { renderCmdList(this.value); });

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if ($('cmdMask').hidden) openCmdPalette();
        else $('cmdMask').hidden = true;
      } else if (e.key === 'Escape') {
        $('cmdMask').hidden = true;
        $('importModalMask').hidden = true;
        $('accountModalMask').hidden = true;
        $('inspectorDrawer').hidden = true;
      }
    });
  }

  function init() {
    applyShellState();
    initTopicSelectors();
    bindEvents();
    switchView('radar');
    hydrateRemoteSnapshots();
  }

  init();
})();
