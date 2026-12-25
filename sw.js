/* CASTLINE service worker v34.
   Navigations + code (html/css/js): network-first so a fix is visible on the
   FIRST reopen online. Only a 5xx (or offline) falls back to the cached
   shell; a real 404/4xx is returned as-is, never masked by the shell (R2).
   A cache miss offline resolves Response.error(), never undefined (B5).
   Assets/data: network-first, cache only as 5xx/offline fallback
   (stale-while-revalidate masked deleted files and stale GRID data).
   Install: core shell is atomic; manifests/icons are optional and cached
   individually, so one 404 cannot fail the whole install (N5).
   Only the allowlisted app paths below are intercepted at all: any other
   same-origin GET (sibling app, API, docs, unknown file) goes straight to
   the network, so this worker can neither delay it, mask its 5xx with a
   stale copy, nor pollute the app cache with it.
   Every allowlisted path has ONE canonical cache key (versioned code keeps
   its ?v=34 key). A request carrying an old ?v= or a tracking query still
   goes to the network first, but its offline/5xx/timeout fallback is the
   canonical cached copy — an old page controlled by this worker after an
   update must not exact-match-miss its stylesheet/script and die offline.
   Only a canonical URL may WRITE the cache (code: exact ?v=34 only, so an
   unversioned code response served stale from the HTTP cache can never
   overwrite the canonical entry; shell/manifest/data: unversioned or
   ?v=34), so a ?utm= or stale-?v= response can never overwrite it either.
   The shell may only write when it references this version's code
   (?v=34 stylesheet/scripts): a stale shell from the HTTP cache or a
   lagging CDN edge must not be precached/cached into this version's
   cache, where offline it would load old markup against new code.
   Install fetches bypass the HTTP cache (cache:'reload', icons excepted:
   their names are versioned and immutable) for the same reason.
   Navigation preload is enabled so a network-first navigation does not
   wait for this worker to boot before the request starts.
   Note: './index.html' is intentionally NOT precached — the host redirects it
   to './', and a redirected cached response cannot serve a navigation.
   v30: a same-origin redirect to the canonical path itself (query-strip,
   index.html alias) is not a portal: its body is validated like any other
   and stored reconstructed (never as a redirected response), so a host
   that redirects a code/asset URL cannot fail install or pin the stale
   cache forever. Off-origin or off-path redirects stay implausible.
   Lifecycle/read awaits are deadline-bounded: a hanging preload
   enable, cache match, install open/core-put or skipWaiting must not
   block claim, a response, or the update itself. (Runtime put/delete
   stay unbounded to preserve per-key write sequencing.)
   v31: claim + old-cache cleanup are deadline-bounded too; plausible
   reads are size-capped (stream-cancelled past the cap, so a huge
   portal body cannot exhaust memory or the cache quota); PNG chunks
   are CRC-verified with a non-empty zlib IDAT; the manifest must
   match the real identity exactly (start/scope/id './', exact name,
   allowlisted icons) and carry no related-app / scope-extension /
   shortcut / handler members that could repoint the installed app.
   v32: reconstructed redirect bodies drop content-encoding/length
   (the decoded body no longer matches them); a redirect chain that
   lands back on the request URL is served reconstructed instead of
   302-looping to itself; PNG IDAT must actually inflate to the exact
   scanline size (valid CRC + zlib header over garbage passed v31);
   manifest display/orientation/dir/lang must match the real app and
   a serviceworker member is rejected; shell code refs must be real
   quoted href/src attributes, not comment text; the cleanUrls
   '/index' alias is a shell navigation like '/' and '/index.html'.
   v33: CSS sentinel moved to the real end of file (skip-link +
   print tail — truncation after the <=300px block passed v32);
   manifest must carry the full real icon set (192+512+maskable,
   exact purpose/type) and the real categories (a lone 192 icon
   with arbitrary categories passed v32); PNG IDAT inflates via a
   built-in inflate when DecompressionStream is unavailable
   (garbage IDAT passed v32 there), and a DecompressionStream
   write-side error (trailing junk / bad Adler surfaced on write)
   is a rejection, not swallowed; the stale-shell title probe is
   size-capped like every other plausible read (it read the whole
   clone unbounded, past the 1MB cap plausible had just enforced).
   v34: CSS exact-tail sentinel accepts a CRLF/CR line ending (a
   Windows-line-ending stylesheet is the same file, not truncated);
   inflate distances are bounded by the zlib CMF window, not just
   by output produced so far; PLTE must be single, before IDAT,
   and sized for the bit depth/colour type; an oversized
   DecompressionStream read aborts the writer explicitly instead
   of only cancelling the reader. */
const CACHE = 'castline-v34';
const VQ = '?v=34';
const CORE = ['./', './src/styles.css' + VQ, './src/data.js' + VQ, './src/app.js' + VQ];
const OPTIONAL = ['./manifest-v4.webmanifest', './manifest.webmanifest',
  './assets/castline-c-512-v4.png', './assets/castline-c-192-v4.png',
  './assets/castline-c-maskable-192-v4.png',
  './assets/castline-c-maskable-512-v4.png', './assets/apple-touch-icon-v4.png',
  './assets/favicon-16-v4.png', './assets/favicon-32-v4.png'];
/* Allowlist: scope-relative path -> canonical cache-key path. */
const CANONICAL = {
  '': './',
  'index.html': './',
  /* v32: vercel.json cleanUrls serves the shell at '/index' too;
     without this alias that bookmark died offline despite the
     cached shell (only '/' and '/index.html' were intercepted). */
  'index': './',
  'src/styles.css': './src/styles.css' + VQ,
  'src/data.js': './src/data.js' + VQ,
  'src/app.js': './src/app.js' + VQ,
  'manifest-v4.webmanifest': './manifest-v4.webmanifest',
  'manifest.webmanifest': './manifest.webmanifest',
  'assets/castline-c-512-v4.png': './assets/castline-c-512-v4.png',
  'assets/castline-c-192-v4.png': './assets/castline-c-192-v4.png',
  'assets/castline-c-maskable-192-v4.png': './assets/castline-c-maskable-192-v4.png',
  'assets/castline-c-maskable-512-v4.png': './assets/castline-c-maskable-512-v4.png',
  'assets/apple-touch-icon-v4.png': './assets/apple-touch-icon-v4.png',
  'assets/favicon-16-v4.png': './assets/favicon-16-v4.png',
  'assets/favicon-32-v4.png': './assets/favicon-32-v4.png',
  'data/sample_casts.csv': './data/sample_casts.csv',
  'data/sample_eligible.csv': './data/sample_eligible.csv'
};
/* Deadline race: rejects on timeout, timer always cleared. */
function withTimeout(p, ms) {
  let timer = null;
  return Promise.race([p, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  })]).finally(() => { if (timer) clearTimeout(timer); });
}
/* True only for a redirect landing on this key's own canonical path
   (alias-aware: index.html <-> ./), same origin, inside scope. */
function redirectOk(key, res) {
  if (!res || !res.redirected || !res.url) return false;
  try {
    const u = new URL(res.url);
    if (u.origin !== self.location.origin) return false;
    const scopePath = new URL('./', self.location.href).pathname;
    if (!u.pathname.startsWith(scopePath)) return false;
    const rel = u.pathname.slice(scopePath.length);
    return Object.prototype.hasOwnProperty.call(CANONICAL, rel) &&
      new URL(CANONICAL[rel], self.location.href).href === key;
  } catch (err) { return false; }
}
/* v32: rebuild a (redirected) response from its decoded body.
   Copying the wire headers verbatim kept content-encoding: br and
   the compressed content-length on a plain decoded body, so the
   stored/served copy claimed an encoding and length it no longer
   had. Drop the framing headers; keep type/CSP/etc. `stream` serves
   the body without buffering it whole first. */
async function reconstructed(res, stream) {
  const headers = {};
  if (res.headers && res.headers.forEach) {
    res.headers.forEach((v, k) => {
      const name = k.toLowerCase();
      if (name !== 'content-encoding' && name !== 'content-length' &&
          name !== 'content-range' && name !== 'transfer-encoding') headers[k] = v;
    });
  }
  const nullBody = [101, 204, 205, 304].includes(res.status);
  const body = nullBody ? null
    : (stream && res.body) ? res.body : await res.arrayBuffer();
  return new Response(body, { status: res.status,
    statusText: res.statusText, headers });
}
/* v31: read a clone body with a hard size cap. Past the cap the
   clone stream is cancelled, so a huge/chunked portal body cannot
   exhaust memory while plausible() probes it (the original response
   branch is untouched). Resolves null when over cap. */
async function readCapped(res, cap, prefix) {
  const body = res.clone().body;
  if (!body || !body.getReader) {
    const buf = new Uint8Array(await res.clone().arrayBuffer());
    return buf.length <= cap ? buf : (prefix ? buf.subarray(0, cap) : null);
  }
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    /* Never await cancel(): a tee branch cancel promise may not
       settle until the original branch is also cancelled/discarded
       (measured in Node; same tee semantics in browsers), which
       would hang plausible() past its deadline.
       v33 prefix mode (stale-shell title probe): return the first
       cap bytes instead of null — one chunk larger than the cap
       (a single 2MB chunk, measured in Node) otherwise discards
       the title sitting in its first bytes. plausible() never
       uses prefix: a truncated body must not pass as whole. */
    if (total > cap) {
      try { reader.cancel().catch(() => {}); } catch (err) { /* already closed */ }
      if (!prefix) return null;
      chunks.push(value.subarray(0, value.length - (total - cap)));
      total = cap;
      break;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.length; }
  return buf;
}
let crcTable = null;
function crc32(buf, start, end) {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
/* v33: built-in zlib inflate for engines without
   DecompressionStream (older Safari): v32 returned true there, so
   garbage deflate under a crafted CRC was served over the good
   icon and cached — the exact v32 bug, on those engines only.
   Strict where it matters: output capped at the expected
   scanline size (no zip-bomb expansion), distance must reach
   back into produced output, Adler-32 must match, and nothing
   may trail the stream. Returns the inflated bytes or null. */
function inflateZlib(idat, expected) {
  try {
    if (idat.length < 6) return null;
    const cmf = idat[0], flg = idat[1];
    if ((cmf & 0x0f) !== 8 || (cmf >> 4) > 7 ||
        ((cmf << 8) + flg) % 31 !== 0 || (flg & 0x20)) return null;
    /* v34: CINFO declares the LZ77 window (256 << CINFO, max
       32KB). A match distance past it is invalid even when that
       much output exists — v33 only checked dist <= outLen, so a
       stream claiming a 256-byte window could reach back 30KB. */
    const windowSize = 256 << (cmf >> 4);
    let pos = 2, bitBuf = 0, bitCnt = 0;
    const bits = (n) => {
      while (bitCnt < n) {
        if (pos >= idat.length) throw new Error('eof');
        bitBuf |= idat[pos++] << bitCnt;
        bitCnt += 8;
      }
      const v = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n; bitCnt -= n;
      return v;
    };
    /* Canonical Huffman table (puff-style counts+symbols). */
    const table = (lengths) => {
      const counts = new Array(16).fill(0);
      for (const l of lengths) {
        if (l > 15) throw new Error('len');
        counts[l]++;
      }
      if (counts[0] === lengths.length) throw new Error('empty');
      let left = 1;
      for (let l = 1; l <= 15; l++) {
        left <<= 1; left -= counts[l];
        if (left < 0) throw new Error('oversubscribed');
      }
      const offs = new Array(16).fill(0);
      for (let l = 1; l < 15; l++) offs[l + 1] = offs[l] + counts[l];
      const symbols = new Array(lengths.length - counts[0]);
      lengths.forEach((l, s) => { if (l) symbols[offs[l]++] = s; });
      return { counts, symbols };
    };
    const decode = (t) => {
      let code = 0, first = 0, index = 0;
      for (let l = 1; l <= 15; l++) {
        code |= bits(1);
        const count = t.counts[l];
        if (code - first < count) return t.symbols[index + (code - first)];
        index += count; first = (first + count) << 1; code <<= 1;
      }
      throw new Error('bad code');
    };
    const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23,
      27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
      3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97,
      129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
      8193, 12289, 16385, 24577];
    const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
      7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    const out = new Uint8Array(expected);
    let outLen = 0;
    for (;;) {
      const last = bits(1), type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0; /* align to byte boundary */
        if (pos + 4 > idat.length) return null;
        const len = idat[pos] | (idat[pos + 1] << 8);
        const nlen = idat[pos + 2] | (idat[pos + 3] << 8);
        pos += 4;
        if (len !== (nlen ^ 0xffff) || pos + len > idat.length ||
            outLen + len > expected) return null;
        out.set(idat.subarray(pos, pos + len), outLen);
        pos += len; outLen += len;
      } else if (type === 1 || type === 2) {
        let litT, distT;
        if (type === 1) {
          const lit = new Array(288);
          for (let i = 0; i < 288; i++) {
            lit[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
          }
          litT = table(lit);
          distT = table(new Array(32).fill(5));
        } else {
          const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          if (hlit > 288 || hdist > 32) return null;
          const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
          const cl = new Array(19).fill(0);
          for (let i = 0; i < hclen; i++) cl[ORDER[i]] = bits(3);
          const clT = table(cl);
          const lengths = new Array(hlit + hdist).fill(0);
          for (let i = 0; i < lengths.length;) {
            const sym = decode(clT);
            if (sym < 16) lengths[i++] = sym;
            else if (sym === 16) {
              if (!i) return null;
              const prev = lengths[i - 1];
              let rep = 3 + bits(2);
              if (i + rep > lengths.length) return null;
              while (rep-- > 0) lengths[i++] = prev;
            } else {
              const rep = sym === 17 ? 3 + bits(3) : 11 + bits(7);
              if (i + rep > lengths.length) return null;
              i += rep; /* lengths already zero */
            }
          }
          if (!lengths[256]) return null; /* no end-of-block code */
          litT = table(lengths.slice(0, hlit));
          distT = table(lengths.slice(hlit));
        }
        for (;;) {
          const sym = decode(litT);
          if (sym < 256) {
            if (outLen >= expected) return null;
            out[outLen++] = sym;
          } else if (sym === 256) break;
          else {
            if (sym > 285) return null;
            const len = LEN_BASE[sym - 257] + bits(LEN_EXTRA[sym - 257]);
            const dsym = decode(distT);
            if (dsym > 29) return null;
            const dist = DIST_BASE[dsym] + bits(DIST_EXTRA[dsym]);
            if (dist > windowSize || dist > outLen ||
                outLen + len > expected) return null;
            for (let i = 0; i < len; i++) {
              out[outLen] = out[outLen - dist];
              outLen++;
            }
          }
        }
      } else return null; /* reserved block type */
      if (last) break;
    }
    /* Adler-32 follows at the next byte boundary, exactly at EOF. */
    bitBuf = 0; bitCnt = 0;
    if (outLen !== expected || pos + 4 !== idat.length) return null;
    let a = 1, b = 0;
    for (let i = 0; i < outLen; i++) {
      a = (a + out[i]) % 65521;
      b = (b + a) % 65521;
    }
    const want = ((b << 16) | a) >>> 0;
    const got = ((idat[pos] << 24) | (idat[pos + 1] << 16) |
      (idat[pos + 2] << 8) | idat[pos + 3]) >>> 0;
    return want === got ? out : null;
  } catch (err) { return null; }
}
/* v32: inflate the concatenated IDAT and require the exact
   scanline payload for the IHDR geometry (Adam7 passes included),
   with a legal filter byte (0-4) on every row. v31 stopped at CRC
   + zlib header, so garbage deflate bytes with a crafted CRC were
   served over the good icon and cached. v33: where
   DecompressionStream is unavailable (or its constructor throws)
   the built-in inflateZlib above runs the same checks instead of
   waving the IDAT through. */
async function pngDataOk(buf, parts) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const w = dv.getUint32(16), h = dv.getUint32(20);
  const bitDepth = buf[24], colorType = buf[25];
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) return false;
  const rows = [];
  const passes = buf[28] === 1
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
       [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];
  let expected = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const row = Math.ceil(pw * channels * bitDepth / 8);
    for (let i = 0; i < ph; i++) rows.push(row);
    expected += ph * (1 + row);
  }
  const idat = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) { idat.set(p, off); off += p.length; }
  const filtersOk = (raw) => {
    let o = 0;
    for (const row of rows) {
      if (raw[o] > 4) return false;
      o += 1 + row;
    }
    return true;
  };
  let ds = null;
  if (typeof DecompressionStream !== 'undefined') {
    try { ds = new DecompressionStream('deflate'); } catch (err) { ds = null; }
  }
  /* v34: DecompressionStream only for the full 32KB window every
     real icon declares (CINFO 7). A smaller/invalid CINFO goes to
     the built-in inflate, which bounds match distances by the
     declared window — whether a given engine's DS enforces that
     bound itself is not something to depend on. A valid
     small-window stream still passes, via inflateZlib. */
  if (!ds || (idat[0] >> 4) !== 7) {
    const raw = inflateZlib(idat, expected);
    return !!raw && filtersOk(raw);
  }
  const writer = ds.writable.getWriter();
  /* v34: abandoning the read must also abort the write side.
     Cancelling only the reader left the writer (and its pending
     write of the whole IDAT) to settle on its own; abort is
     fire-and-forget, its rejection swallowed like reader.cancel. */
  const abortWriter = () => {
    try {
      const p = writer.abort();
      if (p && p.catch) p.catch(() => {});
    } catch (err) { /* already closed/errored */ }
  };
  /* v33: a write-side error (trailing junk after the zlib stream,
     bad Adler) can surface here while the reader still delivers
     the full expected payload; swallowing it passed such IDATs. */
  let writeErr = false;
  const written = writer.write(idat)
    .then(() => writer.close()).catch(() => { writeErr = true; });
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > expected) {
        abortWriter();
        try { reader.cancel().catch(() => {}); } catch (err) { /* closed */ }
        return false;
      }
      chunks.push(value);
    }
  } catch (err) { abortWriter(); return false; } /* corrupt deflate / bad Adler */
  await written;
  if (writeErr || total !== expected) return false;
  const raw = new Uint8Array(total);
  off = 0;
  for (const c of chunks) { raw.set(c, off); off += c.length; }
  return filtersOk(raw);
}
/* A captive portal answering 200 text/html (or a 204) must never
   overwrite a known-good entry: only a plausible app file may write.
   Status 200, non-empty body, and a content-type matching the canonical
   key (a missing type is not a pass: portal bodies often omit it).
   Non-HTML bodies must not be markup, a manifest must be a JSON object,
   and the shell must carry the CASTLINE title plus this version's
   ?v=34 code references (stale-shell version skew, see header). */
async function plausible(key, res, allowRedir) {
  if (!res || res.status !== 200 || (res.redirected && !allowRedir)) return false;
  /* Exact media type (parameters stripped): substring matching let a
     spoofed 'text/html; x=text/css' pass as CSS. */
  const type = (res.headers && res.headers.get && res.headers.get('content-type') || '')
    .toLowerCase().split(';')[0].trim();
  const path = new URL(key, self.location.href).pathname;
  const want = path.endsWith('.css') ? ['text/css']
    : path.endsWith('.js') ? ['text/javascript', 'application/javascript',
        'text/ecmascript', 'application/ecmascript', 'application/x-javascript']
    : path.endsWith('.png') ? ['image/png']
    : path.endsWith('.webmanifest') ? ['application/manifest+json', 'application/json']
    : path.endsWith('.csv') ? ['text/csv', 'application/csv', 'text/plain']
    : ['text/html'];
  if (!want.includes(type)) return false;
  /* v31: size cap per kind (real files: manifest 0.8KB, shell 13KB,
     CSS 41KB, app.js 100KB, largest icon 97KB). A declared length
     over cap rejects before any body read; readCapped enforces the
     same cap on chunked bodies. */
  const cap = path.endsWith('.webmanifest') ? 65536 : 1048576;
  const declared = Number(res.headers && res.headers.get &&
    res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > cap) return false;
  try {
    if (path.endsWith('.png')) {
      const buf = await readCapped(res, cap);
      if (!buf) return false;
      const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
      if (buf.length < 45 || !sig.every((b, i) => buf[i] === b)) return false;
      /* v25: IHDR dims must match filename size + IEND trailer, so a
         truncated/wrong icon cannot poison the cache. */
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const w = dv.getUint32(16), h = dv.getUint32(20);
      /* Dimension from the basename only: a scope path containing
         '512'/'192' (e.g. /512/castline/) must not make a genuine
         192px icon look like a wrong-size 512px one. */
      const base = path.split('/').pop();
      const wantDim = base.includes('512') ? 512 : base.includes('192') ? 192
        : base.includes('apple-touch') ? 180 : base.includes('favicon-32') ? 32
        : base.includes('favicon-16') ? 16 : null;
      if (wantDim && (w !== wantDim || h !== wantDim)) return false;
      /* v30: signature+IHDR+IEND alone passed a 60-byte fake with no
         image data at all. Walk the chunk list: IHDR first (len 13),
         at least one IDAT, IEND last exactly at EOF.
         v31: an empty/garbage IDAT (or a bad chunk CRC) still passed
         and was served over the good icon. Every chunk CRC must
         verify, IDAT must carry bytes, and the first IDAT must open
         a zlib stream (deflate CMF + FCHECK), as every real icon
         does.
         v32: IHDR geometry must be a legal PNG combination, PLTE
         must be present exactly where the colour type requires it,
         no duplicate IHDR / unknown critical chunk / split IDAT
         run, and the IDAT must inflate to the exact scanlines
         (pngDataOk) — garbage deflate under a crafted CRC passed. */
      const bitDepth = buf[24], colorType = buf[25];
      const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8],
        4: [8, 16], 6: [8, 16] }[colorType];
      if (!depths || !depths.includes(bitDepth) ||
          buf[26] !== 0 || buf[27] !== 0 || buf[28] > 1) return false;
      let off = 8, idatBytes = 0, zlibOk = false;
      let sawPlte = false, sawIdat = false, idatEnded = false;
      const idatParts = [];
      while (off + 12 <= buf.length) {
        const len = dv.getUint32(off);
        const type = String.fromCharCode(buf[off + 4], buf[off + 5], buf[off + 6], buf[off + 7]);
        if (off === 8 && (type !== 'IHDR' || len !== 13)) return false;
        if (off > 8 && type === 'IHDR') return false;
        if (!/^[A-Za-z]{4}$/.test(type)) return false;
        if (type[0] >= 'A' && type[0] <= 'Z' &&
            !['IHDR', 'PLTE', 'IDAT', 'IEND'].includes(type)) return false;
        if (off + 12 + len > buf.length) return false;
        if (crc32(buf, off + 4, off + 8 + len) !== dv.getUint32(off + 8 + len)) return false;
        if (type === 'PLTE') {
          /* v34: PLTE is at most one, before the first IDAT (even
             an empty one — hence sawIdat, not idatBytes), never on
             greyscale types 0/4, and 1..256 RGB entries capped by
             the bit depth (type 3 depth 1 allows 2 entries, not
             256; types 2/6 suggested palettes cap at 256). v33
             only noted presence, so a duplicate/late/oversized
             palette passed. Required-for-type-3 stays at IEND. */
          if (sawPlte || sawIdat || colorType === 0 || colorType === 4 ||
              len === 0 || len % 3 !== 0 ||
              len / 3 > Math.min(256, 1 << bitDepth)) return false;
          sawPlte = true;
        }
        if (type === 'IDAT') {
          if (idatEnded) return false;
          sawIdat = true;
          if (idatBytes === 0 && len >= 2) {
            const cmf = buf[off + 8], flg = buf[off + 9];
            zlibOk = (cmf & 0x0f) === 8 && ((cmf << 8) + flg) % 31 === 0;
          }
          idatBytes += len;
          idatParts.push(buf.subarray(off + 8, off + 8 + len));
        } else if (sawIdat && type !== 'IEND') idatEnded = true;
        off += 12 + len;
        if (type === 'IEND') {
          if (!(idatBytes > 0 && zlibOk && len === 0 && off === buf.length)) return false;
          if (colorType === 3 && !sawPlte) return false;
          if ((colorType === 0 || colorType === 4) && sawPlte) return false;
          return pngDataOk(buf, idatParts);
        }
      }
      return false;
    }
    const raw = await readCapped(res, cap);
    if (!raw) return false;
    const body = await new Response(raw).text();
    if (!body) return false;
    /* v26: markup body can never be js/css/csv/manifest, even when it
       embeds the sentinel keywords below (spoofed content-type). */
    if (want[0] !== 'text/html' && body.trimStart().startsWith('<')) return false;
    if (want[0] === 'text/html') {
      if (!body.includes('<title>CASTLINE')) return false;
      /* v32: bare substring refs passed inside an HTML comment on a
         shell with no stylesheet/script tags at all, which was then
         served over the good shell and cached. Require the real
         quoted href/src attribute forms the shell ships. */
      if (!body.includes('href="src/styles.css' + VQ + '"') ||
          !body.includes('<script src="src/data.js' + VQ + '"></script>') ||
          !body.includes('<script src="src/app.js' + VQ + '"></script>')) return false;
      if (!body.includes('</html>') || !body.includes('id="sheet"')) return false;
    } else if (path.endsWith('.webmanifest')) {
      const m = JSON.parse(body);
      /* v25: real name is 'CASTLINE — Cast Telemetry to Anti-Strat' */
      /* v29: a name+icons-only JSON (no start_url/scope/display, icon
         src pointing off-origin) passed and could overwrite the good
         manifest, breaking installability. Require the real shape:
         local asset icons whose sizes match their filenames. */
      /* v30: start_url/scope/id must stay local ('./...'): an absolute
         or protocol-relative value passed v29 and could repoint the
         installed app off-origin. Icon src is a plain local filename. */
      /* v31: './...' locality was not enough — './%2e%2e/evil/'
         resolves outside the app scope, './data/sample_casts.csv'
         as start_url installs a CSV, a 'CASTLINE — Verify your
         wallet' name/description spoofs the install prompt, and
         related_applications / scope_extensions / shortcuts /
         protocol_handlers members (unchecked) could repoint the
         installed app off-origin. Require the real identity
         exactly and reject those members outright. Icons must be
         the four real files, purpose consistent with the filename
         (an apple-touch icon claiming 512x512 passed before). */
      const ICONS = ['assets/castline-c-192-v4.png', 'assets/castline-c-512-v4.png',
        'assets/castline-c-maskable-192-v4.png', 'assets/castline-c-maskable-512-v4.png'];
      const banned = ['related_applications', 'scope_extensions', 'shortcuts',
        'protocol_handlers', 'file_handlers', 'share_target', 'screenshots',
        'display_override', 'launch_handler', 'handle_links', 'note_taking',
        'widgets', 'edge_side_panel', 'serviceworker'];
      /* v33: any non-empty subset of the real icons passed — a lone
         192 (no 512, no maskable) overwrote the good manifest and
         silently degraded installability, and arbitrary categories
         (['casino']) drifted the store identity. Require the full
         real icon set with exact purpose/type and the real
         categories, same exact-identity rule as name/display. */
      const iconSrcs = Array.isArray(m && m.icons)
        ? m.icons.map((i) => i && i.src) : [];
      if (!m || typeof m !== 'object' || Array.isArray(m) ||
          m.short_name !== 'CASTLINE' ||
          m.name !== 'CASTLINE — Cast Telemetry to Anti-Strat' ||
          m.start_url !== './' || m.scope !== './' ||
          (m.id !== undefined && m.id !== './') ||
          (m.description !== undefined &&
            m.description !== 'Evidence-driven tactical scouting: utility cast telemetry to anti-strat. Fictional sample data demo.') ||
          (m.theme_color !== undefined && m.theme_color !== '#070a10') ||
          (m.background_color !== undefined && m.background_color !== '#070a10') ||
          /* v32: display fullscreen/minimal-ui, a portrait lock, or
             rtl/non-en identity drift passed and overwrote the good
             manifest, changing the installed app. The real manifest
             is standalone / orientation any / ltr / en. */
          (m.orientation !== undefined && m.orientation !== 'any') ||
          (m.dir !== undefined && m.dir !== 'ltr') ||
          (m.lang !== undefined && m.lang !== 'en') ||
          m.prefer_related_applications === true ||
          banned.some((k) => m[k] !== undefined) ||
          m.display !== 'standalone' ||
          !Array.isArray(m.categories) || m.categories.length !== 2 ||
          !m.categories.includes('sports') ||
          !m.categories.includes('utilities') ||
          !Array.isArray(m.icons) || m.icons.length !== ICONS.length ||
          !ICONS.every((s) => iconSrcs.includes(s)) ||
          new Set(iconSrcs).size !== m.icons.length ||
          !m.icons.every((i) => i && ICONS.includes(i.src) &&
            i.type === 'image/png' &&
            typeof i.sizes === 'string' &&
            i.sizes === i.src.match(/-(192|512)-/)[1] + 'x' + i.src.match(/-(192|512)-/)[1] &&
            i.purpose === (i.src.includes('maskable') ? 'maskable' : 'any'))) return false;
    } else if (path.endsWith('.csv')) {
      const lines = body.split(/\r?\n/).filter((l) => l.trim());
      const head = (lines[0] || '').toLowerCase();
      if (lines.length < 2) return false;
      if (!((head.includes('opponent') && head.includes('cast_x')) || head.includes('eligible_rounds'))) return false;
    } else if (path.endsWith('.js')) {
      /* v25: late sentinel — truncated marker-bearing body rejected */
      if (path.endsWith('data.js')) {
        /* v26: real tail is `})(typeof window ... ? window : globalThis);`
           — the old '});' sentinel rejected the genuine file, so core
           install always failed and this worker never activated. */
        if (!body.includes('CASTLINE_FILTER') || !body.trimEnd().endsWith('globalThis);')) return false;
      } else if (!body.includes('serviceWorker') || !body.trimEnd().endsWith('})();')) return false;
    } else if (path.endsWith('.css')) {
      /* v29: --cast/.moreChip sit at 0.5%/28% of the real file, so a
         cleanly-truncated stylesheet (10.8KB of 38KB, ending at a rule
         boundary) passed, was served over the good cache and cached —
         losing every responsive/forced-colors/install rule appended
         later.
         v33: the <=300px block stopped being the last rule long ago
         (forced-colors, skip-link and the print block follow it), so
         truncation right after either <=300px block still passed and
         lost exactly those rules. Sentinel is now the real tail:
         skip-link/main focus rules, the print block, and the file's
         exact final rule — same pattern as the JS tails. Appending
         CSS means moving this sentinel, deliberately.
         v34: the one line break in that tail may be LF, CRLF, or
         lone CR — a stylesheet re-saved/served with Windows (or
         classic-Mac) endings is byte-different but the same
         complete file, and v33's literal '\n' rejected it, which
         at install fails the whole core. Still exactly one line
         break and the closing brace at EOF: truncation and
         appends after the tail reject as before. */
      if (!body.includes('--cast') || !body.includes('.moreChip') ||
          !body.includes('@media(max-width:300px)') ||
          !body.includes('.skipLink:focus{') ||
          !body.includes('main:focus{outline:none}') ||
          !body.includes('@media print{') ||
          !/footer\{color:#444\}(?:\r\n|\r|\n)\}$/.test(body.trimEnd())) return false;
    } else if (body.trimStart()[0] === '<') return false;
  } catch (err) { return false; }
  return true;
}
/* v25: body read raced against deadline — stalled body cannot defeat
   the timeout or hang install. Resolves true/false/'timeout'. */
function plausibleTimed(key, res, ms) {
  /* v26: clear the deadline timer once the body verdict lands.
     v30: canonical-path redirects are validated on content (see
     redirectOk); the shell path never reaches here redirected-ok. */
  let timer = null;
  return Promise.race([
    plausible(key, res, redirectOk(key, res)),
    new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); })
  ]).finally(() => { if (timer) clearTimeout(timer); });
}
self.addEventListener('install', (e) => {
  /* Validate before storing (addAll stored redirected/portal bodies
     unchecked): core is atomic — fetch+validate all, then put all, so
     a bad core fails install and the old SW keeps serving. */
  e.waitUntil((async () => {
    const c = await withTimeout(caches.open(CACHE), 10000);
    const ctrls = [];
    let core;
    try {
      core = await Promise.all(CORE.map(async (u) => {
        /* v26: abort + clearTimeout — a timed-out core fetch must not
           run on in the background, nor its timer outlive the race. */
        const ctrl = new AbortController();
        ctrls.push(ctrl);
        let timer = null;
        let res;
        try {
          res = await Promise.race([
            fetch(u, { cache: 'reload', signal: ctrl.signal }),
            new Promise((_, reject) => {
              timer = setTimeout(() => { ctrl.abort(); reject(new Error('core timeout: ' + u)); }, 10000);
            })
          ]);
        } finally { if (timer) clearTimeout(timer); }
        const key = new URL(u, self.location.href).href;
        /* Abort on a non-true verdict too: plausible can reject on
           headers alone without reading the body, and a body that
           stalled past the plausible deadline is still downloading. */
        if ((await plausibleTimed(key, res, 10000)) !== true) {
          ctrl.abort();
          throw new Error('implausible core: ' + u);
        }
        return [u, res];
      }));
    } catch (err) {
      /* Install failed atomically (nothing put yet): stop every core
         download still in flight instead of letting it run on. */
      for (const ctrl of ctrls) ctrl.abort();
      throw err;
    }
    for (const [u, res] of core) {
      /* Store a canonical redirect reconstructed, never redirected;
         the body was fully read by plausible, so this cannot stall.
         The put itself is deadline-bounded: a hanging put must fail
         install (old SW keeps serving), not hang the update forever. */
      const stored = res.redirected ? await reconstructed(res) : res;
      await withTimeout(c.put(u, stored), 10000);
    }
    await Promise.allSettled(OPTIONAL.map(async (u) => {
      /* Icons are version-named/immutable; manifests must not come stale
         from the HTTP cache. v24: 3s cap — one hanging icon must not
         block skipWaiting/activation of the whole update. */
      const key = new URL(u, self.location.href).href;
      /* v26: abort + clearTimeout + timedOut guard — previously the
         inner fetch/plausible/put ran on after the 3s race rejected,
         so a late optional put could land after activation and
         overwrite a fresher runtime write (install puts bypass the
         per-key write sequencing). */
      const ctrl = new AbortController();
      let timedOut = false;
      let timer = null;
      try {
        await Promise.race([
          (async () => {
            const res = u.endsWith('.png') ? await fetch(u, { signal: ctrl.signal })
              : await fetch(u, { cache: 'reload', signal: ctrl.signal });
            const verdict = timedOut ? false : await plausibleTimed(key, res, 3000);
            if (!timedOut && verdict === true) {
              /* v27: route the put through cachePut's per-key sequencing
                 (seq taken now, before any runtime fetch of this worker):
                 the race timeout cannot cancel a hanging c.put, so a late
                 install put previously landed after activation and could
                 overwrite a fresher runtime write. Queued in the chain,
                 it either lands first (runtime seq is newer and wins) or
                 is dropped by the writtenSeq guard. The body was just
                 validated above, so cachePut must not probe it again. */
              await cachePut(key, res, ++fetchSeq, true);
            } else {
              /* Implausible/timed-out optional: stop the download
                 instead of letting an unread body run on. */
              ctrl.abort();
            }
          })(),
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              timedOut = true; ctrl.abort(); reject(new Error('optional timeout'));
            }, 3000);
          })
        ]);
      } finally { if (timer) clearTimeout(timer); }
    }));
    /* A hanging/rejecting skipWaiting must not hang install: the
       worker then simply waits for old clients to close. */
    await withTimeout(self.skipWaiting(), 3500).catch(() => {});
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    /* v29: claim FIRST, clean up after, and never let cleanup block
       either. Previously a rejecting caches.delete() skipped preload
       AND clients.claim() entirely (open pages stayed on the old
       worker), deletes ran before claim (a page still controlled by
       the old worker could fetch against its just-deleted cache),
       and the 'castline-' prefix also matched a sibling app's
       'castline-foo' cache on the same origin. Only our own
       versioned caches (castline-v<N>) are retired. */
    try {
      if (self.registration && self.registration.navigationPreload) {
        /* Deadline-bounded: a hanging enable previously blocked
           clients.claim() below forever. */
        await withTimeout(self.registration.navigationPreload.enable(), 1000);
      }
    } catch (err) { /* preload is an optimisation, never a blocker */ }
    /* v31: claim and cleanup were the last unbounded lifecycle
       awaits — a hanging claim blocked cleanup and left the
       activate event unsettled forever (measured in harness).
       A timed-out claim/delete may still land later; both are
       idempotent and the delete targets only retired versions. */
    try { await withTimeout(self.clients.claim(), 3500); } catch (err) { /* next navigation still controlled */ }
    try {
      const keys = await withTimeout(caches.keys(), 2000);
      await Promise.allSettled(keys
        .filter((k) => /^castline-v\d+$/.test(k) && k !== CACHE)
        .map((k) => withTimeout(caches.delete(k), 2000)));
    } catch (err) { /* stale caches are harmless; retry next activation */ }
  })());
});
/* Match only inside our own cache: caches.match() searches every cache
   on the origin and could serve a sibling app's / stale version's file.
   Keys are canonical (see CANONICAL), so no ignoreSearch is needed and
   query variants can never mix into separate diverging entries. */
/* Serving the cached copy over a network response abandons that
   body: cancel it so an oversized/portal download actually stops
   (and the tee branch plausible() probed can finish cancelling)
   instead of buffering unread behind the cache hit. */
function discard(res) {
  try { if (res && res.body && res.body.cancel) res.body.cancel().catch(() => {}); }
  catch (err) { /* body already consumed/locked */ }
}
function cacheMatch(key) {
  /* Deadline-bounded: a hanging cache previously blocked the 5xx /
     timeout fallback response forever, network answer in hand. */
  return withTimeout(caches.open(CACHE).then((c) => c.match(key)), 2000)
    .catch(() => undefined);
}
/* Cache writes are sequenced per key by request START order and
   serialised through a per-key chain: a slow older fetch (e.g. one that
   timed out, served stale, and only later resolved in the background)
   must never overwrite a fresher entry written by a newer request.
   The clone is taken synchronously here, before the caller returns the
   original response to the page and its body is consumed. */
let fetchSeq = 0;
const writtenSeq = new Map();
const putChains = new Map();
function cachePut(key, res, seq, validated) {
  if (!res || res.status !== 200 ||
      (res.redirected && !redirectOk(key, res))) return Promise.resolve();
  /* Capture before cloning: the stored copy must be reconstructed
     whenever the network response was redirected, regardless of
     what the clone reports. */
  const wasRedirected = !!res.redirected;
  const copy = res.clone();
  const prev = putChains.get(key) || Promise.resolve();
  const task = prev.then(async () => {
    if (seq <= (writtenSeq.get(key) || 0)) return; /* newer write already landed */
    /* v26: timed verdict — a stalled body must not hang this key's
       put chain (and every later put/evict behind it) forever.
       Callers that already probed this exact response pass
       validated=true: re-probing re-read the whole body a second
       time (and a slow body could time out twice, ~7s of stall). */
    if (!validated && (await plausibleTimed(key, copy, 3500)) !== true) return; /* portal/204: keep known-good */
    /* Canonical redirect: store reconstructed, never redirected.
       Body already fully probed, so arrayBuffer cannot stall. The
       put is deliberately NOT deadline-bounded: abandoning it would
       let a late-landing older put overwrite a fresher write (the
       v27 sequencing guarantee); a hanging put blocks only this
       key's chain, never a response. */
    const stored = wasRedirected ? await reconstructed(copy) : copy;
    const c = await caches.open(CACHE);
    await c.put(key, stored);
    writtenSeq.set(key, seq);
  }).catch(() => {});
  putChains.set(key, task);
  return task;
}
/* Canonical 404/410 is a real deletion: evict so offline fails honestly
   instead of resurrecting the file. Same per-key sequencing as puts, so
   a slow older put cannot resurrect after eviction and a late older
   404 cannot delete a newer write. */
function cacheEvict(key, seq) {
  const prev = putChains.get(key) || Promise.resolve();
  const task = prev.then(async () => {
    if (seq <= (writtenSeq.get(key) || 0)) return;
    /* Not deadline-bounded, same sequencing reason as cachePut: a
       late-landing delete must never remove a fresher write. */
    const c = await caches.open(CACHE);
    if (c.delete) await c.delete(key);
    writtenSeq.set(key, seq);
  }).catch(() => {});
  putChains.set(key, task);
  return task;
}
/* Hanging network (captive portal / weak signal) must not block a
   navigation forever when a cached copy exists: race network vs 3.5s,
   serve cache on timeout, still refresh cache in background.
   Resolves {res, fromCache} — an explicit flag, never an expando on the
   Response — so callers can never re-put the stale timeout hit over the
   fresh background refresh. */
function fetchWithCacheTimeout(req, key, e, cacheable, seq) {
  const hitPromise = cacheMatch(key);
  /* Consume navigation preload when present (shell navigations only;
     it resolves undefined otherwise). A rejected/empty preload falls
     back to a plain fetch, so offline/portal handling is unchanged. */
  /* v26: two-arg then — the old .catch(() => fetch(req)) also caught
     a rejection from the fallback fetch itself, firing a second
     network request whenever preload resolved empty and fetch failed. */
  const network = (e && e.preloadResponse)
    ? e.preloadResponse.then((res) => res || fetch(req), () => fetch(req))
    : fetch(req);
  let timer = null;
  const timed = Promise.race([
    network.then((res) => { if (timer) clearTimeout(timer); return { res }; },
                 (err) => { if (timer) clearTimeout(timer); throw err; }),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ timeout: true }), 3500); })
  ]);
  return timed.then(async (out) => {
    if (out.timeout) {
      const hit = await hitPromise;
      if (hit) {
        /* Timeout background refresh obeys the same cacheable guard
           (non-canonical ?utm= must never overwrite the shell) and the
           same write sequencing as any other put. */
        if (cacheable) e.waitUntil(network.then((res) =>
          (res.status === 404 || res.status === 410) ? cacheEvict(key, seq) : cachePut(key, res, seq)).catch(() => {}));
        return { res: hit, fromCache: true };
      }
      return network.then((res) => ({ res, fromCache: false })); /* no cache: wait for real network */
    }
    return { res: out.res, fromCache: false };
  });
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.headers && req.headers.get && req.headers.get('range')) return; /* never cache 206 partials */
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; /* never cache cross-origin (fonts) */
  const scopePath = new URL('./', self.location.href).pathname;
  if (!url.pathname.startsWith(scopePath)) return; /* outside app scope */
  const rel = url.pathname.slice(scopePath.length);
  if (!Object.prototype.hasOwnProperty.call(CANONICAL, rel)) return; /* not an app path: untouched */
  const isShell = rel === '' || rel === 'index.html' || rel === 'index';
  /* Only the app-shell navigation is intercepted; a direct navigation to
     a code/asset file is the browser's business, not the cache's. Any
     other HTML page likewise goes to network untouched and can never
     overwrite the cached CASTLINE shell. */
  if (req.mode === 'navigate' && !isShell) return;
  const key = new URL(CANONICAL[rel], self.location.href).href;
  /* Only canonical URLs enter cache: arbitrary ?query variants must not
     bloat/overwrite the shell cache (fallback above still uses the
     canonical key, so they work offline). Code writes only on the exact
     ?v=34 URL: an unversioned code response may be stale HTTP-cache
     content and must never overwrite the canonical entry. */
  const isCode = rel.startsWith('src/');
  const cacheable = url.search === VQ || (!url.search && !isCode);
  const seq = ++fetchSeq;
  const network = fetchWithCacheTimeout(req, key, e, cacheable, seq).then(async ({ res, fromCache }) => {
    /* v32: a redirect chain landing back on the request URL itself
       (query-strip round trip) must not 302 to itself forever —
       serve that final body reconstructed. Any other final URL
       keeps the clean-redirect behaviour below. */
    const shellRedirect = () => res.url === req.url
      ? reconstructed(res, true) : Response.redirect(res.url, 302);
    /* v27: host redirects /index.html -> ./ : plausible() rejects every
       redirected response, so the stale-shell branch below misread the
       fresh redirected shell as stale and served the cached shell at the
       /index.html URL forever (the clean-redirect at the bottom was
       unreachable whenever a cache hit existed). Redirect first. */
    if (!fromCache && isShell && res.ok && res.redirected && res.url) {
      return shellRedirect();
    }
    /* v27: a 204 shell is a blank page, never a portal login: serve the
       cached shell like the subresource 204 branch below does. */
    if (!fromCache && isShell && res.status === 204) {
      const hit = await cacheMatch(key);
      if (hit) { discard(res); return hit; }
    }
    /* Plausible verdict for this response, reused by cachePut below
       so the body is probed once, not twice. 'timeout' is neither
       true nor false: cachePut re-probes in the background, giving a
       slow-but-valid body a second window to become cacheable. */
    let verdict;
    if (!fromCache && res.ok && isShell) {
      /* v25: stale CASTLINE shell (title, wrong refs) -> cached shell;
         portal (no title) still served for login.
         v27: only a false verdict is stale — a plausible timeout is a
         slow-but-valid shell, not evidence of staleness. */
      verdict = await plausibleTimed(key, res, 3500);
      if (verdict === false) {
        let isStale = false;
        let timer = null;
        try {
          /* v33: capped probe — clone().text() read the whole body
             unbounded (the 500ms race does not cancel the read), so
             a multi-MB portal body that plausible had just rejected
             for size was buffered whole in the worker anyway. The
             title sits in the head; 256KB is generous for it, and a
             miss only means the portal page is served, never cached
             (verdict===false already blocks the cachePut). */
          const raw = await Promise.race([readCapped(res, 262144, true),
            new Promise((r) => { timer = setTimeout(() => r(null), 500); })]);
          isStale = !!raw &&
            (await new Response(raw).text()).includes('<title>CASTLINE');
        } catch (err) { /* portal */ } finally { if (timer) clearTimeout(timer); }
        if (isStale) { const hit = await cacheMatch(key); if (hit) { discard(res); return hit; } }
      }
    }
    if (!isShell && !fromCache && res.status === 204) {
      const hit = await cacheMatch(key);
      if (hit) { discard(res); return hit; }
    } else if (!isShell && !fromCache && res.ok) {
      /* v24: implausible subresource (portal HTML/empty) — serve the
         known-good cache instead of a dead app; shell navigation is
         exempt so a portal login page can still be reached.
         v27: a plausible timeout (slow-but-valid body, headers already
         beat the fetch timeout) is not implausible — serve the fresh
         network response instead of discarding it for stale cache. */
      /* v30: canonical-path redirect is fresh content, not implausible:
         serve it and let cachePut store it reconstructed. */
      verdict = await plausibleTimed(key, res, 3500);
      if (verdict === false) {
        const hit = await cacheMatch(key);
        if (hit) { discard(res); return hit; }
      }
    }
    /* v29: an unfollowed 3xx reaching here (304, or 301/302 without a
       Location — fetch follows real redirects) is a malformed/blank
       answer, never a page: serve the cached copy when one exists.
       A subresource 401/403/429 (portal/WAF/rate-limit) likewise
       must not kill a working app when a known-good copy exists;
       the shell keeps returning those as-is so a portal login page
       stays reachable, and a real deletion is still 404/410 below. */
    if (!fromCache && res.status >= 300 && res.status < 400) {
      const hit = await cacheMatch(key);
      if (hit) { discard(res); return hit; }
    } else if (!isShell && !fromCache &&
        (res.status === 401 || res.status === 403 || res.status === 429)) {
      const hit = await cacheMatch(key);
      if (hit) { discard(res); return hit; }
    }
    if (res.status >= 500) {
      /* A 5xx must not replace a working cached copy. 404/4xx below
         is a real answer and is returned untouched (R2). A redirected
         5xx shell with no cached copy still cannot serve the
         navigation as-is: hand back the clean redirect so the
         browser re-requests the final URL and sees its real 5xx. */
      const hit = await cacheMatch(key);
      if (hit) { discard(res); return hit; }
      if (isShell && res.redirected && res.url) return shellRedirect();
      return res;
    }
    if (cacheable && !fromCache && (res.status === 404 || res.status === 410)) e.waitUntil(cacheEvict(key, seq));
    /* verdict===false is already known implausible: never queue a
       cachePut that would only re-probe the body to rediscover it. */
    else if (res.ok && cacheable && !fromCache && verdict !== false) {
      e.waitUntil(cachePut(key, res, seq, verdict === true));
    }
    /* Host redirects /index.html -> ./ : a redirected response cannot
       serve a navigation, so hand the browser a clean redirect. */
    if (isShell && res.redirected && res.url) return shellRedirect();
    return res;
  }).catch(async () => (await cacheMatch(key)) || Response.error());
  e.waitUntil(network.catch(() => {}));
  e.respondWith(network);
});
