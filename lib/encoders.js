// Hand-written encoders, no dependencies: GIF, BMP, ICO, TIFF, PDF, SVG.
// Everything runs locally.

// ---------- helpers ----------

class ByteWriter {
  constructor(size = 1 << 16) { this.buf = new Uint8Array(size); this.len = 0; }
  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const nb = new Uint8Array(cap); nb.set(this.buf.subarray(0, this.len)); this.buf = nb;
  }
  u8(v) { this.ensure(1); this.buf[this.len++] = v & 255; }
  u16(v) { this.ensure(2); this.buf[this.len++] = v & 255; this.buf[this.len++] = (v >>> 8) & 255; }
  u32(v) { this.ensure(4); for (let i = 0; i < 4; i++) this.buf[this.len++] = (v >>> (8 * i)) & 255; }
  bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
  ascii(s) { for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i)); }
  result() { return this.buf.slice(0, this.len); }
}

export function hasAlpha(imageData) {
  const d = imageData.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return true;
  return false;
}

export async function deflate(bytes) {
  // 'deflate' = zlib format (RFC 1950), which PDF FlateDecode expects.
  const cs = new CompressionStream('deflate');
  const stream = new Blob([bytes]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function bytesToBase64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}

// ---------- BMP ----------

export function encodeBMP(imageData) {
  const { width: w, height: h, data } = imageData;
  const alpha = hasAlpha(imageData);
  const out = new ByteWriter(54 + w * h * 4 + 128);
  if (!alpha) {
    const rowSize = Math.ceil((w * 3) / 4) * 4;
    const imgSize = rowSize * h;
    out.ascii('BM'); out.u32(54 + imgSize); out.u32(0); out.u32(54);
    out.u32(40); out.u32(w); out.u32(h); out.u16(1); out.u16(24); out.u32(0);
    out.u32(imgSize); out.u32(3780); out.u32(3780); out.u32(0); out.u32(0);
    const row = new Uint8Array(rowSize);
    for (let y = h - 1; y >= 0; y--) {
      let o = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        row[o++] = data[i + 2]; row[o++] = data[i + 1]; row[o++] = data[i];
      }
      out.bytes(row);
    }
  } else {
    // BITMAPV4HEADER, 32 bpp with alpha channel (BI_BITFIELDS)
    const imgSize = w * h * 4;
    const off = 14 + 108;
    out.ascii('BM'); out.u32(off + imgSize); out.u32(0); out.u32(off);
    out.u32(108); out.u32(w); out.u32(h); out.u16(1); out.u16(32); out.u32(3);
    out.u32(imgSize); out.u32(3780); out.u32(3780); out.u32(0); out.u32(0);
    out.u32(0x00ff0000); out.u32(0x0000ff00); out.u32(0x000000ff); out.u32(0xff000000);
    out.u32(0x73524742); // 'sRGB'
    for (let i = 0; i < 12; i++) out.u32(0); // endpoints (36) + gamma (12)
    const row = new Uint8Array(w * 4);
    for (let y = h - 1; y >= 0; y--) {
      let o = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        row[o++] = data[i + 2]; row[o++] = data[i + 1]; row[o++] = data[i]; row[o++] = data[i + 3];
      }
      out.bytes(row);
    }
  }
  return new Blob([out.result()], { type: 'image/bmp' });
}

// ---------- ICO (embedded PNGs, several sizes) ----------

export function encodeICO(pngEntries) {
  // pngEntries: [{ size, bytes: Uint8Array }]
  const n = pngEntries.length;
  const out = new ByteWriter();
  out.u16(0); out.u16(1); out.u16(n);
  let offset = 6 + 16 * n;
  for (const e of pngEntries) {
    out.u8(e.size >= 256 ? 0 : e.size); out.u8(e.size >= 256 ? 0 : e.size);
    out.u8(0); out.u8(0); out.u16(1); out.u16(32);
    out.u32(e.bytes.length); out.u32(offset);
    offset += e.bytes.length;
  }
  for (const e of pngEntries) out.bytes(e.bytes);
  return new Blob([out.result()], { type: 'image/x-icon' });
}

// ---------- TIFF (uncompressed: lossless, maximum compatibility) ----------

export function encodeTIFF(imageData) {
  const { width: w, height: h, data } = imageData;
  const alpha = hasAlpha(imageData);
  const spp = alpha ? 4 : 3;
  const pixelBytes = w * h * spp;

  const entries = []; // [tag, type, count, valueOrOffsetFn]
  const SHORT = 3, LONG = 4, RATIONAL = 5;
  const nEntries = alpha ? 14 : 13;
  const ifdSize = 2 + nEntries * 12 + 4;
  let extra = 8 + ifdSize;
  const bpsOff = extra; extra += spp * 2;
  const xresOff = extra; extra += 8;
  const yresOff = extra; extra += 8;
  if (extra % 2) extra++;
  const dataOff = extra;

  entries.push([256, LONG, 1, w]);
  entries.push([257, LONG, 1, h]);
  entries.push([258, SHORT, spp, bpsOff]);
  entries.push([259, SHORT, 1, 1]);
  entries.push([262, SHORT, 1, 2]);
  entries.push([273, LONG, 1, dataOff]);
  entries.push([277, SHORT, 1, spp]);
  entries.push([278, LONG, 1, h]);
  entries.push([279, LONG, 1, pixelBytes]);
  entries.push([282, RATIONAL, 1, xresOff]);
  entries.push([283, RATIONAL, 1, yresOff]);
  entries.push([284, SHORT, 1, 1]);
  entries.push([296, SHORT, 1, 2]);
  if (alpha) entries.push([338, SHORT, 1, 2]); // unassociated (straight) alpha

  const out = new ByteWriter(dataOff + pixelBytes);
  out.ascii('II'); out.u16(42); out.u32(8);
  out.u16(entries.length);
  for (const [tag, type, count, val] of entries) {
    out.u16(tag); out.u16(type); out.u32(count);
    if (type === SHORT && count === 1) { out.u16(val); out.u16(0); }
    else out.u32(val);
  }
  out.u32(0);
  for (let i = 0; i < spp; i++) out.u16(8);
  out.u32(72); out.u32(1); out.u32(72); out.u32(1);
  while (out.len < dataOff) out.u8(0);
  if (alpha) {
    out.bytes(data);
  } else {
    const rgb = new Uint8Array(pixelBytes);
    for (let i = 0, j = 0; i < data.length; i += 4) { rgb[j++] = data[i]; rgb[j++] = data[i + 1]; rgb[j++] = data[i + 2]; }
    out.bytes(rgb);
  }
  return new Blob([out.result()], { type: 'image/tiff' });
}

// ---------- GIF (median-cut quantization + dithering + LZW) ----------

function buildPalette(imageData, maxColors) {
  const d = imageData.data;
  // Do the exact colors fit?
  const exact = new Map();
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
    if (!exact.has(key)) {
      exact.set(key, exact.size);
      if (exact.size > maxColors) break;
    }
  }
  if (exact.size <= maxColors) {
    const pal = [];
    for (const key of exact.keys()) pal.push([(key >> 16) & 255, (key >> 8) & 255, key & 255]);
    return { palette: pal, exact };
  }

  // 5 bits/channel histogram with sums for exact averages
  const N = 1 << 15;
  const cnt = new Uint32Array(N), sr = new Float64Array(N), sg = new Float64Array(N), sb = new Float64Array(N);
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
    cnt[k]++; sr[k] += d[i]; sg[k] += d[i + 1]; sb[k] += d[i + 2];
  }
  const keys = [];
  for (let k = 0; k < N; k++) if (cnt[k]) keys.push(k);

  const makeBox = (arr) => {
    let rmin = 31, rmax = 0, gmin = 31, gmax = 0, bmin = 31, bmax = 0, total = 0;
    for (const k of arr) {
      const r = k >> 10, g = (k >> 5) & 31, b = k & 31;
      if (r < rmin) rmin = r; if (r > rmax) rmax = r;
      if (g < gmin) gmin = g; if (g > gmax) gmax = g;
      if (b < bmin) bmin = b; if (b > bmax) bmax = b;
      total += cnt[k];
    }
    const rr = rmax - rmin, gr = gmax - gmin, br = bmax - bmin;
    return { keys: arr, total, range: Math.max(rr * 1.0, gr * 1.2, br * 0.9), axis: gr * 1.2 >= rr && gr * 1.2 >= br * 0.9 ? 1 : rr >= br * 0.9 ? 0 : 2 };
  };

  const boxes = [makeBox(keys)];
  while (boxes.length < maxColors) {
    let best = -1, bestScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.keys.length < 2) continue;
      const score = b.range * Math.sqrt(b.total);
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) break;
    const box = boxes[best];
    const ax = box.axis;
    const comp = ax === 0 ? (k) => k >> 10 : ax === 1 ? (k) => (k >> 5) & 31 : (k) => k & 31;
    box.keys.sort((a, b) => comp(a) - comp(b));
    let half = box.total / 2, acc = 0, cut = 1;
    for (let i = 0; i < box.keys.length - 1; i++) {
      acc += cnt[box.keys[i]];
      if (acc >= half) { cut = i + 1; break; }
      cut = i + 1;
    }
    boxes.splice(best, 1, makeBox(box.keys.slice(0, cut)), makeBox(box.keys.slice(cut)));
  }
  const pal = boxes.map((b) => {
    let r = 0, g = 0, bl = 0, n = 0;
    for (const k of b.keys) { r += sr[k]; g += sg[k]; bl += sb[k]; n += cnt[k]; }
    return [Math.round(r / n), Math.round(g / n), Math.round(bl / n)];
  });
  return { palette: pal, exact: null };
}

function lzwEncode(indices, minCodeSize, out) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let nextCode = eoiCode + 1;
  let codeSize = minCodeSize + 1;
  const stamp = new Int32Array(4096 * 256);
  const table = new Int16Array(4096 * 256);
  let gen = 1;

  const block = new Uint8Array(256);
  let blockLen = 0;
  let cur = 0, curBits = 0;
  const flushByte = (b) => {
    block[blockLen++] = b;
    if (blockLen === 255) { out.u8(255); out.bytes(block.subarray(0, 255)); blockLen = 0; }
  };
  const emit = (code) => {
    cur |= code << curBits; curBits += codeSize;
    while (curBits >= 8) { flushByte(cur & 255); cur >>>= 8; curBits -= 8; }
  };

  out.u8(minCodeSize);
  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (stamp[key] === gen) { prefix = table[key]; continue; }
    emit(prefix);
    if (nextCode === 4096) {
      emit(clearCode);
      nextCode = eoiCode + 1; codeSize = minCodeSize + 1; gen++;
    } else {
      if (nextCode >= (1 << codeSize)) codeSize++;
      stamp[key] = gen; table[key] = nextCode++;
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoiCode);
  if (curBits > 0) flushByte(cur & 255);
  if (blockLen) { out.u8(blockLen); out.bytes(block.subarray(0, blockLen)); }
  out.u8(0);
}

export function encodeGIF(imageData, { dither = true } = {}) {
  const { width: w, height: h, data: d } = imageData;
  let transparent = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 128) { transparent = true; break; }
  const maxColors = transparent ? 255 : 256;
  const { palette, exact } = buildPalette(imageData, maxColors);
  const transIndex = transparent ? palette.length : -1;

  const nColors = palette.length + (transparent ? 1 : 0);
  let bits = 1;
  while ((1 << bits) < nColors) bits++;
  const palSize = 1 << bits;

  const indices = new Uint8Array(w * h);
  if (exact) {
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      indices[p] = d[i + 3] < 128 ? transIndex : exact.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    }
  } else {
    const pr = new Int32Array(palette.length), pg = new Int32Array(palette.length), pb = new Int32Array(palette.length);
    palette.forEach((c, i) => { pr[i] = c[0]; pg[i] = c[1]; pb[i] = c[2]; });
    const cache = new Int16Array(1 << 18).fill(-1);
    const nearest = (r, g, b) => {
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let c = cache[key];
      if (c >= 0) return c;
      let best = 0, bd = Infinity;
      for (let i = 0; i < pr.length; i++) {
        const dr = r - pr[i], dg = g - pg[i], db = b - pb[i];
        const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
        if (dist < bd) { bd = dist; best = i; }
      }
      cache[key] = best;
      return best;
    };
    if (dither) {
      let errCur = new Float32Array((w + 2) * 3), errNext = new Float32Array((w + 2) * 3);
      for (let y = 0; y < h; y++) {
        errNext.fill(0);
        for (let x = 0; x < w; x++) {
          const p = y * w + x, i = p * 4;
          if (d[i + 3] < 128) { indices[p] = transIndex; continue; }
          const e = (x + 1) * 3;
          const r = Math.min(255, Math.max(0, Math.round(d[i] + errCur[e])));
          const g = Math.min(255, Math.max(0, Math.round(d[i + 1] + errCur[e + 1])));
          const b = Math.min(255, Math.max(0, Math.round(d[i + 2] + errCur[e + 2])));
          const idx = nearest(r, g, b);
          indices[p] = idx;
          const er = r - pr[idx], eg = g - pg[idx], eb = b - pb[idx];
          errCur[e + 3] += er * 7 / 16; errCur[e + 4] += eg * 7 / 16; errCur[e + 5] += eb * 7 / 16;
          errNext[e - 3] += er * 3 / 16; errNext[e - 2] += eg * 3 / 16; errNext[e - 1] += eb * 3 / 16;
          errNext[e] += er * 5 / 16; errNext[e + 1] += eg * 5 / 16; errNext[e + 2] += eb * 5 / 16;
          errNext[e + 3] += er / 16; errNext[e + 4] += eg / 16; errNext[e + 5] += eb / 16;
        }
        const t = errCur; errCur = errNext; errNext = t;
      }
    } else {
      for (let p = 0, i = 0; p < w * h; p++, i += 4) {
        indices[p] = d[i + 3] < 128 ? transIndex : nearest(d[i], d[i + 1], d[i + 2]);
      }
    }
  }

  const out = new ByteWriter(w * h + 1024);
  out.ascii('GIF89a');
  out.u16(w); out.u16(h);
  out.u8(0x80 | (7 << 4) | (bits - 1));
  out.u8(0); out.u8(0);
  for (let i = 0; i < palSize; i++) {
    const c = palette[i] || [0, 0, 0];
    out.u8(c[0]); out.u8(c[1]); out.u8(c[2]);
  }
  if (transparent) {
    out.u8(0x21); out.u8(0xf9); out.u8(4); out.u8(0x01); out.u16(0); out.u8(transIndex); out.u8(0);
  }
  out.u8(0x2c); out.u16(0); out.u16(0); out.u16(w); out.u16(h); out.u8(0);
  lzwEncode(indices, Math.max(2, bits), out);
  out.u8(0x3b);
  return new Blob([out.result()], { type: 'image/gif' });
}

// ---------- PDF ----------

// image: { kind: 'jpeg', bytes, width, height, components } or
//        { kind: 'raw', imageData }
export async function encodePDF(image) {
  const enc = new TextEncoder();
  const chunks = [];
  let length = 0;
  const offsets = [];
  const push = (part) => {
    const b = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(b); length += b.length;
  };
  const obj = (n, dict, stream) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${dict}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };

  const w = image.kind === 'jpeg' ? image.width : image.imageData.width;
  const h = image.kind === 'jpeg' ? image.height : image.imageData.height;
  const pw = +(w * 0.75).toFixed(3), ph = +(h * 0.75).toFixed(3); // 96 dpi → points

  let imgDict, imgStream, smask = null;
  if (image.kind === 'jpeg') {
    const cs = image.components === 1 ? '/DeviceGray' : '/DeviceRGB';
    imgStream = image.bytes;
    imgDict = `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgStream.length} >>`;
  } else {
    const d = image.imageData.data;
    const rgb = new Uint8Array(w * h * 3);
    const a = new Uint8Array(w * h);
    let alpha = false;
    for (let i = 0, j = 0, k = 0; i < d.length; i += 4, k++) {
      rgb[j++] = d[i]; rgb[j++] = d[i + 1]; rgb[j++] = d[i + 2];
      a[k] = d[i + 3]; if (d[i + 3] !== 255) alpha = true;
    }
    imgStream = await deflate(rgb);
    if (alpha) smask = await deflate(a);
    imgDict = `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${imgStream.length}${smask ? ' /SMask 6 0 R' : ''} >>`;
  }

  const content = enc.encode(`q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`);

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
  obj(4, `<< /Length ${content.length} >>`, content);
  obj(5, imgDict, imgStream);
  if (smask) {
    obj(6, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${smask.length} >>`, smask);
  }
  const n = offsets.length;
  const xref = length;
  let x = `xref\n0 ${n}\n0000000000 65535 f \n`;
  for (let i = 1; i < n; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x);
  push(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}

// ---------- SVG (wrapper with the image embedded, not re-encoded) ----------

export function encodeSVG(bytes, mime, width, height) {
  const href = `data:${mime};base64,${bytesToBase64(bytes)}`;
  const svg =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
    `  <image width="${width}" height="${height}" preserveAspectRatio="none" xlink:href="${href}"/>\n` +
    `</svg>\n`;
  return new Blob([svg], { type: 'image/svg+xml' });
}
