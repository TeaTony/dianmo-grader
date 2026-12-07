/**
 * 小程序端正文裁图。
 * 作为普通批改上传前的默认隐私保护：去掉上沿身份栏、左右装订边和下沿页脚。
 * 无法完成裁图时宁可失败，也不上传完整卷面。
 */
async function cropEssayImage(page, filePath) {
  const info = await new Promise((resolve, reject) => {
    wx.getImageInfo({ src: filePath, success: resolve, fail: reject });
  });
  if (!info.width || !info.height) throw new Error('无法读取作文图片尺寸');

  const sourceX = Math.round(info.width * 0.06);
  const sourceY = Math.round(info.height * 0.23);
  const sourceWidth = Math.round(info.width * 0.88);
  const sourceHeight = Math.round(info.height * 0.72);
  const outputWidth = Math.min(1600, sourceWidth);
  const outputHeight = Math.max(1, Math.round(outputWidth * sourceHeight / sourceWidth));

  const canvas = await getCanvas(page);
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext('2d');
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('作文图片加载失败'));
    image.src = filePath;
  });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, outputWidth, outputHeight);
  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    outputWidth,
    outputHeight
  );

  const result = await new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      x: 0,
      y: 0,
      width: outputWidth,
      height: outputHeight,
      destWidth: outputWidth,
      destHeight: outputHeight,
      fileType: 'jpg',
      quality: 0.76,
      success: resolve,
      fail: reject
    });
  });
  if (!result.tempFilePath) throw new Error('正文裁图没有生成');
  return {
    tempFilePath: result.tempFilePath,
    crop: {
      sourceWidth: info.width,
      sourceHeight: info.height,
      ratio: {
        left: 0.06,
        top: 0.23,
        right: 0.06,
        bottom: 0.05
      }
    }
  };
}

function getCanvas(page) {
  return new Promise((resolve, reject) => {
    wx.createSelectorQuery()
      .in(page)
      .select('#cropCanvas')
      .fields({ node: true, size: true })
      .exec((result) => {
        const canvas = result && result[0] && result[0].node;
        if (canvas) resolve(canvas);
        else reject(new Error('当前微信版本不支持正文裁图，请升级微信后重试'));
      });
  });
}

module.exports = { cropEssayImage };
