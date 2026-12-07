async function chooseImages(count) {
  try {
    const result = await wx.chooseMedia({
      count,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed']
    });
    return (result.tempFiles || []).map((file) => ({
      tempFilePath: file.tempFilePath
    }));
  } catch (_) {
    const result = await wx.chooseImage({
      count,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera']
    });
    return (result.tempFiles || []).map((file) => ({
      tempFilePath: typeof file === 'string' ? file : (file.path || file.tempFilePath)
    }));
  }
}

module.exports = { chooseImages };
