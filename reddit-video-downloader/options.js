// Options page: edit, check and save the filter rules.
const $ = (id) => document.getElementById(id);
const { parseRules, compile } = globalThis.RvdFilters;

function check(text) {
  const problems = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const t = line.trim();
    if (!t || t.startsWith('!') || t.startsWith('[') && !/^\[[^\]]+\]\(/.test(t)) return;
    const [rule] = parseRules(t);
    if (!rule) {
      problems.push(`Line ${i + 1}: not a cosmetic rule (needs ##), ignored`);
      return;
    }
    try {
      compile(rule.selector);
    } catch (err) {
      problems.push(`Line ${i + 1}: ${err.message}`);
    }
  });
  return { count: parseRules(text).length, problems };
}

function showCheck() {
  const { count, problems } = check($('rules').value);
  $('problems').textContent = problems.join('\n');
  return count;
}

async function load() {
  const s = await chrome.storage.local.get(['filterRules', 'filtersEnabled']);
  $('rules').value = s.filterRules ?? globalThis.RVD_DEFAULT_RULES;
  $('enabled').checked = s.filtersEnabled !== false;
  showCheck();
}

async function save() {
  const count = showCheck();
  await chrome.storage.local.set({ filterRules: $('rules').value, filtersEnabled: $('enabled').checked });
  $('status').textContent = `Saved ${count} rule${count === 1 ? '' : 's'}. Open tabs update right away.`;
}

$('save').addEventListener('click', save);
$('enabled').addEventListener('change', save);
$('reset').addEventListener('click', () => {
  if (!confirm('Replace your rules with the default rules?')) return;
  $('rules').value = globalThis.RVD_DEFAULT_RULES;
  save();
});
$('rules').addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    save();
  }
});
load();
