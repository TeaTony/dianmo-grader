# 点墨微信小程序

个人主体、邀请制教师使用的原生微信小程序版本。

当前代码已完成核心流程，真实上线还差微信后台资源：

- 个人小程序 AppID
- 微信云托管环境 ID
- 云托管服务名称
- MySQL 数据库
- AI API Key

## 已实现

| 模块 | 状态 |
|---|---|
| 微信云托管自动身份识别 | 已完成 |
| OpenID 邀请名单 | 已完成 |
| 每位教师独立批次空间 | 已完成，自动化测试通过 |
| 新建作文批次 | 已完成 |
| 拍照识别题目与要点 | 已完成，依赖 AI Key |
| 作文正文裁图后上传 | 已完成 |
| 云存储多图上传 | 已完成 |
| 异步 AI 批改与进度轮询 | 已完成 |
| 单篇失败重试 | 已具备 |
| 教师复核与改分 | 已完成 |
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

将 `miniprogram/config.js` 改成：

```js
module.exports = {
  envId: '你的云托管环境ID',
  serviceName: 'dianmo',
  requestTimeout: 15000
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

把 `cloudrun/` 作为 Docker 服务上传或接入 Git 仓库部署。

- 端口：`8080`
- 健康检查：`GET /api/health`
- 公网访问：关闭

### 6. 加入教师

教师首次打开小程序时，未加入名单会在首页看到自己的 OpenID 识别码。

1. 教师复制识别码发给管理员。
2. 管理员加入 `DIANMO_ALLOWED_OPENIDS`，多个值用英文逗号分隔。
3. 重新发布或更新云托管环境变量。
4. 教师重新进入小程序。

### 7. 发布体验版

1. 微信开发者工具上传版本。
2. 在公众平台把几位教师设为体验成员。
3. 生成体验版二维码。
4. 完成真机验收后再提交正式审核。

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

- 学生档案趋势图
- 雷同检测
- Excel 花名册导入
- 多学校、多管理员和公开注册
- 自动生成范文
- 旧版本地数据迁移

这些功能不影响首版主流程，上线后按实际使用反馈补。
