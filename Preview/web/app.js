'use strict';
// Watches what the page asks for before it is sent (the sidebar's keys, below, tell their own opens from the rest).
let postHook = null;
const post = (msg) => { if (postHook) postHook(msg); window.webkit.messageHandlers.sb.postMessage(msg); };
window.addEventListener('error', (e) => post({ type: 'log', msg: `${e.message} @${e.lineno}` }));
document.addEventListener('securitypolicyviolation', (e) => post({ type: 'log', msg: `csp blocked ${e.violatedDirective} ${e.blockedURI}` }));
window.addEventListener('unhandledrejection', (e) => post({ type: 'log', msg: 'rejection: ' + e.reason }));
const $ = (id) => document.getElementById(id);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

// The defaults of Shared/Settings.swift, then the document-start payload, then each sb.applySettings. settings.js (the
// document-start script) is absent in a plain browser, so the page falls back to a minimal apply of its own.
const DEFAULTS = { theme: 'apple', appearance: 'auto', codeTheme: 'auto', bodyFont: 'system', monoFont: 'system', fontSize: 15,
  lineHeight: 1.6, width: 'medium', frontMatter: 'table', toc: 'auto', stats: false, math: true, mermaid: true, rawHTML: 'sanitized',
  remoteImages: false, inlineEditing: true, taskToggles: true, sidebarCollapsed: false, sidebarWidth: 240, minimalChrome: false, customCSSURL: null,
  userThemeURL: null, rawMarkdown: false, rawJSON: false, rawNotebook: false, rawCSV: false, rawXML: false, rawCSS: false, wrapText: true,
  wrapMarkdown: true, wrapCode: false, editHintShown: false };
let settings = { ...DEFAULTS, ...(window.__sbInitial || {}) };
const THEMES = { apple: 'Apple', github: 'GitHub', paper: 'Paper', solarized: 'Solarized', nord: 'Nord', contrast: 'High Contrast' };
const theme = window.sbTheme && typeof window.sbTheme.apply === 'function' ? window.sbTheme : {
  apply(p) {
    const r = document.documentElement;
    Object.assign(r.dataset, { theme: p.theme, font: p.bodyFont, mono: p.monoFont, width: p.width, editing: p.inlineEditing ? 'on' : 'off',
      sidebar: p.sidebarCollapsed === true ? 'collapsed' : 'open', chrome: p.minimalChrome === true ? 'minimal' : 'app' });
    r.style.setProperty('--font-size', p.fontSize + 'px');
    r.style.setProperty('--side-saved', p.sidebarWidth + 'px');
  },
};
theme.apply(settings);

// Diffs and patches, for .diff and .patch files and ```diff fences: the bundled grammar misses a hunk header without counts
// (@@ -1 +1 @@) and the section text after one, and tints a removed "-- comment" as a file header. Each line is one token.
if (window.hljs) hljs.registerLanguage('diff', () => ({
  name: 'Diff', aliases: ['patch'],
  contains: [
    { className: 'meta', begin: /^@@ /, end: /$/ },
    { className: 'meta', begin: /^(?:\*{3} +\d+(?:,\d+)? +\*{4}|-{3} +\d+(?:,\d+)? +-{4})$/, end: /$/ },
    { className: 'comment', begin: /^(?:diff |index |Index: |={3,}$|---$|(?:-{3}|\+{3}) (?:[ab]\/|\/dev\/null|\S+\t)|\*{3} \S|\*{15}$|new file mode|deleted file mode|old mode|new mode|similarity index|rename (?:from|to) |Binary files |\\ )/, end: /$/ },
    // A bare "--- name" is a file header only with its "+++ name" on the next line: alone it is a removed "-- name".
    { className: 'comment', begin: /^--- \S.*\n\+\+\+ /, end: /$/ },
    { className: 'addition', begin: /^[+>!]/, end: /$/ },
    { className: 'deletion', begin: /^[-<]/, end: /$/ },
  ],
}));

// Terraform and HCL, which highlight.js does not ship: blocks, attributes, strings with ${} interpolation, comments.
if (window.hljs && !hljs.getLanguage('hcl')) hljs.registerLanguage('hcl', (h) => ({
  name: 'HCL', aliases: ['terraform', 'tf'],
  keywords: { keyword: 'resource data variable output module provider locals terraform backend moved import check for in if for_each count dynamic content',
    literal: 'true false null' },
  contains: [
    h.HASH_COMMENT_MODE, h.C_LINE_COMMENT_MODE, h.C_BLOCK_COMMENT_MODE,
    { className: 'string', begin: /"/, end: /"/, illegal: /\n/, contains: [h.BACKSLASH_ESCAPE, { className: 'subst', begin: /\$\{/, end: /\}/ }] },
    h.NUMBER_MODE,
    { className: 'attr', begin: /\b[A-Za-z_][\w-]*(?=\s*=(?!=))/ },
  ],
}));

function markdown(html) {
  const md = window.markdownit({
    html,
    linkify: true,
    highlight(code, lang) {
      if (lang && hljs.getLanguage(lang)) return hljs.highlight(code, { language: lang }).value;
      return '';
    },
  }).use(texmath, { engine: { renderToString: (tex, o) => `<span class="tex" data-display="${o.displayMode ? 1 : 0}" data-tex="${esc(tex)}"></span>` },
                     delimiters: 'dollars' });
  if (window.markdownitFootnote) {
    md.use(window.markdownitFootnote);
    md.renderer.rules.footnote_caption = (tokens, idx) => {
      const m = tokens[idx].meta;
      return `${m.id + 1}${m.subId > 0 ? `:${m.subId}` : ''}`;
    };
  }
  if (window.markdownitMark) md.use(window.markdownitMark);

  const fence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
    const t = tokens[idx];
    if (t.info.trim() === 'mermaid' && settings.mermaid) return `<pre class="mermaid">${esc(t.content)}</pre>`;
    return fence(tokens, idx, opts, env, self);
  };
  // These renderers drop token attributes, so their top-level blocks are wrapped to carry the source range.
  for (const name of ['fence', 'math_block', 'math_block_eqno']) {
    const inner = md.renderer.rules[name];
    if (!inner) continue;
    md.renderer.rules[name] = (tokens, idx, opts, env, self) => {
      const t = tokens[idx];
      const src = t.attrGet('data-src');
      if (src === null) return inner(tokens, idx, opts, env, self);
      t.attrs = t.attrs.filter(([k]) => k !== 'data-src');
      return `<div class="blk" data-src="${src}">${inner(tokens, idx, opts, env, self)}</div>`;
    };
  }

  // GFM task items; data-line is the 0-based source line of the list item, used to toggle on disk.
  md.core.ruler.push('tasks', (state) => {
    const toks = state.tokens;
    for (let i = 2; i < toks.length; i++) {
      const inline = toks[i];
      if (inline.type !== 'inline' || toks[i - 1].type !== 'paragraph_open' || toks[i - 2].type !== 'list_item_open') continue;
      const m = /^\[([ xX])\]\s/.exec(inline.content);
      if (!m || !inline.children.length || inline.children[0].type !== 'text') continue;
      const li = toks[i - 2];
      li.attrJoin('class', 'task');
      inline.children[0].content = inline.children[0].content.slice(m[0].length);
      const box = new state.Token('html_inline', '', 0);
      box.content = `<input type="checkbox" data-line="${li.map[0]}"${m[1] === ' ' ? '' : ' checked'}><span class="task-text">`;
      const close = new state.Token('html_inline', '', 0);
      close.content = '</span>';
      inline.children.unshift(box);
      inline.children.push(close);
    }
  });

  // Headings get GitHub's ids, so a README's own `[Install](#install)` links work. The sanitizer prefixes every id with
  // "user-content-", as GitHub does; inPageLink looks them up that way. An embedded note's headings get none.
  md.core.ruler.push('anchors', (state) => {
    if (renderDepth) return;
    const seen = new Map();
    const toks = state.tokens;
    for (let i = 0; i + 1 < toks.length; i++) {
      if (toks[i].type !== 'heading_open' || !toks[i + 1].children) continue;
      const base = slug(toks[i + 1].children.filter((t) => t.type === 'text' || t.type === 'code_inline').map((t) => t.content).join(''));
      if (!base) continue;
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      toks[i].attrSet('id', n ? `${base}-${n}` : base);
    }
  });

  md.inline.ruler.before('link', 'wikilink', wikiRule);
  md.inline.ruler.before('newline', 'tag', tagRule);
  md.renderer.rules.wikilink = (tokens, idx) => wikiHTML(tokens[idx].meta);
  md.renderer.rules.tag = (tokens, idx) => `<span class="tag">#${esc(tokens[idx].content)}</span>`;

  // Top-level blocks carry their source line range so a click can be mapped back to the markdown it came from.
  md.core.ruler.push('srcmap', (state) => {
    for (const t of state.tokens) if (t.level === 0 && t.nesting >= 0 && t.type !== 'inline' && t.map) t.attrSet('data-src', `${t.map[0]},${t.map[1]}`);
  });
  return md;
}

/** A heading's anchor as GitHub makes it: lower case, punctuation dropped, spaces as hyphens. */
const slug = (s) => s.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
// ---------- Obsidian: [[wikilinks]], ![[embeds]], #tags and > [!callouts] ----------
// A link's target is resolved by the extension (LinkIndex), never here: the page only draws what the render payload's `links`
// and `embeds` name, and asks to open a path from them, which the extension checks again. Nothing of the document's own markup
// chooses a path or an image URL.

/** `[[target#heading|alias]]` or `![[...]]`, on one line, at most 400 characters. */
function wikiRule(state, silent) {
  const src = state.src, pos = state.pos;
  const embed = src.charCodeAt(pos) === 0x21;
  const open = embed ? pos + 1 : pos;
  if (src.charCodeAt(open) !== 0x5B || src.charCodeAt(open + 1) !== 0x5B) return false;
  const end = src.indexOf(']]', open + 2);
  if (end < 0) return false;
  const inner = src.slice(open + 2, end);
  if (!inner || inner.length > 400 || /[[\]\n]/.test(inner)) return false;
  if (!silent) state.push('wikilink', '', 0).meta = { inner, embed };
  state.pos = end + 2;
  return true;
}

/** `#tag` after a space or at the start: letters, digits, `_`, `-` and `/`, not only digits (so not `#1`). */
function tagRule(state, silent) {
  const pos = state.pos;
  if (state.src.charCodeAt(pos) !== 0x23 || (pos > 0 && !/\s/.test(state.src[pos - 1]))) return false;
  const m = /^#([\p{L}\p{N}_/-]{1,100})/u.exec(state.src.slice(pos, pos + 102));
  if (!m || /^[\d/_-]*$/.test(m[1])) return false;
  if (!silent) state.push('tag', '', 0).content = m[1];
  state.pos = pos + m[0].length;
  return true;
}

/** The parts of a link, as the extension parses them: `\|` (escaped inside a table) separates the alias too. */
function parseWiki(inner) {
  const s = inner.replace(/\\\|/g, '|');
  const bar = s.indexOf('|');
  const head = bar < 0 ? s : s.slice(0, bar);
  const hash = head.indexOf('#');
  return { target: (hash < 0 ? head : head.slice(0, hash)).trim(), heading: hash < 0 ? '' : head.slice(hash + 1).trim(),
           alias: bar < 0 ? '' : s.slice(bar + 1).trim() };
}

const own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
/** What the extension resolved `target` to in the document being drawn: {path, name, icon, kind, src?}, or null. */
function wikiTarget(target) {
  const r = own(current.links, target) ? current.links[target] : null;
  return r && typeof r === 'object' && typeof r.path === 'string' ? r : null;
}

let renderDepth = 0;
function wikiHTML(m) {
  const w = parseWiki(m.inner);
  const r = w.target ? wikiTarget(w.target) : null;
  const label = w.alias || (w.target ? w.target + (w.heading ? ' › ' + w.heading : '') : w.heading);
  if (m.embed && r && r.kind === 'image') {
    const size = /^(\d{1,4})(?:x(\d{1,4}))?$/.exec(w.alias);
    return `<img class="wl-img" data-wl="${esc(w.target)}" alt="${esc(size ? w.target : label)}"` +
      (size ? ` width="${size[1]}"${size[2] ? ` height="${size[2]}"` : ''}` : '') + '>';
  }
  if (m.embed && r && r.kind === 'markdown' && renderDepth === 0) return `<span class="wl-embed" data-wl="${esc(w.target)}"></span>`;
  // Until the extension has indexed the folder, a link it has not resolved yet looks like any other.
  // A folder too big to index completely may hold the note all the same.
  const missing = w.target && !r && current.linksReady !== false && current.linksComplete !== false;
  return `<a href="#" class="wikilink${missing ? ' unresolved' : ''}" data-wl="${esc(w.target)}" data-wl-h="${esc(w.heading)}">${esc(label)}</a>`;
}

// Callout types, as Obsidian names them, by colour family; anything else is a note.
const CALLOUTS = { note: 'blue', info: 'blue', todo: 'blue', abstract: 'cyan', summary: 'cyan', tldr: 'cyan', tip: 'teal', hint: 'teal',
  important: 'teal', success: 'green', check: 'green', done: 'green', question: 'yellow', help: 'yellow', faq: 'yellow',
  warning: 'orange', caution: 'orange', attention: 'orange', failure: 'red', fail: 'red', missing: 'red', danger: 'red', error: 'red',
  bug: 'red', example: 'purple', quote: 'gray', cite: 'gray' };

/** `> [!type] Title` blockquotes become callouts: a title row (the rest of the first line, or the type) above the body. */
function callouts(frag) {
  frag.querySelectorAll('blockquote').forEach((bq) => {
    const p = bq.firstElementChild;
    const first = p && p.tagName === 'P' ? p.firstChild : null;
    const m = first && first.nodeType === 3 ? /^\[!([A-Za-z][\w-]{0,30})\]([+-]?)[ \t]*/.exec(first.data) : null;
    if (!m) return;
    first.data = first.data.slice(m[0].length);
    const type = m[1].toLowerCase();
    const title = el('div', 'callout-title');
    const text = el('span', 'callout-text');
    for (let n = p.firstChild; n;) {
      const next = n.nextSibling;
      if (n.nodeName === 'BR') { n.remove(); break; }
      if (n.nodeType === 3 && n.data.includes('\n')) {
        const rest = n.splitText(n.data.indexOf('\n'));
        rest.data = rest.data.slice(1);
        if (n.data) text.append(n);
        break;
      }
      text.append(n);
      n = next;
    }
    if (!text.textContent.trim()) text.textContent = type[0].toUpperCase() + type.slice(1);
    title.append(el('span', 'callout-icon'), text);
    bq.classList.add('callout');
    bq.dataset.callout = CALLOUTS[type] || 'blue';
    bq.insertBefore(title, p);
    if (!p.textContent.trim() && !p.querySelector('img, input, .katex, span.tex')) p.remove();
    // `[!tip]-` folds the body away until the title is clicked; `[!tip]+` can be folded but starts open.
    if (m[2]) {
      const fold = el('details', 'callout-fold');
      fold.open = m[2] === '+';
      const summary = el('summary', 'callout-title');
      summary.append(...title.childNodes, el('span', 'callout-chev'));
      title.remove();
      fold.append(summary, ...bq.childNodes);
      bq.append(fold);
    }
  });
}

/** After sanitizing: callouts, embedded images from the payload's URLs, and embedded notes one level deep (read only: their
 *  blocks cannot be edited and their tasks cannot be ticked, since their lines are another file's). */
function obsidian(frag, depth) {
  callouts(frag);
  frag.querySelectorAll('img.wl-img').forEach((img) => {
    const r = wikiTarget(img.dataset.wl || '');
    if (r && typeof r.src === 'string' && r.src.startsWith('spacebar://file/')) img.src = r.src;
    else img.replaceWith(el('span', 'wl-missing', img.alt || ''));
  });
  // Each note is embedded once, at most 16 times in all (as many as the extension sends): a document repeating an embed
  // thousands of times gets links, not thousands of copies.
  const filled = new Set();
  frag.querySelectorAll('span.wl-embed').forEach((span) => {
    const t = span.dataset.wl || '', r = wikiTarget(t);
    const e = depth === 0 && !filled.has(t) && filled.size < 16 && own(current.embeds, t) ? current.embeds[t] : null;
    if (e) filled.add(t);
    const head = el('a', 'wikilink wl-embed-head', r ? plainName(r.name || t) : t);
    head.href = '#';
    head.dataset.wl = t;
    head.dataset.wlH = '';
    if (!r || !e || typeof e.text !== 'string') { span.replaceWith(head); return; }
    head.prepend(icon('markdown', 14));
    const body = el('span', 'wl-embed-body');
    body.append(render(e.text, depth + 1));
    body.querySelectorAll('[data-src]').forEach((n) => n.removeAttribute('data-src'));
    body.querySelectorAll('input[type=checkbox]').forEach((n) => { n.removeAttribute('data-line'); n.disabled = true; });
    span.append(head, body);
  });
}

// rawHTML 'off' renders the document's HTML as text; 'sanitized' parses it. Both outputs go through the same sanitizer.
const mdHTML = markdown(true);
const mdText = markdown(false);

// Raw HTML in the document is untrusted (html:true), so the whole rendered page is sanitized before it reaches the DOM, and
// before mermaid runs. Math is rendered by KaTeX after sanitizing (texmath emits placeholders), so the sanitizer can drop every
// style attribute but a table cell's alignment: inline styles would let a link cover the whole preview and take every click.
// texmath wraps formulas in <eq>/<eqn>; the only inputs kept are task checkboxes.
const PURIFY = { ADD_TAGS: ['eq', 'eqn'], FORBID_TAGS: ['form', 'style', 'label'], SANITIZE_NAMED_PROPS: true, RETURN_DOM_FRAGMENT: true };
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName === 'overflow') data.keepAttr = false;
  if (data.attrName === 'style' && !/^\s*text-align:\s*(left|right|center);?\s*$/i.test(data.attrValue)) data.keepAttr = false;
});

/** A leading YAML (---) or TOML (+++) front matter block, and the source with its lines blanked (not removed), so every
 *  data-src after it is still the true source line. */
function frontMatter(text) {
  const m = /^(---|\+\+\+)[ \t]*\r?\n/.exec(text);
  if (!m) return null;
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i].replace(/\r$/, '').trimEnd();
    if (l === m[1] || (m[1] === '---' && l === '...')) {
      return { toml: m[1] === '+++', fence: m[1], close: l, lines: lines.slice(1, i).map((x) => x.replace(/\r$/, '')),
               body: lines.map((x, j) => (j <= i ? '' : x)).join('\n') };
    }
  }
  return null;
}

const unquote = (s) => s.replace(/^(["'])(.*)\1$/, '$2');

/** The front matter as settings.frontMatter asks: a key/value table, the raw block, or nothing. Text nodes only, no data-src. */
function frontMatterNode(fm) {
  if (settings.frontMatter === 'hide') return null;
  if (settings.frontMatter === 'raw') {
    const pre = el('pre', 'frontmatter-raw');
    pre.appendChild(el('code', '', [fm.fence, ...fm.lines, fm.close].join('\n')));
    return pre;
  }
  const pair = fm.toml ? /^([A-Za-z0-9_][\w.-]*)\s*=\s*(.*)$/ : /^([^\s#:-][^:]*?):(?:\s+(.*)|\s*)$/;
  const rows = [];
  for (const line of fm.lines) {
    const m = pair.exec(line);
    if (m) rows.push({ key: m[1].trim(), value: (m[2] || '').trim(), raw: [] });
    else if (line.trim() && !/^\s*#/.test(line)) {
      if (!rows.length) rows.push({ key: '', value: '', raw: [] });
      rows[rows.length - 1].raw.push(line);
    }
  }
  if (!rows.length) return null;
  const table = el('table', 'frontmatter');
  const body = table.appendChild(el('tbody'));
  for (const r of rows) {
    const tr = body.appendChild(el('tr'));
    tr.appendChild(el('th', '', r.key));
    const td = tr.appendChild(el('td'));
    const list = /^\[(.*)\]$/.exec(r.value);
    if (list && !/[[\]{}]/.test(list[1])) {
      for (const item of list[1].split(',').map((x) => unquote(x.trim())).filter(Boolean)) td.appendChild(el('span', 'fm-tag', item));
    } else if (r.value) td.appendChild(document.createTextNode(unquote(r.value)));
    if (r.raw.length) td.appendChild(el('pre')).appendChild(el('code', '', r.raw.join('\n')));
  }
  return table;
}

function render(text, depth = 0) {
  const fm = frontMatter(text);
  const md = settings.rawHTML === 'off' ? mdText : mdHTML;
  renderDepth = depth;
  let html;
  // An embedded note's footnotes are its own: their ids must not take the document's.
  try { html = md.render(fm ? fm.body : text, depth ? { docId: `e${++embedDocs}` } : {}); } finally { renderDepth = 0; }
  const frag = DOMPurify.sanitize(html, PURIFY);
  frag.querySelectorAll('input:not([type=checkbox]), textarea, select').forEach((n) => n.remove());
  const math = [];
  frag.querySelectorAll('span.tex[data-tex]').forEach((n) => {
    if (!settings.math) {
      const display = n.dataset.display === '1';
      const code = el('code', 'tex-src', display ? `$$\n${n.dataset.tex}\n$$` : `$${n.dataset.tex}$`);
      if (display) { const pre = el('pre', 'tex-src'); pre.appendChild(code); n.replaceWith(pre); } else n.replaceWith(code);
      return;
    }
    if (window.katex) texNode(n); else math.push(n);
  });
  if (math.length) drawMathLater(math);
  obsidian(frag, depth);
  labelTasks(frag);
  tables(frag);
  if (depth === 0 && !current.entry) fences(frag);
  if (!settings.taskToggles || current.entry) frag.querySelectorAll('input[type=checkbox]').forEach((n) => { n.disabled = true; });
  if (settings.remoteImages !== true && current.remoteImagesOnce !== true) blockRemoteImages(frag);
  if (depth === 0) frag.querySelectorAll('img').forEach(watchImage);
  const head = fm && frontMatterNode(fm);
  if (head) frag.prepend(head);
  return frag;
}

let embedDocs = 0;

/** KaTeX is loaded the first time a document has math, as mermaid is, so no other file pays for it. Until it is, each formula
 *  is an empty placeholder (style.css), drawn in place once it arrives, in the document or not yet put in it. */
let katexLoaded = null;
function loadKatex() {
  if (!katexLoaded) {
    katexLoaded = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'spacebar://bundle/vendor/katex.min.js';
      s.onload = () => resolve();
      s.onerror = (e) => { katexLoaded = null; reject(e); };
      document.head.appendChild(s);
    });
  }
  return katexLoaded;
}
function texNode(n) {
  try { katex.render(n.dataset.tex, n, { displayMode: n.dataset.display === '1', throwOnError: false }); }
  catch (e) { n.textContent = n.dataset.tex; }
}
function drawMathLater(nodes) {
  loadKatex().then(() => {
    for (const n of nodes) if (!n.firstChild) texNode(n);
    // A heading's formula is in its TOC entry too, and the formulas count in the stats and find.
    if (nodes.some((n) => n.isConnected && n.closest('#doc > :is(h1, h2, h3)'))) buildToc();
    if (nodes.some((n) => n.isConnected && n.closest('#doc'))) { updateStats(); findAfterDraw(); }
  }, () => { for (const n of nodes) if (!n.firstChild) n.textContent = n.dataset.tex; });
}

/** Tables keep short cells on one line and scroll sideways rather than wrap every cell; a long one keeps its header row in view. */
const TABLE_NOWRAP = 30, TABLE_TALL = 40;
function tables(frag) {
  for (const t of frag.querySelectorAll('table:not(.frontmatter)')) {
    // A formula counts as its TeX, drawn or still a placeholder (KaTeX loading), so a cell is classed the same either way.
    const len = (c) => [...c.querySelectorAll('span.tex[data-tex]')].reduce((n, x) => n + x.dataset.tex.length - x.textContent.length, c.textContent.length);
    for (const c of t.querySelectorAll('th, td')) if (len(c) <= TABLE_NOWRAP) c.classList.add('nw');
    if (t.tBodies.length && t.tBodies[0].rows.length > TABLE_TALL) t.classList.add('tall');
  }
}

// A code fence's language and Copy button. The button is made here and remembered, like the image load button, and copies by
// the fence's source lines: the extension reads the code from the document itself (CodeFence).
const fenceButtons = new WeakSet();
let fenceCopying = null;
function fences(frag) {
  for (const blk of frag.children) {
    const pre = blk.classList.contains('blk') && blk.dataset.src ? blk.querySelector(':scope > pre:not(.mermaid)') : null;
    if (!pre) continue;
    const bar = el('div', 'fence-bar');
    const lang = /(?:^|\s)language-(\S+)/.exec((pre.querySelector('code') || pre).className);
    if (lang) bar.append(el('span', 'fence-lang', lang[1]));
    const b = el('button', 'fence-copy');
    b.type = 'button';
    b.title = 'Copy code';
    b.setAttribute('aria-label', 'Copy code');
    b.append(copyIcon());
    fenceButtons.add(b);
    b.addEventListener('pointerdown', (e) => { armed = e.isTrusted ? b : null; });
    // From the keyboard, a real Return or Space on the button arms it as a press does.
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') armed = e.isTrusted ? b : null; });
    b.addEventListener('click', copyFence);
    bar.append(b);
    blk.insertBefore(bar, pre);
  }
}

function copyIcon() {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.3,
    'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  for (const d of ['M5.5 5.5h8v8.5h-8z', 'M3.5 10.5h-.4A1.1 1.1 0 0 1 2 9.4V3.1A1.1 1.1 0 0 1 3.1 2h5.8A1.1 1.1 0 0 1 10 3.1v.4']) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** As loadRemoteImages: only a real click that went down on one of the page's own Copy buttons. */
function copyFence(e) {
  e.preventDefault();
  e.stopPropagation();
  const b = e.currentTarget, pressed = armed === b, blk = b.closest('.blk[data-src]');
  armed = null;
  if (!e.isTrusted || !pressed || !fenceButtons.has(b) || !blk || !current.path || !isMarkdown(current) || current.entry) return;
  const [start, end] = blockRange(blk);
  fenceCopying = b;
  post({ type: 'copy', path: current.path, fenceStart: start, fenceEnd: end });
}

/** Names each task checkbox by its item's text. The sanitizer drops <label> and prefixes the document's ids, so the ids are
 *  given here, after it, from a counter no document id can take. */
let taskLabels = 0;
function labelTasks(frag) {
  for (const t of frag.querySelectorAll('li.task span.task-text:not([id])')) {
    const box = t.previousElementSibling;
    if (!box || !box.matches('input[type=checkbox]')) continue;
    t.id = `sb-task-${++taskLabels}`;
    box.setAttribute('aria-labelledby', t.id);
  }
}

// Swift's content rule list is what blocks remote images; this shows where they are and offers the one-shot load. The load
// button is made here and remembered, so a document's own <button>, whatever it looks like, can never ask for the load.
const REMOTE = /^\s*(https?:)?\/\//i;
const loadButtons = new WeakSet();
function blockRemoteImages(frag) {
  const remote = (v) => REMOTE.test(v || '') || /(^|,)\s*(https?:)?\/\//i.test(v || '');
  frag.querySelectorAll('source[srcset]').forEach((n) => { if (remote(n.getAttribute('srcset'))) n.remove(); });
  frag.querySelectorAll('image, feImage').forEach((n) => { if (remote(n.getAttribute('href') || n.getAttribute('xlink:href'))) n.remove(); });
  frag.querySelectorAll('[background], [poster]').forEach((n) => { n.removeAttribute('background'); n.removeAttribute('poster'); });
  frag.querySelectorAll('img').forEach((n) => {
    if (!remote(n.getAttribute('src')) && !remote(n.getAttribute('srcset'))) return;
    const box = el('span', 'img-blocked');
    box.append(el('span', 'img-alt', n.getAttribute('alt') || 'Remote image'));
    const b = el('button', 'img-load', 'Load images from the web');
    b.type = 'button';
    b.title = 'Loads this document\u2019s remote images once, for this preview. Their servers can see that it was opened.';
    loadButtons.add(b);
    b.addEventListener('pointerdown', (e) => { armed = e.isTrusted ? b : null; });
    b.addEventListener('click', loadRemoteImages);
    box.append(b);
    n.replaceWith(box);
  });
}

/** Only a real click on one of the page's own load buttons: never a script-made event, never a button from the document, and
 *  never a click forwarded from elsewhere (a label's activation is trusted too), so the pointer must have gone down on it. */
let armed = null;
function loadRemoteImages(e) {
  e.preventDefault();
  e.stopPropagation();
  const b = e.currentTarget, pressed = armed === b;
  armed = null;
  if (!e.isTrusted || !pressed || !loadButtons.has(b) || !current.path) return;
  post({ type: 'loadRemoteImages', path: current.path });
}

// ---------- an image that did not load ----------
// Its placeholder shows the alt text, the path as the document wrote it and why. For a local file the extension answers why
// (imageStatus), for the paths that failed only. The Reveal button is made here and remembered, like the load button, so
// nothing in the document can press it.
const IMG_REASONS = { missing: 'Not found', unreadable: 'Can’t read', unsupported: 'Unsupported format', tooLarge: 'Too large to show',
  notDownloaded: 'Not downloaded from iCloud' };
const IMG_ASK_MAX = 256;
let imgAsked = new Set();
let imgStatus = new Map();
const imgWaiting = new Map();
const imgOf = new WeakMap();
const imgRetried = new WeakSet();
const revealButtons = new WeakMap();
let imgAsk = null;

function watchImage(img) { img.addEventListener('error', () => imageFailed(img), { once: true }); }

function imageFailed(img) {
  if (!img.parentNode) return;
  const src = img.getAttribute('src') || '';
  let url = null, written = img.classList.contains('wl-img') ? img.dataset.wl || '' : src;
  try { url = new URL(src, document.baseURI); } catch { /* shown as written */ }
  try { written = decodeURI(written); } catch { /* kept encoded */ }
  const box = el('span', 'img-missing');
  const text = el('span', 'img-missing-text');
  const alt = img.getAttribute('alt');
  if (alt) text.append(el('span', 'img-missing-alt', alt));
  if (written) text.append(el('span', 'img-missing-path', written));
  const why = text.appendChild(el('span', 'img-missing-why'));
  box.append(icon('image', 20), text);
  box.title = written;
  imgOf.set(box, img);
  img.replaceWith(box);
  let path = null;
  if (url && url.protocol === 'spacebar:' && url.host === 'file') try { path = decodeURIComponent(url.pathname); } catch { /* not asked about */ }
  if (path) {
    if (imgStatus.has(path)) imageReason(box, path, imgStatus.get(path));
    else askImage(path, box);
  } else if (url && /^https?:$/.test(url.protocol)) {
    why.append(el('span', 'img-reason', 'Couldn’t load'), el('span', 'img-host', url.hostname));
  } else why.append(el('span', 'img-reason', 'Couldn’t load'));
}

function askImage(path, box) {
  if (!imgWaiting.has(path)) imgWaiting.set(path, []);
  imgWaiting.get(path).push(box);
  if (imgAsk) return;
  imgAsk = setTimeout(() => {
    imgAsk = null;
    const paths = [...imgWaiting.keys()].filter((p) => !imgAsked.has(p) && imgAsked.size < IMG_ASK_MAX && imgAsked.add(p));
    for (let i = 0; i < paths.length && current.path; i += 64) post({ type: 'imageStatus', doc: current.path, paths: paths.slice(i, i + 64) });
  }, 0);
}

function imageReason(box, path, s) {
  const img = imgOf.get(box);
  if (s.reason === 'ok') {
    // Readable now (it appeared, or its read was cut short): tried once more, and a second failure is the file itself.
    imgStatus.set(path, { ...s, reason: 'unsupported' });
    if (!img || imgRetried.has(img) || !box.isConnected) return imageReason(box, path, imgStatus.get(path));
    const again = img.cloneNode(false);
    imgRetried.add(again);
    watchImage(again);
    box.replaceWith(again);
    return;
  }
  const why = box.querySelector('.img-missing-why');
  why.replaceChildren(el('span', 'img-reason', IMG_REASONS[s.reason] || 'Couldn’t load'));
  if (typeof s.suggest === 'string' && s.suggest) why.append(el('span', 'img-hint', `Did you mean ${s.suggest}?`));
  if (s.folder === true) {
    const b = el('button', 'img-reveal', 'Reveal folder');
    b.type = 'button';
    b.title = 'Shows the folder this image should be in, in Finder';
    revealButtons.set(b, path);
    b.addEventListener('pointerdown', (e) => { armed = e.isTrusted ? b : null; });
    b.addEventListener('click', revealImageFolder);
    why.append(b);
  }
}

/** As loadRemoteImages: only a real click that went down on one of the page's own Reveal buttons. */
function revealImageFolder(e) {
  e.preventDefault();
  e.stopPropagation();
  const b = e.currentTarget, pressed = armed === b, path = revealButtons.get(b);
  armed = null;
  if (!e.isTrusted || !pressed || !path || !current.path) return;
  post({ type: 'revealImageFolder', doc: current.path, path });
}

/** Mermaid's strict mode disables click directives but keeps markup in labels; links and positioning there are the document's. */
function tameMermaid(nodes, blocked = mermaidBlocked()) {
  for (const n of nodes) {
    if (blocked) n.querySelectorAll('img, image, feImage').forEach((i) => { if (/^\s*(https?:)?\/\//i.test(i.getAttribute('src') || i.getAttribute('href') || i.getAttribute('xlink:href') || '')) i.remove(); });
    n.querySelectorAll('a').forEach((a) => a.replaceWith(...a.childNodes));
    n.querySelectorAll('foreignObject [style]').forEach((e) => { if (/position|z-index|inset/i.test(e.getAttribute('style'))) e.removeAttribute('style'); });
  }
}

/** The theme's colours as #rrggbb: mermaid derives shades from its variables, so it needs concrete colours, not var() or
 *  system colour keywords. A translucent colour is flattened onto the background. */
function themeColors() {
  const probe = document.body.appendChild(el('span'));
  probe.hidden = true;
  const read = (v) => {
    probe.style.color = `var(${v})`;
    const s = getComputedStyle(probe).color;
    const n = (s.match(/[\d.]+%?/g) || []).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)));
    const srgb = s.startsWith('color(');
    const rgb = n.slice(0, 3).map((x) => (srgb ? x * 255 : x));
    return { rgb: rgb.length === 3 ? rgb : [128, 128, 128], a: n.length > 3 ? n[3] : 1 };
  };
  const bg = read('--bg').rgb;
  const flat = (v) => { const c = read(v); return c.rgb.map((x, i) => x * c.a + bg[i] * (1 - c.a)); };
  const out = { bg, fg: flat('--fg'), muted: flat('--muted'), border: flat('--border'), codeBg: flat('--code-bg'), accent: flat('--accent'),
    edge: flat('--diagram-edge'), line: flat('--diagram-line') };
  out.font = getComputedStyle(document.body).fontFamily;
  probe.remove();
  return out;
}

const hex = (c) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const mixc = (a, b, t) => a.map((x, i) => x * (1 - t) + b[i] * t);

function mermaidConfig() {
  const c = themeColors();
  const dark = (0.2126 * c.bg[0] + 0.7152 * c.bg[1] + 0.0722 * c.bg[2]) / 255 < 0.45;
  const node = hex(mixc(c.bg, c.accent, dark ? 0.2 : 0.1));
  return {
    startOnLoad: false, securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false }, theme: 'base',
    themeVariables: {
      darkMode: dark, background: hex(c.bg), fontFamily: c.font, fontSize: '14px', textColor: hex(c.fg),
      primaryColor: node, primaryTextColor: hex(c.fg), primaryBorderColor: hex(c.edge),
      secondaryColor: hex(c.codeBg), secondaryTextColor: hex(c.fg), secondaryBorderColor: hex(c.border),
      tertiaryColor: hex(mixc(c.bg, c.fg, 0.05)), tertiaryTextColor: hex(c.fg), tertiaryBorderColor: hex(c.border),
      mainBkg: node, nodeBorder: hex(c.edge), lineColor: hex(c.line), titleColor: hex(c.fg),
      clusterBkg: hex(c.codeBg), clusterBorder: hex(c.border), edgeLabelBackground: hex(c.bg),
      noteBkgColor: hex(c.codeBg), noteTextColor: hex(c.fg), noteBorderColor: hex(c.border),
    },
  };
}

let mermaidLoaded = null;
function loadMermaid() {
  if (!mermaidLoaded) {
    mermaidLoaded = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'spacebar://bundle/vendor/mermaid.min.js';
      s.onload = () => resolve();
      s.onerror = (e) => { mermaidLoaded = null; reject(e); };
      document.head.appendChild(s);
    });
  }
  return mermaidLoaded;
}

// Mermaid lays a diagram out inside the element it draws into, so drawing in the document showed the source, then an empty
// block, then a half-laid-out SVG. Every diagram is drawn off screen (#mm-stage) and put in whole; until then it is a blank
// placeholder, as tall as the diagram last drawn in its place. Runs are queued: mermaid's configuration is global.
const mermaidSrc = new WeakMap();
// Finished SVGs ({ svg, id }) by configuration, width and source, so a redraw (an edit, a live reload) puts an unchanged
// diagram back at once.
const mermaidCache = new Map();
const MERMAID_CACHE_MAX = 48;
const MERMAID_MIN_H = 120;
let mermaidQueue = Promise.resolve();
const mermaidWhy = new WeakMap();
/** Mermaid's error as one short line: "Parse error on line 2", the first line of anything else. */
function mermaidReason(e) {
  const msg = String((e && (e.message || e.str)) || '').trim();
  const line = /Parse error on line (\d+)/.exec(msg);
  if (line) return `Mermaid couldn’t parse line ${line[1]} of this diagram.`;
  const first = msg.split('\n')[0].slice(0, 160);
  return first ? `Mermaid couldn’t draw this diagram: ${first}` : 'Mermaid couldn’t draw this diagram.';
}
let mermaidSeq = 0;

const mermaidBlocked = () => settings.remoteImages !== true && current.remoteImagesOnce !== true;
// Some diagrams (gantt) size themselves to the width they are drawn at: the stage takes the document column's.
function docWidth() {
  const d = $('doc'), cs = getComputedStyle(d);
  return Math.max(200, Math.round(d.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)));
}
const mermaidKey = (cfg, blocked, width) => `${JSON.stringify(cfg)}|${blocked ? 'b' : 'a'}|${width}`;
function cacheSVG(key, entry) {
  mermaidCache.delete(key);
  mermaidCache.set(key, entry);
  if (mermaidCache.size > MERMAID_CACHE_MAX) mermaidCache.delete(mermaidCache.keys().next().value);
}

/** Mermaid's SVG, parsed inert (a template loads nothing) and tamed before it can reach the page. */
function tamedSVG(svg, blocked) {
  const t = document.createElement('template');
  t.innerHTML = svg;
  tameMermaid([t.content], blocked);
  return t.innerHTML;
}

/** A cached SVG under a fresh id (its markers and scoped styles use it), so two copies never share ids. */
function reId(entry) {
  const id = `sbm${++mermaidSeq}x`;
  return entry.svg.split(entry.id).join(id);
}

function mermaidStage() {
  let s = document.getElementById('mm-stage');
  if (!s) {
    s = el('div');
    s.id = 'mm-stage';
    s.setAttribute('aria-hidden', 'true');
    document.body.append(s);
  }
  return s;
}

/** Takes each diagram's source out of a freshly rendered fragment, so it is never painted: a diagram drawn before in these
 *  colours goes back at once, any other becomes a placeholder `heights[i]` tall (the diagram that was in its place). */
function mountMermaid(frag, heights) {
  const nodes = [...frag.querySelectorAll('pre.mermaid')];
  if (!nodes.length) return;
  const cfg = mermaidConfig(), blocked = mermaidBlocked(), key = mermaidKey(cfg, blocked, docWidth());
  // The same diagram drawn at another width (the column changed since) stays up while it is drawn again at this one.
  const loose = mermaidKey(cfg, blocked, '');
  nodes.forEach((n, i) => {
    const src = n.textContent;
    mermaidSrc.set(n, src);
    const hit = mermaidCache.get(key + '\n' + src);
    if (hit) { n.innerHTML = reId(hit); return; }
    let near = null;
    for (const [k, v] of mermaidCache) if (k.startsWith(loose) && k.endsWith('\n' + src) && /^\d+$/.test(k.slice(loose.length, -src.length - 1))) near = v;
    if (near) { n.innerHTML = reId(near); n.classList.add('mm-stale'); return; }
    n.textContent = '';
    n.classList.add('mm-wait');
    n.style.setProperty('--mm-h', Math.max(MERMAID_MIN_H, Math.round(heights[i] || 0)) + 'px');
  });
}

/** Draws the diagrams still waiting, and with `redraw` every diagram again in the current colours. Nothing on screen changes
 *  until every SVG of the run is finished; then all of them go in at once. */
function runMermaid(redraw = true) {
  const job = mermaidQueue.then(async () => {
    const nodes = [...document.querySelectorAll('#doc pre.mermaid')].filter((n) => mermaidSrc.has(n));
    const todo = redraw ? nodes : nodes.filter((n) => n.matches('.mm-wait, .mm-stale'));
    if (!todo.length || !settings.mermaid) return;
    const done = new Map();
    try {
      await loadMermaid();
      if (document.fonts) await document.fonts.ready;
      const cfg = mermaidConfig();
      // Taken once: a remote-image grant during the run must not leave an untamed SVG under the blocked key.
      const blocked = mermaidBlocked(), width = docWidth();
      const key = mermaidKey(cfg, blocked, width);
      mermaid.initialize(cfg);
      const stage = mermaidStage();
      stage.style.width = width + 'px';
      for (const n of todo) {
        const src = mermaidSrc.get(n);
        const hit = mermaidCache.get(key + '\n' + src);
        if (hit) { done.set(n, reId(hit)); continue; }
        try {
          const id = `sbm${++mermaidSeq}x`;
          const svg = tamedSVG((await mermaid.render(id, src, stage)).svg, blocked);
          if (blocked === mermaidBlocked()) cacheSVG(key + '\n' + src, { svg, id });
          done.set(n, svg);
        } catch (e) {
          post({ type: 'log', msg: 'mermaid: ' + (e && (e.message || JSON.stringify(e))) });
          done.set(n, null);
          mermaidWhy.set(n, mermaidReason(e));
        }
      }
    } catch (e) {
      post({ type: 'log', msg: 'mermaid: ' + (e && (e.message || JSON.stringify(e))) });
      // Mermaid did not load or start: a diagram still waiting shows its source rather than stay blank.
      for (const n of todo) if (!done.has(n) && n.classList.contains('mm-wait')) done.set(n, null);
    } finally {
      mermaidStage().replaceChildren();
    }
    for (const [n, svg] of done) {
      if (!n.isConnected) continue;
      const fresh = n.classList.contains('mm-wait');
      n.classList.remove('mm-wait', 'mm-stale');
      n.style.removeProperty('--mm-h');
      if (svg === null) {
        // Not a diagram mermaid can draw: its source, marked as such and with mermaid's reason, is the honest thing to show.
        n.classList.add('mm-error');
        n.textContent = mermaidSrc.get(n);
        n.dataset.reason = mermaidWhy.get(n) || 'Mermaid couldn’t draw this diagram.';
        continue;
      }
      n.classList.remove('mm-error');
      delete n.dataset.reason;
      // Only a diagram's first appearance fades in; a redraw in new colours is a plain swap.
      n.classList.toggle('mm-in', fresh);
      n.innerHTML = svg;
    }
  });
  mermaidQueue = job.catch(() => {});
  return job;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { runMermaid(); syncPdf(); });
theme.onchange = () => runMermaid(); // a user theme or custom.css finished loading

// While editing, current.text is the page's own view of the document with the edit buffer applied (the native side saves the
// same text, so pushes of it are skipped), and editing.start/lines is the edited block's range in it.
let current = { text: '', path: '' };
let editing = null; // { seq, start, lines, text, selStart, selLen, tag } from the click until the edit ends
let retired = null; // { seq, start, lines } of the edit a click just replaced; its late keys still arrive
let editSeq = 0;
let docVer = 0;
let stickyStatus = ''; // a warning that must stay up (text that is not saved), shown in the banner until native clears it

const INLINE_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

function editorHTML() {
  const { text, selStart, selLen } = editing;
  const mid = selLen ? `<span class="sel">${esc(text.slice(selStart, selStart + selLen))}</span>` : '<span class="caret"></span>';
  return esc(text.slice(0, selStart)) + mid + esc(text.slice(selStart + selLen)) + '\u200B';
}

const editorEl = () => document.querySelector('#doc > .md-editing');
/** Keeps the caret of a block being typed into on screen, clear of the toolbar row and the bottom edge (scroll-padding). */
function revealCaret() {
  const c = editorEl() && editorEl().querySelector('.caret, .sel');
  if (c) c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** Replaces the rendered blocks of the edited source range with the raw-source editor. */
function spliceEditor(range) {
  const [s, e] = range;
  const el = document.createElement(INLINE_TAGS.has(editing.tag) ? editing.tag : 'DIV');
  el.className = monoSource(editing.text) ? 'md-editing mono' : 'md-editing';
  el.dataset.src = `${s},${e}`;
  el.innerHTML = editorHTML();
  const blocks = [...$('doc').children];
  const inside = blocks.filter((b) => b.dataset.src && +b.dataset.src.split(',')[0] >= s && +b.dataset.src.split(',')[0] < e);
  const after = blocks.find((b) => b.dataset.src && +b.dataset.src.split(',')[0] >= e);
  $('doc').insertBefore(el, inside[0] || after || null);
  inside.forEach((b) => b.remove());
}

/** Source whose spacing carries meaning, edited in the code font: a code fence (a diagram's too), display math, an indented
 *  code block or a table. */
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const monoSource = (t) => /^\s{0,3}(```|~~~)|^\s{0,3}\$\$|^( {4}|\t)/.test(t) || (t.includes('|') && TABLE_RULE.test(t.split('\n', 2)[1] || ''));

/** A rendered block's line range in current.text: blocks below the editor shift by the lines typed since the last render. */
function blockRange(b) {
  let [s, e] = b.dataset.src.split(',').map(Number);
  const ed = editorEl();
  if (editing && ed && b !== ed) {
    const [es, ee] = ed.dataset.src.split(',').map(Number);
    if (s >= ee) { const d = editing.lines - (ee - es); s += d; e += d; }
  }
  return [s, e];
}

/** Every redraw makes new diagram nodes holding their source; each is drawn here, whatever redrew the document. */
let drawnMermaid = Promise.resolve();
/** The boxes that may scroll on their own, in document order: a code view, a code block, a wide table, a JSON tree. */
const ownScrollers = () => $('doc').querySelectorAll('.code-view, .json-tree, pre, :scope > table');
let drawnDoc = '', drawnScroll = new Map();
function draw() {
  if (editing && !editing.whole && rawOn(current)) { stopEditing(); return; }
  if (!gridWanted(current)) gridStop();
  clearKind();
  // The same file drawn again (a change on disk, a setting) keeps each box's own scroll, and a zoomed image's pan. Its Raw and
  // rendered views each keep their own, so Raw turned off finds the code blocks and tables where they were.
  const file = `${current.path}\n${current.entry ? current.entry.name : ''}`, which = `${file}\n${rawOn(current)}`, same = which === drawnDoc;
  if (!drawnDoc.startsWith(file + '\n')) drawnScroll = new Map();
  else drawnScroll.set(drawnDoc, [...ownScrollers()].map((b) => [b.scrollLeft, b.scrollTop]));
  const kept = drawnScroll.get(which) || [];
  const stage = same && $('doc').querySelector('.img-stage');
  imgPan = stage ? [stage.scrollLeft, stage.scrollTop] : null;
  drawnDoc = which;
  if (isMarkdown(current) && rawOn(current)) root.dataset.raw = ''; else delete root.dataset.raw;
  if (anchorOn()) anchorObserver.observe($('doc')); else anchorObserver.unobserve($('doc'));
  const restore = () => ownScrollers().forEach((b, i) => { if (kept[i]) [b.scrollLeft, b.scrollTop] = kept[i]; });
  if (!isMarkdown(current) || rawOn(current)) {
    $('doc').replaceChildren(viewNode(current));
    restore();
    // The view no longer shows the file's text (Raw turned off): the edit ends.
    if (editing && editing.whole && !paintTextEditor()) {
      const seq = editing.seq;
      endTextEditing();
      post({ type: 'editStop', seq });
    }
    decorate();
    syncPdf();
    findAfterDraw();
    if (!pop.hidden) syncPopover();
    return;
  }
  const heights = [...document.querySelectorAll('#doc pre.mermaid')].map((n) => n.getBoundingClientRect().height);
  const frag = render(current.text);
  mountMermaid(frag, heights);
  $('doc').replaceChildren(frag);
  restore();
  if (editing) spliceEditor([editing.start, editing.start + editing.lines]);
  setKind(current, [fmtSize(current.entry ? current.size : textBytes(current.text))]);
  decorate();
  syncPdf();
  findAfterDraw();
  if (!pop.hidden) syncPopover();
  if (settings.mermaid && document.querySelector('#doc pre.mermaid:is(.mm-wait, .mm-stale)')) drawnMermaid = runMermaid(false);
}

/** Rendered text of a range, without KaTeX's hidden MathML copy of each formula. */
function visibleText(range) {
  const frag = range.cloneContents();
  frag.querySelectorAll('.katex-mathml, .fence-bar').forEach((n) => n.remove());
  return frag.textContent.replace(/\u200B/g, '');
}

/** Maps a click inside rendered text to an offset in the block's markdown by matching rendered characters in source order. */
function sourceOffset(block, src, x, y) {
  const r = document.caretRangeFromPoint(x, y);
  if (!r || !block.contains(r.startContainer)) return src.length;
  const pre = document.createRange();
  pre.selectNodeContents(block);
  pre.setEnd(r.startContainer, r.startOffset);
  const rendered = visibleText(pre);
  // A fenced block renders only its content, which starts after the opening fence line.
  let i = /^\s{0,3}(```|~~~)/.test(src) && src.includes('\n') ? src.indexOf('\n') + 1 : 0;
  for (const ch of rendered) {
    // Whitespace between rendered elements (list items, table cells) has no counterpart in the source.
    if (/\s/.test(ch)) { if (/\s/.test(src[i] || '')) i++; continue; }
    const j = src.indexOf(ch, i);
    if (j < 0) break;
    i = j + ch.length;
  }
  // Before a character, skip markup up to it on the same line (a list marker, `# `, `**`) so typing lands inside the text.
  const post = document.createRange();
  post.selectNodeContents(block);
  post.setStart(r.startContainer, r.startOffset);
  const next = [...visibleText(post)][0];
  if (next && !/\s/.test(next)) {
    const j = src.indexOf(next, i);
    if (j >= 0 && !src.slice(i, j).includes('\n')) i = j;
  }
  return i;
}

/** Offset in the edit buffer under a point in the editor, which shows the buffer verbatim plus a caret marker; `miss` where the
 *  point is on no text of the editor. */
function editorOffset(el, x, y, miss = editing.text.length) {
  const r = document.caretRangeFromPoint(x, y);
  if (!r || !el.contains(r.startContainer)) return miss;
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(r.startContainer, r.startOffset);
  return Math.min(pre.toString().replace(/\u200B/g, '').length, editing.text.length);
}

const words = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;

/** The word under offset `i` (or just before it, at a word's end); an empty range between words. */
function wordAt(text, i) {
  if (!words || !text) return [i, i];
  const seg = words.segment(text);
  let w = seg.containing(Math.min(i, text.length - 1));
  if ((!w || !w.isWordLike) && i > 0) w = seg.containing(i - 1);
  return w && w.isWordLike ? [w.index, w.index + w.segment.length] : [i, i];
}

/** The line holding offset `i`, with its line break, as a triple-click in a text view selects it. */
function lineAt(text, i) {
  const j = text.indexOf('\n', i);
  return [i > 0 ? text.lastIndexOf('\n', i - 1) + 1 : 0, j < 0 ? text.length : j + 1];
}

/** A run of ↑ and ↓ keeps its x only while the selection is the one the last of them made. */
function keepGoal() {
  const g = editing.goal;
  if (g && (g.text !== editing.text || g.at[0] !== editing.selStart || g.at[1] !== editing.selLen)) editing.goal = null;
}

function select(start, len) {
  Object.assign(editing, { selStart: start, selLen: len, goal: null });
  const el = editorEl();
  if (editing.whole) paintTextEditor();
  else if (el) el.innerHTML = editorHTML();
  post({ type: 'editSelect', seq: editing.seq, start, length: len });
}

/** Where offset `k` of the editor's text is drawn: the caret's x and its line's top and bottom, in the window. */
function caretBox(el, k) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = null, off = 0;
  for (let n, pos = 0; (n = w.nextNode()); pos += n.length) {
    if (k > pos + n.length) continue;
    node = n;
    off = k - pos;
    if (k < pos + n.length) break;
  }
  if (!node) return null;
  const r = document.createRange();
  r.setStart(node, off);
  const q = r.getClientRects()[0] || r.getBoundingClientRect();
  return { x: q.left, top: q.top, bottom: q.bottom };
}

/** The selection after ↑ or ↓ (`m.extend`: with ⇧) from [m.start, m.start + m.length), as a text view moves: by the lines
 *  as wrapped on screen, to the x the first of a run of such moves started at, and from the first or last line to the text's
 *  start or end. Lines that do not wrap keep the column instead. */
function verticalMove(m) {
  const el = document.querySelector(EDITOR_EL), text = editing.text, s = m.start, t = m.start + m.length;
  const fixed = m.extend ? (m.length && editing.anchor === t ? t : m.length && editing.anchor === s ? s : m.down ? s : t) : null;
  const from = fixed === null ? (m.down ? t : s) : fixed === s ? t : s;
  const g = editing.goal && editing.goal.text === text && editing.goal.at[0] === s && editing.goal.at[1] === m.length ? editing.goal : null;
  let to, goal;
  if (!/wrap|break/.test(getComputedStyle(el).whiteSpace)) {
    const [ls, le] = lineAt(text, from), col = g ? g.col : from - ls;
    const [ns, ne] = m.down ? lineAt(text, le) : lineAt(text, ls - 1);
    if (m.down) to = le === text.length && text[le - 1] !== '\n' ? text.length : Math.min(ns + col, text[ne - 1] === '\n' ? ne - 1 : ne);
    else to = ls === 0 ? 0 : Math.min(ns + col, ls - 1);
    goal = { col };
  } else {
    let er = el.getBoundingClientRect();
    const b = caretBox(el, from), first = caretBox(el, 0), last = caretBox(el, text.length);
    if (!b || !first || !last) return null;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || b.bottom - b.top;
    const x = g ? g.x : b.x - er.left, y = g ? g.y : (b.top + b.bottom) / 2 - er.top;
    if (!m.down && y - lh / 2 < first.bottom - er.top - 1) to = 0;
    else if (m.down && y + lh / 2 > last.top - er.top + 1) to = text.length;
    else {
      const ty = y + (m.down ? lh : -lh), [top, bottom] = docRows();
      // The line must be on screen to find the text on it.
      const at = er.top + ty, d = at - lh < top ? at - lh - top : at + lh > bottom ? at + lh - bottom : 0;
      if (d) { window.scrollBy({ top: d, behavior: 'instant' }); er = el.getBoundingClientRect(); }
      to = editorOffset(el, Math.min(Math.max(er.left + x, er.left + 1), er.right - 1), er.top + ty, null);
      if (to === null) return null;
      // Past the end of a line wrapped at a space the point is after the space, at the start of the next line; the caret stays
      // before it, on this one. A word broken across lines has no such place.
      const c = caretBox(el, to);
      if (to > 0 && /[ \t]/.test(text[to - 1]) && c && c.top - er.top > ty) to--;
      goal = { x, y: ty };
    }
    goal = goal || { x, y };
  }
  const [a, z] = fixed === null ? [to, to] : [Math.min(fixed, to), Math.max(fixed, to)];
  if (fixed !== null) editing.anchor = fixed;
  editing.goal = { ...goal, text, at: [a, z - a] };
  return [a, z - a];
}

/** Replaces lines [at, at+old) of current.text and shifts the edit ranges below them. */
function splice(at, old, next, ver) {
  const lines = current.text.split('\n');
  lines.splice(at, old, ...next);
  current.text = lines.join('\n');
  const d = next.length - old;
  for (const r of [editing, retired]) if (r && r.start >= at + old) r.start += d;
  docVer = ver;
}

const now = () => performance.timeOrigin + performance.now();
const utf8 = new TextEncoder();
let bytesMemo = { text: null, n: 0 };
/** The document's size in UTF-8, counted once per text. */
function textBytes(t) {
  if (bytesMemo.text !== t) bytesMemo = { text: t, n: utf8.encode(t).length };
  return bytesMemo.n;
}
const afterPaint = (f) => requestAnimationFrame(() => setTimeout(f, 0));

/** Shows the editor with its caret at once; the native side is told in parallel and ends the edit if it cannot take the keyboard. */
function beginEdit(block, e, tClick) {
  clearTimeout(fenceTimer);
  if (updateBusy) { window.sb.status('Updating…'); return; }
  // Find's index holds the text nodes the editor is about to change.
  closeFind();
  let [start, end] = blockRange(block);
  const all = current.text.split('\n');
  // A list's source range can take in the blank line after it; the editor shows the block's own lines only.
  while (end - 1 > start && !all[end - 1].trim()) end--;
  const src = all.slice(start, end).join('\n');
  const caret = sourceOffset(block, src, e.clientX, e.clientY);
  const r = block.getBoundingClientRect();
  const hadEditor = !!editing;
  retired = editing && { seq: editing.seq, start: editing.start, lines: editing.lines };
  editing = { seq: ++editSeq, start, lines: end - start, text: src, selStart: caret, selLen: 0, tag: block.tagName };
  const tMapped = now();
  if (hadEditor) draw(); else spliceEditor([start, end]);
  syncEditPill();
  post({ type: 'editBlock', path: current.path, seq: editing.seq, start, end, text: src, caret, tag: block.tagName,
         clickX: e.clientX - r.left, clickY: e.clientY - r.top, width: r.width, height: r.height, ver: docVer, tClick, tMapped });
  afterPaint(() => post({ type: 'caretPainted', t: now() }));
}

// ---------- editing a whole text file (code, text, the text of JSON and CSV, and Markdown in Raw) ----------

/** Offset in `code`'s text under a point. */
function textOffset(code, x, y) {
  const r = document.caretRangeFromPoint(x, y);
  if (!r || !code.contains(r.startContainer)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(code);
  pre.setEnd(r.startContainer, r.startOffset);
  return pre.toString().length;
}

/** Draws the caret at `start` (len 0) or wraps the selection in `.sel`, among `root`'s text nodes (highlighted or one plain node). */
function markText(root, start, len) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  let pos = 0;
  if (!len) {
    // At a boundary the caret goes at the start of the next node: after a block's last line break it would open a line.
    for (const n of nodes) {
      if (start < pos + n.length) { n.splitText(start - pos).before(el('span', 'caret')); return; }
      pos += n.length;
    }
    (nodes.length ? nodes[nodes.length - 1].parentNode : root).append(el('span', 'caret'));
    return;
  }
  const end = start + len;
  for (let n of nodes) {
    const a = pos, b = pos + n.length;
    pos = b;
    if (b <= start || a >= end) continue;
    if (start > a) n = n.splitText(start - a);
    if (end < b) n.splitText(end - Math.max(a, start));
    const s = el('span', 'sel');
    n.before(s);
    s.append(n);
  }
}

// A plain edit's text in blocks of this many lines, so a keystroke lays out one block rather than the whole file.
const EDIT_CHUNK = 200;

function textChunks(code, text) {
  const chunks = [];
  let start = 0;
  do {
    let end = start;
    for (let n = 0; n < EDIT_CHUNK && end < text.length; n++) { const j = text.indexOf('\n', end); end = j < 0 ? text.length : j + 1; }
    chunks.push({ start, end, node: el('span', 'tchunk', text.slice(start, end)) });
    start = end;
  } while (start < text.length);
  code.replaceChildren(...chunks.map((c) => c.node));
  return chunks;
}

function unmark(root) {
  root.querySelectorAll('.caret').forEach((c) => c.remove());
  root.querySelectorAll('.sel').forEach((s) => s.replaceWith(...s.childNodes));
  root.normalize();
}

/** Replaces [from, to) of the text under `root` with `insert`, in its text nodes: what is typed takes the colour of the token
 *  it follows until the next highlight. */
function spliceText(root, from, to, insert) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walk.nextNode()) nodes.push(walk.currentNode);
  if (!nodes.length) { root.append(insert); return; }
  let pos = 0;
  for (const n of nodes) {
    const a = pos;
    pos += n.length;
    const s = Math.max(a, from), e = Math.min(pos, to);
    if (e > s) n.deleteData(s - a, e - s);
  }
  pos = 0;
  for (const n of nodes) {
    if (from === 0 || (from > pos && from <= pos + n.length) || n === nodes[nodes.length - 1]) { n.insertData(Math.min(from - pos, n.length), insert); return; }
    pos += n.length;
  }
}

let relightTimer = 0;
function relightSoon() {
  clearTimeout(relightTimer);
  relightTimer = setTimeout(() => { if (editing && editing.whole && editing.lit) { editing.lit = null; paintTextEditor(); } }, 200);
}

/** The block holding offset `at`: the first whose end is past it, else the last. */
function chunkAt(chunks, at) {
  let lo = 0, hi = chunks.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (chunks[mid].end > at) hi = mid; else lo = mid + 1; }
  return lo;
}

/** The file's text with the caret or selection, in place of its code view's text: small files stay highlighted as they change,
 *  larger ones are plain until the edit ends, redrawn only in the blocks a change or the caret touch. `change` is the last
 *  update's { from, to, length } in the text before it. False when the view shows something other than the file's text. */
function paintTextEditor(scroll = false, change = null) {
  const pre = document.querySelector('#doc pre.code[data-file-text]');
  if (!pre || !editing || !editing.whole) return false;
  const code = pre.querySelector('code') || pre;
  const { text, selStart, selLen } = editing;
  pre.classList.add('text-editing');
  const lang = pre.dataset.lang;
  if (lang && text.length <= HIGHLIGHT_NOW) {
    // Highlighted: a change goes into the tokens around it at once, and the whole is highlighted again once typing pauses.
    editing.chunks = null;
    if (editing.lit === code) {
      unmark(code);
      if (change) { spliceText(code, change.from, change.to, text.substr(change.from, change.length)); relightSoon(); }
    } else {
      code.replaceChildren(highlighted(text, lang));
      editing.lit = code;
    }
  } else {
    editing.lit = null;
    let ch = editing.chunks && editing.chunks.length && editing.chunks[0].node.parentNode === code ? editing.chunks : null;
    const dirty = new Set(ch ? editing.marked : []);
    if (ch && change) {
      const i = chunkAt(ch, change.from), d = change.length - (change.to - change.from);
      if (i !== chunkAt(ch, Math.max(change.from, change.to - 1))) ch = null;
      else {
        ch[i].end += d;
        for (let k = i + 1; k < ch.length; k++) { ch[k].start += d; ch[k].end += d; }
        dirty.add(i);
        // A block must end at a line break, or its last line would show split from the next block's first.
        if (i < ch.length - 1 && text[ch[i].end - 1] !== '\n') ch = null;
      }
    }
    if (!ch) { ch = editing.chunks = textChunks(code, text); dirty.clear(); }
    for (const k of dirty) if (ch[k]) ch[k].node.textContent = text.slice(ch[k].start, ch[k].end);
    editing.marked = [];
    for (let k = chunkAt(ch, selStart); k <= chunkAt(ch, selStart + selLen); k++) editing.marked.push(k);
  }
  markText(code, selStart, selLen);
  const gutter = pre.parentElement.querySelector('.gutter');
  const n = Math.max(1, lineCount(text) + (text.endsWith('\n') && selStart + selLen >= text.length ? 1 : 0));
  if (gutter && +gutter.dataset.n !== n) { gutter.dataset.n = n; gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); }
  if (settings.stats) $('stats').textContent = linesStat(lineCount(text));
  if (scroll) {
    const c = code.querySelector('.caret, .sel');
    // The line numbers are sticky over the text's left edge: the caret is revealed beside them, not under them.
    if (gutter && pre.parentElement) pre.parentElement.style.scrollPaddingLeft = gutter.offsetWidth + 8 + 'px';
    if (c) c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return true;
}

/** A click on the text of an editable file: the whole file is edited; the native side is told and takes the keyboard. */
function beginTextEdit(pre, e, tClick) {
  if (updateBusy) { window.sb.status('Updating…'); return; }
  const text = current.text;
  const at = textOffset(pre.querySelector('code') || pre, e.clientX, e.clientY);
  const caret = Math.min(at === null ? text.length : at, text.length);
  closeFind();
  const r = pre.getBoundingClientRect();
  editing = { seq: ++editSeq, whole: true, start: 0, lines: 0, text, selStart: caret, selLen: 0, tag: 'PRE' };
  const tMapped = now();
  paintTextEditor();
  syncEditPill();
  jsonCheckSoon();
  post({ type: 'editText', path: current.path, seq: editing.seq, caret, len: text.length, clickX: e.clientX - r.left, clickY: e.clientY - r.top,
         width: r.width, height: r.height, tClick, tMapped });
  afterPaint(() => post({ type: 'caretPainted', t: now() }));
}

/** Ends a whole-file edit on the page: its text becomes the view's (a new object, so JSON and CSV parse it afresh). */
function endTextEditing() {
  if (editing && editing.whole) current = { ...current, text: editing.text };
  editing = null;
  retired = null;
  syncEditPill();
}

// ---------- what editing says about itself: the pill while editing, a tick after each save, and Undo once it has ended ----------

let savedTimer = 0;
let canUndo = false, canRedo = false;
function syncEditPill() {
  if (editing) $('edit-tip').hidden = true;
  $('edit-pill').hidden = !editing && !$('edit-pill').classList.contains('saved');
  $('edit-pill').classList.toggle('active', !!editing);
  $('undo').hidden = !!editing || !canUndo;
}

// JSON as typed: where it stops being JSON, said quietly above the text. It is saved either way.
const strictJSON = (p) => p.view === 'json' && !/\.(jsonc|json5)$/i.test(p.name || '');
const isJSONLines = (p) => /\.(jsonl|ndjson)$/i.test(p.name || '');
const blankJSONLine = (line) => /^[ \t\r]*$/.test(line);
const jsonFormat = (p) => isJSONLines(p) ? 'JSON Lines' : 'JSON';
let jsonCheckTimer = 0;

function jsonCheckSoon() {
  clearTimeout(jsonCheckTimer);
  if (!strictJSON(current)) return;
  jsonCheckTimer = setTimeout(() => {
    const box = document.querySelector('#doc .viewer-json');
    if (!box || !editing || !editing.whole) return;
    const at = isJSONLines(current) ? parseJSONLines(editing.text).at : jsonErrorAt(editing.text);
    let n = box.querySelector('.json-warn');
    if (at === null) { if (n) n.remove(); return; }
    if (!n) { n = note(''); n.classList.add('json-warn'); box.querySelector('.viewer-head').after(n); }
    n.textContent = `Invalid ${jsonFormat(current)} at ${jsonWhere(editing.text, at)}. It is saved as typed.`;
  }, 150);
}

function jsonWhere(text, at) {
  const before = text.slice(0, at);
  const nl = before.lastIndexOf('\n');
  return `line ${(before.match(/\n/g) || []).length + 1}, column ${at - nl}`;
}

/** The offset where `t` stops being JSON, or null when it is JSON. JSON.parse says only whether; this finds where, without
 *  recursion, so no nesting depth can overflow the stack. */
function jsonErrorAt(t) {
  try { JSON.parse(t); return null; } catch (e) { /* located below */ }
  const n = t.length, stack = [];
  let i = 0, want = 'value';
  const ws = () => { while (i < n && ' \t\n\r'.includes(t[i])) i++; };
  const str = () => {
    for (i++; i < n; i++) {
      const c = t.charCodeAt(i);
      if (c === 34) { i++; return true; }
      if (c < 32) return false;
      if (c === 92) {
        const e = t[i + 1];
        if (e === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(t.substr(i + 2, 4))) return false; i += 5; } else if (e && '"\\/bfnrt'.includes(e)) i++; else return false;
      }
    }
    return false;
  };
  const SCALAR = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
  for (;;) {
    ws();
    if (want === 'value') {
      const c = t[i];
      if (c === '{' || c === '[') {
        i++;
        ws();
        if (t[i] === (c === '{' ? '}' : ']')) { i++; want = 'after'; continue; }
        stack.push(c);
        want = c === '{' ? 'key' : 'value';
        continue;
      }
      if (c === '"') { if (!str()) return i; } else {
        SCALAR.lastIndex = i;
        const m = SCALAR.exec(t);
        if (!m) return i;
        i += m[0].length;
      }
      want = 'after';
    } else if (want === 'key') {
      if (t[i] !== '"' || !str()) return i;
      ws();
      if (t[i] !== ':') return i;
      i++;
      want = 'value';
    } else {
      const top = stack[stack.length - 1];
      if (!top) return i < n ? i : null;
      if (t[i] === ',') { i++; want = top === '{' ? 'key' : 'value'; } else if (t[i] === (top === '{' ? '}' : ']')) { i++; stack.pop(); } else return i;
    }
  }
}

// ---------- table of contents and reading stats (outside #doc, rebuilt after every draw) ----------

let tocTargets = [];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Scrolls to the document's heading named `h` (a wikilink's #heading, or a TOC entry's), exactly or else by prefix. */
function scrollToHeading(h, smooth) {
  const want = String(h).trim().toLowerCase();
  if (!want) return;
  const hs = [...$('doc').querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)')];
  const t = hs.find((x) => headingText(x).toLowerCase() === want) || hs.find((x) => headingText(x).toLowerCase().startsWith(want));
  if (t) t.scrollIntoView({ behavior: smooth && !reducedMotion.matches ? 'smooth' : 'auto', block: 'start' });
}

/** `#name` in the document: a heading's id, a footnote or its reference, as the sanitizer prefixed them, else a heading whose
 *  anchor would be that name. */
function inPageLink(name) {
  let id = name;
  try { id = decodeURIComponent(name); } catch { /* used as written */ }
  const doc = $('doc');
  const byId = (x) => { const t = document.getElementById(x); return t && doc.contains(t) ? t : null; };
  const t = byId('user-content-' + id) || byId('user-content-' + slug(id))
    || [...doc.querySelectorAll(':scope > :is(h1, h2, h3, h4, h5, h6)')].find((h) => slug(headingText(h)) === slug(id));
  if (t) t.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
}

function headingText(h) {
  const c = h.cloneNode(true);
  c.querySelectorAll('.katex-mathml').forEach((n) => n.remove());
  return c.textContent.trim();
}

function buildToc() {
  const nav = $('toc');
  const hs = [...$('doc').querySelectorAll(':scope > h1, :scope > h2, :scope > h3')].filter((h) => !h.classList.contains('md-editing'));
  // A note with no TOC takes the TOC's room. While a block is edited the TOC stays shown or hidden as it was, so the column
  // does not change width under the caret; the draw that ends the edit decides afresh.
  const show = settings.toc !== 'off' && (editing && !editing.whole ? !nav.hidden
    : settings.toc === 'on' ? hs.length > 0 : settings.toc === 'auto' && hs.length >= 3);
  tocTargets = show ? hs : [];
  if (!show) { nav.hidden = true; nav.replaceChildren(); return; }
  const top = Math.min(...hs.map((h) => +h.tagName[1]));
  // The entries already there are kept and only changed where they differ: one taken out and put back loses its hover until
  // the pointer moves, which showed as a flicker under a still pointer on every save and setting.
  if (!nav.querySelector(':scope > .toc-title')) nav.replaceChildren(el('div', 'toc-title', 'Contents'));
  const old = [...nav.querySelectorAll(':scope > a')];
  if (tocPath !== `${current.path}\n${current.entry ? current.entry.name : ''}`) old.forEach((a) => a.classList.remove('active'));
  hs.forEach((h, i) => {
    const level = 'l' + (+h.tagName[1] - top + 1), text = headingText(h);
    let a = old[i];
    if (!a) { a = el('a'); a.href = '#'; nav.append(a); }
    if (!a.classList.contains(level)) { const on = a.classList.contains('active'); a.className = level; a.classList.toggle('active', on); }
    if (a.textContent !== text) a.textContent = text;
    if (a.title !== text) a.title = text;
    if (a.dataset.toc !== String(i)) a.dataset.toc = i;
  });
  old.slice(hs.length).forEach((a) => a.remove());
  nav.hidden = false;
  requestAnimationFrame(spy);
}

/** Marks the section being read: the last heading in the top part of the window, and the last one once the page is scrolled
 *  to its end (the sections there may never reach the top). */
function spy() {
  if (!tocTargets.length) return;
  let cur = 0;
  const line = (parseFloat(getComputedStyle(root).getPropertyValue('--bar-h')) || 40) + window.innerHeight * 0.3;
  const end = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.scrollingElement.scrollHeight - 2;
  tocTargets.forEach((h, i) => { if (h.isConnected && (h.getBoundingClientRect().top < line || (end && h.getBoundingClientRect().top < window.innerHeight))) cur = i; });
  const nav = $('toc');
  // A new document's contents start at their top, not where the last document's were scrolled.
  const which = `${current.path}\n${current.entry ? current.entry.name : ''}`;
  if (tocPath !== which) { tocPath = which; tocCur = -1; nav.scrollTop = 0; }
  nav.querySelectorAll('a').forEach((a, i) => a.classList.toggle('active', i === cur));
  // The entry just marked is scrolled into the TOC's own view (never the window's), a third of the way down when it was out.
  const a = cur !== tocCur && nav.querySelector('a.active');
  tocCur = cur;
  if (a) {
    const r = a.getBoundingClientRect(), n = nav.getBoundingClientRect();
    const top = Math.max(n.top, parseFloat(getComputedStyle(root).getPropertyValue('--bar-h')) || 40) + 8;
    if (r.top < top || r.bottom > n.bottom - 8) nav.scrollTop += r.top - (n.top + nav.clientHeight / 3);
  }
}
let tocPath = null, tocCur = -1;
let spyQueued = false;
window.addEventListener('scroll', () => {
  if (spyQueued || !tocTargets.length) return;
  spyQueued = true;
  requestAnimationFrame(() => { spyQueued = false; spy(); });
}, { passive: true });

/* WebKit has no scroll anchoring: a reflow of the document (the sidebar animating open or shut, the text's width or size, the
   window resized) would keep scrollY and lose the line being read. The line at the top of the page is held in place instead,
   in every view of text: the top block, or the first character of the line when the block runs under the toolbar row. It is
   taken after every scroll and its top kept after every correction, so a resize is measured against the layout last painted.
   A redraw replaces the nodes, so across one it is carried as a place in the text: a Markdown block's source lines and an
   offset in its text, a code view's line and column, or an offset in the document's text. */
let readAnchor = null, anchorOwnY = -1, userScrollAt = 0;
const ANCHOR_VIEWS = new Set(['markdown', 'code', 'text', 'json']);
const anchorOn = () => ANCHOR_VIEWS.has(root.dataset.view) || (root.dataset.view === 'csv' && rawOn(current));
const barHeight = () => parseFloat(getComputedStyle(root).getPropertyValue('--bar-h')) || 40;
/** The top of the character at `o` in a text node, or null when it is not drawn (collapsed white space, a hidden copy). */
function charTop(node, o) {
  if (!node.isConnected || !node.length) return null;
  const r = document.createRange(), at = Math.max(0, Math.min(o, node.length - 1));
  r.setStart(node, at);
  r.setEnd(node, at + 1);
  const rs = r.getClientRects();
  return rs.length ? rs[0].top : null;
}
/** The text node and offset `off` characters into `box`'s text. */
function textAt(box, off) {
  const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let n = 0, last = null;
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    if (n + t.length > off) return { node: t, o: off - n };
    n += t.length;
    last = t;
  }
  return last ? { node: last, o: last.length } : null;
}
function textBefore(box, node, o) {
  const r = document.createRange();
  r.selectNodeContents(box);
  r.setEnd(node, o);
  return r.toString();
}
function takeAnchor() {
  readAnchor = null;
  if (!anchorOn() || window.scrollY <= 0) return;
  const kids = $('doc').children, bar = barHeight();
  let lo = 0, hi = kids.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (kids[m].getBoundingClientRect().bottom > bar) hi = m; else lo = m + 1; }
  const blk = kids[lo];
  if (!blk) return;
  const b = blk.getBoundingClientRect();
  readAnchor = { el: blk, top: b.top, y: window.scrollY };
  // A block that starts on screen is held by its top; one that runs under the toolbar row by the first character of the line
  // at the top: in a code view, right of its line numbers and its text's padding.
  if (b.top >= bar) return;
  const pre = blk.querySelector('.code-view > pre.code'), g = pre && pre.parentElement.querySelector(':scope > .gutter');
  let x = b.left + 4;
  if (pre) {
    const pr = pre.getBoundingClientRect();
    x = Math.max(pre.parentElement.getBoundingClientRect().left, pr.left + parseFloat(getComputedStyle(pre).paddingLeft), g && g.offsetWidth ? g.getBoundingClientRect().right : -Infinity) + 4;
  }
  const y = Math.min(bar + 10, window.innerHeight - 1);
  const r = document.caretRangeFromPoint(x, y);
  let n = r && r.startContainer, o = r ? r.startOffset : 0;
  if (!n || n.nodeType !== Node.TEXT_NODE || !blk.contains(n) || (g && g.contains(n))) return;
  // At the start of a line, WebKit may give the space the line above wrapped at (when this line starts with bold or a link),
  // which moves with that line: the character held is the next one, drawn on this line.
  const w = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
  w.currentNode = n;
  const after = (m, k) => { if (k + 1 < m.length) return [m, k + 1]; let nx = w.nextNode(); while (nx && !nx.length) nx = w.nextNode(); return nx ? [nx, 0] : null; };
  if (o >= n.length) { const nx = after(n, n.length); if (!nx) return; [n, o] = nx; }
  if (/\s/.test(n.data[o])) {
    const nx = after(n, o), t0 = charTop(n, o), t1 = nx && charTop(nx[0], nx[1]);
    if (t0 !== null && t1 !== null && t1 > t0 + 1) [n, o] = nx;
  }
  const t = charTop(n, o);
  if (t !== null) Object.assign(readAnchor, { node: n, o, top: t });
}
/** Where the anchor is drawn now, or null when a redraw took it away. */
function anchorTop(a) {
  if (a.node) return charTop(a.node, a.o);
  return a.el.isConnected ? a.el.getBoundingClientRect().top : null;
}
/** Scrolls by `d` as the page's own correction, which the scroll listener does not take for the reader's. */
function anchorScroll(d) {
  if (Math.abs(d) < 1) return;
  window.scrollBy({ top: d, behavior: 'instant' });
  anchorOwnY = window.scrollY;
}
/** Puts the anchor back where it was. The same character is held until the reader scrolls: taking the one now at the top would
 *  let the line read drift a row at each frame of a rewrap. */
function holdAnchor() {
  const a = readAnchor, now = a && anchorOn() ? anchorTop(a) : null;
  if (now === null) { takeAnchor(); return; }
  anchorScroll(now - (a.top - (window.scrollY - a.y)));
  Object.assign(a, { top: anchorTop(a), y: window.scrollY });
}
/** Runs `redraw`, which draws the text of `boxes` again, unchanged, in `into`: the anchor in that text is kept on its character. */
function keepAnchor(boxes, into, redraw) {
  const a = readAnchor, k = a && a.node ? boxes.findIndex((b) => b.contains(a.node)) : -1;
  const off = k < 0 ? -1 : boxes.slice(0, k).reduce((n, b) => n + b.textContent.length, 0) + textBefore(boxes[k], a.node, a.o).length;
  redraw();
  const at = off < 0 ? null : textAt(into, off);
  if (at) Object.assign(a, { node: at.node, o: at.o });
}
/** Anchors on the character at `at`, just drawn where the reader was. */
function anchorAt(at) {
  let el = at.node.parentElement;
  while (el && el.parentElement !== $('doc')) el = el.parentElement;
  const top = charTop(at.node, at.o);
  readAnchor = el && top !== null ? { el, node: at.node, o: at.o, top, y: window.scrollY } : null;
  if (!readAnchor) takeAnchor();
}
/** The anchor as a place in the text that outlives a redraw, with where it should be drawn: { want, ... } or null. */
function anchorPlace() {
  const a = readAnchor;
  if (!a || !a.el.isConnected || (a.node && !a.node.isConnected)) return null;
  const want = a.top - (window.scrollY - a.y), i = Array.prototype.indexOf.call($('doc').children, a.el);
  const code = a.node && a.node.parentElement.closest('#doc pre.code');
  if (code) {
    const t = textBefore(code, a.node, a.o), line = t.split('\n').length - 1;
    return { want, line, col: t.length - t.lastIndexOf('\n') - 1 };
  }
  const box = a.el.dataset.src ? a.el : $('doc');
  return { want, i, src: a.el.dataset.src, off: a.node ? textBefore(box, a.node, a.o).length : -1 };
}
/** Offset of line `l` (0-based) in `text`, or -1. */
function lineOffset(text, l) {
  let at = 0;
  for (let k = 0; k < l; k++) { at = text.indexOf('\n', at) + 1; if (!at) return -1; }
  return at;
}
/** Draws the place taken by anchorPlace where it was, after a redraw. `moved` maps a source line of the old text to the new
 *  text's (null: the line was changed), for a change on disk. False when the place is not in the new drawing. */
function holdPlace(pl, moved = null) {
  if (!pl || !anchorOn()) return false;
  const move = moved || ((l) => l);
  let at = null, el = null;
  if (pl.line !== undefined) {
    const code = $('doc').querySelector('pre.code'), line = move(pl.line), text = code ? code.textContent : '';
    // Lines of a file's text map across a change on disk; a formatted view's (XML, CSS) do not.
    if (!code || line === null || (moved && text !== current.text)) return false;
    const s = lineOffset(text, line);
    if (s < 0) return false;
    const e = text.indexOf('\n', s);
    at = textAt(code, s + Math.min(pl.col, (e < 0 ? text.length : e) - s));
  } else {
    if (pl.src) {
      const [s, e] = pl.src.split(',').map(Number), a = move(s), b = move(e - 1);
      el = a === null || b === null ? null : $('doc').querySelector(`:scope > [data-src="${a},${b + 1}"]`);
      if (!el) return false;
    } else if (moved || !(el = $('doc').children[pl.i])) return false;
    if (pl.off >= 0) at = textAt(pl.src ? el : $('doc'), pl.off);
  }
  const top = at ? charTop(at.node, at.o) : null;
  if (top !== null) { anchorScroll(top - pl.want); anchorAt(at); } else if (el) { anchorScroll(el.getBoundingClientRect().top - pl.want); takeAnchor(); } else return false;
  return true;
}
/** A map of the old text's lines to the new text's, past the lines they share at each end. */
function lineMove(was, now) {
  const A = was.split('\n'), B = now.split('\n');
  let p = 0, s = 0;
  while (p < A.length && p < B.length && A[p] === B[p]) p++;
  while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
  return (l) => (l < p ? l : l >= A.length - s ? l + B.length - A.length : null);
}
// Watched only in the views of text: the folder grid sizes #doc from an observer of its own, deeper in the page.
const anchorObserver = new ResizeObserver(() => {
  // A reflow while the reader is scrolling is left to the scroll, and a file being typed into moves with its caret.
  if (performance.now() - userScrollAt < 150 || (editing && editing.whole)) { takeAnchor(); return; }
  holdAnchor();
});
window.addEventListener('scroll', () => {
  // The page's own correction keeps its anchor; any other scroll takes the line now at the top.
  if (window.scrollY !== anchorOwnY) { userScrollAt = performance.now(); takeAnchor(); }
  anchorOwnY = -1;
}, { passive: true });

let statsTimer = 0, statsFor = '';
const STATS_NOW = 50000; // characters of a note counted at once
const linesStat = (n) => (n ? `${n.toLocaleString()} ${n === 1 ? 'line' : 'lines'}` : '');
function updateStats() {
  clearTimeout(statsTimer);
  const s = $('stats'), which = `${current.path}\n${current.entry ? current.entry.name : ''}`, same = which === statsFor;
  statsFor = which;
  if (!settings.stats) { s.textContent = ''; s.style.removeProperty('min-width'); return; }
  if (!isMarkdown(current) || rawOn(current)) {
    const code = $('doc').querySelector(':scope > .viewer > .code-view pre.code');
    s.textContent = linesStat(code ? lineCount(code.textContent) : 0);
    holdStats(same, !!(code && code.matches('[data-file-text]')));
    return;
  }
  s.style.removeProperty('min-width');
  const count = () => {
    const skip = '.katex-mathml, pre.mermaid, .frontmatter, .frontmatter-raw, svg, .wl-embed-body, .fence-bar, .footnotes';
    const walk = document.createTreeWalker($('doc'), NodeFilter.SHOW_TEXT,
      { acceptNode: (n) => (n.parentElement && n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let text = '';
    while (walk.nextNode()) text += walk.currentNode.data + ' ';
    show(words ? [...words.segment(text)].filter((w) => w.isWordLike).length : (text.match(/\S+/g) || []).length);
  };
  const show = (n) => { s.textContent = n ? `${n.toLocaleString()} ${n === 1 ? 'word' : 'words'} · ${Math.max(1, Math.round(n / 230))} min read` : ''; };
  // A short note is counted at once, so its first frame shows its own count. A long one shows the source's words at once and
  // its count later, never another file's meanwhile; the room the first took is kept, so the kind beside it does not move.
  if ((current.text || '').length <= STATS_NOW) { count(); return; }
  if (!same || !s.textContent) show((current.text.match(/\S+/g) || []).length);
  const inner = () => { const cs = getComputedStyle(s); return s.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
  const held = inner();
  s.style.minWidth = `${held}px`;
  statsTimer = setTimeout(() => { s.style.removeProperty('min-width'); count(); s.style.minWidth = `${Math.max(held, inner())}px`; }, 30);
}

/** An editable file's line count keeps room for one more digit, as its gutter does, so typing past line 99 moves nothing beside it;
 *  the same file drawn again (the edit ended) keeps the room it had. */
function holdStats(same, editable) {
  const s = $('stats');
  if (!editable || !s.textContent) { s.style.removeProperty('min-width'); return; }
  const inner = () => { const cs = getComputedStyle(s); return s.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
  const had = same && s.style.minWidth ? inner() : 0;
  s.style.removeProperty('min-width');
  const w = inner();
  s.style.minWidth = had ? `${Math.max(had, w)}px` : `calc(${w}px + 1ch)`;
}

function decorate() {
  buildToc();
  updateStats();
}

// ---------- settings ----------

// Keys that change what is rendered (a redraw) and keys that only change colours or fonts (mermaid draws its own).
const RENDER_KEYS = ['frontMatter', 'toc', 'stats', 'math', 'mermaid', 'rawHTML', 'inlineEditing', 'taskToggles', 'remoteImages', 'folderViewMedia',
  'folderViewOther', 'wrapText', 'wrapMarkdown', 'wrapCode'];
const LOOK_KEYS = ['theme', 'codeTheme', 'appearance', 'bodyFont', 'userThemeURL', 'customCSSURL'];

/** A large render's text, sent apart from its script (PageBody). Read synchronously, so this render finishes before the next
 *  one starts, as when the text came inline. Null when the body is no longer offered. */
function renderBody(url) {
  try {
    const x = new XMLHttpRequest();
    x.open('GET', url, false);
    x.send();
    return x.status === 200 ? x.responseText : null;
  } catch (e) {
    return null;
  }
}

window.sb = {
  async render(p) {
    const t0 = performance.now();
    const seq = ++renderSeq;
    if (p.entry && typeof p.src === 'string' && p.view === 'image') {
      // The entry's image is served once: it is read into a blob here, which every redraw of this view then shows.
      let url = null;
      try {
        const r = await fetch(p.src);
        if (r.ok) url = URL.createObjectURL(await r.blob());
      } catch (e) { url = null; }
      if (seq !== renderSeq) { if (url) URL.revokeObjectURL(url); return; }
      p = url ? { ...p, src: url } : { ...p, view: 'info', note: 'This image can’t be shown here.' };
    }
    if (entryBlob && entryBlob !== p.src) { URL.revokeObjectURL(entryBlob); entryBlob = null; }
    if (p.entry && p.view === 'image') entryBlob = p.src;
    // A file of the archive and the archive itself share a path; each is a document of its own.
    const samePath = p.path === current.path && (p.entry ? p.entry.name : null) === (current.entry ? current.entry.name : null);
    if (p.path !== current.path) {
      arcFocus = false;
      if (filterSession && filterSession.arc) endFilter();
    }
    if (editing && samePath && (p.reason === 'edit' || p.reason === 'save' || p.reason === 'editEnd')) {
      requestAnimationFrame(() => post({ type: 'rendered', parseMs: 0, totalMs: performance.now() - t0, mermaid: 0, reason: p.reason, keyTime: p.keyTime }));
      return;
    }
    if (typeof p.textURL === 'string') {
      const text = renderBody(p.textURL);
      // Superseded: a newer render took the body's place and follows this one; it ends any edit and posts the paint.
      if (text === null) return;
      p = { ...p, text };
      delete p.textURL;
    }
    // The native side may not have started this edit yet; tell it the page dropped it so it never holds the keyboard for it.
    if (editing) post({ type: 'editCancel', seq: editing.seq });
    editing = null;
    retired = null;
    syncEditPill();
    docVer = p.ver ?? docVer;
    const y = samePath ? window.scrollY : p.reason === 'back' && p.path === current.path ? arcScroll : 0;
    // A change on disk above the line being read moves that line by the lines it added or took away, not the page.
    const place = samePath && typeof p.text === 'string' && typeof current.text === 'string' ? anchorPlace() : null;
    const moved = place && p.text !== current.text ? lineMove(current.text, p.text) : null;
    if (!samePath) clearHint();
    // A re-render of the same file (a change on disk) keeps the app its Open button names; only a new file asks again.
    if (samePath && p.app === undefined && typeof current.app === 'string') p = { ...p, app: current.app, editor: current.editor };
    current = p;
    if (goneP && goneP !== p.path) goneP = '';
    delete root.dataset.blank;
    imgStatus = new Map();
    imgAsked = new Set();
    imgWaiting.clear();
    // Each render may come with a new native PDF view (the extension closes it for anything else): place it afresh.
    pdfPosted = '';
    $('base').href = p.base;
    document.title = p.name;
    root.dataset.view = isMarkdown(p) ? 'markdown' : p.view;
    syncOpen(p);
    syncGone();
    syncAa(p);
    syncTools(p);
    showFolder(p);
    showCrumbs(p);
    draw();
    window.scrollTo(0, y);
    if (place) holdPlace(place, moved);
    if (typeof p.anchor === 'string' && p.anchor) scrollToHeading(p.anchor, false);
    if (findOnOpen) { const f = findOnOpen; findOnOpen = null; if (f.path === p.path) findFor(f.q); }
    const t1 = performance.now();
    const nodes = document.querySelectorAll('#doc pre.mermaid');
    post({ type: 'painted', parseMs: t1 - t0, reason: p.reason || '' });
    // The sidebar's state is in place from document start; only changes after the first paint animate.
    if (!document.documentElement.classList.contains('sb-anim')) afterPaint(() => document.documentElement.classList.add('sb-anim'));
    if (nodes.length) await drawnMermaid;
    requestAnimationFrame(() => post({ type: 'rendered', parseMs: t1 - t0, totalMs: performance.now() - t0, mermaid: nodes.length, reason: p.reason || '', keyTime: p.keyTime }));
  },
  /** New settings (the full payload of PageSettings.payload). Applies them live: an inline edit in progress stays open. */
  applySettings(p) {
    if (!p || typeof p !== 'object') return;
    const prev = settings;
    settings = { ...DEFAULTS, ...p };
    theme.apply(settings);
    syncPopover();
    syncToggle();
    syncSideMenu();
    syncRaw(current);
    if (RENDER_KEYS.some((k) => prev[k] !== settings[k]) && current.path) {
      const y = window.scrollY, place = anchorPlace();
      draw();
      window.scrollTo(0, y);
      if (!holdPlace(place)) takeAnchor();
    } else if (LOOK_KEYS.some((k) => prev[k] !== settings[k])) {
      runMermaid();
    }
    syncPdf();
    post({ type: 'log', msg: `settings applied theme=${settings.theme}` });
  },
  /** The native side found the clicked block elsewhere in its copy of the document (the page trailed it). */
  editMoved(m) {
    if (!editing || editing.seq !== m.seq) return;
    current.text = m.doc;
    editing.start = m.start;
    docVer = m.ver;
    draw();
  },
  /** Applies every splice the native side applied, whatever session it belongs to, so line numbers stay in step with it. */
  editUpdate(u) {
    const next = u.text.split('\n');
    splice(u.at, u.old, next, u.ver);
    if (editing && editing.seq === u.seq) {
      Object.assign(editing, { lines: next.length, text: u.text, selStart: u.selStart, selLen: u.selLen });
      keepGoal();
      const el = editorEl();
      if (el) el.innerHTML = editorHTML();
      revealCaret();
      requestAnimationFrame(() => post({ type: 'editPainted', keyTime: u.keyTime }));
    } else {
      if (retired && retired.seq === u.seq) retired.lines = next.length;
      draw();
    }
  },
  /** ↑ or ↓ in the writer: the selection it moves to, or -1 for the writer to move by its own lines. */
  editMove(m) {
    const r = editing && editing.seq === m.seq && document.querySelector(EDITOR_EL) ? verticalMove(m) : null;
    post({ type: 'editMoved', seq: m.seq, token: m.token, start: r ? r[0] : -1, length: r ? r[1] : 0 });
  },
  /** Backspace at the start of the block: name the block above so the native side can join the two. */
  prevBlock(q) {
    const el = editorEl();
    let prev = editing && editing.seq === q.seq && el ? el.previousElementSibling : null;
    while (prev && !prev.dataset.src) prev = prev.previousElementSibling;
    const [start, end] = prev ? prev.dataset.src.split(',').map(Number) : [-1, -1];
    post({ type: 'mergePrev', seq: q.seq, start, end, tag: prev ? prev.tagName : '', curTag: editing ? editing.tag : '' });
  },
  /** Replaces lines [at, at+old) with `lines` (native dropped an emptied block), keeping the page's line numbers in step. */
  spliceLines(s) {
    splice(s.at, s.old, s.lines, s.ver);
    draw();
  },
  /** A merge (Backspace at a block start) or a split (Enter): `repl` is what replaced lines [at, at+old) when it differs from the edited text. */
  editReset(r) {
    if (!editing || editing.seq !== r.seq) {
      // A newer click already moved on; still take the change so line numbers match the native side.
      splice(r.at, r.old, r.repl || r.text.split('\n'), r.ver);
      if (retired && retired.seq === r.seq) retired = null;
      draw();
      return;
    }
    current.text = r.doc;
    docVer = r.ver;
    const lines = r.text.split('\n').length;
    Object.assign(editing, { start: r.start, lines, text: r.text, selStart: r.caret, selLen: 0, tag: r.tag });
    retired = null;
    draw();
    revealCaret();
  },
  editEnd(e) {
    if (!editing || (e && e.seq !== undefined && e.seq !== editing.seq)) return;
    endTextEditing();
    draw();
  },
  /** ⌘F ended the edit, whose text is saved: find opens in its place. */
  editFind() { openFind(); },
  /** A change to the text of a whole-file edit, as UTF-16 offsets: [from, to) became `insert`. Keys of an edit that has ended
   *  still land in the view's text. */
  textUpdate(u) {
    const changed = u.from !== u.to || u.insert !== '';
    const apply = (t) => t.slice(0, u.from) + u.insert + t.slice(u.to);
    if (editing && editing.whole && editing.seq === u.seq) {
      if (changed) editing.text = current.text = apply(editing.text);
      Object.assign(editing, { selStart: u.selStart, selLen: u.selLen });
      keepGoal();
      paintTextEditor(true, changed ? { from: u.from, to: u.to, length: u.insert.length } : null);
      if (changed) jsonCheckSoon();
      requestAnimationFrame(() => post({ type: 'editPainted', keyTime: u.keyTime }));
    } else if (changed && !editing) {
      current = { ...current, text: apply(current.text) };
      draw();
    }
  },
  /** One folder of the sidebar's tree: the root, or a folder expanded in it. */
  setFiles(f) { setFolder(f); },
  /** A wikilink to a heading of the document already on screen. */
  scrollToHeading(m) { if (m && typeof m.heading === 'string') scrollToHeading(m.heading, true); },
  /** The file's thumbnail, made after its info card was shown: it takes the icon's place. */
  setThumb(t) {
    if (!t || t.path !== current.path || current.view !== 'info' || typeof t.thumb !== 'string') return;
    current.thumb = t.thumb;
    const old = document.querySelector('#doc .info-card > svg.ic'), img = thumbNode(current);
    if (old && img) old.replaceWith(img);
  },
  /** The file on screen was moved or deleted (`on`), or is back: its last content stays, dimmed, with Open and editing off. */
  fileGone(g) {
    if (!g || (g.on === true && g.path !== current.path)) return;
    goneP = g.on === true ? current.path : '';
    syncGone();
  },
  /** The panel is going away: nothing of this file may show when it next opens on another, until that one is drawn. */
  blank() { root.dataset.blank = ''; },
  /** Runs the renderers once on a sample, into nothing on screen, so the first document shown does not pay for their first run
   *  (the panel's page is loaded long before it). */
  warm() {
    try { render('# a\n\n**b** [c](#d) `e`\n\n- [ ] f\n\n| g | h |\n|---|---|\n| 1 | 2 |\n\n```js\nconst i = 1;\n```\n'); codeBlock('let j = 1\n', 'swift'); }
    catch (e) { /* a warm-up only */ }
  },
  /** A two-finger double tap at (x, y), in CSS pixels of the viewport: the image viewer toggles as on a double-click. */
  smartZoom(m) {
    if (current.view !== 'image' || !m || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return false;
    const stage = document.querySelector('#doc .img-stage'), img = stage && stage.querySelector('img'), label = zoomLabel();
    if (!stage || !img || !img.naturalWidth || !stage.contains(document.elementFromPoint(m.x, m.y))) return false;
    animateZoom(stage, img, label, toggleTarget(stage, img), m.x, m.y);
    return true;
  },
  /** The zoom of the image the extension draws (a bitmap view), as a whole percentage, for the caption. */
  imageZoom(z) {
    if (!z || z.path !== current.path || current.view !== 'bitmap' || !Number.isInteger(z.zoom)) return;
    const label = zoomLabel();
    if (label) label.textContent = `${z.zoom}%`;
  },
  /** The page of the PDF on screen (from 1) and how many it has: the toolbar's counter, which a click turns into Go to page. */
  pdfPage(m) {
    if (!m || m.path !== current.path || current.view !== 'pdf' || !Number.isInteger(m.page) || !Number.isInteger(m.pages)) return;
    current.page = m.page;
    current.pages = m.pages;
    const b = document.querySelector('#kind .pdf-page');
    if (b) { b.textContent = `${m.page.toLocaleString()} / ${m.pages.toLocaleString()}`; pageCounterWidth(b, m.pages); }
  },
  /** What the video or audio file on screen holds (its size and length, its title and artist), for the kind line. */
  mediaInfo(m) {
    if (!m || m.path !== current.path || !['video', 'audio'].includes(current.view) || typeof m.text !== 'string') return;
    current.media = m.text.slice(0, 300);
    const t = document.querySelector('#kind .kind-media');
    if (t) t.textContent = current.media;
  },
  /** How many matches the extension found in the PDF or RTF document on screen; it shows the first. */
  nativeFound(m) {
    if (!m || m.seq !== nativeFindSeq || finder.how !== 'native' || !Number.isInteger(m.count)) return;
    finder.hits = Array.from({ length: Math.min(m.count, FIND_MAX) }, () => ({}));
    finder.more = m.more === true;
    finder.at = m.count ? 0 : -1;
    findLabel();
  },
  /** An archive's contents, listed by the writer once its view is up, or why they could not be (then it is an info card). */
  setArchive(a) {
    if (!a || a.path !== current.path || current.view !== 'archive' || Array.isArray(current.entries)) return;
    if (Array.isArray(a.entries)) {
      current.entries = a.entries;
      current.truncated = a.truncated === true;
      if (typeof a.total === 'number' && isFinite(a.total)) current.total = a.total;
      // The same archive listed again (it changed on disk) keeps its open folders.
      if (archiveOpenPath !== current.path) archiveOpen = null;
    } else {
      current.view = 'info';
      current.note = typeof a.error === 'string' ? a.error : 'This archive’s contents can’t be listed.';
      root.dataset.view = 'info';
    }
    draw();
  },
  /** The app the viewer's Open button would use, named once the writer has looked it up. */
  setOpener(o) {
    if (!o || o.path !== current.path || typeof o.app !== 'string') return;
    current.app = o.app;
    current.editor = o.editor === true;
    document.querySelectorAll('#doc .viewer-open[data-action=openFile]').forEach((b) => { b.textContent = openLabel(current); });
    const b = $('edit');
    if (b.dataset.action === 'openFile' || b.dataset.action === 'edit') b.title = openTitle(current, b.dataset.action);
  },
  /** A newer release than this one: a dot on the Aa button and a row at the top of its popover. `state` is available,
   *  elsewhere (this copy is not the one the installer replaces), started, inProgress (still running after a while), done, or
   *  failed (with the reason, and whether the install command or the Update button is offered again). */
  update(u) {
    if (!u || typeof u.version !== 'string' || !['available', 'elsewhere', 'started', 'inProgress', 'done', 'failed'].includes(u.state)) return;
    showUpdate(u);
  },
  /** A new preview, or a controller with no update of its own: the page forgets the last one's state, busy included. */
  updateReset() {
    clearTimeout(updateTimer);
    updateBusy = false;
    $('aa-update').hidden = true;
    delete $('aa').dataset.update;
    syncUpdateButton();
  },
  /** Why the local images that failed did not load: {doc, images: {path: {reason, folder, suggest?}}}. */
  imageStatus(r) {
    if (!r || r.doc !== current.path || !r.images || typeof r.images !== 'object') return;
    for (const [path, s] of Object.entries(r.images)) {
      if (!s || typeof s !== 'object') continue;
      const boxes = imgWaiting.get(path) || [];
      imgWaiting.delete(path);
      if (s.reason !== 'ok') imgStatus.set(path, s);
      for (const b of boxes) if (b.isConnected) imageReason(b, path, s);
    }
  },
  /** The writer's answer to a copy: the Copy button shows a check for a moment, and the status line says what was copied. */
  copied(r) {
    const ok = !!r && r.ok === true, fence = !!r && r.fence === true && fenceCopying && fenceCopying.isConnected;
    const b = fence ? fenceCopying : $('copy');
    fenceCopying = null;
    window.sb.status(ok ? (r.truncated === true ? `Copied the ${current.tail === true ? 'last' : 'first'} ${readCap(current)}` : 'Copied') : 'Could not copy');
    b.classList.toggle('done', ok);
    clearTimeout(copyTimers.get(b));
    copyTimers.set(b, setTimeout(() => b.classList.remove('done'), 1500));
  },
  /** The Space helper is on in the settings but Space came to Quick Look: `state` is notRunning, or paused while `app` has
   *  secure input on. One quiet line, which a click turns into Settings. */
  helperHint(h) {
    const s = $('status');
    if (s.textContent) return false;
    const app = h && typeof h.app === 'string' && h.app ? h.app.slice(0, 64) : '';
    const line = h && h.state === 'paused' ? (app ? `Space helper paused while ${app} has secure input on` : 'Space helper paused: another app has secure input on')
      : 'Space helper isn’t running';
    s.replaceChildren(document.createTextNode(line), el('span', 'hint-pill', 'Settings…'));
    s.dataset.hint = '';
    s.title = 'Open spacebar Settings';
    return true;
  },
  installCopied(r) {
    const b = $('aa-copy');
    b.textContent = r && r.ok ? 'Copied' : 'Could not copy';
    setTimeout(() => { b.textContent = 'Copy Install Command'; }, 1600);
  },
  /** Passing messages show in the toolbar for a moment. A sticky one says text is not saved: it stays in the warning banner
   *  until native clears it (''). */
  status(s, sticky) {
    if (sticky) { stickyStatus = s; syncAlert(); return; }
    if (/^Not (switched|saved)/.test(s)) unclick();
    clearHint();
    const st = $('status');
    st.textContent = s;
    st.title = s;
    setTimeout(() => { if (st.textContent === s) { st.textContent = ''; st.removeAttribute('title'); } }, 2500);
  },
  /** The host took the preview away: what lasts only while it is open is forgotten. */
  previewClosed() {
    rawKinds = new Set();
    conflictOpen = false;
    stickyStatus = '';
    syncAlert();
  },
  /** A save landed: a tick shows for a moment. */
  saved() {
    const p = $('edit-pill');
    p.classList.add('saved');
    syncEditPill();
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { p.classList.remove('saved'); syncEditPill(); }, 1500);
  },
  /** Whether the file on screen has changes to undo (or redo), for the Undo button shown once editing has ended. */
  undoState(u) {
    canUndo = !!u && u.undo === true;
    canRedo = !!u && u.redo === true;
    syncEditPill();
  },
  /** A change on disk displaced the user's text: the banner offers it back until a choice is made. */
  conflict(c) {
    conflictOpen = !!c && c.open === true;
    conflictKeep = conflictOpen && c.keep === true;
    conflictGone = conflictOpen && c.gone === true;
    syncAlert();
  },
};

let conflictOpen = false, conflictKeep = false, conflictGone = false;
function syncAlert() {
  const a = $('alert');
  $('alert-text').textContent = !conflictOpen ? stickyStatus
    : conflictGone ? 'This file was moved or deleted before your last change was saved. Your text is kept here until you choose.'
    : 'This file changed on disk, so your last change wasn’t saved. Your text is kept here until you choose.';
  $('alert-actions').querySelector('[data-choice=disk]').textContent = conflictGone ? 'Discard My Text' : 'Use Disk Version';
  $('alert-actions').querySelector('[data-choice=mine]').hidden = !conflictKeep;
  $('alert-actions').hidden = !conflictOpen;
  a.hidden = !conflictOpen && !stickyStatus;
}
$('alert-actions').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-choice]');
  if (b) post({ type: 'conflict', choice: b.dataset.choice });
});
$('undo').addEventListener('click', () => { if (!editing) post({ type: 'undo' }); });

/** Takes the helper's hint down; whether it was up. */
function clearHint() {
  const s = $('status');
  if (!('hint' in s.dataset)) return false;
  delete s.dataset.hint;
  s.removeAttribute('title');
  s.textContent = '';
  return true;
}
$('status').addEventListener('click', () => { if ('hint' in $('status').dataset && clearHint()) post({ type: 'openSettings', tab: 'general' }); });

// ---------- file views: everything that is not Markdown, built from text nodes (never the file's own markup) ----------

const TEXT_VIEWS = new Set(['code', 'text', 'json']);
const HIGHLIGHT_MAX = 512 * 1024;
const HIGHLIGHT_NOW = 24 * 1024;
const CSV_ROWS = 50000;
const CSV_COLS = 200;
// Bidirectional controls in a file name could make it read as another type; they are dropped wherever a name is shown.
const plainName = (s) => String(s).replace(/[\u202A-\u202E\u2066-\u2069]/g, '');
const isMarkdown = (p) => !p.view || p.view === 'markdown';
const lineCount = (t) => (t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0);

function fmtSize(n) {
  if (typeof n !== 'number' || !isFinite(n)) return '';
  if (n < 1000) return `${n} ${n === 1 ? 'byte' : 'bytes'}`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n, i = -1;
  do { v /= 1000; i++; } while (v >= 1000 && i < units.length - 1);
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
const fmtDate = (ms) => (typeof ms === 'number' && isFinite(ms) ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

// The sidebar's and the info card's icons: drawn here, one set for every theme (colours come from style.css).
const SVG = 'http://www.w3.org/2000/svg';
const DOC = 'M4 1.5h5.5L13 5v9.5H4z';
const FOLD = 'M9.5 1.5V5H13';
const ICONS = {
  folder: ['M1.5 13.5V3.5h4.3l1.5 1.8h7.2v8.2z', 'M1.5 6.5h13'],
  markdown: [DOC, FOLD, 'M5.8 12V8.6l1.3 1.6 1.3-1.6V12', 'M10.6 8.6V12M9.6 11l1 1 1-1'],
  image: ['M2 3.5h12v9H2z', 'M2.5 12l3.5-4 2.5 3 1.8-1.8L13.5 12', 'M10.5 5.6a1 1 0 1 0 0 2 1 1 0 1 0 0-2z'],
  pdf: [DOC, FOLD, 'M6 8h5M6 10h5M6 12h3'],
  media: [DOC, FOLD, 'M7 7.6v4.3l3.4-2.15z'],
  code: [DOC, FOLD, 'M7.2 8.3 5.7 10l1.5 1.7M9.8 8.3l1.5 1.7-1.5 1.7'],
  data: [DOC, FOLD, 'M5.8 7.6h5.4v4.6H5.8zM5.8 9.9h5.4M8.5 7.6v4.6'],
  text: [DOC, FOLD, 'M6 7.5h5M6 9.5h5M6 11.5h3'],
  other: [DOC, FOLD],
  archive: [DOC, FOLD, 'M7.2 2v1.2M8.4 3.2v1.2M7.2 4.4v1.2M8.4 5.6v1.2', 'M6.9 8h3v2.6h-3z'],
  app: ['M2 3h12v10H2z', 'M2 5.6h12', 'M3.7 4.3h.01M5.1 4.3h.01M6.5 4.3h.01', 'M5 8.5h6M5 10.8h4'],
  font: [DOC, FOLD, 'M6.1 12.4 8.5 6.8l2.4 5.6M7 10.4h3'],
  doc: [DOC, FOLD, 'M6 7h5v1.8H6z', 'M6 10.3h5M6 12.3h3.6'],
  sheet: ['M2 2.5h12v11H2z', 'M2 5.5h12M2 8.3h12M2 11h12M6 2.5v11'],
  slides: ['M1.8 3h12.4v8H1.8z', 'M8 11v2.8M5.8 14h4.4', 'M5 8.8l2-2.2 1.6 1.4L11 5.6'],
  model: ['M8 1.8 13.6 5v6L8 14.2 2.4 11V5z', 'M2.4 5 8 8.2 13.6 5M8 8.2v6'],
  video: ['M1.8 3.5h12.4v9H1.8z', 'M6.8 6.1v3.8l3.2-1.9z'],
  audio: ['M6.5 11.8V3.9l6-1.4v7.9', 'M3.6 11.8a1.45 1.25 0 1 0 2.9 0 1.45 1.25 0 1 0-2.9 0zM9.6 10.4a1.45 1.25 0 1 0 2.9 0 1.45 1.25 0 1 0-2.9 0z'],
  grid: ['M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z'],
  list: ['M2.5 4h11M2.5 8h11M2.5 12h11'],
};
function icon(kind, size = 16) {
  const k = ICONS[kind] ? kind : 'other';
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ic ic-${k}`);
  ICONS[k].forEach((d, i) => {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    if (i === 0) path.setAttribute('class', 'ic-body');
    svg.appendChild(path);
  });
  return svg;
}

/** The viewer's button: "Open with <app>" when the link policy allows the file, else Reveal in Finder (apps, scripts,
 *  executables, and anything the writer would refuse to open). */
function openButton(p) {
  const b = el('button', 'viewer-open');
  b.type = 'button';
  b.dataset.action = p.missing === true ? 'revealFolder' : p.canOpen === true ? 'openFile' : 'reveal';
  b.textContent = p.missing === true ? 'Show Folder' : p.canOpen === true ? openLabel(p) : 'Reveal in Finder';
  return b;
}

/** "Open in <editor>" for text going to a text editor, else "Open with <app>" (its default app). */
const openLabel = (p) => (p.app ? `${p.editor === true ? 'Open in' : 'Open with'} ${p.app}` : 'Open');

/** Open and Reveal only for a real click: the page's own buttons, never a script-made event. */
function viewerAction(b, e) {
  // A Markdown document can hold a look-alike button; the viewers exist only for other files.
  if (!current.path || isMarkdown(current)) return;
  const a = b.dataset.action;
  if (['openFile', 'reveal', 'revealFolder', 'openPrivacy'].includes(a) && e.isTrusted) post({ type: a, path: current.path });
  else if (a === 'csvSort') csvSortBy(+b.dataset.col);
  else if (a === 'jsonToggle' || a === 'jsonAll' || a === 'jsonMore') jsonAction(a, b);
  else if (a === 'archiveEntry') {
    const row = b.closest('tr');
    openEntry(b.dataset.entry, row && row.dataset.key);
    if (e && e.isTrusted && row) beginArcKeys(e, row.getBoundingClientRect());
  } else if (a === 'archiveBack') { if (e && e.isTrusted) archiveBack(); }
  else if (a === 'gridBack') gridBack();
  else if (a === 'arcSort') arcSortBy(b.dataset.col);
  else if (a === 'archiveDir' && archiveOpen) {
    const path = b.dataset.path;
    const row = b.closest('tr');
    if (row && e) {
      arcSel = row.dataset.key;
      arcSelPath = current.path;
      if (e.isTrusted) beginArcKeys(e, row.getBoundingClientRect());
    }
    if (!archiveOpen.delete(path)) archiveOpen.add(path);
    const y = window.scrollY;
    draw();
    window.scrollTo(0, y);
    const again = [...document.querySelectorAll('#doc .arc-dir')].find((d) => d.dataset.path === path);
    if (again) again.focus({ preventScroll: true });
  }
}

/** The row over a view: its own controls, and the Open button Minimal chrome shows here (the toolbar row has its own). */
function viewHead(p, ...extra) {
  const head = el('div', 'viewer-head');
  extra = extra.filter(Boolean);
  if (p.entry) {
    // A file inside an archive is not a file of its own: nothing opens or reveals it, and Back returns to the listing.
    const back = el('button', 'viewer-back', `‹ ${plainName(p.entry.archive || '')}`);
    back.type = 'button';
    back.dataset.action = 'archiveBack';
    back.title = 'Back to the archive (← or ⌫)\n↑ ↓ the file before or after this one';
    head.classList.add('entry-head');
    head.append(back, ...extra);
    return head;
  }
  if (fromGrid(p)) {
    const back = el('button', 'viewer-back', `‹ ${plainName(tree.name || '')}`);
    back.type = 'button';
    back.dataset.action = 'gridBack';
    back.title = 'Back to the grid (← or ⌫)';
    extra.unshift(back);
  }
  if (!extra.length) head.classList.add('bare');
  head.append(...extra, openButton(p));
  return head;
}

/** The file's kind and size (and whatever `more` adds) as quiet text in the toolbar. With `zoom`, the span an image's zoom is
 *  written to follows it; returned with the text's own span. In the Space panel the kind drags the file out, and says so. */
function setKind(p, more = [], zoom = false, label = kindLabel(p)) {
  const text = el('span', 'kind-text', [label, ...more].filter(Boolean).join(' · '));
  // An archive entry's "N of M" is as wide as its widest count, so stepping through the files moves nothing.
  const pos = entryPosition(p), at = pos ? el('span', 'kind-pos', pos) : null;
  if (at) at.style.minWidth = `${2 * arcFiles.length.toLocaleString().length + 5}ch`;
  const z = zoom ? el('span', 'img-zoom') : null;
  const k = $('kind');
  const drag = HOST === 'panel' && !!p.path && !p.entry && !['overview', 'loading'].includes(p.view);
  k.replaceChildren(...[drag ? icon(isMarkdown(p) ? 'markdown' : p.icon, 14) : null, text, at, z].filter(Boolean));
  k.classList.toggle('drag', drag);
  syncKindTitle();
  return { text, zoom: z };
}

/** The kind line's tooltip: its text in full, which the toolbar may cut, kept as the text fills in (an image's size, a media
 *  file's length). */
function syncKindTitle() {
  const k = $('kind'), t = [...k.querySelectorAll('.kind-text, .kind-pos, .kind-media')].map((n) => n.textContent).filter(Boolean).join(' · ');
  const tip = [t, k.classList.contains('drag') ? 'Drag to copy the file' : ''].filter(Boolean).join('\n');
  if (tip) k.title = tip; else k.removeAttribute('title');
}
new MutationObserver(syncKindTitle).observe($('kind'), { childList: true, characterData: true, subtree: true });

// The kind as spacebar names it, the same for every file of a kind: the system's names differ from file to file (".ts" is
// "Source code", ".tsx" "script", a CSV "comma-separated values").
const LANG_NAMES = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', ruby: 'Ruby', go: 'Go', rust: 'Rust', swift: 'Swift',
  bash: 'Shell script', c: 'C', cpp: 'C++', objectivec: 'Objective-C', java: 'Java', kotlin: 'Kotlin', csharp: 'C#', css: 'CSS', scss: 'SCSS',
  less: 'Less', xml: 'XML', yaml: 'YAML', ini: 'INI', sql: 'SQL', php: 'PHP', perl: 'Perl', lua: 'Lua', r: 'R', graphql: 'GraphQL', diff: 'Diff',
  makefile: 'Makefile', vbnet: 'Visual Basic', wasm: 'WebAssembly text', dockerfile: 'Dockerfile', scala: 'Scala', nginx: 'nginx configuration',
  hcl: 'Terraform' };
const EXT_NAMES = { toml: 'TOML', plist: 'Property list', vue: 'Vue', svelte: 'Svelte', groovy: 'Groovy', gradle: 'Gradle', geojson: 'GeoJSON',
  ipynb: 'Jupyter notebook', jsonc: 'JSON with comments', json5: 'JSON5', jsonl: 'JSON Lines', ndjson: 'JSON Lines', tsv: 'TSV', log: 'Log', out: 'Log', err: 'Log', hcl: 'HCL' };
function kindLabel(p) {
  if (isMarkdown(p)) return 'Markdown';
  const name = p.kindName || '';
  // The extension's own words (a binary plist converted, a format macOS cannot play) stand.
  if (!['code', 'text', 'json', 'csv'].includes(p.view) || /shown as XML/.test(name)) return name;
  const ext = (/\.([^./]+)$/.exec(p.name || '') || [])[1];
  let base = EXT_NAMES[(ext || '').toLowerCase()] || (p.view === 'code' && LANG_NAMES[p.lang]) || '';
  if (!base) base = p.view === 'json' ? 'JSON' : p.view === 'csv' ? (p.tsv === true ? 'TSV' : 'CSV') : p.view === 'text' ? 'Plain text' : name || 'Source code';
  return typeof p.encoding === 'string' && p.encoding ? `${base} (${p.encoding})` : base;
}
const zoomLabel = () => document.querySelector('#kind .img-zoom');
/** The PDF page counter is as wide as its widest page number ("120 / 120"), so it keeps its width as the pages turn. */
function pageCounterWidth(b, pages) {
  const n = pages.toLocaleString().length;
  b.style.minWidth = `calc(${2 * n + 3}ch + 12px)`;
}
function clearKind() {
  const k = $('kind');
  k.replaceChildren();
  k.classList.remove('drag');
  k.removeAttribute('title');
}

/** Where a file of an archive sits among the archive's files ("3 of 10"), which ↑ and ↓ step through. */
function entryPosition(p) {
  if (!p.entry || arcFiles.length < 2) return '';
  const i = arcFiles.findIndex((f) => f.entry === p.entry.name);
  return i < 0 ? '' : `${(i + 1).toLocaleString()} of ${arcFiles.length.toLocaleString()}`;
}

function note(text) { return el('div', 'viewer-note', text); }

const readCap = (p) => `${(typeof p.readCap === 'number' ? p.readCap : 2 << 20) >> 20} MB`;
function truncNote(p, how = '') {
  return p.truncated ? note(`Showing the ${p.tail === true ? 'last' : 'first'} ${readCap(p)}${typeof p.size === 'number' ? ` of ${fmtSize(p.size)}` : ''}${how}.`) : null;
}
/** After the last line of a file read from its start: how much more there is. */
function truncTail(p) {
  if (!p.truncated || p.tail === true || typeof p.size !== 'number' || typeof p.readCap !== 'number' || p.size <= p.readCap) return null;
  const n = note(`${fmtSize(p.size - p.readCap)} more not shown. Open the file to see all of it.`);
  n.classList.add('trunc-tail');
  return n;
}

const highlight1 = (text, lang) => DOMPurify.sanitize(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value,
  { ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], RETURN_DOM_FRAGMENT: true });
/** Markdown's front matter is highlighted as YAML (TOML as INI): as Markdown its closing `---` reads as a heading's underline. */
function highlighted(text, lang) {
  const fm = lang === 'markdown' ? frontMatter(text) : null;
  if (!fm) return highlight1(text, lang);
  // Its fence, its lines and its closing line.
  const lines = text.split('\n'), count = fm.lines.length + 2;
  const end = lines.slice(0, count).join('\n').length + (lines.length > count ? 1 : 0);
  const out = highlight1(text.slice(0, end), fm.toml ? 'ini' : 'yaml');
  out.append(highlight1(text.slice(end), lang));
  return out;
}

// Which setting wraps the long lines of a view of text: prose (text and logs) and Markdown's source wrap by default, code not.
const wrapKey = (p) => (isMarkdown(p) ? 'wrapMarkdown' : p.view === 'text' ? 'wrapText' : 'wrapCode');
const wrapOn = (p) => settings[wrapKey(p)] === true;
const isLog = (p) => p.view === 'text' && /\.(log|out|err)$/i.test(p.name || '');

let gutterHeld = { key: '', ch: 0 }; // the editable file whose gutter is drawn, and its width in digits
/** Source with line numbers; highlighted by the bundled highlight.js when the language is known and the text is not huge.
 *  `file`: the text is the editable file's own, which a click edits. `wrap`: long lines wrap, and the line numbers, which would
 *  no longer match the rows, go. `log`: error and warning lines are tinted and timestamps dimmed. */
function codeBlock(text, lang, file = false, { wrap: wrapped = false, log = false } = {}) {
  const wrap = el('div', wrapped ? 'code-view wrap' : 'code-view');
  const n = Math.max(1, lineCount(text));
  const gutter = el('pre', 'gutter', Array.from({ length: n }, (_, i) => i + 1).join('\n'));
  gutter.dataset.n = n;
  // A file's text may be edited: room for one more digit, so typing past line 99 or 999 moves no character. The same file
  // drawn again (the edit ended) keeps the room it had while it fits.
  if (file) {
    const key = `${current.path}\n${current.entry ? current.entry.name : ''}`, digits = String(n).length;
    const ch = gutterHeld.key === key ? Math.max(gutterHeld.ch, digits) : digits + 1;
    gutterHeld = { key, ch };
    gutter.style.minWidth = `${ch}ch`;
  }
  wrap.append(gutter);
  const pre = el('pre', 'code');
  if (file) pre.dataset.fileText = '';
  const code = el('code', 'hljs');
  const lit = lang && window.hljs && hljs.getLanguage(lang) && text.length <= HIGHLIGHT_MAX;
  // Plain text goes in as many text nodes, a few thousand characters each at line ends: WebKit measures a range in one of them
  // (find's matches) in time that grows with the node.
  if (lit && text.length > HIGHLIGHT_NOW) {
    // A long file is painted plain first, then highlighted piece by piece between frames: in one go it held the page for
    // most of a second.
    const parts = textParts(code, text, lang, !wrapped);
    afterPaint(() => highlightParts(pre, code, parts));
  } else if (log && !lang) logText(code, text); else plainText(code, text);
  if (lit) {
    pre.dataset.lang = lang;
    if (text.length <= HIGHLIGHT_NOW) code.replaceChildren(highlighted(text, lang));
  }
  pre.append(code);
  wrap.append(pre);
  return wrap;
}

const HIGHLIGHT_PART = 2048;  // characters of a piece highlighted on its own
const HIGHLIGHT_TASK = 5;     // ms of highlighting per task
const HIGHLIGHT_RUN = 6;      // pieces a token may span before it is cut

/** The text as one block per piece, cut at a blank line where there is one near, else at a line end: a piece's colour
 *  landing then lays out that piece alone, not the whole file. Markdown's front matter is a piece of its own, highlighted as
 *  YAML (or INI). `sized`: the lines do not wrap. */
function textParts(code, text, lang, sized) {
  const fm = lang === 'markdown' ? frontMatter(text) : null;
  let fmEnd = 0;
  if (fm) {
    const lines = text.split('\n', fm.lines.length + 3), count = fm.lines.length + 2;
    fmEnd = Math.min(text.length, lines.slice(0, count).join('\n').length + (lines.length > count ? 1 : 0));
  }
  const parts = [];
  for (let at = 0; at < text.length;) {
    let end;
    if (at < fmEnd) end = fmEnd;
    else {
      const blank = text.indexOf('\n\n', at + HIGHLIGHT_PART);
      if (blank >= 0 && blank < at + 2 * HIGHLIGHT_PART) end = blank + 2;
      else {
        const nl = text.indexOf('\n', at + HIGHLIGHT_PART);
        end = nl >= 0 && nl < at + 4 * HIGHLIGHT_PART ? nl + 1 : Math.min(text.length, at + 4 * HIGHLIGHT_PART);
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end++;
      }
    }
    parts.push({ text: text.slice(at, end), lang: at < fmEnd ? (fm.toml ? 'ini' : 'yaml') : lang, lit: false, root: true });
    at = end;
  }
  // A piece cut inside a line (a line longer than a few pieces) cannot be a block of its own.
  const blocks = parts.every((p, i) => i === parts.length - 1 || p.text.endsWith('\n'));
  code.classList.toggle('parts', blocks);
  // Unwrapped, a piece's size is known from its text: those off screen are skipped by layout and paint at that size.
  code.classList.toggle('sized', blocks && sized);
  for (const p of parts) {
    p.node = el('span', blocks ? 'tpart' : '', p.text);
    if (blocks && sized) partSize(p.node, p.text);
    code.append(p.node);
  }
  return parts;
}

/** The size an unwrapped piece is skipped at off screen: its lines and its longest line. */
function partSize(node, text) {
  const lines = text.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  node.style.setProperty('--n', lines.length);
  node.style.setProperty('--w', lines.reduce((w, l) => Math.max(w, l.length), 0));
}

/** Highlights the pieces a few ms at a time between tasks, the ones on screen first. A piece is highlighted from the
 *  language's top level, which is right when the piece before it ended there; when it did not (a comment or string runs on),
 *  the run is highlighted again as one, up to HIGHLIGHT_RUN pieces. The text is the same, so nothing moves as colour lands. */
function highlightParts(pre, code, parts) {
  const live = () => code.isConnected && !pre.classList.contains('text-editing');
  if (!live()) return;
  const put = (from, to) => {
    const src = parts.slice(from, to + 1).map((p) => p.text).join('');
    const res = hljs.highlight(src, { language: parts[from].lang, ignoreIllegals: true });
    const node = parts[from].node, was = [...new Set(parts.slice(from, to + 1).map((p) => p.node))];
    keepAnchor(was, node, () => {
      node.replaceChildren(DOMPurify.sanitize(res.value, { ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], RETURN_DOM_FRAGMENT: true }));
      for (const n of was) if (n !== node) n.remove();
    });
    // A run of pieces is now one block, skipped off screen at the size of all its lines.
    if (was.length > 1 && code.classList.contains('sized')) partSize(node, src);
    for (let i = from; i <= to; i++) Object.assign(parts[i], { node, lit: true, root: true });
    parts[to].root = !res._top || !res._top.parent;
  };
  // The piece at the top of the window and the two after it go first.
  const order = [];
  if (code.classList.contains('parts')) {
    const bar = parseFloat(getComputedStyle(root).getPropertyValue('--bar-h')) || 40;
    let lo = 0, hi = parts.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (parts[m].node.getBoundingClientRect().bottom > bar) hi = m; else lo = m + 1; }
    if (parts[lo].node.getBoundingClientRect().top < innerHeight) for (let i = lo; i < Math.min(parts.length, lo + 3); i++) order.push(i);
  }
  let next = 0, run = 0;
  const step = () => {
    if (!live()) return;
    const t0 = performance.now();
    while (performance.now() - t0 < HIGHLIGHT_TASK) {
      if (order.length) { const i = order.shift(); if (!parts[i].lit) put(i, i); continue; }
      if (next >= parts.length) { findAfterDraw(); return; }
      const prev = next > 0 ? parts[next - 1] : null;
      if (prev && !prev.root && parts[next].lang === prev.lang && next - run < HIGHLIGHT_RUN) put(run, next);
      else {
        run = next;
        if (!parts[next].lit) put(next, next);
      }
      next++;
    }
    setTimeout(step, 0);
  };
  step();
}

function plainText(code, text) {
  for (let at = 0; at < text.length;) {
    let end = text.indexOf('\n', at + 8192);
    end = end >= 0 && end < at + 16384 ? end + 1 : Math.min(text.length, at + 8192);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end++;
    code.append(text.slice(at, end));
    at = end;
  }
}

// A log's lines: errors red, warnings amber, a leading timestamp dimmed (in a log small enough to mark every line).
const LOG_ERR = /\b(?:FATAL|ERROR|CRITICAL|PANIC|SEVERE|EMERG)\b|\[(?:error|fatal|crit)\]|level=(?:error|fatal)/;
const LOG_WARN = /\b(?:WARN|WARNING)\b|\[warn(?:ing)?\]|level=warn(?:ing)?/;
const LOG_TIME = /^\[?(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|[A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2}(?:[.,]\d+)?)\]?/;
function logText(code, text) {
  const times = text.length <= HIGHLIGHT_MAX;
  let plain = '';
  const flush = () => { if (plain) { plainText(code, plain); plain = ''; } };
  for (let at = 0; at < text.length;) {
    let end = text.indexOf('\n', at);
    end = end < 0 ? text.length : end + 1;
    const line = text.slice(at, end), head = line.slice(0, 400);
    at = end;
    const level = LOG_ERR.test(head) ? 'log-err' : LOG_WARN.test(head) ? 'log-warn' : '';
    const t = times ? LOG_TIME.exec(line) : null;
    if (!level && !t) { plain += line; if (plain.length > 8192) flush(); continue; }
    flush();
    if (t) code.append(el('span', 'log-time', t[0]));
    const rest = t ? line.slice(t[0].length) : line;
    if (level) code.append(el('span', level, rest)); else plain += rest;
  }
  flush();
}

// ---------- JSON: a tree of text nodes, and a Jupyter notebook as its cells; Raw shows either as its text ----------

// The JSON on screen: parsed once per payload; the open nodes are kept while the same file is shown again.
let jsonState = null;
const JSON_CHUNK = 500;        // children of one node drawn before a "Show more" row
const JSON_ALL_MAX = 5000;     // rows "Expand all" opens at most
const JSON_AUTO_ROWS = 200;    // rows opened on arrival, level by level
const JSON_STR_MAX = 10000;    // characters of one string shown
const ptrKey = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
const isBranch = (v) => v !== null && typeof v === 'object';
const branchSize = (v) => (Array.isArray(v) ? v.length : Object.keys(v).length);

// Parse each record on its own, keeping the original offset for a warning in Raw.
function parseJSONLines(text) {
  const value = [];
  for (let start = 0; start < text.length;) {
    const next = text.indexOf('\n', start);
    const end = next < 0 ? text.length : next;
    const line = text.slice(start, end);
    if (!blankJSONLine(line)) {
      try { value.push(JSON.parse(line)); }
      catch { return { at: start + jsonErrorAt(line) }; }
    }
    start = end + 1;
  }
  return { value, at: null };
}

function jsonModel(p) {
  if (jsonState && jsonState.p === p) return jsonState;
  let value, at = null, ok = false;
  if (!p.truncated && isJSONLines(p)) {
    ({ value, at } = parseJSONLines(p.text));
    ok = at === null;
  } else if (!p.truncated) {
    try { value = JSON.parse(strictJSON(p) ? p.text : jsonLoose(p.text)); ok = true; } catch (e) { ok = false; }
  }
  const nb = ok && /\.ipynb$/i.test(p.name || '') && isBranch(value) && Array.isArray(value.cells);
  // One view: a notebook as its cells, an object or array as the tree; anything else is its text. Raw is the toolbar's toggle.
  const mode = nb ? 'notebook' : ok && isBranch(value) ? 'tree' : 'text';
  const same = jsonState && jsonState.p.path === p.path;
  jsonState = { p, value, at, ok, nb, mode, open: same ? jsonState.open : new Set(), more: same ? jsonState.more : new Map() };
  if (!same && mode === 'tree') {
    if (isJSONLines(p)) jsonState.open.add('');
    jsonOpenLevels(jsonState, JSON_AUTO_ROWS);
  }
  return jsonState;
}

/** JSONC and JSON5 text as JSON: comments and trailing commas out, strings untouched. Offsets are not kept; editing is on
 *  the file's own text. */
function jsonLoose(t) {
  const out = [];
  let last = -1, from = 0;
  const keep = (to) => { if (to > from) out.push(t.slice(from, to)); };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < t.length && t[j] !== c && t[j] !== '\n') j += t[j] === '\\' ? 2 : 1;
      i = j;
      last = -1;
    } else if (c === '/' && (t[i + 1] === '/' || t[i + 1] === '*')) {
      keep(i);
      const j = t[i + 1] === '/' ? t.indexOf('\n', i) : t.indexOf('*/', i + 2);
      i = j < 0 ? t.length : t[i + 1] === '/' ? j - 1 : j + 1;
      from = i + 1;
      out.push(' ');
    } else if (c === ',') {
      keep(i);
      out.push(',');
      last = out.length - 1;
      from = i + 1;
    } else if ((c === '}' || c === ']') && last >= 0) {
      out[last] = '';
      last = -1;
    } else if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') last = -1;
  }
  keep(t.length);
  return out.join('');
}

/** Opens the tree level by level, breadth first, while the rows shown stay within `budget`. With `all` (Expand All) a long
 *  array or object shows past its first JSON_CHUNK children, as far as the budget goes. */
function jsonOpenLevels(m, budget, all = false) {
  let level = [['', m.value]], rows = 1;
  while (level.length) {
    const next = [];
    for (const [ptr, v] of level) {
      let n = Math.min(branchSize(v), JSON_CHUNK);
      if (all && branchSize(v) > JSON_CHUNK) {
        n = Math.min(branchSize(v), budget - rows);
        if (n > JSON_CHUNK) m.more.set(ptr, n);
      }
      if (n <= 0 || rows + n > budget) return;
      m.open.add(ptr);
      rows += n;
      const kids = Array.isArray(v) ? v.slice(0, n).map((x, i) => [i, x]) : Object.entries(v).slice(0, n);
      for (const [k, x] of kids) if (isBranch(x) && branchSize(x)) next.push([`${ptr}/${ptrKey(k)}`, x]);
    }
    level = next;
  }
}

function jsonView(p) {
  const m = jsonModel(p);
  const raw = m.mode === 'text' || rawOn(p);
  const box = el('div', 'viewer viewer-code viewer-json');
  const extra = [];
  if (!raw && m.mode === 'tree') {
    for (const [label, open] of [['Expand All', '1'], ['Collapse All', '0']]) {
      const b = el('button', 'json-all', label);
      b.type = 'button';
      Object.assign(b.dataset, { action: 'jsonAll', open });
      extra.push(b);
    }
  }
  setKind(p, [fmtSize(p.size)]);
  box.append(viewHead(p, ...extra));
  const t = truncNote(p, ', as text');
  if (t) box.append(t);
  if (!m.ok && !p.truncated) {
    const at = isJSONLines(p) ? m.at : strictJSON(p) ? jsonErrorAt(p.text) : null;
    const format = jsonFormat(p);
    const n = note(at === null ? `Not valid ${format}: shown as is.` : `Not valid ${format} at ${jsonWhere(p.text, at)}: shown as is.`);
    n.classList.add('json-warn');
    box.append(n);
  }
  // Cut short, a minified file (most large JSON is) would be one line megabytes long: it wraps whatever the setting says.
  if (raw) box.append(codeBlock(p.text, 'json', p.editable === true, { wrap: wrapOn(p) || (p.truncated && minified(p.text)) }));
  else if (m.mode === 'tree') box.append(jsonTree(m));
  else box.append(notebookView(m.value));
  return box;
}

/** The tree as rows, one per key or item: an open object or array lists its children under it, JSON_CHUNK at a time. */
function jsonTree(m) {
  const tree = el('div', 'json-tree');
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', jsonFormat(m.p));
  const rows = [];
  const stack = [{ ptr: '', key: null, v: m.value, depth: 0 }];
  while (stack.length) {
    const it = stack.pop();
    if (it.more) { rows.push(jsonMoreRow(it)); continue; }
    const branch = isBranch(it.v), open = branch && m.open.has(it.ptr);
    rows.push(jsonRow(it, branch, open));
    if (!open) continue;
    const all = Array.isArray(it.v) ? it.v : Object.keys(it.v);
    const shown = Math.min(all.length, m.more.get(it.ptr) || JSON_CHUNK);
    const kids = [];
    for (let i = 0; i < shown; i++) {
      const k = Array.isArray(it.v) ? i : all[i];
      kids.push({ ptr: `${it.ptr}/${ptrKey(k)}`, key: k, index: Array.isArray(it.v), v: it.v[k], depth: it.depth + 1 });
    }
    if (shown < all.length) kids.push({ more: true, ptr: it.ptr, left: all.length - shown, depth: it.depth + 1 });
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  tree.append(...rows);
  return tree;
}

function jsonRow(it, branch, open) {
  const row = el('div', 'jt-row');
  row.dataset.ptr = it.ptr;
  row.setAttribute('role', 'treeitem');
  row.setAttribute('aria-level', String(it.depth + 1));
  row.style.setProperty('--d', it.depth);
  // An empty object or array has nothing to open: it is a leaf, {} or [].
  if (branch && !branchSize(it.v)) {
    row.append(el('span', 'jt-tw', ''));
    if (it.key !== null) row.append(it.index ? el('span', 'jt-index', String(it.key)) : el('span', 'jt-key hljs-attr', JSON.stringify(String(it.key))), el('span', 'jt-colon', ': '));
    row.append(el('span', 'jt-sum', Array.isArray(it.v) ? '[]' : '{}'));
    return row;
  }
  if (branch) {
    row.setAttribute('aria-expanded', String(open));
    const b = el('button', 'jt-tw', open ? '▾' : '▸');
    b.type = 'button';
    Object.assign(b.dataset, { action: 'jsonToggle', ptr: it.ptr });
    b.setAttribute('aria-label', open ? 'Collapse' : 'Expand');
    row.append(b);
  } else row.append(el('span', 'jt-tw', ''));
  if (it.key !== null) {
    row.append(it.index ? el('span', 'jt-index', String(it.key)) : el('span', 'jt-key hljs-attr', JSON.stringify(String(it.key))), el('span', 'jt-colon', ': '));
  }
  const v = it.v;
  if (branch) {
    const n = branchSize(v), arr = Array.isArray(v);
    row.append(el('span', 'jt-sum', `${arr ? '[' : '{'} ${n.toLocaleString()} ${arr ? (n === 1 ? 'item' : 'items') : (n === 1 ? 'key' : 'keys')} ${arr ? ']' : '}'}`));
  } else {
    row.append(el('span', `jt-val ${typeof v === 'string' ? 'hljs-string' : typeof v === 'number' ? 'hljs-number' : 'hljs-literal'}`, jsonLeaf(v)));
  }
  return row;
}

function jsonMoreRow(it) {
  const row = el('div', 'jt-row jt-more');
  row.style.setProperty('--d', it.depth);
  const b = el('button', 'jt-more-b', `Show ${Math.min(JSON_CHUNK, it.left).toLocaleString()} more (${it.left.toLocaleString()} not shown)`);
  b.type = 'button';
  Object.assign(b.dataset, { action: 'jsonMore', ptr: it.ptr });
  row.append(el('span', 'jt-tw', ''), b);
  return row;
}

/** The node at `ptr` in the value, or undefined. */
function jsonAt(v, ptr) {
  if (!ptr) return v;
  for (const part of ptr.slice(1).split('/')) {
    if (!isBranch(v)) return undefined;
    v = v[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return v;
}

function jsonAction(a, b) {
  const m = jsonState;
  if (!m || m.p !== current) return;
  const y = window.scrollY;
  if (a === 'jsonToggle') { const p = b.dataset.ptr; if (!m.open.delete(p)) m.open.add(p); }
  else if (a === 'jsonMore') m.more.set(b.dataset.ptr, (m.more.get(b.dataset.ptr) || JSON_CHUNK) + JSON_CHUNK);
  else if (a === 'jsonAll') {
    m.open.clear();
    m.more.clear();
    if (b.dataset.open === '1') jsonOpenLevels(m, JSON_ALL_MAX, true);
  }
  draw();
  window.scrollTo(0, y);
  const again = a === 'jsonToggle' || a === 'jsonMore' ? [...document.querySelectorAll('#doc [data-action=jsonToggle]')].find((x) => x.dataset.ptr === b.dataset.ptr)
    : [...document.querySelectorAll(`#doc [data-action=${a}]`)].find((x) => x.dataset.open === b.dataset.open);
  if (again) again.focus({ preventScroll: true });
}

// ---------- a Jupyter notebook: Markdown cells through the document renderer, code highlighted, outputs as text or images ----------

const NB_CELLS = 2000;
const NB_IMAGE_MAX = 8 << 20;
const nbText = (x) => (Array.isArray(x) ? x.join('') : typeof x === 'string' ? x : '');
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

function notebookView(nb) {
  const box = el('div', 'notebook');
  const meta = isBranch(nb.metadata) ? nb.metadata : {};
  const lang = [meta.kernelspec && meta.kernelspec.language, meta.language_info && meta.language_info.name]
    .find((l) => typeof l === 'string' && window.hljs && hljs.getLanguage(l)) || null;
  const cells = nb.cells.slice(0, NB_CELLS);
  for (const [i, c] of cells.entries()) {
    if (!isBranch(c)) continue;
    const src = nbText(c.source);
    if (c.cell_type === 'markdown') {
      const md = el('div', 'nb-cell nb-md');
      md.dataset.ptr = `/cells/${i}`;
      md.append(nbMarkdown(src));
      box.append(md);
    } else if (c.cell_type === 'code') {
      const cell = el('div', 'nb-cell nb-code');
      cell.dataset.ptr = `/cells/${i}`;
      const n = Number.isInteger(c.execution_count) ? String(c.execution_count) : ' ';
      cell.append(el('div', 'nb-prompt', `[${n}]:`), codeBlock(src, lang));
      const outs = Array.isArray(c.outputs) ? c.outputs : [];
      for (const o of outs.slice(0, 100)) { const node = nbOutput(o); if (node) cell.append(node); }
      box.append(cell);
    } else {
      const raw = el('div', 'nb-cell nb-raw');
      raw.dataset.ptr = `/cells/${i}`;
      raw.append(el('pre', 'nb-out', src));
      box.append(raw);
    }
  }
  if (nb.cells.length > NB_CELLS) box.append(note(`Showing the first ${NB_CELLS.toLocaleString()} of ${nb.cells.length.toLocaleString()} cells.`));
  if (!nb.cells.length) box.append(note('This notebook has no cells.'));
  return box;
}

/** A Markdown cell, through the sanitizing renderer; nothing in it is editable or can tick a task in this file. */
function nbMarkdown(src) {
  const frag = render(src, 1);
  frag.querySelectorAll('[data-src]').forEach((n) => n.removeAttribute('data-src'));
  // A cell sits inside .viewer, where a click on any [data-action] is the viewer's own button (reveal, open with).
  frag.querySelectorAll('[data-action]').forEach((n) => n.removeAttribute('data-action'));
  frag.querySelectorAll('input[type=checkbox]').forEach((n) => { n.removeAttribute('data-line'); n.disabled = true; });
  // Diagrams are drawn for the document on screen only; here a diagram is its source.
  frag.querySelectorAll('pre.mermaid').forEach((n) => n.classList.remove('mermaid'));
  return frag;
}

/** An image output as a data: URL, from base64 checked here; SVG text is encoded (an <img> runs no script). */
function nbImage(type, data) {
  let src;
  if (type === 'image/svg+xml') {
    const svg = nbText(data);
    if (!svg || svg.length > NB_IMAGE_MAX) return null;
    src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  } else {
    const b64 = nbText(data).replace(/\s+/g, '');
    if (!b64 || b64.length > NB_IMAGE_MAX || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
    src = `data:${type};base64,${b64}`;
  }
  const img = document.createElement('img');
  img.className = 'nb-img';
  img.alt = 'Output';
  img.src = src;
  return img;
}

function nbOutput(o) {
  if (!isBranch(o)) return null;
  if (o.output_type === 'stream') return el('pre', `nb-out${o.name === 'stderr' ? ' nb-err' : ''}`, nbText(o.text).replace(ANSI, ''));
  if (o.output_type === 'error') {
    const tb = Array.isArray(o.traceback) ? o.traceback.map((l) => String(l).replace(ANSI, '')).join('\n') : '';
    return el('pre', 'nb-out nb-err', tb || `${o.ename || 'Error'}: ${o.evalue || ''}`);
  }
  if ((o.output_type === 'execute_result' || o.output_type === 'display_data') && isBranch(o.data)) {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/svg+xml']) {
      if (own(o.data, type)) { const img = nbImage(type, o.data[type]); if (img) return img; }
    }
    if (own(o.data, 'text/markdown')) { const d = el('div', 'nb-out nb-md'); d.append(nbMarkdown(nbText(o.data['text/markdown']))); return d; }
    if (own(o.data, 'text/plain')) return el('pre', 'nb-out', nbText(o.data['text/plain']).replace(ANSI, ''));
    if (own(o.data, 'text/html')) return el('div', 'viewer-note nb-note', 'HTML output is not shown.');
  }
  return null;
}

/** CSV (RFC 4180 quoting) or TSV; the first row is the header. Rows past the cap are counted, not kept. */
function parseDelimited(text, sep, max) {
  const rows = [];
  let row = [], field = '', q = false, total = 0, at = 0;
  const endRow = () => { row.push(field); field = ''; if (total < max + 1) rows.push(row); total++; row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      // A run up to the next quote goes in at once.
      const j = text.indexOf('"', i);
      if (j < 0) { field += text.slice(i); i = text.length; break; }
      field += text.slice(i, j);
      i = j;
      if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
    } else if (c === '"' && field === '') q = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else {
      // A run of plain characters goes in at once.
      at = i;
      while (i + 1 < text.length && !'"\n\r'.includes(text[i + 1]) && text[i + 1] !== sep) i++;
      field += text.slice(at, i + 1);
    }
  }
  if (field !== '' || row.length) endRow();
  return { rows, total };
}

/** The delimiter of a file without one by extension: whichever of , ; tab | splits its first lines most consistently. */
function sniffDelimiter(text) {
  const sample = text.slice(0, 64 * 1024);
  let best = ',', bestScore = 0;
  for (const d of [',', ';', '\t', '|']) {
    const counts = [];
    let n = 0, q = false;
    for (let i = 0; i < sample.length && counts.length < 40; i++) {
      const c = sample[i];
      if (c === '"') q = !q;
      else if (!q && c === d) n++;
      else if (!q && c === '\n') { counts.push(n); n = 0; }
    }
    if (n) counts.push(n);
    const freq = new Map();
    for (const k of counts) if (k) freq.set(k, (freq.get(k) || 0) + 1);
    let mode = 0, modeN = 0;
    for (const [k, v] of freq) if (v > modeN || (v === modeN && k > mode)) { mode = k; modeN = v; }
    const score = mode ? modeN / counts.length + Math.min(mode, 50) / 1000 : 0;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

const DELIMITER_NAMES = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' };
const CSV_VIRTUAL = 400;
const csvCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** A cell as a number, or NaN: 1,234.5, -3e2, 12%, $4, and with a semicolon delimiter a decimal comma (3,5). */
function csvNumber(s, sep) {
  const t = s.trim();
  if (!t || !/\d/.test(t)) return NaN;
  if (sep === ';' && /^[-+]?\d+,\d+$/.test(t)) return parseFloat(t.replace(',', '.'));
  if (!/^[-+]?[$€£¥]?\s?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?([eE][-+]?\d+)?\s?%?$/.test(t)) return NaN;
  return parseFloat(t.replace(/[$€£¥,%\s]/g, ''));
}

// The table on screen: parsed once per payload, its sort kept while the same file is shown again.
let csvState = null;

function csvModel(p) {
  if (csvState && csvState.p === p) return csvState;
  const text = p.text.replace(/^﻿/, '');
  const sep = p.tsv === true ? '\t' : sniffDelimiter(text);
  const parsed = parseDelimited(text, sep, CSV_ROWS);
  let { total } = parsed;
  const rows = parsed.rows;
  // A file cut short ends in a row cut short.
  if (p.truncated && rows.length > 1 && total <= CSV_ROWS + 1) { rows.pop(); total--; }
  const head = rows.length ? rows[0].slice(0, CSV_COLS) : [];
  const body = rows.slice(1, CSV_ROWS + 1);
  let cols = head.length;
  for (const r of body) if (r.length > cols) cols = r.length;
  cols = Math.min(CSV_COLS, cols);
  const numeric = [];
  for (let c = 0; c < cols; c++) {
    let filled = 0, nums = 0;
    for (let i = 0; i < body.length && filled < 2000; i++) {
      const v = body[i][c];
      if (v === undefined || !v.trim()) continue;
      filled++;
      if (!isNaN(csvNumber(v, sep))) nums++;
    }
    numeric.push(filled > 0 && nums / filled >= 0.9);
  }
  // The same file again (a change on disk) keeps its sort and where it was scrolled to.
  const same = csvState && csvState.p.path === p.path ? csvState : null;
  const keep = same && same.sort && same.sort.col < cols ? same.sort : null;
  csvState = { p, sep, head, body, total, cols, numeric, wide: rows.some((r) => r.length > CSV_COLS), sort: keep, order: null, rowH: 0,
    top: same ? same.top : 0, left: same ? same.left : 0, widths: null, widthsFont: '' };
  sortCsv(csvState);
  return csvState;
}

/** The rows' order for the sort: stable, numbers as numbers, blanks last either way. */
function sortCsv(m) {
  const n = m.body.length;
  m.order = Array.from({ length: n }, (_, i) => i);
  if (!m.sort) return;
  const { col, dir } = m.sort, num = m.numeric[col];
  const key = m.body.map((r) => { const v = r[col] === undefined ? '' : r[col]; return num ? csvNumber(v, m.sep) : v; });
  const blank = (i) => (num ? isNaN(key[i]) : !String(key[i]).trim());
  m.order.sort((a, b) => {
    const ba = blank(a), bb = blank(b);
    if (ba || bb) return ba === bb ? a - b : ba ? 1 : -1;
    const c = num ? key[a] - key[b] : csvCollator.compare(key[a], key[b]);
    return c ? c * dir : a - b;
  });
}

function csvView(p) {
  if (rawOn(p)) {
    const box = el('div', 'viewer viewer-code viewer-csv-raw');
    setKind(p, [fmtSize(p.size)]);
    box.append(viewHead(p));
    const t = truncNote(p);
    if (t) box.append(t);
    else if (p.editable !== true && settings.inlineEditing && p.size > 2 << 20) box.append(note('Too large to edit here.'));
    box.append(codeBlock(p.text, null, p.editable === true, { wrap: wrapOn(p) }));
    return box;
  }
  const m = csvModel(p);
  const box = el('div', 'viewer viewer-csv');
  const shape = m.head.length ? `${Math.max(0, m.total - 1).toLocaleString()} ${m.total === 2 ? 'row' : 'rows'} × ${m.cols} ${m.cols === 1 ? 'column' : 'columns'}` : '';
  const sepName = m.sep === ',' || (m.sep === '\t' && p.tsv === true) ? '' : ` (${DELIMITER_NAMES[m.sep]})`;
  setKind(p, [shape, fmtSize(p.size)], false, kindLabel(p) + sepName);
  box.append(viewHead(p));
  const t = truncNote(p);
  if (t) box.append(t);
  else if (p.editable !== true && settings.inlineEditing && p.size > 2 << 20) box.append(note('Too large to edit here.'));
  if (m.total - 1 > CSV_ROWS) box.append(note(`Showing the first ${CSV_ROWS.toLocaleString()} of ${(m.total - 1).toLocaleString()} rows.`));
  if (m.wide) box.append(note(`Showing the first ${CSV_COLS} columns.`));
  const scroll = el('div', 'csv-scroll');
  const table = el('table', 'csv');
  const virtual = m.body.length > CSV_VIRTUAL;
  table.classList.toggle('virtual', virtual);
  table.setAttribute('aria-rowcount', String(m.body.length + 1));
  if (m.head.length) {
    const tr = table.appendChild(el('thead')).appendChild(el('tr'));
    tr.setAttribute('aria-rowindex', '1');
    const corner = tr.appendChild(el('th', 'rn', ''));
    corner.setAttribute('aria-label', 'Row');
    for (let c = 0; c < m.cols; c++) {
      const th = tr.appendChild(el('th', m.numeric[c] ? 'num' : ''));
      const sorted = m.sort && m.sort.col === c;
      th.setAttribute('aria-sort', sorted ? (m.sort.dir > 0 ? 'ascending' : 'descending') : 'none');
      const b = el('button', 'csv-sort');
      b.type = 'button';
      b.dataset.action = 'csvSort';
      b.dataset.col = c;
      b.title = sorted && m.sort.dir < 0 ? 'Click to restore the file’s order' : `Sort by this column${sorted ? ', descending' : ''}`;
      b.append(el('span', 'csv-h', m.head[c] === undefined ? '' : m.head[c]), el('span', 'csv-ind', sorted ? (m.sort.dir > 0 ? '▲' : '▼') : ''));
      th.append(b);
    }
  }
  const tb = table.appendChild(el('tbody'));
  scroll.append(table);
  box.append(scroll);
  const drawRows = () => csvRows(m, scroll, tb, virtual);
  m.shown = { scroll, draw: drawRows };
  if (virtual) { scroll.csvRows = drawRows; csvObserver.disconnect(); csvObserver.observe(scroll); }
  let queued = false, restoring = true;
  scroll.addEventListener('scroll', () => {
    if (restoring) return;
    m.top = scroll.scrollTop;
    m.left = scroll.scrollLeft;
    if (!virtual || queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; drawRows(); });
  }, { passive: true });
  drawRows();
  // draw() puts the view in place in the same task: once it is, the widths are fixed, the window drawn and the scroll put back.
  queueMicrotask(() => {
    if (scroll.isConnected) {
      drawRows();
      scroll.scrollTop = m.top;
      scroll.scrollLeft = m.left;
      drawRows();
    }
    restoring = false;
  });
  return box;
}

/** A windowed table's column widths, fixed once from a sample of rows (its start, its end and evenly between), so they never
 *  follow whichever rows happen to be drawn. */
function csvWidths(m, table) {
  const cell = table.querySelector('tbody td') || table;
  const cs = getComputedStyle(cell);
  const font = `${cs.fontSize} ${cs.fontFamily}`;
  if (m.widths && m.widthsFont === font) return m.widths;
  const cx = document.createElement('canvas').getContext('2d');
  const size = parseFloat(cs.fontSize) || 13, pad = 21, max = size * 32, min = size * 3;
  const n = m.body.length, sample = new Set();
  for (let i = 0; i < Math.min(n, 300); i++) { sample.add(i); sample.add(n - 1 - i); }
  for (let i = 0; i < 400; i++) sample.add(Math.floor((i * n) / 400));
  const text = (v) => (v === undefined ? '' : String(v).slice(0, 200).replace(/\s+/g, ' '));
  const widths = [];
  cx.font = `${cs.fontSize} ${cs.fontFamily}`;
  const rn = cx.measureText(String(n)).width + pad;
  for (let c = 0; c < m.cols; c++) {
    let w = 0;
    for (const i of sample) if (i >= 0 && i < n) w = Math.max(w, cx.measureText(text(m.body[i][c])).width);
    widths.push(w);
  }
  cx.font = `600 ${cs.fontSize} ${cs.fontFamily}`;
  for (let c = 0; c < m.cols; c++) widths[c] = Math.max(widths[c], cx.measureText(text(m.head[c])).width + size * 1.4);
  m.widths = [Math.ceil(Math.max(rn, size * 2 + pad)), ...widths.map((w) => Math.ceil(Math.min(max, Math.max(min, w + pad))))];
  m.widthsFont = font;
  return m.widths;
}

function csvColgroup(table, widths) {
  let cg = table.querySelector('colgroup');
  if (!cg) { cg = document.createElement('colgroup'); table.prepend(cg); }
  cg.replaceChildren(...widths.map((w) => { const col = document.createElement('col'); col.style.width = w + 'px'; return col; }));
  table.style.width = widths.reduce((a, b) => a + b, 0) + 'px';
}

// A taller table shows more rows, which no scroll asks for.
const csvObserver = new ResizeObserver((es) => { for (const e of es) if (e.target.isConnected) e.target.csvRows(); });

/** The table's rows: all of them, or with `virtual` those in the scroll box's view and a margin, between two spacer rows. */
function csvRows(m, scroll, tb, virtual) {
  const n = m.order.length;
  let a = 0, b = n;
  const h = m.rowH || 26;
  if (virtual && scroll.isConnected && tb.querySelector('td')) {
    const table = tb.parentElement, w = csvWidths(m, table);
    if (table.dataset.widths !== w.join()) { csvColgroup(table, w); table.dataset.widths = w.join(); delete tb.dataset.win; }
  }
  if (virtual) {
    const theadH = tb.previousElementSibling ? tb.previousElementSibling.getBoundingClientRect().height : 0;
    const top = Math.max(0, scroll.scrollTop - theadH), view = scroll.clientHeight || window.innerHeight;
    a = Math.max(0, Math.floor(top / h) - 20);
    b = Math.min(n, Math.ceil((top + view) / h) + 20);
    const key = `${a},${b},${h}`;
    if (tb.dataset.win === key) return;
    tb.dataset.win = key;
  }
  const out = [];
  const pad = (px) => {
    const tr = el('tr', 'pad');
    tr.setAttribute('aria-hidden', 'true');
    const td = tr.appendChild(el('td'));
    td.colSpan = m.cols + 1;
    td.style.height = px + 'px';
    return tr;
  };
  if (a > 0) out.push(pad(a * h));
  for (let k = a; k < b; k++) {
    const i = m.order[k], r = m.body[i];
    const tr = el('tr');
    tr.setAttribute('aria-rowindex', String(k + 2));
    const rn = tr.appendChild(el('th', 'rn', String(i + 1)));
    rn.scope = 'row';
    for (let c = 0; c < m.cols; c++) {
      const v = r[c] === undefined ? '' : r[c];
      const td = tr.appendChild(el('td', m.numeric[c] ? 'num' : '', v));
      if (virtual && (v.length > 60 || v.includes('\n'))) td.title = v.length > 2000 ? v.slice(0, 2000) + '…' : v;
    }
    out.push(tr);
  }
  if (b < n) out.push(pad((n - b) * h));
  tb.replaceChildren(...out);
  if (virtual) {
    const first = tb.querySelector('tr:not(.pad)');
    const got = first ? first.getBoundingClientRect().height : 0;
    if (got > 0 && Math.abs(got - h) > 0.5) { m.rowH = got; delete tb.dataset.win; csvRows(m, scroll, tb, virtual); return; }
  }
  if (finder.how === 'csv' && findOpen() && tb.isConnected) { finder.ranges = null; paintFind(); }
}

function csvSortBy(col) {
  const m = csvState;
  if (!m || col < 0 || col >= m.cols) return;
  // Ascending, then descending, then the file's own order.
  m.sort = !m.sort || m.sort.col !== col ? { col, dir: 1 } : m.sort.dir > 0 ? { col, dir: -1 } : null;
  sortCsv(m);
  draw();
  const b = document.querySelector(`#doc .csv-sort[data-col="${col}"]`);
  if (b) b.focus({ preventScroll: true });
}

/** Apple's thumbnail of the file (the extension makes it with QuickLookThumbnailing): a PNG data: URL only, else nothing. */
function thumbNode(p) {
  if (typeof p.thumb !== 'string' || !p.thumb.startsWith('data:image/png;base64,')) return null;
  const img = document.createElement('img');
  img.className = 'info-thumb';
  img.alt = '';
  img.src = p.thumb;
  img.addEventListener('error', () => { if (img.isConnected) img.replaceWith(icon(p.icon, 64)); });
  return img;
}

function infoCard(p, why) {
  const card = el('div', 'viewer info-card');
  card.append(thumbNode(p) || icon(p.icon, 64), el('div', 'info-name', plainName(p.name)), el('div', 'info-kind', p.kindName || 'Document'));
  const dl = el('dl');
  // Rows the extension read from the file itself (a disk image's format and encryption), as text.
  const details = Array.isArray(p.details) ? p.details.filter((r) => Array.isArray(r) && r.length === 2 && r.every((x) => typeof x === 'string')).slice(0, 8) : [];
  for (const [k, v] of [['Size', typeof p.size === 'number' ? `${fmtSize(p.size)}${p.size >= 1000 ? ` (${p.size.toLocaleString()} bytes)` : ''}` : ''],
    ...details, ['Modified', fmtDate(p.modified)], ['Where', typeof p.folder === 'string' ? p.folder : '']]) {
    if (v) dl.append(el('dt', '', k), el('dd', '', v));
  }
  card.append(dl);
  if (why) card.append(note(why));
  // Minimal chrome's Open; the toolbar row has its own. A file inside an archive has Back instead.
  card.append(p.entry ? viewHead(p) : openButton(p));
  if (p.privacy === true && !p.entry) {
    const b = el('button', 'viewer-open viewer-privacy', 'Open Privacy Settings');
    b.type = 'button';
    b.dataset.action = 'openPrivacy';
    card.append(b);
  }
  return card;
}

/** The file is still being read (an iCloud download, or a slow disk): a quiet placeholder until the extension sends it. */
function loadingView(p) {
  const box = el('div', 'viewer viewer-loading');
  box.setAttribute('role', 'status');
  const spin = el('span', 'spinner');
  spin.setAttribute('aria-hidden', 'true');
  box.append(spin, el('div', 'loading-text', 'Loading…'));
  if (p.cloud === true) box.append(note('Downloading from iCloud'));
  return box;
}

// The image on screen is fitted to the panel (scale null) or drawn at `scale` × its own size; kept across redraws of that image.
let imgScale = null, imgScalePath = '', imgPan = null;
const IMG_MAX = 8;

function imageView(p) {
  if (p.path !== imgScalePath) { imgScale = null; imgScalePath = p.path; }
  const pan = imgPan;
  const box = el('figure', 'viewer viewer-image');
  const stage = el('div', 'img-stage');
  const img = document.createElement('img');
  // A vector image has the size its file gives it, and no zoom percentage: WebKit's own size for it is a default.
  const vector = /\.svg$/i.test(p.name || '');
  // The size the extension read from the file's header, so the kind line is drawn whole before the image decodes.
  const dims = (w, h) => (vector ? (typeof p.svgSize === 'string' ? p.svgSize : '') : Number.isInteger(w) && Number.isInteger(h) && w > 0 ? `${w} × ${h}` : '');
  const { text: meta, zoom } = setKind(p, [dims(p.width, p.height), fmtSize(p.size)], !vector);
  img.alt = p.name;
  img.draggable = false;
  img.addEventListener('load', () => {
    meta.textContent = [p.kindName, dims(img.naturalWidth, img.naturalHeight), fmtSize(p.size)].filter(Boolean).join(' · ');
    applyZoom(stage, img, vector ? null : zoom, imgScale);
    if (pan) [stage.scrollLeft, stage.scrollTop] = pan;
  });
  img.addEventListener('error', () => {
    if (!box.isConnected) return;
    clearKind();
    box.replaceWith(infoCard(p, 'This image can’t be shown here.'));
  });
  img.src = p.src;
  stage.append(img);
  box.append(viewHead(p), stage);
  imageControls(stage, img, zoom);
  stageObserver.disconnect();
  stageObserver.observe(stage);
  return box;
}

/** What the image is scaled to when fitted: never above its own size. */
function fitScale(stage, img) {
  if (!img.naturalWidth || !img.naturalHeight) return 1;
  const room = parseFloat(getComputedStyle(root).getPropertyValue('--img-room')) || 150;
  const w = stage.clientWidth || $('doc').clientWidth, h = Math.max(120, window.innerHeight - room);
  return Math.min(1, w / img.naturalWidth, h / img.naturalHeight);
}

/** Draws the image at `scale` (null: fitted), keeping the point at (ax, ay) in the viewport, if given, where it was. */
function applyZoom(stage, img, label, scale, ax, ay) {
  const fit = fitScale(stage, img);
  if (scale !== null && Math.abs(scale - fit) < 0.01) scale = null;
  const before = img.getBoundingClientRect();
  imgScale = scale;
  stage.classList.toggle('zoomed', scale !== null);
  stage.classList.toggle('zoomable', scale === null && img.naturalWidth > 0);
  if (scale === null) {
    img.style.removeProperty('width');
    img.style.removeProperty('height');
  } else {
    img.style.width = Math.round(img.naturalWidth * scale) + 'px';
    img.style.height = Math.round(img.naturalHeight * scale) + 'px';
  }
  const shown = scale === null ? fit : scale;
  if (label) label.textContent = img.naturalWidth ? `${Math.round(shown * 100)}%` : '';
  stage.title = scale === null ? 'Double-click to zoom to actual size' : 'Double-click to fit. Drag to move.';
  if (scale !== null && ax !== undefined && before.width > 0) {
    const fx = Math.min(1, Math.max(0, (ax - before.left) / before.width)), fy = Math.min(1, Math.max(0, (ay - before.top) / before.height));
    const after = img.getBoundingClientRect();
    stage.scrollLeft += after.left + fx * after.width - ax;
    stage.scrollTop += after.top + fy * after.height - ay;
  }
}

/** Where a double-click goes: fitted to actual size (twice that when actual size is about the fitted size), else to fitted. */
function toggleTarget(stage, img) {
  const fit = fitScale(stage, img);
  return imgScale === null ? (fit < 0.8 ? 1 : Math.min(IMG_MAX, 2)) : null;
}

// A running zoom animation (double-click, a two-finger double tap, ⌘ keys): where it goes, and its frame request.
let imgAnim = null;
const IMG_ANIM_MS = 180;

/** Zooms to `scale` (null: fitted) about (ax, ay) in an animation, or at once when the user asks for reduced motion. */
function animateZoom(stage, img, label, scale, ax, ay) {
  if (imgAnim) cancelAnimationFrame(imgAnim.frame);
  imgAnim = null;
  const fit = fitScale(stage, img), from = imgScale === null ? fit : imgScale, to = scale === null ? fit : scale;
  if (reducedMotion.matches || Math.abs(to - from) < 0.001) return applyZoom(stage, img, label, scale, ax, ay);
  const start = performance.now(), anim = { to: scale };
  const step = (now) => {
    const t = Math.min(1, (now - start) / IMG_ANIM_MS), k = 1 - (1 - t) ** 3;
    if (!stage.isConnected) { imgAnim = null; return; }
    if (t >= 1) { imgAnim = null; applyZoom(stage, img, label, scale, ax, ay); return; }
    applyZoom(stage, img, label, from + (to - from) * k, ax, ay);
    anim.frame = requestAnimationFrame(step);
  };
  imgAnim = anim;
  anim.frame = requestAnimationFrame(step);
}

/** The zoom a step starts from: where a running animation is going, else the zoom on screen. */
function zoomFrom(stage, img) {
  const goal = imgAnim ? imgAnim.to : imgScale;
  return goal === null ? fitScale(stage, img) : goal;
}

/** A double-click toggles fitted and actual size; a drag moves a zoomed image, and so do two fingers; a pinch zooms about the
 *  pointer, and so does a wheel with ctrl. */
function imageControls(stage, img, label) {
  let drag = null, moved = false;
  const clamp = (x) => Math.min(IMG_MAX, Math.max(fitScale(stage, img), x));
  stage.addEventListener('pointerdown', (e) => {
    moved = false;
    if (e.button !== 0 || imgScale === null) return;
    drag = { x: e.clientX, y: e.clientY, l: stage.scrollLeft, t: stage.scrollTop, id: e.pointerId };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (!moved) { moved = true; stage.classList.add('panning'); try { stage.setPointerCapture(e.pointerId); } catch (err) { /* panning still follows the pointer over the stage */ } }
    stage.scrollLeft = drag.l - dx;
    stage.scrollTop = drag.t - dy;
  });
  const end = () => { drag = null; stage.classList.remove('panning'); };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('dblclick', (e) => {
    if (moved || !img.naturalWidth) return;
    e.preventDefault();
    animateZoom(stage, img, label, toggleTarget(stage, img), e.clientX, e.clientY);
  });
  // WebKit sends a pinch as gesture events and, beside them, as wheel events with ctrl; the gesture events alone drive it.
  let pinchFrom = null;
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !img.naturalWidth) return;
    e.preventDefault();
    if (pinchFrom !== null) return;
    applyZoom(stage, img, label, clamp(zoomFrom(stage, img) * Math.exp(-e.deltaY * 0.01)), e.clientX, e.clientY);
  }, { passive: false });
  stage.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    if (imgAnim) { cancelAnimationFrame(imgAnim.frame); imgAnim = null; }
    pinchFrom = imgScale === null ? fitScale(stage, img) : imgScale;
  });
  stage.addEventListener('gesturechange', (e) => {
    if (pinchFrom === null || !img.naturalWidth) return;
    e.preventDefault();
    applyZoom(stage, img, label, clamp(pinchFrom * e.scale), e.clientX, e.clientY);
  });
  stage.addEventListener('gestureend', (e) => { e.preventDefault(); pinchFrom = null; });
}

/** ⌘+, ⌘− and ⌘0 (`key` '+', '-' or '0') on the image on screen, about the middle of what is shown. Whether it applied. */
function zoomImage(key) {
  if (current.view !== 'image') return false;
  const stage = document.querySelector('#doc .img-stage'), img = stage && stage.querySelector('img'), label = zoomLabel();
  if (!stage || !img || !img.naturalWidth) return false;
  const r = stage.getBoundingClientRect(), from = zoomFrom(stage, img);
  const cx = r.left + Math.min(r.width, window.innerWidth) / 2, cy = r.top + Math.min(r.height, window.innerHeight - r.top) / 2;
  let to;
  if (key === '+') to = Math.min(IMG_MAX, from * 1.25);
  else if (key === '-') to = Math.max(fitScale(stage, img), from / 1.25);
  else if (key === '0') to = null;
  else return false;
  animateZoom(stage, img, label, to, cx, cy);
  return true;
}
document.addEventListener('keydown', (e) => {
  if (!e.metaKey || e.altKey || e.ctrlKey) return;
  if (zoomImage(e.key === '=' ? '+' : e.key)) e.preventDefault();
});
const refit = () => {
  const stage = document.querySelector('#doc .img-stage'), img = stage && stage.querySelector('img');
  if (stage && img && img.naturalWidth) applyZoom(stage, img, zoomLabel(), imgScale);
};
window.addEventListener('resize', refit);
// The stage also narrows with the sidebar (shown, hidden, its edge dragged) when the window does not change.
let stageW = 0;
const stageObserver = new ResizeObserver((es) => { const w = es[es.length - 1].contentRect.width; if (w !== stageW) { stageW = w; refit(); } });

// An archive's listing (sent by the extension from the writer's bsdtar) as a tree of folders and files, built from text nodes.
const ARCHIVE_ALL_OPEN = 300;
// A crafted archive can name a path thousands of folders deep: past this depth the rest of a path is one name. Every walk of
// the tree below is a loop, not a recursion, for the same reason.
const ARCHIVE_MAX_DEPTH = 64;
/** The folders open in the archive on screen (archiveOpenPath), by path; null until its listing is first drawn. */
let archiveOpen = null;
let archiveOpenPath = null;

/** The flat listing as a tree: a folder with no entry of its own is implied by the files in it. Finder's and macOS's own
 *  litter (.DS_Store, __MACOSX) is left out unless hidden files are shown. */
function archiveTree(entries) {
  const top = { name: '', path: '', dir: true, kids: new Map(), size: null, modified: null, sum: 0 };
  const junk = settings.showHiddenFiles !== true;
  for (const e of entries) {
    if (!e || typeof e.name !== 'string') continue;
    const parts = e.name.split('/').filter((x) => x && x !== '.');
    if (junk && (parts.includes('__MACOSX') || parts[parts.length - 1] === '.DS_Store')) continue;
    if (parts.length > ARCHIVE_MAX_DEPTH) parts.splice(ARCHIVE_MAX_DEPTH - 1, Infinity, parts.slice(ARCHIVE_MAX_DEPTH - 1).join('∕'));
    let node = top;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      let k = node.kids.get(part);
      if (!k) {
        k = { name: part, path: node.path ? `${node.path}/${part}` : part, dir: !last, kids: new Map(), size: null, modified: null, sum: 0, up: node };
        node.kids.set(part, k);
      }
      if (last && e.isLink === true) k.link = true;
      if (!last || e.isDir === true) k.dir = true;
      // The name exactly as listed: the one the extension reads the file by (a name listed twice: its first).
      if (last && e.isDir !== true && k.entry === undefined) k.entry = e.name;
      if (last) {
        if (typeof e.size === 'number' && isFinite(e.size)) k.size = e.size;
        if (typeof e.modified === 'number' && isFinite(e.modified)) k.modified = e.modified;
      }
      node = k;
    });
  }
  let files = 0, folders = 0, total = 0;
  for (const k of archiveNodes(top)) {
    if (k.dir) { folders++; continue; }
    files++;
    total += k.size || 0;
    // Each folder's size is what its files add up to.
    for (let u = k.up; u; u = u.up) u.sum += k.size || 0;
  }
  return { top, files, folders, total };
}

/** Every node under `top`, in no particular order. */
function archiveNodes(top) {
  const out = [], stack = [top];
  while (stack.length) for (const k of stack.pop().kids.values()) { out.push(k); stack.push(k); }
  return out;
}

// The archive's sort, by a column's header: folders first, then by name, size or date, either way. Kept while the page lives.
let arcSort = { col: 'name', dir: 1 };
function arcOrder(a, b) {
  if (a.dir !== b.dir) return a.dir ? -1 : 1;
  const name = a.name.localeCompare(b.name, undefined, { numeric: true });
  let c = 0;
  if (arcSort.col === 'size') c = (a.dir ? a.sum : a.size ?? -1) - (b.dir ? b.sum : b.size ?? -1);
  else if (arcSort.col === 'modified') c = (a.modified ?? 0) - (b.modified ?? 0);
  // Equal sizes or dates stay in name order whichever way the column runs.
  return c ? c * arcSort.dir : name * (arcSort.col === 'name' ? arcSort.dir : 1);
}
const archiveKids = (n) => [...n.kids.values()].sort(arcOrder);

/** A click on a column's header: sorts by it, and again the other way. Size and date start with the largest and newest. */
function arcSortBy(col) {
  if (!['name', 'size', 'modified'].includes(col)) return;
  arcSort = arcSort.col === col ? { col, dir: -arcSort.dir } : { col, dir: col === 'name' ? 1 : -1 };
  const y = window.scrollY;
  draw();
  window.scrollTo(0, y);
}

// What cannot be shown from inside an archive, by name: archives, Office and iWork documents, disk images and apps.
const ARC_NO_PREVIEW = /\.(zip|tar|gz|gzip|tgz|bz2?|tbz2?|xz|txz|7z|rar|zst|tzst|jar|docx?|xlsx?|pptx?|pages|numbers|key|dmg|iso|pkg|app|exe|msi)$/i;

/** Which folders start open: all of them in a small archive; in a large one, only a chain of lone folders from the top. */
function archiveInitialOpen(tree, count) {
  const open = new Set();
  if (count <= ARCHIVE_ALL_OPEN) { for (const k of archiveNodes(tree.top)) if (k.dir) open.add(k.path); return open; }
  let n = tree.top;
  while (n.kids.size === 1) {
    const k = n.kids.values().next().value;
    if (!k.dir) break;
    open.add(k.path);
    n = k;
  }
  return open;
}

// ---------- a file inside the archive, shown in place: the extension reads it through the writer's sandboxed bsdtar ----------

/** The row selected in the archive on screen (a tree path) and which archive it is of; kept while one of its files is shown. */
let arcSel = null;
let arcSelPath = null;
/** Whether the archive's rows, not the sidebar's, take the list keys: after a click in the listing or on one of its files. */
let arcFocus = false;
/** Where the listing was scrolled when a file of it opened, for Back. */
let arcScroll = 0;
/** The object URL of the entry image on screen, made from its one read; let go by the next render. */
let entryBlob = null;
let renderSeq = 0;

const ARC_ICONS = [[/\.(md|markdown|mdown|mkd|mkdn)$/i, 'markdown'], [/\.(png|jpe?g|gif|webp|bmp|ico|heic|heif|avif|tiff?|svg)$/i, 'image'],
  [/\.(json|jsonl|ndjson|geojson|csv|tsv|ipynb)$/i, 'data'], [/\.(zip|tar|gz|tgz|bz2|tbz2?|xz|txz|7z|rar|zst|tzst)$/i, 'archive'],
  [/\.(txt|text|log|rst|adoc|org)$/i, 'text'], [/\.(js|mjs|ts|tsx|jsx|py|rb|go|rs|swift|sh|c|h|m|cpp|java|kt|cs|css|scss|html?|xml|ya?ml|toml|ini|sql|php|lua)$/i, 'code'],
  [/\.pdf$/i, 'pdf']];
const arcIcon = (name) => (ARC_ICONS.find(([re]) => re.test(name)) || [null, 'other'])[1];

/** The rows of the archive on screen, top to bottom, as drawn. */
const arcRows = () => [...document.querySelectorAll('#doc .viewer-archive tbody tr')];

/** Every file of the archive last listed, in the listing's order whatever is folded: ↑ and ↓ over a file move through these. */
let arcFiles = [];
function arcFileOrder(tree) {
  const out = [], stack = [...archiveKids(tree.top)].reverse();
  while (stack.length) {
    const k = stack.pop();
    if (!k.dir && typeof k.entry === 'string') out.push({ key: k.path, entry: k.entry });
    if (k.dir) stack.push(...[...archiveKids(k)].reverse());
  }
  return out;
}

function openEntry(entry, key) {
  if (!current.path || typeof entry !== 'string') return;
  if (current.view === 'archive') arcScroll = window.scrollY;
  arcSel = key;
  arcSelPath = current.path;
  arcFocus = true;
  document.querySelectorAll('#doc .arc-sel').forEach((r) => r.classList.remove('arc-sel'));
  post({ type: 'archiveEntry', path: current.path, entry });
}

function archiveBack() {
  if (!current.entry) return;
  arcFocus = true;
  post({ type: 'archiveBack', path: current.path });
}

/** The list keys over the archive: in its listing ↑ ↓ Home End move the selection, → and ← open and fold a folder (← from a
 *  file goes to its folder), ↵ opens the file or folds the folder; over one of its files ↑ and ↓ show the file before or after it
 *  and ← or ↵ go back to the listing. False when the key is not the archive's. */
function arcKey(key) {
  if (!arcFocus || editing || !pop.hidden) return false;
  if (current.entry) {
    const i = arcFiles.findIndex((f) => f.key === arcSel);
    const to = { up: i - 1, down: i + 1, home: 0, end: arcFiles.length - 1 }[key];
    if (to !== undefined) {
      const f = arcFiles[Math.max(0, Math.min(arcFiles.length - 1, to))];
      if (f && f.key !== arcSel) openEntry(f.entry, f.key);
      return true;
    }
    if (key === 'left' || key === 'back' || key === 'return') { archiveBack(); return true; }
    return false;
  }
  if (current.view !== 'archive' || !Array.isArray(current.entries)) return false;
  const rows = arcRows();
  if (!rows.length) return false;
  let i = rows.findIndex((r) => r.dataset.key === arcSel);
  const row = rows[i];
  const select = (r) => {
    if (!r) return;
    arcSel = r.dataset.key;
    arcSelPath = current.path;
    rows.forEach((x) => x.classList.toggle('arc-sel', x === r));
    r.scrollIntoView({ block: 'nearest' });
  };
  const dir = row && row.querySelector('.arc-dir');
  const toggle = (open) => {
    if (!dir || archiveOpen.has(dir.dataset.path) === open) return false;
    viewerAction(dir, null);
    return true;
  };
  switch (key) {
    case 'down': select(rows[i < 0 ? 0 : Math.min(rows.length - 1, i + 1)]); return true;
    case 'up': select(rows[i < 0 ? rows.length - 1 : Math.max(0, i - 1)]); return true;
    case 'home': select(rows[0]); return true;
    case 'end': select(rows[rows.length - 1]); return true;
    case 'right': if (!toggle(true) && dir) select(rows[i + 1]); return true;
    case 'left': {
      if (toggle(false)) return true;
      const up = arcSel && arcSel.includes('/') ? arcSel.slice(0, arcSel.lastIndexOf('/')) : null;
      if (up) select(rows.find((r) => r.dataset.key === up));
      return true;
    }
    case 'return': {
      if (!row) return true;
      const f = row.querySelector('.arc-entry');
      if (f) openEntry(f.dataset.entry, row.dataset.key);
      else toggle(!archiveOpen.has(dir.dataset.path));
      return true;
    }
    default: return false;
  }
}

/** A click in the listing asks the writer's key panel for a list session that the archive's rows take. */
function beginArcKeys(e, r) {
  arcFocus = true;
  if (filterSession && filterSession.arc) return;
  if (filterSession && !filterSession.list) return;
  if (editing || updateBusy) return;
  endFilter();
  filterSession = { seq: ++filterSeq, list: true, arc: true };
  post({ type: 'filterBegin', list: true, seq: filterSession.seq, clickX: e.clientX - r.left, clickY: e.clientY - r.top, width: r.width, height: r.height });
}

function archiveView(p) {
  const box = el('div', 'viewer viewer-archive');
  setKind(p, [fmtSize(p.size)]);
  box.append(viewHead(p));
  if (!Array.isArray(p.entries)) {
    const wait = el('div', 'viewer-loading');
    wait.setAttribute('role', 'status');
    const spin = el('span', 'spinner');
    spin.setAttribute('aria-hidden', 'true');
    wait.append(spin, el('div', 'loading-text', 'Reading contents…'));
    box.append(wait);
    return box;
  }
  const tree = archiveTree(p.entries);
  arcFiles = arcFileOrder(tree);
  // Folders kept open from an earlier listing of this archive count only while one of them is still in it.
  const dirs = new Set(archiveNodes(tree.top).filter((k) => k.dir).map((k) => k.path));
  if (archiveOpen && archiveOpen.size && ![...archiveOpen].some((d) => dirs.has(d))) archiveOpen = null;
  if (!archiveOpen) { archiveOpen = archiveInitialOpen(tree, p.entries.length); archiveOpenPath = p.path; }
  // A listing cut short counts only what it holds: "5,000+ files", "at least 20 KB".
  const more = p.truncated === true ? '+' : '';
  const plural = (n, one, many) => `${n.toLocaleString()}${more} ${n === 1 && !more ? one : many}`;
  const summary = [plural(tree.files, 'file', 'files'), tree.folders ? plural(tree.folders, 'folder', 'folders') : ''].filter(Boolean).join(', ');
  box.append(el('div', 'viewer-note archive-summary', [summary, tree.total ? `${more ? 'at least ' : ''}${fmtSize(tree.total)} uncompressed` : ''].filter(Boolean).join(' · ')));
  if (p.truncated === true) {
    const all = typeof p.total === 'number' && p.total > p.entries.length ? p.total : null;
    box.append(note(all ? `Showing the first ${p.entries.length.toLocaleString()} of ${all.toLocaleString()} entries.` : `Showing the first ${p.entries.length.toLocaleString()} entries.`));
  }
  if (!tree.top.kids.size) { box.append(note('This archive is empty.')); return box; }
  const table = el('table', 'archive');
  const hr = table.appendChild(el('thead')).appendChild(el('tr'));
  for (const [col, label] of [['name', 'Name'], ['size', 'Size'], ['modified', 'Modified']]) {
    const th = hr.appendChild(el('th'));
    const b = el('button', 'arc-sort', label);
    b.type = 'button';
    b.dataset.action = 'arcSort';
    b.dataset.col = col;
    b.title = `Sort by ${label.toLowerCase()}`;
    const on = arcSort.col === col;
    th.setAttribute('aria-sort', on ? (arcSort.dir > 0 ? 'ascending' : 'descending') : 'none');
    b.append(el('span', 'arc-arrow', on ? (arcSort.dir > 0 ? '▲' : '▼') : ''));
    th.append(b);
  }
  const tb = table.appendChild(el('tbody'));
  const stack = [];
  const push = (n, depth) => { const kids = archiveKids(n); for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], depth]); };
  push(tree.top, 0);
  while (stack.length) {
    const [k, depth] = stack.pop();
    const tr = tb.appendChild(el('tr', k.dir ? 'arc-folder' : 'arc-file'));
    tr.dataset.key = k.path;
    if (arcSel === k.path && arcSelPath === p.path) tr.classList.add('arc-sel');
    const td = tr.appendChild(el('td', 'arc-name'));
    td.style.paddingLeft = `${8 + depth * 16}px`;
    const open = k.dir && archiveOpen.has(k.path);
    if (k.dir) {
      const b = el('button', 'arc-dir');
      b.type = 'button';
      b.dataset.action = 'archiveDir';
      b.dataset.path = k.path;
      b.setAttribute('aria-expanded', String(open));
      b.append(el('span', 'arc-chevron', open ? '▾' : '▸'), icon('folder'), el('span', 'arc-label', plainName(k.name)));
      td.append(b);
    } else if (typeof k.entry === 'string') {
      // A file opens in place, read by the extension from the archive; nothing is extracted.
      if (k.link) { tr.classList.add('arc-nopreview'); tr.title = 'A link to another file'; }
      else if (ARC_NO_PREVIEW.test(k.name)) { tr.classList.add('arc-nopreview'); tr.title = 'Can’t be shown from inside the archive'; }
      const b = el('button', 'arc-entry');
      b.type = 'button';
      b.dataset.action = 'archiveEntry';
      b.dataset.entry = k.entry;
      b.append(el('span', 'arc-chevron', ''), icon(arcIcon(k.name)), el('span', 'arc-label', plainName(k.name)));
      td.append(b);
    } else {
      td.append(el('span', 'arc-chevron', ''), icon('other'), el('span', 'arc-label', plainName(k.name)));
    }
    tr.appendChild(el('td', k.dir ? 'arc-size arc-sum' : 'arc-size', k.dir ? (k.sum ? fmtSize(k.sum) : '') : fmtSize(k.size)));
    tr.appendChild(el('td', 'arc-date', fileDate(k.modified)));
    if (open) push(k, depth + 1);
  }
  box.append(table);
  return box;
}

/** Views the extension draws natively over `.pdf-area`: a PDF (PDFKit), an HTML file (its own web view), video and audio (AVKit),
 *  RTF (AppKit's text view), the files Apple's Quick Look previews (Office, iWork, fonts, 3D), and images ImageIO decodes (bitmap). */
const NATIVE_VIEWS = new Set(['pdf', 'html', 'video', 'audio', 'rtf', 'quicklook', 'bitmap']);

/** The PDF itself is drawn by a native PDFView the extension lays over `.pdf-area`; the page only reserves the space and
 *  reports where it is (syncPdf), so WebKit's PDF plugin, and its unlabelled buttons, never load. */
function pdfView(p) {
  const box = el('div', `viewer viewer-pdf${p.view === 'audio' ? ' viewer-audio' : ''}${p.view === 'bitmap' ? ' viewer-image' : ''}`);
  // The extension's image view reports its zoom (sb.imageZoom) into the toolbar, as the page's own image viewer does.
  const dims = p.view === 'bitmap' && Number.isInteger(p.width) && Number.isInteger(p.height) ? `${p.width} × ${p.height}` : '';
  setKind(p, [dims, fmtSize(p.size)], p.view === 'bitmap');
  // A video's or audio file's length and size arrive after it is drawn, into room kept for them.
  if (['video', 'audio'].includes(p.view)) $('kind').append(el('span', 'kind-media', typeof p.media === 'string' ? p.media : ''));
  if (p.view === 'pdf' && Number.isInteger(p.pages) && p.pages > 0) {
    const b = el('button', 'pdf-page', `${(+p.page || 1).toLocaleString()} / ${p.pages.toLocaleString()}`);
    b.type = 'button';
    pageCounterWidth(b, p.pages);
    b.title = 'Go to page';
    $('kind').append(b);
  }
  box.append(viewHead(p));
  if (p.view === 'html' && p.scriptsAsk === true) box.append(scriptsBar());
  const area = el('div', 'pdf-area');
  area.setAttribute('role', 'document');
  area.setAttribute('aria-label', plainName(p.name));
  box.append(area);
  pdfObserver.disconnect();
  pdfObserver.observe(area);
  // Shown over a narrow page, the sidebar animates its width without moving the area.
  pdfObserver.observe($('sidebar'));
  return box;
}

// An HTML file made on this Mac, shown without its scripts while the setting asks. The bar is the page's own, above the area the
// file's view is laid over, so nothing in the file can draw over it or press it; its buttons are made here and remembered, as
// the load button is, and take only a real click that went down on them.
const scriptButtons = new WeakSet();
function scriptsBar() {
  const bar = el('div', 'scripts-ask');
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Scripts in this page');
  bar.append(el('span', 'scripts-ask-text', 'This page has scripts. Run them?'));
  for (const [label, run, title] of [
    ['Run for files made on this Mac', true, 'Runs the scripts of every HTML file made on this Mac, this one now. Scripts can reach the network. Change this in Settings, Advanced.'],
    ['Never', false, 'Shows HTML files without scripts and without loading from the web. Change this in Settings, Advanced.']]) {
    const b = el('button', 'scripts-ask-btn', label);
    b.type = 'button';
    b.title = title;
    scriptButtons.add(b);
    b.addEventListener('pointerdown', (e) => { armed = e.isTrusted ? b : null; });
    b.addEventListener('click', (e) => answerScripts(e, run));
    bar.append(b);
  }
  return bar;
}

function answerScripts(e, run) {
  e.preventDefault();
  e.stopPropagation();
  const b = e.currentTarget, pressed = armed === b, bar = b.closest('.scripts-ask');
  armed = null;
  if (!e.isTrusted || !pressed || !scriptButtons.has(b) || !bar || !current.path || current.view !== 'html') return;
  bar.hidden = true;
  post({ type: 'answerScripts', path: current.path, run });
}

// Where the native PDF view goes, in CSS pixels of the viewport, posted whenever it moves or changes size (the sidebar's
// animation, a drag of its edge, the panel resizing, the popover opening) and once with `hide` when no PDF is on screen.
let pdfPosted = '';
let pdfQueued = false;
function pdfRect() {
  const area = document.querySelector('#doc .pdf-area');
  if (!area || !NATIVE_VIEWS.has(current.view)) return { path: current.path, hide: true };
  const r = area.getBoundingClientRect();
  // The sidebar shown over the page in a narrow panel, and the Aa popover, sit above the page; the native view must not.
  let left = r.left;
  const side = $('sidebar');
  if (root.classList.contains('sb-peek') && !side.hidden) left = Math.max(left, side.getBoundingClientRect().right);
  const bottom = Math.min(r.bottom, window.innerHeight);
  const c = themeColors();
  const bg = mixc(c.bg, c.fg, 0.06).map(Math.round);
  return { path: current.path, x: Math.round(left), y: Math.round(r.top), w: Math.max(0, Math.round(r.right - left)), h: Math.max(0, Math.round(bottom - r.top)),
    hide: !pop.hidden, bg, dark: (0.2126 * c.bg[0] + 0.7152 * c.bg[1] + 0.0722 * c.bg[2]) / 255 < 0.45, radius: appChrome() || current.view === 'audio' ? 8 : 0 };
}
const pdfObserver = new ResizeObserver(() => syncPdf());
window.addEventListener('resize', () => syncPdf());
window.addEventListener('scroll', () => syncPdf(), { passive: true });
function syncPdf() {
  if (pdfQueued) return;
  pdfQueued = true;
  requestAnimationFrame(() => {
    pdfQueued = false;
    const r = pdfRect();
    const key = JSON.stringify(r);
    if (key === pdfPosted) return;
    // Nothing to take down when no PDF was ever up.
    if (r.hide && !pdfPosted) return;
    pdfPosted = r.hide && !('x' in r) ? '' : key;
    post({ type: 'pdfRect', ...r });
  });
}

function viewNode(p) {
  if (isMarkdown(p)) {
    const box = el('div', 'viewer viewer-code viewer-source');
    setKind(p, [fmtSize(textBytes(p.text))]);
    box.append(codeBlock(p.text, 'markdown', p.editable === true, { wrap: wrapOn(p) }));
    return box;
  }
  switch (p.view) {
    case 'image': if (typeof p.src === 'string') return imageView(p); break;
    case 'pdf': case 'html': case 'video': case 'audio': case 'rtf': case 'quicklook': case 'bitmap': return pdfView(p);
    case 'loading': return loadingView(p);
    case 'overview': return overviewView(p);
    case 'json': if (typeof p.text === 'string') return jsonView(p); break;
    case 'csv': if (typeof p.text === 'string') return csvView(p); break;
    case 'archive': return archiveView(p);
    case 'code': case 'text':
      if (typeof p.text === 'string') {
        const box = el('div', 'viewer viewer-code');
        setKind(p, [fmtSize(p.size)]);
        box.append(viewHead(p));
        const t = truncNote(p);
        if (t) box.append(t);
        if (p.view === 'code' && p.lang && p.text.length > HIGHLIGHT_MAX) box.append(note('Highlighting is off for files over 512 KB.'));
        const kind = rawKind(p), pretty = kind && !rawOn(p) ? prettyText(p, kind) : null;
        if (kind && !rawOn(p) && pretty === null) box.append(note(kind === 'xml' ? 'Not well-formed XML: shown as is.' : 'Shown as is.'));
        box.append(codeBlock(pretty ?? p.text, p.view === 'code' ? p.lang : null, pretty === null && p.editable === true, { wrap: wrapOn(p), log: isLog(p) }));
        const more = truncTail(p);
        if (more) box.append(more);
        return box;
      }
      break;
    default: break;
  }
  return infoCard(p, typeof p.note === 'string' ? p.note : undefined);
}

// ---------- the folder overview: what a folder holds, when it has no Markdown to open (text nodes only) ----------

const OVERVIEW_KINDS = [['markdown', 'Markdown file', 'Markdown files', 'markdown'], ['image', 'image', 'images', 'image'], ['pdf', 'PDF', 'PDFs', 'pdf'],
  ['media', 'video or audio file', 'video and audio files', 'media'],
  ['code', 'code file', 'code files', 'code'], ['data', 'data file', 'data files', 'data'], ['text', 'text file', 'text files', 'text'],
  ['other', 'other item', 'other items', 'other']];

/** A date as Finder's list shows it: "Today at 7:47 PM", "Yesterday at …", "30 Sep at …" this year, else the date alone. */
function fileDate(ms) {
  if (typeof ms !== 'number' || !isFinite(ms)) return '';
  const d = new Date(ms), now = new Date(), day = 864e5;
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= midnight && ms < midnight + day) return `Today at ${time}`;
  if (ms >= midnight - day && ms < midnight) return `Yesterday at ${time}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${time}`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The folder's own files and folders, as the sidebar lists the root: List view. Refilled when that listing changes. */
function ovFiles() {
  const box = el('div', 'ov-list ov-files');
  box.setAttribute('role', 'list');
  ovFill(box);
  return box;
}

function ovFill(box) {
  const d = tree.dirs.get(tree.root);
  if (!d) { box.replaceChildren(el('div', 'ov-note', 'Loading…')); return; }
  const rows = d.entries.map((e) => {
    const a = el('a', `ov-row ov-file${e.dir ? ' ov-dir' : ''}${e.broken ? ' broken' : ''}${e.hidden ? ' hidden-file' : ''}`);
    a.href = '#';
    a.dataset.path = e.path;
    if (e.dir) a.dataset.dir = '1';
    a.title = rowTitle(e);
    a.setAttribute('role', 'listitem');
    a.append(icon(e.dir ? 'folder' : e.icon, 16), el('span', 'ov-row-name', plainName(e.name)), el('span', 'ov-row-size', e.dir ? '' : fmtSize(e.size)),
      el('span', 'ov-row-date', fileDate(e.modified)));
    return a;
  });
  if (d.more) rows.push(el('div', 'ov-note', moreNote(d.more)));
  if (!rows.length) rows.push(el('div', 'ov-note', 'Nothing here yet.'));
  patchList(box, rows);
}

function overviewView(p) {
  const box = el('div', 'viewer overview');
  const counts = p.counts && typeof p.counts === 'object' ? p.counts : {};
  const total = Math.max(0, +p.total || 0), folders = Math.max(0, +p.folders || 0);
  const loading = p.reason === 'loading';
  const head = el('div', 'ov-head');
  const title = el('div', 'ov-title');
  const sub = loading ? 'Reading this folder…'
    : [typeof p.label === 'string' ? p.label : 'Folder', total ? `${total.toLocaleString()}${p.complete === false ? '+' : ''} ${total === 1 ? 'item' : 'items'}` : 'Empty'].join(' · ');
  title.append(el('div', 'ov-name', plainName(p.name || '')), el('div', 'ov-sub', sub));
  head.append(icon('folder', 40), title);
  box.append(head);
  if (loading) {
    const spin = el('span', 'spinner');
    spin.setAttribute('aria-hidden', 'true');
    const wait = el('div', 'viewer-loading ov-loading');
    wait.setAttribute('role', 'status');
    wait.append(spin);
    box.append(wait);
    return box;
  }
  if (total || folders) head.append(viewToggle(p));
  document.documentElement.toggleAttribute('data-grid', gridWanted(p));
  // A folder shown as a list has no grid to go back to.
  if (!gridWanted(p)) gridReturn = gridRestore = null;
  if (gridWanted(p)) { box.append(gridView(p)); return box; }
  const chips = el('div', 'ov-counts');
  const chip = (ic, n, one, many) => {
    const c = el('span', 'ov-chip');
    c.append(icon(ic, 14), el('b', '', n.toLocaleString()), document.createTextNode(' ' + (n === 1 ? one : many)));
    chips.append(c);
  };
  if (folders) chip('folder', folders, 'folder', 'folders');
  for (const [k, one, many, ic] of OVERVIEW_KINDS) { const n = Math.max(0, +counts[k] || 0); if (n) chip(ic, n, one, many); }
  if (chips.childNodes.length) box.append(chips);
  box.append(total ? ovFiles() : el('div', 'ov-empty', 'Nothing here yet.'));
  if (p.complete === false) box.append(note(`A large folder: counted what could be read quickly, ${+p.depth || 3} folders deep.`));
  return box;
}

// ---------- the folder grid: the root's files as thumbnails, for a folder mostly of images and video ----------
// Its files are the sidebar's listing of the root; only the tiles in view (and a margin) are in the page, and only their
// thumbnails are asked for, a few at a time, from the `thumb` host, which serves a file the sidebar listed and nothing else.

const GRID_MIN = 128, GRID_GAP = 12, GRID_LABEL = 21, GRID_OVERSCAN = 2, GRID_LOADS = 8;
// Thumbnail loads dropped since the last window, told to the extension at once: WebKit goes on loading an image no longer shown.
let gridDropped = [];
let gridLoadSeq = 0;
// { box, p, entries, cols, tile, rowH, tiles: Map(path → tile), queue, loading, win, t0, firstRow }
let grid = null;
// The tile the keys are on, by root, for this session.
const gridCursor = new Map();

/** Grid or list: the setting of the folder's kind (a folder mostly of images and video, or any other). */
const viewKey = (p) => (p.media === true ? 'folderViewMedia' : 'folderViewOther');
const gridWanted = (p) => p.view === 'overview' && p.reason !== 'loading' && (p.media === true ? settings.folderViewMedia !== 'list' : settings.folderViewOther === 'grid');
const gridShown = () => !!grid && grid.box.isConnected;

function viewToggle(p) {
  const g = el('div', 'ov-views');
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', 'View');
  for (const [v, label] of [['grid', 'Grid'], ['list', 'List']]) {
    const b = el('button');
    b.type = 'button';
    b.dataset.folderView = v;
    b.title = `View as ${label.toLowerCase()}`;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String((v === 'grid') === gridWanted(p)));
    b.append(icon(v, 14));
    g.append(b);
  }
  return g;
}

function gridView(p) {
  const box = el('div', 'ov-grid');
  box.setAttribute('role', 'grid');
  box.setAttribute('aria-label', plainName(p.name || 'Folder'));
  // Its width, watched on a line of no height: the grid's own height changes with its width, which would call the observer again.
  const probe = el('div', 'gt-probe');
  box.append(probe);
  // The same folder drawn again (it changed on disk) keeps its tiles, and the thumbnails they have or are loading.
  const old = grid && grid.p.root === p.root ? grid : null;
  if (old) gridObserver.unobserve(old.probe); else gridStop();
  grid = { box, probe, p, entries: [], cols: 1, tile: GRID_MIN, rowH: GRID_MIN + GRID_LABEL + GRID_GAP, tiles: old ? old.tiles : new Map(), queue: [],
    loading: old ? old.loading : 0, win: '', t0: old ? old.t0 : performance.now(), firstRow: old ? old.firstRow : false };
  gridEntries();
  gridObserver.observe(probe);
  return box;
}

/** The root's files from the sidebar's listing; the grid waits for it when it is not in yet. */
function gridEntries() {
  const d = tree.dirs.get(grid.p.root);
  grid.entries = d && grid.p.root === tree.root ? d.entries.filter((e) => !e.dir) : [];
  grid.win = '';
  if (!grid.entries.some((e) => e.path === gridCursor.get(tree.root))) gridCursor.delete(tree.root);
}

function gridStop() {
  if (!grid) return;
  gridObserver.unobserve(grid.probe);
  for (const t of grid.tiles.values()) gridUnload(t);
  grid = null;
  gridFlushDropped();
  // A session the grid kept with the sidebar hidden ends with it (syncToggle).
  syncToggle();
}

function gridFlushDropped() {
  while (gridDropped.length) post({ type: 'thumbDrop', urls: gridDropped.splice(0, 512) });
}

function gridLayout() {
  if (!gridShown()) return;
  const w = grid.box.clientWidth;
  if (!w) return;
  const cols = Math.max(1, Math.floor((w + GRID_GAP) / (GRID_MIN + GRID_GAP)));
  const tile = Math.floor((w - (cols - 1) * GRID_GAP) / cols);
  // A new width moves every row: the tile last seen (the selected one when in view) is put back where it was.
  const seen = grid.seen;
  if (cols !== grid.cols || tile !== grid.tile) { grid.cols = cols; grid.tile = tile; grid.rowH = tile + GRID_LABEL + GRID_GAP; grid.win = ''; }
  grid.box.style.height = `${Math.max(0, Math.ceil(grid.entries.length / cols) * grid.rowH - GRID_GAP)}px`;
  if (seen && !gridRestore && window.scrollY > 0) {
    const d = grid.box.getBoundingClientRect().top + Math.floor(seen.i / cols) * grid.rowH - seen.top;
    if (Math.abs(d) >= 1) window.scrollBy({ top: d, behavior: 'instant' });
  }
  // Back from a file opened here: the grid's scroll, which only its height allows, then its tile in view.
  if (gridRestore && gridRestore.root === grid.p.root && grid.entries.length) {
    window.scrollTo(0, gridRestore.y);
    gridRestore = null;
    const path = gridCursor.get(tree.root);
    if (path) gridSelect(path, true);
  }
  gridWindow();
  gridKeysNow();
}

/** Puts the tiles of the rows in view (and a margin) into the grid, drops the rest, and asks for thumbnails, those in view first. */
function gridWindow() {
  if (!gridShown() || !grid.box.clientWidth) return;
  const top = grid.box.getBoundingClientRect().top, rows = Math.ceil(grid.entries.length / grid.cols);
  const first = Math.max(0, Math.floor(-top / grid.rowH)), last = Math.min(rows - 1, Math.floor((window.innerHeight - top) / grid.rowH));
  const sel = grid.tiles.get(gridCursor.get(tree.root)), si = sel ? sel.i : -1;
  const i = si >= first * grid.cols && si < (last + 1) * grid.cols ? si : first * grid.cols;
  grid.seen = { i, top: top + Math.floor(i / grid.cols) * grid.rowH };
  const a = Math.max(0, first - GRID_OVERSCAN) * grid.cols, b = Math.min(grid.entries.length, (Math.max(last, first) + GRID_OVERSCAN + 1) * grid.cols);
  const key = `${a},${b},${grid.tile}`;
  if (key === grid.win) return;
  grid.win = key;
  const want = new Map();
  for (let i = a; i < b; i++) want.set(grid.entries[i].path, grid.entries[i]);
  for (const [path, t] of grid.tiles) {
    const e = want.get(path);
    if (!e || e.size !== t.e.size || e.modified !== t.e.modified) { gridUnload(t); t.a.remove(); grid.tiles.delete(path); }
  }
  const cursorPath = gridCursor.get(tree.root);
  for (let i = a; i < b; i++) {
    const e = grid.entries[i];
    let t = grid.tiles.get(e.path);
    if (!t) { t = gridTile(e); grid.tiles.set(e.path, t); }
    if (t.a.parentNode !== grid.box) grid.box.append(t.a);
    t.i = i;
    Object.assign(t.a.style, { left: `${(i % grid.cols) * (grid.tile + GRID_GAP)}px`, top: `${Math.floor(i / grid.cols) * grid.rowH}px`, width: `${grid.tile}px` });
    t.a.classList.toggle('sel', e.path === cursorPath);
    t.a.setAttribute('aria-selected', String(e.path === cursorPath));
  }
  // In view first, then the margin, each in reading order.
  const inView = (t) => t.i >= first * grid.cols && t.i < (last + 1) * grid.cols;
  grid.queue = [...grid.tiles.values()].filter((t) => t.want && !t.img).sort((x, y) => (inView(y) - inView(x)) || x.i - y.i);
  gridFlushDropped();
  gridPump();
}

function gridTile(e) {
  const a = el('a', 'gt');
  a.href = '#';
  a.dataset.path = e.path;
  a.title = rowTitle(e);
  a.setAttribute('role', 'gridcell');
  const pic = el('span', 'gt-pic');
  pic.append(icon(e.icon, 48));
  a.append(pic, el('span', 'gt-name', plainName(e.name)));
  return { a, pic, e, i: 0, img: null, want: e.thumb === true };
}

function gridPump() {
  const px = Math.max(16, Math.min(1024, Math.round(grid.tile * Math.min(2, window.devicePixelRatio || 1))));
  while (grid.loading < GRID_LOADS && grid.queue.length) {
    const t = grid.queue.shift();
    if (t.img || !t.a.isConnected) continue;
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    t.img = img;
    grid.loading++;
    const done = (ok) => {
      if (t.img !== img) return;
      t.done = true;
      if (ok) {
        img.classList.add('ld');
        t.pic.replaceChildren(img);
      } else {
        t.want = false;
      }
      // A redraw of the same folder hands its tiles, loads and all, to the new grid.
      if (!grid || grid.tiles.get(t.e.path) !== t) return;
      grid.loading--;
      gridFirstRow();
      gridPump();
    };
    img.addEventListener('load', () => done(true), { once: true });
    img.addEventListener('error', () => done(false), { once: true });
    img.src = `spacebar://thumb/${encodeURIComponent(t.e.path)}?s=${px}&v=${t.e.size ?? 0}-${t.e.modified ?? 0}&n=${++gridLoadSeq}`;
  }
}

/** A tile leaving the window drops its thumbnail's load, which the extension then stops making. */
function gridUnload(t) {
  if (!t.img || t.done) return;
  gridDropped.push(t.img.src);
  t.img.removeAttribute('src');
  t.img = null;
  if (grid) grid.loading--;
}

/** Once, how long the first row's thumbnails took from the grid's first draw (the extension logs it). */
function gridFirstRow() {
  if (grid.firstRow) return;
  const row = [...grid.tiles.values()].filter((t) => t.i < grid.cols && t.e.thumb === true);
  if (!row.length || !row.every((t) => t.done)) return;
  grid.firstRow = true;
  post({ type: 'log', msg: `grid first row ${Math.round(performance.now() - grid.t0)}ms (${row.length} thumbnails)` });
}

const gridObserver = new ResizeObserver(() => gridLayout());
// A taller window shows more rows at the same width, which the observer does not see.
window.addEventListener('resize', () => { if (gridShown()) { grid.win = ''; gridWindow(); } });
let gridScrollQueued = false;
window.addEventListener('scroll', () => {
  if (gridScrollQueued || !gridShown()) return;
  gridScrollQueued = true;
  requestAnimationFrame(() => { gridScrollQueued = false; gridWindow(); });
}, { passive: true });

function gridSelect(path, reveal) {
  gridCursor.set(tree.root, path);
  if (gridCursor.size > 64) gridCursor.delete(gridCursor.keys().next().value);
  const i = grid.entries.findIndex((e) => e.path === path);
  if (reveal && i >= 0) {
    const y = grid.box.getBoundingClientRect().top + Math.floor(i / grid.cols) * grid.rowH, bar = docRows()[0];
    if (y < bar) window.scrollBy({ top: y - bar, behavior: 'instant' });
    else if (y + grid.rowH > window.innerHeight) window.scrollBy({ top: y + grid.rowH - window.innerHeight, behavior: 'instant' });
  }
  grid.win = '';
  gridWindow();
}

function gridOpen(path) {
  const e = grid.entries.find((x) => x.path === path);
  if (!e || e.broken) return;
  peek(false);
  gridReturn = { root: tree.root, y: window.scrollY };
  post({ type: 'open', path });
}

// The root whose grid a file was opened from, and its scroll: while a file of that root is on screen, Back, ← and ⌫ return to
// the grid, scrolled where it was (gridRestore, until the grid is laid out).
let gridReturn = null, gridRestore = null;
const fromGrid = (p) => !!gridReturn && gridReturn.root === tree.root && !!p && typeof p.path === 'string' && !p.entry
  && p.view !== 'overview' && p.view !== 'loading' && inTree(p.path) && parentOf(p.path) === tree.root;

/** Back to the grid from a file opened in it, with that file's tile selected. */
function gridBack() {
  if (!fromGrid(current) || editing) return false;
  gridCursor.set(tree.root, current.path);
  gridRestore = { root: tree.root, y: gridReturn.y || 0 };
  peek(false);
  post({ type: 'overview' });
  return true;
}

/** ← when nothing else took it, and ⌫: back to the grid. */
const gridBackKey = (key) => (key === 'ArrowLeft' || key === 'Backspace') && gridBack();

/** The arrows move through the tiles in two dimensions, Home and End to the first and last, Return opens. */
function gridKey(key) {
  if (!gridShown() || editing || !pop.hidden || !sidePop.hidden || findOpen() || !grid.entries.length) return false;
  const n = grid.entries.length, cols = grid.cols;
  const i = grid.entries.findIndex((e) => e.path === gridCursor.get(tree.root));
  let j;
  switch (key) {
    case 'ArrowRight': j = i < 0 ? 0 : Math.min(n - 1, i + 1); break;
    case 'ArrowLeft': j = i < 0 ? 0 : Math.max(0, i - 1); break;
    case 'ArrowDown': j = i < 0 ? 0 : i + cols < n ? i + cols : Math.floor(i / cols) < Math.floor((n - 1) / cols) ? n - 1 : i; break;
    case 'ArrowUp': j = i < 0 ? 0 : i - cols >= 0 ? i - cols : i; break;
    case 'Home': j = 0; break;
    case 'End': j = n - 1; break;
    case 'Enter':
      if (i < 0) { gridSelect(grid.entries[0].path, true); return true; }
      gridOpen(grid.entries[i].path);
      return true;
    default: return false;
  }
  gridSelect(grid.entries[j].path, true);
  return true;
}

/** Whether the list keys drive the grid: it is on screen, and the session holding them was not begun in the sidebar. */
const gridTakesKeys = () => gridShown() && (!filterSession || filterSession.auto === true || filterSession.grid === true);

/** The toolbar's Open button: the editor for Markdown, else what the viewer offers (Open with, or Reveal in Finder). Its label
 *  is one short word whatever the app, so the toolbar keeps its place from file to file; the tooltip names the app. */
function syncOpen(p) {
  const b = $('edit');
  const doc = isMarkdown(p);
  b.hidden = !!p.entry || (!doc && (p.view === 'overview' || p.view === 'loading' || !p.path));
  b.dataset.kind = doc ? 'doc' : 'file';
  b.dataset.action = p.missing === true ? 'revealFolder' : doc ? 'edit' : p.canOpen === true ? 'openFile' : 'reveal';
  b.textContent = b.dataset.action === 'reveal' ? 'Reveal' : b.dataset.action === 'revealFolder' ? 'Show Folder' : 'Open';
  b.title = openTitle(p, b.dataset.action);
  $('open-with').hidden = b.hidden || b.dataset.action === 'reveal' || b.dataset.action === 'revealFolder';
  if ($('open-with').hidden || owPop.dataset.path !== p.path) showOpenWith(false);
}

/** The file on screen, by path, when it was moved or deleted while shown. */
let goneP = '';
function syncGone() {
  const on = !!goneP && goneP === current.path;
  root.toggleAttribute('data-gone', on);
  $('edit').disabled = on;
  $('open-with').disabled = on;
  if (!on) return;
  if (editing) stopEditing();
  showOpenWith(false);
}

/** ⌘O opens the file only in the Space helper's panel; Quick Look never passes it on. */
function openTitle(p, action) {
  if (action === 'reveal') return 'Reveal in Finder';
  if (action === 'revealFolder') return 'Show the folder it was in';
  const key = window.__sbHost === 'panel' ? ' (⌘O)' : '';
  if (action === 'edit') return `${p.app ? openLabel(p) : 'Open in your editor'}${key}`;
  return `${p.app ? openLabel(p) : p.editor === true ? 'Open in your editor' : 'Open in its default app'}${key}`;
}

// ---------- the sidebar: the previewed folder as a tree, for a file and a folder alike (outside #doc, text only) ----------

const root = document.documentElement;
const narrow = matchMedia('(max-width: 639px)');
const tiny = matchMedia('(max-width: 479px)');
/** The toolbar row and outlined page are on: not Minimal chrome, and the panel is not too narrow for them. */
const appChrome = () => root.dataset.chrome !== 'minimal' && !tiny.matches;
// The tree of the root on screen: each listed folder by path. Expanded folders are remembered per root for this session
// (the page lives as long as the extension process), never saved.
let tree = { root: '', name: '', session: 0, dirs: new Map(), selection: null, selOpened: null };
const expandedByRoot = new Map();
const requested = new Set();
// Folders listed only for the filter to look into (unwatched): opening one asks for it again, to be watched.
const peeked = new Set();
let sideDrawn = '';
let treeVersion = 0;
// The filter's text, lower-cased, and the row the arrow keys move from (a file or a folder, by path).
let sideQuery = '';
let cursor = '';
// The filter's mode, Names or Contents, for as long as the page lives (never saved).
let sideMode = 'names';
// The search on screen: its sequence number and query, the files found so far ({ path, name, icon, count, line, snippet }),
// how far it got, and whether it is done (with why it stopped short, if it did). `listQ` is the query `list` was found for, and
// `version` redraws the list.
let hits = { seq: 0, q: '', listQ: '', list: [], searched: 0, total: 0, done: true, stopped: '', listedOnly: false, fresh: false, version: 0 };
let searchSeq = 0;
// The Names filter's search of the whole tree (ContentSearch.runNames): every file and folder under the root whose name matches,
// listed or not, merged into the filtered tree. `list` holds { path, name, dir, icon }.
let names = { seq: 0, q: '', list: [], done: true, listedOnly: false, stopped: '', version: 0 };
// A search result being opened: once it renders, find in the file runs for the same query.
let findOnOpen = null;
const SEARCH_MIN = 2, SEARCH_MAX_BYTES = 256;

const showingHits = () => sideMode === 'contents' && hits.q.length >= SEARCH_MIN && !!sideQuery;
/** The list shows the filter's matches rather than the tree. */
const filtered = () => (sideMode === 'names' ? !!sideQuery : showingHits());

// The filter field holding the writer's key panel ({ seq }), and the last sequence number used.
let filterSession = null;
let filterSeq = 0;
// Files the keys opened, by path, with when: their renders, and any render while one is pending, leave the cursor where the
// keys put it since.
const keyed = new Map();
// Anything else that shows another file (a click, a link, the overview) takes the cursor back to it when it renders.
let keyOpening = false;
postHook = (m) => { if (!keyOpening && ['open', 'overview', 'link'].includes(m.type)) keyed.clear(); };

function expanded() {
  if (!tree.root) return new Set();
  let s = expandedByRoot.get(tree.root);
  if (!s) {
    s = new Set();
    expandedByRoot.set(tree.root, s);
    if (expandedByRoot.size > 64) expandedByRoot.delete(expandedByRoot.keys().next().value);
  }
  return s;
}

function resetTree(rootPath, name) {
  tree = { root: rootPath, name: name || rootPath.split('/').pop() || rootPath, session: 0, dirs: new Map(), selection: null, selOpened: null };
  requested.clear();
  peeked.clear();
  treeVersion++;
  $('side-list').scrollTop = 0;
  sideOwed = '';
  if (filterSession && !filterSession.find) endFilter();
  sideQuery = '';
  $('side-q').value = '';
  if (hits.q) searchContents('');
  names = { ...names, q: '', list: [], done: true, version: names.version + 1 };
  gridReturn = gridRestore = null;
  findOnOpen = null;
}

const inTree = (p) => typeof p === 'string' && p.startsWith(tree.root === '/' ? '/' : tree.root + '/');
const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';

function setFolder(f) {
  if (!f || typeof f.root !== 'string' || !f.root || typeof f.dir !== 'string') return;
  if (f.root !== tree.root) resetTree(f.root, f.rootName);
  if (f.dir !== tree.root && !inTree(f.dir)) return;
  // A new preview of the same root: what the page holds is kept on screen but asked for again, so the new preview watches it.
  if (f.session !== tree.session) {
    tree.session = f.session;
    requested.clear();
    for (const d of tree.dirs.values()) d.stale = true;
  }
  const entries = Array.isArray(f.entries) ? f.entries.filter((e) => e && typeof e.name === 'string' && typeof e.path === 'string' && parentOf(e.path) === f.dir) : [];
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  tree.dirs.set(f.dir, { entries: entries.map((e) => ({ name: e.name, path: e.path, dir: e.dir === true, icon: typeof e.icon === 'string' ? e.icon : 'other',
    size: num(e.size), modified: num(e.modified), broken: e.broken === true, thumb: e.thumb === true, hidden: e.hidden === true,
    target: e.broken === true && typeof e.target === 'string' ? e.target.slice(0, 1024) : undefined })),
    more: Math.max(0, +f.more || 0), stale: false });
  requested.delete(f.dir);
  if (f.dir === tree.root) {
    // A multiple selection: how many items, how many are too far away to list, and the folders that lead to the rest.
    const s = f.selection && typeof f.selection === 'object' && Number.isInteger(f.selection.count) ? f.selection : null;
    tree.selection = s ? { count: s.count, outside: Math.max(0, +s.outside || 0) } : null;
    if (s && Array.isArray(s.expand) && tree.selOpened !== f.session) {
      tree.selOpened = f.session;
      const x = expanded();
      for (const d of s.expand) if (inTree(d)) x.add(d);
    }
  }
  treeVersion++;
  requestFolders();
  renderSidebar();
  if (gridShown() && f.dir === grid.p.root) { gridEntries(); gridLayout(); gridKeysNow(); }
  const files = f.dir === tree.root && document.querySelector('#doc .ov-files');
  if (files) ovFill(files);
  autoListKeys();
}

/** Asks for every expanded folder whose parent is listed and names it, so each request is for a folder Swift has seen. */
function requestFolders() {
  for (const p of expanded()) {
    const d = tree.dirs.get(p);
    if ((d && !d.stale && !peeked.has(p)) || requested.has(p) || !inTree(p)) continue;
    const parent = tree.dirs.get(parentOf(p));
    if (!parent || parent.stale || !parent.entries.some((e) => e.dir && e.path === p)) continue;
    requested.add(p);
    peeked.delete(p);
    post({ type: 'list', path: p });
  }
}

function toggleFolder(p) {
  sideOwed = '';
  const s = expanded();
  if (s.has(p)) { s.delete(p); post({ type: 'unlist', path: p }); } else s.add(p);
  treeVersion++;
  requestFolders();
  renderSidebar();
}

/** A render names its root; the tree stays when the root is the same, and the current file's folders open. */
function showFolder(p) {
  const r = typeof p.root === 'string' && p.root ? p.root : typeof p.dir === 'string' ? p.dir : '';
  if (!r) { if (tree.root) resetTree('', ''); tree.root = ''; }
  else if (r !== tree.root) resetTree(r, p.rootName || p.dirName);
  if (tree.root && inTree(p.path)) {
    const s = expanded();
    for (let d = parentOf(p.path); d !== tree.root && inTree(d); d = parentOf(d)) s.add(d);
    requestFolders();
  }
  renderSidebar();
  autoListKeys();
}

/** A row's tooltip: its name, then its size and when it was modified. */
function rowTitle(e) {
  if (e.broken) return `${plainName(e.name)}\nBroken link${typeof e.target === 'string' ? ` → ${plainName(e.target)}` : ''}`;
  const facts = [e.dir ? '' : fmtSize(e.size), e.modified !== null && e.modified !== undefined ? `Modified ${fmtDate(e.modified)}` : ''].filter(Boolean);
  return [plainName(e.name), facts.join(' · ')].filter(Boolean).join('\n');
}

/** A name cut in the middle when it does not fit, as Finder does: its end (the last characters before the extension, and the
 *  extension) always shows, since that is what tells near-identical names apart. Text only; no measuring. */
function nameNode(name) {
  const n = el('span', 'nm'), chars = [...plainName(name)];
  const dot = chars.lastIndexOf('.');
  const ext = dot > 0 && chars.length - dot <= 12 ? chars.length - dot : 0;
  const keep = Math.min(chars.length, ext + 7);
  if (chars.length <= keep + 4) { n.append(el('span', 'nm-h', chars.join(''))); return n; }
  n.append(el('span', 'nm-h', chars.slice(0, chars.length - keep).join('')), el('span', 'nm-t', chars.slice(chars.length - keep).join('')));
  return n;
}

function treeRow(r) {
  const { e, depth, open } = r;
  const a = el('a', `row ${e.dir ? 'folder' : 'file'}`);
  a.href = '#';
  a.title = rowTitle(e);
  a.dataset.path = e.path;
  a.style.setProperty('--depth', depth);
  a.setAttribute('role', 'treeitem');
  a.setAttribute('aria-level', depth + 1);
  a.setAttribute('aria-setsize', r.size);
  a.setAttribute('aria-posinset', r.pos);
  const tw = el('span', 'twisty');
  if (e.dir) {
    a.dataset.dir = '1';
    a.setAttribute('aria-expanded', String(open));
    if (open) a.classList.add('open');
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', 'M3.5 2 7 5 3.5 8z');
    svg.appendChild(path);
    tw.appendChild(svg);
  }
  a.append(tw, icon(e.dir ? 'folder' : e.icon), nameNode(e.name));
  if (e.broken) { a.classList.add('broken'); a.setAttribute('aria-disabled', 'true'); }
  if (e.hidden) a.classList.add('hidden-file');
  if (!e.dir && e.path === current.path) { a.classList.add('active'); a.setAttribute('aria-current', 'page'); }
  return a;
}

// The tree as rows ({ e, depth, open, pos, size } or a { note }), every one of them; only those in view (and a margin) are in
// the DOM, between two spacers, once there are more than SIDE_VIRTUAL. Every row is SIDE_ROW_H tall, or SIDE_HIT_H while the
// list shows a Contents search's results (style.css).
let sideRows = [];
let sideWin = '';
// The query of the Contents results last drawn: new results start at the top of the list.
let sideHitsQ = '';
// The row height of the rows drawn, and a row still to be scrolled into view once it is listed (the file a render opened, or a
// folder revealFolder showed); a click, a key or the wheel on the list cancels it.
let sideWinH = 0;
let sideOwed = '';
// The file a click on its row opened: the row is in view, so its render owes no reveal (a wheel since then must not be undone).
let sideClicked = '';
// Set while revealFolder places the list itself: clearing the filter for it owes the file on screen no reveal.
let sideHold = false;
const SIDE_ROW_H = 24, SIDE_HIT_H = 40, SIDE_VIRTUAL = 300, SIDE_OVERSCAN = 30;
const sideRowH = () => (showingHits() ? SIDE_HIT_H : SIDE_ROW_H);

function sideNode(r) {
  if (r.hit) return hitRow(r);
  if (r.e) return treeRow(r);
  const n = el('div', 'row-note', r.note);
  n.title = r.note;
  n.style.setProperty('--depth', r.depth);
  return n;
}

function sidePad(h) {
  const d = el('div', 'side-pad');
  d.setAttribute('aria-hidden', 'true');
  d.style.height = h + 'px';
  return d;
}

/** Puts the rows in view into the list; with `force`, even when the same rows are already there. */
function drawSideWindow(force) {
  const list = $('side-list'), n = sideRows.length, rh = sideRowH();
  let a = 0, b = n;
  if (n > SIDE_VIRTUAL) {
    const h = list.clientHeight || window.innerHeight, top = Math.min(list.scrollTop, Math.max(0, n * rh - h));
    a = Math.max(0, Math.floor(top / rh) - SIDE_OVERSCAN);
    b = Math.min(n, Math.ceil((top + h) / rh) + SIDE_OVERSCAN);
  }
  const key = `${a},${b}`;
  if (!force && key === sideWin) return;
  sideWin = key;
  sideWinH = rh;
  const nodes = [];
  if (a > 0) nodes.push(sidePad(a * rh));
  for (let i = a; i < b; i++) nodes.push(sideNode(sideRows[i]));
  if (b < n) nodes.push(sidePad((n - b) * rh));
  patchList(list, nodes);
  markCursor();
}

/** The row a redraw keeps still on screen, and its distance below the list's top: the cursor's row when any of it is in view,
 *  else the first row in view. */
function sideAnchor() {
  const list = $('side-list'), top = list.getBoundingClientRect().top, bottom = top + list.clientHeight;
  const seen = (a) => { const b = a.getBoundingClientRect(); return b.bottom > top && b.top < bottom; };
  const rows = [...list.querySelectorAll('a.row')];
  const a = rows.find((x) => x.dataset.path === cursor && seen(x)) || rows.find(seen);
  return a ? { path: a.dataset.path, dy: a.getBoundingClientRect().top - top } : null;
}

/** Puts `nodes` in the list, keeping each row already there (by path, or a note by its markup) and only changing what differs:
 *  a row taken out and put back loses its hover until the pointer moves, which showed as a flicker under a still pointer. */
function patchList(list, nodes) {
  const old = new Map();
  for (const c of list.children) if (!old.has(c.dataset.path || c.outerHTML)) old.set(c.dataset.path || c.outerHTML, c);
  const out = nodes.map((n) => {
    const key = n.dataset.path || n.outerHTML, o = old.get(key);
    if (!o || o.tagName !== n.tagName) return n;
    old.delete(key);
    for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name);
    for (const { name, value } of n.attributes) if (o.getAttribute(name) !== value) o.setAttribute(name, value);
    if (o.innerHTML !== n.innerHTML) o.replaceChildren(...n.childNodes);
    return o;
  });
  const keep = new Set(out);
  for (const c of [...list.children]) if (!keep.has(c)) c.remove();
  let at = list.firstChild;
  for (const n of out) { if (n === at) at = at.nextSibling; else list.insertBefore(n, at); }
}
// The pointer moving over the list hands the highlight back to it, as in Finder; a redraw under a still pointer does not.
$('side-list').addEventListener('pointermove', (e) => { if (e.movementX || e.movementY) $('side-list').classList.remove('keyed'); }, { passive: true });
$('side-list').addEventListener('wheel', () => { sideOwed = ''; }, { passive: true });
// A press on the list (its scroll bar too) cancels a reveal still owed, as the wheel does.
$('side-list').addEventListener('pointerdown', () => { sideOwed = ''; }, { passive: true });
let sideScrollQueued = false;
$('side-list').addEventListener('scroll', () => {
  if (sideScrollQueued || sideRows.length <= SIDE_VIRTUAL) return;
  sideScrollQueued = true;
  requestAnimationFrame(() => { sideScrollQueued = false; drawSideWindow(false); });
}, { passive: true });
// A taller list shows more rows, which no scroll asks for.
new ResizeObserver(() => drawSideWindow(false)).observe($('side-list'));

/** The note under a folder past the listing's cap: the rest are reached by the Names filter, which searches past it. */
const moreNote = (n) => `${n.toLocaleString()} more not listed · Filter finds them`;
const SIDE_FOLDER_ASKS = 16;

/** The rows of the Names filter: every listed folder is searched, expanded or not, along with every file and folder the names
 *  search found in the rest of the tree, and a folder stays while anything in it matches. A folder that matches by name shows
 *  what it holds, one level, so it can be looked into while filtered. Sets `notes` for what could not be searched. */
function filteredRows() {
  // What the names search found, by folder, with the folders on the way to each.
  const found = new Map();
  const put = (e) => {
    const dir = parentOf(e.path);
    if (!found.has(dir)) found.set(dir, new Map());
    found.get(dir).set(e.path, e);
  };
  if (names.q && names.q.toLowerCase() === sideQuery) {
    for (const h of names.list) {
      put({ name: h.name, path: h.path, dir: h.dir, icon: h.dir ? 'folder' : h.icon, size: null, modified: null });
      for (let d = parentOf(h.path); d !== tree.root && inTree(d); d = parentOf(d)) put({ name: d.slice(d.lastIndexOf('/') + 1), path: d, dir: true, icon: 'folder', size: null, modified: null });
    }
  }
  // The listing's own order: by name, folders first only where Finder puts them there.
  // With README first one Markdown README heads the files, the first by name, as FolderListing pins it.
  const first = settings.listsFoldersFirst === true;
  const isReadme = (e) => settings.folderReadmeFirst === true && !e.dir && !e.broken && /^readme\.(md|markdown|mdown|mkd|mkdn)$/i.test(e.name);
  const byName = (a, b) => (first && a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true }));
  let pin = null;
  const order = (a, b) => (first && a.dir !== b.dir ? (a.dir ? -1 : 1) : (a === pin) !== (b === pin) ? (a === pin ? -1 : 1) : byName(a, b));
  const entries = (dir) => {
    const d = tree.dirs.get(dir), listed = d ? d.entries : [], extra = found.get(dir);
    if (!extra) return listed;
    const have = new Set(listed.map((e) => e.path));
    const add = [...extra.values()].filter((e) => !have.has(e.path)).sort(byName);
    pin = listed.find(isReadme) || add.find(isReadme) || null;
    add.sort(order);
    if (!add.length) return listed;
    // A search result has no size or date: by another sort, what was found follows what is listed.
    if ((settings.folderSort || 'name') !== 'name') return [...listed, ...add];
    const out = [];
    let i = 0, j = 0;
    while (i < listed.length || j < add.length) out.push(j >= add.length || (i < listed.length && order(listed[i], add[j]) <= 0) ? listed[i++] : add[j++]);
    return out;
  };
  let asks = 0;
  const find = (dir, depth) => {
    const out = [];
    for (const e of entries(dir)) {
      const hit = matches(e.name, sideQuery);
      let kids = e.dir && depth < 64 ? find(e.path, depth + 1) : [];
      if (e.dir && hit && !kids.length && depth < 64) {
        const d = tree.dirs.get(e.path);
        if (d) kids = d.entries.map((k) => ({ e: k, depth: depth + 1, open: false }));
        else if (!requested.has(e.path) && asks++ < SIDE_FOLDER_ASKS) { requested.add(e.path); peeked.add(e.path); post({ type: 'list', path: e.path, peek: true }); }
      }
      if (kids.length || hit) out.push({ e, depth, open: kids.length > 0 }, ...kids);
    }
    return out;
  };
  const rows = find(tree.root, 0);
  // Filtered rows are numbered among the rows shown at their level under the same parent.
  const seen = new Map();
  for (const r of rows) { const k = parentOf(r.e.path); r.pos = (seen.get(k) || 0) + 1; seen.set(k, r.pos); }
  for (const r of rows) r.size = seen.get(parentOf(r.e.path));
  const searching = names.q.toLowerCase() === sideQuery && !names.done;
  if (!rows.length) rows.push({ note: searching ? 'Searching all folders…' : 'No matches', depth: 0 });
  else if (searching) rows.push({ note: 'Searching all folders…', depth: 0 });
  if (!searching && names.q && names.q.toLowerCase() === sideQuery) {
    if (names.stopped === 'results') rows.push({ note: `Showing the first ${names.list.length.toLocaleString()} matches`, depth: 0 });
    else if (names.stopped) rows.push({ note: 'Only part of this folder was searched', depth: 0 });
    else if (names.listedOnly) rows.push({ note: 'Folders over 10,000 items were searched in part', depth: 0 });
  }
  return rows;
}

function renderSidebar() {
  const on = !!tree.root;
  $('sidebar').hidden = !on;
  $('side-toggle').hidden = !on;
  syncToggle();
  syncSideMenu();
  syncSelPos();
  const key = `${treeVersion}\n${current.path}\n${sideQuery}\n${sideMode}\n${hits.version}\n${names.version}`;
  if (!on || key === sideDrawn) return;
  const moved = sideDrawn.split('\n')[1] !== current.path, refiltered = sideDrawn.split('\n')[2] !== sideQuery;
  sideDrawn = key;
  const sel = tree.selection;
  $('side-title').textContent = sel ? `${sel.count.toLocaleString()} Selected` : tree.name;
  $('side-title').title = sel ? tree.root : `${tree.root}\nClick for an overview of this folder`;
  const list = $('side-list');
  const rows = [];
  const exp = expanded();
  const top = tree.dirs.get(tree.root);
  // An empty root has nothing to filter or search.
  const empty = !!top && !top.entries.length && !top.more;
  filterField.disabled = empty && !filterField.value;
  for (const b of $('side-mode').querySelectorAll('button')) b.disabled = filterField.disabled;
  $('side-menu').disabled = empty;
  const walk = (dir, depth) => {
    const d = tree.dirs.get(dir);
    if (!d) {
      rows.push({ note: 'Loading…', depth });
      return;
    }
    if (!d.entries.length && !d.more) { rows.push({ note: depth ? 'Empty' : sel ? 'Nothing selected is here any more' : 'Empty folder', depth }); return; }
    d.entries.forEach((e, i) => {
      const open = e.dir && exp.has(e.path);
      rows.push({ e, depth, open, pos: i + 1, size: d.entries.length });
      if (open && depth < 64) walk(e.path, depth + 1);
    });
    if (d.more && depth) rows.push({ note: moreNote(d.more), depth });
  };
  if (showingHits()) {
    rows.push(...hits.list.map((h, i) => ({ e: { name: h.name, path: h.path, dir: false, icon: h.icon }, hit: h, depth: 0, pos: i + 1, size: hits.list.length })));
  } else if (sideQuery && sideMode === 'names') {
    rows.push(...filteredRows());
  } else {
    walk(tree.root, 0);
    if (sel && sel.outside) rows.push({ note: `${sel.outside.toLocaleString()} more selected ${sel.outside === 1 ? 'item is' : 'items are'} in other folders`, depth: 0 });
  }
  // Rows put in or taken out above it leave the row in view where it was on screen, as in Finder.
  const anchor = !refiltered && sideWinH === sideRowH() ? sideAnchor() : null;
  // The room revealRow added below the last row is for those rows only.
  if (list.style.paddingBottom && rows.length !== sideRows.length) { const keep = list.scrollTop; list.style.paddingBottom = ''; list.scrollTop = keep; }
  sideRows = rows;
  const searching = sideMode === 'contents' && sideQuery.length >= SEARCH_MIN;
  const status = searching ? searchStatus() : '';
  const hint = $('side-hint');
  hint.hidden = !(sideMode === 'contents' && sideQuery && !searching);
  hint.textContent = hint.hidden ? '' : `Type ${SEARCH_MIN}+ characters`;
  const more = $('side-more');
  more.hidden = !status && (!(top && top.more) || !!sideQuery) && !searching;
  more.classList.toggle('reserve', searching);
  more.textContent = status || (top && top.more ? moreNote(top.more) : '');
  more.title = more.textContent;
  for (const [p, t] of keyed) if (performance.now() - t > 2000) keyed.delete(p);
  // While the keys are ahead of the renders they own the cursor and the scrolling: a late render never pulls either back.
  const byKeys = (moved && keyed.delete(current.path)) || keyed.size > 0;
  if (moved && !byKeys) cursor = current.path;
  if (moved) list.classList.remove('clicked');
  // The document on screen is shown once its row is listed: the list scrolls on its own, never the page.
  if (moved) { sideOwed = byKeys || current.path === sideClicked ? '' : current.path; sideClicked = ''; }
  else if (refiltered && !sideHold && !showingHits()) sideOwed = current.path;
  // The list is drawn at its new height first: a scrollTop set while it still holds fewer rows would be clamped.
  drawSideWindow(true);
  const hitsQ = showingHits() ? hits.listQ : '';
  if (hitsQ !== sideHitsQ) {
    sideHitsQ = hitsQ;
    if (hitsQ) { sideOwed = ''; list.scrollTop = 0; drawSideWindow(false); return; }
  }
  const rh = sideRowH();
  const i = anchor ? sideRows.findIndex((r) => r.e && r.e.path === anchor.path) : -1;
  if (i >= 0 && Math.abs(i * rh - anchor.dy - list.scrollTop) >= 1) {
    list.scrollTop = Math.max(0, i * rh - anchor.dy);
    drawSideWindow(false);
  }
  // A row with any of it in view is already shown; one out of view scrolls in at the nearer edge, never to the middle.
  const at = sideOwed ? sideRows.findIndex((r) => r.e && r.e.path === sideOwed && !(r.e.dir && sideOwed === current.path)) : -1;
  if (at < 0) return;
  sideOwed = '';
  if (at * rh + rh <= list.scrollTop || at * rh >= list.scrollTop + list.clientHeight) revealRow(sideRows[at], true);
}

/** "2 of 5" in the toolbar while the sidebar is a multiple selection: where the file on screen is among its files. */
function syncSelPos() {
  const files = [];
  const walk = (dir) => {
    const d = tree.dirs.get(dir);
    for (const e of d ? d.entries : []) { if (e.dir) walk(e.path); else files.push(e.path); }
  };
  if (tree.selection) walk(tree.root);
  const i = files.indexOf(current.path);
  $('selpos').textContent = i >= 0 && files.length > 1 ? `${i + 1} of ${files.length}` : '';
}

/** The file on screen, as a path from the root: the panel's title stays the file Quick Look opened. */
function showCrumbs(p) {
  const c = $('crumbs');
  if (p.entry && typeof p.entry.path === 'string') {
    // archive.zip › folder/file.md: the archive's name goes back to its listing.
    const back = el('button', 'crumb crumb-back', `‹ ${plainName(p.entry.archive || '')}`);
    back.type = 'button';
    back.title = 'Back to the archive';
    c.replaceChildren(back, el('span', 'crumb-sep', '›'), el('span', 'crumb here', plainName(p.entry.path)));
    c.title = `${p.path} › ${p.entry.path}`;
    c.hidden = false;
    return;
  }
  const r = typeof p.root === 'string' ? p.root : '';
  const atRoot = !!r && p.path === r;
  if (!r || typeof p.path !== 'string' || (!atRoot && !p.path.startsWith(r === '/' ? '/' : r + '/'))) { c.hidden = true; c.replaceChildren(); return; }
  const parts = [p.rootName || r.split('/').pop() || r, ...(atRoot ? [] : p.path.slice(r.length + (r === '/' ? 0 : 1)).split('/'))];
  // Every step but the file itself is a button: the root shows the folder's overview, a folder opens and shows in the sidebar.
  let at = r;
  c.replaceChildren(...parts.flatMap((name, i) => {
    if (i) at = at === '/' ? `/${name}` : `${at}/${name}`;
    let s;
    // A selection's root holds more than was selected, so it has no overview to show.
    if (i === parts.length - 1) s = el('span', 'crumb here', plainName(name));
    else if (!i && tree.selection) s = el('span', 'crumb', plainName(name));
    else {
      s = el('button', 'crumb', plainName(name));
      s.type = 'button';
      s.dataset.path = at;
      s.title = `${plainName(name)}\n${i ? 'Show in the sidebar' : 'Show the folder overview'}`;
    }
    return i ? [el('span', 'crumb-sep', '›'), s] : [s];
  }));
  c.title = p.path;
  c.hidden = false;
}

/** A breadcrumb step: the root's overview, or a folder opened and selected in the sidebar (shown if it was hidden). */
function crumbGo(path) {
  if (!tree.root) return;
  if (path === tree.root) { if (!tree.selection) { peek(false); post({ type: 'overview' }); } return; }
  revealFolder(path);
}

/** Opens `path`, a folder of the tree, and the folders above it, and moves the sidebar's cursor to it. */
function revealFolder(path) {
  if (!inTree(path)) return;
  const s = expanded();
  for (let d = path; d !== tree.root && inTree(d); d = parentOf(d)) s.add(d);
  treeVersion++;
  cursor = path;
  sideHold = true;
  try {
    if (sideQuery) { filterField.value = ''; setSideQuery(''); }
    if (narrow.matches) peek(true);
    else if (settings.sidebarCollapsed === true) choose('sidebarCollapsed', false);
    requestFolders();
    renderSidebar();
  } finally { sideHold = false; }
  markCursor();
  sideOwed = path;
  const r = sideRows.find((x) => x.e && x.e.path === path);
  if (r) { sideOwed = ''; revealRow(r, true); }
}

// The breadcrumb in the toolbar row ends where the toolbar's buttons begin.
new ResizeObserver(() => root.style.setProperty('--tb-w', Math.ceil($('toolbar').getBoundingClientRect().width) + 'px')).observe($('toolbar'));

/** Open or collapsed as the setting says; below the narrow width it is always collapsed and the button shows it over the page. */
function sidebarShown() { return narrow.matches ? root.classList.contains('sb-peek') : settings.sidebarCollapsed !== true; }

function syncToggle() {
  const open = sidebarShown(), t = $('side-toggle');
  // The filter must not keep the keyboard for a sidebar that is gone: collapsed, peeked away, or narrowed out of view. The grid
  // and the archive keep a session they hold.
  if (!open && filterSession && !filterSession.find && !filterSession.arc && !(gridTakesKeys() && filterSession.list)) endFilter();
  t.setAttribute('aria-expanded', String(open));
  t.title = open ? 'Hide sidebar' : 'Show sidebar';
}

function peek(open) {
  root.classList.toggle('sb-peek', open);
  syncToggle();
  syncPdf();
}

// A long note's column keeps one width while the sidebar slides, the narrower of where it starts and ends: it is laid out
// again once (at the start, or at the end), not on every frame of the animation, which a note of a few hundred KB cannot keep up with.
const PIN_TEXT = 100000;
let pinTimer = 0;
function unpinColumn() {
  clearTimeout(pinTimer);
  $('doc').style.removeProperty('width');
}
$('sidebar').addEventListener('transitionrun', (e) => {
  const side = $('sidebar'), doc = $('doc');
  if (e.target !== side || e.propertyName !== 'width' || root.dataset.view !== 'markdown' || (current.text || '').length < PIN_TEXT) return;
  const t = side.getAnimations().find((a) => a.transitionProperty === 'width'), kf = t && t.effect.getKeyframes();
  const to = kf && kf.length > 1 ? parseFloat(kf[kf.length - 1].width) : NaN;
  if (!Number.isFinite(to)) return;
  const cs = getComputedStyle(doc), pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const content = cs.boxSizing !== 'border-box';
  const cap = cs.maxWidth === 'none' ? Infinity : parseFloat(cs.maxWidth) + (content ? pad : 0);
  const now = doc.getBoundingClientRect().width;
  const end = Math.min(cap, $('main').getBoundingClientRect().width + side.getBoundingClientRect().width - to);
  doc.style.width = `${Math.min(now, end) - (content ? pad : 0)}px`;
  clearTimeout(pinTimer);
  pinTimer = setTimeout(unpinColumn, 600);
});
for (const type of ['transitionend', 'transitioncancel']) {
  $('sidebar').addEventListener(type, (e) => { if (e.target === $('sidebar') && e.propertyName === 'width') unpinColumn(); });
}

$('side-toggle').addEventListener('click', () => {
  if (narrow.matches) return peek(!root.classList.contains('sb-peek'));
  choose('sidebarCollapsed', settings.sidebarCollapsed !== true);
});
narrow.addEventListener('change', () => peek(false));
// While the sidebar shows over a narrow page, a click anywhere else only closes it.
document.addEventListener('click', (e) => {
  if (!root.classList.contains('sb-peek') || e.target.closest('#sidebar, #side-toggle')) return;
  peek(false);
  e.preventDefault();
  e.stopPropagation();
}, true);

// The resize handle: the width follows the pointer and is saved once, when the drag ends. It never collapses the sidebar.
const SIDE_MIN = 160, SIDE_MAX = 480, SIDE_DEFAULT = 240;
const sideLimit = () => Math.max(SIDE_MIN, Math.min(SIDE_MAX, Math.floor(window.innerWidth * 0.45)));
const clampSide = (w) => Math.round(Math.max(SIDE_MIN, Math.min(sideLimit(), w)));
let resizing = null;
const handle = $('side-resize');
/** The cursor says which ways the edge can still go, as macOS's split views do: only wider at the minimum, only narrower at the maximum. */
function sideEdge(w) {
  handle.dataset.at = w <= SIDE_MIN ? 'min' : w >= sideLimit() ? 'max' : '';
}
handle.addEventListener('pointerenter', () => { if (!resizing) sideEdge(Math.round($('sidebar').getBoundingClientRect().width)); });
handle.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || narrow.matches) return;
  e.preventDefault();
  try { handle.setPointerCapture(e.pointerId); } catch (err) { /* a pointer the page cannot capture still resizes while over the handle */ }
  resizing = { x: e.clientX, w: $('sidebar').getBoundingClientRect().width, now: null };
  sideEdge(Math.round(resizing.w));
  root.classList.add('sb-resizing');
});
handle.addEventListener('pointermove', (e) => {
  if (!resizing) return;
  resizing.now = clampSide(resizing.w + e.clientX - resizing.x);
  sideEdge(resizing.now);
  root.style.setProperty('--side-saved', resizing.now + 'px');
});
function endResize() {
  if (!resizing) return;
  const w = resizing.now;
  resizing = null;
  root.classList.remove('sb-resizing');
  if (w !== null && w !== settings.sidebarWidth) choose('sidebarWidth', w);
  else root.style.setProperty('--side-saved', settings.sidebarWidth + 'px');
}
handle.addEventListener('pointerup', endResize);
handle.addEventListener('pointercancel', endResize);
handle.addEventListener('lostpointercapture', endResize);
// Without the capture a release away from the handle reaches only the page, and nothing else takes the pointer until it ends:
// so does the window losing focus mid-drag, or Esc.
document.addEventListener('pointerup', endResize, true);
window.addEventListener('blur', endResize);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && resizing) { endResize(); e.preventDefault(); } }, true);
handle.addEventListener('dblclick', (e) => { e.preventDefault(); choose('sidebarWidth', SIDE_DEFAULT); });

// ---------- the sidebar's filter and keys ----------

/** Case-insensitive, and fuzzy: the query's characters in order anywhere in the name, so "rdme" finds README.md. */
function matches(name, q) {
  const want = [...q];
  let i = 0;
  for (const c of name.toLowerCase()) if (c === want[i] && ++i === want.length) return true;
  return !want.length;
}

const filterField = $('side-q');
filterField.addEventListener('input', () => setSideQuery(filterField.value));

/** The filter's text changed (typed, sent by the key panel, or cleared): Names filters the listed tree at once and searches
 *  the rest natively; Contents searches the text. */
function setSideQuery(text) {
  sideQuery = text.trim().toLowerCase();
  if (sideMode === 'contents') searchContents(text.trim());
  else searchNames(text.trim());
  renderSidebar();
}

/** Every keystroke starts a new names search, and the native side cancels the one before; matches already found stay on screen
 *  meanwhile, each checked against the new text. */
function searchNames(q) {
  if (q === names.q && names.seq === searchSeq) return;
  if (!q || !tree.root || new TextEncoder().encode(q).length > SEARCH_MAX_BYTES) {
    if (names.q && !names.done) post({ type: 'searchStop' });
    names = { ...names, q: '', list: [], done: true, version: names.version + 1 };
    return;
  }
  searchSeq++;
  names = { ...names, seq: searchSeq, q, done: false, listedOnly: false, stopped: '', version: names.version + 1 };
  post({ type: 'search', q, seq: searchSeq, names: true });
}

// ---------- the filter's Contents mode: the text of the listed files, searched natively (ContentSearch) ----------

/** Every keystroke starts a new search, and the native side cancels the one before. The last results stay on screen until the
 *  new search's first report replaces them. */
function searchContents(q) {
  if (q === hits.q && hits.seq === searchSeq) return;
  if (q.length < SEARCH_MIN || !tree.root || new TextEncoder().encode(q).length > SEARCH_MAX_BYTES) {
    if (hits.q) post({ type: 'searchStop' });
    hits = { ...hits, q: '', listQ: '', list: [], done: true, tooLong: q.length >= SEARCH_MIN && !!tree.root, version: hits.version + 1 };
    return;
  }
  searchSeq++;
  hits = { ...hits, seq: searchSeq, q, searched: 0, total: 0, done: false, stopped: '', listedOnly: false, fresh: true, version: hits.version + 1 };
  post({ type: 'search', q, seq: searchSeq });
}

function searchStatus() {
  if (sideQuery.length < SEARCH_MIN) return `Type ${SEARCH_MIN} or more characters`;
  if (!hits.q) return hits.tooLong ? 'Too long to search for' : '';
  const h = hits, n = (x) => x.toLocaleString(), files = (x) => `${n(x)} ${x === 1 ? 'file' : 'files'}`;
  if (!h.done) return h.total ? `Searching… ${n(h.searched)} of ${files(h.total)}` : 'Searching…';
  const found = h.list.length ? `Found in ${files(h.list.length)}` : 'No matches';
  if (h.stopped === 'results') return `Showing the first ${files(h.list.length)}`;
  if (h.stopped === 'files') return `${found} · first ${n(h.total)} searched`;
  if (h.stopped) return `${found} · ${n(h.searched)} of ${n(h.total)} searched`;
  return h.listedOnly ? `${found} · some large folders skipped` : found;
}

function setSideMode(mode) {
  if (mode === sideMode) return;
  sideMode = mode;
  findOnOpen = null;
  const contents = mode === 'contents';
  for (const b of $('side-mode').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  filterField.placeholder = contents ? 'Search contents' : 'Filter';
  filterField.setAttribute('aria-label', contents ? 'Search the text of the files' : 'Filter files');
  if (contents) { searchNames(''); searchContents(filterField.value.trim()); } else { searchContents(''); searchNames(filterField.value.trim()); }
  renderSidebar();
}
$('side-mode').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-mode]');
  if (!b) return;
  e.preventDefault();
  setSideMode(b.dataset.mode);
});

/** The query's matches in `text` as text and <mark> nodes. */
function marked(text, q) {
  const out = [], re = new RegExp(reEscape(q), 'gi');
  let at = 0;
  for (let m; (m = re.exec(text)) && out.length < 40;) {
    if (!m[0]) break;
    if (m.index > at) out.push(document.createTextNode(text.slice(at, m.index)));
    out.push(el('mark', '', m[0]));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(document.createTextNode(text.slice(at)));
  return out;
}

function hitRow(r) {
  const { e, hit } = r;
  const a = el('a', 'row file hit');
  a.href = '#';
  a.dataset.path = e.path;
  const rel = e.path.slice(tree.root.length + (tree.root === '/' ? 0 : 1));
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  a.title = `${plainName(rel)}\nLine ${hit.line.toLocaleString()}${hit.count > 1 ? ` · ${hit.count.toLocaleString()} matches` : ''}`;
  a.setAttribute('role', 'treeitem');
  a.setAttribute('aria-level', 1);
  a.setAttribute('aria-setsize', r.size);
  a.setAttribute('aria-posinset', r.pos);
  const top = el('span', 'hit-top');
  top.append(nameNode(e.name));
  if (dir) top.append(el('span', 'hit-dir', plainName(dir)));
  top.append(el('span', 'hit-n', hit.count >= 9999 ? '9999+' : String(hit.count)));
  const snip = el('span', 'hit-snip');
  snip.append(...marked(hit.snippet, hits.listQ));
  const body = el('span', 'hit-body');
  body.append(top, snip);
  a.append(icon(e.icon), body);
  if (e.path === current.path) { a.classList.add('active'); a.setAttribute('aria-current', 'page'); }
  return a;
}

/** Opens a result, then finds the query in it; one already on screen is searched at once. */
function openHit(path) {
  if (!showingHits() || !hits.list.some((h) => h.path === path)) return false;
  if (path === current.path) { findFor(hits.listQ); return false; }
  findOnOpen = { path, q: hits.listQ };
  return true;
}

/** Find in the file for `q`, its first match current and in view. The keys stay where they are (the sidebar's). */
function findFor(q) {
  if (!hasText(current)) return;
  if (!findOpen()) {
    findBar.hidden = false;
    $('find-btn').setAttribute('aria-expanded', 'true');
    if (!pop.hidden) showPopover(false);
  }
  finder.q = q;
  findField.value = q;
  findSearch(false);
  if (finder.hits.length) findGo(0);
  else { paintFind(); findLabel(); }
}

Object.assign(window.sb, {
  /** A new preview took over from the one that ran the search on screen: the search runs again, for it. */
  searchAgain() {
    if (sideMode === 'names') {
      if (!names.q) return;
      names.seq = -1;
      searchNames(filterField.value.trim());
      renderSidebar();
      return;
    }
    if (!hits.q) return;
    hits.seq = -1;
    hits.list = [];
    searchContents(filterField.value.trim());
    renderSidebar();
  },
  /** The names search's one report: every file and folder under the root whose name matches, listed or not. */
  nameResults(m) {
    if (!m || m.seq !== searchSeq || names.seq !== searchSeq || sideMode !== 'names') return;
    const list = (Array.isArray(m.hits) ? m.hits : []).filter((h) => h && typeof h.path === 'string' && inTree(h.path) && typeof h.name === 'string'
      && h.name === h.path.slice(h.path.lastIndexOf('/') + 1)).slice(0, 1000)
      .map((h) => ({ path: h.path, name: h.name, dir: h.dir === true, icon: typeof h.icon === 'string' ? h.icon : 'other' }));
    names = { ...names, list, done: true, listedOnly: m.listedOnly === true, stopped: typeof m.stopped === 'string' ? m.stopped : '', version: names.version + 1 };
    renderSidebar();
  },
  /** A report of the Contents search: the files found since the last one, and how far it got. */
  searchResults(m) {
    if (!m || m.seq !== searchSeq || hits.seq !== searchSeq || sideMode !== 'contents') return;
    const num = (v) => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.floor(v) : 0);
    const found = (Array.isArray(m.hits) ? m.hits : []).filter((h) => h && typeof h.path === 'string' && inTree(h.path) && typeof h.name === 'string'
      && typeof h.snippet === 'string').map((h) => ({ path: h.path, name: h.name, icon: typeof h.icon === 'string' ? h.icon : 'text',
      count: Math.max(1, num(h.count)), line: Math.max(1, num(h.line)), snippet: h.snippet.slice(0, 400) }));
    hits = { ...hits, listQ: hits.q, list: (hits.fresh ? [] : hits.list).concat(found).slice(0, 5000), searched: num(m.searched), total: num(m.total),
      done: m.done === true, stopped: typeof m.stopped === 'string' ? m.stopped : '', listedOnly: m.listedOnly === true, fresh: false,
      version: hits.version + 1 };
    renderSidebar();
  },
});

function markCursor() {
  // With no row for the cursor (filtered out, or never there) the file on screen keeps its highlight under the keys.
  $('side-list').classList.toggle('lost', !sideRows.some((x) => x.e && x.e.path === cursor));
  for (const r of $('side-list').querySelectorAll('a.row')) {
    const on = r.dataset.path === cursor;
    r.classList.toggle('cursor', on);
    if (on) r.setAttribute('aria-selected', 'true'); else r.removeAttribute('aria-selected');
  }
}

/** The open a click asked for was refused (the status line says why): the file on screen keeps its highlight. */
function unclick() {
  if (!sideClicked) return;
  sideClicked = '';
  $('side-list').classList.remove('clicked');
  cursor = current.path;
  markCursor();
}

/** Scrolls the list, never the page, just enough to show the row, and draws the rows now in view. `whole` keeps the top row
 *  whole, for a list placed afresh rather than stepped through. */
function revealRow(r, whole) {
  const list = $('side-list'), rh = sideRowH(), y = sideRows.indexOf(r) * rh;
  if (y < 0) return;
  if (y < list.scrollTop) list.scrollTop = y;
  else if (y + rh > list.scrollTop + list.clientHeight) {
    const top = whole ? Math.ceil((y + rh - list.clientHeight) / rh) * rh : y + rh - list.clientHeight;
    // Near the end the list could not scroll that far, and stopping short would cut the top row: the bottom margin grows to fit.
    list.style.paddingBottom = '';
    const short = top - (list.scrollHeight - list.clientHeight);
    if (whole && short > 0) list.style.paddingBottom = `${parseFloat(getComputedStyle(list).paddingBottom) + short}px`;
    list.scrollTop = top;
  }
  drawSideWindow(false);
}

// A held arrow key moves the cursor at the key-repeat rate and opens the file it stops on.
let openTimer = 0;
function moveCursor(r, open, repeat) {
  cursor = r.e.path;
  sideOwed = '';
  revealRow(r);
  markCursor();
  clearTimeout(openTimer);
  if (open && r.hit && cursor === current.path) openHit(cursor);
  if (!open || r.e.dir || r.e.broken || cursor === current.path) return;
  const path = cursor;
  keyed.set(path, performance.now());
  const go = () => { peek(false); openHit(path); keyOpening = true; post({ type: 'open', path }); keyOpening = false; };
  if (repeat) openTimer = setTimeout(go, 90); else go();
}

/** One of Finder's keys for the tree, by KeyboardEvent key name; false when it does nothing here. */
function sideKey(key, inFilter, repeat) {
  if (editing || !pop.hidden || !sidePop.hidden || !tree.root || !sidebarShown()) return false;
  // A broken link is never where the cursor rests: nothing would open, and two rows would look selected.
  const rows = sideRows.filter((x) => x.e && !x.e.broken);
  if (!rows.length) return false;
  let i = rows.findIndex((x) => x.e.path === cursor);
  // A cursor hidden in a folder closed by a click moves from that folder, as Finder's selection does. Filtered, a hidden cursor
  // starts from the top: the folder above it may be shown only for another match, and Return would close it.
  if (!filtered()) for (let p = cursor; i < 0 && inTree(p) && p !== tree.root;) { p = parentOf(p); i = rows.findIndex((x) => x.e.path === p); }
  const r = rows[i];
  const step = (d) => rows[i < 0 ? (d > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, i + d))];
  switch (key) {
    case 'ArrowDown': moveCursor(step(1), true, repeat); break;
    case 'ArrowUp': moveCursor(step(-1), true, repeat); break;
    case 'Home': moveCursor(rows[0], true, false); break;
    case 'End': moveCursor(rows[rows.length - 1], true, false); break;
    case 'ArrowRight':
      if (!r || !r.e.dir) return false;
      // Filtered, a folder shows what matches whether or not it is open: the arrows only move, never open or close one.
      if (filtered()) {
        if (rows[i + 1] && rows[i + 1].depth > r.depth) moveCursor(rows[i + 1], true, false);
        else return false;
        break;
      }
      if (!r.open) toggleFolder(r.e.path);
      else if (rows[i + 1] && rows[i + 1].depth > r.depth) moveCursor(rows[i + 1], true, false);
      break;
    case 'ArrowLeft': {
      if (!r) return false;
      if (!filtered() && r.e.dir && expanded().has(r.e.path) && r.open) { toggleFolder(r.e.path); break; }
      const up = rows.find((x) => x.e.path === parentOf(r.e.path));
      if (!up) return false;
      moveCursor(up, false, false);
      break;
    }
    case 'Enter':
      if (!r) { if (inFilter) moveCursor(rows[0], true, false); else return false; }
      else if (r.e.dir) toggleFolder(r.e.path);
      else moveCursor(r, true, false);
      break;
    default: return false;
  }
  $('side-list').classList.add('keyed');
  return true;
}

// The keys, when the page has the keyboard: never during an edit (the writer's panel has it then), with the Aa popover open, or
// in a field other than the filter, which passes on only ↑, ↓ and Return. Space is never taken: Quick Look closes on it.
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
  const inFilter = e.target === filterField;
  if (inFilter && e.key === 'Escape' && !editing) {
    e.preventDefault();
    if (filterField.value) { filterField.value = ''; setSideQuery(''); } else filterField.blur();
    return;
  }
  if (inFilter ? !['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key) : e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (!inFilter && e.key === 'Enter' && e.target instanceof Element && e.target.closest('button, a[href], [role="menuitem"], summary')) return;
  const arc = !inFilter && { ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'return', Backspace: 'back' }[e.key];
  if (arc && arcKey(arc)) { e.preventDefault(); return; }
  if (!inFilter && !(e.target instanceof Element && e.target.closest('button')) && gridTakesKeys() && gridKey(e.key)) { e.preventDefault(); return; }
  if (sideKey(e.key, inFilter, e.repeat) || (!inFilter && gridBackKey(e.key))) e.preventDefault();
});

// In Quick Look the page never gets keys, so a click in the filter field asks the writer's key panel (the one inline editing
// uses) to hold them over the field: it sends back the text and the list keys, and Esc on an empty field, a click outside the
// sidebar, an edit, or another preview ends it. Return opens a file and keeps the field, like the arrows do.
const FILTER_KEYS = { up: 'ArrowUp', down: 'ArrowDown', home: 'Home', end: 'End', return: 'Enter', left: 'ArrowLeft', right: 'ArrowRight', back: 'Backspace' };
// ⌘F, ⌥⌘F and ⌘C while a list session holds the keys.
const LIST_COMMANDS = new Set(['find', 'filter', 'copy']);

function beginFilter(e) {
  arcFocus = false;
  if (filterSession && (filterSession.list || filterSession.find)) endFilter();
  if (filterSession || editing || !tree.root) return;
  if (updateBusy) { window.sb.status('Updating…'); return; }
  const r = filterField.getBoundingClientRect();
  filterSession = { seq: ++filterSeq };
  filterField.classList.add('held');
  post({ type: 'filterBegin', seq: filterSession.seq, text: filterField.value, clickX: e.clientX - r.left, clickY: e.clientY - r.top,
    width: r.width, height: r.height });
}

// A real click on a row asks for the same panel with no field (a list session): ↑ ↓ ← → Home End Return then move through the
// tree. Esc, Space (Quick Look's key: the next Space closes the preview), a click outside the sidebar or anything that ends a
// filter ends it. A filter session already holding the keys keeps them.
function beginListKeys(e, r) {
  arcFocus = false;
  if (filterSession && !filterSession.list) return;
  if (editing || !tree.root || updateBusy || !sidebarShown()) return;
  endFilter();
  filterSession = { seq: ++filterSeq, list: true };
  post({ type: 'filterBegin', list: true, seq: filterSession.seq, clickX: e.clientX - r.left, clickY: e.clientY - r.top, width: r.width, height: r.height });
}

// Quick Look showing the preview (again), or an edit or filter let go with Esc, asks for a list session no click began, so the
// arrows move through the sidebar at once instead of Finder's selection. It waits for the tree of that root to be listed, then
// starts only with the sidebar on screen and more than one row to move through.
let autoKeysRoot = '';
// The root whose session the hidden sidebar could not take: a folder that opens on its grid takes it once the grid is drawn.
let gridKeysRoot = '';
function autoListKeys() {
  if (!autoKeysRoot || autoKeysRoot !== tree.root) return;
  const d = tree.dirs.get(tree.root);
  if (!d || d.stale) return;
  autoKeysRoot = '';
  gridKeysRoot = '';
  if (settings.sidebarKeys === false || filterSession || editing || updateBusy) return;
  if (!gridShown() && (!sidebarShown() || sideRows.filter((x) => x.e).length < 2)) { gridKeysRoot = tree.root; return; }
  startAutoKeys();
}

function startAutoKeys() {
  const r = (gridShown() ? grid.box : $('side-list').querySelector('a.cursor') || $('side-list')).getBoundingClientRect();
  filterSession = { seq: ++filterSeq, list: true, auto: true };
  post({ type: 'filterBegin', list: true, auto: true, seq: filterSession.seq, clickX: 0, clickY: 0, width: r.width, height: Math.min(r.height, SIDE_ROW_H) });
}

/** The grid is on screen: it takes the session its root was offered while the sidebar was hidden. */
function gridKeysNow() {
  if (!gridKeysRoot || gridKeysRoot !== tree.root || !gridShown()) return;
  gridKeysRoot = '';
  if (settings.sidebarKeys === false || filterSession || editing || updateBusy) return;
  startAutoKeys();
}

/** A click on a tile holds the list keys for the grid, as a click on a row does for the sidebar. */
function beginGridKeys(e, r) {
  if (filterSession && !filterSession.list) return;
  if (editing || updateBusy || (filterSession && filterSession.grid)) return;
  endFilter();
  filterSession = { seq: ++filterSeq, list: true, grid: true };
  post({ type: 'filterBegin', list: true, seq: filterSession.seq, clickX: e.clientX - r.left, clickY: e.clientY - r.top, width: r.width, height: Math.min(r.height, SIDE_ROW_H) });
}

function endFilter() {
  if (!filterSession) return;
  post({ type: 'filterStop', seq: filterSession.seq });
  filterDone();
}

function filterDone() {
  filterSession = null;
  filterField.classList.remove('held');
  findField.classList.remove('held');
  // Esc in the writer's panel ends the session; the page never sees that key, so the sort menu opened meanwhile closes here.
  if (!sidePop.hidden) showSideMenu(false);
}

const ofFilter = (m) => !!m && !!filterSession && m.seq === filterSession.seq;
Object.assign(window.sb, {
  filterText(m) {
    if (!ofFilter(m) || filterSession.list || typeof m.text !== 'string') return;
    // The writer sends the text again before each ↵; only a change searches again.
    if (filterSession.find) { findField.value = m.text; if (m.text !== finder.q) findInput(m.text); return; }
    filterField.value = m.text;
    setSideQuery(m.text);
  },
  filterKey(m) {
    if (!ofFilter(m)) return;
    if (filterSession.find) { if (m.key === 'next' || m.key === 'prev') findStep(m.key === 'next' ? 1 : -1); return; }
    if (filterSession.list && LIST_COMMANDS.has(m.key)) { hostCommand(m.key); return; }
    // A key the archive does not take (⌫ in its listing) goes back to the grid it was opened from, as in the browser.
    if (filterSession.arc) { if (!arcKey(m.key) && Object.hasOwn(FILTER_KEYS, m.key)) gridBackKey(FILTER_KEYS[m.key]); return; }
    if (!Object.hasOwn(FILTER_KEYS, m.key) || (!filterSession.list && ['left', 'right', 'back'].includes(m.key))) return;
    if (filterSession.list && gridTakesKeys() && gridKey(FILTER_KEYS[m.key])) return;
    if (!sideKey(FILTER_KEYS[m.key], !filterSession.list, m.repeat === true) && filterSession && filterSession.list) gridBackKey(FILTER_KEYS[m.key]);
  },
  listKeysWanted(m) {
    autoKeysRoot = m && typeof m.root === 'string' ? m.root : '';
    gridKeysRoot = '';
    autoListKeys();
  },
  /** One session's end, or with `all` any session: a new preview's controller never began the one the page may hold. Esc in
   *  the find field closes the find bar. */
  filterEnd(m) {
    if (!ofFilter(m) && !(m && m.all === true && filterSession)) return;
    const find = filterSession.find;
    filterDone();
    if (find && m.reason === 'escape') closeFind();
  },
});
let arcPress = null;
document.addEventListener('pointerdown', (e) => { arcPress = [e.clientX, e.clientY]; }, true);
document.addEventListener('click', (e) => {
  if (!filterSession) return;
  // The archive's own session stays through clicks in the listing, on a file of it and on Back; the grid's through clicks on it.
  const inside = filterSession.find ? '#find' : filterSession.arc ? '#doc, #crumbs' : filterSession.grid ? '#sidebar, #doc .ov-grid' : '#sidebar';
  if (!e.target.closest(inside)) endFilter();
}, true);

// The Space helper's panel is never key either: the helper takes Finder's keys and the panel sends them here. The list keys
// reach the sidebar through filterKey while a list session holds them (it starts on its own, as in Quick Look); these are the
// rest. Space and Esc close the panel in one press, so it never says "Press Space again".
const HOST = window.__sbHost === 'panel' ? 'panel' : 'quicklook';
const HOST_ZOOM = { zoomIn: '+', zoomOut: '-', zoomReset: '0' };
Object.assign(window.sb, {
  /** A list session ended with none after it: in Quick Look, Esc or Space gave the keys back, and the next Space closes. */
  listEnded(m) {
    if (HOST === 'quicklook' && m && m.reason === 'escape') window.sb.status('Press Space again to close');
  },
  /** A key the panel sends outside a list session. Returns whether the page used it; the panel zooms the page itself if not. */
  hostKey(m) {
    const key = m && m.key;
    if (HOST !== 'panel' || typeof key !== 'string') return false;
    if (key === 'escape') return closePopover();
    if (LIST_COMMANDS.has(key)) return hostCommand(key);
    if (Object.hasOwn(HOST_ZOOM, key)) return zoomImage(HOST_ZOOM[key]);
    if (Object.hasOwn(FILTER_KEYS, key) && gridTakesKeys() && gridKey(FILTER_KEYS[key])) return true;
    if (Object.hasOwn(FILTER_KEYS, key) && gridBackKey(FILTER_KEYS[key])) return true;
    // A table view does not scroll the page: its own box does.
    const box = document.querySelector('#doc > .viewer-csv > .csv-scroll');
    const page = Math.max(40, (box ? box.clientHeight : window.innerHeight) * 0.9), max = (box || document.scrollingElement).scrollHeight;
    const by = { up: -40, down: 40, pageup: -page, pagedown: page, home: -max, end: max }[key];
    if (by === undefined) return false;
    (box || window).scrollBy({ top: by, behavior: 'instant' });
    return true;
  },
});

// The panel's title bar is the page's top row, and WKWebView never moves its window: the panel is told when the pointer is
// over empty chrome there or in the sidebar's heading, and a press there drags the panel, as a title bar does.
// A click there must still reach the page while a popover or an edit is open, since it closes them. The answer is checked
// again when the chrome changes under a pointer that has not moved (Find opening, the sidebar folding).
if (HOST === 'panel') {
  const barH = parseFloat(getComputedStyle(root).getPropertyValue('--bar-h')) || 40;
  const controls = 'a, button, input, select, textarea, summary, label, [role=button], [role=separator], [contenteditable], #toolbar, #doc, #toc, #side-filter, #side-list, #side-pop';
  let dragOn = null, at = null;
  const drag = (on) => { if (on !== dragOn) { dragOn = on; post({ type: 'dragZone', on }); } };
  const check = () => {
    const t = at && document.elementFromPoint(at[0], at[1]);
    drag(!!t && (at[1] < barH || t === $('side-head')) && !t.closest(controls) && !root.classList.contains('sb-resizing')
      && $('aa-pop').hidden && $('side-pop').hidden && $('ow-pop').hidden && !editing);
  };
  document.addEventListener('mousemove', (e) => { at = [e.clientX, e.clientY]; check(); }, { passive: true });
  root.addEventListener('mouseleave', () => { at = null; check(); });
  const again = new MutationObserver(() => { if (at) check(); });
  again.observe(root, { attributes: true, attributeFilter: ['data-sidebar', 'data-view', 'class'] });
  for (const id of ['toolbar', 'sidebar']) again.observe($(id), { attributes: true, subtree: true, attributeFilter: ['hidden', 'aria-expanded'] });
  window.sb.dragReset = () => { at = null; dragOn = null; check(); };
  check();
}

// ---------- the toolbar's tools: Formatted or Raw, Find and Copy, each shown only for the views they apply to ----------

// Raw is always the file's own text, in the code view, and editable wherever the file is.
// One name per kind whatever the state: aria-pressed says whether it is on.
const RAW_NAMES = { markdown: 'Markdown source', json: 'Raw JSON', notebook: 'Raw JSON', csv: 'Raw text', xml: 'Raw XML', css: 'Raw CSS' };
const XML_FILES = /\.(xml|plist|xsd|xslt?)$/i;
const minified = (t) => t.length > 2000 && t.length / Math.max(1, lineCount(t)) > 300;
const hasText = (p) => !!p.path && typeof p.text === 'string' && (isMarkdown(p) || TEXT_VIEWS.has(p.view) || p.view === 'csv');

/** The kind of formatted view `p` is shown in, with the file's text behind it; '' when the view is that text already. */
function rawKind(p) {
  if (!hasText(p)) return '';
  if (isMarkdown(p)) return 'markdown';
  if (p.view === 'csv') return 'csv';
  if (p.view === 'json') { const m = jsonModel(p); return m.mode === 'text' ? '' : m.nb ? 'notebook' : 'json'; }
  if (p.view !== 'code' || p.truncated) return '';
  if (p.lang === 'xml' && XML_FILES.test(p.name || '')) return 'xml';
  if (p.lang === 'css' && minified(p.text)) return 'css';
  return '';
}
// Raw lasts while this preview stays open, for each kind (rawKind) switched to it; it is never saved, so the next preview opens
// formatted again.
let rawKinds = new Set();
const rawOn = (p) => { const k = rawKind(p); return !!k && rawKinds.has(k); };
const EDITS_IN_RAW = new Set(['markdown', 'json', 'notebook', 'csv', 'xml', 'css']);

function syncRaw(p) {
  const b = $('raw'), k = rawKind(p), on = rawOn(p);
  b.hidden = !k;
  b.setAttribute('aria-pressed', String(on));
  const name = RAW_NAMES[k] || 'Raw text';
  b.title = name + (!on && EDITS_IN_RAW.has(k) && settings.inlineEditing && p.editable === true ? ' (click the text to edit)' : '');
  b.setAttribute('aria-label', name);
}

function syncTools(p) {
  const text = hasText(p);
  $('copy').hidden = !text && p.copyable !== true;
  $('copy').title = isMarkdown(p) ? 'Copy source (⌘C)' : 'Copy text (⌘C)';
  $('copy').setAttribute('aria-label', isMarkdown(p) ? 'Copy source' : 'Copy');
  $('find-btn').hidden = !canFind(p);
  if (!canFind(p)) closeFind();
  syncRaw(p);
}

/** Where the last switch of Raw landed, and the place it left: switched back with nothing scrolled since, the view returns
 *  there exactly, not to a place mapped twice. */
let rawBack = null;
const jsonBox = () => $('doc').querySelector('.json-tree');
/** The JSON tree when it scrolls in its own box (a short window); else the page scrolls it. */
const jsonScroller = () => { const t = jsonBox(); return t && t.scrollHeight > t.clientHeight + 1 ? t : null; };
$('raw').addEventListener('click', () => {
  const k = rawKind(current);
  if (!k) return;
  if (editing) stopEditing();
  const y = window.scrollY, box = jsonBox(), boxTop = box ? box.scrollTop : 0, file = `${current.path}\n${k}`;
  const back = rawBack && rawBack.file === file && rawBack.raw === rawOn(current) && rawBack.y === y && rawBack.boxTop === boxTop ? rawBack : null;
  if (!readAnchor) takeAnchor();
  const place = anchorPlace();
  const from = back ? null : isMarkdown(current) ? rawFrom() : k === 'json' || k === 'notebook' ? jsonFrom() : null;
  if (rawKinds.has(k)) rawKinds.delete(k); else rawKinds.add(k);
  draw();
  if (back) {
    window.scrollTo(0, back.left.y);
    const b = jsonBox();
    if (b) b.scrollTop = back.left.boxTop;
    if (!holdPlace(back.left.place)) takeAnchor();
  } else {
    window.scrollTo(0, y);
    if (!(from && (isMarkdown(current) ? rawLand(from) : jsonLand(from)))) takeAnchor();
  }
  const b = jsonBox();
  rawBack = { file, raw: rawOn(current), y: window.scrollY, boxTop: b ? b.scrollTop : 0, left: { y, boxTop, place } };
  syncRaw(current);
});

/** The note's line at the top of the page, as the share of a source range [s, e) its anchor is through: Raw and rendered
 *  Markdown are drawn at different heights, so scrollY alone lands on another section. */
function rawFrom() {
  takeAnchor();
  const a = readAnchor, text = current.text;
  if (!a) return null;
  const code = a.node && a.node.parentElement.closest('#doc pre.code');
  if (code) {
    // From a blank line, the next line with text: a block starts there.
    let at = textBefore(code, a.node, a.o).length;
    const next = text.slice(at).search(/\S/);
    if (next > 0 && text.slice(at, at + next).includes('\n')) at += next;
    const c = textAt(code, at), top = c && charTop(c.node, c.o);
    return { want: top === null ? a.top : top, line: text.slice(0, at).split('\n').length - 1, at };
  }
  const want = a.top;
  if (!a.el.dataset.src) return null;
  const [s, e] = a.el.dataset.src.split(',').map(Number);
  const f = a.node ? textBefore(a.el, a.node, a.o).length / Math.max(1, a.el.textContent.length) : 0;
  const from = lineOffset(text, s), to = lineOffset(text, e);
  return { want, at: from + Math.round(f * ((to < 0 ? text.length : to) - from)) };
}
/** Source lines of a JSON text's values by JSON pointer: the line a member's key, or an item, starts on. A scan of the text
 *  as jsonLoose reads it (comments, trailing commas); made once per text. */
let jsonLinesMemo = { text: null, at: null };
function jsonLines(t) {
  if (jsonLinesMemo.text === t) return jsonLinesMemo.at;
  const at = new Map(), stack = [];
  let line = 0, want = true, key = null, keyLine = 0;
  const put = () => {
    const c = stack[stack.length - 1], ptr = !c ? '' : c.arr ? `${c.ptr}/${c.n}` : `${c.ptr}/${ptrKey(key)}`;
    if (!at.has(ptr)) at.set(ptr, c && !c.arr ? keyLine : line);
    want = false;
    return ptr;
  };
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\n') line++;
    else if (ch === '/' && (t[i + 1] === '/' || t[i + 1] === '*')) {
      const j = t[i + 1] === '/' ? t.indexOf('\n', i) : t.indexOf('*/', i + 2);
      const end = j < 0 ? t.length : t[i + 1] === '/' ? j - 1 : j + 1;
      for (let x = i; x <= end && x < t.length; x++) if (t[x] === '\n') line++;
      i = end;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < t.length && t[j] !== '"' && t[j] !== '\n') j += t[j] === '\\' ? 2 : 1;
      const c = stack[stack.length - 1];
      if (c && !c.arr && !want) {
        try { key = JSON.parse(t.slice(i, j + 1)); } catch (e) { key = t.slice(i + 1, j); }
        keyLine = line;
      } else put();
      i = j;
    } else if (ch === ':') want = true;
    else if (ch === ',') { const c = stack[stack.length - 1]; if (c && c.arr) { c.n++; want = true; } else want = false; }
    else if (ch === '{' || ch === '[') { const ptr = put(); stack.push({ arr: ch === '[', ptr, n: 0 }); want = ch === '['; }
    else if (ch === '}' || ch === ']') { stack.pop(); want = false; }
    else if (want && !/\s/.test(ch)) { put(); while (i + 1 < t.length && !/[\s,\]}\/]/.test(t[i + 1])) i++; }
  }
  jsonLinesMemo = { text: t, at };
  return at;
}
/** The drawn rows of a JSON tree, or a notebook's cells, with their source lines, in document order. */
function jsonParts() {
  const rows = [...$('doc').querySelectorAll('.json-tree > .jt-row[data-ptr], .notebook > .nb-cell[data-ptr]')];
  if (isJSONLines(current)) {
    // Drawn rows are in order; scan only through the last visible record, and let its children share its line.
    let index = -1, line = -1, start = 0;
    return rows.map((e) => {
      const record = e.dataset.ptr.split('/', 2)[1];
      if (record === undefined) return [e, 0];
      while (index < Number(record) && start < current.text.length) {
        const next = current.text.indexOf('\n', start), end = next < 0 ? current.text.length : next;
        if (!blankJSONLine(current.text.slice(start, end))) index++;
        start = end + 1;
        line++;
      }
      return [e, line];
    });
  }
  const lines = jsonLines(current.text);
  return rows.map((e) => [e, lines.get(e.dataset.ptr)]).filter(([, l]) => l !== undefined);
}
/** The line at the top of a JSON file's tree, notebook or Raw view, as a source line and where it is drawn. The tree scrolls in
 *  its own box: its top row is the one at the top of that box. */
function jsonFrom() {
  if (rawOn(current)) { const r = rawFrom(); return r && r.line !== undefined ? { want: r.want, line: r.line } : null; }
  const parts = jsonParts(), box = jsonScroller(), top = box ? Math.max(box.getBoundingClientRect().top, barHeight()) : barHeight();
  for (let i = 0; i < parts.length; i++) {
    const [e, l] = parts[i], b = e.getBoundingClientRect(), row = e.classList.contains('jt-row');
    // A tree's row half under the top is the next one's place; into a cell, the share of it above the top is the same share
    // of its lines.
    if (row ? (b.top + b.bottom) / 2 <= top : b.bottom <= top) continue;
    const f = row ? 0 : Math.max(0, Math.min(1, (top - b.top) / Math.max(1, b.height)));
    const next = i + 1 < parts.length ? parts[i + 1][1] : lineCount(current.text);
    return { want: b.top + f * b.height, line: l + Math.floor(f * Math.max(0, next - l)) };
  }
  return null;
}
/** Draws the place jsonFrom took in the other view where it was: the source line in Raw, else the last row or cell starting
 *  at or before it (the first of those on one line). */
function jsonLand(r) {
  if (rawOn(current)) {
    const code = $('doc').querySelector('pre.code'), s = code ? lineOffset(current.text, r.line) : -1, at = s < 0 ? null : textAt(code, s);
    const top = at ? charTop(at.node, at.o) : null;
    if (top === null) return false;
    anchorScroll(top - r.want);
    anchorAt(at);
    return true;
  }
  const parts = jsonParts();
  let k = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i][1] <= r.line && (k < 0 || parts[i][1] > parts[k][1])) k = i;
  if (k < 0) return false;
  const [e, l] = parts[k], b = e.getBoundingClientRect(), box = jsonScroller();
  if (box) { box.scrollTop += b.top - Math.max(r.want, box.getBoundingClientRect().top); return true; }
  const next = k + 1 < parts.length ? parts[k + 1][1] : lineCount(current.text);
  const f = next > l ? Math.min(1, (r.line - l) / (next - l)) : 0;
  anchorScroll(b.top + f * b.height - r.want);
  takeAnchor();
  return true;
}
/** Draws the place rawFrom took in the other view where it was. */
function rawLand(r) {
  const text = current.text;
  let at = null, blk = null;
  if (r.line === undefined) {
    const code = $('doc').querySelector('pre.code');
    if (code) at = textAt(code, r.at);
  } else {
    const blocks = [...$('doc').children].filter((b) => b.dataset.src);
    blk = blocks.find((b) => +b.dataset.src.split(',')[1] > r.line);
    if (blk) {
      const [s, e] = blk.dataset.src.split(',').map(Number), from = lineOffset(text, s), to = lineOffset(text, e);
      const f = s > r.line ? 0 : (r.at - from) / Math.max(1, (to < 0 ? text.length : to) - from);
      if (f > 0) at = textAt(blk, Math.round(Math.min(1, f) * blk.textContent.length));
    }
  }
  const top = at ? charTop(at.node, at.o) : null;
  if (top !== null) { anchorScroll(top - r.want); anchorAt(at); } else if (blk) { anchorScroll(blk.getBoundingClientRect().top - r.want); takeAnchor(); } else return false;
  return true;
}

let prettyMemo = { p: null, kind: '', text: null };
/** The formatted text of an XML file or a minified stylesheet, made once per payload; null when it cannot be made. */
function prettyText(p, kind) {
  if (prettyMemo.p !== p || prettyMemo.kind !== kind) prettyMemo = { p, kind, text: kind === 'xml' ? prettyXML(p.text) : prettyCSS(p.text) };
  return prettyMemo.text;
}

/** XML indented two spaces a level: a tag, comment or declaration to a line, an element holding only text on one line. A
 *  scan of the text, never a parse into a document, so no entity is expanded and nothing loads; null when the tags do not nest. */
function prettyXML(text) {
  const tok = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\][^[>]*)?>|<\/?[A-Za-z_:][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>|[^<]+/y;
  const out = [], open = [];
  const pad = () => '  '.repeat(open.length);
  let pos = 0;
  while (pos < text.length) {
    tok.lastIndex = pos;
    const m = tok.exec(text);
    if (!m) return null;
    const t = m[0];
    pos = tok.lastIndex;
    if (t[0] !== '<') { if (t.trim()) out.push(pad() + t.replace(/^\s*\n|\n\s*$/g, '')); continue; }
    if (t[1] === '!' || t[1] === '?') { out.push(pad() + t); continue; }
    const name = /^<\/?\s*([^\s/>]+)/.exec(t)[1];
    if (t[1] === '/') {
      if (open.pop() !== name) return null;
      out.push(pad() + t);
      continue;
    }
    if (/\/\s*>$/.test(t)) { out.push(pad() + t); continue; }
    const lt = text.indexOf('<', pos), gt = lt < 0 ? -1 : text.indexOf('>', lt);
    if (gt > 0 && text.startsWith('</' + name, lt) && !text.slice(lt + 2 + name.length, gt).trim()) {
      out.push(pad() + t + text.slice(pos, lt) + text.slice(lt, gt + 1));
      pos = gt + 1;
      continue;
    }
    out.push(pad() + t);
    open.push(name);
  }
  return open.length ? null : out.join('\n') + '\n';
}

/** A minified stylesheet laid out: a selector and each declaration to a line, indented by nesting. Strings, comments and
 *  parentheses (url(), calc()) are kept whole. */
function prettyCSS(text) {
  const tok = /\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$)|'(?:[^'\\]|\\[\s\S])*(?:'|$)|[{};]|\s+|(?:[^{};"'/\s()]|\((?:[^()"']|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')*\))+|[\s\S]/y;
  const out = [];
  let line = '', depth = 0, pos = 0;
  const flush = () => { if (line.trim()) out.push('  '.repeat(depth) + line.trim()); line = ''; };
  while (pos < text.length) {
    tok.lastIndex = pos;
    const t = tok.exec(text)[0];
    pos = tok.lastIndex;
    if (t === '{') { line += ' {'; flush(); depth++; } else if (t === ';') { line += ';'; flush(); } else if (t === '}') {
      flush();
      depth = Math.max(0, depth - 1);
      out.push('  '.repeat(depth) + '}');
      if (!depth) out.push('');
    } else if (t.startsWith('/*')) { flush(); out.push('  '.repeat(depth) + t); } else if (/^\s+$/.test(t)) { if (line) line += ' '; } else line += t;
  }
  flush();
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

// ---------- find in the file ----------
// Where a view draws only part of its model (a long table's rows in view, a JSON tree's open nodes) the model is searched and
// a match is scrolled into view before it is drawn; anywhere else, the text on screen. Matches are drawn with the CSS Custom
// Highlight API: the sanitized DOM is never changed.
const FIND_MAX = 10000;
// Matches drawn at once, those on and near the screen: WebKit repaints every registered range on each frame.
const FIND_PAINT = 150;
const FIND_SKIP = '.viewer-head, .viewer-note, .gutter, .katex-mathml, .md-editing, pre.mermaid, svg, button, .jt-sum, .fence-bar';
const findBar = $('find'), findField = $('find-q');
const highlights = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function' ? CSS.highlights : null;
// WebKit repaints the ranges added to or cleared from a Highlight, but not those of one the registry drops for another under
// the same name: a shorter query's matches would stay painted. So each name keeps one Highlight, emptied and filled again.
const findMarks = highlights && { all: new Highlight(), cur: Object.assign(new Highlight(), { priority: 1 }) };
// q: the text looked for; how: 'dom', 'csv' or 'json'; hits: { s, e } in the text (dom), with { k, c } a table cell (k -1 the
// header) or { ptr, part } a JSON row's key or value; at: the current match, -1 before the first step.
let finder = { q: '', path: '', how: 'dom', hits: [], at: -1, more: false, index: null, ranges: null, goto: false };
let findTimer = 0, findQuiet = false, nativeFindSeq = 0;
// A PDF or RTF document is drawn natively: the extension finds in it, and the bar only shows the count. ('native' in `how`.)
const NATIVE_FIND = new Set(['pdf', 'rtf']);
const canFind = (p) => hasText(p) || (!!p.path && !p.entry && NATIVE_FIND.has(p.view));
const findOpen = () => !findBar.hidden;
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const jsonLeaf = (v) => (typeof v === 'string' ? JSON.stringify(v.length > JSON_STR_MAX ? v.slice(0, JSON_STR_MAX) + '…' : v) : String(v));

function findHow() {
  if (NATIVE_FIND.has(current.view) && !hasText(current)) return 'native';
  if (current.view === 'csv' && !rawOn(current) && csvState && csvState.p === current && csvState.shown) return 'csv';
  if (current.view === 'json' && !rawOn(current) && jsonState && jsonState.p === current && jsonState.mode === 'tree') return 'json';
  return 'dom';
}

/** The text on screen as one string, and where each of its text nodes starts in it. */
function domIndex() {
  const code = $('doc').querySelector(':scope > .viewer > .code-view pre.code > code');
  const nodes = [], starts = [], parts = [];
  const walk = document.createTreeWalker(code || $('doc'), NodeFilter.SHOW_TEXT, code ? null
    : { acceptNode: (n) => (n.parentElement && n.parentElement.closest(FIND_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  let len = 0;
  while (walk.nextNode()) {
    const n = walk.currentNode;
    if (!n.data) continue;
    nodes.push(n);
    starts.push(len);
    parts.push(n.data);
    len += n.data.length;
  }
  return { nodes, starts, text: parts.join('') };
}

function domRange(ix, s, e) {
  const node = (off, end) => {
    let lo = 0, hi = ix.starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (end ? ix.starts[mid] < off : ix.starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const a = node(s, false), b = node(e, true), r = document.createRange();
  r.setStart(ix.nodes[a], s - ix.starts[a]);
  r.setEnd(ix.nodes[b], e - ix.starts[b]);
  return r;
}

function csvFind(m, scan) {
  for (let c = 0; c < m.head.length && c < m.cols; c++) if (m.head[c] && !scan(m.head[c], (s, e) => ({ k: -1, c, s, e }))) return;
  for (let k = 0; k < m.order.length; k++) {
    const r = m.body[m.order[k]];
    for (let c = 0; c < m.cols; c++) if (r[c] && !scan(r[c], (s, e) => ({ k, c, s, e }))) return;
  }
}

/** Keys and values in the order the tree shows them, each as its row shows it. */
function jsonFind(m, scan) {
  const stack = [{ ptr: '', key: null, index: false, v: m.value }];
  while (stack.length) {
    const it = stack.pop();
    if (it.key !== null && !scan(it.index ? String(it.key) : JSON.stringify(String(it.key)), (s, e) => ({ ptr: it.ptr, part: 'key', s, e }))) return;
    if (isBranch(it.v)) {
      const arr = Array.isArray(it.v), keys = arr ? null : Object.keys(it.v);
      for (let i = (arr ? it.v.length : keys.length) - 1; i >= 0; i--) {
        const k = arr ? i : keys[i];
        stack.push({ ptr: `${it.ptr}/${ptrKey(k)}`, key: k, index: arr, v: it.v[k] });
      }
    } else if (!scan(jsonLeaf(it.v), (s, e) => ({ ptr: it.ptr, part: 'val', s, e }))) return;
  }
}

/** Searches again for finder.q; `keep` keeps the current match's number (a redraw), else the first match is current. */
function findSearch(keep) {
  const f = finder;
  f.how = findHow();
  f.hits = [];
  f.more = false;
  f.index = null;
  f.ranges = null;
  if (f.q) {
    const re = new RegExp(reEscape(f.q), 'gi');
    const scan = (text, hit) => {
      re.lastIndex = 0;
      for (let m; (m = re.exec(text));) {
        if (f.hits.length >= FIND_MAX) { f.more = true; return false; }
        f.hits.push(hit(m.index, m.index + m[0].length));
      }
      return true;
    };
    if (f.how === 'native') post({ type: 'nativeFind', path: current.path, q: f.q, seq: ++nativeFindSeq });
    else if (f.how === 'csv') csvFind(csvState, scan);
    else if (f.how === 'json') jsonFind(jsonState, scan);
    else { f.index = domIndex(); scan(f.index.text, (s, e) => ({ s, e })); }
  } else if (f.how === 'native' && current.path) {
    nativeFindSeq++;
    post({ type: 'nativeFindEnd', path: current.path });
  }
  // A redraw of the same file keeps the current match's number; another file starts before its first match.
  f.at = !f.hits.length ? -1 : !keep ? 0 : f.path === current.path ? Math.min(f.at, f.hits.length - 1) : -1;
  f.path = current.path;
}

/** The matches that can be drawn now: `keys`, their numbers in order, and `get(i)`, a range. Every match of the text on screen
 *  (each range made when asked for, so few are ever alive), or those in the table rows or tree rows drawn (kept until the
 *  next search or redraw). */
function findRanges() {
  const f = finder;
  if (f.how === 'native') return { keys: [], get: () => undefined };
  if (f.how === 'dom') return { keys: f.hits.map((_, i) => i), get: (i) => (f.hits[i] ? domRange(f.index, f.hits[i].s, f.hits[i].e) : undefined) };
  if (f.ranges) return f.ranges;
  const out = new Map();
  const range = (node, h) => {
    if (!node || node.nodeType !== 3 || h.e > node.length) return null;
    const r = document.createRange();
    r.setStart(node, h.s);
    r.setEnd(node, h.e);
    return r;
  };
  if (f.how === 'csv') {
    const box = csvState.shown.scroll, rows = new Map();
    for (const tr of box.querySelectorAll('tbody tr[aria-rowindex]')) rows.set(+tr.getAttribute('aria-rowindex') - 2, tr);
    f.hits.forEach((h, i) => {
      const cell = h.k < 0 ? box.querySelector(`thead .csv-sort[data-col="${h.c}"] .csv-h`) : rows.has(h.k) && rows.get(h.k).cells[h.c + 1];
      const r = cell && range(cell.firstChild, h);
      if (r) out.set(i, r);
    });
  } else {
    const rows = new Map();
    for (const row of $('doc').querySelectorAll('.json-tree .jt-row[data-ptr]')) rows.set(row.dataset.ptr, row);
    f.hits.forEach((h, i) => {
      const row = rows.get(h.ptr), span = row && row.querySelector(h.part === 'key' ? '.jt-key, .jt-index' : '.jt-val');
      const r = span && range(span.firstChild, h);
      if (r) out.set(i, r);
    });
  }
  f.ranges = { keys: [...out.keys()], get: (i) => out.get(i) };
  return f.ranges;
}

/** The match numbers among `ranges` on screen or within a screen of it, found by their position (matches run top to bottom). */
function visibleMatches(ranges) {
  const idx = ranges.keys;
  if (idx.length <= FIND_PAINT) return idx;
  const rect = (i) => ranges.get(idx[i]).getBoundingClientRect();
  let lo = 0, hi = idx.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (rect(mid).bottom < -innerHeight) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = lo; i < idx.length && out.length < FIND_PAINT && rect(i).top <= 2 * innerHeight; i++) out.push(idx[i]);
  return out;
}

function paintFind() {
  const ranges = findRanges(), cur = ranges.get(finder.at);
  if (highlights) {
    const { all, cur: one } = findMarks;
    all.clear();
    one.clear();
    for (const i of visibleMatches(ranges)) if (i !== finder.at) all.add(ranges.get(i));
    if (cur) one.add(cur);
    highlights.set('sb-find', all);
    highlights.set('sb-find-cur', one);
  }
  return cur;
}

function findLabel() {
  if (finder.goto) { findBar.removeAttribute('data-none'); $('find-count').textContent = `of ${(+current.pages || 0).toLocaleString()}`; return; }
  const n = finder.hits.length, more = finder.more ? '+' : '';
  findBar.toggleAttribute('data-none', !!finder.q && !n);
  $('find-count').textContent = !finder.q ? '' : !n ? 'No matches'
    : finder.at < 0 ? `${n.toLocaleString()}${more} ${n === 1 ? 'match' : 'matches'}` : `${(finder.at + 1).toLocaleString()} of ${n.toLocaleString()}${more}`;
}

/** Opens a JSON match's ancestors and shows enough of each to reach it; whether the tree must be drawn again. */
function jsonReveal(m, ptr) {
  let v = m.value, at = '', changed = false;
  for (const part of ptr.split('/').slice(1)) {
    if (!m.open.has(at)) { m.open.add(at); changed = true; }
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    const i = Array.isArray(v) ? +key : Object.keys(v).indexOf(key);
    if (i >= (m.more.get(at) || JSON_CHUNK)) { m.more.set(at, Math.ceil((i + 1) / JSON_CHUNK) * JSON_CHUNK); changed = true; }
    v = v[key];
    at = `${at}/${part}`;
  }
  return changed;
}

/** Scrolls a windowed table to a match's row, draws the rows now in view, and puts the row a third of the way down. */
function csvReveal(m, h) {
  const { scroll, draw: rows } = m.shown;
  if (!scroll.isConnected) return;
  const r0 = scroll.getBoundingClientRect();
  if (r0.top < 0 || r0.bottom > innerHeight) scroll.scrollIntoView({ block: 'nearest' });
  if (h.k < 0) { scroll.scrollTop = 0; rows(); return; }
  const head = scroll.querySelector('thead'), headH = head ? head.getBoundingClientRect().height : 0;
  const tr = () => scroll.querySelector(`tbody tr[aria-rowindex="${h.k + 2}"]`);
  if (!tr()) { scroll.scrollTop = Math.max(0, headH + h.k * (m.rowH || 26) - scroll.clientHeight / 3); rows(); }
  const t = tr();
  if (!t) return;
  const b = t.getBoundingClientRect(), s = scroll.getBoundingClientRect();
  if (b.top < s.top + headH || b.bottom > s.bottom) { scroll.scrollTop += b.top - s.top - headH - (s.height - headH) / 3; rows(); }
}

/** Scrolls a match into view: sideways in a box that scrolls on its own (code, a table, the tree), then the page. */
function revealRange(r) {
  const node = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
  // A match inside a folded callout or a closed <details> is shown by opening it.
  for (let d = node && node.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) d.open = true;
  if (!r.getClientRects().length) return;
  const box = node && node.closest('.code-view, .csv-scroll, .json-tree, #doc > table');
  let b = r.getBoundingClientRect();
  // A long Markdown table scrolls in its own box.
  if (box && box.matches('table') && box.scrollHeight > box.clientHeight + 1) {
    const bb = box.getBoundingClientRect();
    if (b.top < bb.top + 40 || b.bottom > bb.bottom - 8) { box.scrollTop += b.top - bb.top - bb.height / 3; b = r.getBoundingClientRect(); }
  }
  if (box && box.scrollWidth > box.clientWidth) {
    const bb = box.getBoundingClientRect(), side = box.querySelector(':scope > .gutter, th.rn');
    const left = bb.left + (side ? side.getBoundingClientRect().width : 0);
    if (b.left < left + 8 || b.right > bb.right - 8) { box.scrollLeft += b.left - left - (bb.right - left) / 3; b = r.getBoundingClientRect(); }
  }
  if (b.top < 96 || b.bottom > innerHeight - 24) window.scrollBy({ top: b.top - Math.max(96, innerHeight / 3), behavior: 'instant' });
}

/** Makes match `i` (wrapping around) current, scrolls to it and draws the matches. */
function findGo(i) {
  const f = finder, n = f.hits.length;
  if (!n) return findLabel();
  f.at = ((i % n) + n) % n;
  if (f.how === 'native') { post({ type: 'nativeFindGo', path: current.path, i: f.at }); return findLabel(); }
  const h = f.hits[f.at];
  if (f.how === 'csv') csvReveal(csvState, h);
  else if (f.how === 'json' && jsonReveal(jsonState, h.ptr)) {
    findQuiet = true;
    try { draw(); } finally { findQuiet = false; }
    f.ranges = null;
  }
  const cur = paintFind();
  if (cur) {
    revealRange(cur);
    if (!highlights) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(cur); }
  }
  findLabel();
}

/** The field's text changed: every key searches at once in a small file; in a large one, once the typing pauses. */
function findInput(q) {
  if (finder.goto) { finder.q = q; return; }
  finder.q = q;
  clearTimeout(findTimer);
  findTimer = 0;
  const run = () => { findTimer = 0; if (!findOpen()) return; findSearch(false); if (finder.at >= 0) findGo(finder.at); else { paintFind(); findLabel(); } };
  // The extension's find in a PDF or RTF document reads the whole of it: once the typing pauses.
  if ((current.text && current.text.length > 256 * 1024) || findHow() === 'native') findTimer = setTimeout(run, 150); else run();
}

function findStep(d) {
  if (!findOpen()) return;
  if (finder.goto) {
    const n = parseInt(finder.q, 10);
    if (n >= 1 && n <= (+current.pages || 0)) post({ type: 'pdfGoTo', path: current.path, page: n });
    closeFind();
    return;
  }
  if (findTimer) {
    clearTimeout(findTimer);
    findTimer = 0;
    findSearch(false);
    if (finder.at >= 0) return findGo(0);
    paintFind();
    return findLabel();
  }
  const n = finder.hits.length;
  if (n) findGo(finder.at < 0 ? (d > 0 ? 0 : n - 1) : finder.at + d);
}

/** After every draw: the matches are found again in what is now on screen, and the current one keeps its number. */
function findAfterDraw() {
  if (!findOpen() || findQuiet) return;
  if (!canFind(current) || (finder.goto && current.view !== 'pdf')) return closeFind();
  if (finder.goto) return;
  findSearch(true);
  paintFind();
  findLabel();
}

/** Shows the find bar; with `keys` its field asks for the writer's key panel (the page itself never has the keyboard). */
function openFind(keys = true, goto = false) {
  if (!canFind(current) || (goto && current.view !== 'pdf')) return false;
  if (editing) stopEditing();
  if (findOpen() && finder.goto !== goto) closeFind();
  if (!findOpen()) {
    finder.goto = goto;
    findField.placeholder = goto ? 'Go to page' : 'Find';
    findField.setAttribute('aria-label', goto ? 'Go to page' : 'Find in this file');
    if (goto) finder.q = '';
    findBar.hidden = false;
    $('find-btn').setAttribute('aria-expanded', 'true');
    if (!pop.hidden) showPopover(false);
    findField.value = finder.q;
    findSearch(false);
    paintFind();
    findLabel();
  }
  // Only a page with the keyboard (a browser) types into the field itself; in the hosts the key panel does.
  if (document.hasFocus()) { findField.focus({ preventScroll: true }); findField.select(); }
  if (keys) beginFind();
  return true;
}

function closeFind() {
  if (!findOpen()) return;
  findBar.hidden = true;
  $('find-btn').setAttribute('aria-expanded', 'false');
  clearTimeout(findTimer);
  findTimer = 0;
  if (filterSession && filterSession.find) endFilter();
  if (document.activeElement === findField) findField.blur();
  if (finder.how === 'native' && !finder.goto && current.path) { nativeFindSeq++; post({ type: 'nativeFindEnd', path: current.path }); }
  if (finder.goto) { finder.q = ''; findField.placeholder = 'Find'; findField.setAttribute('aria-label', 'Find in this file'); }
  Object.assign(finder, { hits: [], at: -1, more: false, index: null, ranges: null, goto: false });
  if (highlights) { findMarks.all.clear(); findMarks.cur.clear(); highlights.delete('sb-find'); highlights.delete('sb-find-cur'); }
}

/** The find field holding the writer's key panel, as the sidebar's filter does: its text comes back through sb.filterText,
 *  ↵ and ⇧↵ (⌘G, ⇧⌘G) through sb.filterKey as next and prev, and Esc closes the bar. */
function beginFind() {
  if (filterSession && filterSession.find) return;
  if (editing || updateBusy) return;
  if (filterSession) endFilter();
  const r = findField.getBoundingClientRect();
  filterSession = { seq: ++filterSeq, find: true };
  findField.classList.add('held');
  post({ type: 'filterBegin', find: true, seq: filterSession.seq, text: findField.value, clickX: r.width / 2, clickY: r.height / 2, width: r.width, height: r.height });
}

findField.addEventListener('input', () => findInput(findField.value));
let findScrollQueued = false;
window.addEventListener('scroll', () => {
  if (findScrollQueued || !findOpen() || finder.hits.length <= FIND_PAINT) return;
  findScrollQueued = true;
  requestAnimationFrame(() => { findScrollQueued = false; if (findOpen()) paintFind(); });
}, { passive: true });
$('find-btn').addEventListener('click', (e) => { if (findOpen()) closeFind(); else openFind(e.isTrusted); });
$('find-next').addEventListener('click', () => findStep(1));
$('kind').addEventListener('click', (e) => { if (e.target.closest('.pdf-page')) { e.preventDefault(); openFind(e.isTrusted, true); } });
$('find-prev').addEventListener('click', () => findStep(-1));
$('find-close').addEventListener('click', () => closeFind());

// ---------- copy: the file's text (a Markdown file's source) or the selection; in the panel ⌘C adds the file itself ----------

const copyTimers = new WeakMap();
/** `withFile`: the file goes on the clipboard beside its text, as Finder's ⌘C, where the host can (the Space panel). */
function copyFile(withFile = false) {
  if (!hasText(current) && current.copyable !== true) return false;
  post(withFile ? { type: 'copy', path: current.path, withFile: true } : { type: 'copy', path: current.path });
  return true;
}

/** ⌘C: the selection when there is one, else the file and its text. */
function copyNow() {
  const sel = getSelection().toString();
  if (sel && current.path) { post({ type: 'copy', path: current.path, text: sel }); return true; }
  return copyFile(true);
}

$('copy').addEventListener('click', (e) => { if (e.isTrusted) copyFile(); });

/** ⌥⌘F: the sidebar's filter field takes the keys, as a click in it does. */
function focusFilter() {
  if (editing || updateBusy || !tree.root || !sidebarShown()) return false;
  const r = filterField.getBoundingClientRect();
  beginFilter({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
  return !!filterSession && !filterSession.list && !filterSession.find;
}

/** ⌘F, ⌥⌘F and ⌘C, from the Space helper's panel or from the writer's key panel while spacebar holds the keys. */
function hostCommand(key) {
  if (key === 'find') return openFind();
  if (key === 'filter') return focusFilter();
  if (key === 'copy') return copyNow();
  return false;
}

// The same keys when the page itself has the keyboard (a browser, the test harness): the hosts never give it any.
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || e.ctrlKey) return;
  if (e.metaKey) {
    const k = (e.altKey ? e.code.replace(/^Key/, '') : e.key).toLowerCase();
    let used = false;
    if (k === 'f' && !e.shiftKey) used = e.altKey ? focusFilter() : openFind();
    else if (k === 'g' && !e.altKey && findOpen()) { findStep(e.shiftKey ? -1 : 1); used = true; }
    else if (k === 'c' && !e.altKey && !e.shiftKey && !getSelection().toString() && !(e.target instanceof Element && e.target.closest('input, textarea'))) used = copyFile();
    else if (k === 'z' && !e.altKey && !editing && (e.shiftKey ? canRedo : canUndo) && !(e.target instanceof Element && e.target.closest('input, textarea'))) { post({ type: 'undo', redo: e.shiftKey }); used = true; }
    if (used) e.preventDefault();
    return;
  }
  if (e.target !== findField || e.altKey) return;
  if (e.key === 'Enter') { findStep(e.shiftKey ? -1 : 1); e.preventDefault(); } else if (e.key === 'Escape') { closeFind(); e.preventDefault(); }
});

// ---------- the sidebar's menu: sort order and folders first (panel keys) and hidden files (the settings window's, never the
// page's). Folders first and hidden files show the state in force, which follows Finder until a setting says otherwise. ----------

const sidePop = $('side-pop');
function syncSideMenu() {
  sidePop.querySelectorAll('[data-sort]').forEach((b) => b.setAttribute('aria-checked', String((settings.folderSort || 'name') === b.dataset.sort)));
  $('side-folders').setAttribute('aria-checked', String(settings.listsFoldersFirst === true));
  $('side-hidden').setAttribute('aria-checked', String(settings.listsHidden === true));
}

function showSideMenu(open) {
  if (open) {
    const b = $('side-menu').getBoundingClientRect(), side = $('sidebar').getBoundingClientRect();
    sidePop.style.top = Math.round(b.bottom - side.top + 4) + 'px';
  }
  sidePop.hidden = !open;
  $('side-menu').setAttribute('aria-expanded', String(open));
  if (open) syncSideMenu();
}

$('side-menu').addEventListener('click', (e) => { e.preventDefault(); showSideMenu(sidePop.hidden); });
sidePop.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  e.preventDefault();
  showSideMenu(false);
  if (b.dataset.sort) choose('folderSort', b.dataset.sort);
  else if (b.id === 'side-folders') {
    // The choice leaves Finder's setting behind for either sort; the native side echoes the state in force back.
    const value = settings.listsFoldersFirst === true ? 'never' : 'always';
    post({ type: 'setting', key: 'foldersFirst', value });
    window.sb.applySettings({ ...settings, foldersFirst: value, listsFoldersFirst: value === 'always' });
  } else if (b.id === 'side-hidden') post({ type: 'openSettings', tab: 'folders' });
});
// While the menu is open, a click anywhere else only closes it.
document.addEventListener('click', (e) => {
  if (sidePop.hidden || e.target.closest('#side-pop, #side-menu')) return;
  showSideMenu(false);
  e.preventDefault();
  e.stopPropagation();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sidePop.hidden) { showSideMenu(false); e.preventDefault(); } });

// ---------- the Aa popover (in #toolbar, outside #doc: nothing the document renders can reach these messages) ----------

const pop = $('aa-pop');
$('aa-themes').replaceChildren(...Object.entries(THEMES).map(([id, name]) => {
  const b = el('button', 'swatch');
  Object.assign(b, { type: 'button', title: name });
  b.setAttribute('aria-label', name);
  b.setAttribute('role', 'radio');
  Object.assign(b.dataset, { key: 'theme', value: id, t: id });
  b.append(el('span', 'swatch-dot', 'Aa'));
  return b;
}));

function syncPopover() {
  $('aa-size').textContent = `${settings.fontSize} pt`;
  $('aa-smaller').disabled = settings.fontSize <= 12;
  $('aa-larger').disabled = settings.fontSize >= 24;
  pop.querySelectorAll('[data-key]').forEach((b) => b.setAttribute('aria-checked', String(settings[b.dataset.key] === b.dataset.value)));
  $('aa-theme-name').textContent = THEMES[settings.theme] || '';
  // Wrap applies to a file shown as its text: code, text, logs, and Raw of Markdown, JSON or CSV.
  const wrap = $('aa-wrap');
  wrap.hidden = !document.querySelector('#doc > .viewer > .code-view');
  wrap.querySelectorAll('[data-wrap]').forEach((b) => b.setAttribute('aria-checked', String((b.dataset.wrap === '1') === wrapOn(current))));
}
// The theme under the pointer is named under the swatches; the chosen one otherwise.
$('aa-themes').addEventListener('mouseover', (e) => { const s = e.target.closest('.swatch'); if (s) $('aa-theme-name').textContent = THEMES[s.dataset.value] || ''; });
$('aa-themes').addEventListener('mouseleave', () => { $('aa-theme-name').textContent = THEMES[settings.theme] || ''; });

let updateTimer = 0;
// Asks after 10 s, 30 s, then every minute: an installer that fails at once (offline) frees edits quickly.
let updatePolls = 0;
/** An update has started: the installer quits this preview, so no edit, filter session or task toggle starts meanwhile. */
let updateBusy = false;
function showUpdate(u) {
  const v = u.version, failed = u.state === 'failed', running = u.state === 'started' || u.state === 'inProgress';
  clearTimeout(updateTimer);
  updateBusy = running;
  if (running && editing) stopEditing();
  if (running) endFilter();
  const title = failed ? 'Update failed' : u.state === 'started' ? `Updating to spacebar ${v}…` : u.state === 'inProgress'
    ? `Still updating to spacebar ${v}…` : u.state === 'done' ? `spacebar ${v} is installed` : `spacebar ${v} is available`;
  $('aa-update-title').textContent = title;
  $('aa-update-sub').textContent = failed ? String(u.reason || 'The update did not start.')
    : u.state === 'elsewhere' ? `This copy is in ${u.place}, which Update cannot replace. Get the new version from the release page.`
    : u.state === 'done' ? 'Close this preview and open it again to use it.'
    : HOST === 'panel' ? (running ? 'spacebar closes for a moment while it updates. Press Space again in a few seconds.'
      : 'spacebar closes for a moment while it updates.')
    : running ? 'Quick Look shows an error for a moment while spacebar updates. Press Space again in a few seconds.'
    : 'Quick Look shows an error for a moment while spacebar updates. Press Space again afterwards.';
  $('aa-install').hidden = !(u.state === 'available' || running || (failed && u.retry));
  $('aa-install').disabled = running;
  $('aa-install').textContent = running ? 'Updating…' : 'Update';
  $('aa-copy').hidden = !(failed && u.copy);
  $('aa-update').hidden = false;
  $('aa').dataset.update = '';
  $('upd').title = title;
  $('upd').setAttribute('aria-label', title);
  syncUpdateButton();
  // A successful update quits this preview; one still here after a while asks whether the installer is still running.
  if (u.state === 'started') updatePolls = 0;
  if (running) updateTimer = setTimeout(() => post({ type: 'updateCheck' }), [10000, 30000][updatePolls++] ?? 60000);
}

// What the Aa popover offers for the view on screen: everything for Markdown; text size and theme for the text views, whose code
// and tables follow both; nothing for the rest (an image, a PDF, media, an archive, an info card), where Aa is hidden and an
// update is shown by its own button instead.
const AA_TEXT_VIEWS = new Set(['code', 'text', 'json', 'csv']);
const aaMode = (p) => (isMarkdown(p) ? 'full' : AA_TEXT_VIEWS.has(p.view) ? 'text' : 'none');

function syncAa(p) {
  const mode = aaMode(p);
  $('aa').hidden = mode === 'none';
  if (!pop.hidden && pop.dataset.mode !== 'update' && (mode === 'none' || pop.dataset.mode !== mode)) showPopover(false);
  syncUpdateButton();
}

/** The update's own button, whenever there is an update: Aa stays the appearance popover alone. */
function syncUpdateButton() {
  const b = $('upd'), show = 'update' in $('aa').dataset;
  b.hidden = !show;
  if (!show && !pop.hidden && pop.dataset.mode === 'update') showPopover(false);
}

/** `mode`: 'full', 'text' or 'update' (the update row alone); closing takes none. */
function showPopover(open, mode = aaMode(current)) {
  pop.hidden = !open;
  if (open) pop.dataset.mode = mode;
  $('aa').setAttribute('aria-expanded', String(open && mode !== 'update'));
  $('upd').setAttribute('aria-expanded', String(open && mode === 'update'));
  if (open) syncPopover();
  syncPdf();
}

/** A popover choice: applied here at once, and sent to the native side, which saves it (panel keys only) and echoes it back. */
function choose(key, value) {
  if (settings[key] === value) return;
  post({ type: 'setting', key, value });
  window.sb.applySettings({ ...settings, [key]: value });
}

$('aa').addEventListener('click', () => showPopover(pop.hidden || pop.dataset.mode === 'update'));
$('upd').addEventListener('click', () => showPopover(pop.hidden || pop.dataset.mode !== 'update', 'update'));
pop.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  if (b.id === 'aa-settings') { showPopover(false); post({ type: 'openSettings', tab: 'appearance' }); return; }
  if (b.id === 'aa-install') {
    // The update quits Quick Look: the edit ends first, so its last keys are saved before the writer starts it.
    if (editing) stopEditing();
    endFilter();
    // Busy from the click: native may hold the update for the edit's saves, and refuses toggles meanwhile. Its answer clears it.
    updateBusy = true;
    b.disabled = true;
    post({ type: 'installUpdate' });
    return;
  }
  if (b.id === 'aa-copy') { post({ type: 'copyInstall' }); return; }
  if (b.id === 'aa-notes') { showPopover(false); post({ type: 'releaseNotes' }); return; }
  if (b.dataset.step) choose('fontSize', Math.min(24, Math.max(12, settings.fontSize + Number(b.dataset.step))));
  else if (b.dataset.wrap) choose(wrapKey(current), b.dataset.wrap === '1');
  else if (b.dataset.key) choose(b.dataset.key, b.dataset.value);
});
// While the popover is open, a click anywhere else only closes it (it does not also start an edit or follow a link).
document.addEventListener('click', (e) => {
  if (pop.hidden || e.target.closest('#aa-pop, #aa, #upd')) return;
  showPopover(false);
  e.preventDefault();
  e.stopPropagation();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { showPopover(false); e.preventDefault(); } });
syncPopover();

// A press in the editor places the caret, a second selects a word and a third a line; dragging extends the selection from the
// press by the same unit. The page's own selection stays out of the editor.
const EDITOR_EL = '#doc > .md-editing, #doc pre.text-editing';
let press = null; // { el, seq, text, unit, from, to, down, up, x, y, scroll }

/** The window's rows the document shows: under the toolbar row and above the panel's bottom edge. */
function docRows() {
  return [appChrome() ? 48 : 8, window.innerHeight - 8];
}

/** The editor's offset under a point held inside the editor's visible part, or null where no text is under it. Past an end of
 *  the editor that is on screen, that end; past the window's rows with more editor beyond, the edge row's text. */
function dragOffset(el, x, y) {
  const r = el.getBoundingClientRect(), [top, bottom] = docRows();
  if (y < r.top && r.top >= top) return 0;
  if (y >= r.bottom && r.bottom <= bottom) return editing.text.length;
  const g = el.matches('pre') && el.parentElement.querySelector(':scope > .gutter');
  const left = Math.max(r.left, g ? g.getBoundingClientRect().right : 0, 0), right = Math.min(r.right, window.innerWidth);
  return editorOffset(el, Math.min(Math.max(x, left + 1), right - 1), Math.min(Math.max(y, Math.max(r.top, top) + 1), Math.min(r.bottom, bottom) - 1), null);
}

function unitAt(unit, at) {
  return unit === 'line' ? lineAt(editing.text, at) : unit === 'word' ? wordAt(editing.text, at) : [at, at];
}

/** Ends a drag: the button may never come up where the page sees it (the window loses focus, the panel goes) and the text it
 *  measured may have changed under it. */
function endDrag() {
  if (!press) return;
  press.down = false;
  cancelAnimationFrame(press.scroll);
  press.scroll = 0;
}
window.addEventListener('blur', endDrag);
document.addEventListener('visibilitychange', () => { if (document.hidden) endDrag(); });
document.addEventListener('pointercancel', endDrag);

function pressSelect(at) {
  if (at === null) return;
  if (editing.text !== press.text) { endDrag(); return; }
  const [a, b] = unitAt(press.unit, at);
  const start = Math.min(a, press.from), end = Math.max(b, press.to);
  editing.anchor = start < press.from ? press.to : press.from;
  if (start !== editing.selStart || end - start !== editing.selLen) select(start, end - start);
}

/** While the button is held past the top or bottom row, the page scrolls toward the pointer, faster the farther it is, and the
 *  selection follows the text that comes into view. */
function dragScroll() {
  press.scroll = 0;
  if (!press.down || !editing || editing.seq !== press.seq || editing.text !== press.text || !press.el.isConnected) return;
  const [top, bottom] = docRows(), d = press.y < top ? press.y - top : press.y > bottom ? press.y - bottom : 0;
  if (!d) return;
  const was = window.scrollY;
  window.scrollBy({ top: Math.sign(d) * Math.min(60, 2 + Math.abs(d) / 2), behavior: 'instant' });
  if (window.scrollY === was) return;
  pressSelect(dragOffset(press.el, press.x, press.y));
  press.scroll = requestAnimationFrame(() => press && dragScroll());
}

document.addEventListener('mousedown', (e) => {
  const el = editing && e.target.closest(EDITOR_EL);
  endDrag();
  press = null;
  if (!el) return;
  e.preventDefault();
  if (e.button !== 0 || e.ctrlKey) return;
  const at = editorOffset(el, e.clientX, e.clientY);
  const unit = e.detail >= 3 ? 'line' : e.detail === 2 ? 'word' : 'char';
  let [from, to] = unitAt(unit, at);
  if (e.shiftKey) {
    const s = editing.selStart, t = s + editing.selLen;
    from = to = editing.anchor === s || editing.anchor === t ? editing.anchor : Math.abs(at - s) > Math.abs(at - t) ? s : t;
  }
  press = { el, seq: editing.seq, text: editing.text, unit, from, to, down: true, up: null, x: e.clientX, y: e.clientY, scroll: 0 };
  pressSelect(at);
});
document.addEventListener('mousemove', (e) => {
  if (!press || !press.down) return;
  if (!(e.buttons & 1) || !editing || editing.seq !== press.seq || editing.text !== press.text || !press.el.isConnected) { endDrag(); return; }
  Object.assign(press, { x: e.clientX, y: e.clientY });
  pressSelect(dragOffset(press.el, e.clientX, e.clientY));
  if (!press.scroll) dragScroll();
});
document.addEventListener('mouseup', (e) => { if (press && press.down) Object.assign(press, { down: false, up: e.timeStamp }); });

document.addEventListener('dblclick', (e) => {
  const gt = e.target.closest('#doc a.gt');
  if (gt && gridShown()) { e.preventDefault(); gridOpen(gt.dataset.path); return; }
  if (press && press.unit !== 'char') { e.preventDefault(); return; }
  const el = e.target.closest(EDITOR_EL);
  if (!editing || !el) return;
  e.preventDefault();
  const [a, b] = wordAt(editing.text, editorOffset(el, e.clientX, e.clientY));
  select(a, b - a);
});

document.addEventListener('click', (e) => {
  const tClick = performance.timeOrigin + e.timeStamp;
  clearTimeout(fenceTimer);
  // The press already placed the caret or selection, and a drag out of the editor ends wherever the pointer is let go.
  if (press && press.up !== null && e.timeStamp - press.up < 500) { press.up = null; if (editing && editing.seq === press.seq) return; }
  // The chrome around the document ends an edit like a click on the page's margin does; hiding or resizing the sidebar
  // only changes the layout, so the edit stays open.
  if (editing && e.target.closest('#sidebar, #crumbs, #toolbar, #toc') && !e.target.closest('#side-resize')) stopEditing();
  const toc = e.target.closest('#toc a');
  if (toc) {
    e.preventDefault();
    const h = tocTargets[+toc.dataset.toc];
    if (h && h.isConnected) h.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
    return;
  }
  if (e.target === filterField) { if (e.isTrusted) beginFilter(e); return; }
  if (e.target === findField) { if (e.isTrusted) beginFind(); return; }
  if (e.target.closest('#side-title') && tree.root && !tree.selection) { e.preventDefault(); peek(false); post({ type: 'overview' }); return; }
  const row = e.target.closest('#side-list a.row');
  if (row) {
    e.preventDefault();
    arcFocus = false;
    cursor = row.dataset.path;
    sideOwed = '';
    keyed.clear();
    markCursor();
    // The cursor's ring is for the keys; a click shows only the highlight.
    $('side-list').classList.remove('keyed');
    const at = row.getBoundingClientRect();
    let opening = false;
    if (row.dataset.dir) toggleFolder(row.dataset.path);
    else if (!row.classList.contains('broken')) {
      peek(false);
      if (openHit(row.dataset.path) || row.dataset.path !== current.path) { post({ type: 'open', path: row.dataset.path }); opening = true; }
    }
    // The row clicked is lit at once, as the keys light theirs; the highlight of the file on screen goes when it does.
    $('side-list').classList.toggle('clicked', opening);
    sideClicked = opening ? row.dataset.path : '';
    if (e.isTrusted) beginListKeys(e, at);
    return;
  }
  if (e.target.closest('#crumbs .crumb-back')) { e.preventDefault(); if (e.isTrusted) archiveBack(); return; }
  const crumb = e.target.closest('#crumbs button.crumb[data-path]');
  if (crumb) { e.preventDefault(); crumbGo(crumb.dataset.path); return; }
  if (e.target.closest('#sidebar, #crumbs')) return;
  // An archive's row opens its file or folder from anywhere on it, as its name does; a press that moved (a drag, a selection)
  // opens nothing.
  const arcRow = !arcPress || Math.hypot(e.clientX - arcPress[0], e.clientY - arcPress[1]) < 4 ? e.target.closest('#doc .viewer-archive tbody tr') : null;
  const act = e.target.closest('#doc .viewer [data-action]') || (arcRow && arcRow.querySelector('button.arc-entry, button.arc-dir'));
  if (act) { e.preventDefault(); if (editing && editing.whole) stopEditing(); viewerAction(act, e); return; }
  const fv = e.target.closest('#doc .ov-views button');
  if (fv) { e.preventDefault(); choose(viewKey(current), fv.dataset.folderView); return; }
  const gt = e.target.closest('#doc a.gt');
  if (gt) {
    e.preventDefault();
    if (!gridShown()) return;
    gridSelect(gt.dataset.path, false);
    if (e.isTrusted) beginGridKeys(e, gt.getBoundingClientRect());
    return;
  }
  const ov = e.target.closest('#doc .overview a.ov-row');
  if (ov) {
    e.preventDefault();
    if (ov.dataset.dir) revealFolder(ov.dataset.path);
    else if (!ov.classList.contains('broken') && ov.dataset.path !== current.path) post({ type: 'open', path: ov.dataset.path });
    return;
  }
  const wl = e.target.closest('#doc a.wikilink');
  if (wl) { e.preventDefault(); followWiki(wl); return; }
  const a = e.target.closest('a[href], a[*|href]');
  const href = a && (a.getAttribute('href') ?? a.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
  if (a && href && !href.startsWith('#')) { e.preventDefault(); post({ type: 'link', href: new URL(href, document.baseURI).href }); return; }
  if (a && href && href.length > 1 && a.closest('#doc')) { e.preventDefault(); inPageLink(href.slice(1)); return; }
  // An embedded note is another file: it is read here, never edited.
  if (e.target.closest('#doc .wl-embed')) return;
  const el = e.target.closest(EDITOR_EL);
  if (editing && el) { if (e.detail < 2 && !e.ctrlKey) select(editorOffset(el, e.clientX, e.clientY), 0); return; }
  if (a || e.target.closest('input, button, summary, #toolbar') || getSelection().toString()) return;
  const text = e.target.closest('#doc pre.code[data-file-text]');
  if (text && settings.inlineEditing && current.editable === true && (!isMarkdown(current) || rawOn(current))) { beginTextEdit(text, e, tClick); return; }
  const block = e.target.closest('#doc > [data-src]');
  if (block && settings.inlineEditing && !current.entry) {
    // Code is selected with a double or triple click as often as it is edited: a fence's edit waits out a second click.
    if (block.matches('.blk') && block.querySelector(':scope > pre:not(.mermaid)')) {
      // Kept relative to the block, so a scroll meanwhile still puts the caret where the click was.
      const b0 = block.getBoundingClientRect(), dx = e.clientX - b0.left, dy = e.clientY - b0.top;
      if (e.detail < 2) fenceTimer = setTimeout(() => {
        if (!block.isConnected || getSelection().toString()) return;
        const b1 = block.getBoundingClientRect();
        beginEdit(block, { clientX: b1.left + dx, clientY: b1.top + dy }, tClick);
      }, FENCE_WAIT);
      return;
    }
    beginEdit(block, e, tClick);
  } else if (editing) stopEditing();
});
let fenceTimer = 0;
const FENCE_WAIT = 350;
document.addEventListener('mousedown', (e) => { if (e.detail > 1) clearTimeout(fenceTimer); }, true);

// Once per install, the first time the pointer rests on text that a click edits: a small tip says so.
let tipTimer = 0;
$('doc').addEventListener('mouseover', (e) => {
  if (settings.editHintShown || !settings.inlineEditing || editing || current.entry || !$('edit-tip').hidden) return;
  const t = e.target.closest('#doc > [data-src]:not(.md-editing)')
    || (current.editable === true && (!isMarkdown(current) || rawOn(current)) && e.target.closest('#doc pre.code[data-file-text]'));
  if (!t) return;
  const tip = $('edit-tip'), r = t.getBoundingClientRect();
  tip.hidden = false;
  tip.style.left = `${Math.max(8, Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${r.top > 48 ? r.top - tip.offsetHeight - 6 : Math.min(e.clientY + 18, window.innerHeight - tip.offsetHeight - 8)}px`;
  choose('editHintShown', true);
  const hide = () => { tip.hidden = true; clearTimeout(tipTimer); t.removeEventListener('mouseleave', hide); };
  t.addEventListener('mouseleave', hide);
  tipTimer = setTimeout(hide, 5000);
});

/** A click outside every block ends the edit; native saves what the writer still holds and re-renders. */
function stopEditing() {
  clearTimeout(fenceTimer);
  const seq = editing.seq;
  endTextEditing();
  draw();
  post({ type: 'editStop', seq });
}

document.addEventListener('change', (e) => {
  const box = e.target;
  if (!box.matches('input[type=checkbox][data-line]') || !settings.taskToggles || current.entry) return;
  if (updateBusy) { box.checked = !box.checked; window.sb.status('Updating…'); return; }
  // Keep the page's copy in step: a push of the saved text is skipped while a block is being edited.
  let line = +box.dataset.line;
  const ed = editorEl();
  if (editing && ed) { const [es, ee] = ed.dataset.src.split(',').map(Number); if (line >= ee) line += editing.lines - (ee - es); }
  const lines = current.text.split('\n');
  const text = lines[line];
  if (lines[line] !== undefined) { lines[line] = lines[line].replace(/\[[ xX]\]/, box.checked ? '[x]' : '[ ]'); current.text = lines.join('\n'); }
  post({ type: 'toggle', path: current.path, line, text, checked: box.checked, ver: docVer });
});

/** A wikilink: the file the extension resolved it to, opened in the panel (at its heading), or a heading of this document. */
function followWiki(a) {
  const t = a.dataset.wl || '', h = a.dataset.wlH || '';
  const r = t ? wikiTarget(t) : null;
  if (!t || (r && r.path === current.path)) { if (h) scrollToHeading(h, true); return; }
  if (!r) {
    window.sb.status(current.linksReady === false ? 'Still indexing this folder…'
      : current.linksComplete === false ? `“${plainName(t)}” was not found in the part of this folder that was indexed`
      : `Nothing named “${plainName(t)}” in ${plainName(tree.name || 'this folder')}`);
    return;
  }
  peek(false);
  post(h ? { type: 'open', path: r.path, anchor: h } : { type: 'open', path: r.path });
}

// The toolbar's Open button; a file's Open or Reveal is posted only for a real click, and the extension checks it again.
$('edit').addEventListener('click', (e) => {
  if (isMarkdown(current)) { post({ type: 'edit', path: current.path }); return; }
  const a = $('edit').dataset.action;
  if ((a === 'openFile' || a === 'reveal' || a === 'revealFolder') && e.isTrusted && current.path) post({ type: a, path: current.path });
});

// ---------- Open With: the apps the writer offers for the file on screen, asked for when the chevron is clicked ----------

const owPop = $('ow-pop');
function showOpenWith(open) {
  owPop.hidden = !open;
  $('open-with').setAttribute('aria-expanded', String(open));
  if (!open) { owPop.replaceChildren(); delete owPop.dataset.path; }
}
$('open-with').addEventListener('click', (e) => {
  if (!owPop.hidden) return showOpenWith(false);
  if (!e.isTrusted || !current.path) return;
  owPop.dataset.path = current.path;
  post({ type: 'openWithList', path: current.path });
});
Object.assign(window.sb, {
  /** The writer's answer: [{ id, name, icon }], the default app first; empty when nothing but spacebar may open the file. */
  openWithApps(m) {
    if (!m || m.path !== current.path || current.entry || owPop.dataset.path !== m.path) return;
    const apps = Array.isArray(m.apps) ? m.apps.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string') : [];
    const item = (a, i) => {
      const b = el('button', null);
      Object.assign(b, { type: 'button', title: a.name });
      b.setAttribute('role', 'menuitem');
      b.dataset.app = a.id;
      if (typeof a.icon === 'string' && a.icon.startsWith('data:image/png;base64,')) { const img = el('img'); img.src = a.icon; img.alt = ''; b.append(img); }
      b.append(el('span', null, a.name));
      if (a.default === '1') b.append(el('span', 'ow-default', '(default)'));
      return b;
    };
    const rows = apps.map(item);
    if (rows.length > 1 && apps[0].default === '1') rows.splice(1, 0, el('div', 'ow-sep'));
    owPop.replaceChildren(...(rows.length ? rows : [el('div', 'ow-none', 'No other app may open this file')]));
    showOpenWith(true);
  },
});
owPop.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-app]');
  if (!b || !e.isTrusted) return;
  const path = owPop.dataset.path;
  showOpenWith(false);
  if (path && path === current.path) post({ type: 'openWith', path, app: b.dataset.app });
});
// While the menu is open, a click anywhere else only closes it.
document.addEventListener('click', (e) => {
  if (owPop.hidden || e.target.closest('#ow-pop, #open-with')) return;
  showOpenWith(false);
  e.preventDefault();
  e.stopPropagation();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !owPop.hidden) { showOpenWith(false); e.preventDefault(); } });

// ---------- Esc in the Space panel: the helper closes the panel with it unless the page says one of these is open ----------

const POPOVERS = [owPop, sidePop, pop, findBar];
/** Closes the topmost open popover (Open With, the sort menu, Aa, then the find bar); false when none was open. */
function closePopover() {
  if (!owPop.hidden) showOpenWith(false);
  else if (!sidePop.hidden) showSideMenu(false);
  else if (!pop.hidden) showPopover(false);
  else if (findOpen()) closeFind();
  else return false;
  return true;
}
if (HOST === 'panel') {
  let said = null;
  const say = () => { const open = POPOVERS.some((p) => !p.hidden); if (open !== said) { said = open; post({ type: 'popover', open }); } };
  const watch = new MutationObserver(say);
  for (const p of POPOVERS) watch.observe(p, { attributes: true, attributeFilter: ['hidden'] });
  say();
}

// ---------- dragging a file out of the Space panel: the page names the row, and the viewer starts a native file drag ----------

// Rows are links: WebKit would drag their "#" as a URL. In the panel a press that moves on a file row (a search result too), an
// overview row, a grid tile or the toolbar's kind asks the viewer to drag that file out; the viewer checks the file and that the
// button is still down. A file inside an archive is not on disk, so its kind drags nothing.
document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('#side-list a.row, #doc .overview a.ov-row, #doc .ov-grid a.gt, #kind')) e.preventDefault(); });
if (HOST === 'panel') {
  let press = null, dragged = 0;
  const source = (t) => {
    const row = t.closest('#side-list a.row.file:not(.broken), #doc .overview a.ov-row:not(.ov-dir):not(.broken), #doc .ov-grid a.gt');
    if (row) return row.dataset.path;
    return t.closest('#kind') && !t.closest('.pdf-page') && current.path && !current.entry && !['overview', 'loading'].includes(current.view) ? current.path : null;
  };
  document.addEventListener('pointerdown', (e) => {
    const path = e.button === 0 && e.isTrusted && !editing && e.target.closest ? source(e.target) : null;
    press = path ? { path, x: e.clientX, y: e.clientY } : null;
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!press || !e.isTrusted) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) return;
    post({ type: 'dragOut', path: press.path });
    press = null;
    dragged = performance.now();
  }, true);
  document.addEventListener('pointerup', () => { press = null; }, true);
  // The press a drag began with ends in no click: the mouse-up WebKit is handed when the drag is over must not open the row.
  document.addEventListener('click', (e) => {
    if (dragged && (!ended || performance.now() - ended < 1000)) { e.preventDefault(); e.stopPropagation(); }
    dragged = 0;
    ended = 0;
  }, true);
  let ended = 0;
  window.sb.dragOutEnded = () => { press = null; ended = performance.now(); };
}

post({ type: 'ready' });
