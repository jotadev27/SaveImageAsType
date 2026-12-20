// Conversion engine: detects the source format, decodes it and re-encodes it
// into the chosen format at the best possible quality.

import { encodeBMP, encodeICO, encodeTIFF, encodeGIF, encodePDF, encodeSVG } from './encoders.js';

const MIME = {
  jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif',
  bmp: 'image/bmp', ico: 'image/x-icon', tiff: 'image/tiff', svg: 'image/svg+xml', heic: 'image/heic',
  pdf: 'application/pdf',
};
const EXT = { jpeg: 'jpg', png: 'png', gif: 'gif', webp: 'webp', avif: 'avif', bmp: 'bmp', ico: 'ico', tiff: 'tiff', svg: 'svg', heic: 'heic' };

// ---------- detection by "magic numbers" ----------

const SVG_ROOT = /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+svg[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>/]/i;

export function sniff(bytes, hintMime = '') {
  const b = bytes;
  const s = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b[0] === 0x89 && s(1, 3) === 'PNG') return 'png';
  if (b.length >= 6 && s(0, 4) === 'GIF8') return 'gif';
  if (b.length >= 12 && s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'webp';
  if (b.length >= 12 && s(4, 4) === 'ftyp') {
    const brand = s(8, 4);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) {
      // mif1 may be AVIF: look for "avif" among the compatible brands
      const head = s(8, Math.min(64, b.length - 8));
      return head.includes('avif') ? 'avif' : 'heic';
    }
  }
  if (b.length >= 2 && s(0, 2) === 'BM') return 'bmp';
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'ico';
  if (b.length >= 4 && ((s(0, 2) === 'II' && b[2] === 42) || (s(0, 2) === 'MM' && b[3] === 42))) return 'tiff';
  // SVG only if the document ROOT is <svg> (optionally after an XML prolog, comments and a DOCTYPE).
  // A page that merely contains an <svg> somewhere (e.g. HTML) is not an image.
  const head = new TextDecoder().decode(b.subarray(0, Math.min(b.length, 4096)));
  if (SVG_ROOT.test(head)) return 'svg';
  const m = (hintMime || '').toLowerCase().split(';')[0].trim();
  for (const [k, v] of Object.entries(MIME)) if (v === m) return k;
  return null;
}

// JPEG info: size, components and EXIF orientation
function jpegInfo(b) {
  let i = 2, orientation = 1, info = null;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      try { orientation = exifOrientation(b, i + 10) || 1; } catch (_) {}
    }
    if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      info = {
        height: (b[i + 5] << 8) | b[i + 6],
        width: (b[i + 7] << 8) | b[i + 8],
        components: b[i + 9],
      };
      break;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return info ? { ...info, orientation } : null;
}

function exifOrientation(b, t) {
  const le = b[t] === 0x49;
  const u16 = (o) => le ? b[t + o] | (b[t + o + 1] << 8) : (b[t + o] << 8) | b[t + o + 1];
  const u32 = (o) => le ? (b[t + o] | (b[t + o + 1] << 8) | (b[t + o + 2] << 16) | (b[t + o + 3] << 24)) >>> 0
                        : ((b[t + o] << 24) | (b[t + o + 1] << 16) | (b[t + o + 2] << 8) | b[t + o + 3]) >>> 0;
  const ifd = u32(4);
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return 1;
}

// ---------- decoding ----------

const MAX_PIXELS = 100_000_000; // 100 megapixels: protects against decompression bombs

function assertPixels(w, h) {
  if (w * h > MAX_PIXELS) throw new Error(`Image too large to convert (${w}x${h}, limit is 100 megapixels). Use "Save original" instead.`);
}

// Read width/height from the file header WITHOUT decoding, so a tiny file that
// expands to gigabytes of pixels is rejected before it can exhaust memory.
export function peekSize(b, kind) {
  const u16le = (o) => b[o] | (b[o + 1] << 8);
  const u24le = (o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  const i32le = (o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
  const u32be = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  try {
    if (kind === 'png' && b.length >= 24) return { w: u32be(16), h: u32be(20) };
    if (kind === 'gif' && b.length >= 10) return { w: u16le(6), h: u16le(8) };
    if (kind === 'jpeg') { const i = jpegInfo(b); return i ? { w: i.width, h: i.height } : null; }
    if (kind === 'bmp' && b.length >= 26) return { w: Math.abs(i32le(18)), h: Math.abs(i32le(22)) };
    if (kind === 'webp' && b.length >= 30) {
      const tag = String.fromCharCode(...b.subarray(12, 16));
      if (tag === 'VP8X') return { w: 1 + u24le(24), h: 1 + u24le(27) };
      if (tag === 'VP8 ') return { w: u16le(26) & 0x3fff, h: u16le(28) & 0x3fff };
      if (tag === 'VP8L') return { w: 1 + (b[21] | ((b[22] & 0x3f) << 8)), h: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)) };
    }
  } catch (_) { /* unknown layout: the post-decode check below still applies */ }
  return null;
}

async function decodeToCanvas(bytes, kind, mime) {
  const peek = peekSize(bytes, kind);
  if (peek) assertPixels(peek.w, peek.h);
  // Trust the sniffed type over the server's Content-Type (SVG only decodes with image/svg+xml).
  const blob = new Blob([bytes], { type: MIME[kind] || mime || '' });
  let source, w, h;
  if (kind === 'svg') {
    source = await loadImageElement(blob);
    w = source.naturalWidth; h = source.naturalHeight;
    if (!w || !h) { w = 1024; h = 1024; }
  } else {
    try {
      source = await createImageBitmap(blob, { imageOrientation: 'from-image', premultiplyAlpha: 'none' });
      w = source.width; h = source.height;
    } catch (_) {
      source = await loadImageElement(blob);
      w = source.naturalWidth; h = source.naturalHeight;
    }
  }
  assertPixels(w, h);
  if (!w || !h) throw new Error('The browser cannot decode this image' + (kind ? ` (${kind.toUpperCase()}).` : '.'));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  if (source.close) source.close();
  return canvas;
}

function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The browser cannot decode this image.')); };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode ' + type))), type, quality);
  });
}

function flatten(canvas, color) {
  const c = document.createElement('canvas');
  c.width = canvas.width; c.height = canvas.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = color || '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(canvas, 0, 0);
  return c;
}

function getImageData(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
}

// High-quality step-down resize (for ICO)
function resizeSquare(canvas, size) {
  let src = canvas;
  let sw = canvas.width, sh = canvas.height;
  const scale = Math.min(size / sw, size / sh);
  const tw = Math.max(1, Math.round(sw * scale)), th = Math.max(1, Math.round(sh * scale));
  while (sw / 2 >= tw && sh / 2 >= th) {
    const c = document.createElement('canvas');
    c.width = Math.round(sw / 2); c.height = Math.round(sh / 2);
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    src = c; sw = c.width; sh = c.height;
  }
  const out = document.createElement('canvas');
  out.width = size; out.height = size;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, Math.floor((size - tw) / 2), Math.floor((size - th) / 2), tw, th);
  return out;
}

// ---------- file name ----------

const GENERIC = /^(images?|img|photo|picture|pic|file|download|data|blob|unnamed|untitled|default|index|media|content|thumb|thumbnail|getimage|imgres|fetch|proxy|\d{1,3})$/i;

export function makeBaseName(srcUrl, pageTitle) {
  let name = '';
  try {
    const u = new URL(srcUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'file:') {
      const parts = u.pathname.split('/').filter(Boolean);
      name = decodeURIComponent(parts[parts.length - 1] || '');
      name = name.replace(/\.(jpe?g|jfif|png|gif|webp|avif|bmp|ico|tiff?|svg|heic|heif|apng)$/i, '');
    }
  } catch (_) { /* data:, blob: … */ }
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().replace(/^[._]+|[._ ]+$/g, '');
  if (!name || GENERIC.test(name) || name.length < 2) {
    const t = (pageTitle || '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[._ ]+$/, '');
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-` +
      `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    name = (t ? t + ' ' : 'image-') + stamp;
  }
  return name.slice(0, 120);
}

// ---------- main conversion ----------

/**
 * @param {Uint8Array} bytes  bytes of the original image
 * @param {string} format     jpg|jpeg|png|webp|gif|bmp|ico|tiff|svg|pdf|original
 * @param {object} settings
 * @returns {Promise<{blob: Blob, ext: string}>}
 */
export async function convertImage(bytes, format, settings, hintMime = '') {
  const kind = sniff(bytes, hintMime);
  const q = Math.max(1, Math.min(100, Number(settings.quality) || 100));
  const sameFormat =
    (format === 'jpg' || format === 'jpeg') ? kind === 'jpeg' : kind === format;

  if (format === 'original') {
    if (!kind) throw new Error('Unknown source format.');
    return { blob: new Blob([bytes], { type: MIME[kind] }), ext: EXT[kind] };
  }

  // Already in that format: keep the original bytes (zero loss).
  if (sameFormat && settings.keepOriginalWhenSame) {
    const ext = format === 'jpeg' ? 'jpeg' : format === 'jpg' ? 'jpg' : EXT[kind];
    return { blob: new Blob([bytes], { type: MIME[kind] }), ext };
  }

  // SVG output: embed the original bytes when browsers can display them.
  if (format === 'svg') {
    if (kind === 'svg') return { blob: new Blob([bytes], { type: MIME.svg }), ext: 'svg' };
    const canvas = await decodeToCanvas(bytes, kind, hintMime);
    if (['jpeg', 'png', 'gif', 'webp', 'avif'].includes(kind)) {
      return { blob: encodeSVG(bytes, MIME[kind], canvas.width, canvas.height), ext: 'svg' };
    }
    const png = new Uint8Array(await (await canvasToBlob(canvas, 'image/png')).arrayBuffer());
    return { blob: encodeSVG(png, 'image/png', canvas.width, canvas.height), ext: 'svg' };
  }

  // PDF: a JPEG is embedded as-is (DCTDecode), no re-compression.
  if (format === 'pdf' && kind === 'jpeg') {
    const info = jpegInfo(bytes);
    if (info && (info.components === 1 || info.components === 3) && info.orientation === 1) {
      return { blob: await encodePDF({ kind: 'jpeg', bytes, ...info }), ext: 'pdf' };
    }
  }

  const canvas = await decodeToCanvas(bytes, kind, hintMime);

  switch (format) {
    case 'png':
      return { blob: await canvasToBlob(canvas, 'image/png'), ext: 'png' };
    case 'jpg':
    case 'jpeg':
      return { blob: await canvasToBlob(flatten(canvas, settings.jpgBackground), 'image/jpeg', q / 100), ext: format };
    case 'webp': {
      // In Chromium, quality 1.0 = LOSSLESS WebP.
      const blob = await canvasToBlob(canvas, 'image/webp', q / 100);
      if (blob.type !== 'image/webp') throw new Error('This browser cannot encode WebP.');
      return { blob, ext: 'webp' };
    }
    case 'gif':
      if (canvas.width > 65535 || canvas.height > 65535) throw new Error('Image too large for GIF.');
      return { blob: encodeGIF(getImageData(canvas), { dither: settings.gifDither !== false }), ext: 'gif' };
    case 'bmp':
      return { blob: encodeBMP(getImageData(canvas)), ext: 'bmp' };
    case 'tiff':
      return { blob: encodeTIFF(getImageData(canvas)), ext: 'tiff' };
    case 'ico': {
      const maxDim = Math.max(canvas.width, canvas.height);
      const sizes = [16, 24, 32, 48, 64, 128, 256].filter((s) => s <= Math.max(16, maxDim));
      const entries = [];
      for (const s of sizes) {
        const c = resizeSquare(canvas, s);
        entries.push({ size: s, bytes: new Uint8Array(await (await canvasToBlob(c, 'image/png')).arrayBuffer()) });
      }
      return { blob: encodeICO(entries), ext: 'ico' };
    }
    case 'pdf':
      return { blob: await encodePDF({ kind: 'raw', imageData: getImageData(canvas) }), ext: 'pdf' };
    default:
      throw new Error('Unsupported format: ' + format);
  }
}
