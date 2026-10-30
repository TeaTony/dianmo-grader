'use strict';

(function () {
  const Z = window.ZXing;
  const FORMATS = [
    'CODE_128', 'CODE_39', 'CODE_93', 'QR_CODE', 'EAN_13', 'EAN_8',
    'UPC_A', 'UPC_E', 'ITF', 'DATA_MATRIX', 'AZTEC', 'PDF_417'
  ];

  function validBarcodeValue(value) {
    const text = String(value || '').trim();
    return /^[\x20-\x7E]+$/.test(text) && text.indexOf('-') === -1 && text.length <= 32;
  }

  function valueForPage(studentId, page, pageCount) {
    const id = String(studentId || '').trim();
    if (!id) return '';
    if (Number(pageCount) <= 1) return id;
    return id + '-' + Math.max(1, Number(page) || 1);
  }

  function parseValue(value) {
    const text = String(value || '').trim();
    const match = /^(.*)-(\d+)$/.exec(text);
    if (match && match[1] && match[1].indexOf('-') === -1) {
      return { studentId: match[1], page: Number(match[2]) || 1, raw: text };
    }
    return { studentId: text, page: 1, raw: text };
  }

  function matrixToCanvas(matrix, scale) {
    const factor = Math.max(1, Number(scale) || 2);
    const canvas = document.createElement('canvas');
    canvas.width = matrix.getWidth() * factor;
    canvas.height = matrix.getHeight() * factor;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (let y = 0; y < matrix.getHeight(); y++) {
      for (let x = 0; x < matrix.getWidth(); x++) {
        if (matrix.get(x, y)) ctx.fillRect(x * factor, y * factor, factor, factor);
      }
    }
    return canvas;
  }

  function encodeCode128(value, width, height) {
    if (window.JsBarcode) {
      if (!validBarcodeValue(value)) throw new Error('学号含不支持的字符或过长');
      const canvas = document.createElement('canvas');
      window.JsBarcode(canvas, String(value), {
        format: 'CODE128',
        width: Math.max(1, Math.round((width || 520) / 220)),
        height: height || 90,
        displayValue: false,
        margin: 4,
        background: '#ffffff',
        lineColor: '#000000'
      });
      return canvas.toDataURL('image/png');
    }
    if (!Z || !Z.MultiFormatWriter || !Z.BarcodeFormat) throw new Error('条码组件未加载');
    if (!validBarcodeValue(value)) throw new Error('学号含不支持的字符或过长');
    const writer = new Z.MultiFormatWriter();
    const hints = new Map();
    if (Z.EncodeHintType && Z.EncodeHintType.MARGIN !== undefined) hints.set(Z.EncodeHintType.MARGIN, 0);
    const matrix = writer.encode(String(value), Z.BarcodeFormat.CODE_128, width || 520, height || 90, hints);
    return matrixToCanvas(matrix, 2).toDataURL('image/png');
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = src;
    });
  }

  function renderVariant(img, rotation, cropName) {
    const maxSide = 2200;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const rotated = rotation === 90 || rotation === 270;
    const canvas = document.createElement('canvas');
    canvas.width = rotated ? h : w;
    canvas.height = rotated ? w : h;
    const ctx = canvas.getContext('2d');
    ctx.save();
    if (rotation === 90) { ctx.translate(canvas.width, 0); ctx.rotate(Math.PI / 2); }
    else if (rotation === 180) { ctx.translate(canvas.width, canvas.height); ctx.rotate(Math.PI); }
    else if (rotation === 270) { ctx.translate(0, canvas.height); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(img, 0, 0, w, h);
    ctx.restore();

    let sx = 0, sy = 0, sw = canvas.width, sh = canvas.height;
    if (cropName === 'top') { sh = Math.round(canvas.height * 0.42); }
    else if (cropName === 'middle') { sy = Math.round(canvas.height * 0.25); sh = Math.round(canvas.height * 0.5); }
    else if (cropName === 'bottom') { sy = Math.round(canvas.height * 0.58); sh = canvas.height - sy; }
    else if (cropName === 'center-wide') {
      sx = Math.round(canvas.width * 0.08); sy = Math.round(canvas.height * 0.12);
      sw = Math.round(canvas.width * 0.84); sh = Math.round(canvas.height * 0.76);
    }
    if (sw === canvas.width && sh === canvas.height) return canvas;
    const out = document.createElement('canvas');
    out.width = sw; out.height = sh;
    out.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return out;
  }

  async function decodeFile(file) {
    if (!Z || !Z.BrowserMultiFormatReader) throw new Error('条码识别组件未加载');
    if (!file || !/^image\//.test(file.type || '')) throw new Error('请选择图片文件');
    const dataUrl = await readFileAsDataUrl(file);
    const img = await loadImage(dataUrl);
    const hints = new Map();
    if (Z.DecodeHintType && Z.DecodeHintType.TRY_HARDER !== undefined) hints.set(Z.DecodeHintType.TRY_HARDER, true);
    if (Z.DecodeHintType && Z.DecodeHintType.POSSIBLE_FORMATS !== undefined && Z.BarcodeFormat) {
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, FORMATS.map((name) => Z.BarcodeFormat[name]).filter(Boolean));
    }
    const reader = new Z.BrowserMultiFormatReader(hints, 30);
    const rotations = [0, 90, 180, 270];
    const crops = ['full', 'top', 'middle', 'bottom', 'center-wide'];
    for (const rotation of rotations) {
      for (const cropName of crops) {
        const canvas = renderVariant(img, rotation, cropName);
        try {
          const result = await reader.decodeFromImageUrl(canvas.toDataURL('image/png'));
          const value = result && result.getText && result.getText();
          if (value) {
            return {
              success: true,
              value: String(value),
              format: result.getBarcodeFormat ? String(result.getBarcodeFormat()) : '',
              rotation,
              crop: cropName,
              previewUrl: dataUrl,
              parsed: parseValue(value)
            };
          }
        } catch (_) { /* try next variant */ }
      }
    }
    return { success: false, value: '', previewUrl: dataUrl, error: '未检测到条码' };
  }

  async function decodeFiles(files, onProgress) {
    const list = Array.from(files || []);
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (onProgress) onProgress(i, list.length, list[i]);
      try {
        const data = await decodeFile(list[i]);
        out.push(Object.assign({ fileName: list[i].name, file: list[i] }, data));
      } catch (err) {
        out.push({ fileName: list[i].name, file: list[i], success: false, error: String(err.message || err) });
      }
      if (onProgress) onProgress(i + 1, list.length, list[i]);
    }
    return out;
  }

  window.DianmoBarcode = {
    available: !!Z,
    validBarcodeValue,
    valueForPage,
    parseValue,
    encodeCode128,
    decodeFile,
    decodeFiles
  };
})();
