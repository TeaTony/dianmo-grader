'use strict';

const jpeg = require('jpeg-js');

/* 作文图片的解码、编码，以及给模型看的「行号标签图」。
   云端保存的作文图由小程序画布导出，固定是 JPEG。 */

const TAG_COLOR = [220, 38, 38, 255];
const MAX_PIXELS = 40 * 1000 * 1000;

/* 5×7 点阵数字 */
const DIGITS = [
  ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  ['01110', '10001', '10001', '01111', '00001', '00010', '01100']
];

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/* 解成 RGBA。不是 JPEG、太大或解不开时返回 null，调用方走原来的整图定位。 */
function decodeImage(buffer) {
  if (!buffer || buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  let decoded;
  try {
    decoded = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 512 });
  } catch (error) {
    return null;
  }
  if (!decoded || !decoded.width || !decoded.height) return null;
  if (decoded.width * decoded.height > MAX_PIXELS) return null;
  return { width: decoded.width, height: decoded.height, data: decoded.data };
}

function encodeJpeg(image, quality) {
  return jpeg.encode({ data: image.data, width: image.width, height: image.height }, quality || 86).data;
}

function fillRect(out, stride, width, height, x, y, w, h, color) {
  const x0 = clamp(x, 0, width);
  const x1 = clamp(x + w, 0, width);
  const y0 = clamp(y, 0, height);
  const y1 = clamp(y + h, 0, height);
  for (let row = y0; row < y1; row += 1) {
    let offset = (row * stride + x0) * 4;
    for (let column = x0; column < x1; column += 1) {
      out[offset] = color[0];
      out[offset + 1] = color[1];
      out[offset + 2] = color[2];
      out[offset + 3] = color[3];
      offset += 4;
    }
  }
}

/* 左侧加一条白边，每一行文字旁边写一个红色行号。模型只需要读行号和抄文字，不用估坐标。 */
function renderLineTags(image, geometry) {
  const lines = (geometry && geometry.lines) || [];
  const { width, height, data } = image;
  if (!lines.length || !width || !height) return null;
  const digitCount = String(lines.length).length;
  const scale = Math.max(1, Math.min(
    Math.round((geometry.pitch * 0.7) / 7),
    Math.floor((width * 0.1) / (6 * digitCount))
  ));
  const advance = 6 * scale;
  const margin = Math.max(Math.round(width * 0.07), 16 + digitCount * advance);
  const stride = width + margin;
  const out = new Uint8Array(stride * height * 4).fill(255);
  for (let y = 0; y < height; y += 1) {
    const from = y * width * 4;
    out.set(data.subarray(from, from + width * 4), (y * stride + margin) * 4);
  }
  lines.forEach((line, index) => {
    const label = String(index + 1);
    const textWidth = label.length * advance - scale;
    const x0 = margin - 14 - textWidth;
    // 行号对准这一行左端的垂直中心
    const centerY = Math.round(line.path[0]);
    const y0 = centerY - Math.round(3.5 * scale);
    for (let digit = 0; digit < label.length; digit += 1) {
      const glyph = DIGITS[label.charCodeAt(digit) - 48];
      if (!glyph) continue;
      for (let row = 0; row < 7; row += 1) {
        for (let column = 0; column < 5; column += 1) {
          if (glyph[row][column] !== '1') continue;
          fillRect(out, stride, stride, height,
            x0 + digit * advance + column * scale, y0 + row * scale, scale, scale, TAG_COLOR);
        }
      }
    }
    // 每条文字行下面画一条红线，从行号一直贴到行尾。
    // 行距只有二三十像素，光看数字位置模型容易把号码认成相邻行；红线贴着哪一行字就不会认错。
    const width = Math.min(line.path.length, line.bottom.length);
    for (let column = 0; column < width; column += 1) {
      const y = Math.round(line.bottom[column]) + 2;
      fillRect(out, stride, stride, height, margin + column, y, 1, Math.max(1, Math.round(scale * 0.7)), TAG_COLOR);
    }
    // 行号与红线右端相连
    const tickStart = x0 + textWidth + 2;
    const tickWidth = margin - 1 - tickStart;
    if (tickWidth >= 1) {
      fillRect(out, stride, stride, height, tickStart, centerY, tickWidth, Math.max(1, scale), TAG_COLOR);
    }
  });
  return { width: stride, height, data: out };
}

/* 最近邻放大。模型读小字（行号、连笔）时分辨率越高越稳，代价只是传输体积。 */
function upscale(image, factor) {
  if (!(factor > 1)) return image;
  const width = Math.round(image.width * factor);
  const height = Math.round(image.height * factor);
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(image.height - 1, Math.floor(y / factor));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(image.width - 1, Math.floor(x / factor));
      const from = (sourceY * image.width + sourceX) * 4;
      const to = (y * width + x) * 4;
      out[to] = image.data[from];
      out[to + 1] = image.data[from + 1];
      out[to + 2] = image.data[from + 2];
      out[to + 3] = image.data[from + 3];
    }
  }
  return { width, height, data: out };
}

module.exports = { decodeImage, encodeJpeg, renderLineTags, upscale };
