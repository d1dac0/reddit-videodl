// Content script for every site: reads the saved filter rules and hides the
// elements they match on this page. Re-applies when the rules change.
(() => {
  if (!globalThis.RvdFilters) return;
  const { parseRules, rulesForHost, start } = globalThis.RvdFilters;
  let stop = null;

  function apply(settings) {
    stop?.();
    stop = null;
    if (settings.filtersEnabled === false) return;
    const text = settings.filterRules ?? globalThis.RVD_DEFAULT_RULES;
    const selectors = rulesForHost(parseRules(text), location.hostname);
    if (!selectors.length) return;
    stop = start(selectors, { log: (m) => console.warn('[Reddit Video Downloader filters]', m) });
  }

  chrome.storage.local.get(['filterRules', 'filtersEnabled']).then(apply);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !('filterRules' in changes || 'filtersEnabled' in changes)) return;
    chrome.storage.local.get(['filterRules', 'filtersEnabled']).then(apply);
  });
})();
