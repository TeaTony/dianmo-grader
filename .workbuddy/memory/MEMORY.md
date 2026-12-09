# 项目长期记忆 · 点墨作文批改平台

## 2026-12-08 交接

- 全部项目对话、当前进度、未闭环事项和 zcode 接手步骤见 `ZCODE_HANDOFF_20261208.md`。
- 小程序详情页批注与 AI 评语已有本地提交 `881c172`，但上传阶段中断；继续前先核对云托管版本与 `uploadInfo`。
- 浏览器自动化优先用 Edge（王老师当日指定）；本项目注意：日常 Chrome 里公众号（苏州新区五中）与小程序是两个账号，同域登录互相挤，动小程序后台前先看用户开着哪些 tab。
- **发布流程固定（2026-12-09 王老师指定）：每次发布只做「提交 git + 发云托管 + 上传小程序」，不生成体验版二维码，不再做公众平台控制台自动化。**

## 代码线

- **称呼约定（2026-12-09 王老师指定）：提到「点墨」默认指 1.0 的最新版**；2.0 平台版必须明说「点墨 2.0 / 平台版」。1.0 最新版指 `/Users/tony/Documents/ChatGPT/点墨1.0` 源码主线（桌面现放的 v1.4.2 打包版不是最新，最新打包是 v1.4.4）。
- **2.0 平台线**：主工作区 `/Users/tony/Documents/ChatGPT/作文批改平台`，分支 `codex/dianmo-platform-completion`。多账户、青笺界面、`platform-server.js` + `platform-db.js` + 教师工作进程 `server.js`。
- **1.0 单机线**：v1.4.2 停在 tag `317dc1f`。批注打印功能在独立 worktree `/Users/tony/Documents/ChatGPT/作文批改平台/01_版本分支/点墨1.0-批注`，分支 `feature/1.0-print-annotations`（v1.5.0）。**改 1.0 不要动主工作区**。
- 启动：1.0 跑 `node server.js`（或双击 `启动.command`）；2.0 跑 `platform-server.js`。

## 1.0 数据结构

- `data/db.json`：`{batches:[{id,title,className,points,essays:[...]}]}`
- essay 关键字段：`id,no,file,mime,status,identity,ai,review,reviewed,annotate`
- `data/students.json`、`data/rosters.json`、`data/settings.json`、`data/printer.json`（v1.5 新增）
- v1.5 批注：`essay.annotate={version,items[],sig,rot,updatedAt}`；items 用 0–1 归一化坐标，`i` 指向 errors 下标

## 批注打印（v1.5）关键约定

- 定位是**独立模型请求**，绝不改评分提示词；评分口径经过多轮实测校准，不能为拿坐标去动。
- 打印坐标 = 单应矩阵（校准四点：扫描归一化坐标 → 纸张毫米）；校准页四点固定 `[[20,20],[190,20],[190,277],[20,277]]`。
- 只支持 A4 单页整页扫描；A3 两页并排答题卡不能回打。
- 重批后 `annotate.sig` 变化 → 旧标记作废，避免红线错位。

## 测试方法

- 真实数据回归必须用**副本**：`cp data/db.json students.json rosters.json settings.json + uploads` 到临时目录，`DIANMO_DATA_DIR` 指过去。
- 浏览器自动化：Playwright 缓存里的 Chromium 加 `--headless=new --no-sandbox --remote-debugging-port=9333`；用 CDP 的 `Page.printToPDF` 验证 A4 分页与毫米坐标。
- 视觉核验：`pypdfium2` 渲染 PDF 为 PNG 后用 ViewImage 看。
