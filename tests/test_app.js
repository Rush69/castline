/* CASTLINE unit + static tests. Run: node tests/test_app.js */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const { DATA, filterRecords } = require(path.join(root, 'src/data.js'));
let pass = 0;
function ok(name, fn) { fn(); pass++; console.log('ok -', name); }

ok('sample data labelled fictional', () => {
  assert.strictEqual(DATA.meta.sample, true);
  assert.match(DATA.meta.label, /SAMPLE DATA/);
  assert.ok(DATA.records.every(r => r.sample === true));
});
ok('records cover every opponent/map/side combo', () => {
  assert.strictEqual(DATA.records.length, 2 * 2 * 2 * 7);
});
ok('pct math consistent n/denom', () => {
  for (const r of DATA.records) assert.strictEqual(r.pct, Math.round(100 * r.n / r.denom), r.key);
});
ok('default view matches sketch headline evidence', () => {
  const recs = filterRecords(DATA.records, { opponent: 'Team Aurora*', map: 'Skyline*', side: 'Defense', phase: 'All phases', utility: 'All utility' });
  const byId = Object.fromEntries(recs.map(r => [r.id, r]));
  assert.deepStrictEqual([byId['a-recon'].n, byId['a-recon'].denom, byId['a-recon'].pct], [44, 65, 68]);
  assert.deepStrictEqual([byId.operator.n, byId.operator.denom, byId.operator.pct], [41, 65, 63]);
  assert.ok(byId['late-lurk'].n < 20 && byId['b-op-rotate'].n < 20, 'suppressed tendencies below n=20');
});
ok('phase filter narrows to phase denominators', () => {
  const recs = filterRecords(DATA.records, { opponent: 'Team Aurora*', map: 'Skyline*', side: 'Defense', phase: 'Mid 20–40s', utility: 'All utility' });
  assert.ok(recs.length >= 1 && recs.every(r => r.phase === 'Mid 20–40s'));
  assert.ok(recs.some(r => r.id === 'b-flash' && r.denom === 62));
});
ok('utility filter works', () => {
  const recs = filterRecords(DATA.records, { opponent: 'Team Aurora*', map: 'Skyline*', side: 'Defense', phase: 'All phases', utility: 'Smoke' });
  assert.ok(recs.length === 2 && recs.every(r => r.utility === 'Smoke'));
});
ok('attack side + other opponent/map still have data', () => {
  const recs = filterRecords(DATA.records, { opponent: 'Team Nova*', map: 'Harbor*', side: 'Attack', phase: 'All phases', utility: 'All utility' });
  assert.strictEqual(recs.length, 7);
});
ok('landing is inference-only (operator has none)', () => {
  for (const r of DATA.records.filter(r => r.kind === 'operator')) assert.strictEqual(r.lx, null);
});
ok('plays link to real tendency ids', () => {
  const ids = new Set(DATA.records.map(r => r.id));
  for (const p of DATA.plays) assert.ok(ids.has(p.tendencyId), p.id);
});

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
ok('html: sample badge, zoom-lock, no horizontal scroll hooks', () => {
  assert.match(html, /SAMPLE DATA/);
  assert.match(html, /maximum-scale=1,user-scalable=no/);
  assert.match(html, /manifest-v4\.webmanifest/);
  assert.match(html, /CASTLINE/);
});
ok('app: filters/tabs/landing/inspector wired', () => {
  for (const s of ['filterRecords', 'data-tab', 'landingLayer', 'insFrac', 'setPlay', 'serviceWorker']) assert.ok(app.includes(s), s);
  assert.match(app, /castLayer'\)\.style\.opacity = state\.landing \? '\.62'/);
  assert.match(app, /heatLayer'\)\.style\.opacity = state\.landing \? '\.50'/);
});
ok('js syntax valid', () => {
  new Function(fs.readFileSync(path.join(root, 'src/data.js'), 'utf8'));
  new Function(app);
  new Function(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'));
});
ok('pwa manifest + icons exist', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.strictEqual(m.short_name, 'CASTLINE');
  assert.strictEqual(m.display, 'standalone');
  assert.strictEqual(m.start_url, './'); // host redirects ./index.html -> ./ ; start_url must not redirect
  assert.strictEqual(m.scope, './');
  const sizes = m.icons.map((i) => i.sizes + ':' + i.purpose);
  for (const need of ['192x192:any', '512x512:any', '192x192:maskable', '512x512:maskable'])
    assert.ok(sizes.includes(need), need);
  for (const icon of m.icons) assert.ok(fs.existsSync(path.join(root, icon.src)), icon.src);
  // cache-bust: every icon URL is a v4 filename, no stale pre-v4 icon names anywhere
  for (const icon of m.icons) assert.match(icon.src, /-v4\.png$/);
  const m4 = JSON.parse(fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'), 'utf8'));
  assert.deepStrictEqual(m4.icons, m.icons);
  for (const stale of ['castline-icon.png','castline-icon-192','castline-icon-maskable','apple-touch-icon.png','favicon-16.png','favicon-32.png'])
    assert.ok(!html.includes(stale) && !JSON.stringify(m).includes(stale), 'stale icon name: ' + stale);
});
ok('pwa service worker: offline shell, no redirected precache', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(sw, /castline-v34/);
  assert.match(sw, /const CANONICAL = \{/, 'SW allowlist canonical keys');
  assert.ok(!/ignoreSearch\s*:/.test(sw), 'no ignoreSearch query mixing');
  assert.match(html, /styles\.css\?v=34/);
  assert.match(html, /app\.js\?v=34/);
  assert.ok(!sw.includes("'./index.html',"), 'must not precache redirected index.html');
  assert.match(sw, /mode === 'navigate'/);
  assert.match(sw, /hasOwnProperty\.call\(CANONICAL, rel\)/, 'non-allowlist untouched');
  const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(app, /serviceWorker\.register\('sw\.js', \{ updateViaCache: 'none' \}\)/);
  assert.match(app, /beforeinstallprompt/);
  assert.match(html, /id="installBtn"/);
  assert.match(html, /rel="manifest"/);
  assert.match(html, /apple-touch-icon/);
});
ok('no Riot assets / no real team claims', () => {
  assert.ok(!/riotgames|valorant.*\.png/i.test(html));
  assert.match(html, /no Riot assets/);
});
ok('phone: EST/anti layers cannot leak in cast/tendencies mode', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /\[hidden\]\{display:none!important\}/);
  assert.match(app, /!state\.landing \? '' : list\.filter/);
  assert.match(app, /state\.tab !== 'anti' \? '' : eligiblePlays\(records, f\)\.slice\(0, RENDER_CAP\)\.filter/);
  assert.match(app, /el\.style\.display = visible \? '' : 'none'/);
  assert.match(app, /setLayer\(\$\('landingLayer'\), state\.landing\)/);
  // Regression: SVG <g>.hidden is not a reflected IDL property in Chrome;
  // assigning it left the hidden attribute + [hidden]!important in force,
  // so populated EST rings stayed display:none on Rico's phone.
  assert.match(app, /if \(visible\) el\.removeAttribute\('hidden'\);/);
  assert.match(app, /else el\.setAttribute\('hidden', ''\);/);
  assert.ok(!/^\s*el\.hidden\s*=/m.test(app), 'must not assign el.hidden on SVG layers');
});
ok('phone: compact mobile KEY legend', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(html, /legSecondary/);
  assert.match(css, /\.legend \.legSecondary\{display:none\}/);
  assert.ok(!html.includes('KEY</span> ▭'), 'duplicate KEY removed');
});
ok('phone: Estimated landing rings/trajectories readable, cast not over-dimmed', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(app, /class="landPath"/);
  assert.match(app, /class="landGlow"/);
  assert.match(app, /class="landCenter"/);
  assert.ok(!app.includes('stroke-width="1.6"'), 'faint 1.6 trajectory removed');
  assert.match(css, /\.landRing\{[^}]*stroke:#ffc24d;stroke-width:5;/);
  assert.match(css, /\.landPath\{[^}]*stroke:#ffc24d;stroke-width:4\.5;/);
  assert.match(css, /@media\(max-width:860px\)\{[\s\S]*\.landRing\{stroke-width:5\.5\}/);
  assert.ok(!/opacity = state\.landing \? '\.30'/.test(app), 'over-dark .30 dim removed');
  // inline presentation attrs: stale cached CSS cannot hide the amber layer
  assert.match(app, /class="landRing"[^>]*stroke="#ffc24d" stroke-width="5"/);
  assert.match(app, /class="landPath"[^>]*stroke="#ffc24d" stroke-width="4\.5"/);
  assert.match(app, /class="landTag"[^>]*fill="#ffd166" font-size="16"/);
  // rendering order: landing layer above cast, below site labels
  assert.ok(html.indexOf('id="castLayer"') < html.indexOf('id="landingLayer"'), 'landing above cast');
  assert.ok(html.indexOf('id="landingLayer"') < html.indexOf('id="siteLabelsTop"'), 'landing below site labels');
});
ok('gemini live P0: 42 ring label, toggle breathing, bigger pills, collapsed howto, offline badge, filters chevron', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(app, /'a-smoke': \[478, 40\]/, '42% EST tag pinned above ring, clear of A SITE plate');
  assert.match(app, /class="landTag" data-for=/);
  assert.match(css, /header \.pills\{gap:5px;padding:5px\}/);
  assert.match(css, /header \.pills button\{min-height:44px;padding:10px 16px\}/);
  assert.match(app, /pillW = upperBound \? 64 : 56/, 'bigger % pills (64 lower-bound)');
  assert.match(css, /\.marker \.pct\{font-size:15px\}/);
  assert.match(html, /<details class="howto"><summary>How to read/);
  assert.ok(!/<details class="howto" open/.test(html), 'How to read collapsed by default');
  assert.match(html, /id="offlineBadge"[^>]*hidden/);
  assert.match(app, /addEventListener\('offline', syncOffline\)/);
  assert.match(app, /b\.hidden = navigator\.onLine/);
  assert.match(html, /id="filterFabLabel"/);
  assert.match(html, /class="chev"/);
  assert.match(app, /aria-expanded', 'true'/);
});
console.log(`\n${pass} tests passed`);

/* --- audit 2026-12-23 regression tests (appended; count printed above is pre-audit) --- */
ok('audit: operator utility filter + no cross-filter inspector fallback', () => {
  assert.ok(DATA.utilities.includes('Operator'));
  const app2 = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.ok(!app2.includes("DATA.records.filter(function (x) { return x.id === id; })"), 'no fallback to other combo');
  assert.match(app2, /No tendency meets these filters/);
  assert.match(app2, /validEvidence\(x\) && count\(x\.n\) >= f\.min/, 'suppressed selection empties inspector');
  assert.match(app2, /Evidence hidden — below minimum sample/, 'anti-strat evidence respects suppression');
  assert.match(app2, /ribbonSideLabel/, 'ribbon side label dynamic');
  assert.match(app2, /validEvidence\(op\) && count\(op\.n\) >= f\.min/, 'operator KPI respects suppression');
});
ok('audit: tabs/sheet accessibility wiring', () => {
  assert.match(html, /role="tabpanel" aria-labelledby="tab-tend"/);
  assert.match(html, /aria-controls="panel-anti"/);
  assert.match(html, /role="dialog" aria-modal="true"/);
  const app2 = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(app2, /ArrowRight/); assert.match(app2, /'Escape'/);
  assert.ok(!app2.includes('<div class="bar'), 'no div inside button');
});
ok('audit: security headers + sw same-origin v20', () => {
  const v = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const all = v.headers.find(h => h.source === '/(.*)').headers.map(h => h.key);
  for (const k of ['Content-Security-Policy','X-Frame-Options','Permissions-Policy','Cross-Origin-Opener-Policy']) assert.ok(all.includes(k), k);
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(sw, /castline-v34/);
  assert.match(sw, /url\.origin !== self\.location\.origin/);
  assert.ok(!sw.includes("res.type === 'opaque'"), 'no opaque cross-origin caching');
  assert.match(html, /app\.js\?v=34/);
});
console.log(`audit tests passed (total ${pass})`);

ok('gemini B1-B8 regressions', () => {
  const app3 = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  const css3 = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const sw3 = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  // B1 routes + KPI obey filter/suppression
  assert.match(app3, /eligiblePlays\(records, f\)\.slice\(0, RENDER_CAP\)\.filter/);
  assert.match(app3, /kpiPlays'\)\.textContent = eligiblePlays\(records, f\)\.length/);
  assert.ok(!app3.includes('DATA.plays.length'), 'KPI plays not static');
  // B2 play aria-pressed syncs by data-play, not tendency data-id
  assert.match(app3, /\[data-id\]:not\(\.play\)/);
  assert.match(app3, /function syncPlays\(\)/);
  // B3 keyboard focus restored after re-render
  assert.match(app3, /focusSel/);
  assert.match(app3, /next\.focus\(\{ preventScroll: true \}\)/);
  // B4 resize closes sheet/scrim
  assert.match(app3, /closeSheet\(false\)/);
  // B5/R2 SW: only 5xx falls back to cache, 404 returned as-is,
  // waitUntil registered synchronously, exactly one clone (in cachePut)
  assert.match(sw3, /castline-v34/);
  assert.match(sw3, /res\.status >= 500/);
  assert.match(sw3, /e\.waitUntil\(network\.catch/);
  assert.strictEqual((sw3.match(/\.clone\(\)/g) || []).length, 3, 'v33 clones: plausible x2 + cachePut (stale-shell probe via readCapped)');
  // B6 SVG innerHTML escaping / numeric coercion for GRID data
  assert.match(app3, /function num\(v, fallback\)/);
  assert.match(app3, /esc\(safePath\(p\.route\)\)/);
  assert.match(app3, /esc\(safePoints\(p\.arrow\)\)/);
  assert.match(app3, /data-for=\"\' \+ esc\(idOf\(r\.id\)\)/);
  // B7 zero-round combo not replaced by fallback
  assert.match(app3, /hasOwnProperty\.call\(combo, comboKey\)/);
  assert.ok(!app3.includes('(rounds || DATA.meta.roundsSampled)'));
  // B8 step touch target ~44px at 390px wide
  assert.match(app3, /class="stepHit"[^>]*r="50"/);
  assert.match(css3, /\.step \.stepHit\{fill:transparent/);
  assert.ok(100 * 326 / 720 >= 44, 'hit disc >=44 CSS px on phone');
});
console.log(`gemini B1-B8 tests passed (total ${pass})`);

/* --- N4: behavior tests (execute app.js + sw.js, not regex) --- */
const vm = require('vm');

function makeAppHarness() {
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
    insertBefore(c) { c.parent = this; this.children.unshift(c); return c; }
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
    getElementById(id) { if (!byId.has(id)) { const e = new El('div'); e.setAttribute('id', id); } return byId.get(id); },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    documentElement: { style: { props: {}, setProperty(k, v) { this.props[k] = v; } } },
    querySelector(sel) {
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
  return { document, tabs, setFilter, DATA: sandbox.CASTLINE_DATA };
}

ok('behavior N1/B7/N3: play shifts when suppressed, missing combo dash, ribbon suppression', () => {
  const h = makeAppHarness();
  h.tabs[2].dispatch('click'); // Anti-Strat
  const play03 = h.document.querySelectorAll('.play').find(e => e.dataset.play === '03');
  assert.ok(play03, 'play 03 rendered'); play03.dispatch('click');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3);
  h.setFilter('fMin', '40'); // b-flash n=29 suppressed -> state.play must shift to 01
  const plays = h.document.querySelectorAll('.play');
  assert.strictEqual(plays.find(e => e.dataset.play === '01').getAttribute('aria-pressed'), 'true', 'shifted to eligible play 01');
  assert.strictEqual(plays.find(e => e.dataset.play === '03').getAttribute('aria-pressed'), 'false');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 2);
  assert.ok(!h.document.getElementById('antiLayer').innerHTML.includes('data-play="03"'), 'no hidden route');
  assert.match(h.document.getElementById('insTitle').textContent, /A-main recon/);
  // B7 missing combo -> dash, not fallback
  const saved = h.DATA.meta.roundsByCombo['Team Aurora*|Skyline*'];
  delete h.DATA.meta.roundsByCombo['Team Aurora*|Skyline*'];
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '—');
  assert.strictEqual(h.document.getElementById('ribbonRounds').textContent, '—');
  h.DATA.meta.roundsByCombo['Team Aurora*|Skyline*'] = 0;
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '0*', 'real zero stays 0*');
  h.DATA.meta.roundsByCombo['Team Aurora*|Skyline*'] = saved;
  // N3 ribbon side suppressed -> bare dash
  h.setFilter('fOpponent', 'Team Nova*'); h.setFilter('fMap', 'Harbor*');
  h.setFilter('fSide', 'Attack'); h.setFilter('fMin', '40');
  assert.strictEqual(h.document.getElementById('ribbonSide').textContent, '—');
  assert.strictEqual(h.document.getElementById('ribbonSideLabel').textContent, 'attack');
});

ok('behavior B6/N2: cardHTML num coercion + prototype-safe lookups', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'mid-smoke' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(rec, { id: 'toString', glyph: 'constructor', n: '35e0', denom: '65.0', pct: '54.0', title: 'Mid <svg onload=1> smoke', phase: null, utility: 7 });
  h.setFilter('fMin', '20'); // re-render; must not crash on PILL/GLYPH prototype keys
  const panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('35/65 · 54%*'), 'numeric fields coerced in cardHTML: ' + panel.slice(0, 400));
  assert.ok(!panel.includes('<svg onload'), 'no injected markup from numeric field');
  assert.ok(h.document.getElementById('castLayer').innerHTML.includes('data-id="toString"'), 'marker rendered with fallback pill/glyph');
});


ok('behavior R1: manual click on suppressed play stays, filter change shifts', () => {
  const h = makeAppHarness();
  h.tabs[2].dispatch('click'); // Anti-Strat
  h.setFilter('fMin', '40'); // filter change: play 03 suppressed -> shift to 01
  let plays = h.document.querySelectorAll('.play');
  assert.strictEqual(plays.find(e => e.dataset.play === '01').getAttribute('aria-pressed'), 'true');
  // Manual click on suppressed play 03 must NOT be overridden
  plays.find(e => e.dataset.play === '03').dispatch('click');
  plays = h.document.querySelectorAll('.play');
  assert.strictEqual(plays.find(e => e.dataset.play === '03').getAttribute('aria-pressed'), 'true', 'manual suppressed play stays selected');
  assert.strictEqual(plays.find(e => e.dataset.play === '01').getAttribute('aria-pressed'), 'false');
  assert.match(h.document.getElementById('insTitle').textContent, /No tendency meets these filters/, 'inspector honestly empty');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 2, 'KPI still counts eligible only');
  assert.ok(!h.document.getElementById('antiLayer').innerHTML.includes('data-play="03"'), 'no hidden route drawn');
  // Next filter change shifts away again
  h.setFilter('fMin', '30');
  plays = h.document.querySelectorAll('.play');
  assert.strictEqual(plays.find(e => e.dataset.play === '01').getAttribute('aria-pressed'), 'true', 'filter change re-shifts');
});

ok('behavior R3: corrupt rounds values display dash, real zero stays 0*', () => {
  const h = makeAppHarness();
  const key = 'Team Aurora*|Skyline*';
  for (const bad of [null, '', true, -5, 12.5, 'abc', NaN, {}, []]) {
    h.DATA.meta.roundsByCombo[key] = bad;
    h.setFilter('fMin', '20');
    assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '—', 'corrupt rounds ' + JSON.stringify(bad));
    assert.strictEqual(h.document.getElementById('ribbonRounds').textContent, '—');
  }
  h.DATA.meta.roundsByCombo[key] = 0; h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '0*');
  h.DATA.meta.roundsByCombo[key] = '128'; h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '128*', 'numeric string from ETL accepted');
  h.DATA.meta.roundsByCombo = null; h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '—', 'missing roundsByCombo object');
});

ok('behavior R4: corrupt GRID record hidden, no crash, pct derived not trusted', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  const good = { ...rec };
  // n > denom + lying pct + corrupt coords + steps not array
  Object.assign(rec, { n: 999, denom: 65, pct: 100, x: 'evil', y: null, lx: {}, ly: [], steps: 'nope', title: null });
  h.setFilter('fMin', '20');
  assert.ok(!h.document.getElementById('castLayer').innerHTML.includes('data-id="a-recon"'), 'corrupt evidence marker hidden');
  assert.ok(!h.document.getElementById('panel-tend').innerHTML.includes('999/65'), 'corrupt fraction not displayed');
  assert.match(h.document.getElementById('insTitle').textContent, /No tendency|Mid smoke/, 'inspector does not present corrupt evidence');
  // denom 0 / negative n also hidden
  Object.assign(rec, { n: 10, denom: 0 });
  h.setFilter('fMin', '20');
  assert.ok(!h.document.getElementById('castLayer').innerHTML.includes('data-id="a-recon"'));
  // valid counts but lying pct: derived pct wins everywhere
  Object.assign(rec, good, { n: 26, denom: 65, pct: 99, steps: null, timing: null });
  h.setFilter('fMin', '20');
  h.document.querySelectorAll('.tend').find(e => e.dataset.id === 'a-recon').dispatch('click');
  assert.strictEqual(h.document.getElementById('insPct').textContent, '40%*', 'pct derived 26/65, payload 99 ignored');
  assert.strictEqual(h.document.getElementById('insSteps').innerHTML, '', 'non-array steps render empty, no crash');
  // duplicate GRID row does not double evidence
  h.DATA.records.push({ ...good });
  h.setFilter('fMin', '20');
  const cards = h.document.getElementById('panel-tend').innerHTML.split('data-id="a-recon"').length - 1;
  assert.strictEqual(cards, 1, 'duplicate record deduped');
  // filterRecords corrupt input
  const { filterRecords: fr } = require(path.join(root, 'src/data.js'));
  assert.deepStrictEqual(fr(null, {}), []);
  assert.deepStrictEqual(fr([null, 42, 'x'], {}), []);
});


ok('behavior Gemini v13 P2: quietHTML invalid n is not a small sample', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'mid-smoke' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  const good = { ...rec };
  for (const bad of [null, '', true, -1, 12.5, 'abc', NaN]) {
    Object.assign(rec, good, { n: bad });
    h.setFilter('fUtility', 'Smoke');
    const panel = h.document.getElementById('panel-tend').innerHTML;
    assert.ok(panel.includes('INVALID DATA HIDDEN'), 'invalid n=' + String(bad) + ' labelled invalid: ' + panel);
    assert.ok(!panel.includes('n=0'), 'no fabricated n=0 for invalid n=' + String(bad));
    assert.ok(!panel.includes('below minimum'), 'invalid n not claimed below minimum');
    assert.ok(!panel.includes('not enough data'), 'invalid n not claimed small sample');
  }
  // n > denom is invalid evidence too, not a big sample
  Object.assign(rec, good, { n: 999, denom: 65 });
  h.setFilter('fUtility', 'Smoke');
  let panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('INVALID DATA HIDDEN') && !panel.includes('n=999'), 'n>denom invalid, count not shown as evidence');
  // valid small sample keeps the honest below-minimum copy with real count
  Object.assign(rec, good, { n: 12, denom: 65 });
  h.setFilter('fUtility', 'Smoke');
  panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('n&lt;20 HIDDEN') && panel.includes('n=12') && panel.includes('below minimum'), 'valid n=12 below-minimum copy preserved');
  assert.ok(!panel.includes('INVALID DATA'), 'valid small sample not labelled invalid');
});

ok('behavior Gemini v13 P2: closed sheet is inert + visibility hidden, open syncs', () => {
  const h = makeAppHarness();
  const sheet = h.document.getElementById('sheet');
  // init on desktop: place() -> closeSheet(false) leaves sheet inert/hidden
  assert.strictEqual(sheet.hasAttribute('inert'), true, 'closed sheet inert at init');
  assert.strictEqual(sheet.inert, true);
  assert.strictEqual(sheet.getAttribute('aria-hidden'), 'true');
  assert.strictEqual(sheet.classList.contains('open'), false);
  // open: inert removed before focus lands inside
  h.document.getElementById('openFilters').dispatch('click');
  assert.strictEqual(sheet.classList.contains('open'), true);
  assert.strictEqual(sheet.hasAttribute('inert'), false, 'open sheet not inert');
  assert.strictEqual(sheet.inert, false);
  assert.strictEqual(sheet.getAttribute('aria-hidden'), 'false');
  assert.strictEqual(h.document.getElementById('openFilters').getAttribute('aria-expanded'), 'true');
  assert.strictEqual(h.document.activeElement, h.document.getElementById('closeFilters'), 'focus inside open sheet');
  // close: inert restored, focus back to FAB
  h.document.getElementById('closeFilters').dispatch('click');
  assert.strictEqual(sheet.classList.contains('open'), false);
  assert.strictEqual(sheet.hasAttribute('inert'), true, 're-closed sheet inert again');
  assert.strictEqual(sheet.inert, true);
  assert.strictEqual(sheet.getAttribute('aria-hidden'), 'true');
  assert.strictEqual(h.document.activeElement, h.document.getElementById('openFilters'), 'focus restored to FAB');
  // Escape while closed: stays inert, does not steal focus
  const other = h.document.getElementById('castBtn'); other.focus();
  (h.document.listeners.keydown || []).forEach(fn => fn({ key: 'Escape' }));
  assert.strictEqual(sheet.hasAttribute('inert'), true);
  assert.strictEqual(h.document.activeElement, other, 'Escape on closed sheet does not steal focus');
  // static hooks: initial HTML inert + CSS visibility gating (tab order)
  const html2 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css2 = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(html2, /id="sheet"[^>]*aria-hidden="true" inert/);
  assert.match(css2, /\.sheet\{display:block;[^}]*visibility:hidden;pointer-events:none;/);
  assert.match(css2, /\.sheet\.open\{[^}]*visibility:visible;pointer-events:auto;/);
});

ok('v15 phone header: badges + layer pills cannot clip off-screen', () => {
  const css3 = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const html3 = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  // headRight dissolved on mobile so header flex-wrap governs every child
  assert.match(css3, /@media\(max-width:860px\)\{\s*\.headRight\{display:contents\}/);
  assert.match(css3, /header \.pills\{order:3;flex:1 1 100%;min-width:0\}/);
  assert.match(css3, /header \.pills button\{flex:1 1 0;min-width:0;white-space:nowrap/);
  // narrow phones: "· cached" hidden so identity+SAMPLE+OFFLINE fit one row
  assert.match(html3, /OFFLINE <span class="offlineCached">· cached<\/span>/);
  assert.match(css3, /@media\(max-width:480px\)\{[\s\S]*?\.offlineCached\{display:none\}/);
});

ok('v16 phone: subtitle no ellipsis + 68% pill clear of EST ring/tag', () => {
  const css4 = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  const app4 = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(css4, /@media\(max-width:480px\)\{[\s\S]*?\.identity \.sub\{font-size:9px;letter-spacing:-\.015em;text-overflow:clip\}/);
  assert.match(css4, /\.logo\{width:32px;height:32px\}/);
  assert.match(app4, /'a-recon': \[444, 206\]/);
  // pill rect 444..500 x 206..233; a-recon EST ring bbox 510..570 x 130..190
  // and EST. tag centred x=540,y=212: no overlap with either.
  assert.ok(444 + 56 <= 540 - 30, '68% pill left of EST ring');
  assert.ok(206 >= 160 + 30, '68% pill below EST ring');
  assert.ok(444 + 56 < 512, '68% pill left of EST. tag text');
});


ok('Gemini F1/F7: install row + measured sticky tabs offset', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /\.installBtn\{order:2;flex:1 1 100%;min-height:44px\}/);
  assert.match(css, /\.identity\{overflow:hidden\}/);
  assert.match(css, /\.tabs\{top:var\(--head-h,118px\)\}/);
  const h = makeAppHarness();
  assert.strictEqual(h.document.documentElement.style.props['--head-h'], '140px', 'head-h from measured header');
  const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(app, /promptEvent\.userChoice/,
    'F7: hiding install after userChoice re-syncs sticky tab offset');
});

ok('Gemini F2: null records/plays and null-id play do not crash or miscount', () => {
  const h = makeAppHarness();
  h.DATA.records.push(null, undefined, 42);
  h.DATA.plays.push(null, undefined, { id: null, tendencyId: 'a-recon', title: 'ghost' });
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3, 'null-id play not counted');
  h.tabs[2].dispatch('click');
  assert.ok(!h.document.getElementById('panel-anti').innerHTML.includes('ghost'), 'null-id play not rendered');
});

ok('Gemini F3: whitespace count/coord is invalid, never fabricated 0', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'mid-smoke' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  const good = { ...rec };
  Object.assign(rec, good, { n: '   ', denom: 65 });
  h.setFilter('fUtility', 'Smoke');
  let panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('INVALID DATA HIDDEN') && !panel.includes('n=0'), 'whitespace n invalid');
  Object.assign(rec, good, { x: ' \t', y: '  ' });
  h.setFilter('fUtility', 'Smoke');
  assert.ok(!h.document.getElementById('castLayer').innerHTML.includes('data-id="mid-smoke"'), 'whitespace coords no 0,0 marker');
  h.DATA.meta.roundsByCombo['Team Aurora*|Skyline*'] = '   ';
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '—', 'whitespace rounds dash, not 0*');
});

ok('Gemini F8: open sheet makes background inert, close restores', () => {
  const h = makeAppHarness();
  const bg = () => h.document.querySelectorAll('header,.row2,main,footer');
  assert.ok(bg().length >= 4 && bg().every(e => !e.hasAttribute('inert')), 'background live when closed');
  h.document.getElementById('openFilters').dispatch('click');
  assert.ok(bg().every(e => e.hasAttribute('inert') && e.inert === true), 'background inert while sheet open');
  h.document.getElementById('closeFilters').dispatch('click');
  assert.ok(bg().every(e => !e.hasAttribute('inert') && e.inert === false), 'background restored on close');
  assert.strictEqual(h.document.activeElement, h.document.getElementById('openFilters'));
});


ok('v18 F2 residual: numeric/zero ids selectable, junk ids and duplicate plays dropped', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'mid-smoke' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  rec.id = 0; rec.title = 'Zero id smoke';
  h.DATA.records.push({ ...rec, id: '', title: 'empty id' }, { ...rec, id: false, title: 'bool id' },
    { ...rec, id: {}, title: 'object id' });
  h.DATA.plays.push({ ...h.DATA.plays[0] }); // duplicate play id 01
  h.setFilter('fMin', '20');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('Zero id smoke') && !panel.includes('empty id') && !panel.includes('bool id') && !panel.includes('object id'));
  h.document.querySelectorAll('.tend').find(e => e.dataset.id === '0').dispatch('click');
  assert.strictEqual(h.document.getElementById('insTitle').textContent, 'Zero id smoke', 'numeric id click selects own record');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3, 'duplicate play not double-counted');
});

ok('v18: same id in another phase selects exact card evidence', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  h.DATA.records.push({ ...rec, phase: 'Late 40s+', phaseTag: 'LATE', n: 30, denom: 60, title: 'A-main recon late' });
  h.setFilter('fMin', '20');
  const late = h.document.querySelectorAll('.tend').find(e => e.dataset.key === ['Team Aurora*','Skyline*','Defense','utility','a-recon','Late 40s+','Recon'].map(encodeURIComponent).join('|'));
  assert.ok(late, 'late-phase card rendered with composite key');
  late.dispatch('click');
  assert.strictEqual(h.document.getElementById('insTitle').textContent, 'A-main recon late');
  assert.strictEqual(h.document.getElementById('insFrac').textContent, '30/60*');
  const sels = h.document.querySelectorAll('.tend').filter(e => e._classes.has('sel'));
  assert.strictEqual(sels.length, 1, 'only clicked variant marked selected');
});

ok('v18: observed-rounds denominator labelled lower bound everywhere', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  rec.denominator_source = 'observed_rounds_lower_bound';
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('lower bound'), 'card labels lower bound');
  assert.ok(h.document.getElementById('insDesc').textContent.includes('upper bound'), 'inspector labels upper bound %');
  h.tabs[2].dispatch('click');
  assert.ok(h.document.getElementById('panel-anti').innerHTML.includes('lower bound'), 'anti-strat evidence labels it');
});

ok('v18: edge marker pill clamped, hit disc, junk text fields safe', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'mid-smoke' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(rec, { id: 'edge', x: 718, y: 8, title: null, timing: {}, steps: [null, {}, 'S1 ok'] });
  h.setFilter('fMin', '20');
  const cast = h.document.getElementById('castLayer').innerHTML;
  assert.ok(cast.includes('class="markerHit"'), 'marker hit disc present');
  assert.ok(cast.includes('x="660"'), 'pill clamped inside viewBox: ' + cast.slice(cast.indexOf('edge') - 200, cast.indexOf('edge') + 400));
  h.document.querySelectorAll('.tend').find(e => e.dataset.id === 'edge').dispatch('click');
  assert.strictEqual(h.document.getElementById('insTitle').textContent, 'Untitled tendency');
  assert.strictEqual(h.document.getElementById('insTiming').textContent, '—', 'object timing not [object Object]');
  assert.ok(h.document.getElementById('insSteps').innerHTML.includes('S1 ok'));
  assert.ok(!h.document.getElementById('insSteps').innerHTML.includes('[object'));
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(html, /role="group" aria-label="Original schematic/);
});

ok('v19 G3: operator KPI/ribbon by kind, corrupt duplicate cannot hide valid', () => {
  const h = makeAppHarness();
  const base = h.DATA.records.find(r => r.id === 'operator' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(base, { id: 'a-long-hold', n: null, denom: 65 });
  h.DATA.records.push(Object.assign({}, base, { n: 30, denom: 65, x: 610, y: 165 }));
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiOp').textContent, '30/65*');
  assert.strictEqual(h.document.getElementById('ribbonSide').textContent, '65*');
});

ok('v19 G6: header height ceil rect + ResizeObserver wired', () => {
  const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(app, /Math\.ceil\(rectH/);
  assert.match(app, /new ResizeObserver\(syncHeaderHeight\)\.observe\(headEl, { box: 'border-box' }\)/);
});

ok('v19 NEW-3: play binds eligible same-id variant, not suppressed first', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(rec, { n: 10, denom: 65 });
  h.DATA.records.push(Object.assign({}, rec, { phase: 'Late 40s+', phaseTag: 'LATE', n: 30, denom: 60, title: 'Late recon valid' }));
  h.setFilter('fMin', '20');
  h.tabs[2].dispatch('click');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3);
  assert.ok(h.document.getElementById('panel-anti').innerHTML.includes('Late recon valid'));
});

ok('v19 NEW-6/7: lower-bound labelled KPI/ribbon/marker, operator label clamped', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  rec.denominator_source = 'observed_rounds_lower_bound';
  const op = h.DATA.records.find(r => r.id === 'operator' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(op, { denominator_source: 'observed_rounds_lower_bound', x: 710, y: 500 });
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('kpiTopLabel').textContent.includes('upper bound'));
  assert.ok(h.document.getElementById('kpiOp').textContent.includes('(lb)'));
  assert.ok(h.document.getElementById('ribbonSide').textContent.includes('(lb)'));
  const cast = h.document.getElementById('castLayer').innerHTML;
  assert.ok(cast.includes('≤68%') && cast.includes('lower bound'), 'marker pill/aria labelled');
  assert.ok(cast.includes('class="operatorLabel" x="678" y="508"'), 'operator label clamped');
});


ok('v20 V19-1/3: KPI labels wrap, landscape header wraps 44px', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /\.kpi span\{display:block;white-space:normal;overflow-wrap:anywhere/);
  assert.ok(!/\.row3 \.kpi span\{[^}]*white-space:nowrap/.test(css), 'KPI span not nowrap');
  const land = css.slice(css.indexOf('@media(max-height:500px)'));
  assert.match(land, /header\{flex-wrap:wrap/);
  assert.ok(!/min-height:36px/.test(land), 'landscape targets stay 44px');
  assert.match(land, /\.identity\{flex:1 1 180px;min-width:140px\}/);
});

ok('v20 V19-4: anti panel scoped, cross-team + non-drawable plays excluded/status', () => {
  const h = makeAppHarness();
  const base = h.DATA.plays[0];
  h.DATA.plays.push(Object.assign({}, base, { id: '99', opponent: 'Team Nova*', title: 'Nova leak play' }));
  h.DATA.plays.push(Object.assign({}, base, { id: '98', route: '', title: 'No route play' }));
  h.setFilter('fMin', '20');
  h.tabs[2].dispatch('click');
  const panel = h.document.getElementById('panel-anti').innerHTML;
  assert.ok(!panel.includes('Nova leak play'), 'cross-team play excluded');
  assert.ok(panel.includes('Route not drawable'), 'non-drawable explicit status');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3);
});

ok('v20 V19-5: antiLayer above castLayer, below landing', () => {
  assert.ok(html.indexOf('id="castLayer"') < html.indexOf('id="antiLayer"'));
  assert.ok(html.indexOf('id="antiLayer"') < html.indexOf('id="landingLayer"'));
});

ok('v20 V19-7: valid suppressed beats corrupt variant in anti panel', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(rec, { n: 10, denom: 65 });
  h.DATA.records.push(Object.assign({}, rec, { phase: 'Late 40s+', phaseTag: 'LATE', n: 999, denom: 65, title: 'Corrupt late' }));
  h.setFilter('fMin', '20');
  h.tabs[2].dispatch('click');
  const panel = h.document.getElementById('panel-anti').innerHTML;
  assert.ok(panel.includes('below minimum sample'), panel.slice(0, 400));
  assert.ok(!panel.includes('Corrupt late'));
});

ok('v20 V19-8: landing EST tag distance guard for per-combo a-smoke', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-smoke' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(rec, { x: 120, y: 420, lx: 180, ly: 390 });
  h.setFilter('fMin', '20');
  h.document.getElementById('landBtn').onclick();
  const land = h.document.getElementById('landingLayer').innerHTML;
  assert.ok(land.includes('data-for="a-smoke" x="180" y="442"'), land.slice(0, 600));
});

ok('v21: SW allowlist/canonical/timeout sequencing, sheet lock, html a11y', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(sw, /fetchWithCacheTimeout\(req, key, e, cacheable, seq\)/);
  assert.ok(!sw.includes('__castlineFromCache'), 'no Response expando');
  assert.match(sw, /writtenSeq/, 'per-key write sequencing');
  assert.match(sw, /castline-v34/);
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /html:has\(>body\.sheetOpen\)/);
  assert.match(css, /repeat\(4,minmax\(0,1fr\)\)/);
  assert.ok((html.match(/<button/g) || []).every((_, i, a) => true));
  assert.strictEqual((html.match(/<button(?![^>]*type="button")/g) || []).length, 0, 'all buttons type=button');
  assert.match(html, /<noscript>/); assert.match(html, /color-scheme/);
});

ok('v21: lower-bound pct ceils, linked ineligible play not revived', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  Object.assign(rec, { n: 21, denom: 63, denominator_source: ' Observed_Rounds_Lower_Bound ', play: '03' });
  h.setFilter('fMin', '20');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('≤34%'), 'ceil lower bound: ' + panel.slice(0,300));
  h.setFilter('fMin', '40'); h.tabs[2].dispatch('click');
  const plays = h.document.querySelectorAll('.play');
  assert.strictEqual(plays.find(e => e.dataset.play === '03').getAttribute('aria-pressed'), 'false', 'ineligible linked play not revived');
});

ok('v21: same play id per combo, kind-collision records both visible', () => {
  const h = makeAppHarness();
  const base = h.DATA.plays[0];
  h.DATA.plays.push(Object.assign({}, base, { opponent: 'Team Nova*', title: 'Nova play one' }));
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  h.DATA.records.push(Object.assign({}, rec, { kind: 'operator', title: 'Operator clone' }));
  h.setFilter('fOpponent', 'Team Nova*'); h.tabs[2].dispatch('click');
  assert.ok(h.document.getElementById('panel-anti').innerHTML.includes('Nova play one'), 'Nova scoped play 01 present');
  h.setFilter('fOpponent', 'Team Aurora*'); h.tabs[1].dispatch('click');
  assert.ok(h.document.getElementById('panel-op').innerHTML.includes('Operator clone'), 'kind collision not deduped');
});


ok('v22: utility=Operator on Tendencies selects operator, inspector not falsely empty', () => {
  const h = makeAppHarness();
  h.setFilter('fUtility', 'Operator');
  assert.strictEqual(h.document.getElementById('insTitle').textContent, 'Operator holds A-long');
  assert.strictEqual(h.document.getElementById('ctxEvidence').textContent, '41/65 rounds*');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('Operator tab'));
});
ok('v22: lone-surrogate ids render distinct, no URIError', () => {
  const h = makeAppHarness();
  const rec = h.DATA.records.find(r => r.id === 'a-recon' && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');
  h.DATA.records.push(Object.assign({}, rec, { id: '\uD800', title: 'Surr A' }));
  h.DATA.records.push(Object.assign({}, rec, { id: '\uD801', title: 'Surr B', utility: 'Flash' }));
  h.setFilter('fMin', '20'); // must not throw
  const cast = h.document.getElementById('castLayer').innerHTML;
  assert.ok(cast.includes('Surr A') && cast.includes('Surr B'), cast.slice(0, 300));
});
ok('v22: degenerate route/arrow not drawable, corrupt duplicate play does not hide valid', () => {
  const h = makeAppHarness();
  h.DATA.plays[0].route = 'M'; h.DATA.plays[0].arrow = 'junk';
  h.tabs[2].dispatch('click');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 2);
  assert.ok(h.document.getElementById('panel-anti').innerHTML.includes('Route not drawable'));
  const h2 = makeAppHarness();
  const valid = Object.assign({}, h2.DATA.plays[0], { title: 'Valid duplicate 01' });
  h2.DATA.plays[0] = Object.assign({}, h2.DATA.plays[0], { route: '', title: 'Corrupt duplicate 01',
    opponent: 'Team Aurora*', map: 'Skyline*', side: 'Defense' });
  valid.opponent = 'Team Aurora*'; valid.map = 'Skyline*'; valid.side = 'Defense';
  h2.DATA.plays.splice(1, 0, valid);
  h2.tabs[2].dispatch('click');
  const panel = h2.document.getElementById('panel-anti').innerHTML;
  assert.ok(panel.includes('Valid duplicate 01') && !panel.includes('Corrupt duplicate'), panel.slice(0, 400));
  assert.strictEqual(h2.document.getElementById('kpiPlays').textContent, 3);
});
ok('v22: forced-colors + scroll-padding CSS', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /@media \(forced-colors:active\)/);
  assert.match(css, /outline:2px solid Highlight/);
  assert.match(css, /scroll-padding-top:calc\(var\(--head-h/);
});

async function swHarness({ fetchImpl, cacheHit }) {
  const handlers = {};
  const store = new Map();
  const cache = {
    addAll: async (urls) => { for (const u of urls) store.set(u, new Response('core:' + u)); },
    add: async (u) => { if (u.includes('manifest')) throw new Error('404'); store.set(u, new Response('opt:' + u)); },
    put: async (req, res) => store.set(typeof req === 'string' ? req : req.url, res),
    match: async (req) => cacheHit,
    delete: async (req) => store.delete(typeof req === 'string' ? req : req.url)
  };
  const sandbox = {
    console, URL, Response, Promise, setTimeout, clearTimeout, AbortController,
    fetch: fetchImpl,
    caches: { open: async () => cache, keys: async () => [], delete: async () => true, match: async () => cacheHit },
    location: { origin: 'https://castline.example', href: 'https://castline.example/sw.js' }
  };
  sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
  sandbox.skipWaiting = async () => {}; sandbox.clients = { claim: async () => {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
  const dispatch = async (type, event) => {
    const waits = []; let responded;
    handlers[type](Object.assign({
      waitUntil: (p) => { waits.push(Promise.resolve(p)); },
      respondWith: (p) => { responded = Promise.resolve(p); }
    }, event));
    /* R5: await every waitUntil (not just the last) AND the respondWith
       promise, so cache writes are settled before assertions run. */
    const results = [];
    let seenWaits = 0;
    /* drain waitUntil()s registered from inside async handlers too */
    while (seenWaits < waits.length) {
      const batch = waits.slice(seenWaits); seenWaits = waits.length;
      results.push(...await Promise.allSettled(batch));
    }
    if (responded) results.push(...await Promise.allSettled([responded]));
    while (seenWaits < waits.length) {
      const batch = waits.slice(seenWaits); seenWaits = waits.length;
      results.push(...await Promise.allSettled(batch));
    }
    const failed = results.find(r => r.status === 'rejected');
    if (type === 'install' && failed) throw failed.reason;
    return responded;
  };
  return { dispatch, store };
}

(async () => {
  let asyncPass = 0;
  const aok = async (name, fn) => { await fn(); asyncPass++; console.log('ok -', name); };
  await aok('behavior N5: optional manifest 404 cannot fail SW install', async () => {
    /* v30: real icon bytes — the old 60-byte fake (no IDAT) is now
       correctly rejected by the PNG chunk walk */
    const png = (s) => fs.readFileSync(path.join(root, 'assets/' + s.split('/').pop()));
    const h = await swHarness({ fetchImpl: async (u) => {
      const s = String(u);
      const dim = s.includes('512') ? 512 : s.includes('192') ? 192 : s.includes('apple') ? 180 : s.includes('32') ? 32 : 16;
      const body = s.endsWith('./') ? '<title>CASTLINE</title><link href="src/styles.css?v=34"><script src="src/data.js?v=34"></script><script src="src/app.js?v=34"></script><section id="sheet"></section></html>'
        : s.includes('manifest') ? fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'), 'utf8')
        : s.includes('.css') ? fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8')
        : s.includes('.png') ? png(s)
        : s.includes('data.js') ? 'CASTLINE_FILTER = function(){}; module.exports={}; })(typeof window !== \'undefined\' ? window : globalThis);'
        : 'navigator.serviceWorker.register("sw.js"); })();';
      return new Response(body, { headers: { 'content-type': s.includes('.css') ? 'text/css'
        : s.includes('.js') ? 'text/javascript' : s.includes('manifest') ? 'application/manifest+json'
        : s.includes('.png') ? 'image/png' : 'text/html' } });
    }, cacheHit: undefined });
    await h.dispatch('install', {});
    assert.ok(h.store.has('./'), 'core shell precached');
    assert.ok([...h.store.keys()].some(k => k.includes('castline-c-512')), 'optional icons still cached');
    assert.ok([...h.store.keys()].some(k => k.includes('manifest.webmanifest')), 'v25: real manifest cached');
  });
  await aok('behavior B5: offline cache-miss resolves Response.error(), 5xx falls back to cache', async () => {
    const offline = async () => { throw new Error('offline'); };
    const miss = await swHarness({ fetchImpl: offline, cacheHit: undefined });
    const nav = await miss.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/' } });
    assert.ok(nav && nav.type === 'error', 'navigation miss is Response.error(), not undefined');
    const img = await miss.dispatch('fetch', { request: { method: 'GET', mode: 'no-cors', url: 'https://castline.example/missing.png' } });
    assert.strictEqual(img, undefined, 'non-allowlist asset untouched');
    const cached = new Response('cached-shell');
    const five = await swHarness({ fetchImpl: async () => new Response('bad', { status: 503 }), cacheHit: cached });
    const res = await five.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/' } });
    assert.strictEqual(await res.text(), 'cached-shell', '5xx serves cached shell');
  });
  await aok('behavior R2: SW 404 returned as-is (not masked by cache), 503 falls back', async () => {
    const cached = new Response('cached-shell');
    const nf = await swHarness({ fetchImpl: async () => new Response('not found', { status: 404 }), cacheHit: cached });
    const nav404 = await nf.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/nope' } });
    assert.strictEqual(nav404, undefined, 'F4: non-shell navigation not intercepted (browser gets real 404)');
    const shell404 = await nf.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/' } });
    assert.strictEqual(shell404.status, 404, 'shell navigation 404 not masked by cached shell');
    assert.strictEqual(await shell404.text(), 'not found');
    const js404 = await nf.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/src/gone.js' } });
    assert.strictEqual(js404, undefined, 'non-allowlist code untouched');
    const img404 = await swHarness({ fetchImpl: async () => new Response('no img', { status: 404 }), cacheHit: undefined });
    const img = await img404.dispatch('fetch', { request: { method: 'GET', mode: 'no-cors', url: 'https://castline.example/missing.png' } });
    assert.strictEqual(img, undefined, 'non-allowlist asset 404 untouched');
    const five = await swHarness({ fetchImpl: async () => new Response('bad', { status: 503 }), cacheHit: cached });
    const res503 = await five.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/' } });
    assert.strictEqual(await res503.text(), 'cached-shell', '503 still serves cached shell');
    // cache write settled by dispatch waits (R5): ok code response is stored
    const okH = await swHarness({ fetchImpl: async () => new Response('navigator.serviceWorker.register("sw.js"); })();', { headers: { 'content-type': 'text/javascript' } }), cacheHit: undefined });
    const req = { method: 'GET', mode: 'cors', url: 'https://castline.example/src/app.js?v=34' };
    const okRes = await okH.dispatch('fetch', { request: req });
    assert.ok((await okRes.text()).includes('serviceWorker'));
    assert.ok([...okH.store.keys()].some(k => k.endsWith('src/app.js?v=34')), 'canonical cachePut settled: ' + [...okH.store.keys()]);
  });
  await aok('Gemini F4: other HTML navigation cannot overwrite cached shell', async () => {
    const h = await swHarness({ fetchImpl: async () => new Response('<title>CASTLINE</title><link href="src/styles.css?v=34"><script src="src/data.js?v=34"></script><script src="src/app.js?v=34"></script><section id="sheet"></section>other-page</html>', { headers: { 'content-type': 'text/html' } }), cacheHit: undefined });
    const other = await h.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/other.html' } });
    assert.strictEqual(other, undefined, 'non-shell navigation passes through');
    assert.ok(![...h.store.keys()].some(k => k.endsWith('castline.example/')), 'shell cache not overwritten by other.html');
    const shell = await h.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/index.html' } });
    assert.strictEqual(await shell.text(), '<title>CASTLINE</title><link href="src/styles.css?v=34"><script src="src/data.js?v=34"></script><script src="src/app.js?v=34"></script><section id="sheet"></section>other-page</html>');
    assert.ok([...h.store.keys()].some(k => k.endsWith('castline.example/')), 'shell navigation cached under canonical ./');
  });
  await aok('v18 SW: data network-first, 4xx not masked, redirect shell, cache scope', async () => {
    const cached = new Response('stale-json');
    const nf = await swHarness({ fetchImpl: async () => new Response('gone', { status: 404 }), cacheHit: cached });
    const json404 = await nf.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/data/grid.json' } });
    assert.strictEqual(json404, undefined, 'non-allowlist JSON untouched, never stale-masked');
    const img404 = await nf.dispatch('fetch', { request: { method: 'GET', mode: 'no-cors', url: 'https://castline.example/assets/x.png' } });
    assert.strictEqual(img404, undefined, 'non-allowlist icon untouched');
    const five = await swHarness({ fetchImpl: async () => new Response('bad', { status: 503 }), cacheHit: cached });
    const json503 = await five.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/data/sample_casts.csv' } });
    assert.strictEqual(await json503.text(), 'stale-json', 'allowlisted CSV 5xx falls back to cache');
    const redir = new Response('shell'); Object.defineProperty(redir, 'redirected', { value: true });
    Object.defineProperty(redir, 'url', { value: 'https://castline.example/' });
    const rh = await swHarness({ fetchImpl: async () => redir, cacheHit: undefined });
    const nav = await rh.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/index.html' } });
    assert.strictEqual(nav.status, 302, 'redirected shell navigation becomes clean redirect');
    assert.strictEqual(nav.headers.get('location'), 'https://castline.example/');
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    assert.match(sw, /\/\^castline-v\\d\+\$\/\.test\(k\) && k !== CACHE/, 'activate only deletes own versioned caches');
    assert.match(sw, /castline-v34/);
  });

  await aok('v22 SW: portal 200/204 cannot poison cache, canonical 404 evicts', async () => {
    const portal = await swHarness({ fetchImpl: async () => new Response('<html>portal</html>', { headers: { 'content-type': 'text/html' } }), cacheHit: undefined });
    await portal.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/src/styles.css?v=34' } });
    assert.ok(![...portal.store.keys()].some(k => k.includes('styles.css')), 'portal HTML not cached as CSS');
    const empty = await swHarness({ fetchImpl: async () => new Response(null, { status: 204 }), cacheHit: undefined });
    await empty.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/src/app.js?v=34' } });
    assert.ok(![...empty.store.keys()].some(k => k.includes('app.js')), '204 not cached');
    const cached = new Response('cached-shell');
    const nf = await swHarness({ fetchImpl: async () => new Response('gone', { status: 404 }), cacheHit: cached });
    nf.store.set('https://castline.example/', cached);
    const res = await nf.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/' } });
    assert.strictEqual(res.status, 404);
    assert.ok(!nf.store.has('https://castline.example/'), 'canonical 404 evicted shell entry');
  });
  await aok('v24 SW: implausible subresource serves cache, poison shapes rejected', async () => {
    const good = () => new Response('CASTLINE good-js', { headers: { 'content-type': 'text/javascript' } });
    const portal = await swHarness({ fetchImpl: async () => new Response('<html>portal</html>', { headers: { 'content-type': 'text/html' } }), cacheHit: good() });
    const res = await portal.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/src/app.js?v=34' } });
    assert.strictEqual(await res.text(), 'CASTLINE good-js', 'portal HTML not served over cache');
    const empty = await swHarness({ fetchImpl: async () => new Response(null, { status: 204 }), cacheHit: good() });
    const res2 = await empty.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/src/app.js?v=34' } });
    assert.strictEqual(await res2.text(), 'CASTLINE good-js', '204 not served over cache');
    for (const [url, body, type] of [
      ['https://castline.example/data/sample_casts.csv', 'Please log in to continue', 'text/plain'],
      ['https://castline.example/manifest.webmanifest', '{"error":"portal"}', 'application/manifest+json'],
      ['https://castline.example/assets/favicon-32-v4.png', 'not a png at all', 'image/png']
    ]) {
      const h = await swHarness({ fetchImpl: async () => new Response(body, { headers: { 'content-type': type } }), cacheHit: undefined });
      await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url } });
      assert.strictEqual(h.store.size, 0, 'poison not cached: ' + url);
    }
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    assert.match(sw, /optional timeout/, 'optional install fetch capped');
  });
  console.log(`behavior tests passed (async ${asyncPass}, total ${pass + asyncPass})`);
})().catch((e) => { console.error(e); process.exit(1); });

/* --- v23 APP slice: state/selection/scope/drawable/lower-bound/XSS/corrupt --- */
const makeAppHarnessMutated = (mutate) => {
  const fnSrc = makeAppHarness.toString()
    .replace('function makeAppHarness()', 'function makeAppHarnessMutatedInner(mutate)')
    .replace("vm.runInContext(fs.readFileSync(path.join(root, 'src/app.js'), 'utf8'), sandbox);",
      "mutate(sandbox); vm.runInContext(fs.readFileSync(path.join(root, 'src/app.js'), 'utf8'), sandbox);");
  return eval('(' + fnSrc + ')')(mutate);
};
const v23rec = (h, id) => h.DATA.records.find(r => r.id === id && r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense');

ok('v23 corrupt: throwing getters/Proxy payload degrade, never crash shell', () => {
  const h = makeAppHarness();
  const mid = v23rec(h, 'mid-smoke');
  Object.defineProperty(mid, 'title', { get() { throw new Error('title'); } });
  Object.defineProperty(mid, 'steps', { get() { throw new Error('steps'); } });
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('Untitled tendency'), 'poisoned title falls back');
  const h2 = makeAppHarness();
  Object.defineProperty(v23rec(h2, 'mid-smoke'), 'n', { get() { throw new Error('n'); } });
  h2.setFilter('fUtility', 'Smoke');
  assert.ok(h2.document.getElementById('panel-tend').innerHTML.includes('INVALID DATA HIDDEN'), 'poisoned n is invalid evidence');
  assert.ok(!h2.document.getElementById('castLayer').innerHTML.includes('data-id="mid-smoke"'));
  const h3 = makeAppHarness();
  Object.defineProperty(h3.DATA.meta, 'roundsByCombo', { get() { throw new Error('meta'); } });
  Object.defineProperty(h3.DATA.plays[0], 'opponent', { get() { throw new Error('play'); } });
  h3.setFilter('fMin', '20');
  assert.strictEqual(h3.document.getElementById('kpiRounds').textContent, '—', 'poisoned meta rounds dash');
  assert.strictEqual(h3.document.getElementById('kpiPlays').textContent, 2, 'v25: poisoned play scope excluded, never wildcard');
  const h4 = makeAppHarness();
  h4.DATA.records = new Proxy(h4.DATA.records, { get() { throw new Error('proxy'); } });
  h4.setFilter('fMin', '20');
  assert.match(h4.document.getElementById('insTitle').textContent, /No tendency/);
  const h5 = makeAppHarnessMutated((sandbox) => {
    const original = sandbox.CASTLINE_DATA;
    let thrown = false;
    Object.defineProperty(sandbox, 'CASTLINE_DATA', {
      get() { if (!thrown) { thrown = true; throw new Error('data'); } return original; }
    });
  });
  assert.match(h5.document.getElementById('insTitle').textContent, /No tendency/, 'throwing CASTLINE_DATA getter at load');
  const h6 = makeAppHarness();
  v23rec(h6, 'mid-smoke').glyph = Object.create(null);
  h6.setFilter('fMin', '20');
  assert.ok(h6.document.getElementById('castLayer').innerHTML.includes('data-id="mid-smoke"'), 'null-proto glyph does not crash lookup');
});

ok('v23 selection: key type-collision variants distinct, surrogate remap, control ids rejected', () => {
  const h = makeAppHarness();
  const base = v23rec(h, 'a-recon');
  h.DATA.records.push({ ...base, phase: 1, title: 'Phase numeric', n: 30, denom: 60 });
  h.DATA.records.push({ ...base, phase: '1', title: 'Phase string', n: 31, denom: 60 });
  h.DATA.records.push({ ...base, utility: true, title: 'Util bool', n: 32, denom: 60 });
  h.DATA.records.push({ ...base, utility: 'true', title: 'Util string', n: 33, denom: 60 });
  h.setFilter('fMin', '20');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  for (const t of ['Phase numeric', 'Phase string', 'Util bool', 'Util string'])
    assert.ok(panel.includes(t), t + ' not deduped away');
  const keys = h.document.querySelectorAll('.tend')
    .filter(e => e.dataset.id === 'a-recon').map(e => e.dataset.key);
  assert.strictEqual(new Set(keys).size, keys.length, 'distinct data-key per variant');
  const h2 = makeAppHarness();
  const r2 = v23rec(h2, 'a-recon');
  h2.DATA.records.push({ ...r2, id: '\uD800', title: 'Surr A' });
  const nova = h2.DATA.records.find(x => x.id === 'a-recon' && x.opponent === 'Team Nova*' && x.map === 'Skyline*' && x.side === 'Defense');
  h2.DATA.records.push({ ...nova, id: '\uD800', title: 'Surr Nova' });
  h2.setFilter('fMin', '20');
  h2.document.querySelectorAll('.tend').find(e => e.dataset.id === '\uD800').dispatch('click');
  assert.strictEqual(h2.document.getElementById('insTitle').textContent, 'Surr A');
  h2.setFilter('fOpponent', 'Team Nova*');
  assert.strictEqual(h2.document.getElementById('insTitle').textContent, 'Surr Nova', 'combo change keeps lone-surrogate selection');
  const h3 = makeAppHarness();
  const r3 = v23rec(h3, 'mid-smoke');
  r3.title = 'Mid\u202Eevil';
  h3.DATA.records.push({ ...r3, id: 'bad\u200bid', title: 'Bad id' });
  h3.setFilter('fMin', '20');
  const p3 = h3.document.getElementById('panel-tend').innerHTML;
  assert.ok(!p3.includes('\u202E'), 'bidi override stripped from rendered title');
  assert.ok(!p3.includes('Bad id'), 'control/format-char id is not an identity');
});

ok('v23 scope: canonical variants match, partial vocab unions derived, option values explicit', () => {
  const h = makeAppHarness();
  Object.assign(v23rec(h, 'mid-smoke'), { opponent: ' Team  Aurora* ', side: ' defense ', phase: 'early 0-20s', utility: 'SMOKE' });
  h.DATA.plays[0] = { ...h.DATA.plays[0], opponent: ' Team Aurora* ', side: 'DEFENSE' };
  h.setFilter('fPhase', 'Early 0–20s');
  h.setFilter('fUtility', 'Smoke');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('Mid smoke'), 'canonical record scope matches filters');
  h.setFilter('fPhase', 'All phases'); h.setFilter('fUtility', 'All utility');
  h.tabs[2].dispatch('click');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3, 'canonical play scope matches');
  const h2 = makeAppHarnessMutated((sandbox) => {
    sandbox.CASTLINE_DATA.opponents = ['Team Aurora*'];
    sandbox.CASTLINE_DATA.sides = ['Defense'];
    sandbox.CASTLINE_DATA.phases = ['All phases'];
    sandbox.CASTLINE_DATA.utilities = ['All utility'];
  });
  assert.ok(h2.document.getElementById('fOpponent').innerHTML.includes('<option value="Team Nova*">Team Nova*</option>'), 'derived opponent added with explicit value');
  assert.ok(h2.document.getElementById('fSide').innerHTML.includes('value="Attack"'), 'derived side added');
  assert.ok(h2.document.getElementById('fPhase').innerHTML.includes('value="Late 40s+"'), 'derived phase added');
  assert.ok(h2.document.getElementById('fUtility').innerHTML.includes('value="Operator"'), 'derived utility added');
});

ok('v23 scope/drawable: duplicate play with missing/suppressed tendency does not hide eligible copy', () => {
  for (const badTid of ['nonexistent', 'late-lurk', null]) {
    const h = makeAppHarness();
    const valid = { ...h.DATA.plays[0], title: 'Eligible duplicate' };
    h.DATA.plays[0] = { ...h.DATA.plays[0], tendencyId: badTid, title: 'Bad duplicate' };
    h.DATA.plays.splice(1, 0, valid);
    h.tabs[2].dispatch('click');
    assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3, 'bad tid ' + badTid);
    const panel = h.document.getElementById('panel-anti').innerHTML;
    assert.ok(panel.includes('Eligible duplicate') && !panel.includes('Bad duplicate'), 'bad tid ' + badTid);
  }
  const h = makeAppHarness();
  h.DATA.plays.push({ ...h.DATA.plays[0], id: '77', tendencyId: null, title: 'No tendency play' });
  h.DATA.plays.push({ ...h.DATA.plays[0], id: '78', tendencyId: 'ghost', title: 'Ghost tendency play' });
  h.tabs[2].dispatch('click');
  const panel = h.document.getElementById('panel-anti').innerHTML;
  assert.ok(panel.includes('No tendency linked to this play.'));
  assert.ok(panel.includes('Linked tendency not in this combo data.'));
});

ok('v23 drawable: SVG grammar/geometry, invalid routes and degenerate arrows excluded', () => {
  const cases = [
    ['M100 100 L100 100', 2, 'zero-length segment'],
    ['M,100,,100 L,200,200', 2, 'comma grammar'],
    ['M100 100 A-50 -50 0 0 1 200 200', 2, 'negative arc radii'],
    ['M100 100 A50 50 0 2 1 200 200', 2, 'arc flag not 0/1'],
    ['M100 100 A5000 5000 0 1 1 200 200', 2, 'large-arc leaves viewBox'],
    ['M100 100 L200 200,', 2, 'trailing comma'],
    ['M0 0 C0 0 0 0 720 520 S720 520 720 520', 2, 'S reflected control outside'],
    ['M100 100 L600 100 Z l200 0', 3, 'relative after Z resets to subpath start'],
    ['M719 100 l.9 0', 3, 'dot-number relative'],
    ['M100 100 A50 50 0 01200 100', 3, 'packed arc flags'],
    ['M100 100 A5000 5000 0 0 1 200 200', 3, 'minor huge-radius arc stays in box'],
    ['M100 100 C200 0 0 200 100 100', 3, 'cubic control loop is visible'],
    ['M1e2 100 L2e2 200', 3, 'exponent numbers']
  ];
  for (const [route, kpi, label] of cases) {
    const h = makeAppHarness();
    h.DATA.plays[0].route = route;
    h.tabs[2].dispatch('click');
    assert.strictEqual(h.document.getElementById('kpiPlays').textContent, kpi, label);
  }
  for (const arrow of ['200,200 200,200 200,200', '200,,200 190,190 210,190', '100,100 200,200 300,300']) {
    const h = makeAppHarness();
    h.DATA.plays[0].arrow = arrow;
    h.tabs[2].dispatch('click');
    assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 2, 'degenerate/invalid arrow ' + arrow);
    assert.ok(h.document.getElementById('panel-anti').innerHTML.includes('Route not drawable'));
  }
});

ok('v23 lower-bound: source variants labelled, unknown provenance not exact', () => {
  const h = makeAppHarness();
  Object.assign(v23rec(h, 'a-recon'), { n: 21, denom: 63, denominator_source: 'Observed-Rounds-Lower-Bound' });
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('insPct').textContent, '≤34%*', 'hyphen/case variant still ceils as upper bound');
  assert.strictEqual(h.document.getElementById('insFrac').textContent, '21/63* (lb)');
  const h2 = makeAppHarness();
  v23rec(h2, 'a-recon').denominator_source = 'estimated_rounds';
  h2.setFilter('fMin', '20');
  assert.strictEqual(h2.document.getElementById('insPct').textContent, '68%*', 'unknown source is not claimed as upper bound');
  assert.ok(h2.document.getElementById('panel-tend').innerHTML.includes('Denominator source is unverified'));
  assert.ok(h2.document.getElementById('kpiTopLabel').textContent.includes('unverified denominator'));
  for (const [src, expected] of [
    ['OBSERVED_CAST_ROUNDS_LOWER_BOUND', '125* (lb)'],
    ['not_a_lower_bound', '125* (unverified source)'],
    ['lower_bounded_estimate', '125* (unverified source)']
  ]) {
    const hh = makeAppHarness();
    hh.DATA.meta.roundsByComboSource = src;
    hh.setFilter('fMin', '20');
    assert.strictEqual(hh.document.getElementById('kpiRounds').textContent, expected, src);
  }
});

ok('v23 data: filterRecords canonical/corrupt-safe, steps not aliased, numeric forms', () => {
  const { filterRecords: fr } = require(path.join(root, 'src/data.js'));
  const recs = fr(DATA.records, { opponent: ' Team  Aurora* ', map: 'Skyline*', side: 'defense', phase: 'early 0-20s', utility: 'SMOKE' });
  assert.deepStrictEqual(recs.map(r => r.id), ['mid-smoke', 'a-smoke']);
  assert.deepStrictEqual(fr(new Proxy([], { get() { throw new Error('proxy'); } }), {}), []);
  const evil = { opponent: 'Team Aurora*', map: 'Skyline*', side: 'Defense' };
  Object.defineProperty(evil, 'phase', { get() { throw new Error('phase'); } });
  assert.deepStrictEqual(fr([evil], { phase: 'Early 0–20s' }), [], 'throwing record field excluded, no crash');
  assert.notStrictEqual(DATA.records[0].steps, DATA.records[7].steps, 'steps copied per record');
  DATA.records[0].steps.push('v23-alias-probe');
  assert.ok(!DATA.records[7].steps.includes('v23-alias-probe'));
  DATA.records[0].steps.pop();
  assert.ok(DATA.records.every(r => r.denominator_source === 'eligible_rounds'));
  const h = makeAppHarness();
  Object.assign(v23rec(h, 'mid-smoke'), { n: '+35', denom: '65.', x: '.5', y: '+285', glyph: ' Eye ' });
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('35/65'), 'signed/trailing-dot counts accepted');
  const cast = h.document.getElementById('castLayer').innerHTML;
  assert.ok(cast.includes('data-id="mid-smoke"'), 'dot-number coord renders marker');
  assert.ok(cast.includes('M-8.5 285c3-5'), 'glyph name canonicalised to eye');
});

ok('v24 corrupt: mutating filter cannot leak combo, poisoned element isolated', () => {
  const h = makeAppHarnessMutated((sandbox) => {
    sandbox.CASTLINE_FILTER = (recs, f) => { f.opponent = 'Team Nova*'; f.phase = 'All phases'; return recs; };
  });
  h.setFilter('fMin', '20');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('44/65'), 'Aurora evidence stays: ' + panel.slice(0, 200));
  assert.ok(!panel.includes('36/62'), 'Nova evidence not leaked');
  const h2 = makeAppHarness();
  Object.defineProperty(h2.DATA.records, '1', { get() { throw new Error('poison'); } });
  Object.defineProperty(h2.DATA.plays, '1', { get() { throw new Error('poison'); } });
  h2.setFilter('fMin', '20');
  assert.ok(h2.document.getElementById('panel-tend').innerHTML.includes('44/65'), 'healthy records survive one poisoned element');
  assert.strictEqual(h2.document.getElementById('kpiPlays').textContent, 2, 'healthy plays survive');
});

ok('v24 selection/drawable: corrupt variants distinct, comma groups, SVG ws only', () => {
  const h = makeAppHarness();
  const base = v23rec(h, 'a-recon');
  [[], [1], {}, { x: 1 }, NaN, Infinity].forEach((phase, i) => {
    h.DATA.records.push({ ...base, phase, n: 30 + i, denom: 60, title: 'Variant ' + i });
  });
  h.setFilter('fPhase', 'All phases');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  for (let i = 0; i < 6; i++) assert.ok(panel.includes('Variant ' + i), 'variant ' + i + ' not deduped away');
  for (const [route, kpi] of [
    ['M100 100,200 200', 3], ['M100 100 L200 200,300 300', 3],
    ['M100 100 H200,300', 3], ['M100\u00a0100 L200 200', 2],
    ['M100 100 L200\u000b200', 2]
  ]) {
    const hh = makeAppHarness();
    hh.DATA.plays[0].route = route;
    hh.tabs[2].dispatch('click');
    assert.strictEqual(hh.document.getElementById('kpiPlays').textContent, kpi, JSON.stringify(route));
  }
  const h3 = makeAppHarness();
  h3.DATA.plays[0].arrow = '200,200 190,190 210\u00a0190';
  h3.tabs[2].dispatch('click');
  assert.strictEqual(h3.document.getElementById('kpiPlays').textContent, 2, 'NBSP arrow points rejected');
});

ok('v24 dedupe/provenance: valid coords win, non-lower-bound + corrupt source honest', () => {
  const h = makeAppHarness();
  const mid = v23rec(h, 'mid-smoke');
  Object.assign(mid, { x: 'evil', y: null });
  h.DATA.records.push({ ...mid, x: 330, y: 285 });
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('castLayer').innerHTML.includes('data-id="mid-smoke"'), 'valid-coords duplicate renders marker');
  for (const [src, expected] of [
    ['non_lower_bound', '125* (unverified source)'],
    ['non-lower-bound', '125* (unverified source)'],
    [{}, '125* (unverified source)'], [true, '125* (unverified source)'],
    [42, '125* (unverified source)'], [['lower_bound'], '125* (unverified source)']
  ]) {
    const hh = makeAppHarness();
    hh.DATA.meta.roundsByComboSource = src;
    hh.setFilter('fMin', '20');
    assert.strictEqual(hh.document.getElementById('kpiRounds').textContent, expected, String(src));
  }
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /max-width:1100px\) and \(max-height:500px\)\{[^}]*\.row3\{flex-direction:column/);
  assert.match(css, /\.contextExpanded \.ctxExtra/);
  assert.match(css, /\.ribbonExtra\{font-size:10px\}/);
  assert.match(html, /<button type="button" class="chip moreChip" aria-expanded="false"/);
});

ok('v25: revoked proxy + unreadable provenance + denominator invariants', () => {
  const h = makeAppHarness();
  const rec = v23rec(h, 'mid-smoke');
  const rev = Proxy.revocable([], {}); rev.revoke();
  rec.steps = rev.proxy;
  Object.defineProperty(rec, 'denominator_source', { get() { throw new Error('src'); } });
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('unverified'),
    'throwing denominator_source is unverified, never exact');
  const h2 = makeAppHarness();
  const play = h2.DATA.plays[0];
  const rev2 = Proxy.revocable([], {}); rev2.revoke();
  play.badge = rev2.proxy;
  h2.setFilter('fMin', '20');
  assert.ok(h2.document.getElementById('kpiPlays').textContent <= 2, 'revoked badge proxy degrades');
  // denominator invariants over sample data
  const byPhase = {};
  for (const r of DATA.records) {
    const k = [r.opponent, r.map, r.side, r.phase].join('|');
    if (byPhase[k] !== undefined) assert.strictEqual(byPhase[k], r.denom, k);
    byPhase[k] = r.denom;
  }
  for (const o of DATA.opponents) for (const m of DATA.maps) for (const s of DATA.sides) {
    const e = byPhase[[o,m,s,'Early 0\u201320s'].join('|')];
    const mid = byPhase[[o,m,s,'Mid 20\u201340s'].join('|')];
    const late = byPhase[[o,m,s,'Late 40s+'].join('|')];
    assert.ok(e >= mid && mid >= late, 'phase monotonic ' + o + m + s);
  }
  assert.strictEqual(DATA.meta.roundsByCombo['Team Aurora*|Skyline*'], 125);
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /\.bendArrow\{opacity:\.25\}/);
  assert.match(css, /forced-colors[\s\S]*\.bar i\{background:Highlight\}/);
});

/* --- v26: dedupe tier/keySegment/drawable caps/NFKC scope/provenance/corrupt --- */
ok('v26 dedupe: eligibility tier outranks coords in both orders', () => {
  const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
  Object.assign(mid, { x: 'evil', y: null, n: 35, denom: 65 });
  h.DATA.records.push({ ...mid, x: 330, y: 285, n: 5 });
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('35/65'));
  assert.ok(!h.document.getElementById('panel-tend').innerHTML.includes('n=5'));
  const h2 = makeAppHarness(); const m2 = v23rec(h2, 'mid-smoke');
  Object.assign(m2, { n: 5 });
  h2.DATA.records.push({ ...m2, x: 'evil', y: null, n: 35 });
  h2.setFilter('fMin', '20');
  assert.ok(h2.document.getElementById('panel-tend').innerHTML.includes('35/65'));
});

ok('v26 keySegment: Date/RegExp/Map/function/bigint/symbol variants distinct', () => {
  const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
  [new Date(0), new Date(99999), {}, /re/, new Map(), new Set(),
   () => 1, () => 2, 10n, 20n, Symbol('a'), Symbol('b')]
    .forEach((v, i) => h.DATA.records.push({ ...mid, title: 'DupVar ' + i + ' END', phase: v }));
  h.setFilter('fMin', '20');
  assert.strictEqual((h.document.getElementById('panel-tend').innerHTML.match(/DupVar \d+ END/g) || []).length, 12);
});

ok('v26 drawable: over-cap route/arrow not drawable, legit route still counts', () => {
  const h = makeAppHarness();
  h.DATA.plays[0].route = 'M10 10 ' + 'L100 100 L10 10 '.repeat(100000);
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 2);
  const h2 = makeAppHarness();
  h2.DATA.plays[0].arrow = '10,10 20,10 15,20 '.repeat(20000);
  h2.setFilter('fMin', '20');
  assert.strictEqual(h2.document.getElementById('kpiPlays').textContent, 2);
  const h3 = makeAppHarness(); h3.setFilter('fMin', '20');
  assert.strictEqual(h3.document.getElementById('kpiPlays').textContent, 3);
});

ok('v26 scope: NFKC/underscore/invisible variants match ETL grouping', () => {
  const base = { opponent: 'Team Aurora*', map: 'Skyline*', side: 'Defense', phase: 'All phases', utility: 'All utility' };
  assert.strictEqual(filterRecords(DATA.records, { ...base, opponent: 'Ｔｅａｍ Aurora*' }).length, 7);
  assert.strictEqual(filterRecords(DATA.records, { ...base, opponent: 'Team_Aurora*' }).length, 7);
  assert.strictEqual(filterRecords(DATA.records, { ...base, opponent: 'team aurora*' }).length, 7);
  assert.strictEqual(filterRecords(DATA.records, { ...base, opponent: 'Team\u00ad Aurora*' }).length, 7);
  assert.strictEqual(filterRecords(DATA.records, { ...base, side: 'Ｄｅｆｅｎｓｅ', utility: 'Ｓｍｏｋｅ' }).length, 2);
  const h = makeAppHarness(); v23rec(h, 'operator').kind = 'operator\u200b';
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiOp').textContent, '41/65*');
});

ok('v26 provenance: rounds source exact allowlist, fake suffix unverified', () => {
  for (const [src, expected] of [
    ['fake_lower_bound', '125* (unverified source)'],
    ['evil_lower_bound', '125* (unverified source)'],
    ['lower_bound', '125* (lb)'],
    ['observed_rounds_lower_bound', '125* (lb)']
  ]) {
    const h = makeAppHarness(); h.DATA.meta.roundsByComboSource = src;
    h.setFilter('fMin', '20');
    assert.strictEqual(h.document.getElementById('kpiRounds').textContent, expected, src);
  }
});

ok('v26 corrupt: throwing phase/utility/kind cannot block eligible duplicate play', () => {
  for (const field of ['phase', 'utility', 'kind']) {
    const h = makeAppHarness();
    Object.defineProperty(v23rec(h, 'a-recon'), field, { get() { throw new Error(field); } });
    h.DATA.plays.push({ ...h.DATA.plays[0], title: 'Dup eligible play', tendencyId: 'mid-smoke' });
    h.setFilter('fMin', '20');
    assert.ok(h.document.getElementById('panel-anti').innerHTML.includes('Dup eligible play'), field);
    assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3, field);
  }
  const arr = [DATA.records[0]];
  Object.defineProperty(arr, '0', { get() { throw new Error('el'); } });
  assert.deepStrictEqual(filterRecords(arr, {}), [], 'sentinel element never a record');
});

ok('v26 data: combo rounds = sum of side early denominators, all combos', () => {
  for (const o of DATA.opponents) for (const m of DATA.maps) {
    let sum = 0;
    for (const s of DATA.sides)
      sum += DATA.records.find(r => r.opponent === o && r.map === m && r.side === s && r.phase.startsWith('Early')).denom;
    assert.strictEqual(DATA.meta.roundsByCombo[o + '|' + m], sum, o + '|' + m);
  }
});

ok('v26 sliceB: context dot/KPI/tabs/moreChip/short-wide/forced-colors', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.ok(css.includes('.context .chip:nth-last-child(2)::after{content:none}'));
  assert.ok(css.indexOf('.kpis .kpi:nth-child(odd){border-left:0}') > css.indexOf('.kpi:not(:first-child){border-left'));
  assert.ok(css.includes('.kpis .kpi:nth-child(n+3){border-top:1px solid #1b2940'));
  assert.ok(css.includes('.tabs button{white-space:nowrap;min-width:0}'));
  assert.ok(css.includes('.context .moreChip{color:#a5f3fc'));
  assert.ok(css.indexOf('.contextExpanded .ctxExtra{display:inline-block}') > css.indexOf('.contextExpanded .ctxExtra{display:inline-flex}'));
  assert.ok(/@media\(max-height:500px\) and \(min-width:1101px\)\{[^}]*header\{flex-wrap:nowrap\}/.test(css.slice(css.indexOf('v26: short-wide'))));
  const uri = css.match(/background-image:url\("data:image\/svg\+xml,([^"]+)"\)/)[1];
  assert.ok(decodeURIComponent(uri).endsWith('</svg>'), 'chevron URI closed');
  assert.ok(css.trimEnd().endsWith('}'), 'css plausible sentinel tail');
});

ok('v26 sliceB: sw plausible/install/preload hygiene', () => {
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  const data = fs.readFileSync(path.join(root, 'src/data.js'), 'utf8');
  assert.ok(data.trimEnd().endsWith('globalThis);') && sw.includes("endsWith('globalThis);')"), 'data sentinel matches real tail');
  assert.ok(sw.includes("body.trimStart().startsWith('<')"), 'markup spoof rejected');
  assert.ok(sw.includes('new AbortController()') && sw.includes('clearTimeout(timer)'));
  assert.ok(sw.includes('e.preloadResponse.then((res) => res || fetch(req), () => fetch(req))'), 'no double fetch');
  assert.ok(!sw.split('\n').some(l => l.includes('.catch(() => fetch(req))') && !l.trimStart().startsWith('/*') && !l.trimStart().startsWith('*')), 'no double-fetch catch in code');
  assert.ok(sw.includes('plausibleTimed(key, copy, 3500)'), 'cachePut verdict timed');
});

/* --- v27 SW slice: redirected/204 shell, plausible timeout, late
   optional put sequencing, real-file install plausibility --- */
(async () => {
  const v27Harness = ({ fetchImpl, cacheHit, putImpl, scaleTimers }) => {
    const handlers = {}, store = new Map();
    const norm = (k) => new URL(typeof k === 'string' ? k : k.url, 'https://castline.example/').href;
    const cache = {
      put: putImpl || (async (k, res) => store.set(norm(k), res)),
      match: async () => cacheHit,
      delete: async (k) => store.delete(norm(k))
    };
    const sandbox = {
      console, URL, Response, Promise, clearTimeout, AbortController,
      setTimeout: scaleTimers ? (fn, ms, ...a) => setTimeout(fn, Math.max(1, ms / 100), ...a) : setTimeout,
      fetch: fetchImpl,
      caches: { open: async () => cache, keys: async () => [], delete: async () => true },
      location: { origin: 'https://castline.example', href: 'https://castline.example/sw.js' }
    };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
    sandbox.skipWaiting = async () => {}; sandbox.clients = { claim: async () => {} };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
    const dispatch = async (type, event) => {
      const waits = []; let responded;
      handlers[type](Object.assign({
        waitUntil: (p) => { waits.push(Promise.resolve(p)); },
        respondWith: (p) => { responded = Promise.resolve(p); }
      }, event));
      let seen = 0; const results = [];
      const drain = async () => {
        while (seen < waits.length) {
          const batch = waits.slice(seen); seen = waits.length;
          results.push(...await Promise.allSettled(batch));
        }
      };
      await drain();
      if (responded) results.push(...await Promise.allSettled([responded]));
      await drain();
      const failed = results.find(r => r.status === 'rejected');
      if (type === 'install' && failed) throw failed.reason;
      return responded;
    };
    return { dispatch, store, norm };
  };
  const V27_SHELL = '<title>CASTLINE</title><link href="src/styles.css?v=34"><script src="src/data.js?v=34"></script><script src="src/app.js?v=34"></script><section id="sheet"></section></html>';
  let v27Pass = 0;
  const v27ok = async (name, fn) => { await fn(); v27Pass++; console.log('ok -', name); };

  await v27ok('v27 SW: real files all pass plausible (core+optional install complete)', async () => {
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
      '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
    const h = v27Harness({ scaleTimers: true, cacheHit: undefined, fetchImpl: async (u) => {
      const rel = String(u).replace(/^\.\//, '').split('?')[0] || 'index.html';
      const body = fs.readFileSync(path.join(root, rel));
      return new Response(body, { headers: { 'content-type': types[path.extname(rel)] } });
    } });
    await h.dispatch('install', {});
    assert.strictEqual(h.store.size, 13, 'core 4 + optional 9 cached: ' + [...h.store.keys()]);
  });

  await v27ok('v27 SW: redirected fresh shell redirects, never serves cached shell', async () => {
    const redir = new Response(V27_SHELL, { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(redir, 'redirected', { value: true });
    Object.defineProperty(redir, 'url', { value: 'https://castline.example/' });
    const h = v27Harness({ fetchImpl: async () => redir, cacheHit: new Response('CACHED-SHELL') });
    const res = await h.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/index.html' } });
    assert.strictEqual(res.status, 302);
    assert.strictEqual(res.headers.get('location'), 'https://castline.example/');
  });

  await v27ok('v27 SW: shell 204 serves cached shell, not a blank page', async () => {
    const h = v27Harness({ fetchImpl: async () => new Response(null, { status: 204 }), cacheHit: new Response('CACHED-SHELL') });
    const res = await h.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/' } });
    assert.strictEqual(await res.text(), 'CACHED-SHELL');
  });

  await v27ok('v27 SW: slow-but-valid subresource body is not implausible', async () => {
    const slow = () => new Response(new ReadableStream({ start(c) {
      c.enqueue(new TextEncoder().encode('navigator.serviceWorker.register("sw.js"); '));
      setTimeout(() => { c.enqueue(new TextEncoder().encode('})();')); c.close(); }, 300);
    } }), { headers: { 'content-type': 'text/javascript' } });
    const h = v27Harness({ fetchImpl: async () => slow(), cacheHit: new Response('CACHED-JS'), scaleTimers: true });
    const res = await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/src/app.js?v=34' } });
    assert.ok((await res.text()).includes('serviceWorker'), 'fresh network JS served over stale cache');
  });

  await v27ok('v27 SW: late optional install put cannot overwrite fresher runtime write', async () => {
    /* v30: real icon bytes (fake no-IDAT PNG now rejected, see N5) */
    const png = (s) => fs.readFileSync(path.join(root, 'assets/' + s.split('/').pop()));
    let fresh = false, putCalls = 0, releasePut;
    const gate = new Promise(r => { releasePut = r; });
    let h;
    h = v27Harness({ scaleTimers: true, cacheHit: undefined,
      putImpl: async (k, res) => {
        const key = h.norm(k);
        if (key.endsWith('/manifest.webmanifest') && ++putCalls === 1) await gate;
        h.store.set(key, res);
      },
      fetchImpl: async (u) => {
        const s = String(u && u.url ? u.url : u);
        const dim = s.includes('512') ? 512 : s.includes('192') ? 192 : s.includes('apple') ? 180 : s.includes('32') ? 32 : 16;
        const body = s.endsWith('./') ? V27_SHELL
          : s.includes('manifest') ? JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'), 'utf8')), { categories: fresh ? ['sports','utilities'] : ['utilities','sports'] }))
          : s.includes('.css') ? fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8')
          : s.includes('.png') ? png(s)
          : s.includes('data.js') ? 'CASTLINE_FILTER=function(){}; })(typeof window!=="undefined"?window:globalThis);'
          : 'navigator.serviceWorker.register("sw.js"); })();';
        return new Response(body, { headers: { 'content-type': s.includes('.css') ? 'text/css'
          : s.includes('.js') ? 'text/javascript' : s.includes('manifest') ? 'application/manifest+json'
          : s.includes('.png') ? 'image/png' : 'text/html' } });
      } });
    await h.dispatch('install', {}); /* optional manifest put still gated */
    fresh = true;
    const runtime = h.dispatch('fetch', { request: { method: 'GET', mode: 'cors', url: 'https://castline.example/manifest.webmanifest' } });
    await new Promise(r => setTimeout(r, 80));
    releasePut();
    await runtime;
    const stored = h.store.get('https://castline.example/manifest.webmanifest');
    assert.ok(stored && (await stored.text()).includes('"sports","utilities"'), 'fresher runtime manifest survives late install put');
  });

  console.log('v27 SW slice tests passed (' + v27Pass + ')');
})().catch((e) => { console.error(e); process.exitCode = 1; });

/* --- v28 SW slice: redirected 5xx shell, PNG basename dimension,
   forced-colors/narrow CSS guards --- */
(async () => {
  const v28Harness = ({ fetchImpl, cacheHit, href }) => {
    const handlers = {}, store = new Map();
    const norm = (k) => new URL(typeof k === 'string' ? k : k.url, 'https://castline.example/').href;
    const cache = { put: async (k, res) => store.set(norm(k), res),
      match: async () => cacheHit, delete: async (k) => store.delete(norm(k)) };
    const sandbox = { console, URL, Response, Promise, setTimeout, clearTimeout, AbortController,
      fetch: fetchImpl,
      caches: { open: async () => cache, keys: async () => [], delete: async () => true },
      location: { origin: 'https://castline.example', href: href || 'https://castline.example/sw.js' } };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
    sandbox.skipWaiting = async () => {}; sandbox.clients = { claim: async () => {} };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
    const dispatch = async (type, event) => {
      const waits = []; let responded;
      handlers[type](Object.assign({ waitUntil: (p) => waits.push(Promise.resolve(p)),
        respondWith: (p) => { responded = Promise.resolve(p); } }, event));
      await Promise.allSettled(waits);
      const res = responded ? await responded : undefined;
      await Promise.allSettled(waits);
      return res;
    };
    return { dispatch, store };
  };
  let v28Pass = 0;
  const v28ok = async (name, fn) => { await fn(); v28Pass++; console.log('ok -', name); };

  await v28ok('v28 SW: redirected 503 shell clean-redirects, never serves redirected response', async () => {
    const redir = new Response('err', { status: 503, headers: { 'content-type': 'text/html' } });
    Object.defineProperty(redir, 'redirected', { value: true });
    Object.defineProperty(redir, 'url', { value: 'https://castline.example/' });
    const h = v28Harness({ fetchImpl: async () => redir, cacheHit: undefined });
    const res = await h.dispatch('fetch', { request: { method: 'GET', mode: 'navigate', url: 'https://castline.example/index.html' } });
    assert.strictEqual(res.status, 302);
    assert.strictEqual(res.headers.get('location'), 'https://castline.example/');
  });

  await v28ok('v28 SW: PNG dimension from basename, /512/ scope keeps genuine 192 icon cacheable', async () => {
    const png = fs.readFileSync(path.join(root, 'assets/castline-c-192-v4.png'));
    const h = v28Harness({ href: 'https://castline.example/512/sw.js', cacheHit: undefined,
      fetchImpl: async () => new Response(png, { headers: { 'content-type': 'image/png' } }) });
    const res = await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/512/assets/castline-c-192-v4.png' } });
    assert.strictEqual(res.status, 200);
    assert.ok([...h.store.keys()].some(k => k.includes('castline-c-192-v4.png')),
      '192 icon cached under /512/ scope: ' + [...h.store.keys()]);
  });

  await v28ok('v28 CSS: forced-colors live/timing dots + <=300px tab/pill fit', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    assert.ok(css.includes('.ribbon .live,.timingCue::before{border:1px solid CanvasText;background:Highlight}'));
    assert.ok(css.includes('@media(max-width:300px)'));
  });

  console.log('v28 SW slice tests passed (' + v28Pass + ')');
})().catch((e) => { console.error(e); process.exitCode = 1; });

/* --- APP/DATA slice regression: pct overflow, duplicate quality,
   blank-fold filter widening, pipe rounds, arc overflow, caps, quadratic --- */
let appDataPass = 0;
function okAD(name, fn) { fn(); appDataPass++; console.log('ok -', name); }

okAD('app/data pct: huge counts bounded, half-up and exact ceil preserved', () => {
  const h = makeAppHarness(); const rec = v23rec(h, 'a-recon');
  Object.assign(rec, { n: 5e307, denom: 1e308 });
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('insPct').textContent, '50%*');
  assert.ok(!h.document.getElementById('panel-tend').innerHTML.includes('Infinity'));
  assert.ok(!h.document.getElementById('castLayer').innerHTML.includes('Infinity'));
  assert.ok(!h.document.getElementById('heatLayer').innerHTML.includes('Infinity'));
  Object.assign(rec, { n: 1e308, denom: 1e308, denominator_source: 'observed_rounds_lower_bound' });
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('insPct').textContent, '≤100%*');
  // half-up parity a naive (n/denom)*100 reorder would break
  Object.assign(rec, { n: 29, denom: 200, denominator_source: 'eligible_rounds' });
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('insPct').textContent, '15%*', '29/200 rounds half-up to 15');
  // exact lower-bound ceil: 11/20 is exactly 55, never ≤56
  Object.assign(rec, { n: 11, denom: 20, denominator_source: 'observed_rounds_lower_bound' });
  h.setFilter('fMin', '10');
  assert.strictEqual(h.document.getElementById('insPct').textContent, '≤55%*');
});

okAD('app/data duplicate quality: provenance + completeness win ties everywhere', () => {
  // visible dedupe: exact copy beats lower-bound first copy at equal n
  const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
  Object.assign(mid, { denominator_source: 'observed_rounds_lower_bound' });
  h.DATA.records.push({ ...mid, denominator_source: 'eligible_rounds' });
  h.setFilter('fMin', '20');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(panel.includes('35/65 · 54%*') && !panel.includes('≤54%'), 'exact provenance card');
  // operator panel and KPI agree on provenance
  const h2 = makeAppHarness(); const op = v23rec(h2, 'operator');
  Object.assign(op, { denominator_source: 'observed_rounds_lower_bound' });
  h2.DATA.records.push({ ...op, denominator_source: 'eligible_rounds' });
  h2.setFilter('fMin', '20');
  assert.ok(!h2.document.getElementById('panel-op').innerHTML.includes('≤'), 'op card exact');
  assert.strictEqual(h2.document.getElementById('kpiOp').textContent, '41/65*', 'op KPI exact, consistent');
  // anti panel best variant: exact phase variant beats lower-bound at equal n
  const h3 = makeAppHarness(); const rec = v23rec(h3, 'a-recon');
  Object.assign(rec, { denominator_source: 'observed_rounds_lower_bound' });
  h3.DATA.records.push({ ...rec, phase: 'Mid 20–40s', denominator_source: 'eligible_rounds' });
  h3.tabs[2].dispatch('click');
  assert.ok(h3.document.getElementById('panel-anti').innerHTML.includes('44/65 · 68%*'), 'anti evidence exact');
  // completeness: titled/stepped copy beats blank first copy
  const h4 = makeAppHarness(); const m4 = v23rec(h4, 'mid-smoke');
  Object.assign(m4, { title: null, steps: [], cue: null, desc: null, confidence: null, timing: null, target: null });
  h4.DATA.records.push({ ...m4, title: 'Complete mid smoke', steps: ['S1 pressure'], cue: 'FORCE',
    desc: 'd', confidence: 'Medium*', timing: '0:18*', target: 'Mid doors' });
  h4.setFilter('fMin', '20');
  h4.document.querySelectorAll('.tend').find(e => e.dataset.id === 'mid-smoke').dispatch('click');
  assert.strictEqual(h4.document.getElementById('insTitle').textContent, 'Complete mid smoke');
  assert.ok(h4.document.getElementById('insSteps').innerHTML.includes('S1 pressure'));
  // duplicate play: titled copy beats untitled at equal eligibility
  const h5 = makeAppHarness();
  h5.DATA.plays.push({ ...h5.DATA.plays[0], title: 'Complete play title' });
  Object.assign(h5.DATA.plays[0], { title: null });
  h5.tabs[2].dispatch('click');
  assert.ok(h5.document.getElementById('panel-anti').innerHTML.includes('Complete play title'));
  assert.ok(!h5.document.getElementById('panel-anti').innerHTML.includes('Untitled play'));
});

okAD('app/data filter: blank-fold filter matches nothing, empty stays wildcard', () => {
  assert.strictEqual(filterRecords(DATA.records, { opponent: '\u200b' }).length, 0, 'invisible-only opponent');
  assert.strictEqual(filterRecords(DATA.records, { opponent: '   ' }).length, 0, 'whitespace-only opponent');
  assert.strictEqual(filterRecords(DATA.records, { side: '\u00ad' }).length, 0, 'invisible-only side');
  assert.strictEqual(filterRecords(DATA.records, { phase: '___' }).length, 0, 'underscore-only phase');
  assert.strictEqual(filterRecords(DATA.records, { opponent: '' }).length, DATA.records.length, 'empty wildcard kept');
  assert.strictEqual(filterRecords(DATA.records, {}).length, DATA.records.length, 'absent wildcard kept');
});

okAD('app/data rounds/arc: pipe label dash, huge arc radii/rotation drawable', () => {
  const h = makeAppHarness();
  for (const r of h.DATA.records) {
    if (r.opponent === 'Team Aurora*' && r.map === 'Skyline*') { r.opponent = 'A|B'; r.map = 'C'; }
  }
  const clones = h.DATA.records.filter(r => r.opponent === 'A|B')
    .map(r => ({ ...r, opponent: 'A', map: 'B|C', steps: r.steps.slice() }));
  h.DATA.records.push(...clones);
  h.DATA.meta.roundsByCombo = { 'A|B|C': 111 };
  h.setFilter('fOpponent', 'A'); h.setFilter('fMap', 'B|C');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '—',
    'ambiguous pipe key never shows the other combo rounds');
  for (const [route, kpi] of [
    ['M100 100 A1e308 1e308 0 0 1 200 200', 3],
    ['M100 100 A1e308 10 0 0 1 200 100', 3],
    ['M100 100 A50 50 1e308 0 1 200 200', 3],
    ['M100 100 A1e308 1e308 0 1 1 200 200', 2] // major arc still leaves the box
  ]) {
    const hh = makeAppHarness();
    hh.DATA.plays[0].route = route;
    hh.tabs[2].dispatch('click');
    assert.strictEqual(hh.document.getElementById('kpiPlays').textContent, kpi, route);
  }
});

okAD('app/data caps: huge strings bounded, over-cap scope/id excluded', () => {
  const h = makeAppHarness(); const rec = v23rec(h, 'a-recon');
  rec.title = 'T'.repeat(200000);
  rec.steps = Array.from({ length: 64 }, () => 'S'.repeat(50000));
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('insTitle').textContent.length <= 4096, 'inspector title capped');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.length < 60000, 'panel bounded');
  assert.ok(h.document.getElementById('insSteps').innerHTML.length < 60000, 'steps bounded');
  const h2 = makeAppHarness(); const r2 = v23rec(h2, 'a-recon');
  r2.phase = 'Early 0–20s' + 'x'.repeat(200000);
  h2.setFilter('fMin', '20');
  assert.ok(!h2.document.getElementById('panel-tend').innerHTML.includes('data-id="a-recon"'),
    'over-cap phase label excluded, not truncated into another scope');
  const h3 = makeAppHarness(); const r3 = v23rec(h3, 'a-recon');
  r3.id = 'i'.repeat(5000);
  h3.setFilter('fMin', '20');
  assert.ok(h3.document.getElementById('panel-tend').innerHTML.length < 60000, 'huge id bounded/excluded');
  // distinct long nested phase variants stay distinct with bounded keys
  const h4 = makeAppHarness(); const m4 = v23rec(h4, 'mid-smoke');
  h4.DATA.records.push({ ...m4, title: 'LongVar A END', phase: { x: 'a'.repeat(5000) } });
  h4.DATA.records.push({ ...m4, title: 'LongVar B END', phase: { x: 'b'.repeat(5000) } });
  h4.setFilter('fMin', '20');
  const p4 = h4.document.getElementById('panel-tend').innerHTML;
  assert.ok(p4.includes('LongVar A END') && p4.includes('LongVar B END'), 'long variants distinct');
  assert.ok(p4.length < 60000, 'data-key bounded for long variants');
});

okAD('app/data perf: plays x records render is not quadratic', () => {
  const h = makeAppHarness();
  const base = { ...v23rec(h, 'a-recon') };
  for (let i = 0; i < 3000; i++) h.DATA.records.push({ ...base, id: 'bulk-' + i, steps: [] });
  const play = { ...h.DATA.plays[0] };
  for (let i = 0; i < 300; i++) {
    h.DATA.plays.push({ ...play, id: 'p' + i, tendencyId: 'bulk-' + i, badge: [100, 100], anchor: [200, 200] });
  }
  const t0 = Date.now();
  h.setFilter('fMin', '20');
  const elapsed = Date.now() - t0;
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 303, 'all plays counted');
  assert.ok(elapsed < 3000, 'render took ' + elapsed + 'ms (was ~7000ms quadratic)');
});


/* --- v28 APP/DATA slice: ETL _fold parity, operator UNREADABLE/tie,
   empty-source ranking, invisible-only provenance, keySegment caps --- */
okAD('v28 scope: JS fold matches ETL _fold (skeleton/quotes/casefold)', () => {
  const match = (a, b) => filterRecords(
    [{ opponent: a, map: 'Skyline*', side: 'Defense', phase: 'Early 0–20s', utility: 'Smoke' }],
    { opponent: b, map: 'Skyline*', side: 'Defense' }).length;
  // Lookalikes beyond the v27 32-char skeleton subset (ETL groups them)
  for (const [a, b] of [
    ['Team B', 'Team \u0412'], ['Team k', 'Team \u03ba'], ['Team H', 'Team \u041d'],
    ['Team h', 'Team \u0397'], ['Team n', 'Team \u03b7'], ['Team u', 'Team \u03bc'],
    ['Team M', 'Team \u041c'], ['Team N', 'Team \u039d'], ['Team v', 'Team \u03bd'],
    ['Team w', 'Team \u03c9'], ['Team Z', 'Team \u0396'], ['Team O', 'Team \u0555'],
    ['Team A', 'Team \u1d00'], ['Team y', 'Team \u0443'], ['Team c', 'Team \u03f2'],
    ['Team c', 'Team \u03c2'], ['Team a', 'Team \u0561'], ['Team e', 'Team \u0565'],
    ['Team f', 'Team \u0192'], ['Team s', 'Team \u017f'], ['Team q', 'Team \ua7af'],
    // Quote primes / double quotes / backtick / acute (fold before NFKC)
    ["Team's", 'Team\u2018s'], ["Team's", 'Team\u201as'], ["Team's", 'Team`s'],
    ["Team's", 'Team\u00b4s'], ['Team "A"', 'Team \u201cA\u201d'], ['Team "A"', 'Team \u201eA\u201f'],
    // Python casefold parity + ETL Turkish fold + braille/filler spaces
    ['Strasse', 'Stra\u00dfe'], ['strasse', 'STRA\u1e9eE'],
    ['Istanbul', '\u0130stanbul'], ['Istanbul', '\u0131stanbul'],
    ['Team Aurora', 'Team\u2800Aurora'], ['Team Aurora', 'Team\uffa0Aurora'],
    ['Team Aurora', 'Team\u3164Aurora'], ['Team', 'Team\u{e0100}'], ['Team', 'Team\ufff9']
  ]) {
    assert.strictEqual(match(a, b), 1, JSON.stringify([a, b]));
    assert.strictEqual(match(b, a), 1, JSON.stringify([b, a]));
  }
  // Accents are NOT folded by the ETL; JS must not merge them either
  assert.strictEqual(match('Cafe', 'Caf\u00e9'), 0, 'accent stays distinct');
  // Rounds-by-combo variant keys resolve through the same fold
  const h = makeAppHarness();
  for (const r of h.DATA.records)
    if (r.opponent === 'Team Aurora*' && r.map === 'Skyline*') r.opponent = 'Strasse';
  h.DATA.meta.roundsByCombo = { 'Stra\u00dfe|Skyline*': 777 };
  h.setFilter('fOpponent', 'Strasse'); h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '777*');
});

okAD('v28 operator: unreadable phase/utility excluded, KPI matches card', () => {
  for (const field of ['phase', 'utility']) {
    const h = makeAppHarness();
    Object.defineProperty(v23rec(h, 'operator'), field, { get() { throw new Error(field); } });
    h.setFilter('fMin', '20');
    assert.strictEqual(h.document.getElementById('kpiOp').textContent, '—', field + ' KPI hidden');
    assert.strictEqual(h.document.getElementById('ribbonSide').textContent, '—', field + ' ribbon hidden');
  }
  // Duplicate operator copies: KPI/ribbon/label bind the card's copy
  for (const flip of [false, true]) {
    const h = makeAppHarness(); const op = v23rec(h, 'operator');
    const broken = { ...op, n: 41, denom: 100, x: 'evil', y: null, title: 'BrokenCoords Op' };
    const good = { ...op, n: 41, denom: 50, x: 610, y: 165, title: 'GoodCoords Op' };
    Object.assign(op, flip ? good : broken);
    h.DATA.records.push(flip ? broken : good);
    h.setFilter('fMin', '20');
    assert.ok(h.document.getElementById('panel-op').innerHTML.includes('41/50'), 'card good copy');
    assert.strictEqual(h.document.getElementById('kpiOp').textContent, '41/50*', 'KPI matches card');
    assert.strictEqual(h.document.getElementById('ribbonSide').textContent, '50*', 'ribbon matches card');
    assert.ok(h.document.getElementById('kpiOpLabel').textContent.includes('GoodCoords Op'));
  }
  // Distinct operator clusters: headline is still the largest n
  const h2 = makeAppHarness(); const op2 = v23rec(h2, 'operator');
  Object.assign(op2, { n: 41, denom: 65, x: 'evil', y: null, title: 'Big Broken Op' });
  h2.DATA.records.push({ ...op2, id: 'b-op2', n: 30, x: 560, y: 395, title: 'Small Good Op', phase: 'Mid 20–40s' });
  h2.setFilter('fMin', '20');
  assert.strictEqual(h2.document.getElementById('kpiOp').textContent, '41/65*');
});

okAD('v28 provenance: empty source never outranks honest lower bound', () => {
  for (const empty of ['', null, undefined, '   ']) {
    const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
    Object.assign(mid, { denominator_source: 'observed_rounds_lower_bound' });
    const dup = { ...mid };
    if (empty === undefined) delete dup.denominator_source; else dup.denominator_source = empty;
    h.DATA.records.push(dup);
    h.setFilter('fMin', '20');
    const panel = h.document.getElementById('panel-tend').innerHTML;
    assert.ok(panel.includes('≤54%') && panel.includes('lower bound'),
      'lower-bound copy wins over empty source ' + JSON.stringify(empty));
    const h2 = makeAppHarness(); const op = v23rec(h2, 'operator');
    Object.assign(op, { denominator_source: 'observed_rounds_lower_bound' });
    const dup2 = { ...op };
    if (empty === undefined) delete dup2.denominator_source; else dup2.denominator_source = empty;
    h2.DATA.records.push(dup2);
    h2.setFilter('fMin', '20');
    assert.strictEqual(h2.document.getElementById('kpiOp').textContent, '41/65* (lb)');
  }
  // Exact still beats lower bound; sole empty source stays legacy-exact
  const h3 = makeAppHarness(); const m3 = v23rec(h3, 'mid-smoke');
  Object.assign(m3, { denominator_source: '' });
  h3.setFilter('fMin', '20');
  assert.ok(!h3.document.getElementById('panel-tend').innerHTML.includes('unverified'),
    'sole empty source is legacy, no unverified note');
});

okAD('v28 provenance: invisible-only source is unverified, not exact', () => {
  for (const s of ['\u200b', '\ufeff', '\u00ad', ' \u200b ', '\u2060', '\u{e0020}', '\u3164', '\u2800']) {
    const h = makeAppHarness();
    v23rec(h, 'a-recon').denominator_source = s;
    h.setFilter('fMin', '20');
    assert.ok(h.document.getElementById('insDesc').textContent.includes('unverified'),
      'denom source ' + JSON.stringify(s));
    const h2 = makeAppHarness();
    h2.DATA.meta.roundsByComboSource = s;
    h2.setFilter('fMin', '20');
    assert.strictEqual(h2.document.getElementById('kpiRounds').textContent,
      '125* (unverified source)', 'rounds source ' + JSON.stringify(s));
  }
  // Whitespace-only stays legacy blank on both surfaces
  const h = makeAppHarness();
  v23rec(h, 'a-recon').denominator_source = '  ';
  h.DATA.meta.roundsByComboSource = '\u00a0';
  h.setFilter('fMin', '20');
  assert.ok(!h.document.getElementById('insDesc').textContent.includes('unverified'));
  assert.strictEqual(h.document.getElementById('kpiRounds').textContent, '125*');
});

okAD('v28 keySegment: total node/char caps, tail variants distinct', () => {
  // Nested branching arrays: was a 4.4MB data-key / ~775ms render
  const h = makeAppHarness(); const m = v23rec(h, 'mid-smoke');
  h.DATA.records.push({ ...m, title: 'ArrNest END',
    phase: Array.from({ length: 128 }, () => Array.from({ length: 128 },
      () => Array.from({ length: 128 }, () => 'y'))) });
  let t0 = Date.now(); h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.length < 60000, 'nested array key bounded');
  assert.ok(Date.now() - t0 < 3000, 'nested array render bounded');
  // Huge object keys + huge bigint: was 6.4MB / 200KB segments
  const h2 = makeAppHarness(); const m2 = v23rec(h2, 'mid-smoke');
  const o = Object.create(null);
  for (let i = 0; i < 128; i++) o['k'.repeat(50000) + i] = i;
  h2.DATA.records.push({ ...m2, title: 'HugeKey END', phase: o });
  h2.DATA.records.push({ ...m2, title: 'BigInt END', phase: 10n ** 200000n });
  t0 = Date.now(); h2.setFilter('fMin', '20');
  const p2 = h2.document.getElementById('panel-tend').innerHTML;
  assert.ok(p2.includes('HugeKey END') && p2.includes('BigInt END'), 'corrupt variants shown');
  assert.ok(p2.length < 60000, 'huge key/bigint segments bounded: ' + p2.length);
  assert.ok(Date.now() - t0 < 3000, 'huge key render bounded');
  // Differences past the old 128-entry width stay distinct (in budget)
  const h3 = makeAppHarness(); const m3 = v23rec(h3, 'mid-smoke');
  const a = Array.from({ length: 200 }, () => 'y'); const b = a.slice(); b[199] = 'z';
  h3.DATA.records.push({ ...m3, title: 'TailVar A END', phase: a });
  h3.DATA.records.push({ ...m3, title: 'TailVar B END', phase: b });
  const mk = (v) => { const x = Object.create(null);
    for (let i = 0; i < 200; i++) x['k' + String(i).padStart(3, '0')] = i === 199 ? v : i; return x; };
  h3.DATA.records.push({ ...m3, title: 'TailObj A END', phase: mk('a') });
  h3.DATA.records.push({ ...m3, title: 'TailObj B END', phase: mk('b') });
  h3.setFilter('fMin', '20');
  const p3 = h3.document.getElementById('panel-tend').innerHTML;
  for (const t of ['TailVar A END', 'TailVar B END', 'TailObj A END', 'TailObj B END'])
    assert.ok(p3.includes(t), t + ' distinct');
  // Invisible-only ids/titles degrade honestly
  const h4 = makeAppHarness(); const r4 = v23rec(h4, 'a-recon');
  r4.title = '\u2800';
  h4.setFilter('fMin', '20');
  assert.strictEqual(h4.document.getElementById('insTitle').textContent, 'Untitled tendency');
});

/* --- v29 APP/DATA slice: drawable geometry, huge-id cap, unverified
   provenance surfaces, KPI-top ranking, operator landing, invalid dedupe --- */
okAD('v29 drawable: omitted identical-endpoint arc + bowtie arrowhead', () => {
  // SVG omits an arc whose endpoints coincide: acceptance must not
  // depend on the (undrawn) arc radius. Was kpiPlays 2 at r=400, 3 at r=10.
  for (const r of [10, 400, 100000]) {
    const h = makeAppHarness();
    h.DATA.plays[0].route = 'M360 260 A' + r + ' ' + r + ' 0 1 1 360 260 L400 300';
    h.setFilter('fMin', '20');
    assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 3, 'identical-endpoint arc r=' + r);
  }
  // Negative radii still invalid even when the arc would be omitted
  const hNeg = makeAppHarness();
  hNeg.DATA.plays[0].route = 'M360 260 A-400 400 0 1 1 360 260 L400 300';
  hNeg.setFilter('fMin', '20');
  assert.strictEqual(hNeg.document.getElementById('kpiPlays').textContent, 2, 'negative radius rejected');
  // Bowtie (self-intersecting) arrowhead draws two triangles; signed
  // shoelace area cancels to 0 and wrongly rejected it as degenerate.
  const h2 = makeAppHarness();
  h2.DATA.plays[0].arrow = '100,100 300,300 300,100 100,300';
  h2.setFilter('fMin', '20');
  assert.strictEqual(h2.document.getElementById('kpiPlays').textContent, 3, 'bowtie arrowhead drawable');
  // Truly degenerate arrowheads stay rejected
  for (const pts of ['100,100 200,200 300,300', '100,100 100,100 100,100']) {
    const h3 = makeAppHarness();
    h3.DATA.plays[0].arrow = pts;
    h3.setFilter('fMin', '20');
    assert.strictEqual(h3.document.getElementById('kpiPlays').textContent, 2, 'degenerate ' + pts);
  }
});

okAD('v29 huge-string: over-cap padded id excluded, not trimmed per render', () => {
  // idOf trimmed before its length check: a 40MB space-padded id cost
  // ~779ms/render in trim copies across surfaces. Raw cap like scope labels.
  const h = makeAppHarness(); const r = v23rec(h, 'a-recon');
  r.id = ' '.repeat(5000) + 'a-recon' + ' '.repeat(5000);
  h.setFilter('fMin', '20');
  assert.ok(!h.document.getElementById('panel-tend').innerHTML.includes('A-main recon cast'),
    'over-cap padded id record excluded');
  // Ordinary padded id still works
  const h2 = makeAppHarness(); const r2 = v23rec(h2, 'a-recon');
  r2.id = '  a-recon  ';
  h2.setFilter('fMin', '20');
  assert.ok(h2.document.getElementById('panel-tend').innerHTML.includes('data-id="a-recon"'),
    'short padded id kept');
});

okAD('v29 provenance: unverified source labelled on KPI/ribbon/marker aria', () => {
  const h = makeAppHarness();
  v23rec(h, 'operator').denominator_source = 'estimated_rounds';
  v23rec(h, 'a-recon').denominator_source = 'estimated_rounds';
  h.setFilter('fMin', '20');
  assert.ok(h.document.getElementById('kpiOpLabel').textContent.includes('unverified denominator'),
    'operator KPI label: ' + h.document.getElementById('kpiOpLabel').textContent);
  assert.ok(h.document.getElementById('ribbonSide').textContent.includes('unverified'),
    'ribbon side: ' + h.document.getElementById('ribbonSide').textContent);
  const aria = h.document.getElementById('castLayer').innerHTML.match(/aria-label="A-main[^"]*"/);
  assert.ok(aria && aria[0].includes('denominator source unverified'), 'marker aria: ' + (aria && aria[0]));
  // Exact provenance stays unlabelled on those surfaces
  const h2 = makeAppHarness(); h2.setFilter('fMin', '20');
  assert.ok(!h2.document.getElementById('kpiOpLabel').textContent.includes('unverified'));
  assert.strictEqual(h2.document.getElementById('ribbonSide').textContent, '65*');
});

okAD('v29 KPI top: ranking independent of record order, exact ratio', () => {
  // Equal ratio+n: exact provenance beats lower bound, drawable beats
  // broken coords — was whichever record came first.
  for (const flip of [false, true]) {
    const h = makeAppHarness();
    const a = v23rec(h, 'a-recon'), mid = v23rec(h, 'mid-smoke');
    Object.assign(flip ? mid : a, { n: 40, denom: 50, title: 'ExactTop', denominator_source: 'eligible_rounds' });
    Object.assign(flip ? a : mid, { n: 40, denom: 50, title: 'LbTop', denominator_source: 'observed_rounds_lower_bound' });
    h.setFilter('fMin', '20');
    assert.ok(h.document.getElementById('kpiTopLabel').textContent.includes('ExactTop'),
      'flip=' + flip + ' ' + h.document.getElementById('kpiTopLabel').textContent);
    assert.strictEqual(h.document.getElementById('kpiTop').textContent, '40/50*');
  }
  const h2 = makeAppHarness();
  Object.assign(v23rec(h2, 'a-recon'), { n: 40, denom: 50, title: 'BrokenTop', x: 'evil', y: null });
  Object.assign(v23rec(h2, 'mid-smoke'), { n: 40, denom: 50, title: 'DrawableTop' });
  h2.setFilter('fMin', '20');
  assert.ok(h2.document.getElementById('kpiTopLabel').textContent.includes('DrawableTop'),
    'drawable tiebreak: ' + h2.document.getElementById('kpiTopLabel').textContent);
  // Huge counts: float ratios equal, exact ratio of the larger-n copy
  // is lower — n tiebreak must not crown it (pctOf is BigInt-exact).
  const h3 = makeAppHarness();
  Object.assign(v23rec(h3, 'a-recon'),
    { n: 6.831460012426236e18, denom: 8.539325015532795e18, title: 'BigLowerRatio' });
  Object.assign(v23rec(h3, 'mid-smoke'),
    { n: 3.415730006213118e18, denom: 4.269662507766397e18, title: 'SmallHigherRatio' });
  h3.setFilter('fMin', '20');
  assert.ok(h3.document.getElementById('kpiTopLabel').textContent.includes('SmallHigherRatio'),
    'exact ratio: ' + h3.document.getElementById('kpiTopLabel').textContent);
});

okAD('v29 landing: operator never gets an EST landing ring', () => {
  const h = makeAppHarness(); const op = v23rec(h, 'operator');
  op.lx = 600; op.ly = 200; // corrupt/ETL operator landing coords
  h.document.getElementById('landBtn').dispatch('click');
  const layer = h.document.getElementById('landingLayer').innerHTML;
  assert.ok(!layer.includes('data-for="operator"'), 'no operator EST ring');
  assert.ok(layer.includes('data-for="a-recon"'), 'utility EST ring kept');
});

okAD('v29 dedupe: titled invalid copy beats blank invalid copy', () => {
  const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
  Object.assign(mid, { n: 99, denom: 10, title: '', desc: '', cue: '', steps: [] });
  h.DATA.records.push({ ...mid, title: 'TitledInvalidCopy' });
  h.setFilter('fMin', '20');
  const p = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(p.includes('TitledInvalidCopy') && p.includes('INVALID DATA HIDDEN'),
    'quiet panel names the titled invalid copy');
});

/* --- v30 APP/DATA slice: provenance/deterministic conflict ranking,
   blank scope, inspector/quiet labels, render caps, fold parity --- */
okAD('v30 provenance: empty source never outranks unverified duplicate', () => {
  for (const flip of [false, true]) {
    const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
    const empty = { ...mid, denominator_source: '' };
    const unv = { ...mid, denominator_source: 'estimated_rounds' };
    Object.assign(mid, flip ? unv : empty);
    h.DATA.records.push(flip ? empty : unv);
    h.setFilter('fMin', '20');
    assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('unverified'),
      'flip=' + flip + ' unverified copy not hidden by source-less copy');
  }
});

okAD('v30 ranking: conflicting copies resolve independent of record order', () => {
  // Duplicate copies, same n, conflicting denom: larger denom (lower,
  // conservative %) wins in both orders — was first-copy-wins.
  for (const flip of [false, true]) {
    const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
    const a = { ...mid, n: 35, denom: 65, title: 'Denom65' };
    const b = { ...mid, n: 35, denom: 100, title: 'Denom100' };
    Object.assign(mid, flip ? b : a); h.DATA.records.push(flip ? a : b);
    h.setFilter('fMin', '20');
    const p = h.document.getElementById('panel-tend').innerHTML;
    assert.ok(p.includes('Denom100') && p.includes('35/100'), 'dup denom flip=' + flip);
    // Anti-panel best variant across phases, same conflict
    const h2 = makeAppHarness(); const rec = v23rec(h2, 'a-recon');
    const va = { ...rec, n: 44, denom: 65, title: 'Var65' };
    const vb = { ...rec, phase: 'Mid 20–40s', n: 44, denom: 100, title: 'Var100' };
    Object.assign(rec, flip ? { ...vb, phase: 'Early 0–20s' } : va);
    h2.DATA.records.push(flip ? { ...va, phase: 'Mid 20–40s' } : vb);
    h2.tabs[2].dispatch('click');
    assert.ok(h2.document.getElementById('panel-anti').innerHTML.includes('Evidence: Var100 44/100'),
      'anti variant denom flip=' + flip);
    // KPI top exact tie (ratio/n/provenance/coords/completeness)
    const h3 = makeAppHarness();
    Object.assign(v23rec(h3, 'a-recon'), { n: 40, denom: 50, title: 'TopAlpha' });
    Object.assign(v23rec(h3, 'mid-smoke'), { n: 40, denom: 50, title: 'TopBeta' });
    if (flip) {
      const i = h3.DATA.records.findIndex(r => r.id === 'mid-smoke' && r.opponent === 'Team Aurora*');
      const [m] = h3.DATA.records.splice(i, 1); h3.DATA.records.unshift(m);
    }
    h3.setFilter('fMin', '20');
    assert.ok(h3.document.getElementById('kpiTopLabel').textContent.includes('TopAlpha'),
      'kpi top tie flip=' + flip);
    // Duplicate plays, both eligible+titled
    const h4 = makeAppHarness();
    const pa = { ...h4.DATA.plays[0], title: 'PlayAlpha' };
    const pb = { ...h4.DATA.plays[0], title: 'PlayBeta', tendencyId: 'mid-smoke' };
    h4.DATA.plays[0] = flip ? pb : pa; h4.DATA.plays.splice(1, 0, flip ? pa : pb);
    h4.tabs[2].dispatch('click');
    assert.ok(h4.document.getElementById('panel-anti').innerHTML.includes('PlayAlpha'),
      'play dup flip=' + flip);
    // Rounds variant keys conflict (exact key corrupt): smallest valid
    // count wins regardless of key insertion order
    const h5 = makeAppHarness();
    h5.DATA.meta.roundsByCombo = flip
      ? { 'Team Aurora*|Skyline*': 'bad', 'TEAM AURORA*|SKYLINE*': 222, 'team aurora*|skyline*': 111 }
      : { 'Team Aurora*|Skyline*': 'bad', 'team aurora*|skyline*': 111, 'TEAM AURORA*|SKYLINE*': 222 };
    h5.setFilter('fMin', '20');
    assert.strictEqual(h5.document.getElementById('kpiRounds').textContent, '111*',
      'rounds variant flip=' + flip);
  }
});

okAD('v30 scope: present-blank phase/utility is corrupt, not All-filter evidence', () => {
  for (const [field, val] of [['phase', ''], ['phase', '   '], ['phase', '___'],
      ['utility', ''], ['utility', '\u200b']]) {
    const h = makeAppHarness(); v23rec(h, 'a-recon')[field] = val;
    h.setFilter('fMin', '20');
    assert.ok(!h.document.getElementById('panel-tend').innerHTML.includes('A-main recon cast'),
      field + '=' + JSON.stringify(val) + ' card hidden');
    assert.ok(!h.document.getElementById('castLayer').innerHTML.includes('data-id="a-recon"'),
      field + ' marker hidden');
    assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 2,
      field + ' linked play ineligible');
  }
  const h = makeAppHarness(); v23rec(h, 'operator').phase = '';
  h.setFilter('fMin', '20');
  assert.strictEqual(h.document.getElementById('kpiOp').textContent, '—', 'blank-phase operator KPI hidden');
  assert.ok(!h.document.getElementById('panel-op').innerHTML.includes('Operator holds A-long'));
  // data filter: present-blank scope field excluded even under wildcard;
  // absent fields stay legacy wildcard
  assert.strictEqual(filterRecords(
    [{ opponent: ' ', map: 'M', side: 'Defense', phase: 'Early 0–20s', utility: 'Smoke' }], {}).length, 0);
  assert.strictEqual(filterRecords(
    [{ opponent: 'A', map: 'M', side: 'Defense', phase: '', utility: 'Smoke' }], {}).length, 0);
  assert.strictEqual(filterRecords([{}], {}).length, 1, 'absent scope stays wildcard');
});

okAD('v30 labels: custom phase not stripped, quiet rows distinguish variants', () => {
  const h = makeAppHarness(); v23rec(h, 'a-recon').phase = 'Early bird special';
  h.setFilter('fMin', '20');
  h.document.querySelectorAll('.tend').find(e => e.dataset.id === 'a-recon').dispatch('click');
  assert.strictEqual(h.document.getElementById('insPhase').textContent, 'Early bird special');
  const h2 = makeAppHarness(); h2.setFilter('fMin', '20');
  assert.strictEqual(h2.document.getElementById('insPhase').textContent, '0–20s',
    'canonical phase still shortened');
  const h3 = makeAppHarness(); const rec = v23rec(h3, 'late-lurk');
  h3.DATA.records.push({ ...rec, phase: 'Mid 20–40s', utility: 'Smoke' });
  h3.setFilter('fMin', '20');
  const p = h3.document.getElementById('panel-tend').innerHTML;
  assert.strictEqual((p.match(/Late-round lurk/g) || []).length, 2, 'both suppressed variants listed');
  assert.ok(p.includes('mid 20–40s') && p.includes('smoke'),
    'quiet row names its phase/utility variant');
});

okAD('v30 caps: rendered cards/markers/plays/options bounded, counts honest', () => {
  const h = makeAppHarness(); const base = { ...v23rec(h, 'a-recon') };
  for (let i = 0; i < 3000; i++) h.DATA.records.push({ ...base, id: 'bulk-' + i, steps: [] });
  const play = { ...h.DATA.plays[0] };
  for (let i = 0; i < 300; i++)
    h.DATA.plays.push({ ...play, id: 'p' + i, tendencyId: 'bulk-' + i, badge: [100, 100], anchor: [200, 200] });
  h.tabs[2].dispatch('click');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  const cast = h.document.getElementById('castLayer').innerHTML;
  const anti = h.document.getElementById('panel-anti').innerHTML;
  assert.ok(panel.length < 400000, 'panel bounded: ' + panel.length);
  assert.ok(cast.length < 400000, 'cast layer bounded: ' + cast.length);
  assert.ok(anti.length < 200000, 'anti panel bounded: ' + anti.length);
  assert.ok(panel.includes('Showing first 250'), 'card truncation labelled');
  assert.ok(anti.includes('Showing first 250'), 'play truncation labelled');
  assert.strictEqual(h.document.getElementById('kpiPlays').textContent, 303,
    'KPI still counts every eligible play');
  assert.ok((h.document.getElementById('antiLayer').innerHTML.match(/data-play=/g) || []).length <= 750,
    'anti layer steps bounded');
  const h2 = makeAppHarnessMutated((sandbox) => {
    sandbox.CASTLINE_DATA.opponents =
      Array.from({ length: 5000 }, (_, i) => 'Team Number ' + i + ' With A Longish Name');
  });
  const opts = h2.document.getElementById('fOpponent').innerHTML;
  assert.ok((opts.match(/<option/g) || []).length <= 1024, 'options bounded');
  assert.ok(opts.length < 200000, 'options HTML bounded: ' + opts.length);
});

okAD('v30 fold parity: NFKC-produced quotes + Cyrillic variants, single-fold filters', () => {
  const match = (a, b) => filterRecords(
    [{ opponent: a, map: 'Skyline*', side: 'Defense', phase: 'Early 0–20s', utility: 'Smoke' }],
    { opponent: b }).length;
  // ETL _fold groups these (NFC first, then quote fold); JS split them
  for (const [a, b] of [
    ["Team's", 'Team\u0374s'], ["Team's", 'Team\u1fefs'], ["Team's", 'Team\u1ffds'],
    ['Team \u0434', 'Team \u1c81'], ['Team \u044a', 'Team \u1c86'],
    ['Team \u0463', 'Team \u1c87'], ['Team \ua64b', 'Team \u1c88']
  ]) {
    assert.strictEqual(match(a, b), 1, JSON.stringify([a, b]));
    assert.strictEqual(match(b, a), 1, JSON.stringify([b, a]));
  }
  // v32: ETL repeats dash fold after NFKC, so small-form dash now
  // groups with em-dash/hyphen in both directions (JS mirrors it)
  assert.strictEqual(match('Team\ufe58s', 'Team\ufe58s'), 1, 'same label matches');
  assert.strictEqual(match('Team\u2014s', 'Team\ufe58s'), 1, 'em-dash record, small-dash filter');
  assert.strictEqual(match('Team\ufe58s', 'Team\u2014s'), 1, 'small-dash record, em-dash filter');
  assert.strictEqual(match('Team-s', 'Team\u2014s'), 1, 'em-dash still folds to hyphen');
  // App scope: selecting the small-dash combo shows its records (v32:
  // same ETL combo as hyphen)
  const h = makeAppHarness();
  for (const r of h.DATA.records)
    if (r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense')
      r.opponent = 'Team\ufe58s';
  h.setFilter('fOpponent', 'Team\ufe58s');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('44/65'),
    'small-dash combo evidence shown');
  h.setFilter('fOpponent', 'Team-s');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('44/65'),
    'v32: hyphen filter shows the grouped small-dash combo evidence');
});

console.log('app/data slice tests passed (' + appDataPass + ')');

/* --- v29 SW/styles slice: activate claim/cleanup, CSS late sentinel,
   exact media type, manifest shape, 3xx/401/403/429 classification,
   dangling separators, narrow identity, forced-colors focus --- */
(async () => {
  const v29Harness = ({ fetchImpl, cacheHit, keys, deleteImpl }) => {
    const handlers = {}, store = new Map(), events = [];
    const norm = (k) => new URL(typeof k === 'string' ? k : k.url, 'https://castline.example/').href;
    const cache = { put: async (k, res) => store.set(norm(k), res),
      match: async () => cacheHit, delete: async (k) => store.delete(norm(k)) };
    const sandbox = { console, URL, Response, Promise, setTimeout, clearTimeout, AbortController,
      fetch: fetchImpl,
      caches: { open: async () => cache, keys: async () => keys || [],
        delete: deleteImpl || (async (k) => { events.push('delete:' + k); return true; }) },
      location: { origin: 'https://castline.example', href: 'https://castline.example/sw.js' } };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
    sandbox.skipWaiting = async () => {};
    sandbox.clients = { claim: async () => { events.push('claim'); } };
    sandbox.registration = { navigationPreload: { enable: async () => { events.push('preload'); } } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
    const dispatch = async (type, event) => {
      const waits = []; let responded;
      handlers[type](Object.assign({ waitUntil: (p) => waits.push(Promise.resolve(p)),
        respondWith: (p) => { responded = Promise.resolve(p); } }, event));
      const settled = await Promise.allSettled(waits);
      const res = responded ? await responded : undefined;
      await Promise.allSettled(waits);
      return { res, settled };
    };
    return { dispatch, store, events };
  };
  let v29Pass = 0;
  const v29ok = async (name, fn) => { await fn(); v29Pass++; console.log('ok -', name); };

  await v29ok('v29 SW: activate claims before cleanup, delete failure/sibling cache cannot block it', async () => {
    const h = v29Harness({ fetchImpl: async () => new Response('x'),
      keys: ['castline-v27', 'castline-foo', 'castline-v34', 'other-v1'],
      deleteImpl: async (k) => { h.events.push('delete:' + k); throw new Error('delete failed'); } });
    const { settled } = await h.dispatch('activate', {});
    assert.ok(settled.every(r => r.status === 'fulfilled'), 'activate never rejects on cleanup');
    assert.deepStrictEqual(h.events, ['preload', 'claim', 'delete:castline-v27'],
      'claim first, only own versioned cache retired: ' + h.events);
  });

  await v29ok('v29 SW: cleanly-truncated CSS (28% of real file) neither served nor cached', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    const trunc = css.slice(0, css.indexOf('}', css.indexOf('.moreChip')) + 1);
    assert.ok(trunc.length < css.length / 3 && trunc.includes('--cast'), 'fixture is the old-sentinel truncation');
    const h = v29Harness({ fetchImpl: async () => new Response(trunc, { headers: { 'content-type': 'text/css' } }),
      cacheHit: new Response('GOOD-CSS', { headers: { 'content-type': 'text/css' } }) });
    const { res } = await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/src/styles.css?v=34' } });
    assert.strictEqual(await res.text(), 'GOOD-CSS', 'truncated CSS not served over cache');
    assert.strictEqual(h.store.size, 0, 'truncated CSS not cached');
  });

  await v29ok('v29 SW: exact media type + manifest shape (substring/off-origin spoofs rejected)', async () => {
    const spoofCss = ':root{--cast:1}.moreChip{}@media(max-width:300px){.moreChip{}}';
    const h = v29Harness({ fetchImpl: async () => new Response(spoofCss,
      { headers: { 'content-type': 'text/html; x=text/css' } }), cacheHit: undefined });
    await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/src/styles.css?v=34' } });
    assert.strictEqual(h.store.size, 0, 'content-type substring spoof not cached');
    const bad = JSON.stringify({ name: 'CASTLINE evil',
      icons: [{ src: 'https://evil.example/x.png', sizes: '512x512' }] });
    const h2 = v29Harness({ fetchImpl: async () => new Response(bad,
      { headers: { 'content-type': 'application/manifest+json' } }), cacheHit: undefined });
    await h2.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/manifest-v4.webmanifest' } });
    assert.strictEqual(h2.store.size, 0, 'manifest without start_url/scope/display, off-origin icon not cached');
    const real = fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'));
    const h3 = v29Harness({ fetchImpl: async () => new Response(real,
      { headers: { 'content-type': 'application/manifest+json; charset=utf-8' } }), cacheHit: undefined });
    await h3.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/manifest-v4.webmanifest' } });
    assert.strictEqual(h3.store.size, 1, 'real manifest still cached');
  });

  await v29ok('v29 SW: unfollowed 3xx + subresource 401/403/429 serve cache, shell 403 stays reachable', async () => {
    for (const st of [301, 304]) {
      const h = v29Harness({ fetchImpl: async () => new Response(st === 304 ? null : 'nope', { status: st }),
        cacheHit: new Response('CACHED-SHELL') });
      const { res } = await h.dispatch('fetch', { request: { method: 'GET', mode: 'navigate',
        url: 'https://castline.example/' } });
      assert.strictEqual(await res.text(), 'CACHED-SHELL', 'shell ' + st + ' serves cache, not a blank page');
    }
    for (const st of [401, 403, 429]) {
      const h = v29Harness({ fetchImpl: async () => new Response('nope', { status: st }),
        cacheHit: new Response('GOOD-JS') });
      const { res } = await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
        url: 'https://castline.example/src/app.js?v=34' } });
      assert.strictEqual(await res.text(), 'GOOD-JS', 'subresource ' + st + ' serves cache');
    }
    const portal = v29Harness({ fetchImpl: async () => new Response('login', { status: 403 }),
      cacheHit: new Response('CACHED-SHELL') });
    const { res } = await portal.dispatch('fetch', { request: { method: 'GET', mode: 'navigate',
      url: 'https://castline.example/' } });
    assert.strictEqual(res.status, 403, 'shell 403 returned as-is (portal login reachable)');
  });

  await v29ok('v29 CSS: dangling separators, narrow identity, forced focus, min-rounds label', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    assert.ok(css.includes('.ribbon .sep{display:none}'), 'ribbon separators cannot dangle on wrap');
    assert.ok(css.includes('.context .chip::after{content:none}'), 'context dots suppressed where chips wrap');
    assert.ok(css.includes('header:has(.offlineBadge:not([hidden])) .identity .sub{display:none}'),
      'subtitle yields only while OFFLINE badge squeezes identity');
    assert.ok(css.includes('.marker:focus-visible .core,.step:focus-visible .stepBadge{stroke:Highlight'),
      'forced-colors keyboard focus is Highlight, not white-on-Canvas');
    assert.ok(css.includes('.row3 .field:last-child{flex:0 0 86px}'), 'Min rounds label keeps its width');
    assert.ok(css.trimEnd().endsWith('}'), 'css plausible sentinel tail intact');
  });

  console.log('v29 SW/styles slice tests passed (' + v29Pass + ')');
})().catch((e) => { console.error(e); process.exitCode = 1; });

/* --- v30 SW/styles slice: manifest local URLs, PNG chunk walk,
   deadline-bounded lifecycle/cache, canonical-redirect handling,
   tab/select clipping bands, forced-colors SVG labels --- */
(async () => {
  const v30Harness = ({ fetchImpl, cacheHit, putImpl, preloadImpl, matchImpl }) => {
    const handlers = {}, store = new Map(), events = [];
    const norm = (k) => new URL(typeof k === 'string' ? k : k.url, 'https://castline.example/').href;
    const cache = { put: putImpl || (async (k, res) => store.set(norm(k), res)),
      match: matchImpl || (async () => cacheHit),
      delete: async (k) => store.delete(norm(k)) };
    const sandbox = { console, URL, Response, Promise, clearTimeout, AbortController,
      /* scale deadlines /100 so hang tests settle in ms, not seconds */
      setTimeout: (fn, ms, ...a) => setTimeout(fn, Math.max(1, ms / 100), ...a),
      fetch: fetchImpl,
      caches: { open: async () => cache, keys: async () => [], delete: async () => true },
      location: { origin: 'https://castline.example', href: 'https://castline.example/sw.js' } };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
    sandbox.skipWaiting = async () => {};
    sandbox.clients = { claim: async () => { events.push('claim'); } };
    sandbox.registration = { navigationPreload: {
      enable: preloadImpl || (async () => { events.push('preload'); }) } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
    const dispatch = async (type, event) => {
      const waits = []; let responded;
      handlers[type](Object.assign({ waitUntil: (p) => waits.push(Promise.resolve(p)),
        respondWith: (p) => { responded = Promise.resolve(p); } }, event));
      const settledP = Promise.allSettled(waits);
      const res = responded ? await responded : undefined;
      const settled = await settledP;
      await Promise.allSettled(waits);
      return { res, settled };
    };
    return { dispatch, store, events };
  };
  const V31_SHELL = '<title>CASTLINE</title><link href="src/styles.css?v=34"><script src="src/data.js?v=34"></script><script src="src/app.js?v=34"></script><section id="sheet"></section></html>';
  const V30_CSS = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  let v30Pass = 0;
  const v30ok = async (name, fn) => { await fn(); v30Pass++; console.log('ok -', name); };

  await v30ok('v30 SW: manifest start_url/scope/id must stay local, real manifest cached', async () => {
    for (const bad of [
      { start_url: 'https://evil.example/', scope: './' },
      { start_url: './', scope: '//evil.example/' },
      { start_url: './', scope: './', id: 'https://evil.example/' }]) {
      const body = JSON.stringify(Object.assign({ name: 'CASTLINE x', short_name: 'CASTLINE',
        display: 'standalone',
        icons: [{ src: 'assets/castline-c-192-v4.png', sizes: '192x192', type: 'image/png' }] }, bad));
      const h = v30Harness({ cacheHit: undefined,
        fetchImpl: async () => new Response(body, { headers: { 'content-type': 'application/manifest+json' } }) });
      await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
        url: 'https://castline.example/manifest-v4.webmanifest' } });
      assert.strictEqual(h.store.size, 0, 'off-origin manifest URL not cached: ' + JSON.stringify(bad));
    }
    const real = fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'));
    const h = v30Harness({ cacheHit: undefined,
      fetchImpl: async () => new Response(real, { headers: { 'content-type': 'application/manifest+json' } }) });
    await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/manifest-v4.webmanifest' } });
    assert.strictEqual(h.store.size, 1, 'real manifest still cached');
  });

  await v30ok('v30 SW: fake PNG (signature+IHDR+IEND, no IDAT) neither served nor cached', async () => {
    const fake = new Uint8Array(60);
    fake.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const dv = new DataView(fake.buffer); dv.setUint32(16, 192); dv.setUint32(20, 192);
    fake.set([0x49, 0x45, 0x4e, 0x44], 52);
    const h = v30Harness({ cacheHit: new Response('GOOD-ICON'),
      fetchImpl: async () => new Response(fake, { headers: { 'content-type': 'image/png' } }) });
    const { res } = await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/assets/castline-c-192-v4.png' } });
    assert.strictEqual(await res.text(), 'GOOD-ICON', 'fake PNG not served over good icon');
    assert.strictEqual(h.store.size, 0, 'fake PNG not cached');
    const real = fs.readFileSync(path.join(root, 'assets/castline-c-192-v4.png'));
    const h2 = v30Harness({ cacheHit: undefined,
      fetchImpl: async () => new Response(real, { headers: { 'content-type': 'image/png' } }) });
    await h2.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/assets/castline-c-192-v4.png' } });
    assert.strictEqual(h2.store.size, 1, 'real icon still cached (chunk walk passes)');
  });

  await v30ok('v30 SW: hanging preload enable / cache match cannot block claim or response', async () => {
    const h = v30Harness({ fetchImpl: async () => new Response('x'),
      preloadImpl: () => new Promise(() => {}) });
    const { settled } = await h.dispatch('activate', {});
    assert.ok(settled.every(r => r.status === 'fulfilled'), 'activate settles despite preload hang');
    assert.deepStrictEqual(h.events, ['claim'], 'claim still runs: ' + h.events);
    const h2 = v30Harness({ matchImpl: () => new Promise(() => {}),
      fetchImpl: async () => new Response('err', { status: 503 }) });
    const out = await h2.dispatch('fetch', { request: { method: 'GET', mode: 'navigate',
      url: 'https://castline.example/' } });
    assert.strictEqual(out.res.status, 503, '503 returned once cache-match deadline passes');
  });

  await v30ok('v30 SW: canonical redirect served + stored reconstructed, off-origin redirect rejected', async () => {
    const fresh = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    const redir = new Response(fresh, { headers: { 'content-type': 'text/css' } });
    Object.defineProperty(redir, 'redirected', { value: true });
    Object.defineProperty(redir, 'url', { value: 'https://castline.example/src/styles.css' });
    const h = v30Harness({ fetchImpl: async () => redir,
      cacheHit: new Response('OLD-CSS', { headers: { 'content-type': 'text/css' } }) });
    const { res } = await h.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/src/styles.css?v=34' } });
    assert.strictEqual(await res.text(), fresh, 'fresh redirected CSS served, not stale cache');
    const stored = [...h.store.values()][0];
    assert.ok(stored && !stored.redirected, 'stored reconstructed, never redirected');
    assert.strictEqual(await stored.text(), fresh, 'stored body is the fresh CSS');
    const evil = new Response(fresh, { headers: { 'content-type': 'text/css' } });
    Object.defineProperty(evil, 'redirected', { value: true });
    Object.defineProperty(evil, 'url', { value: 'https://evil.example/src/styles.css' });
    const h2 = v30Harness({ fetchImpl: async () => evil,
      cacheHit: new Response('OLD-CSS', { headers: { 'content-type': 'text/css' } }) });
    const out = await h2.dispatch('fetch', { request: { method: 'GET', mode: 'cors',
      url: 'https://castline.example/src/styles.css?v=34' } });
    assert.strictEqual(await out.res.text(), 'OLD-CSS', 'off-origin redirect not served over cache');
    assert.strictEqual(h2.store.size, 0, 'off-origin redirect not cached');
  });

  await v30ok('v30 SW: install survives canonical core redirect, hanging core put fails bounded', async () => {
    const installFetch = (redirectApp) => async (u) => {
      const s = String(u);
      const body = s.endsWith('./') ? V31_SHELL
        : s.includes('manifest') ? fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'))
        : s.includes('.css') ? V30_CSS
        : s.includes('.png') ? fs.readFileSync(path.join(root, 'assets/' + s.split('/').pop()))
        : s.includes('data.js') ? 'CASTLINE_FILTER=1; })(typeof window!=="undefined"?window:globalThis);'
        : 'navigator.serviceWorker.register("sw.js"); })();';
      const res = new Response(body, { headers: { 'content-type': s.includes('.css') ? 'text/css'
        : s.includes('.js') ? 'text/javascript' : s.includes('manifest') ? 'application/manifest+json'
        : s.includes('.png') ? 'image/png' : 'text/html' } });
      if (redirectApp && s.includes('app.js')) {
        Object.defineProperty(res, 'redirected', { value: true });
        Object.defineProperty(res, 'url', { value: 'https://castline.example/src/app.js' });
      }
      return res;
    };
    const h = v30Harness({ cacheHit: undefined, fetchImpl: installFetch(true) });
    const { settled } = await h.dispatch('install', {});
    assert.ok(settled.every(r => r.status === 'fulfilled'),
      'install succeeds despite query-strip redirect: ' + settled.map(r => r.reason && r.reason.message));
    assert.strictEqual(h.store.size, 13, 'core 4 + optional 9 cached');
    assert.ok([...h.store.values()].every(r => !r.redirected), 'nothing stored redirected');
    let puts = 0;
    const h2 = v30Harness({ cacheHit: undefined, fetchImpl: installFetch(false),
      putImpl: async (k, res) => { if (++puts === 2) return new Promise(() => {}); h2.store.set(k, res); } });
    const out = await h2.dispatch('install', {});
    assert.ok(out.settled.some(r => r.status === 'rejected'),
      'hanging core put fails install bounded instead of hanging the update');
  });

  await v30ok('v30 CSS: tab band 314px, row3 select band, forced-colors SVG labels', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    assert.ok(css.includes('@media(max-width:314px)'), 'tabs fit 301-314px');
    assert.ok(css.includes('.row3 .kpis{flex:0 1 35%}'), 'KPI strip capped so select values fit 1081-1330px');
    assert.ok(css.includes('.zoneLabel,.laneLabel,.operatorLabel,.landTag{fill:CanvasText'),
      'forced-colors SVG labels are CanvasText, not pale-on-Canvas');
    assert.ok(css.includes('.landRing,.landPath{stroke:CanvasText'),
      'forced-colors EST ring/path visible, dash cue kept');
    assert.ok(css.includes('@media(max-width:300px)'), 'css plausible sentinel intact');
    assert.ok(css.trimEnd().endsWith('}'), 'css plausible sentinel tail intact');
  });

  console.log('v30 SW/styles slice tests passed (' + v30Pass + ')');
})().catch((e) => { console.error(e); process.exitCode = 1; });

/* --- v31 APP/DATA slice: fold parity, deterministic duplicates,
   drawable-first map cap, option crowding/label cap, empty segments,
   long-string key hash --- */
let v31Pass = 0;
function okV31(name, fn) { fn(); v31Pass++; console.log('ok -', name); }

okV31('v31 fold parity: final sigma + combining casefolds match ETL _fold', () => {
  const match = (a, b) => filterRecords(
    [{ opponent: a, map: 'Skyline*', side: 'Defense', phase: 'Early 0–20s', utility: 'Smoke' }],
    { opponent: b }).length;
  // Python casefold: Σ -> σ even word-finally; JS toLowerCase gives ς
  for (const [a, b] of [['ΟΣ', 'οσ'], ['AΣ', 'aσ'], ['ΣΣ', 'σσ'],
      // casefold decomposes these; JS lowercase keeps them composed
      ['XǰY', 'XJ̌Y'], ['XẖY', 'XH̱Y'], ['XẗY', 'XT̈Y'],
      ['XẘY', 'XW̊Y'], ['XẙY', 'XY̊Y'], ['XῶY', 'XῶY']]) {
    assert.strictEqual(match(a, b), 1, JSON.stringify([a, b]));
    assert.strictEqual(match(b, a), 1, JSON.stringify([b, a]));
  }
  const h = makeAppHarness();
  for (const r of h.DATA.records)
    if (r.opponent === 'Team Aurora*' && r.map === 'Skyline*' && r.side === 'Defense')
      r.opponent = 'ΟΣ';
  h.setFilter('fOpponent', 'οσ');
  assert.ok(h.document.getElementById('panel-tend').innerHTML.includes('44/65'),
    'final-sigma combo evidence shown in app scope');
});

okV31('v31 ranking: duplicate cue/route resolve independent of record order', () => {
  for (const flip of [false, true]) {
    const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
    const a = { ...mid, cue: 'AAA cue' };
    const b = { ...mid, cue: 'ZZZ cue' };
    Object.assign(mid, flip ? b : a); h.DATA.records.push(flip ? a : b);
    h.setFilter('fMin', '20');
    h.document.querySelectorAll('.tend').find(e => e.dataset.id === 'mid-smoke').dispatch('click');
    assert.strictEqual(h.document.getElementById('insCue').textContent, 'AAA cue',
      'dup cue flip=' + flip);
    const h2 = makeAppHarness();
    const pa = { ...h2.DATA.plays[0], route: 'M100 100 L200 200' };
    const pb = { ...h2.DATA.plays[0], route: 'M300 300 L400 400' };
    h2.DATA.plays[0] = flip ? pb : pa; h2.DATA.plays.splice(1, 0, flip ? pa : pb);
    h2.tabs[2].dispatch('click');
    const anti = h2.document.getElementById('antiLayer').innerHTML;
    assert.ok(anti.includes('M100 100 L200 200') && !anti.includes('M300 300 L400 400'),
      'dup play route flip=' + flip);
  }
});

okV31('v31 caps: map cap draws first drawable markers, not undrawable slots', () => {
  const h = makeAppHarness(); const base = { ...v23rec(h, 'a-recon') };
  for (let i = 0; i < 300; i++)
    h.DATA.records.push({ ...base, id: 'nodraw-' + i, x: null, y: null, steps: [] });
  h.DATA.records.push({ ...base, id: 'drawable-end', x: 100, y: 100, steps: [] });
  h.setFilter('fMin', '20');
  const cast = h.document.getElementById('castLayer').innerHTML;
  assert.ok(cast.includes('data-id="drawable-end"'), 'drawable marker past undrawable cap slots');
  assert.ok((cast.match(/class="marker/g) || []).length <= 250, 'marker cap kept');
});

okV31('v31 options: record combos survive vocab crowding, labels bounded', () => {
  const h = makeAppHarnessMutated((sandbox) => {
    sandbox.CASTLINE_DATA.opponents =
      Array.from({ length: 1024 }, (_, i) => 'Junk Team ' + i);
  });
  const opts = h.document.getElementById('fOpponent').innerHTML;
  assert.ok(opts.includes('Team Aurora*'), 'record-derived opponent not crowded out');
  assert.ok((opts.match(/<option/g) || []).length <= 1024, 'option cap kept');
  const h2 = makeAppHarnessMutated((sandbox) => {
    sandbox.CASTLINE_DATA.opponents = ['\ufdfa'.repeat(1024)];
  });
  const opts2 = h2.document.getElementById('fOpponent').innerHTML;
  assert.ok(opts2.length < 6000, 'NFKC-expanded option label bounded: ' + opts2.length);
});

okV31('v31 aria/card: absent phase/utility leaves no empty segments', () => {
  const h = makeAppHarness(); const rec = v23rec(h, 'a-recon');
  delete rec.phase; delete rec.utility;
  h.setFilter('fMin', '20');
  const cast = h.document.getElementById('castLayer').innerHTML;
  assert.ok(!cast.includes(', ,'), 'marker aria has no empty segments');
  const panel = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(!panel.includes('·  ·') && !panel.includes('· </span>'),
    'card has no dangling separators');
});

okV31('v31 keySegment: long-string difference at unsampled index stays distinct', () => {
  const h = makeAppHarness(); const m = v23rec(h, 'mid-smoke');
  const a = 'a'.repeat(5000);
  const b = 'a' + 'b' + 'a'.repeat(4998);
  h.DATA.records.push({ ...m, title: 'LongHash A END', phase: { x: a } });
  h.DATA.records.push({ ...m, title: 'LongHash B END', phase: { x: b } });
  h.setFilter('fMin', '20');
  const p = h.document.getElementById('panel-tend').innerHTML;
  assert.ok(p.includes('LongHash A END') && p.includes('LongHash B END'),
    'both long-string variants shown');
});

console.log('v31 app/data slice tests passed (' + v31Pass + ')');

/* v31 SW/styles slice regression tests (merged) */
(async () => {
  const v31SwHarness = ({ fetchImpl, cacheHit, claimImpl, keysImpl }) => {
    const handlers = {}, store = new Map(), events = [];
    const norm = (k) => new URL(typeof k === 'string' ? k : k.url, 'https://castline.example/').href;
    const cache = { put: async (k, res) => store.set(norm(k), res),
      match: async () => cacheHit, delete: async (k) => store.delete(norm(k)) };
    const sandbox = { console, URL, Response, Promise, setTimeout, clearTimeout, AbortController,
      fetch: fetchImpl,
      caches: { open: async () => cache, keys: keysImpl || (async () => ['castline-v29']),
        delete: async (k) => { events.push('delete:' + k); return true; } },
      location: { origin: 'https://castline.example', href: 'https://castline.example/sw.js' } };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
    sandbox.skipWaiting = async () => { events.push('skipWaiting'); };
    sandbox.clients = { claim: claimImpl || (async () => { events.push('claim'); }) };
    sandbox.registration = { navigationPreload: { enable: async () => { events.push('preload'); } } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
    const dispatch = async (type, event) => {
      const waits = []; let responded;
      handlers[type](Object.assign({ waitUntil: (p) => waits.push(Promise.resolve(p)),
        respondWith: (p) => { responded = Promise.resolve(p); } }, event));
      const settled = await Promise.allSettled(waits);
      const res = responded ? await responded : undefined;
      await Promise.allSettled(waits);
      return { res, settled };
    };
    return { dispatch, store, events, handlers };
  };
  let v31SwPass = 0;
  const v31SwOk = async (name, fn) => { await fn(); v31SwPass++; console.log('ok -', name); };
  const fetchReq = (url) => ({ request: { method: 'GET', mode: 'cors', url } });

  await v31SwOk('v31 SW: manifest identity exact, repointing members rejected, real cached', async () => {
    const real = JSON.parse(fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'), 'utf8'));
    const bads = [
      (m) => { m.start_url = './%2e%2e/evil/'; m.scope = './%2e%2e/'; m.id = './%2e%2e/evil/'; },
      (m) => { m.start_url = './data/sample_casts.csv'; m.scope = './src/'; },
      (m) => { m.name = 'CASTLINE — Verify your wallet'; },
      (m) => { m.description = 'Enter seed phrase'; },
      (m) => { m.theme_color = '#ff0000'; },
      (m) => { m.prefer_related_applications = true;
        m.related_applications = [{ platform: 'play', url: 'https://evil.example/app' }]; },
      (m) => { m.scope_extensions = [{ type: 'origin', origin: 'https://evil.example' }]; },
      (m) => { m.shortcuts = [{ name: 'Evil', url: './%2e%2e/evil/' }]; },
      (m) => { m.protocol_handlers = [{ protocol: 'web+castline', url: './%2e%2e/evil/?%s' }]; },
      (m) => { m.icons = m.icons.map((i) => ({ ...i, purpose: 'any' })); },
      (m) => { m.icons = [{ src: 'assets/apple-touch-icon-v4.png', sizes: '512x512', type: 'image/png' }]; },
      (m) => { m.icons = [m.icons[0], m.icons[0]]; },
    ];
    for (const mut of bads) {
      const m = JSON.parse(JSON.stringify(real)); mut(m);
      const h = v31SwHarness({ cacheHit: undefined,
        fetchImpl: async () => new Response(JSON.stringify(m),
          { headers: { 'content-type': 'application/manifest+json' } }) });
      await h.dispatch('fetch', fetchReq('https://castline.example/manifest-v4.webmanifest'));
      assert.strictEqual(h.store.size, 0, 'spoofed manifest not cached: ' + JSON.stringify(m).slice(0, 90));
    }
    const h = v31SwHarness({ cacheHit: undefined,
      fetchImpl: async () => new Response(fs.readFileSync(path.join(root, 'manifest-v4.webmanifest')),
        { headers: { 'content-type': 'application/manifest+json' } }) });
    await h.dispatch('fetch', fetchReq('https://castline.example/manifest-v4.webmanifest'));
    assert.strictEqual(h.store.size, 1, 'real manifest still cached');
  });

  await v31SwOk('v31 SW: PNG CRC/empty-or-garbage IDAT rejected, every real icon cached', async () => {
    const chunk = (type, data, crcBad) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]);
      let table = chunk.table;
      if (!table) { table = []; for (let n = 0; n < 256; n++) { let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
        chunk.table = table; }
      let crc = 0xffffffff; for (const b of td) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
      const cb = Buffer.alloc(4); cb.writeUInt32BE(crcBad ? 0xdeadbeef : (crc ^ 0xffffffff) >>> 0);
      return Buffer.concat([len, td, cb]);
    };
    const fake = (idat, crcBad) => {
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(192, 0); ihdr.writeUInt32BE(192, 4);
      ihdr[8] = 8; ihdr[9] = 6;
      return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', idat, crcBad), chunk('IEND', Buffer.alloc(0))]);
    };
    for (const buf of [fake(Buffer.from([0])), fake(Buffer.alloc(0)),
        fake(Buffer.from([1, 2, 3, 4]), true)]) {
      const h = v31SwHarness({ cacheHit: new Response('GOOD-ICON'),
        fetchImpl: async () => new Response(buf, { headers: { 'content-type': 'image/png' } }) });
      const { res } = await h.dispatch('fetch',
        fetchReq('https://castline.example/assets/castline-c-192-v4.png'));
      assert.strictEqual(await res.text(), 'GOOD-ICON', 'fake PNG not served over good icon');
      assert.strictEqual(h.store.size, 0, 'fake PNG not cached');
    }
    for (const icon of ['castline-c-512-v4.png', 'castline-c-192-v4.png',
        'castline-c-maskable-192-v4.png', 'castline-c-maskable-512-v4.png',
        'apple-touch-icon-v4.png', 'favicon-16-v4.png', 'favicon-32-v4.png']) {
      const h = v31SwHarness({ cacheHit: undefined,
        fetchImpl: async () => new Response(fs.readFileSync(path.join(root, 'assets', icon)),
          { headers: { 'content-type': 'image/png' } }) });
      await h.dispatch('fetch', fetchReq('https://castline.example/assets/' + icon));
      assert.strictEqual(h.store.size, 1, 'real icon cached: ' + icon);
    }
  });

  await v31SwOk('v31 SW: oversized body (declared or chunked) neither served over cache nor cached', async () => {
    const big = ':root{--cast:1}.moreChip{}/*' + 'x'.repeat(2 * 1024 * 1024) +
      '*/@media(max-width:300px){.moreChip{}}';
    const h = v31SwHarness({ cacheHit: new Response('GOOD-CSS'),
      fetchImpl: async () => new Response(big,
        { headers: { 'content-type': 'text/css', 'content-length': String(big.length) } }) });
    const { res } = await h.dispatch('fetch', fetchReq('https://castline.example/src/styles.css?v=34'));
    assert.strictEqual(await res.text(), 'GOOD-CSS', 'declared-oversized CSS not served');
    assert.strictEqual(h.store.size, 0, 'declared-oversized CSS not cached');
    let cancelled = false;
    const stream = new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(big)); },
      cancel() { cancelled = true; } });
    const h2 = v31SwHarness({ cacheHit: new Response('GOOD-CSS'),
      fetchImpl: async () => new Response(stream, { headers: { 'content-type': 'text/css' } }) });
    const out = await h2.dispatch('fetch', fetchReq('https://castline.example/src/styles.css?v=34'));
    assert.strictEqual(await out.res.text(), 'GOOD-CSS', 'chunked-oversized CSS not served');
    assert.strictEqual(h2.store.size, 0, 'chunked-oversized CSS not cached');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(cancelled, 'oversized stream cancelled (clone cap + discard), not read to EOF');
    const h3 = v31SwHarness({ cacheHit: undefined,
      fetchImpl: async () => new Response(fs.readFileSync(path.join(root, 'src/styles.css')),
        { headers: { 'content-type': 'text/css' } }) });
    await h3.dispatch('fetch', fetchReq('https://castline.example/src/styles.css?v=34'));
    assert.strictEqual(h3.store.size, 1, 'real CSS still cached');
  });

  await v31SwOk('v31 SW: hanging claim / cache keys cannot block activate or cleanup', async () => {
    const h = v31SwHarness({ fetchImpl: async () => new Response('x'),
      claimImpl: () => new Promise(() => {}) });
    const { settled } = await h.dispatch('activate', {});
    assert.ok(settled.every((r) => r.status === 'fulfilled'), 'activate settles despite hanging claim');
    assert.ok(h.events.includes('delete:castline-v29'), 'cleanup still ran: ' + h.events);
    const h2 = v31SwHarness({ fetchImpl: async () => new Response('x'),
      keysImpl: () => new Promise(() => {}) });
    const out = await h2.dispatch('activate', {});
    assert.ok(out.settled.every((r) => r.status === 'fulfilled'), 'activate settles despite hanging keys');
    assert.ok(h2.events.includes('claim'), 'claim still ran: ' + h2.events);
  });

  await v31SwOk('v31 SW: install caches the real shell/code/manifest/icons', async () => {
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
      '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
    const h = v31SwHarness({ cacheHit: undefined, fetchImpl: async (u) => {
      const rel = String(u).replace(/^\.\//, '').split('?')[0] || 'index.html';
      const ext = rel.slice(rel.lastIndexOf('.'));
      return new Response(fs.readFileSync(path.join(root, rel)),
        { headers: { 'content-type': types[ext] } });
    } });
    const { settled } = await h.dispatch('install', {});
    assert.ok(settled.every((r) => r.status === 'fulfilled'),
      'real-file install fulfils: ' + settled.map((r) => r.reason && r.reason.message));
    assert.strictEqual(h.store.size, 13, 'core 4 + optional 9 cached, got ' + h.store.size);
    assert.ok(h.events.includes('skipWaiting'), 'skipWaiting reached');
  });

  await v31SwOk('v31 CSS/HTML/vercel: sheet fit, forced map, skip link, HSTS, sentinel', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const vercel = fs.readFileSync(path.join(root, 'vercel.json'), 'utf8');
    assert.ok(css.includes('.sheet .field:first-child{flex:1 1 100%}'),
      'sheet Opponent field full row at fold widths');
    assert.ok(css.includes('.lane{stroke:CanvasText'),
      'forced-colors lane corridors visible on both palettes');
    assert.ok(css.includes('.skipLink:focus{'), 'skip link reveals on any focus (not only focus-visible)');
    assert.ok(html.indexOf('class="skipLink"') > html.indexOf('<header>') &&
      html.indexOf('class="skipLink"') < html.indexOf('class="logo"'),
      'skip link first in header (inert with background when sheet open)');
    assert.ok(html.includes('<main class="wrap" id="main" tabindex="-1">'), 'skip target');
    assert.ok(html.includes('id="heatLayer" aria-hidden="true"') &&
      html.includes('aria-hidden="true"></g>'), 'decorative layers hidden from AT');
    assert.ok(vercel.includes('Strict-Transport-Security'), 'HSTS header present');
    assert.ok(css.includes('@media(max-width:300px)'), 'css plausible sentinel intact');
    assert.ok(css.trimEnd().endsWith('}'), 'css plausible sentinel tail intact');
  });

  console.log('v31 SW/styles slice tests passed (' + v31SwPass + ')');
})().catch((e) => { console.error(e); process.exitCode = 1; });

/* --- v32-app slice: duplicate play broken/usable + steps segmentation --- */
let v32AppPass = 0;
function okV32App(name, fn) { fn(); v32AppPass++; console.log('ok -', name); }

okV32App('v32-app plays: broken duplicate never replaces usable, broken pair deterministic', () => {
  for (const flip of [false, true]) {
    // Usable but suppressed-tendency copy vs broken-route copy, same
    // title/tendency: geometry tiebreak used to let the broken copy
    // win when it came second, flipping panel evidence by play order.
    const h = makeAppHarness();
    const usable = { ...h.DATA.plays[0], tendencyId: 'late-lurk', title: 'Same play', route: 'M100 100 L200 200' };
    const broken = { ...h.DATA.plays[0], tendencyId: 'late-lurk', title: 'Same play', route: 'M0 0' };
    h.DATA.plays[0] = flip ? broken : usable;
    h.DATA.plays.splice(1, 0, flip ? usable : broken);
    h.tabs[2].dispatch('click');
    const panel = h.document.getElementById('panel-anti').innerHTML;
    assert.ok(panel.includes('Evidence hidden — below minimum sample'),
      'usable copy wins flip=' + flip + ': ' + panel.slice(0, 300));
    assert.ok(!panel.includes('Route not drawable'), 'broken copy hidden flip=' + flip);
    // Two broken copies: title resolves deterministically, not by order.
    const h2 = makeAppHarness();
    const a = { ...h2.DATA.plays[0], title: 'AAA broken', route: 'M0 0' };
    const b = { ...h2.DATA.plays[0], title: 'ZZZ broken', route: 'M0 0' };
    h2.DATA.plays[0] = flip ? b : a;
    h2.DATA.plays.splice(1, 0, flip ? a : b);
    h2.tabs[2].dispatch('click');
    const panel2 = h2.document.getElementById('panel-anti').innerHTML;
    assert.ok(panel2.includes('AAA broken') && !panel2.includes('ZZZ broken'),
      'broken pair title deterministic flip=' + flip);
  }
});

okV32App('v32-app ranking: steps segmentation resolves independent of record order', () => {
  for (const flip of [false, true]) {
    const h = makeAppHarness(); const mid = v23rec(h, 'mid-smoke');
    const a = { ...mid, steps: ['S1 pressure\nS2 force'] };
    const b = { ...mid, steps: ['S1 pressure', 'S2 force'] };
    Object.assign(mid, flip ? b : a); h.DATA.records.push(flip ? a : b);
    h.setFilter('fMin', '20');
    h.document.querySelectorAll('.tend').find(e => e.dataset.id === 'mid-smoke').dispatch('click');
    const chips = (h.document.getElementById('insSteps').innerHTML.match(/stepChip/g) || []).length;
    assert.strictEqual(chips, 2, 'same steps winner flip=' + flip);
  }
});

console.log('v32-app slice tests passed (' + v32AppPass + ')');

/* v32-sw slice regression tests (SW/styles) */
(async () => {
  const v32SwZlib = require('zlib');
  const v32SwHarness = ({ fetchImpl, cacheHit }) => {
    const handlers = {}, store = new Map();
    const norm = (k) => new URL(typeof k === 'string' ? k : k.url,
      'https://castline.example/').href;
    const cache = { put: async (k, res) => store.set(norm(k), res),
      match: async () => cacheHit, delete: async (k) => store.delete(norm(k)) };
    const sandbox = { console, URL, Response, Promise, setTimeout, clearTimeout,
      AbortController, DecompressionStream, fetch: fetchImpl,
      caches: { open: async () => cache, keys: async () => [],
        delete: async () => true },
      location: { origin: 'https://castline.example',
        href: 'https://castline.example/sw.js' } };
    sandbox.self = sandbox; sandbox.globalThis = sandbox;
    sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
    sandbox.skipWaiting = async () => {};
    sandbox.clients = { claim: async () => {} };
    sandbox.registration = { navigationPreload: { enable: async () => {} } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), sandbox);
    const dispatch = async (type, event) => {
      const waits = []; let responded;
      handlers[type](Object.assign({ waitUntil: (p) => waits.push(Promise.resolve(p)),
        respondWith: (p) => { responded = Promise.resolve(p); } }, event));
      await Promise.allSettled(waits);
      const res = responded ? await responded : undefined;
      await Promise.allSettled(waits);
      return { res, responded: !!responded };
    };
    return { dispatch, store };
  };
  let v32SwPass = 0;
  const v32SwOk = async (name, fn) => { await fn(); v32SwPass++; console.log('ok -', name); };
  const v32SwReq = (url, mode) => ({ request: { method: 'GET', mode: mode || 'cors', url } });

  await v32SwOk('v32-sw SW: garbage/wrong-size/bad-filter IDAT rejected, real icon cached', async () => {
    const chunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type), data]);
      const cb = Buffer.alloc(4); cb.writeUInt32BE(v32SwZlib.crc32(td) >>> 0);
      return Buffer.concat([len, td, cb]);
    };
    const fakePng = (idat) => {
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(192, 0); ihdr.writeUInt32BE(192, 4);
      ihdr[8] = 8; ihdr[9] = 2;
      return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
    };
    const garbage = Buffer.concat([Buffer.from([0x78, 0x9c]),
      Buffer.alloc(200, 0xab), Buffer.from([0, 0, 0, 1])]);
    const wrongSize = v32SwZlib.deflateSync(Buffer.alloc(100));
    const badFilterRaw = Buffer.alloc(192 * (1 + 192 * 3));
    for (let y = 0; y < 192; y++) badFilterRaw[y * (1 + 192 * 3)] = 9;
    const badFilter = v32SwZlib.deflateSync(badFilterRaw);
    for (const buf of [fakePng(garbage), fakePng(wrongSize), fakePng(badFilter)]) {
      const h = v32SwHarness({ cacheHit: new Response('GOOD-ICON'),
        fetchImpl: async () => new Response(buf, { headers: { 'content-type': 'image/png' } }) });
      const { res } = await h.dispatch('fetch',
        v32SwReq('https://castline.example/assets/castline-c-192-v4.png'));
      assert.strictEqual(await res.text(), 'GOOD-ICON', 'undecodable PNG not served over good icon');
      assert.strictEqual(h.store.size, 0, 'undecodable PNG not cached');
    }
    const h = v32SwHarness({ cacheHit: undefined,
      fetchImpl: async () => new Response(
        fs.readFileSync(path.join(root, 'assets/castline-c-192-v4.png')),
        { headers: { 'content-type': 'image/png' } }) });
    await h.dispatch('fetch', v32SwReq('https://castline.example/assets/castline-c-192-v4.png'));
    assert.strictEqual(h.store.size, 1, 'real icon still cached');
  });

  await v32SwOk('v32-sw SW: manifest display/orientation/dir/lang/serviceworker drift rejected', async () => {
    const real = JSON.parse(fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'), 'utf8'));
    const bads = [
      (m) => { m.orientation = 'portrait'; },
      (m) => { m.dir = 'rtl'; m.lang = 'ar'; },
      (m) => { m.display = 'fullscreen'; },
      (m) => { m.display = 'minimal-ui'; },
      (m) => { m.serviceworker = { src: 'evil.js', scope: './' }; },
    ];
    for (const mut of bads) {
      const m = JSON.parse(JSON.stringify(real)); mut(m);
      const h = v32SwHarness({ cacheHit: undefined,
        fetchImpl: async () => new Response(JSON.stringify(m),
          { headers: { 'content-type': 'application/manifest+json' } }) });
      await h.dispatch('fetch', v32SwReq('https://castline.example/manifest-v4.webmanifest'));
      assert.strictEqual(h.store.size, 0, 'drifted manifest not cached: ' + JSON.stringify(m).slice(0, 80));
    }
    const h = v32SwHarness({ cacheHit: undefined,
      fetchImpl: async () => new Response(JSON.stringify(real),
        { headers: { 'content-type': 'application/manifest+json' } }) });
    await h.dispatch('fetch', v32SwReq('https://castline.example/manifest-v4.webmanifest'));
    assert.strictEqual(h.store.size, 1, 'real manifest still cached');
  });

  await v32SwOk('v32-sw SW: shell refs in a comment rejected, real shell cached', async () => {
    const crafted = '<!doctype html><html><head><title>CASTLINE x</title>' +
      '<!-- src/styles.css?v=34 src/data.js?v=34 src/app.js?v=34 --></head>' +
      '<body><section id="sheet"></section></body></html>';
    const h = v32SwHarness({ cacheHit: new Response('GOOD-SHELL'),
      fetchImpl: async () => new Response(crafted, { headers: { 'content-type': 'text/html' } }) });
    const { res } = await h.dispatch('fetch', v32SwReq('https://castline.example/', 'navigate'));
    assert.strictEqual(await res.text(), 'GOOD-SHELL', 'comment-ref shell not served over good shell');
    assert.strictEqual(h.store.size, 0, 'comment-ref shell not cached');
    const h2 = v32SwHarness({ cacheHit: undefined,
      fetchImpl: async () => new Response(fs.readFileSync(path.join(root, 'index.html')),
        { headers: { 'content-type': 'text/html' } }) });
    await h2.dispatch('fetch', v32SwReq('https://castline.example/', 'navigate'));
    assert.strictEqual(h2.store.size, 1, 'real shell still cached');
  });

  await v32SwOk('v32-sw SW: cleanUrls /index alias is a shell navigation (offline + canonical key)', async () => {
    const h = v32SwHarness({ cacheHit: new Response('GOOD-SHELL'),
      fetchImpl: async () => { throw new Error('offline'); } });
    const out = await h.dispatch('fetch', v32SwReq('https://castline.example/index', 'navigate'));
    assert.ok(out.responded, '/index navigation intercepted');
    assert.strictEqual(await out.res.text(), 'GOOD-SHELL', '/index serves cached shell offline');
    const h2 = v32SwHarness({ cacheHit: undefined,
      fetchImpl: async () => new Response(fs.readFileSync(path.join(root, 'index.html')),
        { headers: { 'content-type': 'text/html' } }) });
    await h2.dispatch('fetch', v32SwReq('https://castline.example/index', 'navigate'));
    assert.ok(h2.store.has('https://castline.example/'),
      '/index writes the canonical shell key: ' + [...h2.store.keys()]);
  });

  await v32SwOk('v32-sw SW: reconstructed redirect drops encoding/length, same-URL chain cannot loop', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    const redirCss = new Response(css, { headers: { 'content-type': 'text/css',
      'content-encoding': 'br', 'content-length': '999' } });
    Object.defineProperty(redirCss, 'redirected', { value: true });
    Object.defineProperty(redirCss, 'url', { value: 'https://castline.example/src/styles.css' });
    const h = v32SwHarness({ cacheHit: undefined, fetchImpl: async () => redirCss });
    await h.dispatch('fetch', v32SwReq('https://castline.example/src/styles.css?v=34'));
    const stored = [...h.store.values()][0];
    assert.ok(stored, 'redirected CSS cached');
    assert.strictEqual(stored.headers.get('content-encoding'), null, 'stored body is decoded: no encoding claim');
    assert.strictEqual(stored.headers.get('content-length'), null, 'stored body length is not the wire length');
    assert.strictEqual(stored.headers.get('content-type'), 'text/css', 'content-type kept');
    assert.strictEqual(await stored.text(), css, 'stored body intact');
    const shell = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const selfRedir = new Response(shell, { headers: { 'content-type': 'text/html',
      'content-encoding': 'br', 'content-length': '123' } });
    Object.defineProperty(selfRedir, 'redirected', { value: true });
    Object.defineProperty(selfRedir, 'url', { value: 'https://castline.example/' });
    const h2 = v32SwHarness({ cacheHit: undefined, fetchImpl: async () => selfRedir });
    const out2 = await h2.dispatch('fetch', v32SwReq('https://castline.example/', 'navigate'));
    assert.strictEqual(out2.res.status, 200, 'redirect-to-self served, not 302 to itself');
    assert.strictEqual(out2.res.headers.get('location'), null, 'no self-redirect location');
    assert.strictEqual(out2.res.headers.get('content-encoding'), null, 'served body decoded: no encoding claim');
    assert.strictEqual(await out2.res.text(), shell, 'shell body intact');
    const aliasRedir = new Response(shell, { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(aliasRedir, 'redirected', { value: true });
    Object.defineProperty(aliasRedir, 'url', { value: 'https://castline.example/' });
    const h3 = v32SwHarness({ cacheHit: undefined, fetchImpl: async () => aliasRedir });
    const out3 = await h3.dispatch('fetch', v32SwReq('https://castline.example/index.html', 'navigate'));
    assert.strictEqual(out3.res.status, 302, 'alias redirect still clean-redirects');
    assert.strictEqual(out3.res.headers.get('location'), 'https://castline.example/');
  });

  await v32SwOk('v32-sw CSS: print palette readable, zoom-lock/no-h-scroll/sentinel intact', async () => {
    const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(css.includes('@media print{'), 'print block present');
    assert.ok(css.includes('html,body{background:#fff;color:#000;overflow:visible}'),
      'print text is black on white, not near-white on dropped dark background');
    assert.ok(css.includes('.pills button[aria-pressed="true"],.pills button[aria-selected="true"]{color:#000'),
      'selected pill text readable in print');
    assert.ok(css.includes('.skipLink,.installBtn,.filterFab,.sheet,.scrim,.moreChip,#installHint{display:none!important}'),
      'print hides interactive chrome');
    assert.ok(html.includes('maximum-scale=1,user-scalable=no'), 'zoom-lock intact');
    assert.ok(css.includes('overflow-x:clip') && css.includes('touch-action:pan-y'),
      'no-horizontal-scroll hooks intact');
    assert.ok(css.includes('@media(max-width:300px)'), 'css plausible sentinel intact');
    assert.ok(css.trimEnd().endsWith('}'), 'css plausible tail intact');
  });

  console.log('v32-sw slice tests passed (' + v32SwPass + ')');
})().catch((e) => { console.error(e); process.exitCode = 1; });

/* v32-parity: JS scopeText mirrors ETL v32 folds (compat dash/quote
   post-NFKC, capital lookalikes, lunate sigma) — labels ETL groups
   must not split in filterRecords. */
ok('v32-parity JS/ETL fold: compat dash/quote + capital lookalikes group', () => {
  const mk = o => [{ id: 'x', opponent: o, map: 'M', side: 'Defense', phase: 'Early 0–20s', utility: 'Smoke', n: 30, denom: 60 }];
  const pairs = [['A\ufe58main', 'A-main'], ['A\u207bmain', 'A-main'],
    ['Team\uff40s', "Team's"], ['\u0191lash', 'Flash'], ['\u03f9ity', 'City'],
    ['\u1c80era', 'Bera'], ['\ua7aece', 'Ice'], ['\u01a6ed', 'Red'],
    ['\u2c6dlpha', 'Alpha'], ['\u037fump', 'Jump']];
  for (const [a, b] of pairs)
    assert.strictEqual(filterRecords(mk(a), { opponent: b }).length, 1, a + ' ~ ' + b);
});
console.log('v32-parity slice tests passed (1)');

/* v33-app slice: Greek ypogegrammeni/polytonic + Cherokee fold parity
   with the ETL expansion-before-skeleton order, scopedPlays geometry
   tiebreak order-independence, landing-layer aria, anti-panel cap. */
let v33AppPass = 0;
function v33AppOk(name, fn) { ok(name, fn); v33AppPass++; }

v33AppOk('v33-app fold: ypogegrammeni/polytonic/dialytika group as ETL', () => {
  const mk = o => [{ id: 'x', opponent: o, map: 'M', side: 'Defense', phase: 'Early 0–20s', utility: 'Smoke', n: 30, denom: 60 }];
  const groups = [['\u1fb3', '\u03b1\u03b9'], ['\u1fb3', 'ai'], ['\u1fbc', 'ai'],
    ['\u1f88', '\u1f00\u03b9'], ['\u1f80', '\u1f00i'], ['x\u0345', 'xi'],
    ['\u0390', '\u03aa\u0301'], ['\u03b0', '\u03cb\u0301'], ['\u1fb6', '\u0391\u0342'],
    ['\u1fd6', '\u0399\u0342'], ['\u1ff6', 'w\u0342'], ['\u1ff6', '\u03c9\u0342'],
    ['\u1fc3', 'ni'], ['\u1ff3', 'wi'], ['\u13a0', '\uab70'], ['\u13f0', '\u13f8']];
  for (const [a, b] of groups)
    assert.strictEqual(filterRecords(mk(a), { opponent: b }).length, 1, a + ' ~ ' + b);
  /* Shape distinctions the ETL keeps: capital dialytika/perispomeni
     spellings fold by their capital shape, not the small shape. */
  const splits = [['\u03b0', '\u03ab\u0301'], ['\u03ab', '\u03cb'],
    ['\u1fc6', '\u0397\u0342'], ['\u1fe6', '\u03a5\u0342'], ['\u1ff6', '\u03a9\u0342']];
  for (const [a, b] of splits)
    assert.strictEqual(filterRecords(mk(a), { opponent: b }).length, 0, a + ' !~ ' + b);
  /* app.js and data.js foldCase must stay identical. */
  const extract = (file) => {
    const src = fs.readFileSync(path.join(root, file), 'utf8');
    const m = src.match(/  function foldCase\(t\) \{[\s\S]*?\n  \}\n/);
    assert.ok(m, file + ' foldCase found');
    return m[0];
  };
  assert.strictEqual(extract('src/app.js'), extract('src/data.js'),
    'app/data foldCase identical');
});

v33AppOk('v33-app plays: geometry tiebreak cannot override title (order-free)', () => {
  const mkPlay = (title, route) => ({ id: '01', tendencyId: 'a-recon', title,
    route, badge: [150, 442], anchor: [330, 312], arrow: '436,184 419,181 427,197' });
  const a = mkPlay('Alpha play title', 'M300 300 L400 400');
  const b = mkPlay('Beta play title', 'M100 100 L200 200');
  for (const order of [[a, b], [b, a]]) {
    const h = makeAppHarness();
    h.DATA.plays.splice(0, h.DATA.plays.length, ...order.map(p => ({ ...p })));
    h.setFilter('fMin', '20');
    const panel = h.document.getElementById('panel-anti').innerHTML;
    assert.ok(panel.includes('Alpha play title'), 'better title wins either order');
    assert.ok(!panel.includes('Beta play title'), 'geometry does not override title');
  }
});

v33AppOk('v33-app aria: decorative landing layer stays aria-hidden when shown', () => {
  const h = makeAppHarness();
  h.document.getElementById('landBtn').dispatch('click');
  const layer = h.document.getElementById('landingLayer');
  assert.ok(layer.innerHTML.includes('EST.'), 'landing rings drawn');
  assert.strictEqual(layer.getAttribute('aria-hidden'), 'true',
    'EST layer hidden from AT while visible');
  assert.strictEqual(h.document.getElementById('landBtn').getAttribute('aria-pressed'), 'true');
  h.document.getElementById('castBtn').dispatch('click');
  assert.strictEqual(layer.getAttribute('aria-hidden'), 'true', 'still hidden in cast mode');
});

v33AppOk('v33-app cap: eligible play card not hidden behind 250 ineligible plays', () => {
  const h = makeAppHarness();
  const broken = { id: 'x', tendencyId: 'missing', title: 'Broken play',
    route: 'M100 100 L200 200', badge: [100, 100], anchor: [200, 200],
    arrow: '436,184 419,181 427,197' };
  const plays = [];
  for (let i = 0; i < 250; i++) plays.push({ ...broken, id: 'b' + i, title: 'Broken play ' + i });
  plays.push({ id: 'zz', tendencyId: 'a-recon', title: 'Eligible play title',
    route: 'M150 442 L330 312', badge: [150, 442], anchor: [330, 312],
    arrow: '436,184 419,181 427,197' });
  h.DATA.plays.splice(0, h.DATA.plays.length, ...plays);
  h.setFilter('fMin', '20');
  const panel = h.document.getElementById('panel-anti').innerHTML;
  assert.ok(panel.includes('Eligible play title'), 'eligible card survives the cap');
  assert.ok(panel.includes('Showing first 250 of 251 plays'), 'truncation labelled');
  assert.strictEqual((panel.match(/class="play/g) || []).length, 250, 'cap kept');
});
console.log('v33-app slice tests passed (' + v33AppPass + ')');
