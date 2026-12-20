// One conversion job: get the image bytes, convert them, return a local blob: URL.
// Used by the offscreen document (Chromium) and directly by the background page (Firefox).

import { convertImage, makeBaseName } from './convert.js';

const MAX_BYTES = 256 * 1024 * 1024; // refuse absurdly large downloads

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
      if (Number(r.headers.get('content-length') || 0) > MAX_BYTES) return { error: 'The image is too large (over 256 MB).' };
      mime = r.headers.get('content-type') || '';
      bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length > MAX_BYTES) return { error: 'The image is too large (over 256 MB).' };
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
