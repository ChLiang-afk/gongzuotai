# 创作工作台

纯本地规则 + 自动化数据采集的纯静态工作台（https://jjhbsai.com/gongzuotai/），无会员、无登录墙、不接入大模型 API。

## 核心能力

- **全开放免费使用**：首页、热点广场、选题灵感库、低粉爆文 & 爆图、公众号写作台、爆文转贴图、贴图号、爆款贴图复刻、公众号排版、标题工坊、本地草稿箱全部直接可用。
- **低粉爆文 & 爆图**（[lowfan.js](lowfan.js)）：基于账号近 90 天常态阅读基线（`max(中位数, 均值 × 35%)`）筛选突破文章与封面，支持参数微调、多维排序、基线明细与一键带入写作台。
- **草稿箱 & 收藏自动持久化**：草稿和收藏热点自动保存在浏览器 `localStorage`，不丢失。
- **公众号草稿箱**：管理员可从写作台或排版页把文章送入公众号草稿箱。浏览器不保存微信密钥；服务端通过现有站点管理员登录态验证请求。此功能需按下方配置服务端后启用。
- **自动更新脚本**：
  - [fetch_hot.py](scripts/fetch_hot.py) & [.github/workflows/hot-refresh.yml](.github/workflows/hot-refresh.yml)：定时刷新 `index.html` 热点广场数据。
  - [collect.py](collector/collect.py)：抓取文章快照至 `lowfan.json` 并计算基线。
  - [hot_queue.py](automation/hot_queue.py)：交叉匹配热点与文章生成 `editorial_queue.json`。

## 连接公众号草稿箱

1. 在公众号后台确认账号有「新增草稿」接口权限，取得 AppID 和 AppSecret。把它们填入服务器 `/etc/gongzuotai-wechat.env`；参考 [环境变量示例](server/wechat.env.example)。密钥只放服务器，不要提交到 Git 或输入公开网页。不要为了本工具随意重置已被其他业务使用的 AppSecret。
2. 在服务器工作台目录执行 `set -a; . /etc/gongzuotai-wechat.env; set +a` 加载环境变量，再运行 `python3 server/wechat_cover.py list` 查看已有永久图片素材 ID，或运行 `python3 server/wechat_cover.py upload /path/to/cover.png` 上传一张封面图。把选定的 ID 填入环境文件的 `WECHAT_THUMB_MEDIA_ID`。
3. 把 [systemd 服务](server/gongzuotai-wechat.service) 安装到服务器，启动并设为开机启动。把 [Nginx 反向代理片段](server/nginx-wechat-location.conf.example) 加到 `jjhbsai.com` 的 HTTPS 站点配置并重载 Nginx。服务只监听 `127.0.0.1:18801`。上述服务器部署已完成，只需填入凭据和封面 ID 后重启 `gongzuotai-wechat.service`。
4. 在同一浏览器先登录站点管理后台，再打开工作台。写作台填好标题和正文后点「存到公众号草稿箱」，或在排版页选择版式后点同名按钮。成功后去公众号后台草稿箱检查；此操作不会发表文章。

接口会复用 `geoflow-session` 管理员登录态；未登录、未配置、微信接口拒绝时都会明确提示。若管理员后台不在默认的本机 `18080` 端口，用 `WECHAT_AUTH_URL` 配置实际校验地址。配置公众号 API IP 白名单时，填写本站服务器的公网出口 IP。当前封面使用固定的永久素材 ID；不同封面可在公众号后台修改草稿。
