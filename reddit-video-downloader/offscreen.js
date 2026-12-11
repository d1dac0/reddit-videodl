// Hidden page: runs merge jobs one at a time and hands the result to the
// service worker as a blob URL.
// mux.js is loaded on demand: a static import would stop this listener from
// registering at all when ffmpeg.wasm (vendor/) is missing, and every merge
// job would then hang instead of falling back.
let muxModule = null;
const loadMux = () => (muxModule ??= import('./mux.js').catch((err) => {
  muxModule = null;
  throw err;
}));

let queue = Promise.resolve();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== 'rvd-offscreen-mux') return false;
  queue = queue.then(() => run(msg));
  sendResponse({ ok: true });
  return false;
});

async function run({ jobId, tabId, filename, dashUrl, fallbackUrl }) {
  let last = '';
  const report = (text) => {
    if (text === last) return;
    last = text;
    chrome.runtime.sendMessage({ type: 'rvd-offscreen-progress', jobId, tabId, text });
  };
  try {
    const { buildMp4 } = await loadMux();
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
