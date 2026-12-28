# 工作台服务器运行手册

站点为 /var/www/tools/gongzuotai。生产版本由维护者显式发布，仓库 main 用于代码备份，不再定时拉取。发布前核对 git status，持有原有同步和选题任务锁及 /var/lib/gongzuotai-feeds/refresh.lock 后使用快进更新。保留运行数据，不要用覆盖式同步或清空目录。浏览器只从同域 hot-feed.json 读取动态榜单，静态页面保留带原始日期的启动快照。

## 调度与状态

- /etc/cron.d/gongzuotai-feeds 每小时 03 和 33 分更新榜单，日报 06:15 开始补采，有当期后跳过。两者共用互斥锁、超时和一次重试。榜单无有效新来源时保留原文件。
- 原有快讯每 10 分钟运行。每小时 10 分执行 hot_queue.py，读取同一榜单，生成信贷索引、报价、归档搜索和选题。选题按北京时间 07、14、20 点分段刷新。
- 每小时 23、53 分检查数据时效。查看 /var/lib/gongzuotai-feeds/health.json 和 /var/log/gongzuotai-feeds.log。异常写本机系统日志，不发送外部消息。日志按 /etc/logrotate.d/gongzuotai-feeds 轮转。
- 手工检查用 bash scripts/feed_job.sh check。补跑将 check 换为 hot 或 daily。运行前确认本机 Python 3、requests、beautifulsoup4 和 Node 20 可用。不要把状态目录、密钥、私有备份放入公开目录。
- 恢复时先停本项目新增的调度，保留归档与本地快照。使用切换前备份核对旧版代码、原定时配置和日志轮转配置，仅恢复本项目对应条目。要回到原外部调度还须恢复仓库中旧版工作流。避免新旧调度同时运行。
