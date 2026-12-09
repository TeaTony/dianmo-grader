'use strict';

/* 作文照片里的文字行检测（纯 JS，不依赖原生图像库）。
   给批注定位用：行的上下位置由程序从像素里量出来，不让模型目测坐标。
   思路：
   1. 墨迹二值化后做竖向腐蚀，只留字母主体。格线、删除线、行间细笔画都会消失。
   2. 用主体图行投影的集中度估整张图的倾斜并纠偏。
   3. 在主体图的行投影上找峰，一个峰就是一行字的字母主体。
   4. 每行再分小窗口做上下微调，吸收拍照透视造成的行弯曲。
   所有输出都是原图像素坐标。 */

const ANALYSIS_MAX_WIDTH = 720;
const INK_CONTRAST = 30;
const ERODE_RADIUS = 3;

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/* 缩到分析宽度。手机拍的照片有两三千像素宽，先缩小，后面所有参数才能按固定像素写。 */
function buildGray(width, height, data, channels) {
  const tw = Math.min(width, ANALYSIS_MAX_WIDTH);
  const scale = tw / width;
  const th = Math.max(1, Math.round(height * scale));
  const gray = new Uint8Array(tw * th);
  const luma = (index) => {
    const offset = index * channels;
    return (data[offset] * 299 + data[offset + 1] * 587 + data[offset + 2] * 114) / 1000;
  };
  if (scale === 1) {
    for (let index = 0; index < tw * th; index += 1) gray[index] = luma(index);
    return { tw, th, scale, gray };
  }
  for (let y = 0; y < th; y += 1) {
    const y0 = Math.floor(y / scale);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) / scale));
    for (let x = 0; x < tw; x += 1) {
      const x0 = Math.floor(x / scale);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) / scale));
      let sum = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          sum += luma(sy * width + sx);
          count += 1;
        }
      }
      gray[y * tw + x] = sum / count;
    }
  }
  return { tw, th, scale, gray };
}

/* 局部最大值当作纸面背景。比均值模糊稳：笔画再密也不会把背景拉低，浅色格线同样不会。 */
function dilateMax(src, tw, th, radius) {
  const mid = new Uint8Array(src.length);
  const out = new Uint8Array(src.length);
  for (let y = 0; y < th; y += 1) {
    const row = y * tw;
    for (let x = 0; x < tw; x += 1) {
      let best = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(tw - 1, x + radius);
      for (let sx = x0; sx <= x1; sx += 1) if (src[row + sx] > best) best = src[row + sx];
      mid[row + x] = best;
    }
  }
  for (let y = 0; y < th; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(th - 1, y + radius);
    for (let x = 0; x < tw; x += 1) {
      let best = 0;
      for (let sy = y0; sy <= y1; sy += 1) if (mid[sy * tw + x] > best) best = mid[sy * tw + x];
      out[y * tw + x] = best;
    }
  }
  return out;
}

/* 竖向腐蚀：每段竖向连续墨迹上下各去掉 radius 行，不够长的整段去掉。 */
function erodeVertical(binary, tw, th, radius) {
  const out = new Uint8Array(binary.length);
  for (let x = 0; x < tw; x += 1) {
    let start = -1;
    for (let y = 0; y <= th; y += 1) {
      const on = y < th && binary[y * tw + x];
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        if (y - start >= radius * 2 + 1) {
          for (let sy = start + radius; sy < y - radius; sy += 1) out[sy * tw + x] = 1;
        }
        start = -1;
      }
    }
  }
  return out;
}

/* 去掉竖向连续墨迹不足 minRun 的像素：格线、删除线这类细横线消失，字母保留。 */
function keepVerticalRuns(binary, tw, th, minRun) {
  const out = new Uint8Array(binary.length);
  for (let x = 0; x < tw; x += 1) {
    let start = -1;
    for (let y = 0; y <= th; y += 1) {
      const on = y < th && binary[y * tw + x];
      if (on && start < 0) start = y;
      if (!on && start >= 0) {
        if (y - start >= minRun) for (let sy = start; sy < y; sy += 1) out[sy * tw + x] = 1;
        start = -1;
      }
    }
  }
  return out;
}

function shearSample(src, tw, th, k) {
  const out = new Uint8Array(src.length);
  const cx = tw / 2;
  for (let y = 0; y < th; y += 1) {
    const row = y * tw;
    for (let x = 0; x < tw; x += 1) {
      const sy = Math.round(y + k * (x - cx));
      if (sy >= 0 && sy < th) out[row + x] = src[sy * tw + x];
    }
  }
  return out;
}

function rowProfile(binary, tw, th) {
  const rows = new Float64Array(th);
  for (let y = 0; y < th; y += 1) {
    let sum = 0;
    const row = y * tw;
    for (let x = 0; x < tw; x += 1) sum += binary[row + x];
    rows[y] = sum;
  }
  return rows;
}

function smooth3(rows) {
  const out = new Float64Array(rows.length);
  for (let y = 0; y < rows.length; y += 1) {
    out[y] = (rows[Math.max(0, y - 1)] + rows[y] + rows[Math.min(rows.length - 1, y + 1)]) / 3;
  }
  return out;
}

/* 整体倾斜（度）：按不同角度剪切后，行投影越集中（平方和越大），说明文字行越接近水平。 */
function estimateSkew(core, tw, th) {
  const hw = Math.ceil(tw / 2);
  const hh = Math.ceil(th / 2);
  const half = new Uint8Array(hw * hh);
  for (let y = 0; y < hh; y += 1) {
    for (let x = 0; x < hw; x += 1) {
      half[y * hw + x] = core[Math.min(th - 1, y * 2) * tw + Math.min(tw - 1, x * 2)];
    }
  }
  const cx = hw / 2;
  let bestDeg = 0;
  let bestScore = -Infinity;
  let flatScore = 0;
  for (let step = -40; step <= 40; step += 1) {
    const deg = step / 10;
    const k = Math.tan((deg * Math.PI) / 180);
    let score = 0;
    for (let y = 0; y < hh; y += 1) {
      let sum = 0;
      for (let x = 0; x < hw; x += 1) {
        const sy = Math.round(y + k * (x - cx));
        if (sy >= 0 && sy < hh) sum += half[sy * hw + x];
      }
      score += sum * sum;
    }
    if (deg === 0) flatScore = score;
    if (score > bestScore) {
      bestScore = score;
      bestDeg = deg;
    }
  }
  // 峰不够明显（行数太少或图里没有格线）就不转，免得把噪声当角度
  return bestScore > flatScore * 1.08 ? bestDeg : 0;
}

/* 行距：行投影的自相关在「行距」处最大。空行格线不产生主体墨迹，不会干扰。 */
function estimatePitch(p, th) {
  const minLag = Math.max(10, Math.round(th * 0.018));
  const maxLag = Math.max(minLag + 2, Math.round(th * 0.15));
  let mean = 0;
  for (let y = 0; y < th; y += 1) mean += p[y];
  mean /= th || 1;
  let bestLag = 0;
  let bestScore = 0.2;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let cross = 0;
    let energy = 0;
    for (let y = 0; y + lag < th; y += 1) {
      cross += (p[y] - mean) * (p[y + lag] - mean);
      energy += (p[y] - mean) * (p[y] - mean);
    }
    const score = energy ? cross / energy : 0;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return bestLag;
}

function findPeaks(p, th, minHeight) {
  const peaks = [];
  let y = 1;
  while (y < th - 1) {
    if (p[y] < minHeight || p[y] < p[y - 1]) {
      y += 1;
      continue;
    }
    let end = y;
    while (end + 1 < th && p[end + 1] === p[y]) end += 1;
    if (end + 1 >= th || p[end + 1] < p[y]) peaks.push({ y: Math.round((y + end) / 2), h: p[y] });
    y = end + 1;
  }
  return peaks;
}

function detectBands(binary, tw, th) {
  const core = erodeVertical(binary, tw, th, ERODE_RADIUS);
  const skewDeg = estimateSkew(core, tw, th);
  const k = Math.tan((skewDeg * Math.PI) / 180);
  const flatCore = shearSample(core, tw, th, k);
  const pCore = smooth3(rowProfile(flatCore, tw, th));
  const pitch = estimatePitch(pCore, th) || Math.max(14, Math.round(th * 0.034));
  const minPeak = Math.max(4, tw * 0.012);

  // 字行主体在半高以上连续好几行；零星噪声只有一两行
  const isLinePeak = (peak) => {
    let top = peak.y;
    let bottom = peak.y;
    while (top > 0 && pCore[top - 1] >= peak.h * 0.5) top -= 1;
    while (bottom < th - 1 && pCore[bottom + 1] >= peak.h * 0.5) bottom += 1;
    return bottom - top + 1 >= 3;
  };
  // 同一行里的双峰留高的那个：离得近，或者两峰之间的谷底仍然不低
  const mergeClose = (peaks) => {
    const out = [];
    peaks.forEach((peak) => {
      const last = out[out.length - 1];
      if (last) {
        const near = peak.y - last.y < pitch * 0.4;
        let low = Infinity;
        for (let y = last.y; y <= peak.y; y += 1) low = Math.min(low, pCore[y]);
        const shallow = peak.y - last.y < pitch * 0.7 && low >= Math.min(last.h, peak.h) * 0.4;
        if (near || shallow) {
          if (peak.h > last.h) out[out.length - 1] = peak;
          return;
        }
      }
      out.push(peak);
    });
    return out;
  };
  let lines = mergeClose(findPeaks(pCore, th, minPeak)).filter(isLinePeak);

  // 相邻两行间距明显超过一个行距，或者第一行上方、最后一行下方还挨着一行：
  // 这些位置多半藏着字迹偏淡、没过门槛的行（称呼、末行的短句）。用更低的门槛再找一遍。
  const gaps = [];
  lines.forEach((peak, index) => {
    const prev = lines[index - 1];
    const next = lines[index + 1];
    if (!prev) gaps.push([0, peak.y - pitch * 0.45]);
    if (next && next.y - peak.y > pitch * 1.45) gaps.push([peak.y + pitch * 0.45, next.y - pitch * 0.45]);
    if (!next) gaps.push([peak.y + pitch * 0.45, th]);
  });
  const extra = [];
  const lowPeaks = findPeaks(pCore, th, minPeak * 0.5);
  gaps.forEach(([from, to]) => {
    if (to - from < pitch * 0.5) return;
    lowPeaks.forEach((candidate) => {
      if (candidate.y <= from || candidate.y >= to) return;
      if (lines.some((line) => Math.abs(line.y - candidate.y) < pitch * 0.4)) return;
      extra.push(candidate);
    });
  });
  if (extra.length) lines = mergeClose(lines.concat(extra).sort((a, b) => a.y - b.y)).filter(isLinePeak);
  const flatBody = shearSample(keepVerticalRuns(binary, tw, th, 4), tw, th, k);
  return { skewDeg, k, pitch, flatCore, flatBody, peaks: lines };
}

/* 每一行分小窗口做上下微调。偏移只看字母主体峰附近的行，避免被邻行带偏；
   左右范围和上下沿都按去掉格线后的实际字迹量，字迹偏淡的短行、上伸下伸字母都能框住。 */
function traceLine(flatCore, flatBody, tw, th, peak, pitch) {
  const reach = Math.round(pitch * 0.5);
  const maxShift = Math.round(pitch * 0.3);
  const radius = Math.max(3, Math.round(pitch * 0.2));
  const step = Math.max(20, Math.round(tw / 14));

  const colsAll = new Uint32Array(tw);
  for (let y = Math.max(0, peak.y - reach); y <= Math.min(th - 1, peak.y + reach); y += 1) {
    for (let x = 0; x < tw; x += 1) colsAll[x] += flatBody[y * tw + x];
  }
  let left = -1;
  let right = -1;
  for (let x = 0; x < tw; x += 1) {
    if (colsAll[x] < 1) continue;
    if (left < 0) left = x;
    right = x;
  }
  if (left < 0) return null;

  const anchors = [];
  for (let start = left; start <= right; start += step) {
    const end = Math.min(right + 1, start + step * 2);
    let bestShift = 0;
    let bestScore = -Infinity;
    for (let shift = -maxShift; shift <= maxShift; shift += 1) {
      const y0 = peak.y + shift - radius;
      const y1 = peak.y + shift + radius;
      if (y0 < 0 || y1 >= th) continue;
      let score = 0;
      for (let y = y0; y <= y1; y += 1) {
        for (let x = start; x < end; x += 1) score += flatCore[y * tw + x];
      }
      score -= Math.abs(shift) * 2;
      if (score > bestScore) {
        bestScore = score;
        bestShift = shift;
      }
    }
    anchors.push(bestShift);
  }
  // 单个窗口的孤立偏移用相邻三个的中位数抹平
  const smooth = anchors.map((shift, index) => {
    const near = anchors.slice(Math.max(0, index - 1), Math.min(anchors.length, index + 2)).sort((a, b) => a - b);
    return near[Math.floor(near.length / 2)];
  });
  const shiftAt = (x) => {
    if (!smooth.length) return 0;
    const position = (x - left) / step;
    if (position <= 0) return smooth[0];
    if (position >= smooth.length - 1) return smooth[smooth.length - 1];
    const index = Math.floor(position);
    return smooth[index] + (smooth[index + 1] - smooth[index]) * (position - index);
  };

  // 上下沿按实际字迹量：在这一行的左右范围里统计每行墨迹，
  // 取「够一格字」的最上和最下。窗口给到 ±0.75 个行距，避免下伸笔画被切掉
  // （切掉后下划线和行号会整体偏高一行）
  const bandTop = Math.max(0, peak.y - Math.round(pitch * 0.75));
  const bandBottom = Math.min(th - 1, peak.y + Math.round(pitch * 0.75));
  const rows = new Uint32Array(th);
  for (let y = bandTop; y <= bandBottom; y += 1) {
    let sum = 0;
    for (let x = left; x <= right; x += 1) sum += flatBody[y * tw + x];
    rows[y] = sum;
  }
  let peakRow = peak.y;
  for (let y = bandTop; y <= bandBottom; y += 1) if (rows[y] > rows[peakRow]) peakRow = y;
  const rowFloor = Math.max(2, Math.round(rows[peakRow] * 0.12));
  let inkTop = peakRow;
  let inkBottom = peakRow;
  while (inkTop > bandTop && rows[inkTop - 1] >= rowFloor) inkTop -= 1;
  while (inkBottom < bandBottom && rows[inkBottom + 1] >= rowFloor) inkBottom += 1;
  const up = Math.max(2, peakRow - inkTop + 1);
  const down = Math.max(2, inkBottom - peakRow + 1);

  const width = right - left + 1;
  const tops = new Float64Array(width);
  const bottoms = new Float64Array(width);
  const centers = new Float64Array(width);
  const cols = new Uint32Array(width);
  for (let x = left; x <= right; x += 1) {
    const center = peakRow + shiftAt(x);
    const top = clamp(Math.round(center - up), 0, th - 1);
    const bottom = clamp(Math.round(center + down), top, th - 1);
    let sum = 0;
    for (let y = top; y <= bottom; y += 1) sum += flatBody[y * tw + x];
    tops[x - left] = top;
    bottoms[x - left] = bottom;
    centers[x - left] = center;
    cols[x - left] = sum;
  }
  // 两端没有字迹的列不算这一行。判定放宽到 1 个像素，否则字迹细的首笔会被裁掉
  let first = -1;
  let last = -1;
  for (let index = 0; index < width; index += 1) {
    if (cols[index] < 1) continue;
    if (first < 0) first = index;
    last = index;
  }
  if (first < 0) return null;
  // 按列方向墨迹的空隙切词块，供行内横向对齐用
  const blocks = [];
  const gapLimit = Math.max(3, Math.round(pitch * 0.17));
  let blockStart = -1;
  let gap = 0;
  for (let index = first; index <= last + 1; index += 1) {
    const on = index <= last && cols[index] >= 1;
    if (on) {
      if (blockStart < 0) blockStart = index;
      gap = 0;
    } else if (blockStart >= 0) {
      gap += 1;
      if (gap >= gapLimit || index > last) {
        blocks.push({ l: left + blockStart, r: left + index - gap + 1 });
        blockStart = -1;
      }
    }
  }
  return {
    left: left + first,
    right: left + last,
    tops: tops.subarray(first, last + 1),
    bottoms: bottoms.subarray(first, last + 1),
    centers: centers.subarray(first, last + 1),
    blocks
  };
}

/* 输入 RGBA（或 RGB）像素，输出每一行的左右范围和随 x 变化的上下沿、中心，单位原图像素。 */
function analyzeLines({ width, height, data, channels }) {
  const empty = { width, height, lines: [] };
  if (!width || !height || width < 40 || height < 40 || !data) return empty;
  const { tw, th, scale, gray } = buildGray(width, height, data, channels || 4);
  const bg = dilateMax(gray, tw, th, 7);
  const binary = new Uint8Array(gray.length);
  for (let index = 0; index < gray.length; index += 1) binary[index] = bg[index] - gray[index] >= INK_CONTRAST ? 1 : 0;
  // 忽略左右 0.5% 与底部 3.5%：装订边、页脚页码和角标
  const marginX = Math.round(tw * 0.005);
  const bottomLimit = Math.round(th * 0.965);
  for (let y = 0; y < th; y += 1) {
    for (let x = 0; x < tw; x += 1) {
      if (x < marginX || x >= tw - marginX || y >= bottomLimit) binary[y * tw + x] = 0;
    }
  }
  // 答题区的竖边框会给每一列都添墨迹，先把贯穿上下的竖线整列去掉
  const verticalLimit = th * 0.5;
  for (let x = 1; x < tw - 1; x += 1) {
    let count = 0;
    for (let y = 0; y < th; y += 1) count += binary[y * tw + x];
    if (count < verticalLimit) continue;
    for (let y = 0; y < th; y += 1) {
      binary[y * tw + x - 1] = 0;
      binary[y * tw + x] = 0;
      binary[y * tw + x + 1] = 0;
    }
  }

  const { skewDeg, k, pitch, flatCore, flatBody, peaks } = detectBands(binary, tw, th);
  const cx = tw / 2;
  const lines = [];
  peaks.forEach((peak) => {
    const trace = traceLine(flatCore, flatBody, tw, th, peak, pitch);
    if (!trace) return;
    if (trace.right - trace.left + 1 < Math.max(24, tw * 0.08)) return;
    const top = [];
    const bottom = [];
    const path = [];
    for (let index = 0; index < trace.centers.length; index += 1) {
      // 纠偏时按 y' = y + k·(x − cx) 取样，这里加回去换回原图坐标
      const dy = k * (trace.left + index - cx);
      top.push((trace.tops[index] + dy) / scale);
      bottom.push((trace.bottoms[index] + dy) / scale);
      path.push((trace.centers[index] + dy) / scale);
    }
    lines.push({
      x0: trace.left / scale,
      x1: (trace.right + 1) / scale,
      top,
      bottom,
      path,
      blocks: trace.blocks.map((block) => ({ l: block.l / scale, r: block.r / scale }))
    });
  });
  const middle = (line) => line.path[Math.floor(line.path.length / 2)];
  // 页脚页码、角标不算文字行：位于图片下方 12%，且离最后一行正文超过 1.8 个行距
  const bodyBottom = Math.max(0, ...lines.filter((line) => middle(line) < height * 0.88).map(middle));
  const kept = lines.filter((line) => middle(line) < height * 0.88 ||
    middle(line) - bodyBottom <= (pitch / scale) * 1.8);
  return { width, height, skewDeg, pitch: pitch / scale, lines: kept };
}

/* 一行上 x0 到 x1 这一段的上下沿：取这一段中间那一列的值。 */
function boxAt(line, x0, x1) {
  const column = clamp(Math.round((x0 + x1) / 2 - line.x0), 0, line.path.length - 1);
  return { top: line.top[column], bottom: line.bottom[column] };
}

module.exports = { analyzeLines, boxAt };
