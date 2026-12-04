# 创作工作台

纯本地规则 + 自动化数据采集的纯静态工作台（https://jjhbsai.com/gongzuotai/），无会员、无登录墙、不接入大模型 API。

## 核心能力

- **全开放免费使用**：首页、热点广场、选题灵感库、低粉爆文 & 爆图、公众号写作台、爆文转贴图、贴图号、爆款贴图复刻、公众号排版、标题工坊、本地草稿箱全部直接可用。
- **低粉爆文 & 爆图**（[lowfan.js](lowfan.js)）：基于账号近 90 天常态阅读基线（`max(中位数, 均值 × 35%)`）筛选突破文章与封面，支持参数微调、多维排序、基线明细与一键带入写作台。
- **草稿箱 & 收藏自动持久化**：草稿和收藏热点自动保存在浏览器 `localStorage`，不丢失。
- **自动更新脚本**：
  - [fetch_hot.py](scripts/fetch_hot.py) & [.github/workflows/hot-refresh.yml](.github/workflows/hot-refresh.yml)：定时刷新 `index.html` 热点广场数据。
  - [collect.py](collector/collect.py)：抓取文章快照至 `lowfan.json` 并计算基线。
  - [hot_queue.py](automation/hot_queue.py)：交叉匹配热点与文章生成 `editorial_queue.json`。
