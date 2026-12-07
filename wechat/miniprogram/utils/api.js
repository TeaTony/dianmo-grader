const app = getApp();

function friendlyError(error) {
  if (!error) return '操作失败，请稍后重试。';
  const text = String(error.errMsg || error.message || error);
  if (/timeout/i.test(text)) return '连接超时，请检查网络后重试。';
  if (/Cloud API isn't enabled/i.test(text)) return '云托管尚未启用，请稍后重试。';
  if (/not found|404/i.test(text)) return '服务尚未部署或版本不一致。';
  return text;
}

async function call(path, data = {}, method = 'POST') {
  try {
    return await app.call(path, { data, method });
  } catch (error) {
    throw new Error(friendlyError(error));
  }
}

async function get(path, data = {}) {
  const query = Object.keys(data)
    .filter((key) => data[key] !== undefined && data[key] !== null && data[key] !== '')
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(data[key])}`)
    .join('&');
  return call(path + (query ? `?${query}` : ''), {}, 'GET');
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

async function getTempUrls(fileIds) {
  const list = (fileIds || []).filter(Boolean);
  if (!list.length) return {};
  const result = await wx.cloud.getTempFileURL({
    fileList: list.map((fileID) => ({ fileID, maxAge: 3600 }))
  });
  const map = {};
  (result.fileList || []).forEach((item) => {
    if (item.status === 0 && item.tempFileURL) map[item.fileID] = item.tempFileURL;
  });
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
