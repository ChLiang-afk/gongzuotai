(function (global) {
  'use strict';

  var AGENTS = {
    locator: {
      name: '起号定位顾问',
      cost: 0,
      desc: '聚焦垂直赛道选择、账号差异化定位、冷启动测试节奏与平台合规边界。',
      welcome: '你好，我是起号定位顾问。告诉我你想切入的赛道、自身经验或遇到的限流困惑，我帮你规划冷启动方案。'
    },
    titleLab: {
      name: '标题诊断实验室',
      cost: 0,
      desc: '从受众明确度、反常识张力、数字具象化与违规敏感词风险四个维度评估并改写标题。',
      welcome: '请把你拟好的标题发给我（或从爆款雷达点「拆解」带入），我将给出诊断分与 3 个改写方案。'
    },
    breakdown: {
      name: '爆款结构拆解',
      desc: '将高爆发内容拆解为「开头钩子 → 情绪转折 → 论据骨架 → 结尾互动设计」，提炼可复用模板。',
      welcome: '把爆款标题或文章摘要贴给我，我为你拆解它的传播公式与结构骨架。'
    },
    rewriter: {
      name: '灵感二创改写',
      desc: '若已登录线上 writer_api 后端则调用真实大模型生成；离线时自动输出结构化大纲与【待核实】标注。',
      welcome: '告诉我选题、目标读者和切入角度，我将输出去套话的原创大纲或完整初稿，并标出需要核实的数据点。'
    }
  };

  var TYPESET_THEMES = {
    cobalt: { label: '钴蓝科技', primary: '#1d4ed8', quoteBg: '#eff6ff', text: '#1e293b', border: '#2563eb' },
    ink: { label: '商务墨', primary: '#0f172a', quoteBg: '#f1f5f9', text: '#1e293b', border: '#334155' },
    fresh: { label: '清新绿', primary: '#047857', quoteBg: '#ecfdf5', text: '#142921', border: '#059669' },
    warm: { label: '暖阳橙', primary: '#b45309', quoteBg: '#fffbeb', text: '#292018', border: '#d97706' },
    minimal: { label: '极简素', primary: '#334155', quoteBg: '#f8fafc', text: '#334155', border: '#cbd5e1' }
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * 生成带内联样式的公众号富文本 HTML（直接粘贴进微信公众号编辑器保留格式）
   */
  function renderWechatTypeset(title, markdownBody, themeKey) {
    var t = TYPESET_THEMES[themeKey] || TYPESET_THEMES.cobalt;
    var parts = [];
    if ((title || '').trim()) {
      parts.push(
        '<h1 style="margin:0 0 18px;padding-bottom:10px;border-bottom:2px solid ' + t.border +
        ';font-size:21px;line-height:1.45;color:' + t.primary + ';font-weight:700;">' + esc(title.trim()) + '</h1>'
      );
    }

    var lines = String(markdownBody || '').split('\n');
    var inList = false;
    lines.forEach(function (raw) {
      var line = raw.trim();
      var formatted = esc(line)
        .replace(/\*\*(.+?)\*\*/g, '<strong style="color:' + t.primary + ';">$1</strong>')
        .replace(/`([^`]+)`/g, '<code style="background:' + t.quoteBg + ';padding:2px 5px;border-radius:3px;font-size:14px;">$1</code>');

      if (line.indexOf('- ') === 0 || line.indexOf('• ') === 0) {
        if (!inList) {
          parts.push('<ul style="margin:10px 0 14px;padding-left:22px;color:' + t.text + ';line-height:1.85;">');
          inList = true;
        }
        parts.push('<li style="margin-bottom:6px;">' + formatted.slice(2) + '</li>');
        return;
      }
      if (inList) {
        parts.push('</ul>');
        inList = false;
      }

      if (!line) return;
      if (line.indexOf('### ') === 0 || line.indexOf('## ') === 0 || line.indexOf('# ') === 0) {
        var headingText = formatted.replace(/^#{1,3}\s*/, '');
        parts.push(
          '<h2 style="margin:22px 0 10px;padding-left:10px;border-left:4px solid ' + t.border +
          ';font-size:17px;line-height:1.5;color:' + t.primary + ';font-weight:700;">' + headingText + '</h2>'
        );
      } else if (line.indexOf('> ') === 0) {
        parts.push(
          '<blockquote style="margin:14px 0;padding:12px 14px;background:' + t.quoteBg +
          ';border-left:3px solid ' + t.border + ';color:' + t.text + ';font-size:15px;line-height:1.8;">' + formatted.slice(5) + '</blockquote>'
        );
      } else {
        parts.push('<p style="margin:0 0 14px;font-size:15.5px;line-height:1.88;color:' + t.text + ';">' + formatted + '</p>');
      }
    });
    if (inList) parts.push('</ul>');

    return '<section style="font-family:-apple-system,BlinkMacSystemFont,\'PingFang SC\',\'Microsoft YaHei\',sans-serif;max-width:677px;margin:0 auto;">' +
      (parts.length ? parts.join('') : '<p style="color:#94a3b8;">暂无正文内容，请在左侧 Markdown 编辑区输入。</p>') +
      '</section>';
  }

  function scoreTitle(title) {
    var t = (title || '').trim();
    if (!t) return null;
    var checks = [
      { label: '长度适中 (14~36字)', pass: t.length >= 14 && t.length <= 36, pts: 25 },
      { label: '包含具体数字/周期', pass: /\d+/.test(t), pts: 25 },
      { label: '存在反差或痛点钩子', pass: /不是|而是|别再|为什么|真相|差距|避坑|反直觉|其实/.test(t), pts: 25 },
      { label: '人群或场景明确', pass: /普通人|家庭|打工人|新手|老板|孩子|父母|女性|30岁|35岁|小店|团队|借款人/.test(t), pts: 25 }
    ];
    var total = checks.reduce(function (sum, c) { return sum + (c.pass ? c.pts : 8); }, 0);
    return { score: Math.min(100, total), checks: checks };
  }

  function runAgentLocal(agentKey, userInput, contextArticle) {
    var text = (userInput || '').trim();
    var agent = AGENTS[agentKey] || AGENTS.locator;

    if (agentKey === 'titleLab') {
      var diag = scoreTitle(text);
      var baseScore = diag ? diag.score : 60;
      return {
        cost: agent.cost,
        reply: '【标题诊断得分：' + baseScore + '/100】\n\n' +
          '原标题：「' + text + '」\n\n' +
          '优化建议：\n' +
          '1. 悬念对照版：为什么大多数人努力错了方向？看懂「' + text.slice(0, 14) + '」背后的真实差距\n' +
          '2. 实操数字版：实测 30 天：把「' + text.slice(0, 14) + '」拆成 3 个动作后的真实变化\n' +
          '3. 人群痛点版：普通人最容易忽略的一点：做好「' + text.slice(0, 14) + '」，能少走一半弯路'
      };
    }

    if (agentKey === 'breakdown') {
      var refInfo = contextArticle
        ? '\n（已关联雷达数据：基线 ' + contextArticle.baseline + ' → 阅读 ' + contextArticle.reads.toLocaleString('zh-CN') + '，爆发 ' + contextArticle.surgeRatio + '×）'
        : '';
      return {
        cost: agent.cost,
        reply: '【爆款结构拆解报告】' + refInfo + '\n\n' +
          '一、标题钩子机制：用“具体受众/场景 + 认知反差”制造信息缺口，触发点击欲。\n' +
          '二、开篇前 150 字：不讲宏观道理，直接抛一个身边真实困境或对比账本。\n' +
          '三、中段论证骨架：3 段递进结构（误区拆穿 → 底层原因 → 低门槛可执行动作）。\n' +
          '四、评论区助推设计：结尾留“对号入座型提问”，引导用户分享个人经历拉高互动率。'
      };
    }

    if (agentKey === 'rewriter') {
      return {
        cost: agent.cost,
        reply: '# 别再盲从传统做法：围绕「' + text.slice(0, 18) + '」的 3 个真实判断标准\n\n' +
          '很多人以为问题出在不够努力，但把最近半年的记录摊开看，真正拉开差距的往往是最初那步选择。\n\n' +
          '## 常见误区与事实边界\n- 盲目听信二手传言，忽略适用条件（【待核实：请补充官方原始条文或最新数据口径】）\n' +
          '- 只看表面数字，没有核算隐性时间与资金成本\n\n' +
          '## 可立即落地的 3 步排查清单\n- 第一步：先核实基础条件与有效期\n- 第二步：对比至少两个可替代方案\n- 第三步：用最小成本先做单次验证'
      };
    }

    return {
      cost: agent.cost,
      reply: '【起号定位顾问建议】\n\n针对你提到的「' + text + '」：\n' +
        '1. 冷启动前 14 天建议聚焦 1 个细分人群切口，不要每天换领域，让推荐系统快速识别账号标签。\n' +
        '2. 选题配比建议采用 4:4:2（40% 高共鸣痛点 + 40% 实操清单 + 20% 行业热点借势）。\n' +
        '3. 合规边界：涉及政策、健康、财务数据时务必注明来源或边界条件，避免绝对化承诺。'
    };
  }

  function detectWriterApi(callback) {
    if (window.location.protocol === 'file:') {
      callback({ available: false, reason: 'file_protocol' });
      return;
    }
    var candidates = ['/gongzuotai/api/status', '/status'];
    function tryNext(idx) {
      if (idx >= candidates.length) {
        callback({ available: false, reason: 'not_found' });
        return;
      }
      var endpoint = candidates[idx];
      fetch(endpoint, { credentials: 'same-origin', cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw new Error('status_' + r.status);
          return r.json();
        })
        .then(function (json) {
          callback({
            available: Boolean(json && json.configured && json.authorized),
            configured: Boolean(json && json.configured),
            authorized: Boolean(json && json.authorized),
            generateUrl: endpoint.replace(/\/status$/, '/generate')
          });
        })
        .catch(function () { tryNext(idx + 1); });
    }
    tryNext(0);
  }

  global.FlowStudio = {
    AGENTS: AGENTS,
    TYPESET_THEMES: TYPESET_THEMES,
    renderWechatTypeset: renderWechatTypeset,
    scoreTitle: scoreTitle,
    runAgent: runAgentLocal,
    detectWriterApi: detectWriterApi
  };
})(window);
