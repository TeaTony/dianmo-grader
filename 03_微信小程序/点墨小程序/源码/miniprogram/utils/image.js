/**
 * 小程序端正文裁图。
 * 作为普通批改上传前的默认隐私保护：识别单页 / 双页版式，
 * 去掉上沿身份栏、左右装订边和下沿页脚。
 * 无法完成裁图时宁可失败，也不上传完整卷面。
 */
const BODY_SEND_CROP = Object.freeze({
  maxSide: 1800,
  quality: 0.88,
  portraitMinTop: 0.08,
  landscapeMinTop: 0.035,
  bottom: 0.02
});

async function cropEssayImage(page, filePath) {
  const info = await new Promise((resolve, reject) => {
    wx.getImageInfo({ src: filePath, success: resolve, fail: reject });
  });
  if (!info.width || !info.height) throw new Error('无法读取作文图片尺寸');

  const canvas = await getCanvas(page);
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('作文图片加载失败'));
    image.src = filePath;
  });

  const spread = info.width / info.height > 1.15;
  const analysisLeft = Math.round(info.width * (spread ? 0.51 : 0.025));
  const analysisWidth = Math.round(info.width * 0.975) - analysisLeft;
  const analysisCanvasWidth = 360;
  const analysisCanvasHeight = Math.max(80, Math.round(info.height * analysisCanvasWidth / analysisWidth));
  canvas.width = analysisCanvasWidth;
  canvas.height = analysisCanvasHeight;
  const analysisContext = canvas.getContext('2d');
  analysisContext.drawImage(
    image,
    analysisLeft,
    0,
    analysisWidth,
    info.height,
    0,
    0,
    analysisCanvasWidth,
    analysisCanvasHeight
  );
  const analysis = analysisContext.getImageData(0, 0, analysisCanvasWidth, analysisCanvasHeight);
  const rect = detectEssayBodyRect(info.width, info.height, analysisCanvasWidth, analysisCanvasHeight, analysis.data);

  const outputWidth = Math.min(BODY_SEND_CROP.maxSide, rect.width);
  const outputHeight = Math.max(1, Math.round(outputWidth * rect.height / rect.width));
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, outputWidth, outputHeight);
  context.drawImage(
    image,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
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
      quality: BODY_SEND_CROP.quality,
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
        left: rect.x / info.width,
        top: rect.y / info.height,
        right: 1 - (rect.x + rect.width) / info.width,
        bottom: BODY_SEND_CROP.bottom
      },
      mode: rect.meta.mode,
      firstLineRatio: rect.meta.firstLineRatio,
      lineSpacingRatio: rect.meta.lineSpacingRatio,
      threshold: rect.meta.threshold
    }
  };
}

function detectEssayBodyRect(width, height, analysisWidth, analysisHeight, pixels) {
  const spread = width / height > 1.15;
  const left = Math.round(width * (spread ? 0.51 : 0.025));
  const right = Math.round(width * 0.975);
  const thresholds = [175, 185, 195, 205, 215];
  let best = null;

  for (const threshold of thresholds) {
    const groups = [];
    for (let y = Math.round(analysisHeight * 0.04); y < Math.round(analysisHeight * 0.62); y++) {
      let dark = 0;
      for (let x = 0; x < analysisWidth; x++) {
        const index = (y * analysisWidth + x) * 4;
        const gray = (pixels[index] * 299 + pixels[index + 1] * 587 + pixels[index + 2] * 114) / 1000;
        if (gray < threshold) dark++;
      }
      const score = dark / analysisWidth;
      if (score < 0.28) continue;
      if (!groups.length || y > groups[groups.length - 1].last + 2) {
        groups.push({ rows: [], last: y });
      }
      groups[groups.length - 1].rows.push({ y: y, score: score });
      groups[groups.length - 1].last = y;
    }
    const centers = groups
      .filter((group) => group.rows.length <= 8)
      .map((group) => ({
        y: group.rows[Math.floor(group.rows.length / 2)].y,
        score: Math.max.apply(null, group.rows.map((row) => row.score))
      }));
    for (let index = 0; index < centers.length - 3; index++) {
      const sequence = [centers[index]];
      for (let next = index + 1; next < centers.length && sequence.length < 7; next++) {
        const gap = centers[next].y - sequence[sequence.length - 1].y;
        if (gap > Math.max(8, analysisHeight * 0.06)) break;
        if (gap >= Math.max(4, analysisHeight * 0.015)) sequence.push(centers[next]);
      }
      if (sequence.length < 4) continue;
      const gaps = sequence
        .slice(1)
        .map((point, offset) => point.y - sequence[offset].y)
        .sort((a, b) => a - b);
      const spacing = gaps[Math.floor(gaps.length / 2)];
      const minTop = Math.round(analysisHeight * (spread
        ? BODY_SEND_CROP.landscapeMinTop
        : BODY_SEND_CROP.portraitMinTop));
      const startY = Math.max(minTop, sequence[0].y - Math.round(spacing * 2));
      const candidate = {
        top: startY / analysisHeight,
        firstLine: sequence[0].y / analysisHeight,
        spacing: spacing / analysisHeight,
        threshold: threshold,
        points: sequence.length
      };
      if (!best || candidate.top < best.top) best = candidate;
      break;
    }
  }

  const fallbackTop = spread ? BODY_SEND_CROP.landscapeMinTop : BODY_SEND_CROP.portraitMinTop;
  const top = Math.max(fallbackTop, Math.min(0.40, best ? best.top : fallbackTop));
  return {
    x: left,
    y: Math.round(height * top),
    width: right - left,
    height: Math.round(height * (1 - top - BODY_SEND_CROP.bottom)),
    meta: {
      mode: spread ? 'spread-right-page' : 'single-page',
      topRatio: top,
      firstLineRatio: best ? best.firstLine : null,
      lineSpacingRatio: best ? best.spacing : null,
      threshold: best ? best.threshold : null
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

module.exports = { cropEssayImage, detectEssayBodyRect };
