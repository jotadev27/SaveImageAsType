// Hidden extension document (Chromium only): it has a DOM and canvas,
// which the service worker lacks, so conversions run here.

import { runJob, blobUrlToDataUrl } from './lib/job.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return; // ignore anything not sent by this extension
  if (!msg || msg.target !== 'offscreen') return;
  if (msg.type === 'convert') {
    runJob(msg).then(sendResponse, (e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;
  }
  if (msg.type === 'dataUrl') {
    blobUrlToDataUrl(msg.url).then((dataUrl) => sendResponse({ dataUrl }), () => sendResponse({}));
    return true;
  }
});
