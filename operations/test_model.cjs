const assert = require("node:assert/strict");
const M = require("./model.js");
const headers = [
  "发布时间",
  "文章标题",
  "阅读人数",
  "阅读量",
  "推荐流量",
  "完读率",
  "分享",
  "收藏",
  "新增关注",
  "取消关注",
];
const mapping = M.mappingFor(headers);
assert.equal(mapping.readers, 2);
assert.equal(mapping.reads, 3);
assert.equal(M.detectHeader([["公众号报表"], headers]).index, 1);
const rows = [
  ["2026-12-20 08:30", "征信查询记录如何看", 100, 120, 20, "50%", 0, 2, 8, 2],
  ["2026-12-21 16:00", "银行贷款审批怎么做", 50, 55, 0, "30%", 1, "", 1, 2],
  ["2026-12-18", "征信报告中的借款记录", 200, 210, "", "60%", 5, 8, 10, 0],
  ["2026-12-15", "不良贷款与逾期", 20, 30, "", "--", 0, 0, 0, 0],
  ["2026-12-20 08:30", "征信查询记录如何看", 999, 999, 999, "90%", 1, 1, 1, 1],
  ["合计", "", 370, 415, 20, "45%", 6, 10, 19, 4],
];
const result = M.importRows(rows, mapping, "article", "fraction");
assert.equal(result.records.length, 4);
assert.equal(result.issueCount, 2);
assert.equal(M.aggregate(result.records, "readers").value, 370);
assert.deepEqual(M.aggregate(result.records, "recommend"), {
  value: 20,
  known: 2,
  total: 4,
});
assert.equal(M.aggregate(result.records, "shares").value, 6);
assert.equal(M.value(result.records[0], "net"), 6);
assert.equal(M.value(result.records[1], "efficiency"), -2);
assert.equal(M.value(result.records[3], "completion"), null);
assert.equal(M.timeGroup(result.records[2]), "未提供时刻");
assert.equal(M.ranked(result.records, "reads")[0].title, rows[2][1]);
assert.equal(M.ranked(result.records, "completion").length, 3);
assert.ok(M.comparison(result.records, "reads"));
assert.equal(
  M.periodRows(result.records, "2026-12-19", "2026-12-21", "article").length,
  2,
);
assert.equal(M.mergeRows(result.records, result.records).unchanged, 4);
const updated = { ...result.records[0], values: { readers: 150 } };
const merged = M.mergeRows(result.records, [updated]);
assert.equal(merged.updated, 1);
assert.equal(merged.records[0].values.readers, 150);
assert.equal(merged.records[0].values.completion, 0.5);
assert.equal(M.parseMetric("0", "reads", "fraction"), 0);
assert.equal(M.parseMetric("35", "completion", "percent"), 0.35);
assert.throws(() => M.parseMetric("35", "completion", "fraction"));
assert.throws(() => M.parseMetric("35%", "recommend", "fraction"));
assert.equal(M.parseMetric("-3", "net", "fraction"), -3);
assert.equal(M.parseDate("2026年12月22日").date, "2026-12-22");
assert.equal(M.parseDate("2026-02-30"), null);
assert.equal(M.shiftMonths("2026-07-31", -5), "2026-02-28");
assert.equal(M.parseDate("2026-12-22").time, null);
assert.equal(M.similarity("征信查询记录如何看", "征信查询记录如何看？"), 1);
const now = Date.parse("2026-12-22T12:00:00+08:00");
const scored = M.scoreTopics(
  [
    { title: rows[0][1], timestamp: now, url: "https://example.com/a" },
    {
      title: "征信异议申请有哪些步骤",
      timestamp: now,
      url: "https://example.com/b",
    },
    {
      title: "征信异议申请有哪些步骤？",
      timestamp: now,
      url: "https://example.com/c",
    },
    { title: "银行审批流程", timestamp: now, url: "" },
  ],
  result.records,
  [],
  M.defaultRules,
  now,
);
assert.equal(scored.items.length, 2);
assert.equal(scored.duplicates, 2);
assert.equal(scored.items[0].category, "征信");
assert.ok(scored.items[0].parts.history > 0);
assert.equal(scored.items[1].parts.history, null);
assert.equal(scored.items[1].parts.source, null);
const noHistory = M.scoreTopics(
  [{ title: "征信异议如何申请", timestamp: now, url: "https://example.com/b" }],
  [],
  [],
  M.defaultRules,
  now,
);
assert.equal(noHistory.items[0].parts.history, null);
assert.equal(noHistory.items[0].score, 75);
assert.equal(M.validRules({ ...M.defaultRules, history: 30 }), false);
console.log(
  "PASS: import mapping, missing vs zero, counts, rates, date filters, duplicates, rankings, cohort/time, history scoring, 14-day dedup",
);
