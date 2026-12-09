const api = require('./api');

function confirmDelete(title) {
  return new Promise((resolve) => {
    wx.showModal({
      title: '删除批次',
      content: `确定删除「${title || '未命名作文题'}」？\n\n批改记录和云端作文图片会一并删除，无法恢复。`,
      confirmText: '删除',
      confirmColor: '#dc2626',
      success: (result) => resolve(!!result.confirm),
      fail: () => resolve(false)
    });
  });
}

async function deleteCloudFiles(fileIds) {
  const ids = Array.from(new Set((fileIds || []).filter(Boolean)));
  if (!ids.length) return { deleted: 0, failed: 0, skipped: 0 };
  if (!wx.cloud || typeof wx.cloud.deleteFile !== 'function') {
    return { deleted: 0, failed: 0, skipped: ids.length };
  }
  let deleted = 0;
  let failed = 0;
  for (let start = 0; start < ids.length; start += 50) {
    const fileList = ids.slice(start, start + 50);
    const result = await new Promise((resolve) => {
      wx.cloud.deleteFile({
        fileList,
        success: resolve,
        fail: (error) => resolve({ error })
      });
    });
    if (result.error) {
      failed += fileList.length;
      continue;
    }
    const items = result.fileList || [];
    items.forEach((item) => {
      if (item.status === 0) deleted++;
      else failed++;
    });
    if (!items.length) deleted += fileList.length;
  }
  return { deleted, failed, skipped: 0 };
}

async function deleteBatchConfirmed(id, title, running) {
  if (!id) throw new Error('批次 ID 缺失');
  if (running) throw new Error('本批仍在批改，请等待结束后再删除');
  if (!await confirmDelete(title)) return null;
  const body = await api.call('/api/batch/delete', { id });
  const cleanup = await deleteCloudFiles(body.fileIds || []);
  return Object.assign({}, body, { cleanup });
}

module.exports = { deleteBatchConfirmed };
