/* CASTLINE v34 APP slice regression tests (standalone).
   Run: node tests/test_v34_app.js   (exit nonzero on failure)
   Gemini v33 P2-1: renderMap() capped COMBINED shown utility+Operator
   markers at 250 with no truncation note on the map card (notes were
   per-panel only), so e.g. 200 utility + 100 Operator silently
   omitted 50 Operator markers. v34 inserts an accessible note after
   the map SVG naming drawn/total and per-kind omitted counts.
   Coordinator merge: append to tests/test_app.js or keep standalone.
   This slice does NOT bump version strings (coordinator does). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const root = path.join(__dirname, '..');
let pass = 0;
function ok(name, fn) { fn(); pass++; console.log('ok -', name); }

/* Harness in the test_app.js style, but getElementById does NOT
   auto-create #mapTruncationNote and document.createElement /
   querySelector('svg.map') exist, so the note's creation, placement
   after the SVG, and reuse across renders are really exercised. */
function makeHarness() {
  const byId = new Map(); const all = [];
  class El {
    constructor(tag, attrs) {
      this.tagName = (tag || 'div').toUpperCase(); this.children = []; this.parent = null;
      this.dataset = {}; this.style = {}; this.attrs = {}; this.listeners = {};
      this._classes = new Set(); this._innerHTML = ''; this.textContent = ''; this.value = '';
      this.hidden = false; this.tabIndex = 0; this.detached = false;
      const self = this;
      this.classList = {
        add: (...c) => c.forEach(x => self._classes.add(x)),
        remove: (...c) => c.forEach(x => self._classes.delete(x)),
        contains: (c) => self._classes.has(c),
        toggle: (c, force) => { if (force === undefined) force = !self._classes.has(c); force ? self._classes.add(c) : self._classes.delete(c); return force; }
      };
      if (attrs) for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
      all.push(this);
    }
    get parentNode() { return this.parent; }
    get nextSibling() {
      if (!this.parent) return null;
      const i = this.parent.children.indexOf(this);
      return i >= 0 && i + 1 < this.parent.children.length ? this.parent.children[i + 1] : null;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'id') byId.set(v, this);
      if (k === 'class') this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
      if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(v);
      if (k === 'hidden') this.hidden = true;
    }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    removeAttribute(k) { delete this.attrs[k]; if (k === 'hidden') this.hidden = false; }
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
    dispatch(t, ev) { (this.listeners[t] || []).slice().forEach(fn => fn(ev || { preventDefault() {} })); if (t === 'click' && this.onclick) this.onclick(); }
    appendChild(c) { c.parent = this; this.children.push(c); return c; }
    insertBefore(c, ref) {
      c.parent = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i >= 0) this.children.splice(i, 0, c); else this.children.push(c);
      return c;
    }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    set innerHTML(html) {
      this._innerHTML = String(html);
      for (const c of this.children) c.detached = true;
      this.children = [];
      const re = /<(button|g|path|div|span)\b([^>]*)>/g; let m;
      while ((m = re.exec(this._innerHTML))) {
        const attrs = {}; const are = /([\w-]+)="([^"]*)"/g; let a;
        while ((a = are.exec(m[2]))) attrs[a[1]] = a[2];
        if (attrs.class || attrs['data-id'] || attrs['data-play']) {
          const el = new El(m[1], attrs); el.parent = this; this.children.push(el);
        }
      }
    }
    get innerHTML() { return this._innerHTML; }
  }
  const document = {
    activeElement: null, listeners: {},
    getElementById(id) {
      if (id === 'mapTruncationNote') return byId.get(id) || null; // app must create it
      if (!byId.has(id)) { const e = new El('div'); e.setAttribute('id', id); }
      return byId.get(id);
    },
    createElement(tag) { return new El(tag); },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    documentElement: { style: { props: {}, setProperty(k, v) { this.props[k] = v; } } },
    querySelector(sel) {
      if (sel === 'svg.map') return this._svg;
      if (sel === '.row3') return this.getElementById('row3');
      if (sel === '.kpis') return this.getElementById('kpis');
      if (sel === 'header') return this._header || null;
      return null;
    },
    querySelectorAll(sel) {
      const live = all.filter(e => !e.detached);
      return sel.split(',').flatMap(part => {
        part = part.trim();
        const notPlay = part.includes(':not(.play)');
        const base = part.replace(':not(.play)', '');
        return live.filter(e => {
          if (notPlay && e._classes.has('play')) return false;
          if (base.startsWith('.')) return e._classes.has(base.slice(1));
          if (base === '[data-tab]') return 'tab' in e.dataset;
          if (base === '[data-id]') return 'id' in e.dataset;
          if (/^[a-z]+$/.test(base)) return e.tagName === base.toUpperCase();
          return false;
        });
      });
    }
  };
  const tabs = ['tend', 'op', 'anti'].map(t => { const e = new El('button'); e.setAttribute('data-tab', t); return e; });
  document._header = new El('header'); document._header.offsetHeight = 140;
  const row2 = new El('div'); row2.setAttribute('class', 'chromeRow row2');
  new El('main'); new El('footer');
  /* map card shape from index.html: section.card > h2#mapTitle, svg.map, details.howto */
  const card = new El('section'); card.setAttribute('class', 'card');
  const mapTitle = new El('h2'); mapTitle.setAttribute('id', 'mapTitle'); card.appendChild(mapTitle);
  const svg = new El('svg'); svg.setAttribute('class', 'map'); card.appendChild(svg);
  const howto = new El('details'); howto.setAttribute('class', 'howto'); card.appendChild(howto);
  document._svg = svg;
  const defaults = { fOpponent: 'Team Aurora*', fMap: 'Skyline*', fSide: 'Defense', fPhase: 'All phases', fUtility: 'All utility', fMin: '20' };
  for (const [id, v] of Object.entries(defaults)) document.getElementById(id).value = v;
  const sandbox = {
    console, document, navigator: { userAgent: 'node', onLine: true },
    location: { protocol: 'file:' }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    Event: class { constructor(type) { this.type = type; } }
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/data.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/app.js'), 'utf8'), sandbox);
  const setFilter = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatch('change'); };
  return { document, tabs, setFilter, DATA: sandbox.CASTLINE_DATA, card, svg, howto };
}

const baseRec = (h, id) => h.DATA.records.find(r =>
  r.id === id && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
/* Replace the record set with nUtil utility + nOp Operator eligible,
   drawable records in the given order, then re-render. */
function loadRecords(h, specs) {
  if (!h._bases) h._bases = { util: { ...baseRec(h, 'a-recon') }, op: { ...baseRec(h, 'operator') } };
  const { util, op } = h._bases;
  const recs = [];
  for (const [kind, n, tag] of specs) {
    for (let i = 0; i < n; i++) {
      recs.push({ ...(kind === 'op' ? op : util), id: tag + '-' + i, title: tag + ' ' + i, steps: [] });
    }
  }
  h.DATA.records.splice(0, h.DATA.records.length, ...recs);
  h.setFilter('fMin', '20');
  return recs;
}
const note = (h) => h.document.getElementById('mapTruncationNote');
const cast = (h) => h.document.getElementById('castLayer').innerHTML;
const markerCount = (h) => (cast(h).match(/class="marker[ "]/g) || []).length;

ok('v34 map note: 200 utility + 100 Operator labels 50 omitted Operator markers', () => {
  const h = makeHarness();
  loadRecords(h, [['util', 200, 'util'], ['op', 100, 'op']]);
  assert.strictEqual(markerCount(h), 250, 'combined cap kept');
  assert.ok(cast(h).includes('data-id="util-199"') && cast(h).includes('data-id="op-49"'),
    'first 250 in record order drawn');
  assert.ok(!cast(h).includes('data-id="op-50"'), 'op-50..99 omitted by cap');
  const n = note(h);
  assert.ok(n, 'note element created by app.js');
  assert.strictEqual(n.hidden, false, 'note visible');
  assert.strictEqual(n.textContent,
    'Map truncated: showing first 250 of 300 markers — 50 Operator markers not drawn. ' +
    'Narrow filters to see the rest.');
  assert.strictEqual(n.getAttribute('role'), 'status', 'accessible live note');
  assert.ok(n._classes.has('mapTruncationNote') && n._classes.has('empty'), 'note classes');
  assert.strictEqual(n.parent, h.card, 'note on the map card');
  assert.strictEqual(h.card.children[h.card.children.indexOf(h.svg) + 1], n,
    'note directly after the map SVG, before How-to-read');
  assert.strictEqual(h.svg.getAttribute('aria-describedby'), 'mapTruncationNote',
    'map described by the truncation note');
  /* the P2-1 gap: neither per-kind panel truncates here */
  assert.ok(!h.document.getElementById('panel-tend').innerHTML.includes('Showing first 250'),
    'utility panel (200) has no truncation note');
  assert.ok(!h.document.getElementById('panel-op').innerHTML.includes('Showing first 250'),
    'Operator panel (100) has no truncation note');
});

ok('v34 map note: record order preserved, no kind reprioritised', () => {
  const h = makeHarness();
  loadRecords(h, [['op', 100, 'op'], ['util', 200, 'util']]);
  assert.strictEqual(markerCount(h), 250);
  assert.ok(cast(h).includes('data-id="op-99"') && cast(h).includes('data-id="util-149"'),
    'Operator-first order drawn first');
  assert.ok(!cast(h).includes('data-id="util-150"'), 'util-150..199 omitted');
  assert.strictEqual(note(h).textContent,
    'Map truncated: showing first 250 of 300 markers — 50 utility markers not drawn. ' +
    'Narrow filters to see the rest.');
});

ok('v34 map note: both kinds omitted are both named', () => {
  const h = makeHarness();
  loadRecords(h, [['util', 240, 'util'], ['op', 20, 'op'], ['util', 20, 'late']]);
  assert.strictEqual(markerCount(h), 250);
  assert.strictEqual(note(h).textContent,
    'Map truncated: showing first 250 of 280 markers — 20 utility and 10 Operator markers ' +
    'not drawn. Narrow filters to see the rest.');
});

ok('v34 map note: exactly 250 hides it, 251 singular, re-render reuses one element', () => {
  const h = makeHarness();
  assert.ok(note(h) && note(h).hidden, 'sample data: note created hidden, no truncation');
  loadRecords(h, [['util', 200, 'util'], ['op', 50, 'op']]);
  assert.strictEqual(markerCount(h), 250);
  assert.strictEqual(note(h).hidden, true, 'exactly at cap: hidden');
  assert.strictEqual(note(h).textContent, '', 'exactly at cap: empty');
  assert.strictEqual(h.svg.getAttribute('aria-describedby'), null, 'no dangling describedby');
  const first = note(h);
  loadRecords(h, [['util', 200, 'util'], ['op', 51, 'op']]);
  assert.strictEqual(note(h), first, 'same element reused across renders');
  assert.strictEqual(h.card.children.filter(c => c === first).length, 1, 'inserted once');
  assert.strictEqual(note(h).hidden, false);
  assert.strictEqual(note(h).textContent,
    'Map truncated: showing first 250 of 251 markers — 1 Operator marker not drawn. ' +
    'Narrow filters to see the rest.');
  h.setFilter('fMin', '45'); /* n=44/41 now suppressed: nothing shown */
  assert.strictEqual(markerCount(h), 0);
  assert.strictEqual(note(h).hidden, true, 'note hides again when truncation clears');
  assert.strictEqual(note(h).textContent, '');
  assert.strictEqual(h.svg.getAttribute('aria-describedby'), null);
});

ok('v34 map note: undrawable/suppressed records do not inflate the marker total', () => {
  const h = makeHarness();
  const util = { ...baseRec(h, 'a-recon') };
  const recs = [];
  for (let i = 0; i < 250; i++) recs.push({ ...util, id: 'util-' + i, title: 'util ' + i, steps: [] });
  for (let i = 0; i < 50; i++) recs.push({ ...util, id: 'nodraw-' + i, title: 'nodraw ' + i, x: null, y: null, steps: [] });
  for (let i = 0; i < 50; i++) recs.push({ ...util, id: 'quiet-' + i, title: 'quiet ' + i, n: 5, steps: [] });
  h.DATA.records.splice(0, h.DATA.records.length, ...recs);
  h.setFilter('fMin', '20');
  assert.strictEqual(markerCount(h), 250, 'all drawable markers drawn (v31 drawable-first kept)');
  assert.strictEqual(note(h).hidden, true, 'no marker omitted, no note');
  h.DATA.records.push({ ...util, id: 'util-250', title: 'util 250', steps: [] });
  h.setFilter('fMin', '20');
  assert.strictEqual(note(h).textContent,
    'Map truncated: showing first 250 of 251 markers — 1 utility marker not drawn. ' +
    'Narrow filters to see the rest.', 'total counts drawable shown markers only');
});

ok('v34 static: note CSS, hidden wins, print/zoom-lock/version anchors intact', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(css, /\.mapTruncationNote\{margin:10px 0 0;/, 'note style present');
  assert.match(css, /@media \(forced-colors:active\)\{\.mapTruncationNote\{border:1px solid CanvasText/,
    'forced-colors note cue');
  assert.ok(css.includes('[hidden]{display:none!important}'), 'hidden note really hidden');
  assert.ok(css.includes('.empty,.mapTruncationNote{background:#fff;color:#000'),
    'print palette covers the note');
  assert.ok(css.trimEnd().endsWith('footer{color:#444}\n}'), 'CSS sentinel tail unchanged');
  assert.ok(html.includes('maximum-scale=1,user-scalable=no'), 'zoom-lock intact');
  assert.ok(html.includes('src/styles.css?v=34') && html.includes('src/app.js?v=34'),
    'version strings untouched by this slice (coordinator bumps v34)');
  assert.match(app, /renderMapTruncationNote\(drawable, list\.length\)/,
    'note driven by the same drawable list the cap slices');
  new Function(app); /* syntax valid */
});

console.log('v34-app slice tests passed (' + pass + ')');
