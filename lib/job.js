// One conversion job: get the image bytes, convert them, return a local blob: URL.
// Used by the offscreen document (Chromium) and directly by the background page (Firefox).

import { convertImage, makeBaseName } from './convert.js';

const MAX_BYTES = 256 * 1024 * 1024; // refuse absurdly large downloads
const TOO_LARGE = 'The image is too large (over 256 MB).';

// Read a response body but stop as soon as it exceeds `max` bytes (works even without Content-Length).
export async function readLimited(resp, max) {
  if (Number(resp.headers.get('content-length') || 0) > max) return null;
  if (!resp.body) {
    const all = new Uint8Array(await resp.arrayBuffer());
    return all.length > max ? null : all;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

export async function runJob({ format, settings, srcUrl, pageTitle, source }) {
  let bytes, mime = '';
  if (source.dataUrl) {
    const r = await fetch(source.dataUrl);
    mime = r.headers.get('content-type') || '';
    bytes = new Uint8Array(await r.arrayBuffer());
  } else {
    try {
      const r = await fetch(source.url, { credentials: 'include', cache: 'force-cache' });
      if (!r.ok) return { needSource: true, error: `The server answered ${r.status}.` };
      mime = r.headers.get('content-type') || '';
      bytes = await readLimited(r, MAX_BYTES);
      if (!bytes) return { error: TOO_LARGE };
      if (!bytes.length || /text\/html/i.test(mime)) return { needSource: true, error: 'The server did not return an image.' };
    } catch (e) {
      return { needSource: true, error: String((e && e.message) || e) };
    }
  }

  const { blob, ext } = await convertImage(bytes, format, settings, mime);
  const url = URL.createObjectURL(blob);
  // Free the memory once the download has surely been written.
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  return { url, filename: `${makeBaseName(srcUrl, pageTitle)}.${ext}`, size: blob.size };
}

export async function blobUrlToDataUrl(url) {
  const blob = await (await fetch(url)).blob();
  return await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}
