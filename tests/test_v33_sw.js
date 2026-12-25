/* CASTLINE v33 SW/styles slice regression tests (standalone).
   Run: node tests/test_v33_sw.js   (exit nonzero on failure)
   Coordinator merge: append this file's tests to tests/test_app.js
   (or keep standalone and run both). NOTE: v33 tightens plausible()
   for CSS + manifest, so three pre-v33 fixtures in test_app.js must
   be updated when merging or they fail by design:
     - CSS fixture ':root{--cast:#fff}.moreChip{...}@media(max-width:300px){...}'
       (N5 install, v27 late-put, V30_CSS, v30 redirect fresh CSS)
       is now a truncated stylesheet: use the real src/styles.css.
     - Manifest fixtures with a single 192 icon (N5 install) and
       categories ["FRESH"]/["STALE"] + single icon (v27 late-put;
       keep a FRESH/STALE marker in e.g. description? No: description
       is exact too — mark via categories order ["sports","utilities"]
       vs ["utilities","sports"], both valid, or icon order):
       use the real manifest-v4.webmanifest shape (4 icons,
       categories ["sports","utilities"]).
     - Clone-count assertion (4) drops to 3: the stale-shell probe
       now goes through readCapped instead of res.clone().text(). */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const assert = require('assert');
const root = path.join(__dirname, '..');

const harness = ({ fetchImpl, cacheHit, withDS = true }) => {
  const handlers = {}, store = new Map();
  const norm = (k) => new URL(typeof k === 'string' ? k : k.url,
    'https://castline.example/').href;
  const cache = { put: async (k, res) => store.set(norm(k), res),
    match: async () => cacheHit, delete: async (k) => store.delete(norm(k)) };
  const sandbox = { console, URL, Response, Promise, setTimeout, clearTimeout,
    AbortController, fetch: fetchImpl,
    caches: { open: async () => cache, keys: async () => [],
      delete: async () => true },
    location: { origin: 'https://castline.example',
      href: 'https://castline.example/sw.js' } };
  if (withDS) sandbox.DecompressionStream = DecompressionStream;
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
const req = (url, mode) => ({ request: { method: 'GET', mode: mode || 'cors', url } });
let pass = 0;
const ok = async (name, fn) => { await fn(); pass++; console.log('ok -', name); };

/* Fetch one allowlisted URL against a GOOD cache copy; report whether
   the network body was served and/or cached. */
async function probe(url, body, type, opts = {}) {
  const h = harness({ cacheHit: new Response('GOOD-CACHE'),
    withDS: opts.withDS !== false,
    fetchImpl: async () => new Response(body, { headers: { 'content-type': type } }) });
  const { res } = await h.dispatch('fetch', req(url, opts.mode));
  const text = res ? await res.text() : '';
  return { servedCache: text === 'GOOD-CACHE', cached: h.store.size > 0, text, h };
}

(async () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');

  await ok('v33 CSS: truncation after either <=300px block / before print / mid-print rejected, real cached', async () => {
    const truncs = [];
    let i = -1;
    while ((i = css.indexOf('@media(max-width:300px)', i + 1)) >= 0) {
      truncs.push(css.slice(0, css.indexOf('\n}', i) + 2));
    }
    assert.strictEqual(truncs.length, 2, 'two <=300px blocks in real css');
    truncs.push(css.slice(0, css.indexOf('main:focus{outline:none}') +
      'main:focus{outline:none}'.length)); /* skip-link present, print gone */
    truncs.push(css.slice(0, css.indexOf('footer{color:#444}'))); /* mid-print */
    truncs.push(css + '\n.evil{color:red}\n'); /* appended after exact tail */
    for (const t of truncs) {
      const r = await probe('https://castline.example/src/styles.css?v=34', t, 'text/css');
      assert.ok(r.servedCache, 'truncated css not served over good cache: tail=' +
        JSON.stringify(t.slice(-40)));
      assert.ok(!r.cached, 'truncated css not cached');
    }
    const r = await probe('https://castline.example/src/styles.css?v=34', css, 'text/css');
    assert.ok(!r.servedCache && r.cached, 'real css served + cached');
    assert.strictEqual(r.text, css, 'real css body intact');
  });

  await ok('v33 manifest: full icon set + real categories required, real/reordered pass', async () => {
    const real = JSON.parse(fs.readFileSync(path.join(root, 'manifest-v4.webmanifest'), 'utf8'));
    const bads = [
      (m) => { m.icons = m.icons.slice(0, 1); },                 /* lone 192 */
      (m) => { m.icons = m.icons.filter((x) => !x.src.includes('maskable')); },
      (m) => { m.icons = m.icons.filter((x) => !x.src.includes('512')); },
      (m) => { m.categories = ['casino', 'evil']; },
      (m) => { delete m.categories; },
      (m) => { m.categories = ['sports', 'utilities', 'games']; },
      (m) => { m.categories = ['sports', 'sports']; },
      (m) => { m.icons[2].purpose = 'any'; },                    /* maskable drift */
      (m) => { m.icons[0].purpose = 'maskable'; },
      (m) => { delete m.icons[0].purpose; },
      (m) => { delete m.icons[0].type; },
    ];
    for (const mut of bads) {
      const m = JSON.parse(JSON.stringify(real)); mut(m);
      const r = await probe('https://castline.example/manifest-v4.webmanifest',
        JSON.stringify(m), 'application/manifest+json');
      assert.ok(r.servedCache && !r.cached,
        'drifted manifest rejected: ' + JSON.stringify(m).slice(0, 110));
    }
    for (const name of ['manifest-v4.webmanifest', 'manifest.webmanifest']) {
      const r = await probe('https://castline.example/' + name,
        fs.readFileSync(path.join(root, name)), 'application/manifest+json');
      assert.ok(!r.servedCache && r.cached, 'real ' + name + ' served + cached');
    }
    const reordered = JSON.parse(JSON.stringify(real));
    reordered.icons.reverse(); reordered.categories.reverse();
    const r = await probe('https://castline.example/manifest-v4.webmanifest',
      JSON.stringify(reordered), 'application/manifest+json');
    assert.ok(!r.servedCache && r.cached, 'reordered icons/categories still pass');
  });

  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const cb = Buffer.alloc(4); cb.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, cb]);
  };
  const fakePng = (idat, w = 192, h = 192) => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 2; /* depth 8, colour type 2 (RGB) */
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
  };
  const scanlines = (w, h, fill) => {
    const raw = Buffer.alloc(h * (1 + w * 3));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w * 3; x++) raw[y * (1 + w * 3) + 1 + x] = fill(x, y);
    }
    return raw;
  };
  const ICON = 'https://castline.example/assets/castline-c-192-v4.png';

  await ok('v33 PNG no-DecompressionStream: garbage/wrong-size/bad-filter/bad-Adler/trailing rejected', async () => {
    const good = zlib.deflateSync(scanlines(192, 192, () => 7));
    const badAdler = Buffer.from(good); badAdler[badAdler.length - 1] ^= 1;
    const badFilterRaw = scanlines(192, 192, () => 7);
    for (let y = 0; y < 192; y++) badFilterRaw[y * (1 + 192 * 3)] = 9;
    const bads = [
      Buffer.concat([Buffer.from([0x78, 0x9c]), Buffer.alloc(200, 0xab),
        Buffer.from([0, 0, 0, 1])]),                          /* garbage deflate */
      zlib.deflateSync(Buffer.alloc(100)),                     /* wrong size */
      zlib.deflateSync(scanlines(192, 193, () => 7)),          /* oversize output */
      zlib.deflateSync(badFilterRaw),                          /* filter byte 9 */
      badAdler,                                                /* Adler mismatch */
      Buffer.concat([good, Buffer.from('GARBAGE')]),           /* trailing junk */
      good.subarray(0, good.length - 10),                      /* truncated stream */
    ];
    for (const idat of bads) {
      const r = await probe(ICON, fakePng(idat), 'image/png', { withDS: false });
      assert.ok(r.servedCache && !r.cached,
        'undecodable PNG rejected without DecompressionStream, idat len ' + idat.length);
    }
  });

  await ok('v33 PNG no-DecompressionStream: stored/fixed/dynamic + all real icons inflate', async () => {
    const raw = scanlines(192, 192, (x, y) => (x * 31 + y * 17) & 0xff);
    const variants = [
      zlib.deflateSync(raw, { level: 0 }),                     /* stored blocks */
      zlib.deflateSync(raw, { strategy: zlib.constants.Z_FIXED }),
      zlib.deflateSync(raw, { level: 9 }),                     /* dynamic Huffman */
      zlib.deflateSync(scanlines(192, 192, () => 0), { level: 9 }), /* long matches */
    ];
    for (const idat of variants) {
      const r = await probe(ICON, fakePng(idat), 'image/png', { withDS: false });
      assert.ok(!r.servedCache && r.cached, 'valid PNG variant cached, idat len ' + idat.length);
    }
    /* Split-IDAT: real icon with its IDAT data split across two chunks. */
    const realIcon = fs.readFileSync(path.join(root, 'assets/castline-c-192-v4.png'));
    const parts = [];
    for (let o = 8; o + 12 <= realIcon.length;) {
      const len = realIcon.readUInt32BE(o);
      parts.push([realIcon.toString('ascii', o + 4, o + 8),
        realIcon.subarray(o + 8, o + 8 + len)]);
      o += 12 + len;
    }
    const idatData = Buffer.concat(parts.filter(([t]) => t === 'IDAT').map(([, d]) => d));
    const half = Math.floor(idatData.length / 2);
    const split = Buffer.concat([realIcon.subarray(0, 8),
      ...parts.filter(([t]) => t !== 'IDAT' && t !== 'IEND').map(([t, d]) => chunk(t, d)),
      chunk('IDAT', idatData.subarray(0, half)),
      chunk('IDAT', idatData.subarray(half)),
      chunk('IEND', Buffer.alloc(0))]);
    const rs = await probe(ICON, split, 'image/png', { withDS: false });
    assert.ok(!rs.servedCache && rs.cached, 'split-IDAT real icon cached without DS');
    for (const f of fs.readdirSync(path.join(root, 'assets'))
        .filter((f) => f.endsWith('-v4.png'))) {
      const r = await probe('https://castline.example/assets/' + f,
        fs.readFileSync(path.join(root, 'assets', f)), 'image/png', { withDS: false });
      assert.ok(!r.servedCache && r.cached, 'real icon inflates without DS: ' + f);
    }
  });

  await ok('v33 PNG with DecompressionStream: trailing junk / bad Adler rejected, real cached', async () => {
    const good = zlib.deflateSync(scanlines(192, 192, () => 7));
    const badAdler = Buffer.from(good); badAdler[badAdler.length - 1] ^= 1;
    for (const idat of [Buffer.concat([good, Buffer.from('GARBAGE')]), badAdler]) {
      const r = await probe(ICON, fakePng(idat), 'image/png');
      assert.ok(r.servedCache && !r.cached, 'DS write-side error is a rejection');
    }
    const r = await probe(ICON,
      fs.readFileSync(path.join(root, 'assets/castline-c-192-v4.png')), 'image/png');
    assert.ok(!r.servedCache && r.cached, 'real icon still cached with DS');
  });

  await ok('v33 shell probe capped: late title is portal, early stale title + huge body serve cache', async () => {
    const pad = 'x'.repeat(300000);
    /* Title past the 256KB probe cap: not provably stale, portal page
       is served for login but never cached. */
    const late = '<html><head><!--' + pad + '--><title>CASTLINE old</title></head>' +
      '<body><section id="sheet"></section></html>';
    const r1 = await probe('https://castline.example/', late, 'text/html',
      { mode: 'navigate' });
    assert.ok(!r1.servedCache && !r1.cached, 'late-title shell served as portal, not cached');
    /* Stale shell (title early, wrong refs): cached shell wins. */
    const stale = '<html><head><title>CASTLINE old</title></head>' +
      '<body><section id="sheet"></section></html>';
    const r2 = await probe('https://castline.example/', stale, 'text/html',
      { mode: 'navigate' });
    assert.ok(r2.servedCache && !r2.cached, 'stale shell replaced by cache');
    /* Huge stale body: plausible rejects on size, capped probe still
       finds the early title without buffering the whole body. */
    const huge = '<html><head><title>CASTLINE old</title></head><body><!--' +
      'y'.repeat(2000000) + '--></body></html>';
    const r3 = await probe('https://castline.example/', huge, 'text/html',
      { mode: 'navigate' });
    assert.ok(r3.servedCache && !r3.cached, 'huge stale shell replaced by cache');
  });

  await ok('v33 redirect: canonical redirect of truncated CSS rejected, real CSS stored reconstructed', async () => {
    const mkRedir = (body) => {
      const res = new Response(body, { headers: { 'content-type': 'text/css',
        'content-encoding': 'br', 'content-length': '999' } });
      Object.defineProperty(res, 'redirected', { value: true });
      Object.defineProperty(res, 'url',
        { value: 'https://castline.example/src/styles.css' });
      return res;
    };
    const trunc = css.slice(0, css.indexOf('\n}',
      css.indexOf('@media(max-width:300px)')) + 2);
    const h1 = harness({ cacheHit: new Response('GOOD-CACHE'),
      fetchImpl: async () => mkRedir(trunc) });
    const out1 = await h1.dispatch('fetch',
      req('https://castline.example/src/styles.css?v=34'));
    assert.strictEqual(await out1.res.text(), 'GOOD-CACHE',
      'redirected truncated css not served over good cache');
    assert.strictEqual(h1.store.size, 0, 'redirected truncated css not cached');
    const h2 = harness({ cacheHit: undefined, fetchImpl: async () => mkRedir(css) });
    await h2.dispatch('fetch', req('https://castline.example/src/styles.css?v=34'));
    const stored = [...h2.store.values()][0];
    assert.ok(stored && !stored.redirected, 'real redirected css stored reconstructed');
    assert.strictEqual(stored.headers.get('content-encoding'), null);
    assert.strictEqual(stored.headers.get('content-length'), null);
    assert.strictEqual(await stored.text(), css);
  });

  await ok('v33 styles/index static: forced-colors + print + skip-link + zoom-lock intact', async () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(css.includes('.zoneLabel,.laneLabel,.operatorLabel,.landTag{fill:CanvasText;stroke:Canvas}'),
      'forced-colors map labels');
    assert.ok(css.includes('.lane{stroke:CanvasText;opacity:.16}'),
      'forced-colors lane corridors');
    assert.ok(css.includes('.marker:focus-visible .core,.step:focus-visible .stepBadge{stroke:Highlight'),
      'forced-colors focus stroke');
    assert.ok(css.includes('.skipLink:focus{') && css.includes('main:focus{outline:none}'),
      'skip-link rules present (CSS sentinel anchors)');
    assert.ok(css.trimEnd().endsWith('footer{color:#444}\n}'),
      'print block is the exact file tail (CSS sentinel anchor)');
    assert.ok(html.includes('maximum-scale=1,user-scalable=no'), 'zoom-lock intact');
    assert.ok(html.includes('class="skipLink" href="#main"'), 'skip link in shell');
    assert.ok(!css.includes('?v=') && html.includes('src/styles.css?v=34'),
      'version strings untouched by this slice (coordinator bumps)');
  });

  console.log('v33-sw slice tests passed (' + pass + ')');
})().catch((e) => { console.error(e); process.exit(1); });
