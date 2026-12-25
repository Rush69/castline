/* CASTLINE v34 SW slice regression tests (standalone).
   Run: node tests/test_v34_sw.js   (exit nonzero on failure)
   Covers Gemini v33 P2-2 (CSS exact-tail CRLF fragility) and
   P2-3 (PNG/inflate: CMF window distance bound, PLTE ordering/
   duplication/sizing, DecompressionStream writer abort on
   oversized output). Version-agnostic: the canonical ?v= query is
   parsed from sw.js, so this file passes before and after the
   coordinator's v34 version bump. */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');
const assert = require('assert');
const root = path.join(__dirname, '..');
const swSrc = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const VQ = swSrc.match(/const VQ = '(\?v=\d+)'/)[1];
const CSS_URL = 'https://castline.example/src/styles.css' + VQ;
const ICON = 'https://castline.example/assets/castline-c-192-v4.png';

const harness = ({ fetchImpl, cacheHit, withDS = true, ds }) => {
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
  if (ds !== undefined) sandbox.DecompressionStream = ds;
  else if (withDS) sandbox.DecompressionStream = DecompressionStream;
  sandbox.self = sandbox; sandbox.globalThis = sandbox;
  sandbox.addEventListener = (t, fn) => { handlers[t] = fn; };
  sandbox.skipWaiting = async () => {};
  sandbox.clients = { claim: async () => {} };
  sandbox.registration = { navigationPreload: { enable: async () => {} } };
  vm.createContext(sandbox);
  vm.runInContext(swSrc, sandbox);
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
    withDS: opts.withDS !== false, ds: opts.ds,
    fetchImpl: async () => new Response(body, { headers: { 'content-type': type } }) });
  const { res } = await h.dispatch('fetch', req(url, opts.mode));
  const text = res ? await res.text() : '';
  return { servedCache: text === 'GOOD-CACHE', cached: h.store.size > 0, text, h };
}
const expectPng = async (png, good, label, opts) => {
  const r = await probe(ICON, png, 'image/png', opts);
  assert.strictEqual(r.servedCache, !good, label + ': servedCache');
  assert.strictEqual(r.cached, good, label + ': cached');
};

/* ---- PNG fixture helpers ---- */
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const cb = Buffer.alloc(4); cb.writeUInt32BE(zlib.crc32(td) >>> 0);
  return Buffer.concat([len, td, cb]);
};
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/* 192x192 PNG from an explicit chunk list after IHDR (IEND appended). */
const pngOf = (bitDepth, colorType, chunks) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(192, 0); ihdr.writeUInt32BE(192, 4);
  ihdr[8] = bitDepth; ihdr[9] = colorType;
  return Buffer.concat([SIG, chunk('IHDR', ihdr), ...chunks,
    chunk('IEND', Buffer.alloc(0))]);
};
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/* All-zero scanlines (filter 0, palette index 0) for the geometry. */
const zeroIdat = (bitDepth, colorType) => {
  const row = Math.ceil(192 * CHANNELS[colorType] * bitDepth / 8);
  return zlib.deflateSync(Buffer.alloc(192 * (1 + row)));
};
const plte = (entries) => chunk('PLTE', Buffer.alloc(entries * 3, 0x40));

(async () => {
  const css = fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8');
  assert.ok(!css.includes('\r'), 'real css is LF (fixture premise)');

  await ok('v34 CSS P2-2: CRLF / lone-CR / mixed-tail real stylesheet passes', async () => {
    const variants = [
      css.replace(/\n/g, '\r\n'),                       /* full CRLF */
      css.replace(/\n/g, '\r'),                         /* full lone CR */
      css.replace('footer{color:#444}\n}', 'footer{color:#444}\r\n}'),
      css.replace('footer{color:#444}\n}', 'footer{color:#444}\r}'),
      css.replace(/\n/g, '\r\n') + '\r\n',             /* trailing CRLF */
    ];
    for (const v of variants) {
      const r = await probe(CSS_URL, v, 'text/css');
      assert.ok(!r.servedCache && r.cached,
        'line-ending variant served + cached, tail=' + JSON.stringify(v.slice(-30)));
      assert.strictEqual(r.text, v, 'body intact');
    }
  });

  await ok('v34 CSS P2-2: CRLF truncation/append/blank-line tail still rejected', async () => {
    const crlf = (s) => s.replace(/\n/g, '\r\n');
    const trunc300 = css.slice(0, css.indexOf('\n}',
      css.indexOf('@media(max-width:300px)')) + 2);
    const bads = [
      crlf(trunc300),                                   /* truncated, CRLF */
      crlf(css.slice(0, css.indexOf('footer{color:#444}'))), /* mid-print */
      crlf(css) + '\r\n.evil{color:red}\r\n',           /* appended rule */
      css.replace('footer{color:#444}\n}', 'footer{color:#444}\r\n\r\n}'),
      css.replace('footer{color:#444}\n}', 'footer{color:#444}}'),
      css.replace('footer{color:#444}\n}', 'footer{color:#444} \r\n}'),
      css.replace('footer{color:#444}\n}', 'footer{color:#444}\r\n} ' +
        '\r\n.evil{color:red}'),
    ];
    for (const b of bads) {
      const r = await probe(CSS_URL, b, 'text/css');
      assert.ok(r.servedCache && !r.cached,
        'bad css rejected, tail=' + JSON.stringify(b.slice(-40)));
    }
  });

  /* Crafted fixed-Huffman zlib stream: N zero literals, then
     matches at a chosen distance, filling the exact 192x192 RGB
     scanline payload (all zero, filter bytes 0). Lets the test
     place a match distance precisely against the CMF window. */
  const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23,
    27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
    3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97,
    129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
    8193, 12289, 16385, 24577];
  const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
    7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const EXPECTED = 192 * (1 + 192 * 3);
  const matchStream = (cmf, flg, literals, dist) => {
    const bytes = [cmf, flg];
    let bitBuf = 0, bitCnt = 0;
    const put = (v, n) => {                 /* LSB-first (headers/extra) */
      bitBuf |= v << bitCnt; bitCnt += n;
      while (bitCnt >= 8) { bytes.push(bitBuf & 0xff); bitBuf >>>= 8; bitCnt -= 8; }
    };
    const putCode = (code, n) => {          /* Huffman: MSB first */
      let rev = 0;
      for (let i = 0; i < n; i++) rev = (rev << 1) | ((code >> i) & 1);
      put(rev, n);
    };
    const litCode = (sym) => {              /* fixed Huffman */
      if (sym < 144) putCode(0x30 + sym, 8);
      else if (sym < 256) putCode(0x190 + sym - 144, 9);
      else if (sym < 280) putCode(sym - 256, 7);
      else putCode(0xc0 + sym - 280, 8);
    };
    put(1, 1); put(1, 2);                   /* final block, fixed Huffman */
    for (let i = 0; i < literals; i++) litCode(0);
    let remaining = EXPECTED - literals;
    while (remaining > 0) {
      const len = Math.min(258, remaining);
      let li = LEN_BASE.length - 1;
      while (LEN_BASE[li] > len) li--;
      litCode(257 + li);
      if (LEN_EXTRA[li]) put(len - LEN_BASE[li], LEN_EXTRA[li]);
      let di = DIST_BASE.length - 1;
      while (DIST_BASE[di] > dist) di--;
      putCode(di, 5);
      if (DIST_EXTRA[di]) put(dist - DIST_BASE[di], DIST_EXTRA[di]);
      remaining -= len;
    }
    litCode(256);                           /* end of block */
    if (bitCnt > 0) bytes.push(bitBuf & 0xff);
    let a = 1, b = 0;                       /* Adler-32 of all-zero output */
    for (let i = 0; i < EXPECTED; i++) { a = (a + 0) % 65521; b = (b + a) % 65521; }
    const adler = ((b << 16) | a) >>> 0;
    bytes.push((adler >>> 24) & 0xff, (adler >>> 16) & 0xff,
      (adler >>> 8) & 0xff, adler & 0xff);
    return Buffer.from(bytes);
  };
  const rgbPng = (idat) => pngOf(8, 2, [chunk('IDAT', idat)]);

  await ok('v34 PNG P2-3a: match distance bounded by CMF window (DS + built-in)', async () => {
    /* Fixture sanity: the wide-window stream is genuinely valid. */
    const wide = matchStream(0x78, 0x9c, 300, 300);       /* CINFO 7, 32KB */
    assert.strictEqual(zlib.inflateSync(wide).length, EXPECTED);
    const atWindow = matchStream(0x08, 0x1d, 256, 256);   /* CINFO 0, 256B */
    assert.strictEqual(zlib.inflateSync(atWindow).length, EXPECTED);
    for (const opts of [{}, { withDS: false }]) {
      const mode = opts.withDS === false ? 'built-in' : 'DS';
      await expectPng(rgbPng(wide), true, mode + ' dist300 in 32KB window', opts);
      await expectPng(rgbPng(atWindow), true, mode + ' dist256 = 256B window', opts);
      /* dist 257/300 with only a 256B window declared: output so far
         covers the distance, so the v33 outLen check passed these. */
      await expectPng(rgbPng(matchStream(0x08, 0x1d, 300, 257)), false,
        mode + ' dist257 > 256B window', opts);
      await expectPng(rgbPng(matchStream(0x08, 0x1d, 300, 300)), false,
        mode + ' dist300 > 256B window', opts);
    }
    /* A valid encoder-produced small-window stream still passes. */
    const small = zlib.deflateSync(Buffer.alloc(EXPECTED), { windowBits: 9 });
    assert.strictEqual(small[0] >> 4, 1, 'small-window fixture CINFO 1');
    for (const opts of [{}, { withDS: false }]) {
      await expectPng(rgbPng(small), true, 'valid CINFO-1 stream', opts);
    }
  });

  await ok('v34 PNG P2-3b: PLTE single/before-IDAT/sized for depth+type', async () => {
    const idat3 = (bd) => chunk('IDAT', zeroIdat(bd, 3));
    const goods = [
      ['type3 bd8 PLTE 256', pngOf(8, 3, [plte(256), idat3(8)])],
      ['type3 bd8 PLTE 1', pngOf(8, 3, [plte(1), idat3(8)])],
      ['type3 bd1 PLTE 2', pngOf(1, 3, [plte(2), idat3(1)])],
      ['type3 bd4 PLTE 16', pngOf(4, 3, [plte(16), idat3(4)])],
      ['type2 suggested PLTE 256',
        pngOf(8, 2, [plte(256), chunk('IDAT', zeroIdat(8, 2))])],
      ['type6 suggested PLTE 1',
        pngOf(8, 6, [plte(1), chunk('IDAT', zeroIdat(8, 6))])],
      ['type0 no PLTE', pngOf(8, 0, [chunk('IDAT', zeroIdat(8, 0))])],
      ['type4 no PLTE', pngOf(8, 4, [chunk('IDAT', zeroIdat(8, 4))])],
    ];
    const bads = [
      ['type3 missing PLTE', pngOf(8, 3, [idat3(8)])],
      ['type3 PLTE after IDAT', pngOf(8, 3, [idat3(8), plte(256)])],
      ['type3 PLTE after empty IDAT',
        pngOf(8, 3, [chunk('IDAT', Buffer.alloc(0)), plte(256), idat3(8)])],
      ['type3 duplicate PLTE', pngOf(8, 3, [plte(256), plte(256), idat3(8)])],
      ['type2 duplicate PLTE', pngOf(8, 2,
        [plte(4), plte(4), chunk('IDAT', zeroIdat(8, 2))])],
      ['type2 PLTE after IDAT', pngOf(8, 2,
        [chunk('IDAT', zeroIdat(8, 2)), plte(4)])],
      ['type3 PLTE len 0', pngOf(8, 3, [chunk('PLTE', Buffer.alloc(0)), idat3(8)])],
      ['type3 PLTE len 4 (not /3)',
        pngOf(8, 3, [chunk('PLTE', Buffer.alloc(4)), idat3(8)])],
      ['type3 PLTE 257 entries', pngOf(8, 3, [plte(257), idat3(8)])],
      ['type3 bd1 PLTE 3 entries', pngOf(1, 3, [plte(3), idat3(1)])],
      ['type3 bd2 PLTE 5 entries', pngOf(2, 3, [plte(5), idat3(2)])],
      ['type3 bd4 PLTE 17 entries', pngOf(4, 3, [plte(17), idat3(4)])],
      ['type0 with PLTE', pngOf(8, 0, [plte(4), chunk('IDAT', zeroIdat(8, 0))])],
      ['type4 with PLTE', pngOf(8, 4, [plte(4), chunk('IDAT', zeroIdat(8, 4))])],
      ['type2 PLTE len 2', pngOf(8, 2,
        [chunk('PLTE', Buffer.alloc(2)), chunk('IDAT', zeroIdat(8, 2))])],
    ];
    for (const opts of [{}, { withDS: false }]) {
      const mode = opts.withDS === false ? 'built-in' : 'DS';
      for (const [label, png] of goods) {
        await expectPng(png, true, mode + ' ' + label, opts);
      }
      for (const [label, png] of bads) {
        await expectPng(png, false, mode + ' ' + label, opts);
      }
    }
  });

  await ok('v34 PNG P2-3c: oversized DS output aborts writer (resolve/reject/throw)', async () => {
    const fakeDs = (abortImpl, readImpl) => {
      const state = { abort: 0, cancel: 0, writes: 0 };
      class FakeDS {
        constructor() {
          this.writable = { getWriter: () => ({
            write: () => { state.writes++; return new Promise(() => {}); },
            close: async () => {},
            abort: () => { state.abort++; return abortImpl(); },
          }) };
          this.readable = { getReader: () => ({
            read: readImpl,
            cancel: async () => { state.cancel++; },
          }) };
        }
      }
      return { FakeDS, state };
    };
    const oversizeRead = async () =>
      ({ done: false, value: new Uint8Array(EXPECTED + 1) });
    const realIcon = fs.readFileSync(path.join(root, 'assets/castline-c-192-v4.png'));
    for (const [label, abortImpl] of [
      ['abort resolves', async () => {}],
      ['abort rejects', async () => { throw new Error('abort failed'); }],
      ['abort throws sync', () => { throw new Error('abort threw'); }],
    ]) {
      const { FakeDS, state } = fakeDs(abortImpl, oversizeRead);
      const r = await probe(ICON, realIcon, 'image/png', { ds: FakeDS });
      assert.ok(r.servedCache && !r.cached, label + ': oversized output rejected');
      assert.strictEqual(state.abort, 1, label + ': writer.abort called once');
      assert.strictEqual(state.cancel, 1, label + ': reader.cancel still called');
    }
    /* Reader error path aborts the writer too. */
    const { FakeDS, state } = fakeDs(async () => {},
      async () => { throw new Error('corrupt deflate'); });
    const r = await probe(ICON, realIcon, 'image/png', { ds: FakeDS });
    assert.ok(r.servedCache && !r.cached, 'reader error rejected');
    assert.strictEqual(state.abort, 1, 'reader error: writer.abort called');
    /* Real DS: oversized payload rejected, real icon cached. */
    await expectPng(rgbPng(zlib.deflateSync(Buffer.alloc(EXPECTED + 5000))),
      false, 'real DS oversized output', {});
  });

  await ok('v34 PNG: all real icons pass, garbage rejected (DS + built-in)', async () => {
    const garbage = rgbPng(Buffer.concat([Buffer.from([0x78, 0x9c]),
      Buffer.alloc(200, 0xab), Buffer.from([0, 0, 0, 1])]));
    for (const opts of [{}, { withDS: false }]) {
      const mode = opts.withDS === false ? 'built-in' : 'DS';
      await expectPng(garbage, false, mode + ' garbage IDAT', opts);
      for (const f of fs.readdirSync(path.join(root, 'assets'))
          .filter((x) => x.endsWith('-v4.png'))) {
        /* Per-file URL: dimension check is filename-driven. */
        const r = await probe('https://castline.example/assets/' + f,
          fs.readFileSync(path.join(root, 'assets', f)), 'image/png', opts);
        assert.ok(!r.servedCache && r.cached, mode + ' real icon ' + f);
      }
    }
  });

  console.log('v34-sw slice tests passed (' + pass + ')');
})().catch((e) => { console.error(e); process.exit(1); });
