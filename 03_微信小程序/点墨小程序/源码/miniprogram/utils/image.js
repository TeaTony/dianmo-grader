/**
 * 小程序端正文裁图。
 * 作为普通批改上传前的默认隐私保护：识别单页 / 双页版式，
 * 去掉上沿身份栏、左右装订边和下沿页脚。
 * 无法完成裁图时宁可失败，也不上传完整卷面。
 * 侧拍的照片带 EXIF 方向标签，画布画图不认这个标签，直接裁会横着出去；
 * 先按标签把像素转正（导出临时图），再走正常裁图。
 */
const BODY_SEND_CROP = Object.freeze({
  maxSide: 1800,
  quality: 0.88,
  portraitMinTop: 0.08,
  landscapeMinTop: 0.035,
  bottom: 0.02
});

/* wx.getImageInfo 的 orientation 是 EXIF 方向。
   镜像类按官方口径等于同方向再加水平翻转，本地先翻 x 再旋转即可合成。 */
const ORIENTATION_FIX = Object.freeze({
  up: null,
  down: { angle: 180 },
  right: { angle: 90 },
  left: { angle: -90 },
  'up-mirrored': { angle: 0, flipH: true },
  'down-mirrored': { angle: 180, flipH: true },
  'right-mirrored': { angle: 90, flipH: true },
  'left-mirrored': { angle: -90, flipH: true }
});

/* 转正导出的整图画布上限，低于 iOS 大画布风险区；裁图输出仍按 maxSide 再压。 */
const NORMALIZE_MAX_SIDE = 2560;

function orientationFix(orientation) {
  return ORIENTATION_FIX[orientation] || null;
}

function normalizedSize(width, height, fix) {
  const swap = !!(fix && (fix.angle === 90 || fix.angle === -90));
  let targetWidth = swap ? height : width;
  let targetHeight = swap ? width : height;
  const longSide = Math.max(targetWidth, targetHeight);
  if (longSide > NORMALIZE_MAX_SIDE) {
    const scale = NORMALIZE_MAX_SIDE / longSide;
    targetWidth = Math.max(1, Math.round(targetWidth * scale));
    targetHeight = Math.max(1, Math.round(targetHeight * scale));
  }
  return { width: targetWidth, height: targetHeight };
}

/* 侧拍照片转正。方向正确（up）时原样返回，不重编码；转正后重新读尺寸。 */
async function normalizeImageOrientation(page, filePath) {
  const info = await new Promise((resolve, reject) => {
    wx.getImageInfo({ src: filePath, success: resolve, fail: reject });
  });
  if (!info.width || !info.height) throw new Error('无法读取作文图片尺寸');
  const fix = orientationFix(info.orientation);
  if (!fix) {
    return { tempFilePath: filePath, width: info.width, height: info.height, rotated: false };
  }

  const canvas = await getCanvas(page);
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('作文图片加载失败'));
    image.src = filePath;
  });

  const target = normalizedSize(info.width, info.height, fix);
  canvas.width = target.width;
  canvas.height = target.height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, target.width, target.height);
  context.save();
  context.translate(target.width / 2, target.height / 2);
  context.rotate(fix.angle * Math.PI / 180);
  const scale = target.width / (fix.angle === 90 || fix.angle === -90 ? info.height : info.width);
  context.scale(fix.flipH ? -scale : scale, scale);
  context.drawImage(image, -info.width / 2, -info.height / 2, info.width, info.height);
  context.restore();

  const result = await new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      x: 0,
      y: 0,
      width: target.width,
      height: target.height,
      destWidth: target.width,
      destHeight: target.height,
      fileType: 'jpg',
      quality: 0.92,
      success: resolve,
      fail: reject
    });
  });
  if (!result.tempFilePath) throw new Error('转正图片没有生成');
  const normalized = await new Promise((resolve, reject) => {
    wx.getImageInfo({ src: result.tempFilePath, success: resolve, fail: reject });
  });
  return {
    tempFilePath: result.tempFilePath,
    width: normalized.width || target.width,
    height: normalized.height || target.height,
    rotated: true
  };
}

async function cropEssayImage(page, filePath) {
  const source = await normalizeImageOrientation(page, filePath);
  return cropFromBody(page, source);
}

/* 一次准备两张图：正文裁图（给 AI 批改，已去掉身份栏）+ 转正原图（给服务端单独认姓名）。 */
async function prepareEssayImage(page, filePath) {
  const source = await normalizeImageOrientation(page, filePath);
  const identityPath = await identityImageOf(page, source);
  const body = await cropFromBody(page, source);
  return { body, identityPath };
}

/* 侧拍转正时已经按 2560 上限导出过，直接用；方向本来正确但像素超限时压一档再传。 */
async function identityImageOf(page, source) {
  if (source.rotated) return source.tempFilePath;
  const scale = Math.max(source.width, source.height) / NORMALIZE_MAX_SIDE;
  if (scale <= 1) return source.tempFilePath;
  const canvas = await getCanvas(page);
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('作文图片加载失败'));
    image.src = source.tempFilePath;
  });
  const width = Math.round(source.width / scale);
  const height = Math.round(source.height / scale);
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const result = await new Promise((resolve, reject) => {
    wx.canvasToTempFilePath({
      canvas,
      x: 0,
      y: 0,
      width,
      height,
      destWidth: width,
      destHeight: height,
      fileType: 'jpg',
      quality: 0.92,
      success: resolve,
      fail: reject
    });
  });
  if (!result.tempFilePath) throw new Error('原图导出没有生成');
  return result.tempFilePath;
}

async function cropFromBody(page, source) {
  const info = { width: source.width, height: source.height };

  const canvas = await getCanvas(page);
  const image = canvas.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('作文图片加载失败'));
    image.src = source.tempFilePath;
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

module.exports = { cropEssayImage, prepareEssayImage, detectEssayBodyRect, orientationFix, normalizedSize, normalizeImageOrientation };
