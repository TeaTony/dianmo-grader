# 点墨微信小程序

个人主体、邀请制教师使用的原生微信小程序版本。

当前状态（2026-12-10）：批次详情页布局修复已上传，待真机验收。

- 小程序 `1.0.13` 已上传并设为体验版（2026-12-10，CLI 成功，总包 143.5 KB；修复批次详情页按钮行溢出与状态胶囊变形；公众平台后台已核实体验版徽标在 1.0.13 行），AppID `wx86dda86e46d1320d`。2026-12-09 误传过 `1.0.9`（低于已有 1.0.11，内容同 1.0.12），公众平台开发版本列表里可忽略或删除该条
- 云托管环境 `dianmo-prod-d7gh8k6o03ab6b1aa`，服务 `dianmo`，2026-12-09 23:40 FULL 发布 `dianmo-026`（批次短标题、首页直接填班级后端，兼容旧客户端；以控制台版本列表为准）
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
| 班级与学生名单：建班、增删改学生、Excel / CSV 导入 | 已发布（1.0.11，待真机验收） |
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
  retryDelay: 3000
};
```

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

前端与后端一起改时先发后端再传小程序；新接口必须等后端发布后才对体验版生效。

### 6. 加入教师

教师首次打开小程序时，未加入名单会在首页看到自己的 OpenID 识别码。

1. 教师复制识别码发给管理员。
2. 管理员加入 `DIANMO_ALLOWED_OPENIDS`，多个值用英文逗号分隔。
3. 重新发布或更新云托管环境变量。
4. 教师重新进入小程序。

### 7. 上传与发布体验版

上传（需在开发者工具「设置 → 安全」打开服务端口）：

```bash
/Applications/wechatwebdevtools.app/Contents/MacOS/cli upload \
  --project "<本项目>" -v <版本号> -d "版本说明" -i /tmp/upload-info.json
```

注意：CLI 上传不会刷新 IDE 里的 `uploadInfo` 记录，以公众平台「版本管理 → 开发版本」为准。

发布体验版：公众平台 → 管理 → 版本管理 → 开发版本行点「体验版」标签 → 弹窗内可下载二维码（二维码有有效期，过期在开发版本行重新点开即可）。

完整真机验收清单见 `docs/真机验收清单.md`，验收通过后再提交正式审核。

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
