"use strict";
(function () {
  var list = document.getElementById("lf-list");
  var meta = document.getElementById("lf-meta");
  if (!list || !meta) return;

  var rawData = [];
  var source = "全部";
  var mode = "articles";
  var search = "";
  var sortBy = "hotScore";
  var params = { minReads: 0, maxBaseline: 5000, minSurge: 1.0, meanAlpha: 0.35 };

  var FALLBACK_SNAPSHOT = {
    generated_at: "2026-12-04T08:00:00+08:00",
    source_success: { "微信搜索": 1, "今日头条": 1 },
    articles: [
      {
        source: "今日头条",
        title: "三年前炒房的人，现在续贷得先补几十万！经营贷集中到期真相",
        author: "叶青财经笔记",
        published_at: "2026-12-03 17:36",
        url: "https://www.toutiao.com/",
        image: "",
        summary: "拆解抵押物评估价缩水后的续贷补差额计算公式，适合借款人与小微企业主参考。",
        read_count: 14786,
        keyword: "经营贷",
        history90d: [420, 510, 390, 480, 610, 520, 460]
      },
      {
        source: "今日头条",
        title: "总负债压力下，银行审核“收入流水与负债比”的真实口径是什么？",
        author: "信贷一线观察",
        published_at: "2026-12-03 14:20",
        url: "https://www.toutiao.com/",
        image: "",
        summary: "把银行常见的 DTI 负债比核算规则讲透，避免盲目申贷拉花征信。",
        read_count: 8956,
        keyword: "负债",
        history90d: [680, 740, 590, 810, 650, 720]
      },
      {
        source: "微信搜索",
        title: "新规后经营贷完整放款流程，很多老板卡在受托支付这一步",
        author: "小微融资手记",
        published_at: "2026-12-03 11:10",
        url: "https://weixin.sogou.com/",
        image: "",
        summary: "梳理审批通过后资金受托支付、合同凭证与回流风控红线。",
        read_count: null,
        keyword: "经营贷",
        history90d: [380, 450, 410, 520]
      }
    ]
  };

  function validLink(url) {
    try {
      var parsed = new URL(url);
      return parsed.protocol === "https:" && /(^|\.)(weixin\.sogou\.com|toutiao\.com)$/.test(parsed.hostname) ? parsed.href : "";
    } catch (_) { return ""; }
  }

  function validImage(url) {
    try {
      var parsed = new URL(url);
      return parsed.protocol === "https:" && /(^|\.)(sogoucdn\.com|toutiaoimg\.com|qpic\.cn)$/.test(parsed.hostname) ? parsed.href : "";
    } catch (_) { return ""; }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function computeMedian(arr) {
    if (!arr.length) return 0;
    var s = arr.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function computeBaseline(history90d, alpha) {
    var clean = (history90d || []).map(function (n) { return Math.max(0, Number(n) || 0); }).filter(function (n) { return n > 0; });
    if (!clean.length) return { median: 500, mean: 500, weightedMean: Math.round(500 * alpha), baseline: 500, estimated: true };
    var med = computeMedian(clean);
    var sum = clean.reduce(function (a, b) { return a + b; }, 0);
    var mean = sum / clean.length;
    var weightedMean = mean * alpha;
    var baseline = Math.max(1, Math.round(Math.max(med, weightedMean)));
    return {
      median: Math.round(med),
      mean: Math.round(mean),
      weightedMean: Math.round(weightedMean),
      baseline: baseline,
      estimated: false
    };
  }

  function evaluateItem(item) {
    var stats = computeBaseline(item.history90d, params.meanAlpha);
    var baseline = typeof item.baseline === "number" && item.baseline > 0 && params.meanAlpha === 0.35 ? item.baseline : stats.baseline;
    var reads = Number.isFinite(item.read_count) ? item.read_count : (Number.isFinite(item.reads) ? item.reads : null);
    var surgeRatio = reads && reads > 0 ? Number((reads / baseline).toFixed(1)) : null;
    var hotScore = reads && reads > 0
      ? Number((Math.log(1 + (surgeRatio || 1)) * 18 + Math.log(1 + reads) * 4).toFixed(1))
      : 0;
    return Object.assign({}, item, {
      _reads: reads,
      _baseline: baseline,
      _median: stats.median,
      _weightedMean: stats.weightedMean,
      _estimated: stats.estimated && !(typeof item.baseline === "number" && item.baseline > 0),
      _surgeRatio: surgeRatio,
      _hotScore: hotScore
    });
  }

  function renderSources() {
    var row = document.getElementById("lf-sources");
    if (!row) return;
    row.replaceChildren();
    ["全部", "微信搜索", "今日头条"].forEach(function (name) {
      var count = name === "全部" ? rawData.length : rawData.filter(function (item) { return item.source === name; }).length;
      var button = el("button", "chip-btn" + (name === source ? " active" : ""), name + " " + count);
      button.type = "button";
      button.disabled = count === 0;
      if (count === 0) button.title = "当前来源暂无可用内容";
      button.addEventListener("click", function () { source = name; renderSources(); render(); });
      row.appendChild(button);
    });
  }

  function render() {
    list.replaceChildren();
    list.classList.toggle("is-images", mode === "images");

    var evaluated = rawData.map(evaluateItem);
    var matches = evaluated.filter(function (item) {
      if (source !== "全部" && item.source !== source) return false;
      if (params.minReads > 0 && (!item._reads || item._reads < params.minReads)) return false;
      if (item._baseline > params.maxBaseline) return false;
      if (params.minSurge > 1 && (!item._surgeRatio || item._surgeRatio < params.minSurge)) return false;
      if (search) {
        var hay = (item.title + " " + item.author + " " + (item.keyword || "") + " " + (item.domain || "")).toLowerCase();
        if (hay.indexOf(search) === -1) return false;
      }
      return true;
    });

    matches.sort(function (a, b) {
      if (sortBy === "published_at") return String(b.published_at || "").localeCompare(String(a.published_at || ""));
      if (sortBy === "read_count") return (b._reads || 0) - (a._reads || 0);
      if (sortBy === "surgeRatio") return (b._surgeRatio || 0) - (a._surgeRatio || 0);
      return (b._hotScore || 0) - (a._hotScore || 0) || String(b.published_at || "").localeCompare(String(a.published_at || ""));
    });

    if (!matches.length) {
      list.appendChild(el("div", "lf-empty", "当前筛选或算法口径下暂无命中内容，试试调低「最低阅读 / 爆发倍率」或切换来源。"));
      return;
    }

    matches.forEach(function (item) {
      var card = el("article", "lf-card");
      var link = validLink(item.url);
      var image = validImage(item.image);

      if (mode === "images") {
        if (image) {
          var img = el("img");
          img.src = image;
          img.alt = "《" + item.title + "》封面";
          img.loading = "lazy";
          img.referrerPolicy = "no-referrer";
          img.onerror = function () {
            var fallback = el("div", "lf-cover-fallback", item.title.slice(0, 34));
            img.replaceWith(fallback);
          };
          card.appendChild(img);
        } else {
          card.appendChild(el("div", "lf-cover-fallback", item.title.slice(0, 34)));
        }
      } else if (image) {
        var thumb = el("img");
        thumb.src = image;
        thumb.alt = "《" + item.title + "》的来源配图";
        thumb.loading = "lazy";
        thumb.referrerPolicy = "no-referrer";
        thumb.onerror = function () { thumb.remove(); };
        card.appendChild(thumb);
      }

      var body = el("div", "lf-card-body");
      var topRow = el("div", "lf-top-row");
      topRow.appendChild(el("span", "lf-badge", item.source + (item.keyword ? " · " + item.keyword : "")));
      if (item._surgeRatio != null) {
        topRow.appendChild(el("span", "lf-surge", item._surgeRatio + "× 基线"));
      }
      body.appendChild(topRow);

      var heading = el("h3");
      if (link) {
        var anchor = el("a", "", item.title);
        anchor.href = link;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
        heading.appendChild(anchor);
      } else {
        heading.textContent = item.title;
      }
      body.appendChild(heading);

      var details = item.author + " · " + item.published_at + " · 基线 " + item._baseline.toLocaleString("zh-CN");
      if (item._reads != null) details += " · 阅读 " + item._reads.toLocaleString("zh-CN");
      body.appendChild(el("p", "lf-meta-line", details));

      if (mode === "articles" && item.summary) {
        body.appendChild(el("p", "lf-summary", String(item.summary).replace(/[\u0000-\u001f]+/g, " ").trim()));
      }

      var detailBox = el("div", "lf-detail-box");
      detailBox.hidden = true;
      detailBox.textContent = item._estimated
        ? "当前账号暂无多期历史数据，暂按默认基线 500 估算；后续每日运行 collector/collect.py 后将自动累积真实 90 天序列。"
        : "90天中位数：" + item._median + " ｜ 均值×35%：" + item._weightedMean + " ｜ 最终基线：" + item._baseline + (item._surgeRatio != null ? " ｜ 爆发倍率：" + item._surgeRatio + "×" : "");
      body.appendChild(detailBox);

      var actions = el("div", "lf-actions");
      var use = el("button", "btn small primary", "用这个选题创作");
      use.type = "button";
      use.addEventListener("click", function () {
        var wrTopic = document.getElementById("wr-topic");
        var edTitle = document.getElementById("ed-title");
        var edBody = document.getElementById("ed-body");
        if (wrTopic) wrTopic.value = item.title;
        if (edTitle) edTitle.value = item.title;
        if (edBody && !edBody.value.trim()) {
          edBody.value = "（一）话题背景\n围绕「" + item.title + "」，先交代清楚涉及人群与已核实事实。\n\n（二）关键影响拆解\n结合产品准入、成本与风险点分条说明。\n\n（三）给读者的实操建议\n列出可以直接核对或避坑的动作清单。";
        }
        if (typeof updateStats === "function") updateStats();
        if (typeof gotoView === "function") gotoView("write");
        if (typeof toast === "function") toast("选题已带入写作台");
      });
      actions.appendChild(use);

      var detailBtn = el("button", "btn small", "基线明细");
      detailBtn.type = "button";
      detailBtn.addEventListener("click", function () {
        detailBox.hidden = !detailBox.hidden;
      });
      actions.appendChild(detailBtn);

      body.appendChild(actions);
      card.appendChild(body);
      list.appendChild(card);
    });
  }

  function setMode(next) {
    mode = next;
    document.getElementById("lf-articles").classList.toggle("active", next === "articles");
    document.getElementById("lf-images").classList.toggle("active", next === "images");
    if (typeof markNav === "function") markNav();
    render();
  }

  function bindControls() {
    document.getElementById("lf-articles").addEventListener("click", function () { setMode("articles"); });
    document.getElementById("lf-images").addEventListener("click", function () { setMode("images"); });
    document.getElementById("lf-search").addEventListener("input", function () { search = this.value.trim().toLowerCase(); render(); });

    var sortEl = document.getElementById("lf-sort");
    if (sortEl) sortEl.addEventListener("change", function () { sortBy = this.value; render(); });

    var algoToggle = document.getElementById("lf-algo-toggle");
    var algoPanel = document.getElementById("lf-algo-controls");
    if (algoToggle && algoPanel) {
      algoToggle.addEventListener("click", function () { algoPanel.hidden = !algoPanel.hidden; });
    }

    var minReadsEl = document.getElementById("lf-min-reads");
    var maxBaseEl = document.getElementById("lf-max-base");
    var minSurgeEl = document.getElementById("lf-min-surge");
    if (minReadsEl) minReadsEl.addEventListener("input", function () {
      params.minReads = Number(this.value);
      document.getElementById("lf-val-reads").textContent = params.minReads.toLocaleString("zh-CN");
      render();
    });
    if (maxBaseEl) maxBaseEl.addEventListener("input", function () {
      params.maxBaseline = Number(this.value);
      document.getElementById("lf-val-base").textContent = params.maxBaseline.toLocaleString("zh-CN");
      render();
    });
    if (minSurgeEl) minSurgeEl.addEventListener("input", function () {
      params.minSurge = Number(this.value);
      document.getElementById("lf-val-surge").textContent = params.minSurge.toFixed(1) + "×";
      render();
    });
  }

  function applySnapshot(snapshot, isFallback) {
    rawData = (snapshot.articles || []).filter(function (item) {
      return item && typeof item.title === "string" && typeof item.author === "string" && typeof item.published_at === "string";
    });
    var sourceStatus = snapshot.source_success || {};
    var staleSources = ["微信搜索", "今日头条"].filter(function (name) { return sourceStatus[name] === 0; });
    meta.textContent = (isFallback ? "本地内置示例 · " : "快照生成于 " + new Date(snapshot.generated_at).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) + " · ") +
      rawData.length + " 篇文章 · " +
      rawData.filter(function (item) { return !!validImage(item.image); }).length + " 张配图" +
      (staleSources.length ? " · " + staleSources.map(function (name) {
        var count = rawData.filter(function (item) { return item.source === name; }).length;
        return name + (count ? "本次受限，显示历史抓取内容" : "本次受限，暂无内容");
      }).join("；") : "");
    renderSources();
    render();
  }

  bindControls();

  if (window.location.protocol === "file:") {
    applySnapshot(FALLBACK_SNAPSHOT, true);
    return;
  }

  fetch("lowfan.json", { cache: "no-store" })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then(function (snapshot) {
      if (!Array.isArray(snapshot.articles) || !snapshot.articles.length) throw new Error("empty");
      applySnapshot(snapshot, false);
    })
    .catch(function () {
      applySnapshot(FALLBACK_SNAPSHOT, true);
    });
})();
