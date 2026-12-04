(function (global) {
  'use strict';

  var DEFAULT_PARAMS = {
    minReads: 10000,
    maxBaseline: 5000,
    minSurge: 5.0,
    meanAlpha: 0.35,
    engageWeight: 0.35
  };

  function computeMedian(values) {
    if (!values || !values.length) return 0;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function computeMean(values) {
    if (!values || !values.length) return 0;
    var sum = values.reduce(function (acc, v) { return acc + Number(v || 0); }, 0);
    return sum / values.length;
  }

  /**
   * 90天滚动基线：max(中位数, 均值 * meanAlpha)
   */
  function computeBaseline(history90d, meanAlpha) {
    var alpha = typeof meanAlpha === 'number' ? meanAlpha : DEFAULT_PARAMS.meanAlpha;
    var clean = (history90d || []).map(function (n) { return Math.max(0, Number(n) || 0); });
    if (!clean.length) {
      return { median: 500, mean: 500, weightedMean: 500 * alpha, baseline: 500 };
    }
    var median = computeMedian(clean);
    var mean = computeMean(clean);
    var weightedMean = mean * alpha;
    var baseline = Math.max(1, Math.round(Math.max(median, weightedMean)));
    return {
      median: Math.round(median),
      mean: Math.round(mean),
      weightedMean: Math.round(weightedMean),
      baseline: baseline
    };
  }

  function evaluateArticle(article, params, referenceTimeMs) {
    var cfg = Object.assign({}, DEFAULT_PARAMS, params || {});
    var stats = computeBaseline(article.history90d, cfg.meanAlpha);
    var reads = Math.max(0, Number(article.reads) || 0);
    var likes = Math.max(0, Number(article.likes) || 0);
    var comments = Math.max(0, Number(article.comments) || 0);

    var surgeRatio = Number((reads / stats.baseline).toFixed(1));
    var engageRate = reads > 0 ? Number((((likes + comments * 2) / reads) * 100).toFixed(2)) : 0;

    var pubMs = new Date(article.publishedAt).getTime();
    var refMs = referenceTimeMs || Date.now();
    var ageHours = Math.max(1, (refMs - pubMs) / 3600000);
    var freshnessFactor = 1 / Math.pow(1 + ageHours / 36, 0.35);

    var baseSurgeScore = Math.log2(1 + surgeRatio) * 18 + Math.log10(1 + reads) * 8;
    var engageScore = engageRate * 14 * cfg.engageWeight;
    var hotScore = Number(((baseSurgeScore + engageScore) * freshnessFactor).toFixed(1));

    var qualified = reads >= cfg.minReads &&
      stats.baseline <= cfg.maxBaseline &&
      surgeRatio >= cfg.minSurge;

    return Object.assign({}, article, {
      median90d: stats.median,
      mean90d: stats.mean,
      weightedMean90d: stats.weightedMean,
      baseline: stats.baseline,
      surgeRatio: surgeRatio,
      engageRate: engageRate,
      hotScore: hotScore,
      qualified: qualified
    });
  }

  function matchBaselineBucket(baseline, bucket) {
    if (!bucket || bucket === 'all') return true;
    if (bucket === 'lt100') return baseline < 100;
    if (bucket === '100-500') return baseline >= 100 && baseline <= 500;
    if (bucket === '500-1000') return baseline > 500 && baseline <= 1000;
    if (bucket === '1000-3000') return baseline > 1000 && baseline <= 3000;
    if (bucket === 'gt3000') return baseline > 3000;
    return true;
  }

  function matchTimeWindow(publishedAt, windowKey, customStart, customEnd, refMs) {
    if (!windowKey || windowKey === 'all') return true;
    var pubMs = new Date(publishedAt).getTime();
    if (windowKey === 'custom') {
      var afterStart = !customStart || pubMs >= new Date(customStart + 'T00:00:00').getTime();
      var beforeEnd = !customEnd || pubMs <= new Date(customEnd + 'T23:59:59').getTime();
      return afterStart && beforeEnd;
    }
    var hoursMap = { '3h': 3, '12h': 12, '1d': 24, '2d': 48, '3d': 72, '7d': 168 };
    var limitHours = hoursMap[windowKey];
    if (!limitHours) return true;
    return (refMs - pubMs) <= limitHours * 3600000;
  }

  function rankAndFilterArticles(articles, filters, params, refMs) {
    var f = filters || {};
    var nowMs = refMs || Date.now();
    var kw = (f.keyword || '').trim().toLowerCase();
    var excludes = (f.excludeWords || '').split(/[,，\s]+/).map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);

    var evaluated = (articles || []).map(function (art) {
      return evaluateArticle(art, params, nowMs);
    });

    var filtered = evaluated.filter(function (item) {
      if (!item.qualified) return false;
      if (f.snapshotDate && f.snapshotDate !== 'all' && item.snapshotDate !== f.snapshotDate) return false;
      if (f.domain && f.domain !== '全部' && item.domain !== f.domain) return false;
      if (!matchBaselineBucket(item.baseline, f.baselineBucket)) return false;
      if (!matchTimeWindow(item.publishedAt, f.timeWindow, f.customStart, f.customEnd, nowMs)) return false;
      if (f.originalOnly && !item.isOriginal) return false;
      if (f.highEngage && item.engageRate < 3) return false;
      if (kw && item.title.toLowerCase().indexOf(kw) === -1 && item.account.toLowerCase().indexOf(kw) === -1) return false;
      if (excludes.some(function (ex) { return item.title.toLowerCase().indexOf(ex) !== -1; })) return false;
      return true;
    });

    var sortKey = f.sortBy || 'hotScore';
    filtered.sort(function (a, b) {
      if (sortKey === 'publishedAt') return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
      return (b[sortKey] || 0) - (a[sortKey] || 0);
    });

    return filtered;
  }

  global.FlowEngine = {
    DEFAULT_PARAMS: DEFAULT_PARAMS,
    computeBaseline: computeBaseline,
    evaluateArticle: evaluateArticle,
    rankAndFilterArticles: rankAndFilterArticles
  };
})(window);
