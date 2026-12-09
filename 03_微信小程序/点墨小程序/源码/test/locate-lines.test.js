'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { analyzeLines } = require('../cloudrun/src/lines');
const { decodeImage, encodeJpeg, renderLineTags } = require('../cloudrun/src/image');
const { mapLineItems } = require('../cloudrun/src/ai');

const WIDTH = 600;
const HEIGHT = 420;
const ROW_TOP = 30;
const ROW_PITCH = 28;
const ROW_COUNT = 11;

/* 合成一张横线本上的手写页：格线是细横线，文字是深色方块串。
   不用真实学生作文做测试夹具。 */
function syntheticPage() {
  const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
  const paint = (x, y) => {
    const offset = (y * WIDTH + x) * 4;
    data[offset] = 40;
    data[offset + 1] = 40;
    data[offset + 2] = 40;
    data[offset + 3] = 255;
  };
  // 格线：每行一条，只有 1 像素高
  for (let row = 0; row <= ROW_COUNT; row += 1) {
    const y = ROW_TOP + row * ROW_PITCH + 14;
    if (y >= HEIGHT) break;
    for (let x = 40; x < WIDTH - 40; x += 1) {
      const offset = (y * WIDTH + x) * 4;
      data[offset] = 200;
      data[offset + 1] = 200;
      data[offset + 2] = 200;
    }
  }
  // 文字：每行若干 5 像素宽的小块，块高 14 像素，块间空隙大小不一（模拟词距）
  for (let row = 0; row < ROW_COUNT; row += 1) {
    const top = ROW_TOP + row * ROW_PITCH;
    let x = 60;
    let seed = 0;
    while (x < WIDTH - 90) {
      const blockWidth = 6 + (seed % 3) * 4;
      const gap = 6 + ((seed * 7) % 18);
      for (let column = x; column < Math.min(WIDTH - 60, x + blockWidth); column += 1) {
        for (let y = top; y < top + 14 && y < HEIGHT; y += 1) paint(column, y);
      }
      x += blockWidth + gap;
      seed += 1;
    }
  }
  return { width: WIDTH, height: HEIGHT, data };
}

function expectedCenters() {
  const centers = [];
  for (let row = 0; row < ROW_COUNT; row += 1) centers.push(ROW_TOP + row * ROW_PITCH + 7);
  return centers;
}

test('行检测：格线不被当成文字行，每行文字只出一条', () => {
  const page = syntheticPage();
  const geometry = analyzeLines(page);
  assert.ok(geometry.lines.length >= ROW_COUNT - 1, `应至少找到 ${ROW_COUNT - 1} 行，实际 ${geometry.lines.length}`);

  const mids = geometry.lines.map((line) => line.path[Math.floor(line.path.length / 2)]);
  for (const center of expectedCenters()) {
    const matched = mids.filter((mid) => Math.abs(mid - center) <= 6);
    assert.equal(matched.length, 1, `第 ${center} 像素处应恰好对应一条文字行`);
  }
});

test('行检测：每行给出左右范围和随 x 变化的上下沿', () => {
  const geometry = analyzeLines(syntheticPage());
  const line = geometry.lines[0];
  assert.ok(line.x1 > line.x0, '左右范围要有宽度');
  assert.equal(line.top.length, line.bottom.length);
  assert.equal(line.top.length, line.path.length);
  for (let index = 0; index < line.top.length; index += 1) {
    assert.ok(line.bottom[index] >= line.top[index], '下沿不能高过上沿');
  }
  // 合成图每行文字高 14 像素，框高应该在这个量级
  const height = line.bottom[0] - line.top[0] + 1;
  assert.ok(height >= 10 && height <= 24, `框高异常：${height}`);
});

test('行检测：空白页不报错也不返回假行', () => {
  const blank = { width: 300, height: 300, data: new Uint8Array(300 * 300 * 4).fill(255) };
  const geometry = analyzeLines(blank);
  assert.equal(geometry.lines.length, 0);
});

test('标签图：左侧留白边，每一行旁边有红色行号，原图像素不变', () => {
  const page = syntheticPage();
  const geometry = analyzeLines(page);
  const tagged = renderLineTags(page, geometry);
  assert.ok(tagged, '应该生成标签图');
  assert.ok(tagged.width > page.width, '标签图要比原图宽');
  const margin = tagged.width - page.width;
  assert.ok(margin >= 16, '白边至少 16 像素');

  // 白边里要有红色像素（行号），且每个行号占一块区域
  let redColumns = new Set();
  for (let y = 0; y < tagged.height; y += 1) {
    for (let x = 0; x < margin; x += 1) {
      const offset = (y * tagged.width + x) * 4;
      if (tagged.data[offset] > 180 && tagged.data[offset + 1] < 90 && tagged.data[offset + 2] < 90) {
        redColumns.add(x);
      }
    }
  }
  assert.ok(redColumns.size > 4, '白边里应该有行号墨迹');

  // 正文区域与原图逐像素一致
  for (let y = 0; y < page.height; y += 37) {
    for (let x = 0; x < page.width; x += 29) {
      const from = (y * page.width + x) * 4;
      const to = (y * tagged.width + x + margin) * 4;
      assert.equal(tagged.data[to], page.data[from], `正文像素被改动：(${x},${y})`);
    }
  }
});

test('标签图能编码回 JPEG，解码后尺寸一致', () => {
  const page = syntheticPage();
  const tagged = renderLineTags(page, analyzeLines(page));
  const decoded = decodeImage(encodeJpeg(tagged, 88));
  assert.ok(decoded, '编码结果应能解码');
  assert.equal(decoded.width, tagged.width);
  assert.equal(decoded.height, tagged.height);
});

test('解码：非 JPEG 数据直接拒绝，不抛异常', () => {
  assert.equal(decodeImage(Buffer.from('not an image')), null);
  assert.equal(decodeImage(null), null);
});

test('按行号换算：匹配可靠时框在错误片段那一小段', () => {
  const page = syntheticPage();
  const geometry = analyzeLines(page);
  const line = geometry.lines[3];
  const errors = [{ text: 'brown fox', fix: 'brown foxes', type: '语法' }];
  const model = {
    items: [{
      i: 0,
      line: 4,
      text: 'the quick brown fox jumps over the lazy dog',
      before: 'the quick',
      match: 'brown fox',
      found: true
    }]
  };
  const located = mapLineItems(model, errors, geometry);
  assert.equal(located.locatedCount, 1);
  assert.equal(located.coarseCount, 0, '文字对得上时应落在词级');

  const box = located.items[0];
  const lineLeft = line.x0 / geometry.width;
  const lineRight = line.x1 / geometry.width;
  assert.ok(box.x >= lineLeft - 0.01 && box.x + box.w <= lineRight + 0.01, '框不能跑到这一行外面');
  const center = box.x + box.w / 2;
  const lineCenter = (lineLeft + lineRight) / 2;
  assert.ok(center > lineLeft && center < lineCenter, '错误在句子前半段，框应该在行左半侧');
  // 纵向要落在第 4 行的上下沿之间
  const top = line.top[0] / geometry.height;
  const bottom = line.bottom[0] / geometry.height;
  assert.ok(box.y >= top - 0.01 && box.y + box.h <= bottom + 0.015, '纵向要贴着这一行');
});

test('按行号换算：文字对不上时退成整行标注并单独计数', () => {
  const page = syntheticPage();
  const geometry = analyzeLines(page);
  const errors = [{ text: 'zzz qqq', fix: '', type: '拼写' }];
  const model = {
    items: [{
      i: 0,
      line: 2,
      text: 'the quick brown fox jumps over the lazy dog',
      before: '',
      match: 'zzz qqq',
      found: true
    }]
  };
  const located = mapLineItems(model, errors, geometry);
  assert.equal(located.locatedCount, 1);
  assert.equal(located.coarseCount, 1, '需要老师核对时应计入 coarse');
  const line = geometry.lines[1];
  assert.ok(Math.abs(located.items[0].x - line.x0 / geometry.width) < 0.02, '整行标注应贴着行的左端');
});

test('按行号换算：行号越界或模型说找不到时记为未找到', () => {
  const page = syntheticPage();
  const geometry = analyzeLines(page);
  const errors = [{ text: 'a', fix: '', type: '' }, { text: 'b', fix: '', type: '' }];
  const model = {
    items: [
      { i: 0, line: 999, text: 'x', before: '', match: 'a', found: true },
      { i: 1, line: 1, text: 'x', before: '', match: 'b', found: false }
    ]
  };
  const located = mapLineItems(model, errors, geometry);
  assert.equal(located.locatedCount, 0);
  assert.equal(located.missedCount, 2);
  assert.equal(located.items[0].found, false);
  assert.equal(located.items[1].found, false);
});
