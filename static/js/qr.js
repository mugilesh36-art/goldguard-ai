/*
 * Minimal zero-dependency QR Code generator (Byte mode, ECC-L, Versions 1..6)
 * Produces real, scannable ISO/IEC 18004 QR matrices rendered onto Canvas.
 */
(function (global) {
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = data.slice().concat(new Array(ecLen).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Version table for ECC Level L (single block versions 1..5, 2 blocks for version 6)
  const VERSIONS = [
    null,
    { size: 21, dataBytes: 19, ecBytes: 7, align: [] },
    { size: 25, dataBytes: 34, ecBytes: 10, align: [18] },
    { size: 29, dataBytes: 55, ecBytes: 15, align: [22] },
    { size: 33, dataBytes: 80, ecBytes: 20, align: [26] },
    { size: 37, dataBytes: 108, ecBytes: 26, align: [30] },
    { size: 41, dataBytes: 136, ecBytes: 36, align: [34] },
  ];

  function encodeQRMatrix(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    // Pick smallest version up to 6
    let ver = 1;
    while (ver <= 6 && bytes.length + 2 > VERSIONS[ver].dataBytes) ver++;
    if (ver > 6) {
      // Truncate cleanly if extremely long payload
      bytes.length = VERSIONS[6].dataBytes - 2;
      ver = 6;
    }

    const spec = VERSIONS[ver];
    const size = spec.size;
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, 8);
    bytes.forEach((b) => pushBits(b, 8));

    const maxBits = spec.dataBytes * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data.push(b);
    }
    const pads = [0xec, 0x11];
    let p = 0;
    while (data.length < spec.dataBytes) {
      data.push(pads[p++ % 2]);
    }

    let codewords;
    if (ver < 6) {
      codewords = data.concat(rsRemainder(data, spec.ecBytes));
    } else {
      // Version 6-L: 2 blocks of 68 data + 18 EC each
      const b1 = data.slice(0, 68), b2 = data.slice(68, 136);
      const e1 = rsRemainder(b1, 18), e2 = rsRemainder(b2, 18);
      codewords = [];
      for (let i = 0; i < 68; i++) { codewords.push(b1[i], b2[i]); }
      for (let i = 0; i < 18; i++) { codewords.push(e1[i], e2[i]); }
    }

    const grid = Array.from({ length: size }, () => new Array(size).fill(null));
    const fixed = Array.from({ length: size }, () => new Array(size).fill(false));

    function setMod(r, c, val, isFixed = true) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        grid[r][c] = val ? 1 : 0;
        if (isFixed) fixed[r][c] = true;
      }
    }

    function drawFinder(r0, c0) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const onRing = r === 0 || r === 6 || c === 0 || c === 6;
          const inInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          setMod(r0 + r, c0 + c, inOuter && (onRing || inInner), true);
        }
      }
    }

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    spec.align.forEach((pos) => {
      const coords = [6, pos];
      coords.forEach((r) => {
        coords.forEach((c) => {
          if (fixed[r][c]) return;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
              setMod(r + dr, c + dc, dark, true);
            }
          }
        });
      });
    });

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!fixed[6][i]) setMod(6, i, i % 2 === 0, true);
      if (!fixed[i][6]) setMod(i, 6, i % 2 === 0, true);
    }

    // Dark module & reserve format info
    setMod(size - 8, 8, 1, true);
    for (let i = 0; i < 9; i++) {
      if (!fixed[8][i]) fixed[8][i] = true;
      if (!fixed[i][8]) fixed[i][8] = true;
    }
    for (let i = size - 8; i < size; i++) {
      fixed[8][i] = true;
      fixed[i][8] = true;
    }

    // Place data bits with mask 0: (r + c) % 2 === 0
    const bitStream = [];
    codewords.forEach((byte) => {
      for (let i = 7; i >= 0; i--) bitStream.push((byte >> i) & 1);
    });

    let bIdx = 0;
    let dir = -1;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const row = dir === -1 ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!fixed[row][c]) {
            const bit = bIdx < bitStream.length ? bitStream[bIdx++] : 0;
            const masked = ((row + c) % 2 === 0) ? (bit ^ 1) : bit;
            grid[row][c] = masked;
          }
        }
      }
      dir *= -1;
    }

    // Format info for ECC-L (01) + Mask 0 (000) => 15-bit BCH + XOR 0x5412 = 0x77c4 (111011111000100)
    const fmt = 0x77c4;
    const fmtBits = [];
    for (let i = 14; i >= 0; i--) fmtBits.push((fmt >> i) & 1);

    const pos1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    const pos2 = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
      [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5],
      [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    for (let i = 0; i < 15; i++) {
      grid[pos1[i][0]][pos1[i][1]] = fmtBits[i];
      grid[pos2[i][0]][pos2[i][1]] = fmtBits[i];
    }

    return grid;
  }

  global.renderQRCodeCanvas = function (canvas, text, pxSize = 180) {
    if (!canvas) return;
    const matrix = encodeQRMatrix(text);
    const n = matrix.length;
    const quiet = 2;
    const scale = Math.max(2, Math.floor(pxSize / (n + quiet * 2)));
    const actual = (n + quiet * 2) * scale;
    canvas.width = actual;
    canvas.height = actual;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, actual, actual);
    ctx.fillStyle = "#0A2540";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
  };
})(window);
