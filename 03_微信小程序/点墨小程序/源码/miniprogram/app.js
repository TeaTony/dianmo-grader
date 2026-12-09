const config = require('./config');

App({
  globalData: {
    config,
    me: null,
    configured: !!(config.envId && config.serviceName)
  },

  onLaunch() {
    if (!wx.cloud) {
      this.globalData.configError = '当前微信版本不支持云托管，请升级微信。';
      return;
    }
    if (!this.globalData.configured) {
      this.globalData.configError = '尚未填写云托管环境 ID 和服务名称。';
      return;
    }
    wx.cloud.init({
      env: config.envId,
      traceUser: true
    });
  },

  async call(path, options = {}) {
    if (!this.globalData.configured) {
      throw new Error('点墨尚未连接云托管环境，请先填写 miniprogram/config.js。');
    }
    const res = await wx.cloud.callContainer({
      config: { env: config.envId },
      path,
      method: options.method || 'POST',
      data: options.data || {},
      header: {
        'X-WX-SERVICE': config.serviceName,
        'content-type': 'application/json'
      },
      dataType: 'json',
      timeout: options.timeout || config.requestTimeout
    });
    const body = res && res.data;
    if (!body) throw new Error('服务器没有返回数据。');
    if (body.ok === false) {
      const error = new Error(body.error || '操作失败');
      error.code = body.code || '';
      error.payload = body;
      throw error;
    }
    return body;
  },

  async uploadFile(cloudPath, filePath, onProgress) {
    if (!this.globalData.configured) {
      throw new Error('点墨尚未连接云托管环境。');
    }
    return new Promise((resolve, reject) => {
      const task = wx.cloud.uploadFile({
        cloudPath,
        filePath,
        config: { env: config.envId },
        success: resolve,
        fail: reject
      });
      if (onProgress && task && task.onProgressUpdate) {
        task.onProgressUpdate(onProgress);
      }
    });
  }
});
