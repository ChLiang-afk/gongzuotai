/* Pure calculations shared by the operations UI and regression tests. */
(function (root, factory) {
  const model = factory();
  if (typeof module === "object" && module.exports) module.exports = model;
  else root.OperationsModel = model;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const fields = {
    date: [
      "日期",
      "统计日期",
      "发表日期",
      "发布日期",
      "发表时间",
      "发布时间",
      "群发时间",
      "群发日期",
      "发文时间",
      "时间",
      "date",
    ],
    title: ["文章标题", "图文标题", "标题", "文章名称", "title"],
    time: [
      "发布时段",
      "发布时间点",
      "发表时刻",
      "群发时刻",
      "发布时刻",
      "time",
    ],
    category: ["选题分类", "文章分类", "分类", "主题", "category"],
    readers: [
      "阅读人数",
      "图文阅读人数",
      "图文页阅读人数",
      "图文页阅读用户数",
      "阅读用户数",
      "readers",
    ],
    reads: [
      "阅读量",
      "阅读次数",
      "阅读人次",
      "图文页阅读次数",
      "图文阅读次数",
      "reads",
    ],
    recommend: [
      "推荐流量",
      "推荐阅读人数",
      "推荐阅读量",
      "推荐阅读次数",
      "推荐来源阅读人数",
      "看一看推荐阅读人数",
      "recommend",
    ],
    recommendRate: [
      "推荐流量占比",
      "推荐占比",
      "推荐阅读占比",
      "推荐阅读人数占比",
      "recommendRate",
    ],
    completion: ["完读率", "阅读完成率", "读完率", "completion"],
    shares: [
      "分享",
      "分享人数",
      "分享次数",
      "分享量",
      "分享转发人数",
      "分享转发次数",
      "shares",
    ],
    saves: ["收藏", "收藏人数", "收藏次数", "收藏量", "saves"],
    net: [
      "净增关注",
      "净增关注人数",
      "净增粉丝",
      "净增用户数",
      "净增关注数",
      "net",
    ],
    follows: [
      "新增关注",
      "新增关注人数",
      "新增关注数",
      "新增粉丝",
      "新增用户数",
      "follows",
    ],
    unfollows: [
      "取消关注",
      "取消关注人数",
      "取消关注数",
      "取消关注用户数",
      "取关人数",
      "unfollows",
    ],
  };
  const labels = {
    date: "日期 / 发布时间",
    title: "文章标题",
    time: "发布时刻（单列）",
    category: "选题分类",
    readers: "阅读人数",
    reads: "阅读量（次数）",
    recommend: "推荐流量（数量）",
    recommendRate: "推荐流量占比",
    completion: "完读率",
    shares: "分享",
    saves: "收藏",
    net: "净增关注",
    follows: "新增关注",
    unfollows: "取消关注",
  };
  const metrics = [
    "readers",
    "reads",
    "recommend",
    "recommendRate",
    "completion",
    "shares",
    "saves",
    "net",
    "follows",
    "unfollows",
  ];
  const rates = new Set(["recommendRate", "completion"]);
  const defaultRules = {
    relevance: 40,
    history: 25,
    freshness: 20,
    source: 15,
    similarity: 0.45,
  };
  const categories = [
    ["征信", /征信|查询记录|信用报告|信用记录|征信异议|征信修复/],
    ["不良贷款", /不良贷款|不良资产|坏账|逾期|催收|核销|展期|断供/],
    ["负债", /负债|共债|网贷|授信|借款|信用卡|还款|债务/],
    ["银行审批", /审批|风控|拒贷|额度|放款|准入|银行审核|贷款被拒|受托支付/],
    ["监管案例", /监管|处罚|罚单|罚款|违规|金管局|银保监|法院|判决|骗贷/],
    ["房贷与公积金", /房贷|公积金|按揭|房抵|住房|抵押/],
    ["经营贷", /经营贷|小微|企业贷|续贷|个体户/],
    ["信贷政策与成本", /贷款|信贷|利率|央行|降息|金融|银行|LPR|年化|利息/i],
  ];
  const priority = new Set(categories.slice(0, 5).map((c) => c[0]));
  function classify(title) {
    return (categories.find((c) => c[1].test(title)) || ["其他"])[0];
  }
  function normalizeHeader(value) {
    return String(value ?? "")
      .normalize("NFKC")
      .trim()
      .replace(/\((?:单位[:：]?)?(?:人|次|个|%|人次)\)/g, "")
      .replace(/[\s_：:]/g, "")
      .toLowerCase();
  }
  function mappingFor(header) {
    const normalized = header.map(normalizeHeader);
    const used = new Set();
    const map = {};
    for (const [key, names] of Object.entries(fields)) {
      const index = normalized.findIndex(
        (name, i) =>
          !used.has(i) &&
          name !== "" &&
          names.some((alias) => normalizeHeader(alias) === name),
      );
      if (index >= 0) {
        map[key] = index;
        used.add(index);
      }
    }
    return map;
  }
  function detectHeader(rows) {
    let best = { index: 0, score: -1, map: {} };
    rows.slice(0, 30).forEach((row, index) => {
      const map = mappingFor(row);
      const score =
        Object.keys(map).length +
        (map.date !== undefined ? 3 : 0) +
        (map.title !== undefined ? 2 : 0);
      if (score > best.score) best = { index, score, map };
    });
    return best;
  }
  function today() {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
    }).format(new Date());
  }
  function dateString(d) {
    return d.toISOString().slice(0, 10);
  }
  function shiftDays(day, n) {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return dateString(d);
  }
  function shiftMonths(day, n) {
    const d = new Date(day + "T00:00:00Z");
    const old = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n);
    const last = new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
    ).getUTCDate();
    d.setUTCDate(Math.min(old, last));
    return dateString(d);
  }
  function validDay(year, month, day) {
    const result = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const d = new Date(result + "T00:00:00Z");
    return year >= 2000 &&
      year <= 2100 &&
      Number.isFinite(+d) &&
      dateString(d) === result
      ? result
      : null;
  }
  function parseDate(value) {
    if (value === null || value === undefined || String(value).trim() === "")
      return null;
    const s = String(value).trim().normalize("NFKC");
    let match = s.match(
      /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2})(?::\d{2})?)?$/,
    );
    if (!match) match = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (match) {
      const date = validDay(+match[1], +match[2], +match[3]);
      if (!date) return null;
      if (match[4] !== undefined && (+match[4] > 23 || +match[5] > 59))
        return null;
      return {
        date,
        time:
          match[4] !== undefined
            ? `${String(match[4]).padStart(2, "0")}:${match[5]}`
            : null,
      };
    }
    // Typical Excel numeric dates (1900 date system); the worker normalizes formatted workbook dates.
    if (/^\d{5}(?:\.\d+)?$/.test(s) && +s >= 36526 && +s < 73416) {
      const days = Math.floor(+s);
      const d = new Date(Date.UTC(1899, 11, 30) + days * 86400000);
      const minute = Math.min(1439, Math.round((+s - days) * 1440));
      return {
        date: dateString(d),
        time:
          +s !== days
            ? `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
            : null,
      };
    }
    return null;
  }
  function parseTime(value) {
    if (value === null || value === undefined || String(value).trim() === "")
      return null;
    const s = String(value).normalize("NFKC").trim();
    const match = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (match && +match[1] < 24 && +match[2] < 60)
      return `${String(match[1]).padStart(2, "0")}:${match[2]}`;
    if (/^0\.\d+$/.test(s)) {
      const m = Math.min(1439, Math.round(+s * 1440));
      return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    }
    return null;
  }
  function parseMetric(value, key, rateUnit) {
    if (value === undefined || value === null) return null;
    const s = String(value)
      .normalize("NFKC")
      .trim()
      .replace(/[,，\s]/g, "");
    if (!s || /^(?:--?|—|暂无|无数据|N\/A|null)$/i.test(s)) return null;
    const match = s.match(/^([+-]?\d+(?:\.\d+)?)([%万亿]?)$/);
    if (!match) throw Error("无法识别数值 " + String(value).slice(0, 24));
    let number = Number(match[1]);
    const suffix = match[2];
    if (rates.has(key)) {
      if (suffix === "%") number /= 100;
      else if (!suffix && rateUnit === "percent") number /= 100;
      else if (suffix) throw Error("占比单位不正确");
      if (number < 0 || number > 1)
        throw Error("比例应在0%至100%之间，请检查单位设置");
      return number;
    }
    if (suffix === "%") throw Error("数量列不能使用百分比，请重新映射");
    if (suffix === "万") number *= 10000;
    if (suffix === "亿") number *= 100000000;
    if (
      !Number.isSafeInteger(Math.round(number)) ||
      Math.abs(number - Math.round(number)) > 1e-5 ||
      (key !== "net" && number < 0)
    )
      throw Error("数量应为有效整数");
    return Math.round(number);
  }
  function normalizeTitle(title) {
    return String(title ?? "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  }
  function rowKey(row) {
    return row.kind === "daily"
      ? `daily|${row.date}`
      : `article|${row.date}|${normalizeTitle(row.title)}`;
  }
  function importRows(rows, map, kind, rateUnit) {
    if (
      map.date === undefined ||
      (kind === "article" && map.title === undefined)
    )
      throw Error(
        "请匹配日期" + (kind === "article" ? "、文章标题" : "") + "列",
      );
    if (!metrics.some((k) => map[k] !== undefined))
      throw Error("至少匹配一列运营指标");
    const records = [],
      issues = [],
      seen = new Set();
    let issueCount = 0;
    function issue(index, message) {
      issueCount++;
      if (issues.length < 12) issues.push(`第 ${index + 1} 条数据：${message}`);
    }
    rows.forEach((cells, index) => {
      if (!cells.some((v) => String(v ?? "").trim() !== "")) return;
      const read = (key) => (map[key] === undefined ? null : cells[map[key]]);
      const date = parseDate(read("date"));
      if (!date) {
        issue(index, "日期缺失或格式无法识别");
        return;
      }
      const title = String(read("title") ?? "").trim();
      if (kind === "article" && !normalizeTitle(title)) {
        issue(index, "缺少文章标题");
        return;
      }
      const row = {
        kind,
        date: date.date,
        title: kind === "article" ? title : "",
        time: null,
        category: null,
        categorySource: null,
        values: {},
      };
      if (kind === "article") {
        row.time = parseTime(read("time")) || date.time;
        const provided = String(read("category") ?? "").trim();
        row.category = provided || classify(title);
        row.categorySource = provided ? "provided" : "inferred";
      }
      for (const key of metrics) {
        try {
          const n = parseMetric(read(key), key, rateUnit);
          if (n !== null) row.values[key] = n;
        } catch (err) {
          issue(index, labels[key] + " " + err.message);
        }
      }
      if (!Object.keys(row.values).length) {
        issue(index, "没有可用指标");
        return;
      }
      const key = rowKey(row);
      if (seen.has(key)) {
        issue(index, "同表重复日期/标题，须检查是否为不同统计口径");
        return;
      }
      seen.add(key);
      records.push(row);
    });
    return { records, issues, issueCount };
  }
  function mergeRows(existing, incoming) {
    const rows = new Map(existing.map((r) => [rowKey(r), r]));
    let added = 0,
      updated = 0,
      unchanged = 0;
    for (const row of incoming) {
      const key = rowKey(row);
      const old = rows.get(key);
      if (!old) {
        rows.set(key, row);
        added++;
        continue;
      }
      const next = {
        ...old,
        ...row,
        time: row.time || old.time,
        category:
          row.categorySource === "inferred" && old.categorySource === "provided"
            ? old.category
            : row.category || old.category,
        categorySource:
          row.categorySource === "inferred" && old.categorySource === "provided"
            ? "provided"
            : row.categorySource || old.categorySource,
        values: { ...old.values, ...row.values },
      };
      if (JSON.stringify(old) === JSON.stringify(next)) unchanged++;
      else {
        rows.set(key, next);
        updated++;
      }
    }
    return { records: [...rows.values()], added, updated, unchanged };
  }
  function value(row, key) {
    const v = row.values;
    if (
      key === "net" &&
      v.net === undefined &&
      v.follows !== undefined &&
      v.unfollows !== undefined
    )
      return v.follows - v.unfollows;
    if (key === "efficiency") {
      const net = value(row, "net");
      return net !== null && v.readers > 0 ? (100 * net) / v.readers : null;
    }
    return typeof v[key] === "number" && Number.isFinite(v[key])
      ? v[key]
      : null;
  }
  function aggregate(rows, key, mean = false) {
    const known = rows.map((r) => value(r, key)).filter((n) => n !== null);
    return {
      value: known.length
        ? known.reduce((a, b) => a + b, 0) / (mean ? known.length : 1)
        : null,
      known: known.length,
      total: rows.length,
    };
  }
  function periodRows(rows, start, end, kind) {
    return rows.filter(
      (r) => r.kind === kind && r.date >= start && r.date <= end,
    );
  }
  function ranked(rows, key) {
    return rows
      .filter((r) => value(r, key) !== null)
      .slice()
      .sort(
        (a, b) => value(b, key) - value(a, key) || b.date.localeCompare(a.date),
      );
  }
  function readingKey(rows) {
    return rows.some((r) => value(r, "reads") !== null) ? "reads" : "readers";
  }
  function groupStats(rows, keyOf, readKey) {
    const groups = new Map();
    rows.forEach((row) => {
      const key = keyOf(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    });
    return [...groups]
      .map(([name, items]) => ({
        name,
        count: items.length,
        reading: aggregate(items, readKey, true),
        completion: aggregate(items, "completion", true),
        efficiency: aggregate(items, "efficiency", true),
      }))
      .sort(
        (a, b) =>
          (b.reading.value ?? -Infinity) - (a.reading.value ?? -Infinity),
      );
  }
  function timeGroup(row) {
    if (!row.time) return "未提供时刻";
    const hour = +row.time.slice(0, 2);
    return hour < 6
      ? "00–06时"
      : hour < 10
        ? "06–10时"
        : hour < 14
          ? "10–14时"
          : hour < 18
            ? "14–18时"
            : hour < 22
              ? "18–22时"
              : "22–24时";
  }
  function comparison(rows, readKey) {
    const ordered = ranked(rows, readKey);
    if (ordered.length < 4) return null;
    const count = Math.max(1, Math.floor(ordered.length / 4));
    return {
      high: groupStats(
        ordered.slice(0, count),
        () => "高流量前25%",
        readKey,
      )[0],
      low: groupStats(ordered.slice(-count), () => "低流量后25%", readKey)[0],
    };
  }
  function similarity(a, b) {
    a = normalizeTitle(a);
    b = normalizeTitle(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (Math.min(a.length, b.length) >= 8 && (a.includes(b) || b.includes(a)))
      return Math.min(a.length, b.length) / Math.max(a.length, b.length);
    const grams = (s) =>
      new Set(
        Array.from({ length: Math.max(0, s.length - 1) }, (_, i) =>
          s.slice(i, i + 2),
        ),
      );
    const x = grams(a),
      y = grams(b);
    const common = [...x].filter((g) => y.has(g)).length;
    return common / (x.size + y.size - common || 1);
  }
  function validRules(rules) {
    return (
      ["relevance", "history", "freshness", "source"].every(
        (k) => Number.isFinite(rules[k]) && rules[k] >= 0 && rules[k] <= 100,
      ) &&
      ["relevance", "history", "freshness", "source"].reduce(
        (sum, k) => sum + rules[k],
        0,
      ) === 100 &&
      Number.isFinite(rules.similarity) &&
      rules.similarity >= 0.1 &&
      rules.similarity <= 1
    );
  }
  function scoreTopics(candidates, records, selected, rules, now = Date.now()) {
    if (!validRules(rules))
      throw Error("评分权重总和须为100，去重阈值须在0.1–1之间");
    const day = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Shanghai",
    }).format(new Date(now));
    const historical = periodRows(
      records,
      shiftMonths(day, -5),
      day,
      "article",
    );
    const key = readingKey(historical);
    const groups = groupStats(
      historical,
      (r) => {
        const inferred = classify(r.category || "");
        return inferred === "其他" ? classify(r.title) : inferred;
      },
      key,
    );
    const best = Math.max(
      0,
      ...groups
        .filter((g) => g.reading.known >= 2)
        .map((g) => g.reading.value ?? 0),
    );
    const recent = periodRows(
      records,
      shiftDays(day, -13),
      day,
      "article",
    ).concat(
      selected.filter((s) => s.date >= shiftDays(day, -13) && s.date <= day),
    );
    const scored = [];
    let duplicates = 0;
    candidates.forEach((item) => {
      if (
        !item.title ||
        recent.some((r) => similarity(r.title, item.title) >= rules.similarity)
      ) {
        duplicates++;
        return;
      }
      const category = classify(item.title);
      const group = groups.find((g) => g.name === category);
      const age = (now - item.timestamp) / 3600000;
      const source = Boolean(item.url && /^https?:\/\//i.test(item.url));
      const parts = {
        relevance: priority.has(category)
          ? rules.relevance
          : category === "其他"
            ? 0
            : rules.relevance * 0.55,
        history:
          group && group.reading.known >= 2 && best > 0
            ? rules.history * Math.min(1, group.reading.value / best)
            : null,
        freshness:
          Number.isFinite(age) && age >= -0.1 && age <= 24
            ? rules.freshness * Math.max(0, 1 - age / 24)
            : null,
        source: source ? rules.source : null,
      };
      const score = Math.round(
        Object.values(parts).reduce((sum, n) => sum + (n ?? 0), 0),
      );
      scored.push({
        ...item,
        category,
        score,
        parts,
        historyCount: group?.reading.known || 0,
      });
    });
    scored.sort(
      (a, b) =>
        b.score - a.score ||
        Number(priority.has(b.category)) - Number(priority.has(a.category)),
    );
    const unique = [];
    scored.forEach((item) => {
      if (
        unique.some((r) => similarity(r.title, item.title) >= rules.similarity)
      )
        duplicates++;
      else unique.push(item);
    });
    return {
      items: unique,
      duplicates,
      historyCount: historical.length,
      historyStart: shiftMonths(day, -5),
      readKey: key,
    };
  }
  return {
    fields,
    labels,
    metrics,
    rates,
    defaultRules,
    priority,
    classify,
    mappingFor,
    detectHeader,
    today,
    shiftDays,
    shiftMonths,
    parseDate,
    parseTime,
    parseMetric,
    importRows,
    mergeRows,
    value,
    aggregate,
    periodRows,
    ranked,
    readingKey,
    groupStats,
    timeGroup,
    comparison,
    similarity,
    validRules,
    scoreTopics,
  };
});
