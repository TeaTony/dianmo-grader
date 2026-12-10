/**
 * 部署前只需改这里：
 * 1. envId：微信云托管环境 ID
 * 2. serviceName：云托管服务名称
 *
 * 此处留空时，小程序会显示配置提示，不会误连到其他环境。
 */
module.exports = {
  envId: 'dianmo-prod-d7gh8k6o03ab6b1aa',
  serviceName: 'dianmo',
  requestTimeout: 60000,
  coldStartTimeout: 30000,
  coldStartMaxWait: 180000,
  retryDelay: 3000
};
