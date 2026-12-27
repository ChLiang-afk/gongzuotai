# 创作工作台

[创作工作台](https://jjhbsai.com/gongzuotai/)提供本地创作工具、自动更新的热点数据和公众号草稿导入。浏览与本地创作工具直接可用，公众号导入使用独立的工作台密码。

## 核心能力

- **找灵感**：热点广场、选题灵感库（今日推荐、按类浏览、随机抽取）、低粉爆文与爆图。
- **榜单时效**：榜单保留来源更新时间，页面顶部标注采集检查时间。旧快照最长保留 24 小时，虎扑与快手已停用。金融来源按更新时间排列，重复标题合并。
- **运营**：公众号运营中心（Excel/CSV 数据导入、数据总览、爆款分析、智能选题、创作规范版本管理），以及标题工坊、图卡制作。
- **低粉爆文 & 爆图**（[lowfan.js](lowfan.js)）：基于账号近 90 天常态阅读基线（`max(中位数, 均值 × 35%)`）筛选突破文章与封面，支持参数微调、多维排序、基线明细与一键带入运营中心。
- **本地草稿与收藏**：通过「我的」集中查看，数据保存在当前浏览器的 `localStorage`。
- **公众号草稿箱**：「排版」在工作台内打开图文 ZIP 导入，可选择公众号，预览文章信息及封面，再存入草稿箱。下方提供传统排版入口，也可直接使用[独立导入页](https://jjhbsai.com/gongzuotai/wechat-import.html)。
- **自动更新脚本**：
  - [fetch_hot.py](scripts/fetch_hot.py) & [.github/workflows/hot-refresh.yml](.github/workflows/hot-refresh.yml)：定时刷新 `index.html` 热点广场数据。
  - [collect.py](collector/collect.py)：抓取文章快照至 `lowfan.json` 并计算基线。
  - [hot_queue.py](automation/hot_queue.py)：交叉匹配热点与文章生成 `editorial_queue.json`。

运营中心的导入口径、评分规则及隔离预览方法见[运营中心审核说明](operations/README.md)。

## 连接公众号草稿箱

1. 在公众号后台确认账号有「新增草稿」接口权限，取得 AppID 和 AppSecret。把它们填入服务器 `/etc/gongzuotai-wechat.env`；参考 [环境变量示例](server/wechat.env.example)。密钥只放服务器，不要提交到 Git 或输入公开网页。不要为了本工具随意重置已被其他业务使用的 AppSecret。
2. 在服务器工作台目录执行 `set -a; . /etc/gongzuotai-wechat.env; set +a` 加载环境变量，再运行 `python3 server/wechat_cover.py list` 查看已有永久图片素材 ID，或运行 `python3 server/wechat_cover.py upload /path/to/cover.png` 上传一张封面图。把选定的 ID 填入环境文件的 `WECHAT_THUMB_MEDIA_ID`。
3. 把 [systemd 服务](server/gongzuotai-wechat.service) 安装到服务器，启动并设为开机启动。把 [Nginx 反向代理片段](server/nginx-wechat-location.conf.example) 加到 `jjhbsai.com` 的 HTTPS 站点配置并重载 Nginx。服务只监听 `127.0.0.1:18801`。上述服务器部署已完成，只需填入凭据和封面 ID 后重启 `gongzuotai-wechat.service`。
4. 打开「排版」，用工作台密码登录。选择公众号，上传图文 ZIP，检查后点「存入公众号草稿箱」。额外公众号可在各自入口中配置。ZIP 文件结构见 [V2.2 图文包规范](wechat-import-guide-v22.md)。

公众号 API IP 白名单使用工作台服务器的公网出口 IP。ZIP 可提供文章专属封面，未提供时使用对应公众号的预设封面。导入只创建草稿。
