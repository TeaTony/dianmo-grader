'use strict';

const http = require('http');
const { createStore } = require('./src/store');
const { createHandler } = require('./src/app');

async function createServer() {
  const store = await createStore();
  return http.createServer(createHandler(store));
}

async function main() {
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
