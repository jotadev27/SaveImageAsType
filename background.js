// Background: context menu + downloads.
// No analytics, no telemetry, no remote servers. The only network request ever
// made is downloading the image you right-clicked.
//
// Chromium (Chrome, Brave, Edge, Opera…): runs as a service worker and converts
// inside an offscreen document (service workers have no DOM/canvas).
// Firefox: runs as a background page, which has a DOM, so it converts directly.

import { FORMATS, getSettings, api } from './settings.js';
import { runJob, blobUrlToDataUrl } from './lib/job.js';

const PARENT_ID = 'sia-parent';
const ORIGINAL_ID = 'sia-original';
const HAS_OFFSCREEN = !!(globalThis.chrome && chrome.offscreen && chrome.offscreen.createDocument);

// ---------- Context menu ----------

let building = Promise.resolve();
function buildMenus() {
  building = building.then(async () => {
    await api.contextMenus.removeAll();
    const s = await getSettings();
    const add = (props) => new Promise((resolve) => api.contextMenus.create(props, () => { void api.runtime.lastError; resolve(); }));
    await add({ id: PARENT_ID, title: 'Save image as...', contexts: ['image'] });
    for (const f of FORMATS) {
      if (!s.formats[f.id]) continue;
      await add({ id: 'sia-fmt-' + f.id, parentId: PARENT_ID, title: 'Save as ' + f.label, contexts: ['image'] });
    }
    if (s.showOriginal) {
      await add({ id: 'sia-sep', parentId: PARENT_ID, type: 'separator', contexts: ['image'] });
      await add({ id: ORIGINAL_ID, parentId: PARENT_ID, title: 'Save original (no conversion)', contexts: ['image'] });
    }
  }).catch((e) => console.error('[SaveImageAs] menu', e));
  return building;
}

api.runtime.onInstalled.addListener(buildMenus);
api.runtime.onStartup.addListener(buildMenus);
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) buildMenus();
});
if (!HAS_OFFSCREEN) buildMenus(); // Firefox background pages may start without onStartup

api.action.onClicked.addListener(() => api.runtime.openOptionsPage());

api.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  let format = null;
  if (id === ORIGINAL_ID) format = 'original';
  else if (id.startsWith('sia-fmt-')) format = id.slice('sia-fmt-'.length);
  if (!format || !info.srcUrl) return;
  if (!/^(https?|data|blob|file):/i.test(info.srcUrl)) return; // never touch chrome://, ftp:, javascript:, etc.
  handleSave(info, tab, format);
});

// ---------- Converter (offscreen document on Chromium, in-place on Firefox) ----------

let creating = null;
async function ensureOffscreen() {
  const url = chrome.runtime.getURL('offscreen.html');
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (existing.length) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['BLOBS', 'DOM_PARSER'],
      justification: 'Decode and convert images locally with canvas/WebAssembly.',
    }).finally(() => { creating = null; });
  }
  await creating;
}

// The hidden converter page is closed after 2 idle minutes (the blob: URL it created must stay
// alive until the download has started, so it is never closed right after a job).
let idleTimer = null;
function scheduleOffscreenClose() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => chrome.offscreen.closeDocument().catch(() => {}), 2 * 60 * 1000);
}

async function convert(job) {
  if (!HAS_OFFSCREEN) return runJob(job);
  clearTimeout(idleTimer);
  try {
    await ensureOffscreen();
    const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'convert', ...job });
    if (!res) throw new Error('The converter did not answer.');
    return res;
  } finally {
    scheduleOffscreenClose();
  }
}

async function toDataUrl(blobUrl) {
  if (!HAS_OFFSCREEN) return blobUrlToDataUrl(blobUrl);
  clearTimeout(idleTimer);
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'dataUrl', url: blobUrl });
  scheduleOffscreenClose();
  return res && res.dataUrl;
}

// ---------- Referer: some sites refuse images requested without one ----------

let ruleCounter = 1;

// If the worker was killed in the middle of a job, its temporary rule would linger: remove leftovers.
async function clearStaleRules() {
  try {
    if (!api.declarativeNetRequest) return;
    const rules = await api.declarativeNetRequest.getSessionRules();
    const ids = rules.filter((r) => r.id >= 1000).map((r) => r.id);
    if (ids.length) await api.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
  } catch (_) { /* nothing to clean */ }
}
clearStaleRules();

// One job at a time, so two saves from the same host can never mix up their Referer rules.
let refererQueue = Promise.resolve();
function withReferer(srcUrl, pageUrl, fn) {
  const run = refererQueue.then(() => withRefererNow(srcUrl, pageUrl, fn));
  refererQueue = run.catch(() => {});
  return run;
}

async function withRefererNow(srcUrl, pageUrl, fn) {
  let ruleId = null;
  try {
    const src = new URL(srcUrl);
    const page = pageUrl ? new URL(pageUrl) : null;
    if (api.declarativeNetRequest && /^https?:$/.test(src.protocol) && page && /^https?:$/.test(page.protocol)) {
      ruleId = 1000 + (ruleCounter++ % 100000);
      await api.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [ruleId],
        addRules: [{
          id: ruleId,
          priority: 1,
          action: { type: 'modifyHeaders', requestHeaders: [{ header: 'referer', operation: 'set', value: page.origin + '/' }] },
          condition: {
            requestDomains: [src.hostname],
            // Only our own requests (host of chrome-extension:// or moz-extension://).
            initiatorDomains: [new URL(api.runtime.getURL('')).host],
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        }],
      });
    }
  } catch (_) { ruleId = null; }
  try {
    return await fn();
  } finally {
    if (ruleId !== null) api.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {});
  }
}

// ---------- Fallback: read the image from inside the page ----------
// Covers blob: URLs, images that need the site's cookies, hotlink protection, etc.

function grabFromPage(src) {
  // Runs inside the tab.
  const toDataURL = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  return (async () => {
    try {
      const resp = await fetch(src, { credentials: 'include' });
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 256 * 1024 * 1024) return { error: 'The image is too large (over 256 MB).' };
        if (blob.size > 0) return { dataUrl: await toDataURL(blob) };
      }
    } catch (_) { /* try the next way */ }
    const imgs = Array.from(document.images).filter((i) => i.currentSrc === src || i.src === src);
    for (const img of imgs) {
      try {
        if (!img.complete || !img.naturalWidth) continue;
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        return { dataUrl: c.toDataURL('image/png') };
      } catch (_) { /* tainted canvas (CORS) */ }
    }
    return { error: 'Could not read the image from the page.' };
  })();
}

async function getFromPage(tab, frameId, srcUrl) {
  if (!tab || tab.id === undefined || tab.id < 0) return null;
  try {
    const [res] = await api.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frameId || 0] },
      func: grabFromPage,
      args: [srcUrl],
    });
    return res && res.result && res.result.dataUrl ? res.result.dataUrl : null;
  } catch (_) {
    return null;
  }
}

// ---------- Main flow ----------

async function handleSave(info, tab, format) {
  const tabId = tab && tab.id >= 0 ? tab.id : undefined;
  setBadge(tabId, '…', '#6b46ff');
  try {
    const settings = await getSettings();
    const srcUrl = info.srcUrl;
    const pageUrl = info.frameUrl || info.pageUrl || (tab && tab.url) || '';
    const base = { format, settings, srcUrl, pageTitle: (tab && tab.title) || '' };

    let res = null;
    if (!srcUrl.startsWith('blob:')) {
      res = await withReferer(srcUrl, pageUrl, () => convert({ ...base, source: { url: srcUrl } }));
    }
    if (!res || res.needSource) {
      const dataUrl = await getFromPage(tab, info.frameId, srcUrl);
      if (!dataUrl) throw new Error((res && res.error) || 'Could not download the image.');
      res = await convert({ ...base, source: { dataUrl } });
    }
    if (res.error) throw new Error(res.error);

    const sub = (settings.subfolder || '').replace(/\\+/g, '/').replace(/^\/+|\/+$/g, '')
      .split('/').map(sanitizePathPart).filter(Boolean).join('/');
    const filename = (sub ? sub + '/' : '') + res.filename;
    const opts = { filename, saveAs: !!settings.saveAs, conflictAction: 'uniquify' };

    try {
      await api.downloads.download({ url: res.url, ...opts });
    } catch (e) {
      // If the blob: URL is refused, retry with a data: URL.
      const dataUrl = await toDataUrl(res.url);
      if (!dataUrl) throw e;
      await api.downloads.download({ url: dataUrl, ...opts });
    }
    setBadge(tabId, '✓', '#16a34a', 2500);
  } catch (err) {
    console.error('[SaveImageAs]', err);
    setBadge(tabId, '!', '#dc2626', 5000);
    notify('Could not save the image', String((err && err.message) || err));
  }
}

function sanitizePathPart(s) {
  return s.replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim().replace(/^\.+$/, '').replace(/[. ]+$/, '');
}

function setBadge(tabId, text, color, clearAfter) {
  const opts = tabId !== undefined ? { tabId } : {};
  Promise.resolve(api.action.setBadgeText({ ...opts, text })).catch(() => {});
  Promise.resolve(api.action.setBadgeBackgroundColor({ ...opts, color })).catch(() => {});
  if (clearAfter) setTimeout(() => Promise.resolve(api.action.setBadgeText({ ...opts, text: '' })).catch(() => {}), clearAfter);
}

function notify(title, message) {
  Promise.resolve(api.notifications.create({
    type: 'basic',
    iconUrl: api.runtime.getURL('icons/icon128.png'),
    title,
    message: message.slice(0, 300),
  })).catch(() => {});
}
