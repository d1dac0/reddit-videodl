// Hidden page: runs merge jobs one at a time and hands the result to the
// service worker as a blob URL.
import { buildMp4 } from './mux.js';

let queue = Promise.resolve();

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type !== 'rvd-offscreen-mux') return;
  queue = queue.then(() => run(msg));
});

async function run({ jobId, tabId, filename, dashUrl, fallbackUrl }) {
  let last = '';
  const report = (text) => {
    if (text === last) return;
    last = text;
    chrome.runtime.sendMessage({ type: 'rvd-offscreen-progress', jobId, tabId, text });
  };
  try {
    const blob = await buildMp4({ dashUrl, fallbackUrl }, report);
    const blobUrl = URL.createObjectURL(blob);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10 * 60 * 1000);
    chrome.runtime.sendMessage({ type: 'rvd-offscreen-done', jobId, tabId, filename, blobUrl });
  } catch (err) {
    chrome.runtime.sendMessage({
      type: 'rvd-offscreen-failed',
      jobId,
      tabId,
      error: String(err?.message || err),
    });
  }
}
