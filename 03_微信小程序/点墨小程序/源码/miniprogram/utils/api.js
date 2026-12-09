const app = getApp();

function friendlyError(error) {
  if (!error) return '操作失败，请稍后重试。';
  const text = String(error.errMsg || error.message || error);
  if (/timeout/i.test(text)) return '连接超时，云服务可能正在启动，请稍后重试。';
  if (/102002|system error/i.test(text)) return '云服务正在启动（102002），请稍后重试。';
  if (/Cloud API isn't enabled/i.test(text)) return '云托管尚未启用，请稍后重试。';
  if (/not found|404/i.test(text)) return '服务尚未部署或版本不一致。';
  return text;
}

async function call(path, data = {}, method = 'POST', options = {}) {
  try {
    return await app.call(path, Object.assign({ data, method }, options));
  } catch (error) {
    throw new Error(friendlyError(error));
  }
}

function isRetryableReadError(error) {
  return /timeout|超时|network|网络|102002|system error|ECONN|connect/i.test(
    String(error && (error.message || error.errMsg) || error)
  );
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function get(path, data = {}, options = {}) {
  const query = Object.keys(data)
    .filter((key) => data[key] !== undefined && data[key] !== null && data[key] !== '')
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(data[key])}`)
    .join('&');
  const url = path + (query ? `?${query}` : '');
  const firstTimeout = options.timeout || app.globalData.config.coldStartTimeout;
  try {
    return await call(url, {}, 'GET', Object.assign({}, options, { timeout: firstTimeout }));
  } catch (error) {
    if (!isRetryableReadError(error)) throw error;
    await wait(app.globalData.config.retryDelay);
    return call(url, {}, 'GET', Object.assign({}, options, {
      timeout: app.globalData.config.requestTimeout
    }));
  }
}

function toast(title, icon = 'none') {
  wx.showToast({ title: String(title || '').slice(0, 18), icon, duration: 2200 });
}

function ensureLoaded() {
  if (!app.globalData.configured) {
    wx.showModal({
      title: '尚未部署',
      content: '请先在 miniprogram/config.js 填写云托管环境 ID 和服务名称。',
      showCancel: false
    });
    return false;
  }
  return true;
}

// wx.cloud.getTempFileURL 一次最多 50 个 fileID，超过要分片
const TEMP_URL_BATCH = 50;

async function getTempUrls(fileIds) {
  const list = (fileIds || []).filter(Boolean);
  if (!list.length) return {};
  const map = {};
  for (let index = 0; index < list.length; index += TEMP_URL_BATCH) {
    const chunk = list.slice(index, index + TEMP_URL_BATCH);
    const result = await wx.cloud.getTempFileURL({
      fileList: chunk.map((fileID) => ({ fileID, maxAge: 3600 }))
    });
    (result.fileList || []).forEach((item) => {
      if (item.status === 0 && item.tempFileURL) map[item.fileID] = item.tempFileURL;
    });
  }
  return map;
}

async function uploadImage(filePath, kind, batchId, onProgress) {
  const extMatch = String(filePath || '').match(/\.([a-z0-9]+)(?:\?|$)/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const ticket = await call('/api/upload/ticket', { kind, batchId, ext });
  const uploaded = await app.uploadFile(ticket.path, filePath, onProgress);
  return {
    fileId: uploaded.fileID,
    cloudPath: ticket.path
  };
}

module.exports = {
  call,
  get,
  toast,
  ensureLoaded,
  getTempUrls,
  uploadImage
};
