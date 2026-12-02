#!/usr/bin/env python3
"""Themes and settings in the page on its own, outside Quick Look: Preview/web in the offscreen WKWebView harness
(test/web/main.swift, built with the extension's SchemeHandler and document-start settings script) against a scratch
SPACEBAR_SUPPORT_DIR. Checks every built-in theme in light and dark, the no-flash document-start script, a live settings switch
during an inline edit, selecting in the editor with the mouse (drag, double- and triple-click, shift-click), the Aa popover, front matter, the table of contents, reading stats, mermaid re-theming, user themes and
custom.css, and that the `user` host serves nothing but those. Saves screenshots to docs/evidence/themes/."""
import json, os, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'Preview', 'web')
SHOTS = os.path.join(ROOT, 'docs', 'evidence', 'themes')
THEMES = ['apple', 'github', 'paper', 'solarized', 'nord', 'contrast']


class Page:
    """The harness in stdin mode: one command in, one JSON line out."""

    def __init__(self, host='quicklook'):
        self.out = tempfile.mkdtemp(prefix='spacebar-webthemes-')
        self.support = os.path.join(self.out, 'support')
        os.makedirs(os.path.join(self.support, 'themes'))
        exe = os.path.join(self.out, 'webcheck')
        subprocess.run(['xcrun', 'swiftc', '-swift-version', '5', '-O', '-target', 'arm64-apple-macos13.0',
                        os.path.join(ROOT, 'test', 'web', 'main.swift'), os.path.join(ROOT, 'test', 'offscreen.swift'), os.path.join(ROOT, 'Shared', 'Settings.swift'),
                        os.path.join(ROOT, 'Shared', 'WebShell.swift'),
                        os.path.join(ROOT, 'Shared', 'FolderListing.swift'), os.path.join(ROOT, 'Shared', 'ArchiveListing.swift'), os.path.join(ROOT, 'Shared', 'FolderScan.swift'), os.path.join(ROOT, 'Shared', 'LinkPolicy.swift'), os.path.join(ROOT, 'Preview', 'PDFPane.swift'),
                        os.path.join(ROOT, 'Preview', 'Gestures.swift'), os.path.join(ROOT, 'Preview', 'Thumbnail.swift'), os.path.join(ROOT, 'Preview', 'ImagePane.swift'),
                        os.path.join(ROOT, 'test', 'nsevents.swift'), '-o', exe], check=True)
        # Finder's preferences come from a plist a test may write beside the support folder; absent, the sidebar sees Finder's defaults.
        self.finder_plist = os.path.join(self.out, 'finder.plist')
        self.proc = subprocess.Popen([exe, WEB], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                                     env=dict(os.environ, SPACEBAR_SUPPORT_DIR=self.support, SPACEBAR_PAGE_HOST=host, SPACEBAR_FINDER_PLIST=self.finder_plist))
        self.logs = []

    def cmd(self, c):
        self.proc.stdin.write(json.dumps(c) + '\n')
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError(f'harness exited during {c[:80]}')
        r = json.loads(line)
        self.logs += [m.get('msg', '') for m in r['messages'] if m.get('type') == 'log']
        return r

    def js(self, expr):
        """Evaluates an expression; objects come back through JSON."""
        r = self.cmd('@eval:JSON.stringify((() => { ' + expr + ' })())')['result']
        return json.loads(r) if isinstance(r, str) and not r.startswith('ERR') else r

    def apply(self, **kw):
        return self.cmd('@apply:' + json.dumps(kw))

    def render(self, path):
        return self.cmd('@render:' + path)

    def close(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=20)


# Resolved colours of the current page: page background and text, the accent, and code token colours.
COLOURS = """
  const probe = (css) => { const s = document.createElement('span'); s.style.color = css; document.body.append(s);
    const c = getComputedStyle(s).color; s.remove(); return c; };
  const tok = (cls) => { const n = document.querySelector('#doc .' + cls); return n ? getComputedStyle(n).color : null; };
  return { bg: getComputedStyle(document.documentElement).backgroundColor, fg: getComputedStyle(document.body).color,
    accent: probe('var(--accent)'), link: probe('var(--link)'), sysAccent: probe('-apple-system-control-accent'),
    keyword: tok('hljs-keyword'), string: tok('hljs-string'), title: tok('hljs-title'),
    pre: getComputedStyle(document.querySelector('#doc pre:not(.mermaid)')).backgroundColor,
    theme: document.documentElement.dataset.theme };
"""

# WCAG contrast of every text colour against what it is drawn on, per theme and appearance. Colours are resolved by the page
# (var(), color-mix(), system colours, relative colours) and composited on a canvas, layer by layer, as they are painted.
TOKENS = ['fg', 'keyword', 'string', 'comment', 'number', 'title', 'type', 'attr', 'builtin', 'meta', 'variable', 'addition', 'deletion']
HELPERS = """
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const val = (ctx, css) => { const s = document.createElement('span'); s.style.color = css; ctx.append(s); const c = getComputedStyle(s).color; s.remove(); return c; };
  const paint = (layers) => { cx.globalCompositeOperation = 'copy'; cx.fillStyle = '#000'; cx.fillRect(0, 0, 1, 1);
    cx.globalCompositeOperation = 'source-over';
    // A colour the canvas cannot parse leaves the sentinel in place; that fails the check instead of painting black.
    for (const c of layers) { cx.fillStyle = '#010203'; cx.fillStyle = c; if (cx.fillStyle === '#010203') return null; cx.fillRect(0, 0, 1, 1); }
    return [...cx.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
  const lum = (p) => { const [r, g, b] = p.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const root = document.documentElement, bar = document.getElementById('toolbar');
  const measure = (ctx, fg, under) => { const bg = under.map((v) => val(ctx, v)), text = val(ctx, fg);
    const t = paint([...bg, text]), b = paint(bg);
    return { text, bg: bg.join(' + '), ratio: t && b ? Math.round(ratio(t, b) * 100) / 100 : 0 }; };
"""
CONTRAST = HELPERS + """
  const out = [];
  const pair = (name, ctx, fg, under) => out.push({ name, ...measure(ctx, fg, under) });
  const B = 'var(--bg)';
  pair('fg/bg', root, 'var(--fg)', [B]);
  pair('fg/code-bg', root, 'var(--fg)', [B, 'var(--code-bg)']);
  pair('muted/bg', root, 'var(--muted)', [B]);
  pair('muted/code-bg', root, 'var(--muted)', [B, 'var(--code-bg)']);
  pair('quote/bg', root, 'var(--quote)', [B]);
  pair('link/bg', root, 'var(--link)', [B]);
  for (const t of TOKENS) {
    pair(`hl-${t}/hl-bg`, root, `var(--hl-${t})`, [B, 'var(--hl-bg)']);
    pair(`hl-${t}/code-bg`, root, `var(--hl-${t})`, [B, 'var(--code-bg)']);
    if (t === 'addition' || t === 'deletion') pair(`hl-${t}/tinted`, root, `var(--hl-${t})`, [B, 'var(--hl-bg)', `color-mix(in srgb, var(--hl-${t}) 10%, transparent)`]);
  }
  pair('toolbar muted/bg', bar, 'var(--ui-muted)', [B]);
  pair('toolbar fg/button', bar, 'var(--ui-fg)', [B, 'var(--ui-bg)']);
  pair('popover muted/segment', bar, 'var(--ui-muted)', [B, 'var(--ui-pop)', 'var(--ui-seg)']);
  pair('popover fg/popover', bar, 'var(--ui-fg)', [B, 'var(--ui-pop)']);
  return out;
""".replace('TOKENS', json.dumps(TOKENS))

# The floating Copy button's icon on the button, as each is painted over the page (WCAG 1.4.11: 3:1 for a control).
COPY_CONTRAST = HELPERS + """
  const b = document.getElementById('copy'), cs = getComputedStyle(b);
  return measure(root, cs.color, ['var(--bg)', cs.backgroundColor]);
"""

# The Apple link under other system accent colours (the macOS accent palette), through the same relative-colour clamp.
ACCENTS = ['#007aff', '#953d96', '#f74f9e', '#e0383e', '#f7821b', '#ffc600', '#62ba46', '#8c8c8c']
ACCENT_LINKS = HELPERS + """
  const out = {};
  for (const a of ACCENTS) { root.style.setProperty('--sys-accent', a); out[a] = measure(root, 'var(--link)', ['var(--bg)']).ratio; }
  root.style.removeProperty('--sys-accent');
  return out;
"""

# A missing image's Reveal folder button, in the placeholder as imageFailed draws it, over the page (WCAG 1.4.3: 4.5:1). With
# ACCENTS, the Apple theme's link colour under every system accent colour.
REVEAL_CONTRAST = HELPERS + """
  const p = document.getElementById('doc').appendChild(el('p')), box = p.appendChild(el('span', 'img-missing'));
  const b = box.appendChild(el('span', 'img-missing-text')).appendChild(el('span', 'img-missing-why')).appendChild(el('button', 'img-reveal', 'Reveal folder'));
  const one = () => measure(root, getComputedStyle(b).color, ['var(--bg)', getComputedStyle(box).backgroundColor]);
  const out = { base: one() };
  for (const a of ACCENTS) { root.style.setProperty('--sys-accent', a); out[a] = one().ratio; }
  root.style.removeProperty('--sys-accent');
  p.remove();
  return out;
"""

# Links in running text: underlined (WCAG 1.4.1, not colour alone), with an underline that stands out from the page.
LINK_CUE = HELPERS + """
  return [...document.querySelectorAll('#doc :is(p, li) a[href]:not(.unresolved)')].map((a) => { const cs = getComputedStyle(a);
    return [a.textContent, cs.textDecorationLine, measure(a, cs.textDecorationColor, ['var(--bg)']).ratio]; })
    .filter(([, line, r]) => !line.includes('underline') || r < 1.5);
"""

# Each task checkbox's accessible name: the text its aria-labelledby points at, which must be its item's text.
TASK_NAMES = """const boxes = [...document.querySelectorAll('#doc li.task input[type=checkbox]')];
  const ids = boxes.map((b) => b.getAttribute('aria-labelledby'));
  return { n: boxes.length, unique: new Set(ids).size === ids.length && !ids.includes(null),
    names: boxes.map((b, i) => [(document.getElementById(ids[i]) || {}).textContent || '', b.closest('li').textContent.trim()]) };"""


MERMAID_FILL = """
  const n = document.querySelector('#doc pre.mermaid svg .node rect, #doc pre.mermaid svg .node polygon, #doc pre.mermaid svg .node path');
  const e = document.querySelector('#doc pre.mermaid svg .flowchart-link, #doc pre.mermaid svg path.path');
  return { svgs: document.querySelectorAll('#doc pre.mermaid svg').length, fill: n && getComputedStyle(n).fill,
           stroke: n && getComputedStyle(n).stroke, edge: e && getComputedStyle(e).stroke };
"""

# Samples every diagram at each DOM mutation (before the page can paint it) and at each animation frame, until __mm.stop.
MM_SAMPLER = """
  const hash = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };
  const mm = window.__mm = { samples: [], stop: false };
  const sample = (when) => {
    const stage = document.getElementById('mm-stage');
    const strays = [...document.querySelectorAll('[id^="dsb-mermaid"], [id^="dmermaid"], [id^="isb-mermaid"]')].filter((e) => !e.closest('#mm-stage')).length;
    for (const n of document.querySelectorAll('#doc pre.mermaid')) {
      const cs = getComputedStyle(n), svg = n.querySelector(':scope > svg'), r = n.getBoundingClientRect();
      const text = [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join('').trim();
      mm.samples.push({ when, text: !!text && cs.visibility === 'visible' && cs.opacity !== '0' && !/, 0\\)$/.test(cs.color),
        wait: n.classList.contains('mm-wait'), svg: svg ? hash(svg.outerHTML) : null, laid: svg ? !!svg.getAttribute('viewBox') && svg.getBoundingClientRect().height > 0 : null,
        anim: svg ? getComputedStyle(svg).animationName : null, h: Math.round(r.height), strays,
        stageOff: !stage || (stage.getBoundingClientRect().right <= 0 && getComputedStyle(stage).visibility === 'hidden') });
    }
  };
  new MutationObserver(() => { if (!mm.stop) sample('mutation'); }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
  const frame = () => { if (mm.stop) return; sample('frame'); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  return true;
"""
MM_STOP = "window.__mm.stop = true; return window.__mm.samples"

# The update row's shown parts, each inside the popover's padding and none clipped or wrapped past its box.
UPDATE_FIT = """const pop = document.getElementById('aa-pop').getBoundingClientRect(), bad = [], shown = [];
  for (const e of document.querySelectorAll('#aa-update > *')) {
    if (e.hidden) continue;
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    shown.push(e.id);
    if (e.scrollWidth > e.clientWidth || r.left < pop.left + 11 || r.right > pop.right - 11 || (e.tagName === 'BUTTON' && r.height > parseFloat(cs.fontSize) * 2.5))
      bad.push([e.id, e.textContent, Math.round(r.width), e.scrollWidth, e.clientWidth]);
  }
  return { bad, shown, button: !document.getElementById('upd').hidden };"""
CLICK = """(sel) => { const t = document.querySelector(sel); if (!t) return false; const r = t.getBoundingClientRect();
  for (const type of ['mouseover', 'mousedown', 'mouseup', 'click'])
    t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: r.left + 3, clientY: r.top + 3, detail: 1 }));
  return true; }"""


# Mouse input to the editor, at offsets of its text: each event is sent where that offset's character is drawn at the time.
MOUSE = """window.__ed = (() => {
  const ed = () => document.querySelector('#doc > .md-editing, #doc pre.text-editing');
  const at = (k) => {
    const w = document.createTreeWalker(ed(), NodeFilter.SHOW_TEXT);
    for (let n, pos = 0; (n = w.nextNode()); pos += n.length) {
      if (k >= pos + n.length) continue;
      const r = document.createRange(); r.setStart(n, k - pos); r.setEnd(n, k - pos + 1);
      const q = [...r.getClientRects()].find((c) => c.width > 0); return [q.left + 1, (q.top + q.bottom) / 2];
    }
  };
  const fire = (type, k, detail = 1, o = {}) => {
    const [x, y] = typeof k === 'number' ? at(k) : k;
    (document.elementFromPoint(x, y) || document.body).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window,
      clientX: x, clientY: y, detail, buttons: o.buttons ?? (type === 'mousedown' || type === 'mousemove' ? 1 : 0), shiftKey: !!o.shift, ctrlKey: !!o.ctrl }));
  };
  const up = (k, d, o) => { fire('mouseup', k, d, o); fire('click', k, d, o); if (d === 2) fire('dblclick', k, d, o); };
  const state = () => { const e = ed(); return e && editing ? [editing.selStart, editing.selLen, (e.querySelector('.sel') || {}).textContent || null] : null; };
  return {
    state, fire,
    mid(dy = 0) { const r = ed().getBoundingClientRect(); return editorOffset(ed(), r.left + 120, innerHeight / 2 + dy); },
    click(k, n = 1, o = {}) { for (let d = 1; d <= n; d++) { fire('mousedown', k, d, o); up(k, d, o); } return state(); },
    drag(a, b, n = 1, o = {}) {
      for (let d = 1; d < n; d++) { fire('mousedown', a, d); up(a, d); }
      fire('mousedown', a, n, o);
      const [x0, y0] = at(a), [x1, y1] = typeof b === 'number' ? at(b) : b;
      for (const f of [0.3, 0.7]) fire('mousemove', [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f], n);
      fire('mousemove', b, n);
      const live = state();
      up(b, n, o);
      return [live, state()];
    },
  };
})(); 0"""

# ↑/↓ as the writer asks for them: the page's answer (sb.editMove's verticalMove), then the selection the writer echoes back.
ARROWS = """window.__mv = (down, extend = false, n = 1) => {
  for (let i = 0; i < n; i++) {
    const r = verticalMove({ seq: editing.seq, down, extend, start: editing.selStart, length: editing.selLen });
    if (!r) return null;
    Object.assign(editing, { selStart: r[0], selLen: r[1] });
    keepGoal();
    if (editing.whole) paintTextEditor(true); else { editorEl().innerHTML = editorHTML(); revealCaret(); }
  }
  return [editing.selStart, editing.selLen];
};
window.__box = (k) => { const el = document.querySelector(EDITOR_EL), b = caretBox(el, k), r = el.getBoundingClientRect();
  return [Math.round(b.x - r.left), Math.round((b.top + b.bottom) / 2 - r.top)]; };
window.__lh = () => parseFloat(getComputedStyle(document.querySelector(EDITOR_EL)).lineHeight); 0"""

def click(page, sel):
    return page.cmd('@eval:(' + CLICK + ')(' + json.dumps(sel) + ')')


def main():
    os.makedirs(SHOTS, exist_ok=True)
    results = []

    def check(ok, name, detail=''):
        results.append(bool(ok))
        print(f"{'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ''))

    page = Page()
    demo = os.path.join(ROOT, 'test', 'fixtures', 'demo.md')
    corpus = os.path.join(ROOT, 'test', 'corpus')
    try:
        # ---- document start: a non-default theme is on <html> before the first DOMContentLoaded ----
        page.cmd('@load:' + json.dumps({'theme': 'solarized', 'fontSize': 18, 'width': 'wide'}))
        p = page.js('return window.__sbProbe')
        check(p.get('start') == 'solarized' and p.get('dcl') == 'solarized' and p.get('dclFontSize') == '18px' and p.get('dclWidth') == 'wide'
              and not p.get('head'), 'document-start script sets the theme before <head> exists (no flash)', json.dumps(p))
        page.cmd('@load:{}')
        page.cmd('@size:1000x760')

        # ---- every theme x light/dark ----
        page.render(demo)
        seen = {}
        for mode in ('light', 'dark'):
            page.cmd('@appearance:' + mode)
            for t in THEMES:
                page.apply(theme=t)
                page.cmd('@wait:0.8')
                c = page.js(COLOURS)
                seen[(t, mode)] = c
                low = [p for p in page.js(CONTRAST) if p['ratio'] < 4.5]
                check(not low, f'theme {t} {mode}: text, code tokens, links and toolbar text reach 4.5:1',
                      '; '.join(f"{p['name']} {p['ratio']} ({p['text']} on {p['bg']})" for p in low))
                cp = page.js(COPY_CONTRAST)
                check(cp['ratio'] >= 3, f'theme {t} {mode}: the Copy button\'s icon reaches 3:1 on the button', json.dumps(cp))
                rv = page.js(REVEAL_CONTRAST.replace('ACCENTS', json.dumps(ACCENTS if t == 'apple' else [])))
                check(rv['base']['ratio'] >= 4.5 and all(r >= 4.5 for k, r in rv.items() if k != 'base'),
                      f'theme {t} {mode}: a missing image\'s Reveal folder reaches 4.5:1 on its placeholder' + (' with every system accent colour' if t == 'apple' else ''),
                      json.dumps(rv))
                bare = page.js(LINK_CUE)
                check(not bare and page.js("return document.querySelectorAll('#doc p a[href]').length") >= 3,
                      f'theme {t} {mode}: links in running text are underlined, not told by colour alone', json.dumps(bare))
                if t == 'apple':
                    ratios = page.js(ACCENT_LINKS.replace('ACCENTS', json.dumps(ACCENTS)))
                    low = {a: r for a, r in ratios.items() if r < 4.5}
                    check(not low, f'apple {mode}: links reach 4.5:1 with every system accent colour', json.dumps(ratios))
                page.cmd('@eval:scrollTo(0, 0); 0')
                page.cmd(f'@shot:{SHOTS}/theme-{t}-{mode}.png')
        for t in THEMES:
            l, d = seen[(t, 'light')], seen[(t, 'dark')]
            ok = l['bg'] != d['bg'] and l['fg'] != d['fg'] and (l['keyword'], l['string'], l['pre']) != (d['keyword'], d['string'], d['pre']) \
                and all(c['keyword'] and c['keyword'] != c['fg'] and c['string'] != c['fg'] for c in (l, d))
            check(ok, f'theme {t}: light and dark differ, code tokens coloured',
                  f"light bg {l['bg']} fg {l['fg']} kw {l['keyword']} / dark bg {d['bg']} fg {d['fg']} kw {d['keyword']}")
        for mode in ('light', 'dark'):
            sigs = {t: (seen[(t, mode)]['bg'], seen[(t, mode)]['fg'], seen[(t, mode)]['keyword']) for t in THEMES}
            check(len(set(sigs.values())) == len(THEMES), f'all six themes distinct in {mode}', json.dumps(sigs))
        a = seen[('apple', 'light')]
        check(a['accent'] == a['sysAccent'] and seen[('apple', 'dark')]['accent'] == seen[('apple', 'dark')]['sysAccent'],
              'apple follows the system accent colour', f"accent {a['accent']} system {a['sysAccent']}")

        # code theme from another theme
        page.cmd('@appearance:light')
        page.apply(theme='github', codeTheme='nord')
        c = page.js(COLOURS)
        check(c['keyword'] == seen[('nord', 'light')]['keyword'] and c['bg'] == seen[('github', 'light')]['bg'],
              'codeTheme takes code colours from another theme', f"kw {c['keyword']} bg {c['bg']}")
        page.apply(codeTheme='auto', theme='apple')

        # ---- mermaid never flashes: no source, no half-drawn SVG, a placeholder until the finished SVG goes in ----
        page.cmd('@load:{}')
        page.cmd('@appearance:light')
        lazy = page.js("return typeof window.mermaid")
        page.js(MM_SAMPLER)
        r = page.render(demo)
        page.cmd('@wait:1.5')
        first = page.js(MM_STOP)
        final = first[-1]['svg'] if first else None
        waits = [i for i, x in enumerate(first) if x['wait']]
        svgs = [i for i, x in enumerate(first) if x['svg'] is not None]
        types = [m.get('type') for m in r['messages']]
        check(lazy == 'undefined' and first and not any(x['text'] for x in first), 'mermaid: its source is never visible, even while mermaid itself loads',
              f"lazy {lazy}, {len(first)} samples, {sum(x['text'] for x in first)} with source")
        check(waits and all(first[i]['h'] >= 120 and first[i]['svg'] is None for i in waits) and 'painted' in types and types.index('painted') < types.index('rendered'),
              'mermaid: a blank placeholder holds the space from the first paint, and the panel shows before mermaid finishes',
              f"{len(waits)} placeholder samples, heights {sorted({first[i]['h'] for i in waits})}")
        reduced_motion = page.js("return matchMedia('(prefers-reduced-motion: reduce)').matches")
        animation = 'none' if reduced_motion else 'mm-in'
        check(svgs and waits and svgs[0] > waits[-1] and all(first[i]['svg'] == final and first[i]['laid'] for i in svgs)
              and first[svgs[0]]['anim'] == animation, 'mermaid: reveals the finished SVG and follows the motion preference',
              f"first svg at {svgs[:1]}, last placeholder at {waits[-1:]}, anim {first[svgs[0]]['anim'] if svgs else None}")
        check(all(x['strays'] == 0 and x['stageOff'] for x in first), "mermaid: its drawing area never reaches the page (off screen, hidden, outside the body's row)")
        motion = page.js("""const out = []; const walk = (rules) => { for (const r of rules) { if (r.cssRules) walk(r.cssRules);
            if (r.media && /prefers-reduced-motion/.test(r.media.mediaText))
              for (const x of r.cssRules) if (x.selectorText && x.selectorText.includes('mm-in')) out.push(x.style.animationName); } };
          for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch (e) {} } return out.join(' ')""")
        check(motion == 'none', 'mermaid: the fade is off under reduced motion', motion)
        before_h = first[-1]['h']
        for label, act in (('a theme switch', lambda: page.apply(theme='nord')), ('the colour scheme flipping', lambda: page.cmd('@appearance:dark')),
                           ('an inline-edit redraw', lambda: click(page, '#doc > p')), ('a live reload of the same text', lambda: page.render(demo))):
            old = page.js("const s = document.querySelector('#doc pre.mermaid > svg'); return s && s.outerHTML.length")
            page.js(MM_SAMPLER)
            act()
            page.cmd('@wait:1.5')
            got = page.js(MM_STOP)
            states = {x['svg'] for x in got}
            # The diagram on screen keeps the class of its first fade; the one swapped in must not fade again.
            swapped = [x for x in got if got and x['svg'] != got[0]['svg']]
            check(got and all(x['svg'] is not None and x['laid'] and not x['wait'] and not x['text'] and x['h'] > 0 and not x['strays'] and x['stageOff'] for x in got)
                  and len(states) <= 2 and all(x['anim'] == 'none' for x in swapped),
                  f'mermaid: {label} swaps the finished diagram in place, with no placeholder, source or fade in between',
                  f"{len(got)} samples, {len(states)} states, waits {sum(x['wait'] for x in got)}, anims {sorted({str(x['anim']) for x in got})}")
            if label == 'an inline-edit redraw':
                page.cmd('@eval:sb.editEnd({}); 0')
        page.apply(theme='apple')
        page.cmd('@appearance:light')
        page.cmd('@wait:1')
        # A changed diagram waits in a placeholder as tall as the diagram it replaces.
        text = open(demo).read().replace('C --> D[WKWebView]', 'C --> D[WKWebView]\n  D --> E[Page]')
        tall = page.js("return Math.round(document.querySelector('#doc pre.mermaid').getBoundingClientRect().height)")
        held = page.js("const p = { path: " + json.dumps(demo) + ", name: 'demo.md', base: 'spacebar://file" + os.path.dirname(demo) + "/', reason: 'change', ver: 0, root: " + json.dumps(os.path.dirname(demo)) + ", rootName: 'fixtures', text: "
                       + json.dumps(text) + " }; sb.render(p); const n = document.querySelector('#doc pre.mermaid');"
                       " return [n.classList.contains('mm-wait'), Math.round(n.getBoundingClientRect().height), n.textContent]")
        page.cmd('@wait:1.5')
        check(held[0] and abs(held[1] - tall) <= 1 and held[2] == '' and page.js("return !!document.querySelector('#doc pre.mermaid > svg')"),
              'mermaid: a changed diagram keeps the previous size while it is drawn', f'{held[:2]} vs {tall}')
        page.render(demo)
        page.cmd('@wait:1')
        # What cannot be drawn shows its source, marked: a diagram mermaid rejects, and every diagram when mermaid fails to load.
        bad = os.path.join(page.out, 'bad-mermaid.md')
        open(bad, 'w').write('# Bad\n\n```mermaid\ngraph LR\n  A -->\n```\n')
        page.render(bad)
        page.cmd('@wait:1')
        err = page.js("const n = document.querySelector('#doc pre.mermaid'); return [n.className, n.textContent.trim(), !!n.querySelector('svg')]")
        check(err == ['mermaid mm-error', 'graph LR\n  A -->', False], 'mermaid: a diagram it cannot draw shows its source, marked', json.dumps(err))
        open(bad, 'w').write('# Bad\n\n```mermaid\ngraph TD\n  Q --> R\n```\n')
        page.cmd("@eval:window.__ml = mermaidLoaded; const p = Promise.reject(new Error('load failed (test)')); p.catch(() => {}); mermaidLoaded = p; 0")
        page.render(bad)
        page.cmd('@wait:1')
        err = page.js("const n = document.querySelector('#doc pre.mermaid'); return [n.className, n.textContent.trim()]")
        page.cmd('@eval:mermaidLoaded = window.__ml; 0')
        check(err == ['mermaid mm-error', 'graph TD\n  Q --> R'], 'mermaid: if mermaid fails to load, diagrams show their source instead of staying blank', json.dumps(err))
        page.logs = [l for l in page.logs if not (l.startswith('mermaid:') and ('load failed (test)' in l or 'Parse error' in l or 'Syntax error' in l or 'Expecting' in l))]
        # Two copies of one diagram never share element ids (arrow markers resolve by id).
        twin = os.path.join(page.out, 'twin.md')
        open(twin, 'w').write('# Twins\n\n```mermaid\ngraph LR\n  A --> B\n```\n\n```mermaid\ngraph LR\n  A --> B\n```\n')
        page.render(twin)
        page.cmd('@wait:1')
        page.render(twin)
        ids = page.js("return [...document.querySelectorAll('#doc pre.mermaid [id]')].map((e) => e.id)")
        check(ids and len(ids) == len(set(ids)) and page.js("return document.querySelectorAll('#doc pre.mermaid > svg').length") == 2,
              'mermaid: identical diagrams, drawn or put back from the cache, have distinct ids', f'{len(ids)} ids, {len(set(ids))} distinct')
        page.render(demo)
        page.cmd('@wait:1')

        # ---- mermaid re-theming ----
        page.cmd('@wait:1')
        before = page.js(MERMAID_FILL)
        page.apply(theme='nord')
        page.cmd('@wait:1.5')
        after = page.js(MERMAID_FILL)
        check(before['svgs'] == 1 and after['svgs'] == 1 and before['fill'] and (before['fill'], before['stroke']) != (after['fill'], after['stroke']),
              'mermaid re-themes on a theme switch and stays drawn', f'{json.dumps(before)} -> {json.dumps(after)}')
        page.cmd('@appearance:dark')
        page.cmd('@wait:1.5')
        dark = page.js(MERMAID_FILL)
        check(dark['svgs'] == 1 and dark['fill'] != after['fill'], 'mermaid re-themes when the colour scheme flips', json.dumps(dark))
        page.cmd('@appearance:light')

        # ---- mermaid stays drawn through inline edits: every diagram outside the edited block is an SVG, never its source ----
        DIAGRAMS = "return [...document.querySelectorAll('#doc pre.mermaid')].map((n) => !!n.querySelector('svg'))"
        page.render(demo)
        page.cmd('@wait:1')
        click(page, '#doc > p')
        page.cmd('@wait:1')
        steps = [('while a paragraph is edited', page.js(DIAGRAMS))]
        click(page, '#doc > ul')
        page.cmd('@wait:1')
        steps.append(('after the edit moves to another block', page.js(DIAGRAMS)))
        page.cmd("@eval:sb.editEnd({}); 0")
        page.cmd('@wait:1')
        steps.append(('after editEnd (Esc, focus loss)', page.js(DIAGRAMS)))
        click(page, '#doc > p')
        click(page, '#doc')
        page.cmd('@wait:1')
        steps.append(('after a click outside every block', page.js(DIAGRAMS)))
        click(page, '#doc > p')
        page.cmd("@eval:sb.editReset({ seq: -1, at: 0, old: 0, repl: [], text: '', ver: 0 }); 0")
        page.cmd('@wait:1')
        steps.append(("after another session's splice redraws", page.js(DIAGRAMS)))
        page.cmd("@eval:sb.editEnd({}); 0")
        check(all(d == [True] for _, d in steps), 'mermaid is redrawn after every inline-edit redraw', json.dumps(steps))

        # ---- live switch during an inline edit ----
        page.apply(theme='apple', fontSize=15)
        page.render(demo)
        click(page, '#doc > p')
        ed = page.js("const e = document.querySelector('#doc > .md-editing'); return e && e.textContent")
        r = page.apply(theme='nord', fontSize=19, toc='on')
        ed2 = page.js("const e = document.querySelector('#doc > .md-editing'); return e && e.textContent")
        root = page.js("const r = document.documentElement; return [r.dataset.theme, r.style.getPropertyValue('--font-size'), getComputedStyle(document.body).fontSize]")
        logs = [m.get('msg') for m in r['messages'] if m.get('type') == 'log']
        check(ed and ed == ed2 and 'settings applied theme=nord' in logs and root == ['nord', '19px', '19px'],
              'applySettings during an inline edit keeps the editor and its text', f'editor {ed!r} -> {ed2!r}, root {root}, logs {logs}')
        page.apply(toc='auto', fontSize=15, theme='apple')

        # ---- settings that change what is rendered ----
        tn = page.js(TASK_NAMES)
        check(tn['n'] == 3 and tn['unique'] and all(a == b and a for a, b in tn['names']),
              'each task checkbox is named by its item\'s text (aria-labelledby)', json.dumps(tn))
        page.apply(math=False, mermaid=False, taskToggles=False)
        off = page.js("""return { katex: document.querySelectorAll('#doc .katex').length, tex: document.querySelectorAll('#doc .tex-src').length,
          mermaid: document.querySelectorAll('#doc pre.mermaid').length, code: [...document.querySelectorAll('#doc pre code')].some((c) => /graph LR/.test(c.textContent)),
          disabled: [...document.querySelectorAll('#doc input[type=checkbox]')].every((b) => b.disabled),
          editing: !!document.querySelector('#doc > .md-editing') }""")
        check(off['katex'] == 0 and off['tex'] >= 2 and off['mermaid'] == 0 and off['code'] and off['disabled'] and off['editing'],
              'math/mermaid off show source; task toggles off disable boxes; edit still open', json.dumps(off))
        page.apply(math=True, mermaid=True, taskToggles=True, inlineEditing=False)
        page.render(demo)
        click(page, '#doc > p')
        n = page.js("return [!!document.querySelector('#doc > .md-editing'), document.documentElement.dataset.editing]")
        check(n == [False, 'off'], 'inlineEditing off: a click starts no edit', json.dumps(n))
        page.apply(inlineEditing=True, rawHTML='off')
        raw = os.path.join(page.out, 'raw.md')
        open(raw, 'w').write('Some <b>bold</b> html.\n')
        page.render(raw)
        h = page.js("return [document.querySelectorAll('#doc b').length, document.querySelector('#doc p').textContent]")
        check(h[0] == 0 and '<b>bold</b>' in h[1], "rawHTML off renders the document's HTML as text", json.dumps(h))
        page.render(demo)
        tn = page.js(TASK_NAMES)
        check(tn['n'] == 3 and tn['unique'] and all(a == b and a for a, b in tn['names']), 'rawHTML off: task checkboxes still named by their text', json.dumps(tn))
        page.apply(rawHTML='sanitized')

        # ---- stats ----
        page.render(demo)
        page.cmd('@wait:0.3')
        s0 = page.js("return document.getElementById('stats').textContent")
        check(s0 == '', 'reading stats are off by default', repr(s0))
        page.apply(stats=True)
        page.cmd('@wait:0.3')
        s = page.js("return document.getElementById('stats').textContent")
        check(s and 'words' in s and 'min read' in s, 'reading stats shown', repr(s))
        page.apply(stats=False)
        s2 = page.js("return document.getElementById('stats').textContent")
        check(s2 == '', 'stats off hides them', repr(s2))
        page.apply(stats=True)

        # ---- Aa popover ----
        page.render(demo)
        closed = page.js("""const pop = document.getElementById('aa-pop'); const d = document.getElementById('doc').getBoundingClientRect();
          const hits = []; for (let x = innerWidth - 300; x < innerWidth - 10; x += 20) for (let y = 40; y < 420; y += 20) {
            const e = document.elementFromPoint(x, y); if (e && e.closest('#toolbar')) hits.push([x, y]); }
          return { hidden: pop.hidden, display: getComputedStyle(pop).display, hits: hits.length }""")
        check(closed['hidden'] and closed['display'] == 'none' and closed['hits'] == 0, 'closed popover covers nothing', json.dumps(closed))
        click(page, '#aa')
        opened = page.js("return !document.getElementById('aa-pop').hidden")
        page.cmd('@wait:0.3')
        page.cmd(f'@shot:{SHOTS}/popover.png')
        steps = [('#aa-pop .swatch[data-value=paper]', {'type': 'setting', 'key': 'theme', 'value': 'paper'}, "document.documentElement.dataset.theme", 'paper'),
                 ('#aa-larger', {'type': 'setting', 'key': 'fontSize', 'value': '16'}, "document.documentElement.style.getPropertyValue('--font-size')", '16px'),
                 ('#aa-smaller', {'type': 'setting', 'key': 'fontSize', 'value': '15'}, "document.documentElement.style.getPropertyValue('--font-size')", '15px'),
                 ('#aa-width [data-value=wide]', {'type': 'setting', 'key': 'width', 'value': 'wide'}, "document.documentElement.dataset.width", 'wide'),
                 ('#aa-font [data-value=serif]', {'type': 'setting', 'key': 'bodyFont', 'value': 'serif'}, "document.documentElement.dataset.font", 'serif')]
        for sel, want, attr, val in steps:
            r = click(page, sel)
            posted = [m for m in r['messages'] if m.get('type') == 'setting']
            got = page.js('return ' + attr)
            ok = len(posted) == 1 and all(posted[0].get(k) == v for k, v in want.items()) and got == val \
                and not [m for m in r['messages'] if m.get('type') in ('editBlock', 'link')]
            check(ok, f'popover {sel} posts {want["key"]}={want["value"]} and applies it', f'{posted} root={got}')
        checked = page.js("return [...document.querySelectorAll('#aa-pop [data-key][aria-checked=true]')].map((b) => b.dataset.value)")
        check(sorted(checked) == ['paper', 'serif', 'wide'], 'popover shows the current choices', json.dumps(checked))
        r = click(page, '#aa-settings')
        o = [m for m in r['messages'] if m.get('type') == 'openSettings']
        check(len(o) == 1 and o[0].get('tab') == 'appearance' and page.js("return document.getElementById('aa-pop').hidden"),
              "'Settings…' posts openSettings and closes the popover", json.dumps(o))
        click(page, '#aa')
        r = click(page, '#doc > p')
        still = page.js("return [document.getElementById('aa-pop').hidden, !!document.querySelector('#doc > .md-editing')]")
        check(opened and still == [True, False] and not [m for m in r['messages'] if m.get('type') == 'editBlock'],
              'a click outside closes the popover and starts no edit', json.dumps(still))

        # ---- the update row: fits the popover in every state, and the page never names the version it asks for ----
        long_place = '~/Library/Mobile Documents/com~apple~CloudDocs/Some Long Folder Name/spacebar.app'
        states = [('available', {}), ('elsewhere', {'place': long_place}), ('started', {}), ('inProgress', {}), ('done', {}),
                  ('failed', {'reason': 'The installer stopped with status 1. See ~/Library/Logs/spacebar-update.log.', 'copy': True}),
                  ('failed', {'reason': 'An update is already running.'}), ('failed', {'reason': 'Not started: save failed; edit again to retry.', 'retry': True})]
        page.js("sb.update({ state: 'available', version: '10.10.10' }); return 0")
        click(page, '#upd')
        page.cmd('@wait:0.3')
        for state, extra in states:
            page.js('sb.update(' + json.dumps({'state': state, 'version': '10.10.10', **extra}) + '); return 0')
            fit = page.js(UPDATE_FIT)
            want = ['aa-update-title', 'aa-update-sub'] + (['aa-install'] if state in ('available', 'started', 'inProgress') or extra.get('retry') else []) \
                + (['aa-copy'] if extra.get('copy') else []) + ['aa-notes']
            check(fit['bad'] == [] and fit['shown'] == want and fit['button'], f'update row ({state} {sorted(extra)}): shows {want[2:-1] or "no button"}, nothing overflows',
                  json.dumps(fit))
        page.js("sb.update({ state: 'available', version: '10.10.10' }); return 0")
        r = click(page, '#aa-install')
        u = [m for m in r['messages'] if m.get('type') == 'installUpdate']
        check(len(u) == 1 and {k for k in u[0] if not k.startswith('_')} == {'type'} and page.js("return document.getElementById('aa-install').disabled"),
              'Update posts installUpdate with no version and waits', json.dumps(u))
        page.js("sb.update({ state: 'failed', version: '10.10.10', reason: 'Could not start the installer.', copy: true }); return 0")
        r = click(page, '#aa-copy')
        check([m.get('type') for m in r['messages']] == ['copyInstall'], 'a failed update offers the install command', json.dumps(r['messages']))
        # "Updating…" asks after 10 s, 30 s, then every minute, whether the installer still runs: the timers are run at once here.
        hook = """(() => { const real = window.setTimeout; window.__due = []; window.setTimeout = (f, ms) => { if (ms >= 10000) { window.__due.push(ms); window.__run = f; return 0; } return real(f, ms); };
          sb.update(STATE); window.setTimeout = real; })(); 0"""
        page.cmd('@eval:' + hook.replace('STATE', json.dumps({'state': 'started', 'version': '10.10.10'})))
        r = page.cmd('@eval:window.__run(); 0')
        t = page.js("return [window.__due, document.getElementById('aa-update-title').textContent]")
        check([m.get('type') for m in r['messages']] == ['updateCheck'] and t == [[10000], 'Updating to spacebar 10.10.10…'],
              '"Updating…" asks after 10 seconds whether the installer still runs, and keeps waiting', json.dumps([r['messages'], t]))
        due = []
        for _ in range(3):
            page.cmd('@eval:' + hook.replace('STATE', json.dumps({'state': 'inProgress', 'version': '10.10.10'})))
            r = page.cmd('@eval:window.__run(); 0')
            due += page.js("return window.__due")
        t = page.js("return [document.getElementById('aa-update-title').textContent, document.getElementById('aa-install').disabled]")
        check([m.get('type') for m in r['messages']] == ['updateCheck'] and due == [30000, 60000, 60000] and t == ['Still updating to spacebar 10.10.10…', True],
              'a long update shows "Still updating…" and asks again after 30 seconds, then every minute', json.dumps([r['messages'], due, t]))
        # While an update runs no edit or task toggle starts: the installer is about to quit the preview.
        page.js("sb.update({ state: 'started', version: '10.10.10' }); return 0")
        click(page, '#doc')
        r = click(page, '#doc > p')
        rb = page.cmd("@eval:(() => { const b = document.querySelector('#doc input[type=checkbox][data-line]'); const was = b.checked; b.click(); return JSON.stringify([was, b.checked]); })()")
        box = json.loads(rb['result'])
        r['messages'] += rb['messages']
        busy = page.js("return [!!document.querySelector('#doc > .md-editing'), document.getElementById('status').textContent]")
        check(not [m for m in r['messages'] if m.get('type') in ('editBlock', 'toggle')] and busy == [False, 'Updating…'] and box[0] == box[1],
              'no edit or task toggle starts while an update runs', json.dumps([busy, box, [m.get('type') for m in r['messages']]]))
        page.js("sb.update({ state: 'failed', version: '10.10.10', reason: 'x' }); return 0")
        click(page, '#doc')
        # Update ends an inline edit first, so its keys are saved before the installer quits Quick Look.
        click(page, '#doc > p')
        page.js("sb.update({ state: 'available', version: '10.10.10' }); document.getElementById('aa-pop').hidden = false; return 0")
        editing = page.js("return !!document.querySelector('#doc > .md-editing')")
        t = [m.get('type') for m in click(page, '#aa-install')['messages']]
        check(editing and 'editStop' in t and 'installUpdate' in t and t.index('editStop') < t.index('installUpdate'),
              'Update ends the edit before it asks for the update', json.dumps([editing, t]))
        # Busy from the click, before native answers: it may hold the update for the edit's saves and refuse toggles meanwhile.
        click(page, '#doc')
        rb = page.cmd("@eval:(() => { const b = document.querySelector('#doc input[type=checkbox][data-line]'); const was = b.checked; b.click(); return JSON.stringify([was, b.checked]); })()")
        box = json.loads(rb['result'])
        check(box[0] == box[1] and not [m for m in rb['messages'] if m.get('type') == 'toggle'],
              'no task toggle starts between Update and native\'s answer', json.dumps([box, rb['messages']]))
        page.js("sb.update({ state: 'failed', version: '10.10.10', reason: 'Not started: unsaved text.', retry: true }); return 0")
        rb = page.cmd("@eval:(() => { const b = document.querySelector('#doc input[type=checkbox][data-line]'); b.click(); b.click(); return 0; })()")
        check(len([m for m in rb['messages'] if m.get('type') == 'toggle']) == 2, "native's answer frees task toggles again", json.dumps(rb['messages']))
        # A new preview (or a re-check native has no update for) resets the page: busy cleared, the row and the dot gone.
        page.js("sb.update({ state: 'started', version: '10.10.10' }); sb.updateReset(); return 0")
        rb = page.cmd("@eval:(() => { const b = document.querySelector('#doc input[type=checkbox][data-line]'); b.click(); b.click(); return 0; })()")
        reset = page.js("return [document.getElementById('aa-update').hidden, 'update' in document.getElementById('aa').dataset]")
        check(len([m for m in rb['messages'] if m.get('type') == 'toggle']) == 2 and reset == [True, False],
              'sb.updateReset clears the busy flag, the update row and its button', json.dumps([reset, rb['messages']]))
        click(page, '#doc')
        page.apply(theme='apple', width='medium', bodyFont='system', fontSize=15)

        # ---- front matter ----
        fm = os.path.join(corpus, 'frontmatter.md')
        page.render(fm)
        f = page.js("""const d = document.getElementById('doc'); const first = d.querySelector(':scope > [data-src]');
          return { table: !!d.querySelector(':scope > table.frontmatter'), firstChild: d.firstElementChild.className, tableSrc: d.querySelector('.frontmatter')?.dataset.src ?? null,
            rows: [...d.querySelectorAll('.frontmatter tr')].map((r) => [r.cells[0].textContent, r.cells[1].textContent]),
            hr: d.querySelectorAll('hr').length, h2: d.querySelectorAll('h2').length, first: first && [first.tagName, first.dataset.src] }""")
        check(f['table'] and f['firstChild'] == 'frontmatter' and f['tableSrc'] is None and f['hr'] == 0 and f['h2'] == 0
              and f['first'] == ['H1', '5,6'] and ['title', 'Test'] in f['rows'],
              'front matter renders as a table, no <hr> or setext heading, true line numbers after it', json.dumps(f))
        r = click(page, '#doc .frontmatter td')
        check(not [m for m in r['messages'] if m.get('type') == 'editBlock'], 'a click on the front matter starts no edit')
        r = click(page, '#doc > p')
        eb = [m for m in r['messages'] if m.get('type') == 'editBlock']
        check(eb and eb[0].get('start') == '7' and eb[0].get('text') == 'Text.', 'inline edit after front matter maps to the right line', json.dumps(eb)[:200])
        page.apply(frontMatter='raw')
        raw = page.js("const p = document.querySelector('#doc > pre.frontmatter-raw'); return p && p.textContent")
        page.apply(frontMatter='hide')
        hid = page.js("return [document.querySelectorAll('#doc .frontmatter, #doc .frontmatter-raw').length, document.querySelectorAll('#doc hr').length]")
        check(raw and raw.startswith('---\ntitle: Test') and hid == [0, 0] and page.js("return !!document.querySelector('#doc > .md-editing')"),
              'front matter raw and hide (edit kept across both)', f'{raw!r} {hid}')
        page.apply(frontMatter='table')

        # ---- table of contents ----
        heads = os.path.join(corpus, 'headings.md')
        page.render(heads)
        t = page.js("""const n = document.getElementById('toc'); return { shown: !n.hidden, inDoc: !!document.querySelector('#doc #toc'),
          entries: [...n.querySelectorAll('a')].map((a) => a.textContent), display: getComputedStyle(n).display }""")
        check(t['shown'] and not t['inDoc'] and t['entries'] == ['Title', 'Section', 'Sub'], 'TOC for 3 headings, outside #doc', json.dumps(t))
        r = click(page, '#toc a[data-toc="2"]')
        bad = [m for m in r['messages'] if m.get('type') in ('link', 'editBlock', '_navigation')]
        check(not bad, 'a TOC click posts no link and starts no edit', json.dumps(bad))
        page.render(fm)
        check(page.js("return document.getElementById('toc').hidden"), 'no TOC under 3 headings (toc=auto)')
        page.apply(toc='on')
        check(not page.js("return document.getElementById('toc').hidden"), 'toc=on shows it for 1 heading')
        page.apply(toc='off')
        page.render(heads)
        check(page.js("return document.getElementById('toc').hidden"), 'toc=off hides it')
        page.apply(toc='auto')
        page.cmd('@size:800x760')
        check(page.js("return getComputedStyle(document.getElementById('toc')).display") == 'none', 'TOC hidden in a narrow window')
        page.cmd('@size:1100x760')
        # A stable folder name: the sidebar shows it in the screenshot.
        os.makedirs(os.path.join(page.out, 'notes'), exist_ok=True)
        long = os.path.join(page.out, 'notes', 'toc.md')
        shutil.copy(os.path.join(ROOT, 'test', 'fixtures', 'img.png'), os.path.join(page.out, 'notes'))
        open(long, 'w').write(open(fm).read() + '\n' + open(os.path.join(ROOT, 'test', 'fixtures', 'demo.md')).read().replace('# spacebar demo', '## Overview')
                              + '\n## Notes\n\nA closing paragraph with *emphasis*, `code`, and a [link](https://example.com).\n\n### Details\n\n> A quote to end on.\n')
        page.render(long)
        page.cmd('@wait:1.2')
        page.cmd(f'@shot:{SHOTS}/toc-frontmatter.png')
        page.cmd('@size:1000x760')

        # ---- user theme, custom.css, and the user host's limits ----
        open(os.path.join(page.support, 'themes', 'test.css'), 'w').write(
            '/* spacebar-theme name="Test" appearance=auto */\n:root { --bg: rgb(1, 2, 3); --fg: rgb(250, 250, 250); --link: rgb(10, 20, 30); }\n')
        page.render(demo)
        page.apply(userTheme='test.css')
        page.cmd('@wait:0.5')
        u = page.js(COLOURS)
        check(u['bg'] == 'rgb(1, 2, 3)' and u['fg'] == 'rgb(250, 250, 250)', 'a user theme overrides the built-in', f"bg {u['bg']} fg {u['fg']}")
        open(os.path.join(page.support, 'custom.css'), 'w').write(':root { --link: rgb(200, 100, 50); } #doc h1 { letter-spacing: 3px; }\n')
        page.apply(customCSS=True)
        page.apply(fontSize=16)  # a new payload: custom.css now exists, so it carries its URL
        page.cmd('@wait:0.5')
        cu = page.js("""const a = document.querySelector('#doc a'); const links = [...document.querySelectorAll('link[id^=sb-]')].map((l) => l.id);
          return { link: getComputedStyle(a).color, h1: getComputedStyle(document.querySelector('#doc h1')).letterSpacing, order: links }""")
        check(cu['link'] == 'rgb(200, 100, 50)' and cu['h1'] == '3px' and cu['order'] == ['sb-user-theme', 'sb-custom-css'],
              'custom.css loads last and wins over the user theme', json.dumps(cu))
        page.apply(customCSS=False, userTheme=None)
        gone = page.js("return [document.querySelectorAll('link[id^=sb-]').length, getComputedStyle(document.documentElement).backgroundColor]")
        check(gone[0] == 0 and gone[1] != 'rgb(1, 2, 3)', 'turning them off removes both', json.dumps(gone))
        open(os.path.join(page.support, 'settings.json'), 'w').write('{"theme": "nord"}\n')
        # Dot segments (plain or %2E-encoded) are resolved by the URL parser before any request, so these reach the handler as
        # /settings.json; an encoded slash reaches it verbatim. Each must fail to load.
        probes = ['spacebar://user/../settings.json', 'spacebar://user/themes/..%2Fsettings.json', 'spacebar://user/settings.json',
                  'spacebar://user/%2E%2E/settings.json', 'spacebar://user/themes/test.css/../../settings.json', 'spacebar://user/themes/%2E%2E%2Fcustom.css',
                  'spacebar://user//custom.css', 'spacebar://user/themes/test.css%00.css']
        r = page.cmd('@eval:window.__probe = {}; ' + ''.join(
            f"(() => {{ const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = {json.dumps(u)};"
            f" l.addEventListener('load', () => window.__probe[{i}] = 'load'); l.addEventListener('error', () => window.__probe[{i}] = 'error');"
            f" document.head.append(l); }})();" for i, u in enumerate(probes)) + ' 0')
        page.cmd('@wait:1')
        r2 = page.cmd('@eval:0')
        refused = sorted({m['msg'].replace('refused load ', '') for m in r['messages'] + r2['messages'] if m.get('type') == '_refused'})
        outcome = page.js('return window.__probe')
        check(all(outcome.get(str(i)) == 'error' for i in range(len(probes))) and refused,
              'the user host refuses anything but custom.css and themes/<file>.css',
              f"{json.dumps(outcome)}; handler refused: {'; '.join(refused)}")

        # ---- the toolbar row and the outlined page (the default), in every theme, light and dark ----
        vault = os.path.join(page.out, 'Vault')
        for d in ('.obsidian', 'Notes', 'Attachments'):
            os.makedirs(os.path.join(vault, d), exist_ok=True)
        shutil.copy(os.path.join(ROOT, 'test', 'fixtures', 'img.png'), os.path.join(vault, 'Attachments', 'pic.png'))
        open(os.path.join(vault, 'Notes', 'Other.md'), 'w').write('# Other\n\nEmbedded text.\n')
        note = os.path.join(vault, 'Notes', 'Callouts.md')
        open(note, 'w').write('# Callouts\n\nA #tag, a [[Other]] link and a [[Missing]] one.\n\n' + ''.join(
            f'> [!{t}] {t.title()} title\n> Body of the {t} callout.\n\n' for t in
            ('note', 'abstract', 'tip', 'success', 'question', 'warning', 'failure', 'example', 'quote')) + '![[Other]]\n')
        page.cmd('@load:{}')
        page.cmd('@size:1000x760')
        page.render(note)
        page.cmd('@wait:0.5')
        FRAME = HELPERS + """const f = document.getElementById('frame'), cs = getComputedStyle(f), r = f.getBoundingClientRect();
          const vis = (id) => { const e = document.getElementById(id), b = e.getBoundingClientRect(); return !e.hidden && getComputedStyle(e).display !== 'none' && b.width > 0; };
          const side = document.getElementById('sidebar'), doc = document.getElementById('doc');
          const out = [];
          const pair = (name, ctx, fg, under) => out.push({ name, ...measure(ctx, fg, under) });
          const B = 'var(--bg)', C = 'var(--chrome)';
          pair('crumbs/chrome', document.getElementById('crumbs'), 'var(--muted)', [B, C]);
          pair('toolbar button/chrome', bar, 'var(--fg)', [B, C]);
          pair('toolbar button/hover', bar, 'var(--fg)', [B, C, 'color-mix(in srgb, var(--fg) 7%, transparent)']);
          pair('toolbar button/pressed', bar, 'var(--fg)', [B, C, 'color-mix(in srgb, var(--fg) 9%, transparent)']);
          pair('toolbar status/chrome', bar, 'var(--muted)', [B, C]);
          pair('sidebar item/chrome', side, 'var(--fg)', [B, C]);
          pair('sidebar active/chrome', side, 'var(--fg)', [B, C, 'color-mix(in srgb, var(--accent) 11%, transparent)']);
          pair('sidebar folder name/chrome', side, 'var(--muted)', [B, C]);
          for (const q of doc.querySelectorAll('blockquote.callout')) {
            const t = q.querySelector('.callout-title'), bg = getComputedStyle(q).backgroundColor;
            out.push({ name: 'callout ' + q.dataset.callout + ' title', ...measure(t, getComputedStyle(t).color, [B, bg]) });
            out.push({ name: 'callout ' + q.dataset.callout + ' body', ...measure(q, getComputedStyle(q).color, [B, bg]) });
          }
          const tag = doc.querySelector('.tag');
          out.push({ name: 'tag', ...measure(tag, getComputedStyle(tag).color, [B, getComputedStyle(tag).backgroundColor]) });
          const un = doc.querySelector('a.wikilink.unresolved');
          out.push({ name: 'unresolved wikilink', ...measure(un, getComputedStyle(un).color, [B]) });
          const line = measure(root, 'var(--frame-line)', [B]).ratio, chromeStep = measure(root, 'var(--chrome)', [B]).ratio;
          return { display: cs.display, border: cs.borderTopWidth + ' ' + cs.borderTopStyle, radius: cs.borderTopLeftRadius, rect: [r.left, r.top, document.documentElement.clientWidth - r.right, r.bottom],
            line, chromeStep, pairs: out, shown: ['side-toggle', 'crumbs', 'aa', 'edit'].map(vis),
            titles: ['side-toggle', 'aa', 'edit'].map((id) => document.getElementById(id).title), callouts: doc.querySelectorAll('blockquote.callout').length };"""
        low, bad = [], []
        for mode in ('light', 'dark'):
            page.cmd('@appearance:' + mode)
            for t in THEMES:
                page.apply(theme=t)
                f = page.js(FRAME)
                if not isinstance(f, dict): raise RuntimeError(f'FRAME: {f}')
                low += [f"{t} {mode} {p['name']} {p['ratio']}" for p in f['pairs'] if p['ratio'] < 4.5]
                # High Contrast keeps its strong borders, the outline included.
                if not (f['display'] == 'block' and f['border'] == '1px solid' and f['radius'] == '10px' and 1.05 <= f['line'] <= (99 if t == 'contrast' else 2.2)
                        and 1.0 < f['chromeStep'] < 1.35 and f['callouts'] == 9):
                    bad.append(f"{t} {mode} {json.dumps({k: f[k] for k in ('display', 'border', 'radius', 'line', 'chromeStep', 'callouts')})}")
                if t in ('apple', 'nord'):
                    page.cmd('@eval:scrollTo(0, 0); 0')
                    page.cmd(f'@shot:{SHOTS}/obsidian-{t}-{mode}.png')
        check(not bad, 'outline: a 1 px hairline with a 10 px radius around the page, low contrast (1.05-2.2:1; High Contrast keeps a strong line) in every theme, light and dark',
              '; '.join(bad))
        check(not low, 'toolbar row, sidebar on the chrome, callouts, tags and wikilinks reach 4.5:1 in every theme, light and dark', '; '.join(low))
        page.cmd('@appearance:light')
        page.apply(theme='apple')
        f = page.js(FRAME)
        check(f['rect'] == [240, 40, 6, 754] and f['shown'] == [True, True, True, True] and all(f['titles']),
              'the page sits right of the sidebar, under the toolbar row; toggle, breadcrumb, Aa and Open are all shown, each with a tooltip',
              json.dumps({k: f[k] for k in ('rect', 'shown', 'titles')}))
        row = page.js("""const ids = ['side-toggle', 'crumbs', 'aa', 'edit']; const r = ids.map((i) => document.getElementById(i).getBoundingClientRect());
          return { tops: r.map((x) => Math.round(x.top + x.height / 2)), order: r.map((x) => Math.round(x.left)),
            hit: ids.map((i, n) => { const e = document.elementFromPoint(r[n].left + 4, r[n].top + r[n].height / 2); return !!e && !!e.closest('#' + i); }) }""")
        check(all(abs(t - 20) <= 1 for t in row['tops']) and row['order'] == sorted(row['order']) and all(row['hit']),
              'toolbar row: toggle and breadcrumb on the left, Aa and Open on the right, centred in the 40 px row and clickable', json.dumps(row))
        states = page.js("""const out = {}; const walk = (rules, media) => { for (const r of rules) { if (r.cssRules) walk(r.cssRules, r.media ? r.media.mediaText : media);
            const s = r.selectorText || ''; if (/#toolbar > button:active/.test(s) && /scale/.test(r.style.transform)) out.press = true;
            if (/#toolbar > button, #side-toggle\\)?:hover/.test(s.replace(/:is\\(/g, '')) || /#toolbar > button:hover/.test(s)) out.hover = true;
            if (/#side-list a\\.row\\.folder:hover/.test(s) || (/#side-list a\\.row:hover/.test(s))) out.rowHover = true;
            if ((/a\\.row\\.active/.test(s) && r.style.animationName && r.style.animationName !== 'none') || (r.type === CSSRule.KEYFRAMES_RULE && r.name === 'row-in')) out.pulse = true;
            if (media && /prefers-reduced-motion/.test(media) && /#toolbar > button/.test(s) && /none/.test(r.style.transform)) out.pressReduced = true;
            if (media && /prefers-reduced-motion/.test(media) && /#frame/.test(s)) out.frameReduced = true; } };
          for (const sh of document.styleSheets) { try { walk(sh.cssRules, ''); } catch (e) {} } return out""")
        check(states == {'press': True, 'hover': True, 'rowHover': True, 'pressReduced': True, 'frameReduced': True},
              'buttons have hover and pressed states, rows highlight on hover, the current row does not pulse as the arrows move; all still under reduced motion', json.dumps(states))
        side_click = page.js("""const r = document.getElementById('frame').getBoundingClientRect();
          const e = document.elementFromPoint(r.left + 200, r.bottom + 2); return e ? e.id : null""")
        page.cmd('@eval:scrollTo(0, 300); 0')
        edges = page.js("""const f = document.getElementById('frame').getBoundingClientRect(), t = document.getElementById('toolbar').getBoundingClientRect();
          const at = (x, y) => { const e = document.elementFromPoint(x, y); return e ? e.id || e.tagName : null; };
          return [at(t.left - 40, 20), at(f.left + 300, 20)]""")
        page.cmd('@eval:scrollTo(0, 0); 0')
        check(side_click == 'frame' and all(e in ('BODY', 'crumbs') for e in edges), 'the edges around the page and the empty toolbar row take clicks, so nothing scrolled under them can be',
              repr([side_click, edges]))
        page.cmd('@size:470x700')
        narrow_bar = page.js("return [getComputedStyle(document.getElementById('frame')).display, getComputedStyle(document.getElementById('toolbar').querySelector('#aa')).backdropFilter]")
        page.cmd('@size:1000x760')
        check(narrow_bar[0] == 'none', 'a very narrow panel drops the row and the outline for the floating buttons', json.dumps(narrow_bar))

        # ---- Minimal chrome: the quieter look, in place from document start ----
        page.cmd('@load:' + json.dumps({'minimalChrome': True}))
        p = page.js('return window.__sbProbe')
        page.render(note)
        m = page.js("""const f = getComputedStyle(document.getElementById('frame')), b = document.getElementById('aa').getBoundingClientRect(),
          s = getComputedStyle(document.getElementById('sidebar')), c = document.getElementById('crumbs');
          return { frame: f.display, aaTop: Math.round(b.top), sideBorder: s.borderRightWidth, crumbs: getComputedStyle(c).position,
            docPad: getComputedStyle(document.getElementById('doc')).paddingTop }""")
        check(p.get('startChrome') == 'minimal' and p.get('dclChrome') == 'minimal' and m == {'frame': 'none', 'aaTop': 8, 'sideBorder': '1px', 'crumbs': 'static', 'docPad': '12px'},
              'minimal chrome: no outline or row, floating buttons, set at document start (no flash)', json.dumps([p, m]))
        page.cmd(f'@shot:{SHOTS}/minimal-chrome.png')
        code = os.path.join(page.out, 'tool.py')
        with open(code, 'w') as f:
            f.write('def main():\n    print("hi")\n' * 40)
        BAR = """const bar = document.getElementById('toolbar'), kids = [...bar.children].filter((e) => getComputedStyle(e).display !== 'none');
          const r = kids.map((e) => e.getBoundingClientRect()), k = getComputedStyle(document.getElementById('kind'));
          return { shown: kids.map((e) => e.id), hidden: kids.filter((e) => getComputedStyle(e).visibility !== 'visible').map((e) => e.id),
            gaps: r.slice(1).map((x, i) => Math.round(x.left - r[i].right)), kindBg: k.backgroundColor, kindBlur: /blur/.test(k.backdropFilter) }"""
        bars = {}
        for name, path in (('code', code), ('image', os.path.join(ROOT, 'test', 'fixtures', 'img.png'))):
            page.render(path)
            page.cmd('@wait:0.3')
            bars[name] = page.js(BAR)
            page.cmd(f'@shot:{SHOTS}/minimal-chrome-{name}.png')
        slots = ['raw', 'find-btn', 'aa', 'edit']
        check(all(b['shown'] and 'kind' in b['shown'] and 'kind' not in b['hidden'] and [x for x in b['shown'] if x in slots] == slots
                  and set(b['gaps']) <= {6} and b['kindBlur'] and b['kindBg'] not in ('rgba(0, 0, 0, 0)', 'transparent') for b in bars.values())
              and bars['code']['hidden'] == ['raw', 'edit'] and bars['image']['hidden'] == slots,
              'minimal chrome: a hidden Raw, Find, Aa or Open keeps its slot, unseen, so the floating buttons never move; the kind sits on their material',
              json.dumps(bars))
        page.apply(minimalChrome=False)
        check(page.js("return getComputedStyle(document.getElementById('frame')).display") == 'block', 'minimal chrome switches off live')
        page.cmd('@load:{}')

        # ---- selecting in the editor with the mouse, as in a text view ----
        sel_md = os.path.join(page.out, 'select.md')
        SRC = 'alpha beta gamma\ndelta epsilon\nzeta eta'
        open(sel_md, 'w').write('# Select\n\n' + SRC + '\n\nAfter.\n')
        page.render(sel_md)
        page.cmd('@eval:' + MOUSE)
        click(page, '#doc > p')
        ed = lambda js: page.js('return __ed.' + js)
        at = SRC.index
        check(page.js('return editing && editing.text') == SRC, 'editor select: the paragraph is edited', page.js('return editing && editing.text'))
        r = ed(f'click({at("beta")})')
        check(r == [at('beta'), 0, None], 'editor select: a click places the caret', json.dumps(r))
        r = ed(f'drag({at("beta")}, {at("gamma")})')
        check(r == [[at('beta'), 5, 'beta '], [at('beta'), 5, 'beta ']], 'editor select: a drag selects from the press to the pointer, live, and the click after it keeps it', json.dumps(r))
        r = ed(f'drag({at("gamma")}, {at("beta")})')
        check(r[1] == [at('beta'), 5, 'beta '], 'editor select: a drag backward selects back to the pointer', json.dumps(r))
        r = ed(f'drag({at("pha")}, {at("psilon")})')
        check(r[1] == [at('pha'), at('psilon') - at('pha'), SRC[at('pha'):at('psilon')]], 'editor select: a drag across lines', json.dumps(r))
        r = ed(f'drag({at("eta", at("zeta"))}, {at("lpha")})')
        check(r[1] == [at('lpha'), at('eta', at('zeta')) - at('lpha'), SRC[at('lpha'):at('eta', at('zeta'))]],
              'editor select: a drag backward across lines', json.dumps(r))
        out = page.js("const r = document.querySelector('#doc > .md-editing').getBoundingClientRect(); return [r.left + 5, r.bottom + 40]")
        r = ed(f'drag({at("delta")}, {json.dumps(out)})')
        still = page.js("return !!document.querySelector('#doc > .md-editing')")
        check(r[1] and r[1][:2] == [at('delta'), len(SRC) - at('delta')] and still,
              'editor select: a drag below the editor selects to its end, and letting go outside it keeps the edit', json.dumps([r, still]))
        r = ed(f'click({at("epsilon") + 2}, 2)')
        check(r == [at('epsilon'), 7, 'epsilon'], 'editor select: a double-click selects the word', json.dumps(r))
        r = ed(f'drag({at("beta") + 1}, {at("psilon")}, 2)')
        check(r[1] == [at('beta'), at('epsilon') + 7 - at('beta'), SRC[at('beta'):at('epsilon') + 7]],
              'editor select: a double-click drag extends by whole words', json.dumps(r))
        r = ed(f'drag({at("psilon")}, {at("lpha")}, 2)')
        check(r[1] and r[1][:2] == [0, at('epsilon') + 7], 'editor select: a double-click drag backward keeps the first word whole', json.dumps(r))
        r = ed(f'click({at("psilon")}, 3)')
        check(r == [at('delta'), len('delta epsilon\n'), 'delta epsilon\n'], 'editor select: a triple-click selects the line with its line break', json.dumps(r))
        r = ed(f'click({at("eta", at("zeta"))}, 3)')
        check(r == [at('zeta'), len('zeta eta'), 'zeta eta'], 'editor select: a triple-click on the last line selects to the end', json.dumps(r))
        r = ed(f'drag({at("lpha")}, {at("psilon")}, 3)')
        check(r[1] and r[1][:2] == [0, at('zeta')], 'editor select: a triple-click drag extends by lines', json.dumps(r))
        ed(f'click({at("beta")})')
        r = ed(f'click({at("psilon")}, 1, {{ shift: true }})')
        r2 = ed(f'click({at("lpha")}, 1, {{ shift: true }})')
        check(r[:2] == [at('beta'), at('psilon') - at('beta')] and r2 == [at('lpha'), at('beta') - at('lpha'), 'lpha '],
              'editor select: a shift-click extends the selection from where it was anchored, either way', json.dumps([r, r2]))
        res = page.cmd('@eval:__ed.drag(' + str(at('beta')) + ', ' + str(at('gamma')) + '); 0')
        sent = [m for m in res['messages'] if m.get('type') == 'editSelect']
        check(sent and int(sent[-1]['start']) == at('beta') and int(sent[-1]['length']) == 5, 'editor select: the dragged range is sent to the writer, so typing replaces it',
              json.dumps(sent)[:300])
        page.cmd('@eval:sb.editEnd({}); 0')
        page.cmd('@wait:0.3')
        moved = page.js("""const p = document.querySelector('#doc > p'), r = p.getBoundingClientRect();
          const ev = (t, x) => p.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: r.top + 4, detail: 1, buttons: t === 'mouseup' ? 0 : 1 }));
          ev('mousedown', r.left + 2); ev('mousemove', r.left + 60);
          getSelection().selectAllChildren(p);
          ev('mouseup', r.left + 60); ev('click', r.left + 60);
          const out = [!!document.querySelector('#doc > .md-editing'), !!editing]; getSelection().removeAllRanges(); return out;""")
        check(moved == [False, False], 'editor select: a drag that selects page text starts no edit', json.dumps(moved))
        tool = os.path.join(page.out, 'select.txt')
        open(tool, 'w').write(SRC + '\n')
        page.render(tool)
        page.cmd('@wait:0.3')
        r = click(page, '#doc pre.code')
        whole = page.js('return !!(editing && editing.whole)')
        r = ed(f'drag({at("pha")}, {at("psilon")})') if whole else None
        r3 = ed(f'click({at("psilon")}, 3)') if whole else None
        check(whole and r[1] and r[1][:2] == [at('pha'), at('psilon') - at('pha')] and r3 and r3[:2] == [at('delta'), len('delta epsilon\n')],
              'editor select: in a whole-file edit, a drag across lines and a triple-click select as in a block', json.dumps([whole, r, r3]))
        page.cmd('@eval:sb.editEnd({}); 0')

        # ---- the editor's selection with the mouse: what a drag past the visible text or a stray click must not do ----
        page.render(sel_md)
        click(page, '#doc > p')
        ed(f'click({at("beta")})')
        r = ed(f'click({at("gamma")}, 1, {{ ctrl: true }})')
        ed(f'drag({at("gamma")}, {at("delta")})')
        r2 = page.js(f"__ed.fire('mousedown', {at('beta')}, 1, {{ ctrl: true }}); __ed.fire('mouseup', {at('beta')}, 1, {{ ctrl: true }}); return __ed.state()")
        check(r == [at('beta'), 0, None] and r2 == [at('gamma'), at('delta') - at('gamma'), SRC[at('gamma'):at('delta')]],
              'editor select: a control-click (the context menu) leaves the caret and selection alone', json.dumps([r, r2]))
        r = ed(f'drag({at("psilon")}, {at("lpha")}, 2)')
        r2 = ed(f'click({at("beta")}, 1, {{ shift: true }})')
        check(r[1] and r[1][:2] == [0, at('epsilon') + 7] and r2[:2] == [at('beta'), at('epsilon') + 7 - at('beta')],
              'editor select: after a drag backward by words, a shift-click keeps the far end of the first word', json.dumps([r, r2]))
        ed(f'click({at("beta")})')
        r = ed(f'click({at("psilon")}, 2, {{ shift: true }})')
        check(r[:2] == [at('beta'), at('epsilon') + 7 - at('beta')], 'editor select: a shift-double-click extends by whole words', json.dumps(r))
        r = page.js(f"""__ed.fire('mousedown', {at('beta')}); __ed.fire('mousemove', {at('gamma')}, 1, {{ buttons: 0 }});
          __ed.fire('click', {at('delta')}); return __ed.state()""")
        check(r == [at('delta'), 0, None], 'editor select: a click after a press whose release was lost still places the caret', json.dumps(r))
        page.cmd('@eval:sb.editEnd({}); 0')

        PAST = """const k = __ed.mid(), y0 = scrollY; __ed.fire('mousedown', k); __ed.fire('mousemove', [__X__, __Y__]);
          return { k, y0, now: __ed.state(), len: editing.text.length };"""
        LATER = "const s = __ed.state(), y = scrollY; __ed.fire('mouseup', [5, 5]); __ed.fire('click', [5, 5]); return { s, y, editing: !!editing };"
        def past(x, y, wait=0.4):
            a = page.js(PAST.replace('__X__', x).replace('__Y__', y))
            page.cmd(f'@wait:{wait}')
            return a, page.js(LATER)
        LONG = ''.join(f'line {i:03} alpha beta\n' for i in range(200))
        for kind, path, body, sel in (('a whole-file edit', 'long.txt', LONG, '#doc pre.code'),
                                      ('a block taller than the window', 'tall.md', '\n'.join(f'row {i:03} alpha beta' for i in range(200)) + '\n', '#doc > p')):
            f = os.path.join(page.out, path)
            open(f, 'w').write(body)
            page.render(f)
            page.cmd('@wait:0.3')
            click(page, sel)
            page.cmd('@eval:scrollTo(0, 1500); 0')
            a, b = past('innerWidth / 2', '5')
            ok_up = a['now'] and 0 < a['now'][0] < a['k'] and a['now'][0] + a['now'][1] == a['k'] and b['y'] < a['y0'] and 0 <= b['s'][0] < a['now'][0] and b['editing']
            check(ok_up, f'editor select: in {kind}, a drag up over the toolbar row extends to the top row shown and scrolls up, the selection following', json.dumps([a, b]))
            page.cmd('@eval:scrollTo(0, 1500); 0')
            a, b = past('innerWidth / 2', '-5')
            check(a['now'] and 0 < a['now'][0] < a['k'] and b['y'] < a['y0'] and b['editing'],
                  f'editor select: in {kind}, a drag above the window does not jump to the start', json.dumps([a, b]))
            page.cmd('@eval:scrollTo(0, 1500); 0')
            a, b = past('innerWidth / 2', 'innerHeight + 10')
            e1, e2 = (a['now'][0] + a['now'][1]) if a['now'] else -1, (b['s'][0] + b['s'][1]) if b['s'] else -1
            check(a['now'] and a['now'][0] == a['k'] and a['k'] < e1 < a['len'] and b['y'] > a['y0'] and e1 < e2 <= a['len'] and b['editing'],
                  f'editor select: in {kind}, a drag below the window extends to the bottom row shown and scrolls down, not to the end', json.dumps([a, b]))
            page.cmd('@eval:scrollTo(0, 1500); 0')
            a, b = past('-5', 'innerHeight / 2 + 60', 0.1)
            e1 = (a['now'][0] + a['now'][1]) if a['now'] else -1
            check(a['now'] and a['now'][0] == a['k'] and a['k'] < e1 < a['k'] + 200 and b['y'] == a['y0'],
                  f'editor select: in {kind}, a drag left of the text selects to that row, not to the end', json.dumps([a, b]))
            page.cmd('@eval:sb.editEnd({}); scrollTo(0, 0); 0')

        # A release the page never sees, or a text the writer changes under the drag, ends it.
        page.render(os.path.join(page.out, 'long.txt'))
        page.cmd('@wait:0.3')
        click(page, '#doc pre.code')
        stops = {}
        for name, end in (('blur', "window.dispatchEvent(new Event('blur'))"),
                          ('hidden', "Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden"),
                          ('pointercancel', "document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }))")):
            page.cmd('@eval:scrollTo(0, 1500); 0')
            page.js("const k = __ed.mid(); __ed.fire('mousedown', k); __ed.fire('mousemove', [innerWidth / 2, innerHeight + 40]); return 0")
            page.cmd('@wait:0.2')
            a = page.js(end + '; return [scrollY, __ed.state()]')
            page.cmd('@wait:0.5')
            b = page.js('return [scrollY, __ed.state()]')
            page.js("__ed.fire('mousemove', [innerWidth / 2, innerHeight + 40]); return 0")
            page.cmd('@wait:0.2')
            c = page.js("const r = [scrollY, __ed.state()]; __ed.fire('mouseup', [5, 5]); return r")
            stops[name] = [a, b, c]
        check(all(a[0] > 1500 and a == b == c for a, b, c in stops.values()),
              'editor select: a drag scrolling the page stops when the window loses focus, hides, or the pointer is cancelled', json.dumps(stops)[:600])
        page.cmd('@eval:scrollTo(0, 1500); 0')
        r = page.js("""const k = __ed.mid(); __ed.fire('mousedown', k); __ed.fire('mousemove', [innerWidth / 2, innerHeight / 2 + 60]);
          const n = editing.text.length;
          sb.textUpdate({ seq: editing.seq, from: 0, to: n - 1000, insert: '', selStart: 10, selLen: 0, keyTime: 0 });
          const after = __ed.state();
          __ed.fire('mousemove', [innerWidth / 2, innerHeight / 2 - 60]); __ed.fire('mouseup', [5, 5]);
          return { after, moved: __ed.state(), len: editing.text.length };""")
        check(r['after'] == [10, 0, None] and r['moved'] == [10, 0, None] and r['len'] == 1000,
              'editor select: the writer changing the text under a drag ends the drag, which leaves the new selection alone', json.dumps(r))
        page.cmd('@eval:sb.editEnd({}); scrollTo(0, 0); 0')

        # ---- ↑ and ↓ in the editor move by the lines as wrapped on screen, as in a text view ----
        words = ' '.join(f'word{i}' for i in range(60))
        WR = words + '\nab\n' + words
        wrap_md = os.path.join(page.out, 'wrap.md')
        open(wrap_md, 'w').write(WR + '\n')
        page.render(wrap_md)
        page.cmd('@eval:' + MOUSE)
        page.cmd('@eval:' + ARROWS)
        click(page, '#doc > p')
        mv = lambda js: page.js('return ' + js)
        lh = mv('__lh()')
        k = WR.index('word5')
        mv(f'__ed.click({k})')
        b0 = mv(f'__box({k})')
        r = mv('__mv(true)')
        b1 = mv(f'__box({r[0]})')
        check(r and r[1] == 0 and 0 < r[0] < len(words) and abs(b1[1] - b0[1] - lh) < 2 and abs(b1[0] - b0[0]) < 12,
              'editor arrows: ↓ in a wrapped paragraph goes to the next line on screen at the same x, not the next line of text',
              json.dumps([k, b0, r, b1, lh]))
        r2 = mv('__mv(false)')
        check(r2 == [k, 0], 'editor arrows: ↑ comes back to where ↓ started', json.dumps([k, r2]))
        r = mv('__mv(true, true)')
        b2 = mv(f'__box({r[0] + r[1]})')
        check(r and r[0] == k and abs(b2[1] - b0[1] - lh) < 2 and abs(b2[0] - b0[0]) < 12,
              'editor arrows: ⇧↓ extends the selection by one line on screen', json.dumps([r, b0, b2]))
        r = mv('__mv(false, true)')
        check(r == [k, 0], 'editor arrows: ⇧↑ then takes it back, the start held', json.dumps(r))
        r = mv(f'(__ed.click({k}), __mv(false, true))')
        check(r == [0, k], 'editor arrows: ⇧↑ on the first line on screen selects to the start', json.dumps(r))
        r = mv(f'(__ed.click({k}), __mv(false))')
        check(r == [0, 0], 'editor arrows: ↑ on the first line on screen goes to the start of the text', json.dumps(r))
        k3 = len(WR) - 3
        r = mv(f'(__ed.click({k3}), __mv(true))')
        check(r == [len(WR), 0], 'editor arrows: ↓ on the last line on screen goes to the end of the text', json.dumps(r))
        # The goal x: through the short line "ab" and on into the long one below, ↓ comes back to the x it started at.
        last1 = mv(f"""(() => {{ const el = document.querySelector(EDITOR_EL); let k = {len(words)};
          const top = caretBox(el, k - 1).top; while (k > 0 && caretBox(el, k - 1).top === top) k--; return k; }})()""")
        kx = last1 + 2
        bx = mv(f'(__ed.click({kx}), __box({kx}))')
        ra = mv('__mv(true)')
        rb = mv('__mv(true)')
        bb = mv(f'__box({rb[0]})')
        check(ra and ra[1] == 0 and len(words) + 1 <= ra[0] <= len(words) + 3,
              'editor arrows: ↓ onto a short line goes to the nearest place on it', json.dumps([kx, bx, ra]))
        check(rb and len(words) + 3 < rb[0] and abs(bb[0] - bx[0]) < 12, 'editor arrows: a second ↓ keeps the x the first started from, past the short line',
              json.dumps([bx, ra, rb, bb]))
        # Past the end of a wrapped line: the caret stays on the line below, and the next ↓ goes one line further, not two.
        e1 = mv(f"""(() => {{ const el = document.querySelector(EDITOR_EL); let k = 1; const top = caretBox(el, 0).top;
          while (caretBox(el, k + 1).top === top) k++; return k; }})()""")
        ys = mv(f'(__ed.click({e1}), [__box({e1}), __box(__mv(true)[0]), __box(__mv(true)[0])])')
        check(ys and abs(ys[1][1] - ys[0][1] - lh) < 2 and abs(ys[2][1] - ys[1][1] - lh) < 2 and ys[1][0] > ys[0][0] - 40,
              'editor arrows: from the end of a wrapped line, ↓ goes to the end of each next line on screen, one at a time', json.dumps([e1, ys, lh]))
        mv('__mv(false)')
        page.js("Object.assign(editing, { selStart: editing.selStart + 1 }); keepGoal(); return 0")
        g = mv('editing.goal')
        check(g is None, 'editor arrows: a move across (or a click, or typing) forgets the x a run of ↑ and ↓ kept', json.dumps(g))
        r = page.cmd('@eval:sb.editMove({ seq: editing.seq, down: true, extend: false, start: 0, length: 0 }); sb.editMove({ seq: -5, down: true, extend: false, start: 0, length: 0 }); 0')
        sent = [[int(m['start']), int(m['length'])] for m in r['messages'] if m.get('type') == 'editMoved']
        check(len(sent) == 2 and 0 < sent[0][0] < len(words) and sent[1] == [-1, 0],
              'editor arrows: the page answers the writer with the selection, or -1 (the writer moves itself) for an edit not on screen', json.dumps(sent))
        page.cmd('@eval:sb.editEnd({}); 0')

        for kind, path, settings, raw in (('a whole-file edit with wrapped lines', 'wrap.txt', {'wrapText': True}, False),
                                          ('the Raw view of Markdown, wrapped', 'wrap-raw.md', {'wrapMarkdown': True}, True)):
            f = os.path.join(page.out, path)
            open(f, 'w').write(WR + '\n')
            page.apply(**settings)
            page.render(f)
            page.cmd('@wait:0.3')
            if raw:
                # The harness renders Markdown without the extension's editable flag, which Raw's code view needs to be edited.
                page.cmd("@eval:current.editable = true; document.getElementById('raw').click(); 0")
                page.cmd('@wait:0.3')
            click(page, '#doc pre.code')
            whole = mv('!!(editing && editing.whole)')
            lh = mv('__lh()')
            b0 = mv(f'(__ed.click({k}), __box({k}))') if whole else None
            r = mv('__mv(true)') if whole else None
            b1 = mv(f'__box({r[0]})') if r else None
            check(whole and r and 0 < r[0] < len(words) and abs(b1[1] - b0[1] - lh) < 2 and abs(b1[0] - b0[0]) < 12,
                  f'editor arrows: in {kind}, ↓ goes to the next line on screen', json.dumps([whole, b0, r, b1, lh]))
            page.cmd('@eval:sb.editEnd({}); 0')
            if raw:
                page.cmd("@eval:document.getElementById('raw').click(); 0")
            page.apply(**{key: False for key in settings})
        # A word too long for a line breaks inside it: past the end of the line, ↓ goes to the end of the next line, not a
        # character before it.
        f = os.path.join(page.out, 'longword.txt')
        open(f, 'w').write('x' * 500 + '\n')
        page.apply(wrapText=True)
        page.render(f)
        page.cmd('@wait:0.3')
        click(page, '#doc pre.code')
        r = mv("""(() => { const el = document.querySelector(EDITOR_EL); let n = 1; const top = caretBox(el, 0).top;
          while (caretBox(el, n).top === top) n++;
          Object.assign(editing, { selStart: n - 1, selLen: 0 });
          editing.goal = { x: 1e4, y: (caretBox(el, 0).top + caretBox(el, 0).bottom) / 2 - el.getBoundingClientRect().top, text: editing.text, at: [n - 1, 0] };
          return [n, __mv(true)]; })()""")
        check(r and r[1] == [2 * r[0], 0], 'editor arrows: past the end of a line broken inside a long word, ↓ goes to the end of the next line', json.dumps(r))
        page.cmd('@eval:sb.editEnd({}); 0')
        page.apply(wrapText=False)
        CODE = 'first line of code\nab\nthird line of code\n'
        f = os.path.join(page.out, 'nowrap.txt')
        open(f, 'w').write(CODE)
        page.render(f)
        page.cmd('@wait:0.3')
        click(page, '#doc pre.code')
        r = mv('(__ed.click(9), [__mv(true), __mv(true), __mv(false, false, 2), __mv(true, true)])')
        check(r == [[21, 0], [31, 0], [9, 0], [9, 12]],
              'editor arrows: lines that do not wrap keep the column, through a short line, and ⇧↓ selects to the same column below', json.dumps(r))
        page.cmd('@eval:sb.editEnd({}); 0')

        csp = [l for l in page.logs if 'csp blocked' in l]
        errs = [l for l in page.logs if l.startswith(('rejection', 'mermaid')) or ' @' in l]
        check(not csp and not errs, 'no CSP violations or page errors logged', json.dumps(csp + errs)[:300])
    finally:
        page.close()

    print(f'\n{sum(results)}/{len(results)} theme checks passed; screenshots in {SHOTS}')
    sys.exit(0 if all(results) else 1)


if __name__ == '__main__':
    main()
