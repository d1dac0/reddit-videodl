// Service worker: starts downloads and passes messages between the Reddit tab
// and the hidden page that merges video and sound.

const OFFSCREEN = 'offscreen.html';
let creating = null;

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  });
  if (existing.length) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN,
      reasons: ['BLOBS'],
      justification: 'Merge the video and audio streams into one MP4 file.',
    })
    .finally(() => (creating = null));
  await creating;
}

function tell(tabId, msg) {
  chrome.tabs.sendMessage(tabId, msg).catch(() => {});
}

chrome.action.onClicked.addListener((tab) => {
  if (tab.id != null) tell(tab.id, { type: 'rvd-download-main' });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {
    // From the Reddit tab: save a file that is already complete.
    case 'rvd-direct':
      chrome.downloads.download({ url: msg.url, filename: msg.filename }).then(
        () => sendResponse({ ok: true }),
        (err) => sendResponse({ ok: false, error: String(err) }),
      );
      return true;

    // From the Reddit tab: merge separate video and sound, then save.
    case 'rvd-mux':
      ensureOffscreen().then(
        () => {
          chrome.runtime
            .sendMessage({ ...msg, type: 'rvd-offscreen-mux', tabId: sender.tab.id })
            .catch((err) =>
              // Nobody received the job (merge page failed to load): fall back.
              tell(sender.tab.id, { type: 'rvd-failed', jobId: msg.jobId, error: String(err) }),
            );
          sendResponse({ ok: true });
        },
        (err) => sendResponse({ ok: false, error: String(err) }),
      );
      return true;

    // From the merge page.
    case 'rvd-offscreen-progress':
      tell(msg.tabId, { type: 'rvd-progress', jobId: msg.jobId, text: msg.text });
      return false;

    case 'rvd-offscreen-done':
      chrome.downloads.download({ url: msg.blobUrl, filename: msg.filename }).then(
        () => tell(msg.tabId, { type: 'rvd-done', jobId: msg.jobId }),
        (err) => tell(msg.tabId, { type: 'rvd-failed', jobId: msg.jobId, error: String(err) }),
      );
      return false;

    case 'rvd-offscreen-failed':
      tell(msg.tabId, { type: 'rvd-failed', jobId: msg.jobId, error: msg.error });
      return false;
  }
  return false;
});
