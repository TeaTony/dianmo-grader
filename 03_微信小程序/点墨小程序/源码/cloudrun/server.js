'use strict';

const http = require('http');
const { createStore } = require('./src/store');
const { createAccessStore } = require('./src/access');
const { createHandler } = require('./src/app');
const { importOnce } = require('./src/import-once');

async function createServer() {
  const store = await createStore();
  const access = await createAccessStore();
  return http.createServer(createHandler(store, access));
}

async function main() {
  // 冷启动一次性导入（平台数据迁移），payload 不存在时是空操作；失败不拦启动，下次冷启动重试
  try {
    await importOnce(await createStore());
  } catch (error) {
    console.error('[dianmo-import] failed: ' + (error && error.message || error));
  }
  const server = await createServer();
  const port = Number(process.env.PORT || 8080);
  server.listen(port, '0.0.0.0', () => {
    console.log(`[dianmo] listening on 0.0.0.0:${port}`);
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { createServer };
