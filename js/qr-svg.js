/* ==========================================================================
   StrictAI Zero-Dependency SVG QR Code Encoder (Byte Mode, EC Level M)
   Supports QR Versions 1-6 (primarily Version 2/3/4 for APK download URLs).
   Exposes window.StrictQrSvg = { renderSvgElement(text, options), generateMatrix(text) }.
   Zero emojis, zero external CDN dependencies.
   ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.StrictQrSvg = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /* ISO/IEC 18004 EC Level M parameters for Versions 1-6 */
  var VERSION_SPECS = [
    null,
    { version: 1, size: 21, total: 26, data: 16, ecPerBlock: 10, blocks: 1, dataPerBlock: 16, align: [] },
    { version: 2, size: 25, total: 44, data: 28, ecPerBlock: 16, blocks: 1, dataPerBlock: 28, align: [6, 18] },
    { version: 3, size: 29, total: 70, data: 44, ecPerBlock: 26, blocks: 1, dataPerBlock: 44, align: [6, 22] },
    { version: 4, size: 33, total: 100, data: 64, ecPerBlock: 18, blocks: 2, dataPerBlock: 32, align: [6, 26] },
    { version: 5, size: 37, total: 134, data: 86, ecPerBlock: 24, blocks: 2, dataPerBlock: 43, align: [6, 30] },
    { version: 6, size: 41, total: 172, data: 108, ecPerBlock: 16, blocks: 4, dataPerBlock: 27, align: [6, 34] }
  ];

  /* GF(256) with primitive polynomial 0x11d (x^8 + x^4 + x^3 + x^2 + 1) */
  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  (function initGaloisTables() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_EXP[i + 255] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    GF_LOG[0] = 0;
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function buildRsGenerator(degree) {
    var poly = [1];
    for (var i = 0; i < degree; i++) {
      var next = new Array(poly.length + 1);
      for (var k = 0; k < next.length; k++) next[k] = 0;
      var root = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function computeRsEc(dataBytes, ecCount) {
    var gen = buildRsGenerator(ecCount);
    var buf = new Array(dataBytes.length + ecCount);
    for (var i = 0; i < buf.length; i++) {
      buf[i] = i < dataBytes.length ? dataBytes[i] : 0;
    }
    for (var j = 0; j < dataBytes.length; j++) {
      var factor = buf[j];
      if (factor !== 0) {
        for (var k = 0; k < gen.length; k++) {
          buf[j + k] ^= gfMul(gen[k], factor);
        }
      }
    }
    return buf.slice(dataBytes.length);
  }

  function encodeUtf8Bytes(str) {
    var input = String(str === undefined || str === null ? '' : str);
    if (typeof TextEncoder !== 'undefined') {
      return Array.prototype.slice.call(new TextEncoder().encode(input));
    }
    var out = [];
    for (var i = 0; i < input.length; i++) {
      var code = input.charCodeAt(i);
      if (code < 0x80) {
        out.push(code);
      } else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
        var next = input.charCodeAt(++i);
        var cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
        out.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      }
    }
    return out;
  }

  function pickVersionSpec(byteLength) {
    for (var v = 1; v < VERSION_SPECS.length; v++) {
      var spec = VERSION_SPECS[v];
      /* Byte mode overhead: 4-bit mode + 8-bit count = 12 bits (2 bytes ceil) */
      if (byteLength * 8 + 12 <= spec.data * 8) {
        return spec;
      }
    }
    throw new Error('QR payload exceeds supported Version 1-6 capacity (' + byteLength + ' bytes)');
  }

  function pushBits(bits, val, len) {
    for (var i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  }

  function buildCodewords(bytes, spec) {
    var bits = [];
    var capacityBits = spec.data * 8;

    /* Mode 0100 (Byte) + 8-bit character count */
    pushBits(bits, 0x4, 4);
    pushBits(bits, bytes.length, 8);
    for (var i = 0; i < bytes.length; i++) {
      pushBits(bits, bytes[i], 8);
    }

    /* Terminator (up to 4 zero bits) */
    var term = Math.min(4, capacityBits - bits.length);
    pushBits(bits, 0, term);

    /* Pad to byte boundary */
    while (bits.length % 8 !== 0) bits.push(0);

    /* Pad codewords 0xEC, 0x11 */
    var padIdx = 0;
    while (bits.length < capacityBits) {
      pushBits(bits, padIdx % 2 === 0 ? 0xec : 0x11, 8);
      padIdx++;
    }

    var dataCodewords = [];
    for (var b = 0; b < bits.length; b += 8) {
      var byteVal = 0;
      for (var k = 0; k < 8; k++) {
        byteVal = (byteVal << 1) | bits[b + k];
      }
      dataCodewords.push(byteVal);
    }

    /* Split into blocks, compute RS EC, and interleave */
    var dataBlocks = [];
    var ecBlocks = [];
    var offset = 0;
    for (var blk = 0; blk < spec.blocks; blk++) {
      var slice = dataCodewords.slice(offset, offset + spec.dataPerBlock);
      offset += spec.dataPerBlock;
      dataBlocks.push(slice);
      ecBlocks.push(computeRsEc(slice, spec.ecPerBlock));
    }

    var finalBytes = [];
    for (var d = 0; d < spec.dataPerBlock; d++) {
      for (var bd = 0; bd < spec.blocks; bd++) {
        finalBytes.push(dataBlocks[bd][d]);
      }
    }
    for (var e = 0; e < spec.ecPerBlock; e++) {
      for (var be = 0; be < spec.blocks; be++) {
        finalBytes.push(ecBlocks[be][e]);
      }
    }

    var finalBits = [];
    for (var fb = 0; fb < finalBytes.length; fb++) {
      pushBits(finalBits, finalBytes[fb], 8);
    }
    return finalBits;
  }

  function createGrid(size, fillVal) {
    var grid = new Array(size);
    for (var r = 0; r < size; r++) {
      grid[r] = new Array(size);
      for (var c = 0; c < size; c++) {
        grid[r][c] = fillVal;
      }
    }
    return grid;
  }

  function setFinderPattern(modules, isFunc, top, left) {
    var size = modules.length;
    for (var dr = -1; dr <= 7; dr++) {
      for (var dc = -1; dc <= 7; dc++) {
        var r = top + dr;
        var c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        isFunc[r][c] = true;
        if (dr === -1 || dr === 7 || dc === -1 || dc === 7) {
          modules[r][c] = 0;
        } else {
          var dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          modules[r][c] = dist === 2 ? 0 : 1;
        }
      }
    }
  }

  function setAlignmentPattern(modules, isFunc, centerR, centerC) {
    for (var dr = -2; dr <= 2; dr++) {
      for (var dc = -2; dc <= 2; dc++) {
        var r = centerR + dr;
        var c = centerC + dc;
        isFunc[r][c] = true;
        var dist = Math.max(Math.abs(dr), Math.abs(dc));
        modules[r][c] = dist === 1 ? 0 : 1;
      }
    }
  }

  function computeFormatBits(maskIdx) {
    /* EC Level M = 0b00 */
    var data = maskIdx & 0x7;
    var rem = data << 10;
    var gen = 0x537;
    for (var i = 14; i >= 10; i--) {
      if ((rem >> i) & 1) {
        rem ^= gen << (i - 10);
      }
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function drawFormatInfo(modules, isFunc, maskIdx) {
    var size = modules.length;
    var fmt = computeFormatBits(maskIdx);
    var coordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    var coordsB = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
      [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
      [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
    ];

    for (var i = 0; i < 15; i++) {
      var bit = (fmt >> (14 - i)) & 1;
      var a = coordsA[i];
      var b = coordsB[i];
      isFunc[a[0]][a[1]] = true;
      isFunc[b[0]][b[1]] = true;
      modules[a[0]][a[1]] = bit;
      modules[b[0]][b[1]] = bit;
    }
  }

  function setupFunctionModules(spec) {
    var size = spec.size;
    var modules = createGrid(size, 0);
    var isFunc = createGrid(size, false);

    setFinderPattern(modules, isFunc, 0, 0);
    setFinderPattern(modules, isFunc, 0, size - 7);
    setFinderPattern(modules, isFunc, size - 7, 0);

    /* Timing patterns */
    for (var i = 8; i < size - 8; i++) {
      var val = i % 2 === 0 ? 1 : 0;
      isFunc[6][i] = true;
      modules[6][i] = val;
      isFunc[i][6] = true;
      modules[i][6] = val;
    }

    /* Dark module */
    isFunc[size - 8][8] = true;
    modules[size - 8][8] = 1;

    /* Alignment patterns */
    for (var rIdx = 0; rIdx < spec.align.length; rIdx++) {
      for (var cIdx = 0; cIdx < spec.align.length; cIdx++) {
        var cr = spec.align[rIdx];
        var cc = spec.align[cIdx];
        if (
          (cr <= 8 && cc <= 8) ||
          (cr <= 8 && cc >= size - 9) ||
          (cr >= size - 9 && cc <= 8)
        ) {
          continue;
        }
        setAlignmentPattern(modules, isFunc, cr, cc);
      }
    }

    /* Reserve format info coordinates */
    drawFormatInfo(modules, isFunc, 0);

    return { modules: modules, isFunc: isFunc };
  }

  function placeDataBits(modules, isFunc, dataBits) {
    var size = modules.length;
    var bitIdx = 0;
    var up = true;

    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right--;
      for (var step = 0; step < size; step++) {
        var r = up ? size - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = right - dx;
          if (!isFunc[r][c]) {
            modules[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
          }
        }
      }
      up = !up;
    }
  }

  function maskBit(maskIdx, r, c) {
    switch (maskIdx) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function cloneAndMask(baseModules, isFunc, maskIdx) {
    var size = baseModules.length;
    var out = createGrid(size, 0);
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        var v = baseModules[r][c];
        if (!isFunc[r][c] && maskBit(maskIdx, r, c)) {
          v ^= 1;
        }
        out[r][c] = v;
      }
    }
    drawFormatInfo(out, isFunc, maskIdx);
    return out;
  }

  function scoreFinderRun(line) {
    var penalty = 0;
    for (var i = 0; i <= line.length - 11; i++) {
      /* 10111010000 or 00001011101 */
      var p1 =
        line[i] === 1 && line[i + 1] === 0 && line[i + 2] === 1 && line[i + 3] === 1 &&
        line[i + 4] === 1 && line[i + 5] === 0 && line[i + 6] === 1 && line[i + 7] === 0 &&
        line[i + 8] === 0 && line[i + 9] === 0 && line[i + 10] === 0;
      var p2 =
        line[i] === 0 && line[i + 1] === 0 && line[i + 2] === 0 && line[i + 3] === 0 &&
        line[i + 4] === 1 && line[i + 5] === 0 && line[i + 6] === 1 && line[i + 7] === 1 &&
        line[i + 8] === 1 && line[i + 9] === 0 && line[i + 10] === 1;
      if (p1 || p2) penalty += 40;
    }
    return penalty;
  }

  function computePenalty(matrix) {
    var size = matrix.length;
    var penalty = 0;
    var darkCount = 0;

    /* N1 (runs >= 5) + N3 (finder-like) along rows and cols */
    for (var r = 0; r < size; r++) {
      var rowRun = 1;
      var colRun = 1;
      var colArr = new Array(size);
      colArr[0] = matrix[0][r];
      if (matrix[r][0] === 1) darkCount++;

      for (var c = 1; c < size; c++) {
        if (matrix[r][c] === 1) darkCount++;
        if (matrix[r][c] === matrix[r][c - 1]) {
          rowRun++;
        } else {
          if (rowRun >= 5) penalty += 3 + (rowRun - 5);
          rowRun = 1;
        }

        colArr[c] = matrix[c][r];
        if (matrix[c][r] === matrix[c - 1][r]) {
          colRun++;
        } else {
          if (colRun >= 5) penalty += 3 + (colRun - 5);
          colRun = 1;
        }
      }
      if (rowRun >= 5) penalty += 3 + (rowRun - 5);
      if (colRun >= 5) penalty += 3 + (colRun - 5);
      penalty += scoreFinderRun(matrix[r]);
      penalty += scoreFinderRun(colArr);
    }

    /* N2 (2x2 same color blocks) */
    for (var y = 0; y < size - 1; y++) {
      for (var x = 0; x < size - 1; x++) {
        var v = matrix[y][x];
        if (matrix[y][x + 1] === v && matrix[y + 1][x] === v && matrix[y + 1][x + 1] === v) {
          penalty += 3;
        }
      }
    }

    /* N4 (dark ratio deviation from 50%) */
    var total = size * size;
    var pct = (darkCount * 100) / total;
    var prev5 = Math.floor(pct / 5) * 5;
    var next5 = Math.ceil(pct / 5) * 5;
    penalty += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

    return penalty;
  }

  function generateMatrix(text) {
    var bytes = encodeUtf8Bytes(text);
    var spec = pickVersionSpec(bytes.length);
    var dataBits = buildCodewords(bytes, spec);
    var layout = setupFunctionModules(spec);
    placeDataBits(layout.modules, layout.isFunc, dataBits);

    var bestMatrix = null;
    var bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      var candidate = cloneAndMask(layout.modules, layout.isFunc, mask);
      var score = computePenalty(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestMatrix = candidate;
      }
    }
    return bestMatrix;
  }

  function buildSvgPathData(matrix, quietZone) {
    var size = matrix.length;
    var parts = [];
    for (var r = 0; r < size; r++) {
      for (var c = 0; c < size; c++) {
        if (matrix[r][c] === 1) {
          parts.push('M' + (c + quietZone) + ',' + (r + quietZone) + 'h1v1h-1z');
        }
      }
    }
    return parts.join('');
  }

  function renderSvgElement(text, options) {
    if (typeof document === 'undefined' || !document.createElementNS) {
      throw new Error('renderSvgElement requires a DOM document');
    }
    var opts = options || {};
    var quietZone = typeof opts.margin === 'number' && opts.margin >= 0 ? Math.floor(opts.margin) : 4;
    var matrix = generateMatrix(text);
    var totalSize = matrix.length + quietZone * 2;

    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('xmlns', ns);
    svg.setAttribute('viewBox', '0 0 ' + totalSize + ' ' + totalSize);
    svg.setAttribute('role', 'img');
    svg.setAttribute(
      'aria-label',
      opts.ariaLabel || 'QR-код для завантаження StrictAI APK'
    );
    svg.setAttribute('shape-rendering', 'crispEdges');

    if (opts.size) {
      svg.setAttribute('width', String(opts.size));
      svg.setAttribute('height', String(opts.size));
    }
    if (opts.className) {
      svg.setAttribute('class', String(opts.className));
    }

    var bg = document.createElementNS(ns, 'rect');
    bg.setAttribute('width', String(totalSize));
    bg.setAttribute('height', String(totalSize));
    bg.setAttribute('fill', opts.lightColor || '#FFFFFF');

    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', buildSvgPathData(matrix, quietZone));
    path.setAttribute('fill', opts.darkColor || '#09090B');

    svg.appendChild(bg);
    svg.appendChild(path);
    return svg;
  }

  return {
    generateMatrix: generateMatrix,
    renderSvgElement: renderSvgElement
  };
});
