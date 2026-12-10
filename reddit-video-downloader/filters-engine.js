// Cosmetic filter engine for uBlock Origin-style rules such as
//   example.com##.ad-banner
//   www.youtube.com##ytd-shelf-renderer:has(span:has-text(/For you/i))
//   example.com#@#.ad-banner          (exception)
// Plain CSS rules are hidden with a stylesheet. Rules that use procedural
// operators (:has-text, :upward, :remove, or :has/:not wrapping one of
// those) are run in script and re-run whenever the page changes.
// Exposes globalThis.RvdFilters = { parseRules, rulesForHost, compile, start }.
(() => {
  const HIDE_ATTR = 'data-rvd-hidden';
  const PROCEDURAL = ['has-text', 'has', 'not', 'upward', 'remove', 'matches-css'];

  // ---------- rule list ----------

  // Returns [{ domains: [{name, negated}], selector, exception }]. Lines that
  // are comments, network filters or unsupported are skipped.
  function parseRules(text) {
    const rules = [];
    for (let line of String(text || '').split(/\r?\n/)) {
      line = line.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      // A markdown link pasted by accident: [rule](url) -> rule
      const md = line.match(/^\[([^\]]+)\]\([^)]*\)$/);
      if (md) line = md[1];
      const m = line.match(/^([^#]*?)(#@?#)(.+)$/);
      if (!m) continue;
      const domains = m[1]
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
        .map((d) => (d.startsWith('~') ? { name: d.slice(1), negated: true } : { name: d, negated: false }));
      rules.push({ domains, selector: m[3].trim(), exception: m[2] === '#@#' });
    }
    return rules;
  }

  function hostMatches(host, domain) {
    return host === domain || host.endsWith('.' + domain);
  }

  // The selectors that apply to this host, with exceptions removed.
  function rulesForHost(rules, host) {
    host = host.toLowerCase();
    const applies = (r) => {
      if (r.domains.some((d) => d.negated && hostMatches(host, d.name))) return false;
      const positive = r.domains.filter((d) => !d.negated);
      return positive.length === 0 || positive.some((d) => hostMatches(host, d.name));
    };
    const excepted = new Set(rules.filter((r) => r.exception && applies(r)).map((r) => r.selector));
    const out = [];
    for (const r of rules) {
      if (!r.exception && applies(r) && !excepted.has(r.selector) && !out.includes(r.selector)) {
        out.push(r.selector);
      }
    }
    return out;
  }

  // ---------- selector parsing ----------

  // Index of the ")" that closes the "(" at `open`, honouring quotes,
  // escapes and /regex/ literals.
  function closingParen(s, open) {
    let depth = 0;
    let quote = null;
    let inRegex = false;
    for (let i = open; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') {
        i++;
        continue;
      }
      if (quote) {
        if (c === quote) quote = null;
        continue;
      }
      if (inRegex) {
        if (c === '/') inRegex = false;
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === '/' && depth === 1 && /[(\s]/.test(s[i - 1] || '(')) inRegex = true;
      else if (c === '(') depth++;
      else if (c === ')' && --depth === 0) return i;
    }
    return -1;
  }

  // Finds the first top-level procedural operator that needs script.
  // Returns { index, name, arg, end } or null.
  function findOperator(s) {
    let depth = 0;
    let bracket = 0;
    let quote = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') {
        i++;
        continue;
      }
      if (quote) {
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === '[') bracket++;
      else if (c === ']') bracket--;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === ':' && depth === 0 && bracket === 0) {
        const name = PROCEDURAL.find((n) => s.startsWith(n + '(', i + 1));
        if (!name) continue;
        const open = i + 1 + name.length;
        const close = closingParen(s, open);
        if (close < 0) throw new Error(`Unclosed :${name}( in ${s}`);
        const arg = s.slice(open + 1, close);
        // :has() and :not() with plain CSS inside are native in Chrome.
        if ((name === 'has' || name === 'not') && isNativeSelector(arg, true)) {
          i = close;
          continue;
        }
        return { index: i, name, arg, end: close + 1 };
      }
    }
    return null;
  }

  function isNativeSelector(sel, relative) {
    if (PROCEDURAL.some((n) => n !== 'has' && n !== 'not' && sel.includes(':' + n + '('))) return false;
    try {
      document.createDocumentFragment().querySelector(relative ? `:is(*):has(${sel})` : sel);
      return true;
    } catch {
      return false;
    }
  }

  function textMatcher(arg) {
    arg = arg.trim();
    const re = arg.match(/^\/(.*)\/([a-z]*)$/s);
    if (re) {
      const rx = new RegExp(re[1], re[2]);
      return (t) => rx.test(t);
    }
    if (/^(["']).*\1$/.test(arg)) arg = arg.slice(1, -1);
    return (t) => t.includes(arg);
  }

  // Compiles a selector into { native: true, css } or
  // { native: false, run(root) -> Element[], remove: bool }.
  function compile(selector) {
    if (isNativeSelector(selector, false) && !findOperator(selector)) {
      return { native: true, css: selector };
    }
    const steps = [];
    let remove = false;
    let rest = selector.trim();
    let first = true;
    while (rest) {
      const op = findOperator(rest);
      const css = (op ? rest.slice(0, op.index) : rest).trim();
      if (css) steps.push(cssStep(css, first));
      else if (first) steps.push(cssStep('*', true));
      first = false;
      if (!op) break;
      if (op.name === 'remove') remove = true;
      else steps.push(opStep(op));
      rest = rest.slice(op.end).trim();
    }
    return {
      native: false,
      remove,
      run(root) {
        let set = [root];
        for (const step of steps) set = step(set);
        return set.filter((el) => el instanceof Element);
      },
    };
  }

  // A CSS piece. The first one searches the document; later ones start with
  // a combinator (" span", "> div", "+ p") relative to each current element.
  function cssStep(css, first) {
    if (first) {
      return (set) => set.flatMap((root) => [...root.querySelectorAll(css)]);
    }
    if (css[0] === '+' || css[0] === '~') {
      // Sibling combinators reach outside the element: mark it and query
      // from its parent.
      return (set) =>
        set.flatMap((el) => {
          const parent = el.parentElement;
          if (!parent) return [];
          el.setAttribute('data-rvd-anchor', '');
          try {
            return [...parent.querySelectorAll(`:scope > [data-rvd-anchor] ${css}`)];
          } finally {
            el.removeAttribute('data-rvd-anchor');
          }
        });
    }
    return (set) => set.flatMap((el) => [...el.querySelectorAll(`:scope ${css}`)]);
  }

  function opStep({ name, arg }) {
    switch (name) {
      case 'has-text': {
        const test = textMatcher(arg);
        return (set) => set.filter((el) => test(el.textContent || ''));
      }
      case 'has': {
        const inner = compileRelative(arg);
        return (set) => set.filter((el) => inner(el).length > 0);
      }
      case 'not': {
        const self = compile(arg);
        return (set) => set.filter((el) => !matchesSelf(self, el));
      }
      case 'upward': {
        const n = Number(arg);
        return (set) =>
          set
            .map((el) => {
              if (Number.isInteger(n) && n > 0) {
                let p = el;
                for (let i = 0; i < n && p; i++) p = p.parentElement;
                return p;
              }
              return el.parentElement?.closest(arg) || null;
            })
            .filter(Boolean);
      }
      case 'matches-css': {
        const m = arg.match(/^\s*([\w-]+)\s*:\s*(.+?)\s*$/);
        if (!m) throw new Error(`Bad :matches-css(${arg})`);
        const test = textMatcher(m[2]);
        return (set) => set.filter((el) => test(getComputedStyle(el).getPropertyValue(m[1])));
      }
    }
    throw new Error(`Unsupported :${name}()`);
  }

  // For :has()/:not(): the descendants of `el` matching a selector that may
  // itself start with a combinator and contain procedural operators.
  function compileRelative(sel) {
    sel = sel.trim();
    if (sel[0] === '+' || sel[0] === '~') {
      throw new Error(`Sibling :has(${sel}) with procedural operators is not supported`);
    }
    // `:scope` at the start of the first step resolves against `el`.
    const compiled = compile(`:scope ${sel}`);
    return (el) => (compiled.native ? [...el.querySelectorAll(compiled.css)] : compiled.run(el));
  }

  // Whether `el` itself matches a compiled selector.
  function matchesSelf(c, el) {
    if (c.native) return el.matches(c.css);
    const root = el.parentElement || el.getRootNode();
    return root ? c.run(root).includes(el) : false;
  }

  // ---------- applying to a page ----------

  // Starts hiding on this document. Returns a stop() function.
  function start(selectors, { log = () => {} } = {}) {
    const native = [];
    const procedural = [];
    for (const sel of selectors) {
      try {
        const c = compile(sel);
        if (c.native) native.push(c.css);
        else procedural.push({ sel, c });
      } catch (err) {
        log(`Skipped rule "${sel}": ${err.message}`);
      }
    }

    const style = document.createElement('style');
    style.dataset.rvdFilters = '';
    style.textContent =
      native.map((css) => `${css} { display: none !important; }`).join('\n') +
      `\n[${HIDE_ATTR}] { display: none !important; }`;
    (document.head || document.documentElement).appendChild(style);

    let hidden = new Set();
    function pass() {
      const now = new Set();
      for (const { sel, c } of procedural) {
        let found;
        try {
          found = c.run(document);
        } catch (err) {
          log(`Rule "${sel}" failed: ${err.message}`);
          continue;
        }
        for (const el of found) {
          if (c.remove) el.remove();
          else now.add(el);
        }
      }
      for (const el of now) if (!hidden.has(el)) el.setAttribute(HIDE_ATTR, '');
      // Reddit/YouTube reuse elements: unhide ones that no longer match.
      for (const el of hidden) if (!now.has(el)) el.removeAttribute(HIDE_ATTR);
      hidden = now;
    }

    let timer = null;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        observer.disconnect();
        pass();
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      }, 100);
    };
    const observer = new MutationObserver(schedule);
    if (procedural.length) {
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', schedule, { once: true });
      }
      schedule();
    }

    return function stop() {
      observer.disconnect();
      clearTimeout(timer);
      style.remove();
      for (const el of hidden) el.removeAttribute(HIDE_ATTR);
      hidden.clear();
    };
  }

  globalThis.RvdFilters = { parseRules, rulesForHost, compile, start };
})();
