// wx.chooseMedia 单次最多 20 张（基础库 2.25.0 起），早于此版本与 wx.chooseImage 最多 9 张。
const MAX_PICK = 20;
const LEGACY_MAX_PICK = 9;

function isCancel(error) {
  return /cancel/i.test(String(error && (error.errMsg || error.message) || error));
}

async function chooseImages(count) {
  const wanted = Math.max(1, Math.min(Number(count) || 1, MAX_PICK));
  try {
    const result = await wx.chooseMedia({
      count: wanted,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed']
    });
    return (result.tempFiles || []).map((file) => ({
      tempFilePath: file.tempFilePath
    }));
  } catch (error) {
    if (isCancel(error)) return [];
  }
  try {
    const result = await wx.chooseImage({
      count: Math.min(wanted, LEGACY_MAX_PICK),
      sizeType: ['compressed'],
      sourceType: ['album', 'camera']
    });
    return (result.tempFiles || []).map((file) => ({
      tempFilePath: typeof file === 'string' ? file : (file.path || file.tempFilePath)
    }));
  } catch (error) {
    if (isCancel(error)) return [];
    throw error;
  }
}

module.exports = { chooseImages };
