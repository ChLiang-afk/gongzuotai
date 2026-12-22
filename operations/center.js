(function () {
  "use strict";
  const M = window.OperationsModel;
  const root = document.getElementById("ops-center");
  const el = (id) => document.getElementById(id);
  const all = (selector) => [...root.querySelectorAll(selector)];
  const state = { records: [], versions: [], activeId: null, selected: [] };
  let database = null,
    ready = false,
    tab = "overview",
    sheets = [],
    pendingImport = null,
    worker = null,
    fileGeneration = 0;
  const countFormat = new Intl.NumberFormat("zh-CN", {
    maximumFractionDigits: 1,
  });
  const ruleKeys = [
    "relevance",
    "history",
    "freshness",
    "source",
    "similarity",
  ];
  const make = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (text, action, primary = false) => {
    const b = make("button", text, "btn small" + (primary ? " primary" : ""));
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  };
  const replace = (node, ...children) => node.replaceChildren(...children);
  const empty = (text) => make("p", text, "empty-note");
  const format = (value, key) =>
    value === null || value === undefined
      ? "缺失"
      : M.rates.has(key)
        ? countFormat.format(value * 100) + "%"
        : key === "efficiency"
          ? countFormat.format(value) + " / 百人"
          : countFormat.format(value);
  function status(id, text, error = false) {
    const node = el(id);
    node.textContent = text;
    node.classList.toggle("error", error);
  }
  function activeVersion() {
    return state.versions.find((v) => v.id === state.activeId) || null;
  }
  function requireReady() {
    if (!ready) throw Error("本机数据库尚未就绪，请稍后重试");
  }
  function openDatabase() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("gongzuotai-operations-v1", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("workspace");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(Error("请关闭其他打开的运营中心页面后重试"));
    });
  }
  function loadState() {
    return new Promise((resolve, reject) => {
      const req = database
        .transaction("workspace", "readonly")
        .objectStore("workspace")
        .get("state");
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }
  function mutate(fn) {
    requireReady();
    return new Promise((resolve, reject) => {
      const tx = database.transaction("workspace", "readwrite"),
        store = tx.objectStore("workspace");
      let next;
      const req = store.get("state");
      req.onsuccess = () => {
        try {
          next = fn(req.result || structuredClone(state));
          store.put(next, "state");
        } catch (err) {
          tx.abort();
          reject(err);
        }
      };
      tx.oncomplete = () => {
        Object.assign(state, next);
        render();
        resolve();
      };
      tx.onerror = () => reject(tx.error || Error("本机数据保存失败"));
      tx.onabort = () => reject(tx.error || Error("本机数据保存已取消"));
    });
  }
  function activate(next) {
    tab = next;
    all("[data-ops-panel]").forEach(
      (p) => (p.hidden = p.dataset.opsPanel !== next),
    );
    all(".ops-tabs [data-ops-tab]").forEach((b) =>
      b.setAttribute("aria-selected", String(b.dataset.opsTab === next)),
    );
    el("ops-period").hidden = !["overview", "analysis"].includes(next);
    if (next === "instructions") renderVersionEditor();
    render();
  }
  all("[data-ops-tab]").forEach((b) =>
    b.addEventListener("click", () => activate(b.dataset.opsTab)),
  );
  function setRange(days) {
    const end = M.today();
    el("ops-end").value = end;
    el("ops-start").value = M.shiftDays(end, 1 - days);
    all("[data-ops-days]").forEach((b) =>
      b.classList.toggle("primary", Number(b.dataset.opsDays) === days),
    );
    render();
  }
  all("[data-ops-days]").forEach((b) =>
    b.addEventListener("click", () => setRange(Number(b.dataset.opsDays))),
  );
  el("ops-custom").addEventListener("click", () => {
    all("[data-ops-days]").forEach((b) => b.classList.remove("primary"));
    render();
  });
  function table(headers, rows) {
    if (!rows.length) return empty("暂无可用数据");
    const t = make("table", undefined, "ops-table"),
      head = make("thead"),
      hr = make("tr"),
      body = make("tbody");
    headers.forEach((h) => hr.append(make("th", h)));
    head.append(hr);
    rows.forEach((row) => {
      const tr = make("tr");
      row.forEach((v, i) => {
        const cell = make("td", String(v ?? "缺失"));
        cell.dataset.label = headers[i];
        tr.append(cell);
      });
      body.append(tr);
    });
    t.append(head, body);
    return t;
  }
  function coverage(aggregate) {
    return aggregate.known
      ? `${aggregate.known}/${aggregate.total} 条有数据`
      : "缺失";
  }
  function statText(stat, key) {
    return `${format(stat.value, key)} (${coverage(stat)})`;
  }
  el("ops-overview-kind").addEventListener("change", render);
  function renderOverview(daily, articles) {
    const importCard = el("ops-import-card"),
      kpis = el("ops-kpis");
    if (!state.records.length && kpis.nextElementSibling === importCard)
      kpis.before(importCard);
    if (state.records.length && importCard.nextElementSibling === kpis)
      importCard.before(kpis);
    const choice = el("ops-overview-kind").value;
    const useDaily =
      choice === "daily" || (choice === "auto" && daily.length > 0);
    const rows = useDaily ? daily : articles;
    const mode = useDaily ? "每日账号统计" : "单篇文章统计";
    const columns = [
      "readers",
      "recommend",
      "completion",
      "shares",
      "saves",
      "net",
    ];
    const cards = columns.map((key) => {
      let displayKey = key;
      let stats = M.aggregate(rows, key, M.rates.has(key));
      if (key === "recommend" && stats.known === 0) {
        displayKey = "recommendRate";
        stats = M.aggregate(rows, displayKey, true);
      }
      const card = make("div", undefined, "ops-kpi");
      card.append(
        make("span", M.labels[displayKey]),
        make("strong", format(stats.value, displayKey)),
        make(
          "span",
          coverage(stats) +
            (M.rates.has(displayKey) ? " · 已知记录算术均值" : ""),
        ),
      );
      return card;
    });
    replace(kpis, ...cards);
    const dates = state.records.map((r) => r.date).sort();
    const dailyAll = state.records.filter((r) => r.kind === "daily").length;
    const articleAll = state.records.length - dailyAll;
    replace(
      el("ops-data-coverage"),
      make("p", `全部数据：${articleAll} 篇文章、${dailyAll} 天账号统计`),
      make(
        "p",
        dates.length
          ? `数据日期 ${dates[0]} 至 ${dates.at(-1)}`
          : "请先导入真实运营报表。",
        "ops-hint",
      ),
      make(
        "p",
        `当前区间：${mode}，${rows.length} 条。${useDaily ? "账号日统计与文章累计统计分别计算。" : "文章统计以发布日期筛选；数值是已导入累计快照。"} 阅读人数为逐记录求和，不能视为跨天或跨文章去重人数。`,
        "ops-hint",
      ),
    );
  }
  function ranking(rows, key, title) {
    const card = make("div", undefined, "ops-card");
    card.append(make("h3", title));
    const ranked = M.ranked(rows, key).slice(0, 10);
    if (!ranked.length) card.append(empty("所需指标缺失"));
    ranked.forEach((row, i) => {
      const item = make("div", undefined, "ops-rank-row"),
        info = make("div", row.title);
      info.append(make("small", row.date + " · " + row.category));
      item.append(
        make("span", String(i + 1)),
        info,
        make("b", format(M.value(row, key), key)),
      );
      card.append(item);
    });
    return card;
  }
  function groupTable(groups, key) {
    return table(
      ["分组", "文章数", "平均" + M.labels[key], "平均完读率", "平均净增/百人"],
      groups.map((g) => [
        g.name,
        g.count,
        statText(g.reading, key),
        statText(g.completion, "completion"),
        statText(g.efficiency, "efficiency"),
      ]),
    );
  }
  function renderAnalysis(articles) {
    const key = M.readingKey(articles);
    el("ops-analysis-note").textContent =
      `${articles.length} 篇入选文章。阅读榜按${M.labels[key]}；涨粉效率 = 单篇净增关注 ÷ 阅读人数 × 100，分母或净增缺失时不参与。分组完读率、效率及阅读均为已知值算术均值。自动分类按标题关键词推断。`;
    replace(
      el("ops-rankings"),
      ranking(articles, key, "阅读量排行榜 · " + M.labels[key]),
      ranking(articles, "efficiency", "涨粉效率排行榜"),
      ranking(articles, "completion", "完读率排行榜"),
    );
    replace(
      el("ops-categories"),
      groupTable(
        M.groupStats(
          articles,
          (r) =>
            (r.category || "未分类") +
            (r.categorySource === "inferred" ? "（自动）" : ""),
          key,
        ),
        key,
      ),
    );
    const comp = M.comparison(articles, key);
    replace(
      el("ops-comparison"),
      comp
        ? groupTable([comp.high, comp.low], key)
        : empty("至少需要4篇具有相同阅读指标的文章，才计算高低流量各25%对比。"),
    );
    replace(
      el("ops-times"),
      groupTable(M.groupStats(articles, M.timeGroup, key), key),
    );
  }
  function render() {
    const start = el("ops-start").value,
      end = el("ops-end").value;
    if (!start || !end || start > end) {
      status("ops-range-status", "请设置有效的日期范围", true);
      renderOverview([], []);
      renderAnalysis([]);
      return;
    }
    const daily = M.periodRows(state.records, start, end, "daily"),
      articles = M.periodRows(state.records, start, end, "article");
    status(
      "ops-range-status",
      `${start} 至 ${end} · ${daily.length} 天日统计 / ${articles.length} 篇文章`,
    );
    renderOverview(daily, articles);
    renderAnalysis(articles);
    status(
      "ops-storage-status",
      ready ? "数据和指令仅保存在当前浏览器。" : "本机数据库准备中…",
    );
    if (tab === "topics") renderTopics();
    if (tab === "instructions") renderHistory();
  }
  function candidateTopics() {
    if (typeof currentHotPlatforms !== "function") return [];
    return currentHotPlatforms().flatMap((p) =>
      p.items.map((raw) => {
        const it = typeof raw === "string" ? { t: raw } : raw;
        const stamp = it.sourceUpdated || p.source_updated || p.updated || "";
        const timestamp = Date.parse(stamp.replace(" ", "T") + ":00+08:00");
        return {
          title: it.t,
          source: it.src || p.name,
          url: it.u || "",
          timestamp,
          stamp,
          summary: it.summary || "",
          sourceDate: it.pub || "",
        };
      }),
    );
  }
  function renderTopics() {
    const version = activeVersion();
    const rules = version?.rules || M.defaultRules;
    const result = M.scoreTopics(
      candidateTopics(),
      state.records,
      state.selected,
      rules,
    );
    const label = version?.name || "现有基线（V3.3 待导入）";
    el("ops-score-note").textContent =
      `${label} · ${result.historyStart} 至今 ${result.historyCount} 篇历史文章；候选去重 ${result.duplicates} 条。缺失项不加分，来源线索不等于已证实。${result.historyCount ? "" : "暂无近五个月运营数据，历史项缺失。"}`;
    const list = el("ops-topic-list");
    replace(list);
    if (!result.items.length)
      list.append(
        empty("暂无24小时内可用且去重后的热点。可在下方手动填写选题。"),
      );
    result.items.slice(0, 20).forEach((item) => {
      const card = make("article", undefined, "ops-topic"),
        head = make("div", undefined, "ops-topic-head");
      head.append(
        make("strong", item.title),
        make("span", item.score + "/100", "ops-score"),
      );
      const partText = ["relevance", "history", "freshness", "source"]
        .map(
          (k, i) =>
            ["相关性", "历史", "时效", "来源"][i] +
            " " +
            (item.parts[k] === null ? "缺失" : Math.round(item.parts[k])),
        )
        .join(" · ");
      card.append(
        head,
        make(
          "p",
          `${item.category} · ${item.source}${item.stamp ? " · " + item.stamp + " 采集" : ""} · 同类有效历史 ${item.historyCount} 篇`,
          "ops-hint",
        ),
        make("p", partText, "ops-hint"),
      );
      const actions = make("div", undefined, "ops-actions");
      actions.append(button("采用选题", () => selectTopic(item), true));
      if (/^https?:\/\//i.test(item.url)) {
        const link = make("a", "原文线索", "btn small");
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        actions.append(link);
      }
      card.append(actions);
      list.append(card);
    });
    el("ops-selected-rule").textContent = version
      ? `当前启用：${version.name}`
      : "尚未保存创作规范";
  }
  function selectTopic(item) {
    el("ops-selected-title").value = item.title || "";
    el("ops-selected-source").value = [
      item.source ? "来源：" + item.source : "",
      item.sourceDate ? "发布日期线索：" + item.sourceDate : "",
      item.stamp ? "采集时间：" + item.stamp : "",
      item.url,
      item.summary,
    ]
      .filter(Boolean)
      .join("\n");
    if (typeof gotoView === "function") gotoView("write");
    activate("topics");
    el("ops-selection").scrollIntoView({ block: "start", behavior: "auto" });
  }
  async function copy(content) {
    if (!content.trim()) throw Error("内容为空");
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(content);
        return;
      } catch (_) {}
    }
    const node = make("textarea");
    node.value = content;
    node.style.position = "fixed";
    node.style.opacity = "0";
    document.body.append(node);
    node.select();
    const ok = document.execCommand("copy");
    node.remove();
    if (!ok) throw Error("复制失败，请在文本框手动选择复制");
  }
  el("ops-copy-prompt").addEventListener("click", async () => {
    try {
      requireReady();
      const title = el("ops-selected-title").value.trim();
      const version = activeVersion();
      if (!title || !version?.text) throw Error("请填写选题并启用一份创作规范");
      const source =
        el("ops-selected-source").value.trim() ||
        "暂无来源线索，请先检索原始资料。";
      const prompt = `选题：${title}\n资料线索（待核实）：\n${source}\n\n先查官方原文、日期、数据口径、适用范围，区分事实和分析，列出来源链接；无可靠证据就标注缺失，不能猜测。核实后按以下已启用规范创作，等待我审阅和明确存稿授权。\n\n创作规范版本：${version.name}\n${version.text}`;
      await copy(prompt);
      await mutate((s) => {
        const day = M.today();
        if (!s.selected.some((x) => x.date === day && x.title === title))
          s.selected.push({ date: day, title });
        return s;
      });
      toast("选题、核实要求和创作规范已复制");
    } catch (err) {
      toast(err.message);
    }
  });
  el("ops-refresh-topics").addEventListener("click", renderTopics);
  function showHistoricalDraft(draft) {
    const dialog = make("dialog");
    dialog.style.cssText =
      "max-width:min(90vw,680px);width:100%;max-height:85vh;overflow:auto;padding:20px;border:1px solid #c8d9cb;border-radius:16px";
    const heading = make("h2", draft.title || "历史草稿"),
      body = make("pre", draft.body || "");
    body.style.cssText =
      "white-space:pre-wrap;overflow-wrap:anywhere;font:inherit";
    dialog.append(
      heading,
      body,
      button("复制全文", () =>
        copy([draft.title, draft.body].filter(Boolean).join("\n\n"))
          .then(() => toast("历史草稿已复制"))
          .catch((e) => toast(e.message)),
      ),
      button("关闭", () => dialog.close()),
    );
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }
  function renderVersionEditor() {
    const v = activeVersion();
    el("ops-version-name").value = v?.name || "";
    el("ops-instructions").value = v?.text || "";
    ruleKeys.forEach(
      (k) => (el("ops-rule-" + k).value = (v?.rules || M.defaultRules)[k]),
    );
  }
  function renderHistory() {
    const v = activeVersion();
    status(
      "ops-version-status",
      v
        ? `当前已启用 ${v.name} · ${v.created.slice(0, 10)}`
        : "没有启用的创作规范",
    );
    const list = el("ops-versions");
    replace(list);
    if (!state.versions.length) list.append(empty("暂无版本"));
    state.versions
      .slice()
      .reverse()
      .forEach((version) => {
        const row = make("div", undefined, "ops-version-row");
        const summary = make("span", version.name);
        summary.append(make("small", " · " + version.created.slice(0, 10)));
        row.append(
          summary,
          version.id === state.activeId
            ? make("span", "启用中", "ops-badge")
            : button("启用此版本", async () => {
                try {
                  await mutate((s) => {
                    s.activeId = version.id;
                    return s;
                  });
                  renderVersionEditor();
                  status("ops-version-message", "已启用 " + version.name);
                } catch (e) {
                  status("ops-version-message", e.message, true);
                }
              }),
        );
        list.append(row);
      });
  }
  el("ops-save-version").addEventListener("click", async () => {
    try {
      requireReady();
      const name = el("ops-version-name").value.trim(),
        text = el("ops-instructions").value.trim(),
        rules = Object.fromEntries(
          ruleKeys.map((k) => [k, Number(el("ops-rule-" + k).value)]),
        );
      if (!name || !text) throw Error("版本名称和规范正文不能为空");
      if (text.length > 100000) throw Error("规范正文超过100000字符");
      if (!M.validRules(rules))
        throw Error("权重总和须为100，去重阈值须在0.1–1之间");
      const id = crypto.randomUUID();
      await mutate((s) => {
        s.versions.push({
          id,
          name,
          text,
          rules,
          created: new Date().toISOString(),
        });
        s.activeId = id;
        return s;
      });
      status("ops-version-message", "已保存并启用新版本，旧版仍可恢复");
    } catch (e) {
      status("ops-version-message", e.message, true);
    }
  });
  el("ops-copy-version").addEventListener("click", () =>
    copy(activeVersion()?.text || "")
      .then(() => toast("当前启用规范已复制"))
      .catch((e) => toast(e.message)),
  );
  function selectOptions(select, items, selected) {
    replace(
      select,
      ...items.map(([value, label]) => {
        const option = make("option", label);
        option.value = String(value);
        return option;
      }),
    );
    if (selected !== undefined) select.value = String(selected);
  }
  function currentSheet() {
    return sheets[Number(el("ops-sheet").value)]?.rows || [];
  }
  function setMapping() {
    const rows = currentSheet();
    const header = rows[Number(el("ops-header").value)] || [];
    const map = M.mappingFor(header);
    const container = el("ops-mapping");
    replace(container);
    const kind = el("ops-kind").value;
    const columns = header.map((value, index) => [
      index,
      `${index + 1}. ${String(value || "空表头").slice(0, 60)}`,
    ]);
    Object.keys(M.fields)
      .filter(
        (k) => kind === "article" || !["title", "time", "category"].includes(k),
      )
      .forEach((key) => {
        const label = make("label", M.labels[key]);
        const select = make("select");
        select.dataset.field = key;
        selectOptions(select, [["", "不导入"], ...columns], map[key] ?? "");
        select.addEventListener("change", previewImport);
        label.append(select);
        container.append(label);
      });
    previewImport();
  }
  function selectSheet() {
    const batch = el("ops-sheet").value === "all";
    el("ops-kind-label").hidden = batch;
    el("ops-header-label").hidden = batch;
    el("ops-map-details").hidden = batch;
    if (batch) {
      previewImport();
      return;
    }
    const rows = currentSheet();
    const found = M.detectHeader(rows);
    selectOptions(
      el("ops-header"),
      rows.slice(0, 30).map((r, i) => [
        i,
        `${i + 1} · ${r
          .filter((x) => String(x).trim())
          .slice(0, 3)
          .join(" / ")
          .slice(0, 55)}`,
      ]),
      found.index,
    );
    el("ops-kind").value = found.map.title !== undefined ? "article" : "daily";
    setMapping();
  }
  function parseAllSheets() {
    const records = [],
      issues = [],
      details = [];
    let issueCount = 0;
    sheets.forEach((sheet) => {
      try {
        const found = M.detectHeader(sheet.rows);
        const kind = found.map.title !== undefined ? "article" : "daily";
        const result = M.importRows(
          sheet.rows.slice(found.index + 1),
          found.map,
          kind,
          el("ops-rate-unit").value,
        );
        records.push(...result.records);
        issueCount += result.issueCount;
        issues.push(...result.issues.map((text) => sheet.name + "：" + text));
        details.push(
          `${sheet.name}：${kind === "article" ? "文章" : "每日"}，${result.records.length} 条`,
        );
      } catch (err) {
        issueCount++;
        issues.push(sheet.name + "：" + err.message);
        details.push(sheet.name + "：跳过，请单独匹配字段");
      }
    });
    const combined = M.mergeRows([], records);
    return {
      records: combined.records,
      issues: issues.slice(0, 12),
      issueCount,
      details,
      combined: combined.updated + combined.unchanged,
    };
  }
  function previewImport() {
    pendingImport = null;
    el("ops-import-commit").disabled = true;
    try {
      let parsed;
      if (el("ops-sheet").value === "all") parsed = parseAllSheets();
      else {
        const rows = currentSheet(),
          index = Number(el("ops-header").value);
        const map = {};
        all("#ops-mapping select").forEach((s) => {
          if (s.value !== "") map[s.dataset.field] = Number(s.value);
        });
        if (new Set(Object.values(map)).size !== Object.keys(map).length)
          throw Error("同一列不能匹配多个字段");
        parsed = M.importRows(
          rows.slice(index + 1),
          map,
          el("ops-kind").value,
          el("ops-rate-unit").value,
        );
      }
      const merged = M.mergeRows(state.records, parsed.records);
      pendingImport = parsed.records;
      status(
        "ops-import-summary",
        `识别 ${parsed.records.length} 条可用记录：新增 ${merged.added}、更新 ${merged.updated}、相同 ${merged.unchanged}。${parsed.details ? "\n全部工作表自动匹配：\n" + parsed.details.join("\n") + (parsed.combined ? "\n重叠记录 " + parsed.combined + " 条，按文件选择顺序合并，后表仅更新已提供值。" : "") : ""}${parsed.issueCount ? "\n发现 " + parsed.issueCount + " 处问题（有问题的字段或记录将跳过）：\n" + parsed.issues.join("\n") : ""}`,
        parsed.issueCount > 0,
      );
      const keys = [
        "readers",
        "reads",
        "recommend",
        "recommendRate",
        "completion",
        "shares",
        "saves",
        "net",
      ].filter((key) => parsed.records.some((r) => M.value(r, key) !== null));
      replace(
        el("ops-import-preview"),
        table(
          ["日期 / 标题", ...keys.map((k) => M.labels[k])],
          parsed.records
            .slice(0, 5)
            .map((row) => [
              row.date + (row.title ? " " + row.title : ""),
              ...keys.map((key) => format(M.value(row, key), key)),
            ]),
        ),
      );
      el("ops-import-commit").disabled = !ready || !parsed.records.length;
    } catch (err) {
      status("ops-import-summary", err.message, true);
      replace(el("ops-import-preview"));
    }
  }
  el("ops-sheet").addEventListener("change", selectSheet);
  el("ops-header").addEventListener("change", setMapping);
  el("ops-kind").addEventListener("change", setMapping);
  el("ops-rate-unit").addEventListener("change", previewImport);
  async function parseFile(file, generation) {
    const buffer = await file.arrayBuffer();
    if (generation !== fileGeneration) throw Error("已取消");
    return new Promise((resolve, reject) => {
      const parser = new Worker("operations/import-worker.js?v=1");
      worker = { cancel: () => finish(Error("已取消")) };
      const timer = setTimeout(
        () => finish(Error("解析超时，请拆分文件")),
        30000,
      );
      function finish(error, data) {
        clearTimeout(timer);
        parser.terminate();
        if (generation === fileGeneration) worker = null;
        if (error) reject(error);
        else resolve(data);
      }
      parser.onmessage = ({ data }) =>
        data.error ? finish(Error(data.error)) : finish(null, data.sheets);
      parser.onerror = () => finish(Error("解析组件加载失败"));
      parser.postMessage({ name: file.name, buffer }, [buffer]);
    });
  }
  el("ops-file").addEventListener("change", async () => {
    const generation = ++fileGeneration;
    if (worker) worker.cancel();
    pendingImport = null;
    el("ops-import-config").hidden = true;
    const files = [...el("ops-file").files];
    if (!files.length) return;
    try {
      if (
        files.length > 10 ||
        files.some(
          (file) =>
            !/\.(xlsx|xls|csv)$/i.test(file.name) ||
            file.size > 20 * 1024 * 1024,
        ) ||
        files.reduce((sum, file) => sum + file.size, 0) > 60 * 1024 * 1024
      )
        throw Error(
          "一次最多10个 Excel/CSV 文件，每个不超过20MB，合计不超过60MB",
        );
      const parsed = [],
        failed = [];
      for (const file of files) {
        if (generation !== fileGeneration) return;
        status("ops-file-status", "正在本机解析 " + file.name + "…");
        try {
          const result = await parseFile(file, generation);
          parsed.push(
            ...result.map((sheet) => ({
              ...sheet,
              name:
                files.length > 1 ? file.name + " / " + sheet.name : sheet.name,
            })),
          );
        } catch (err) {
          if (generation !== fileGeneration) return;
          failed.push(file.name + "：" + err.message);
        }
      }
      if (generation !== fileGeneration) return;
      sheets = parsed.filter((sheet) => sheet.rows.length);
      if (!sheets.length) throw Error("没有可读工作表。" + failed.join("；"));
      const options = sheets.map((sheet, index) => [index, sheet.name]);
      if (sheets.length > 1) options.unshift(["all", "全部工作表（自动匹配）"]);
      selectOptions(el("ops-sheet"), options, sheets.length > 1 ? "all" : 0);
      el("ops-import-config").hidden = false;
      status(
        "ops-file-status",
        `${files.length} 个文件 · ${sheets.length} 个工作表。核对预览后确认导入。${failed.length ? "\n失败文件：" + failed.join("；") : ""}`,
        failed.length > 0,
      );
      selectSheet();
    } catch (err) {
      if (generation === fileGeneration)
        status("ops-file-status", err.message, true);
    }
  });
  el("ops-import-commit").addEventListener("click", async () => {
    try {
      if (!pendingImport?.length) return;
      let result;
      await mutate((s) => {
        result = M.mergeRows(s.records, pendingImport);
        s.records = result.records;
        return s;
      });
      status(
        "ops-file-status",
        `已保存：新增 ${result.added}、更新 ${result.updated}、相同 ${result.unchanged} 条。`,
      );
      previewImport();
    } catch (err) {
      status("ops-file-status", err.message, true);
    }
  });
  el("ops-export").addEventListener("click", () => {
    try {
      requireReady();
      download(
        "公众号运营备份-" + M.today() + ".json",
        new Blob([JSON.stringify({ schema: 1, ...state }, null, 2)], {
          type: "application/json",
        }),
      );
    } catch (e) {
      toast(e.message);
    }
  });
  // Merge validated backup data without deleting newer records or changing the active configuration.
  el("ops-backup-file").addEventListener("change", async () => {
    try {
      const file = el("ops-backup-file").files[0];
      if (!file) return;
      if (file.size > 30 * 1024 * 1024) throw Error("备份文件过大");
      const backup = JSON.parse(await file.text());
      if (
        backup.schema !== 1 ||
        !Array.isArray(backup.records) ||
        !Array.isArray(backup.versions) ||
        !Array.isArray(backup.selected)
      )
        throw Error("备份格式不匹配");
      const records = backup.records.map((r) => {
        if (
          !["daily", "article"].includes(r.kind) ||
          M.parseDate(r.date)?.date !== r.date ||
          typeof r.title !== "string" ||
          (r.kind === "article" && !r.title.trim()) ||
          !r.values ||
          Object.entries(r.values).some(
            ([k, v]) =>
              !M.metrics.includes(k) ||
              typeof v !== "number" ||
              !Number.isFinite(v) ||
              (M.rates.has(k) && (v < 0 || v > 1)) ||
              (!M.rates.has(k) &&
                (!Number.isSafeInteger(v) || (k !== "net" && v < 0))),
          )
        )
          throw Error("备份包含不合法运营记录");
        return {
          kind: r.kind,
          date: r.date,
          title: r.title,
          time: typeof r.time === "string" ? M.parseTime(r.time) : null,
          category: typeof r.category === "string" ? r.category : null,
          categorySource:
            r.categorySource === "provided" ? "provided" : "inferred",
          values: r.values,
        };
      });
      const versions = backup.versions.filter(
        (v) =>
          typeof v.id === "string" &&
          typeof v.name === "string" &&
          typeof v.text === "string" &&
          v.text.length <= 100000 &&
          typeof v.created === "string" &&
          M.validRules(v.rules),
      );
      if (versions.length !== backup.versions.length)
        throw Error("备份包含不合法规范版本");
      await mutate((s) => {
        s.records = M.mergeRows(records, s.records).records;
        for (const version of versions)
          if (!s.versions.some((v) => v.id === version.id))
            s.versions.push(version);
        for (const entry of backup.selected)
          if (
            typeof entry.title === "string" &&
            M.parseDate(entry.date)?.date === entry.date &&
            !s.selected.some(
              (v) => v.date === entry.date && v.title === entry.title,
            )
          )
            s.selected.push({ title: entry.title, date: entry.date });
        return s;
      });
      status("ops-file-status", "备份已合并，当前已有记录优先保留。");
    } catch (err) {
      status("ops-file-status", err.message, true);
    } finally {
      el("ops-backup-file").value = "";
    }
  });
  window.WorkbenchOperations = {
    onOpen: render,
    selectTopic,
    showHistoricalDraft,
  };
  setRange(30);
  (async () => {
    try {
      database = await openDatabase();
      const saved = await loadState();
      if (saved) Object.assign(state, saved);
      ready = true;
      if (!activeVersion()) {
        let guide = "";
        try {
          const response = await fetch("gpt-wechat-final-guide.md");
          if (!response.ok) throw Error("无法读取现行指南");
          const text = await response.text();
          const section = text.split("## 二、")[1]?.split("## 五、")[0] || "";
          guide = section
            .split("\n")
            .filter((line) => !line.startsWith("可将下面整段"))
            .map((line) => line.replace(/^> ?/, ""))
            .join("\n")
            .trim();
        } catch (_) {}
        if (guide) {
          await mutate((s) => {
            if (!s.versions.some((v) => v.id === "baseline-1.0.0"))
              s.versions.push({
                id: "baseline-1.0.0",
                name: "现行 V2.2 / 1.0.0 · V3.3 待导入（暂行评分）",
                text: guide,
                rules: { ...M.defaultRules },
                created: new Date().toISOString(),
              });
            if (!s.activeId) s.activeId = "baseline-1.0.0";
            return s;
          });
        }
      }
      renderVersionEditor();
      render();
    } catch (err) {
      ready = false;
      status("ops-storage-status", "本机数据库不可用：" + err.message, true);
    }
  })();
})();
