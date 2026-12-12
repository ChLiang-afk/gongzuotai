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
  var initialParams = { minReads: 0, maxBaseline: 5000, minSurge: 1.0, meanAlpha: 0.35 };
  var params = Object.assign({}, initialParams);
  var loading = true;
  var loadError = false;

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
      var count = rawData.filter(function (item) {
        return (name === "全部" || item.source === name) && (mode !== "images" || validImage(item.image));
      }).length;
      var button = el("button", "chip-btn" + (name === source ? " active" : ""), name + " " + count);
      button.type = "button";
      button.disabled = count === 0;
      button.setAttribute("aria-pressed", name === source);
      if (count === 0) button.title = "当前来源暂无可用内容";
      button.addEventListener("click", function () { source = name; renderSources(); render(); });
      row.appendChild(button);
    });
  }

  function render() {
    list.replaceChildren();
    list.classList.toggle("is-images", mode === "images");

    if (loading || loadError || !rawData.length) {
      var state = el("div", "lf-empty", loading ? "正在加载采集结果…" :
        loadError ? "暂时无法读取采集结果。" : "当前快照没有采集到可用文章。");
      if (loadError) {
        var retry = el("button", "btn small", "重新加载");
        retry.type = "button";
        retry.addEventListener("click", loadSnapshot);
        state.appendChild(retry);
      }
      list.appendChild(state);
      return;
    }
    var evaluated = rawData.map(evaluateItem);
    var matches = evaluated.filter(function (item) {
      if (source !== "全部" && item.source !== source) return false;
      if (mode === "images" && !validImage(item.image)) return false;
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
      var newest = String(b.published_at || "").localeCompare(String(a.published_at || ""));
      if (sortBy === "published_at") return newest;
      var field = { read_count: "_reads", surgeRatio: "_surgeRatio" }[sortBy] || "_hotScore";
      var left = Number.isFinite(a[field]) ? a[field] : -1;
      var right = Number.isFinite(b[field]) ? b[field] : -1;
      return right - left || newest || a.title.localeCompare(b.title, "zh-CN");
    });

    if (!matches.length) {
      var empty = el("div", "lf-empty", mode === "images" ? "当前条件没有匹配的配图。" : "当前条件没有匹配的文章。");
      var reset = el("button", "btn small", "清除筛选");
      reset.type = "button";
      reset.addEventListener("click", resetFilters);
      empty.appendChild(reset);
      list.appendChild(empty);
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
            var fallback = el("div", "lf-cover-fallback", "原图暂不可加载");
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
      if (!item.followers_verified) details += " · 粉丝数未核实";
      body.appendChild(el("p", "lf-meta-line", details));

      if (mode === "articles" && item.summary) {
        body.appendChild(el("p", "lf-summary", String(item.summary).replace(/[\u0000-\u001f]+/g, " ").trim()));
      }

      var detailBox = el("div", "lf-detail-box");
      detailBox.hidden = true;
      detailBox.textContent = item._estimated
        ? "暂无可核实的阅读历史，基线暂按 500 估算。"
        : "90天中位数：" + item._median + " ｜ 均值×35%：" + item._weightedMean + " ｜ 最终基线：" + item._baseline + (item._surgeRatio != null ? " ｜ 爆发倍率：" + item._surgeRatio + "×" : "");
      body.appendChild(detailBox);

      var actions = el("div", "lf-actions");
      var use = el("button", "btn small primary", "用这个选题创作");
      use.type = "button";
      use.addEventListener("click", function () {
        if (typeof bringWriterDraft === "function") {
          bringWriterDraft(item.title, "（一）话题背景\n先交代涉及的人群和已核实的事实。\n\n（二）关键影响\n分条说明对读者的影响。\n\n（三）实操建议\n列出可以核对的下一步。", "选题已带入写作台");
        }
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
    document.getElementById("lf-articles").setAttribute("aria-pressed", next === "articles");
    document.getElementById("lf-images").setAttribute("aria-pressed", next === "images");
    if (mode === "images" && !rawData.some(function (item) { return item.source === source && validImage(item.image); })) source = "全部";
    if (typeof markNav === "function") markNav();
    renderSources();
    render();
  }

  function resetFilters() {
    source = "全部";
    search = "";
    params = Object.assign({}, initialParams);
    document.getElementById("lf-search").value = "";
    [["lf-min-reads", "lf-val-reads", params.minReads], ["lf-max-base", "lf-val-base", params.maxBaseline],
     ["lf-min-surge", "lf-val-surge", params.minSurge, "1.0×"]].forEach(function (item) {
      document.getElementById(item[0]).value = item[2];
      document.getElementById(item[1]).textContent = item[3] || Number(item[2]).toLocaleString("zh-CN");
    });
    renderSources();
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
      algoToggle.addEventListener("click", function () {
        algoPanel.hidden = !algoPanel.hidden;
        algoToggle.setAttribute("aria-expanded", !algoPanel.hidden);
      });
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

  function applySnapshot(snapshot) {
    rawData = (snapshot.articles || []).filter(function (item) {
      return item && typeof item.title === "string" && typeof item.author === "string" && typeof item.published_at === "string";
    });
    var sourceStatus = snapshot.source_success || {};
    var staleSources = ["微信搜索", "今日头条"].filter(function (name) { return sourceStatus[name] === 0; });
    var updated = new Date(snapshot.generated_at);
    meta.textContent = (!Number.isNaN(updated.getTime()) ? "采集于 " + updated.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) + " · " : "") +
      rawData.length + " 篇文章 · " +
      rawData.filter(function (item) { return !!validImage(item.image); }).length + " 张配图 · 粉丝数已核实 " +
      rawData.filter(function (item) { return item.followers_verified; }).length + " 篇" +
      (staleSources.length ? " · " + staleSources.map(function (name) {
        var count = rawData.filter(function (item) { return item.source === name; }).length;
        return name + (count ? "本次未更新，显示历史内容" : "本次无可用内容");
      }).join("；") : "");
    renderSources();
    render();
  }

  bindControls();

  function loadSnapshot() {
    loading = true;
    loadError = false;
    meta.textContent = "";
    render();
    fetch("lowfan.json", { cache: "no-store" })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then(function (snapshot) {
      if (!Array.isArray(snapshot.articles)) throw new Error("invalid snapshot");
      loading = false;
      applySnapshot(snapshot);
    })
    .catch(function () {
      loading = false;
      loadError = true;
      render();
    });
  }
  loadSnapshot();
})();
