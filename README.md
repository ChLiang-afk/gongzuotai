# 知流创研台 · FlowCraft Studio（升级版工作台）

面向内容创作者与垂类运营的模块化工作台（存放于 `D:\projects\workbench`），兼容 `ChLiang-afk/gongzuotai` 的 GitHub Actions 自动刷新与服务器整点部署架构，同时支持直接双击 `index.html` 离线运行。

## 核心架构升级点

1. **前后端彻底解耦**：告别 234KB 单体 `index.html`，拆分视图、样式、算法引擎与数据快照（`data/hot.json`、`data/lowfan.json`、`data/editorial_queue.json`）。
2. **真实 90 天基线爆发引擎**：[engine.js](js/engine.js) 与 [collect.py](collector/collect.py) 均内置 `max(中位数, 均值 × α)` 基线计算、三重入榜过滤与时间衰减综合爆文分排序，并支持前端滑块实时调优与 JSON 导入重算。
3. **修复旧版隐患**：
   - [fetch_hot.py](scripts/fetch_hot.py) 直接读写纯 JSON `data/hot.json`，移除对 `node` 子进程的依赖与已失效接口。
   - [hot_queue.py](automation/hot_queue.py) 直接读取 `data/hot.json` 与 `data/lowfan.json` 交叉生成待核实选题队列，彻底修复原正则表达式不匹配 JSON 键名的问题。
   - [studio.js](js/studio.js) 自动探测线上 [writer_api.py](server/writer_api.py)（`/status` 与 `/generate`），离线时优雅降级为本地多专家助手。
4. **公众号排版与多版本草稿箱**：支持 5 套内联样式排版主题与富文本一键复制粘贴进公众号编辑器，并保留最近 20 个本地历史快照。

## 目录结构

- `index.html`、`css/styles.css`、`js/*.js`：模块化前端工作台
- `scripts/fetch_hot.py`：热榜抓取与历史回落
- `collector/collect.py`：低粉发现与 90 天基线增量聚合
- `automation/hot_queue.py`：待核实选题队列生成
- `server/writer_api.py`、`server/gongzuotai-writer.service`：服务端大模型代理与 systemd 配置
- `.github/workflows/hot-refresh.yml`：定时刷新并推送 `data/*.json`
