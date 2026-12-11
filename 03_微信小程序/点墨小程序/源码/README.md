# 点墨微信小程序

个人主体、邀请制教师使用的原生微信小程序版本。

当前状态（2026-12-11）：1.0.20（申请开通＋开通管理）已提审（15:53 公众平台提交，常规队列 1–7 天，通过后手动发布）；云托管现役 `dianmo-043`（审核口令已入 env，join 接口实测通过）。

- 小程序 `1.0.20` 已提审（2026-12-11 15:53 公众平台提交，常规队列 1–7 天，通过后在 版本管理→审核版本 手动发布；提审表单：版本描述列点申请开通＋开通管理、测试备注配审核口令供审核员自助开通、隐私指引「采集用户隐私」三项用途＋邮箱联系方式、常规审核未动用加急额度；上传 2026-12-11 13:19，CLI 成功，总包 161.8 KB；首页识别码下线，新增「申请开通」：无口令老师填名字（微信昵称一键填）提交申请，管理员首页「开通管理」点通过即写名单，拒绝可再申请；云托管新增 `/api/access/apply`、`/api/access/applications` 列表/审批接口，申请单落 `dianmo_access_applications`，管理员由 `DIANMO_ADMIN_OPENIDS` 圈定），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.19` 已上传（2026-12-11，CLI 成功，总包 156.0 KB；首页未授权卡片改为「凭口令加入」：输口令＋名字自助加入，无需管理员逐个开通；云托管新增 `/api/access/join`，口令哈希比对、按 openid 限流、名单落库 `dianmo_access`，识别码人工开通保留为兜底；配合云托管 `dianmo-039` 生效，需先在控制台配置 `DIANMO_ACCESS_CODES`），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.18` 已上传（2026-12-11，CLI 成功，总包 159.3 KB；批次详情页「按名单绑定 / 导出成绩表」链接式按钮被 `"style": "v2"` 默认 button 宽度（约 184px，内联形式）撑爆，`作文列表` 标题被挤成竖排、按钮文字漂移；`.export-link` 加 `width/min-width !important` + `flex: none` 压制，class-detail 同款修复，`.section-head` 补 `gap`；纯小程序端改动，配合现役云托管 `dianmo-035` 生效；本版 DevTools CLI `upload` 无二维码参数，体验版二维码改从公众平台后台下载），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.17` 已上传（2026-12-10，CLI 成功，总包 154.6 KB；班级页学生卡「改/删」与「改班名」按钮被 `"style": "v2"` 基础样式的默认 button 宽度（约 184px，内联形式）撑爆，行内小按钮统一加 `width/min-width !important` + `flex: none` 压制，student-profile 同款修复；首页批次按创建时间由近到远排序（迁移导入的旧数据不再压在新批次上面），日期补年份显示 `YYYY-MM-DD`；纯小程序端改动，配合现役云托管 `dianmo-034` 生效），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.16` 已上传（2026-12-10，CLI 成功，总包 154.2 KB；作文照片按 EXIF 方向自动转正后再裁图，横拍单页不再横着显示、也不再被当双页裁掉半页；首页连接冷启动期间持续重试，显示等待进度条与已等秒数；纯小程序端改动，配合现役云托管 `dianmo-034` 生效），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.15` 已上传（2026-12-10，CLI 成功，总包 154.0 KB；名单导入改为菜单分流：粘贴名单文字直传，聊天记录选文件前先弹引导；配合云托管 `dianmo-028` 生效），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.14` 已上传（2026-12-10，CLI 成功，总包 151.7 KB；批次详情页题目/班级/词数/文体/要点可编辑，保存后可按新题目整批重批；配合云托管 `dianmo-027` 生效），AppID `wx86dda86e46d1320d`
- 小程序 `1.0.13` 已设为体验版（2026-12-10，总包 143.5 KB；修复批次详情页按钮行溢出与状态胶囊变形）。2026-12-09 误传过 `1.0.9`（低于已有 1.0.11，内容同 1.0.12），公众平台开发版本列表里可忽略或删除该条
- 云托管 2026-12-11 服务设置变更 `dianmo-041`—`043`（`041` 口令＋管理员快照；`042` 控制台保存出的配置版，快照未含审核口令；`043` 补审核口令后 16 时起接管流量，`POST /api/access/join` 实测审核口令通过；口令值只存云托管 env 与提审测试备注，不写入本库；环境变量是部署时快照，改服务设置必须出新版本才生效，控制台 env 编辑器程序化写值会静默丢改动，改模板走云 API `UpdateServerBaseConfig`）
- 云托管 2026-12-11 13:17 FULL 发布 `dianmo-040`（申请开通＋审批：`POST /api/access/apply` 每人一张待审单、15 分钟 5 次；`GET/POST /api/access/applications[/decide]` 管理员审批，approve 原子置 approved 后写 `dianmo_access`，通过即开通；管理员由 `DIANMO_ADMIN_OPENIDS` 圈定；`/api/state` 的 me 增加 isAdmin/adminPendingCount/application；表 `dianmo_access_applications` 首次启动自动建；旧实例约 30 分钟完成切换）
- 云托管 2026-12-11 12:48 FULL 发布 `dianmo-039`（口令加入：新增 `POST /api/access/join`，口令来自环境变量 `DIANMO_ACCESS_CODES`（多个逗号分隔，哈希比对），加入名单落 MySQL `dianmo_access`，auth 白名单叠加 DB 名单查询；错 8 次限流 15 分钟；旧实例约 30 分钟完成切换）
- 云托管 2026-12-10 17:15 FULL 发布 `dianmo-035`（评分提示词同步 2026-12-07 校准口径：新增「说明理由」统一判定——理由必须写清原因 / 作用 / 预期结果，只写偏好、评价、情绪或活动描述不算；「任选 N 项」按候选组整组核对，不拆成 N 个必写项；`cloudrun/rubric-skill/references/prompt-25.md` 与 ~/.zcode/skills/suzhou-english-essay-25-rubric 同源；旧实例约 30 分钟完成切换，现役以控制台版本列表为准）
- 云托管环境 `dianmo-prod-d7gh8k6o03ab6b1aa`，服务 `dianmo`，2026-12-10 09:56 FULL 发布 `dianmo-028`（student/import 支持 text 直传粘贴名单，单元格按空白拆开识别姓名学号，兼容旧客户端；以控制台版本列表为准）
- 云托管 2026-12-10 FULL 发布 `dianmo-029`—`034`：平台数据迁移——点墨 2.0 本地平台数据（3 班 84 人、8 批次 166 篇批改结果，含教师复核）通过「冷启动一次性导入」合并进王老师工作区，不迁移图片；现役 `dianmo-034` 为无数据包清理版，数据包归档 `06_运行数据/平台数据迁移_20261210/`；`029`—`032` 为中间版本（含旧目标数据包），确认 `034` 稳定后建议在控制台删除
- 2026-12-09 起发布流程不再生成体验版二维码

## 已实现

| 模块 | 状态 |
|---|---|
| 微信云托管自动身份识别 | 已完成 |
| OpenID 邀请名单 | 已完成 |
| 每位教师独立批次空间 | 已完成，自动化测试通过 |
| 新建作文批次 | 已完成 |
| 拍照识别题目与要点 | 已完成，依赖 AI Key |
| 单页 / 双页作文正文裁图后上传 | 已完成 |
| 云存储多图上传 | 已完成 |
| 异步 AI 批改与进度轮询 | 已完成 |
| 单篇失败重试 | 已具备 |
| 教师复核与改分 | 已完成 |
| 详情页原文批注、全字段编辑、AI 评语扩写 | 已完成（1.0.8） |
| 作文图片批注：AI 定位纠错在图上的位置，教师可拖动 / 缩放 / 补框 | 已发布（1.0.9） |
| 教师修订识别文字，词数、雷同首句、AI 评语以修订后为准 | 已发布（1.0.9） |
| 删除批次并清理云端图片 | 已完成 |
| 班级与学生名单：建班、增删改学生、粘贴 / Excel / CSV 导入 | 已发布（1.0.15，待真机验收） |
| 建批次选班级，作文按名单顺序一键绑定，单篇可改绑 | 已发布（1.0.11，待真机验收） |
| 班级统计、学生个人档案（成绩史、平均分、四维均值） | 已发布（1.0.11，待真机验收） |
| 成绩表 CSV、学生报告 DOCX 带姓名学号 | 已发布（1.0.11，待真机验收） |
| 成绩表 CSV | 已完成 |
| 学生报告 DOCX | 已完成 |
| 云托管 MySQL 持久化 | 已完成 |
| 本地模拟 AI 端到端测试 | 已完成 |

## 项目结构

```text
点墨微信小程序_20261207/
├── miniprogram/                 微信小程序前端
├── cloudrun/                    微信云托管 Node.js 服务
│   ├── src/
│   ├── rubric-skill/            2026-10-27 评分口径
│   ├── Dockerfile
│   └── server.js
├── test/
│   └── api.test.js
├── docs/
└── project.config.json
```

## 本地验证

```bash
cd cloudrun
npm install
npm test
```

当前测试覆盖：

1. 未邀请教师无法访问数据。
2. 建批次、登记作文、异步批改、教师复核、CSV、DOCX 完整流程。
3. 两位教师的数据完全隔离。
4. 正文裁图能区分单页和双页答题卡。
5. 删除批次会登记待清理的云端图片并在小程序端删除。
6. 批注定位：批改后自动定位、手动保存、坐标越界收敛、纠错变化后过期。
7. 班级与学生：建班重名拦截、有学生禁删班、学生重名拦截、删除学生解绑作文。
8. 名单导入：xlsx / csv 解析、跳过表头、同班重名合并只补空学号、学号重复提醒、旧版 .xls 拒收。
9. 按名单顺序绑定：fill 不覆盖手工调整、all 全部重排、未选班级与空名单报错。
10. 学生档案：成绩记录排序、平均分、最近变化、四维均值、档次分布、404。
11. 班级统计：平均分、档次分布、未绑定作文计数。
12. 成绩表 CSV 带姓名学号列。

本地模拟服务：

```bash
cd cloudrun
DIANMO_STORE_DIR=/tmp/dianmo-local \
DIANMO_AI_MOCK=1 \
DIANMO_TEST_MODE=1 \
DIANMO_ALLOWED_OPENIDS=teacher-a \
PORT=8080 \
npm start
```

## 微信部署顺序

### 1. 注册个人小程序

在微信公众平台注册个人主体小程序，获取 AppID。`project.config.json` 中的 `touristappid` 需要替换；之后用微信开发者工具打开本项目根目录。

### 2. 创建云托管环境

在微信云托管控制台创建环境，并绑定同一小程序。建议服务名称：

```text
dianmo
```

将 `miniprogram/config.js` 改成（当前线上取值，`requestTimeout` 必须留 60 秒以上，云托管冷启动会超过 15 秒）：

```js
module.exports = {
  envId: '你的云托管环境ID',
  serviceName: 'dianmo',
  requestTimeout: 60000,
  coldStartTimeout: 30000,
  coldStartMaxWait: 180000,
  retryDelay: 3000
};
```

`coldStartMaxWait` 是首页等待云服务启动的总上限（默认 3 分钟）。等待期间首页会显示进度条和已等待秒数，服务就绪即自动进入。

### 3. 开通持久化资源

- 开通云托管 MySQL，创建数据库 `dianmo`。
- 开通对象存储，权限使用“仅创建者可读写”。
- 关闭云托管服务的公网访问。

服务首次启动会自动创建 `dianmo_workspaces` 表。

### 4. 填写云托管环境变量

参考 [cloudrun/.env.example](cloudrun/.env.example)：

```text
DIANMO_AI_BASE_URL=https://api.deepseek.com
DIANMO_AI_MODEL=deepseek-flash
DIANMO_AI_API_KEY=实际Key
DIANMO_ALLOWED_OPENIDS=
DIANMO_REQUIRE_WX_SOURCE=1
```

`DIANMO_AI_API_KEY` 只能放云托管环境变量，不能写进小程序代码。

### 5. 部署后端

推荐用云托管 CLI（登录一次后可重复发布）：

```bash
wxcloud login -a <AppID> -k "$(cat 私钥文件)"
cd 临时目录   # CLI 会把代码包 zip 写在当前目录
wxcloud run:deploy "<本项目>/cloudrun" \
  -e <环境ID> -s dianmo \
  --targetDir . --dockerfile Dockerfile --containerPort 8080 \
  --releaseType FULL --noConfirm --remark "版本备注"
```

已知怪癖：发布过程中 CLI 日志流线程可能崩溃报 `ResourceNotFound.VersionNotFound`（引用了旧构建记录），部署任务本身不受影响，用 `wxcloud version:list -e <环境ID> -s dianmo --json` 确认即可。不带 `--envParams` 就不会动线上环境变量。

控制台手动上传也可以。端口 `8080`，健康检查 `GET /api/health`，公网访问关闭。

### 冷启动慢的处理

云托管服务半小时没有请求会缩到 0，下次打开要等容器冷启动（几十秒起步，更新发布后更久）。要根治：云托管控制台 → 服务 `dianmo` → 服务设置 → 实例副本数最小值设为 1（常驻实例，不再冷启动，但持续计费）。保持 0 的话，首页最多等 `coldStartMaxWait`（3 分钟）并显示进度条。

前端与后端一起改时先发后端再传小程序；新接口必须等后端发布后才对体验版生效。

### 6. 加入教师

新老师两条路：输口令直接进，或发起申请等管理员通过，日常都不需要改后台。名字输入框支持微信昵称一键填（键盘上方点「使用微信昵称」），微信不允许小程序静默读昵称，这是官方给的替代。

**口令路径**

1. 管理员把口令发给老师，老师首页输口令＋名字自动加入。
2. 口令配置（云托管环境变量，多个用英文逗号分隔）：`DIANMO_ACCESS_CODES`，例 `CLASS2026,ENGTEAM26`。换口令改这里，老老师不受影响。
3. 名单存 MySQL 表 `dianmo_access`（openid、名字、口令哈希、加入时间）。移除某位老师：`DELETE FROM dianmo_access WHERE openid = '<识别码>';`；查询名单：`SELECT display_name, openid, joined_at FROM dianmo_access ORDER BY joined_at;`（本地文件模式存 `DIANMO_STORE_DIR/access.json`）。
4. 错 8 次口令限流 15 分钟。

**申请路径**

1. 老师没有口令时在首页点「申请开通」（同一张申请单 15 分钟内最多提交 5 次）。
2. 管理员打开小程序首页「开通管理」（有申请时显示待审数），点「通过」即开通——对方微信直接写进名单，刷新首页即可使用；「拒绝」后对方可再次申请。
3. 管理员圈定：云托管环境变量 `DIANMO_ADMIN_OPENIDS`，多个逗号分隔；自己的 openid 可从 `DIANMO_ALLOWED_OPENIDS` 名单里复制。
4. 申请单存 MySQL 表 `dianmo_access_applications`（名字、状态、提交/处理时间）。

**环境变量白名单**

`DIANMO_ALLOWED_OPENIDS`（openid 逗号分隔）保留为管理员与紧急通道：名单里的 openid 永远可直接用，并叠加在口令/申请名单之上。识别码人工开通流程已下线（申请流程自带 openid，无需再复制识别码）。

正常发布不会动环境变量：`wxcloud run:deploy` 不带 `--envParams` 就不改线上值，只有控制台删服务重建或带旧值 `--envParams` 发布才会丢名单。首次配置口令/管理员需要带 `--envParams` 或在控制台设置一次。

### 7. 上传与发布体验版

上传（需在开发者工具「设置 → 安全」打开服务端口）：

```bash
/Applications/wechatwebdevtools.app/Contents/MacOS/cli upload \
  --project "<本项目>" -v <版本号> -d "版本说明" -i /tmp/upload-info.json
```

注意：CLI 上传不会刷新 IDE 里的 `uploadInfo` 记录，以公众平台「版本管理 → 开发版本」为准。

发布体验版：公众平台 → 管理 → 版本管理 → 开发版本行点「体验版」标签 → 弹窗内可下载二维码（二维码有有效期，过期在开发版本行重新点开即可）。

完整真机验收清单见 `docs/真机验收清单.md`；1.0.20 已于 2026-12-11 提交正式审核（常规队列，预计 1–7 天），通过后手动发布，发布后按清单做一轮回归。

## 正式审核建议

- 类目优先选“工具—办公”。
- 产品定位写“教师作文批改辅助工具”，不写成教育平台或在线课程。
- 所有 AI 内容显著标注“AI 初评”，并由教师确认。
- 不开放匿名注册、公开内容发布、学生作品分享或自由 AI 对话。
- 如果审核要求“深度合成—AI问答/创作”类目，个人主体无法继续，需改用学校或单位主体。

## 仍需真机确认

- 微信 `wx.cloud.callContainer` 与对象存储权限配置。
- Canvas 正文裁图在 iOS、Android 的一致性。
- 弱网下上传、切后台、恢复批改进度。
- DOCX 在微信内打开和转发。
- 3 位教师同时使用时 MySQL 和云托管实例表现。

## 当前不做的功能

- 学生档案图表化（现为列表走势，含最近变化箭头）
- 雷同检测
- 学号条码打印与扫码（平台版能力，小程序用「按名单顺序绑定」替代）
- 多学校、多管理员和公开注册
- 自动生成范文
- 旧版本地数据迁移

这些功能不影响主流程，上线后按实际使用反馈补。
