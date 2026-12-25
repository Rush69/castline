/* CASTLINE app: renders markers, cards, KPIs and inspector from CASTLINE_DATA.
   Filters/tabs/landing toggle are fully data-driven. Sample data only. */
(function () {
  'use strict';
  /* v23 corrupt-data boundary: a payload field may be a throwing getter
     or a Proxy (not just JSON junk). Every payload read goes through
     safeGet/trySlice and records/plays are snapshotted into plain
     objects before rendering, so one poisoned field degrades to
     hidden/fallback evidence instead of crashing the whole shell.
     Read-time accessors only: mutating the payload crashed on frozen
     data (strict mode), so normalisation is done at every read. */
  /* v25: UNREADABLE sentinel — a throwing getter is NOT an absent field. */
  var UNREADABLE = { unreadable: true };
  function safeGet(o, k) { try { return o == null ? undefined : o[k]; } catch (e) { return UNREADABLE; } }
  function safeIsArray(v) { try { return Array.isArray(v); } catch (e) { return false; } }
  function trySlice(v, limit) {
    /* v24: per-index safeGet — one throwing-getter element degrades to
       undefined (dropped downstream), not the whole array to [].
       v26: callers that only read a few entries (badge/anchor/steps/
       key segments) pass a small limit so a 100k-entry corrupt array
       is not copied on every snapshot/render. */
    try {
      if (!safeIsArray(v)) return null;
      var len = v.length;
      if (typeof len !== 'number' || !isFinite(len) || len < 0) return null;
      var out = [], cap = Math.min(Math.floor(len), limit || 100000);
      for (var i = 0; i < cap; i++) out.push(safeGet(v, i));
      return out;
    } catch (e) { return null; }
  }
  var rawData = safeGet(window, 'CASTLINE_DATA');
  var DATA = rawData && typeof rawData === 'object' ? rawData : {};
  var rawFilter = safeGet(window, 'CASTLINE_FILTER');
  var filterRecords = typeof rawFilter === 'function' ? rawFilter
    : function (records) { return safeIsArray(records) ? records : []; };
  function dataRecords() { return trySlice(safeGet(DATA, 'records')) || []; }
  function dataPlays() { return trySlice(safeGet(DATA, 'plays')) || []; }
  function dataMeta() {
    var m = safeGet(DATA, 'meta');
    return m && typeof m === 'object' && !safeIsArray(m) ? m : {};
  }
  function dataList(k) { return trySlice(safeGet(DATA, k)) || []; }
  var RECORD_FIELDS = ['id', 'kind', 'opponent', 'map', 'side', 'phase', 'utility',
    'title', 'phaseTag', 'n', 'denom', 'denominator_source', 'x', 'y', 'lx', 'ly',
    'glyph', 'timing', 'target', 'confidence', 'desc', 'cue', 'play', 'steps'];
  /* Display strings are capped at snapshot: one corrupt 200k-char title
     otherwise copies into card + marker aria + inspector on every render
     (route/arrow/steps-count caps already existed; the strings did not).
     Scope/kind labels over the cap are unreadable, not truncated — a
     truncated label could merge two distinct combos, an excluded record
     cannot present another combo's evidence. Legit ETL labels are short. */
  function capDisplay(v, limit) {
    return typeof v === 'string' && v.length > limit ? v.slice(0, limit - 1) + '…' : v;
  }
  function capScope(v) {
    return typeof v === 'string' && v.length > 1024 ? UNREADABLE : v;
  }
  function snapshotRecord(r) {
    if (!r || typeof r !== 'object') return null;
    var o = {};
    RECORD_FIELDS.forEach(function (k) { o[k] = safeGet(r, k); });
    ['opponent', 'map', 'side', 'phase', 'utility', 'kind'].forEach(function (k) { o[k] = capScope(o[k]); });
    ['title', 'phaseTag', 'timing', 'target', 'confidence', 'desc', 'cue'].forEach(function (k) {
      o[k] = capDisplay(o[k], 4096);
    });
    o.glyph = capDisplay(o.glyph, 64);
    if (safeIsArray(o.steps)) {
      o.steps = (trySlice(o.steps, 64) || []).map(function (s) { return capDisplay(s, 512); });
    }
    return o;
  }
  var PLAY_FIELDS = ['id', 'tendencyId', 'title', 'route', 'arrow', 'badge', 'anchor',
    'opponent', 'map', 'side'];
  function snapshotPlay(p) {
    if (!p || typeof p !== 'object') return null;
    var o = {};
    PLAY_FIELDS.forEach(function (k) { o[k] = safeGet(p, k); });
    ['opponent', 'map', 'side'].forEach(function (k) { o[k] = capScope(o[k]); });
    o.title = capDisplay(o.title, 4096);
    if (safeIsArray(o.badge)) o.badge = trySlice(o.badge, 2) || []; /* v26: only [x,y] read */
    if (safeIsArray(o.anchor)) o.anchor = trySlice(o.anchor, 2) || [];
    return o;
  }
  function kindOf(r) {
    var k = safeGet(r, 'kind');
    if (k === UNREADABLE) return '__unreadable';
    /* v26: kind canonicalises like every other scope field — a
       zero-width/fullwidth 'operator' variant was not an operator. */
    return typeof k === 'string' ? foldCase(scopeText(k)) : '';
  }
  /* Scope canonicalisation (v23): ETL labels are whitespace-collapsed,
     side/utility/phase canonical-cased. A payload variant
     (' defense ', 'SMOKE', 'early 0-20s', padded opponent) is the same
     scope, not a silently empty combo.
     v26: align with the ETL _fold grouping (NFKC, dash/apostrophe/
     underscore and Cyrillic/Greek lookalike folds) — v25 NFC-only
     diverged, so a fullwidth/underscore variant the ETL groups as
     one label silently emptied the combo here. Comparison folds case
     too (scopeFold, ETL grouping is case-insensitive); display keeps
     scopeText casing. Invisible set is the full Cf class the ETL
     rejects (incl. U+00AD/U+034F/U+3164/tag chars; bidi isolates
     U+2066-2069/U+061C/U+180E were already covered in v25). */
  var CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\ufff9-\ufffb\u{110bd}\u{110cd}\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0001}\u{e0020}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;
  var SKELETON = {
    '\u2c6d': 'A', '\u1c80': 'b', '\u1c82': 'o', '\u1c83': 'c', '\u1c84': 't', '\u1c85': 't', '\u0191': 'F', '\ua7ac': 'G', '\ua7ae': 'I', '\u037f': 'J', '\u01a6': 'R', '\u0410': 'A', '\u0430': 'a', '\u0391': 'A', '\u03b1': 'a', '\u1d00': 'a',
    '\u0251': 'a', '\u0531': 'A', '\u0561': 'a', '\u0412': 'B', '\u0432': 'b',
    '\u0392': 'B', '\u03b2': 'b', '\u0299': 'b', '\u0421': 'C', '\u0441': 'c',
    '\u03f2': 'c', '\u1d04': 'c', '\u04ab': 'c', '\u04aa': 'C', '\u03c2': 'c',
    '\u1d05': 'd', '\u0415': 'E', '\u0435': 'e', '\u0395': 'E', '\u03b5': 'e',
    '\u1d07': 'e', '\u0454': 'e', '\u0404': 'E', '\u04d9': 'e', '\u04d8': 'E',
    '\u0535': 'E', '\u0565': 'e', '\ua730': 'f', '\u03dd': 'f', '\u03dc': 'F',
    '\u0556': 'F', '\u0586': 'f', '\u0192': 'f', '\u0262': 'g', '\u0261': 'g',
    '\u041d': 'H', '\u043d': 'h', '\u04ba': 'H', '\u04bb': 'h', '\u0397': 'H',
    '\u029c': 'h', '\u0540': 'H', '\u0570': 'h', '\u0406': 'I', '\u0456': 'i',
    '\u0399': 'I', '\u03b9': 'i', '\u026a': 'i', '\u04c0': 'I', '\u04cf': 'i',
    '\u053b': 'I', '\u056b': 'i', '\u0408': 'J', '\u0458': 'j', '\u1d0a': 'j',
    '\u03f3': 'j', '\u041a': 'K', '\u043a': 'k', '\u039a': 'K', '\u03ba': 'k',
    '\u1d0b': 'k', '\u053f': 'K', '\u056f': 'k', '\u029f': 'l', '\u053c': 'L',
    '\u056c': 'l', '\u041c': 'M', '\u043c': 'm', '\u039c': 'M', '\u1d0d': 'm',
    '\u0544': 'M', '\u0574': 'm', '\u039d': 'N', '\u03b7': 'n', '\u0274': 'n',
    '\u043f': 'n', '\u041f': 'N', '\u03c0': 'n', '\u0546': 'N', '\u0576': 'n',
    '\u0578': 'n', '\u041e': 'O', '\u043e': 'o', '\u039f': 'O', '\u03bf': 'o',
    '\u0555': 'O', '\u0585': 'o', '\u1d0f': 'o', '\u0420': 'P', '\u0440': 'p',
    '\u03a1': 'P', '\u03c1': 'p', '\u1d18': 'p', '\u054a': 'P', '\u057a': 'p',
    '\ua7af': 'q', '\u0280': 'r', '\u0433': 'r', '\u03b3': 'r', '\u0405': 'S',
    '\u0455': 's', '\ua731': 's', '\u017f': 's', '\u0422': 'T', '\u0442': 't',
    '\u03a4': 'T', '\u03c4': 't', '\u1d1b': 't', '\u04ad': 't', '\u04ac': 'T',
    '\u057f': 't', '\u03bc': 'u', '\u03c5': 'u', '\u1d1c': 'u', '\u054d': 'U',
    '\u057d': 'u', '\u0548': 'U', '\u03bd': 'v', '\u1d20': 'v', '\u0475': 'v',
    '\u0474': 'V', '\u054e': 'V', '\u057e': 'v', '\u03c9': 'w', '\u1d21': 'w',
    '\u0425': 'X', '\u0445': 'x', '\u03a7': 'X', '\u03c7': 'x', '\u04b3': 'x',
    '\u04b2': 'X', '\u0423': 'Y', '\u0443': 'y', '\u03a5': 'Y', '\u028f': 'y',
    '\u04ae': 'Y', '\u04af': 'y', '\u0396': 'Z', '\u1d22': 'z' };
  function cleanText(v) { return String(v).replace(/[\u115f\u1160\u2800\u3164\uffa0]/g, ' ').replace(CONTROL_RE, ''); }
  /* Bounded label cache: the same opponent/map/side/phase/utility
     strings repeat across every record and render, and NFKC +
     skeleton folding per record per surface was the linear constant
     behind slow large-payload renders. Pure function, safe to cache. */
  var scopeCache = typeof Map !== 'undefined' ? new Map() : null;
  function scopeText(v) {
    if (v === UNREADABLE) return v;
    if (typeof v !== 'string') return v;
    if (scopeCache && v.length <= 1024 && scopeCache.has(v)) return scopeCache.get(v);
    /* v28: mirror the ETL _fold order exactly — braille blank is a
       space, dash/quote primes fold BEFORE NFKC (U+00B4 NFKC-expands
       to space+combining acute, so folding after split "Team´s"),
       then NFKC, underscore, full lookalike skeleton. The v27 subset
       (32 skeleton chars, only U+2019/U+02BC quotes) split labels
       the ETL groups: Cyrillic/Greek/small-cap lookalikes beyond the
       subset, left/double quotes, backtick/acute. */
    var t = cleanText(v).replace(/\u2800/g, ' ')
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .replace(/[\u2018\u2019\u201a\u201b\u02bc\u02b9\u2032\u2035`\u00b4\u0374\u1fef\u1ffd]/g, "'")
      .replace(/[\u201c\u201d\u201e\u201f\u2033\u2036]/g, '"');
    t = t.replace(/\u03f9/g, 'c'); /* v32: capital lunate sigma, ETL parity (NFKC would make it Sigma) */
    try { t = t.normalize('NFKC'); } catch (e) { /* lone surrogates: keep as-is */ }
    t = t.replace(/[\u2010-\u2015\u2212]/g, '-')
      .replace(/[\u2018\u2019\u201a\u201b\u02bc\u02b9\u2032\u2035`\u00b4\u0374\u1fef\u1ffd]/g, "'")
      .replace(/_/g, ' '); /* v32: compat dash/quote forms NFKC creates, ETL parity */
    t = t.replace(/[\u017f\u0192\u0251\u0261\u0262\u026a\u0274\u0280\u028f\u0299\u029c\u029f\u0391\u0392\u0395\u0396\u0397\u0399\u039a\u039c\u039d\u039f\u03a1\u03a4\u03a5\u03a7\u03b1\u03b2\u03b3\u03b5\u03b7\u03b9\u03ba\u03bc\u03bd\u03bf\u03c0\u03c1\u03c2\u03c4\u03c5\u03c7\u03c9\u03dc\u03dd\u03f2\u03f3\u0404\u0405\u0406\u0408\u0410\u0412\u0415\u041a\u041c\u041d\u041e\u041f\u0420\u0421\u0422\u0423\u0425\u0430\u0432\u0433\u0435\u043a\u043c\u043d\u043e\u043f\u0440\u0441\u0442\u0443\u0445\u0454\u0455\u0456\u0458\u0474\u0475\u04aa\u04ab\u04ac\u04ad\u04ae\u04af\u04b2\u04b3\u04ba\u04bb\u04c0\u04cf\u04d8\u04d9\u0531\u0535\u053b\u053c\u053f\u0540\u0544\u0546\u0548\u054a\u054d\u054e\u0555\u0556\u0561\u0565\u056b\u056c\u056f\u0570\u0574\u0576\u0578\u057a\u057d\u057e\u057f\u0585\u0586\u1d00\u1d04\u1d05\u1d07\u1d0a\u1d0b\u1d0d\u1d0f\u1d18\u1d1b\u1d1c\u1d20\u1d21\u1d22\ua730\ua731\ua7af\u2c6d\u1c80\u1c82\u1c83\u1c84\u1c85\u0191\ua7ac\ua7ae\u037f\u01a6]/g,
      function (c) { return SKELETON[c]; });
    t = t.trim().replace(/\s+/g, ' ');
    if (scopeCache && v.length <= 1024 && t.length <= 2048 && scopeCache.size < 4096) scopeCache.set(v, t); /* NFKC expansion (\ufdfa x1024 -> ~18k) must not fill the cache with huge values */
    return t;
  }
  /* Python str.casefold() parity for the folds toLowerCase misses:
     ß/ẞ -> ss (ETL groups Straße/Strasse), long s ſ -> s, and the ETL's Turkish İ/ı -> i (JS lowercases
     İ to i+combining dot, which never equals plain i). */
  function foldCase(t) {
    return t.replace(/[\u1c81\u1c86\u1c87\u1c88]/g, function (c) {
        return { '\u1c81': '\u0434', '\u1c86': '\u044a', '\u1c87': '\u0463', '\u1c88': '\ua64b' }[c];
      })
      .replace(/\u0130/g, 'i').replace(/\u0131/g, 'i')
      .replace(/[\u00df\u1e9e]/g, 'ss')
      /* v31: casefold decomposes \u01f0/\u1e96-\u1e99/\u1ff6 where JS
         lowercase keeps them composed, and casefolds \u03a3 to \u03c3
         even word-finally where toLowerCase gives \u03c2 — both split
         labels the ETL groups (literal \u03c2 already skeleton-folds
         to 'c' in scopeText, so the post-lowercase fold is safe). */
      .replace(/[\u01f0\u1e96\u1e97\u1e98\u1e99\u1ff6]/g, function (c) {
        return { '\u01f0': 'j\u030c', '\u1e96': 'h\u0331', '\u1e97': 't\u0308',
          '\u1e98': 'w\u030a', '\u1e99': 'y\u030a', '\u1ff6': 'w\u0342' }[c];
      })
      /* v33: dialytika capitals expand before lowercase, as in
         the ETL: \u03ab -> y+0308 (capital shape) vs \u03cb ->
         u+0308 below; toLowerCase first would merge them. */
      .replace(/[\u03aa\u03ab]/g, function (c) {
        return c === '\u03aa' ? 'i\u0308' : 'y\u0308';
      })
      .replace(/\u017f/g, 's').toLowerCase().replace(/\u03c2/g, '\u03c3')
      /* v33: remaining casefold-full expansions toLowerCase misses —
         Greek ypogegrammeni/polytonic (\u0345, \u0390/\u03b0, \u1f50-\u1f56,
         \u1f80-\u1faf, \u1fb2-\u1ff7 perispomeni/dialytika forms) and
         Cherokee, whose casefold maps both cases to the uppercase
         block while toLowerCase maps to the small block. Applied
         after toLowerCase so capital prosgegrammeni forms lower to
         the small forms mapped here. Expansion products are
         skeleton-folded, matching the ETL expansion-before-skeleton
         order: \u1fb3 folds to 'ai' like plain \u03b1\u03b9, while
         \u1fc6 folds to n+0342, split from \u0397+0342 (h+0342). */
      .replace(/[\u0345\u0390\u03b0\u03ca\u03cb\u13f8-\u13fd\u1f50\u1f52\u1f54\u1f56\u1f80-\u1f87\u1f90-\u1f97\u1fa0-\u1fa7\u1fb2-\u1fb4\u1fb6\u1fb7\u1fc2-\u1fc4\u1fc6\u1fc7\u1fd2\u1fd3\u1fd6\u1fd7\u1fe2-\u1fe4\u1fe6\u1fe7\u1ff2-\u1ff4\u1ff7\uab70-\uabbf]/g, function (c) {
        var cp = c.charCodeAt(0);
        if (cp >= 0x1f80 && cp <= 0x1f87) return String.fromCharCode(0x1f00 + cp - 0x1f80) + 'i';
        if (cp >= 0x1f90 && cp <= 0x1f97) return String.fromCharCode(0x1f20 + cp - 0x1f90) + 'i';
        if (cp >= 0x1fa0 && cp <= 0x1fa7) return String.fromCharCode(0x1f60 + cp - 0x1fa0) + 'i';
        if (cp >= 0xab70 && cp <= 0xabbf) return String.fromCharCode(0x13a0 + cp - 0xab70);
        if (cp >= 0x13f8 && cp <= 0x13fd) return String.fromCharCode(0x13f0 + cp - 0x13f8);
        return { '\u0345': 'i', '\u0390': 'i\u0308\u0301', '\u03ca': 'i\u0308', '\u03cb': 'u\u0308', '\u03b0': 'u\u0308\u0301',
          '\u1f50': 'u\u0313', '\u1f52': 'u\u0313\u0300', '\u1f54': 'u\u0313\u0301',
          '\u1f56': 'u\u0313\u0342', '\u1fb2': '\u1f70i', '\u1fb3': 'ai',
          '\u1fb4': '\u03aci', '\u1fb6': 'a\u0342', '\u1fb7': 'a\u0342i',
          '\u1fc2': '\u1f74i', '\u1fc3': 'ni', '\u1fc4': '\u03aei',
          '\u1fc6': 'n\u0342', '\u1fc7': 'n\u0342i', '\u1fd2': 'i\u0308\u0300',
          '\u1fd3': 'i\u0308\u0301', '\u1fd6': 'i\u0342', '\u1fd7': 'i\u0308\u0342',
          '\u1fe2': 'u\u0308\u0300', '\u1fe3': 'u\u0308\u0301', '\u1fe4': 'p\u0313',
          '\u1fe6': 'u\u0342', '\u1fe7': 'u\u0308\u0342', '\u1ff2': '\u1f7ci',
          '\u1ff3': 'wi', '\u1ff4': '\u03cei', '\u1ff7': 'w\u0342i' }[c];
      });
  }
  function scopeFold(v) {
    var t = scopeText(v);
    return typeof t === 'string' ? foldCase(t) : t;
  }
  function canonFrom(v, table) {
    var t = scopeText(v);
    if (typeof t !== 'string') return t;
    var hit = own(table, foldCase(t));
    return hit === undefined ? t : hit;
  }
  function canonSide(v) { return canonFrom(v, { defense: 'Defense', attack: 'Attack' }); }
  function canonUtility(v) {
    return canonFrom(v, { recon: 'Recon', smoke: 'Smoke', flash: 'Flash', operator: 'Operator' });
  }
  function canonPhase(v) {
    var t = scopeText(v);
    if (typeof t !== 'string') return t;
    var folded = foldCase(t).replace(/[\u2013\u2014]/g, '-')
      .replace(/\s*-\s*/g, '-').replace(/ \+/g, '+');
    var table = { early: 'Early 0\u201320s', 'early 0-20s': 'Early 0\u201320s',
      mid: 'Mid 20\u201340s', 'mid 20-40s': 'Mid 20\u201340s',
      late: 'Late 40s+', 'late 40s+': 'Late 40s+' };
    var hit = own(table, folded);
    return hit === undefined ? t : hit;
  }
  function canonField(field, v) {
    if (field === 'side') return canonSide(v);
    if (field === 'phase') return canonPhase(v);
    if (field === 'utility') return canonUtility(v);
    return scopeText(v);
  }
  function inScope(r, f) {
    if (r.opponent === UNREADABLE || r.map === UNREADABLE || r.side === UNREADABLE) return false;
    /* f.opponent/map are scopeText output from filters(): foldCase
       only, or a non-idempotent label (small-form dash U+FE58 -> em
       dash -> hyphen) folds twice and matches the wrong combo. */
    return scopeFold(r.opponent) === foldCase(f.opponent) &&
      scopeFold(r.map) === foldCase(f.map) && canonSide(r.side) === f.side;
  }
  var $ = function (id) { return document.getElementById(id); };
  var SVGNS = 'http://www.w3.org/2000/svg';
  var state = { tab: 'tend', landing: false, selectedId: 'a-recon', selectedKey: null, play: '01' };
  /* F7: sticky mobile tabs sit below the real header height (safe-area +
     install/offline rows), never a hardcoded 118px guess. */
  function syncHeaderHeight() {
    var h = document.querySelector('header');
    /* G6: ceil the fractional rect height; offsetHeight rounding could
       leave sticky tabs 1px under the header. ResizeObserver below
       catches late font/install-row height changes without a resize. */
    if (h) {
      var rectH = h.getBoundingClientRect ? h.getBoundingClientRect().height : 0;
      document.documentElement.style.setProperty('--head-h', Math.ceil(rectH || h.offsetHeight || 118) + 'px');
    }
  }

  var PILL = { /* pct pill top-left offsets, tuned vs sketch collisions */
    'a-recon': [444, 206], 'mid-smoke': [246, 252], 'b-flash': [486, 318],
    'a-smoke': [326, 54], 'operator': [634, 196], 'late-lurk': [196, 402], 'b-op-rotate': [590, 352]
  };
  var GLYPH = {
    eye: function (x, y) { return '<path class="glyph" d="M' + (x - 9) + ' ' + y + 'c3-5 6-7 9-7s6 2 9 7c-3 5-6 7-9 7s-6-2-9-7Z"/><circle cx="' + x + '" cy="' + y + '" r="2.6" fill="#bff3ff"/>'; },
    cloud: function (x, y) { return '<path class="glyph smokeGlyph" d="M' + (x - 9) + ' ' + (y + 5) + 'a6 6 0 0 1 2-11 8 8 0 0 1 15 2 5.5 5.5 0 0 1-1 9Z"/>'; },
    burst: function (x, y) { return '<path class="glyph" d="M' + x + ' ' + (y - 10) + 'v6M' + x + ' ' + (y + 4) + 'v6M' + (x - 10) + ' ' + y + 'h6M' + (x + 4) + ' ' + y + 'h6M' + (x - 7) + ' ' + (y - 7) + 'l4 4M' + (x + 7) + ' ' + (y - 7) + 'l-4 4"/>'; },
    unknown: function (x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="4" fill="none" stroke="#bff3ff" stroke-width="2"/>'; },
    diamond: function (x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="3" fill="#ffd3dd"/><path class="glyph" d="M' + x + ' ' + (y - 11) + 'v5M' + x + ' ' + (y + 6) + 'v5M' + (x - 11) + ' ' + y + 'h5M' + (x + 6) + ' ' + y + 'h5"/>'; }
  };

  function filters() {
    var minRaw = $('fMin').value;
    var min = typeof minRaw === 'string' && minRaw.length > 64 ? NaN : Number(minRaw);
    /* Over-cap select values fail closed (empty scope), never normalised
       at corrupt length on every render. */
    var str = function (v) { return typeof v === 'string' && v.length <= 1024 ? v : ''; };
    var opponentRaw = str($('fOpponent').value), mapRaw = str($('fMap').value);
    var sideRaw = str($('fSide').value), phaseRaw = str($('fPhase').value), utilityRaw = str($('fUtility').value);
    var phase = scopeText(phaseRaw), utility = scopeText(utilityRaw);
    /* Raw select values ride along for filterRecords: it folds each
       filter once, so handing it scopeText output folds twice and a
       non-idempotent label (U+FE58 -> em dash -> hyphen) empties its
       own combo. Canon phase/utility likewise fold the raw value. */
    return { opponent: scopeText(opponentRaw), map: scopeText(mapRaw),
      opponentRaw: opponentRaw, mapRaw: mapRaw, sideRaw: sideRaw,
      phaseRaw: phaseRaw, utilityRaw: utilityRaw,
      side: canonSide(sideRaw),
      phase: typeof phase === 'string' && foldCase(phase) === 'all phases' ? 'All phases' : canonPhase(phaseRaw),
      utility: typeof utility === 'string' && foldCase(utility) === 'all utility' ? 'All utility' : canonUtility(utilityRaw),
      min: isFinite(min) && min >= 1 ? Math.floor(min) : 20 };
  }
  /* Duplicate-copy quality: exact eligible-rounds provenance beats a
     known lower bound, which beats a missing/empty source, which beats
     an unverified source. Without this, first copy won ties, so the
     card could show ≤% + lower-bound note while the Operator KPI
     (different tie path) showed the exact copy as a plain rate — same
     evidence, two provenances. An empty source is legacy-exact only
     when it is the sole copy: ranking it with eligible_rounds let a
     source-less duplicate silently outrank an honest lower-bound copy
     and present its % as an exact rate. Completeness is the last
     tiebreak: a copy with title/steps/cue beats a blank one. An
     unverified source likewise beats an empty one: source-less is
     legacy-exact only as the sole copy, never over a copy that
     explicitly warns its denominator is unverified. */
  function provenanceRank(r) {
    var t = denomSource(r);
    if (t === 'eligible_rounds') return 3;
    if (isLowerBound(r)) return 2;
    return t === '' ? 0 : 1;
  }
  /* One duplicate-copy ordering for every surface (visible dedupe and
     the Operator headline): eligibility tier, drawable coords, larger
     n, provenance, landing completeness, completeness. Negative when
     a is the better copy. Invalid-vs-invalid: completeness only, so a
     titled invalid copy is not hidden by a blank one in the quiet panel. */
  /* Final deterministic tiebreak for conflicting copies/variants:
     larger denom first (conservative lower %), then composite key,
     title and coords — record order must never decide which copy's
     fraction/position the card, KPI or anti panel presents. */
  function compareDeterministic(a, b) {
    var da = count(a.denom) || 0, db = count(b.denom) || 0;
    if (da !== db) return db > da ? 1 : -1;
    var ka = keyOf(a), kb = keyOf(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    var ta = text(a.title, ''), tb = text(b.title, '');
    if (ta !== tb) return ta < tb ? -1 : 1;
    var fields = [['x', 720], ['y', 520], ['lx', 720], ['ly', 520]];
    for (var i = 0; i < fields.length; i++) {
      var va = coord(a[fields[i][0]], fields[i][1]), vb = coord(b[fields[i][0]], fields[i][1]);
      va = va === null ? -1 : va; vb = vb === null ? -1 : vb;
      if (va !== vb) return va < vb ? -1 : 1;
    }
    /* v31: every remaining displayed field, or copies differing only
       in cue/desc/steps/timing still resolved by record order and the
       inspector flipped its execution cue when rows were reordered. */
    var rest = ['cue', 'desc', 'timing', 'target', 'confidence', 'phaseTag', 'glyph'];
    for (var j = 0; j < rest.length; j++) {
      var ra = text(a[rest[j]], ''), rb = text(b[rest[j]], '');
      if (ra !== rb) return ra < rb ? -1 : 1;
    }
    var stepsOf = function (r) {
      /* Length-prefixed: a plain '\n' join made ['a\nb'] and ['a','b']
         compare equal, so inspector step chips flipped with record
         order (v32). */
      return (safeIsArray(r.steps) ? r.steps : []).map(function (s) {
        var t = text(s, ''); return t.length + ':' + t;
      }).join('\n');
    };
    if (stepsOf(a) !== stepsOf(b)) return stepsOf(a) < stepsOf(b) ? -1 : 1;
    var pa = idOf(a.play) || '', pb = idOf(b.play) || '';
    if (pa !== pb) return pa < pb ? -1 : 1;
    var sa = String(denomSource(a)), sb = String(denomSource(b));
    if (sa !== sb) return sa < sb ? -1 : 1;
    return 0;
  }
  function compareDuplicate(a, b, f) {
    var tier = function (x) { return validEvidence(x) ? (count(x.n) >= f.min ? 2 : 1) : 0; };
    if (tier(a) !== tier(b)) return tier(b) - tier(a);
    if (tier(a) === 0) return completeness(b) - completeness(a) || compareDeterministic(a, b);
    var xa = coord(a.x, 720) !== null && coord(a.y, 520) !== null ? 1 : 0;
    var xb = coord(b.x, 720) !== null && coord(b.y, 520) !== null ? 1 : 0;
    if (xa !== xb) return xb - xa;
    if (count(a.n) !== count(b.n)) return count(b.n) - count(a.n);
    if (provenanceRank(a) !== provenanceRank(b)) return provenanceRank(b) - provenanceRank(a);
    var la = coord(a.lx, 720) !== null && coord(a.ly, 520) !== null ? 1 : 0;
    var lb = coord(b.lx, 720) !== null && coord(b.ly, 520) !== null ? 1 : 0;
    if (la !== lb) return lb - la;
    return completeness(b) - completeness(a) || compareDeterministic(a, b);
  }
  /* Dedupe identity: opponent/map folded (ETL grouping), the rest of
     the composite key as keyOf builds it. */
  function dedupeKey(r) {
    return [keySegment(scopeFold(r.opponent)), keySegment(scopeFold(r.map))]
      .concat(keyOf(r).split('|').slice(2)).join('|');
  }
  function completeness(r) {
    var score = 0;
    ['title', 'phaseTag', 'timing', 'target', 'confidence', 'desc', 'cue'].forEach(function (k) {
      if (text(r[k], '') !== '') score++;
    });
    if (safeIsArray(r.steps) && r.steps.some(function (s) { return text(s, '') !== ''; })) score++;
    return score;
  }
  /* Present-but-blank phase/utility (whitespace/invisible/underscore
     only) is corrupt scope, like a throwing getter: it must not pass
     the All filter as evidence with no phase/utility (marker aria
     read ', , ,'). Absent fields stay legacy. Opponent/map/side
     blank already mismatch the active combo in inScope. */
  function blankPhaseUtility(r) {
    return (typeof r.phase === 'string' && canonPhase(r.phase) === '') ||
      (typeof r.utility === 'string' && canonUtility(r.utility) === '');
  }
  function visible() {
    var byKey = Object.create(null), order = [];
    var f = filters(), raw = null;
    /* A corrupt CASTLINE_FILTER must not crash the shell (null/throw) or
       leak another combo into this context (no-op filter): fall back to
       the raw records and enforce the active scope locally either way. */
    try { raw = filterRecords(dataRecords(), Object.assign({}, f, {
      opponent: f.opponentRaw, map: f.mapRaw, side: f.sideRaw,
      phase: f.phaseRaw, utility: f.utilityRaw })); } catch (e) { raw = null; } /* v24: copy — a mutating filter cannot move enforcement scope */
    raw = trySlice(raw) || dataRecords();
    raw.forEach(function (rawR) {
      var r = snapshotRecord(rawR);
      if (!r || idOf(r.id) === null) return;
      if (!f.opponent || !f.map || !f.side) return;
      if (!inScope(r, f)) return;
      if (r.phase === UNREADABLE || r.utility === UNREADABLE || r.kind === UNREADABLE || blankPhaseUtility(r)) return;
      if (f.phase !== 'All phases' && canonPhase(r.phase) !== f.phase) return;
      if (f.utility !== 'All utility' && canonUtility(r.utility) !== f.utility) return;
      /* same cluster in another phase/utility is distinct evidence (F5).
         Dedupe key folds opponent/map (ETL grouping) while
         keyOf/data-key keeps display casing byte-identical. */
      var key = dedupeKey(r);
      if (!Object.prototype.hasOwnProperty.call(byKey, key)) { byKey[key] = r; order.push(key); return; }
      /* Duplicate exact rows: a corrupt/suppressed first copy must not
         hide a later valid copy of the same evidence; compareDuplicate
         is the single ordering every surface shares. */
      if (compareDuplicate(r, byKey[key], f) < 0) byKey[key] = r;
    });
    return order.map(function (k) { return byKey[k]; });
  }
  /* Best evidence variant for an id: eligible (valid + >=min) first,
     then largest n. Plays/operator must not bind to a suppressed first
     variant when another phase variant is eligible. */
  /* Negative when a is the better evidence variant. Shared by bestForId
     and bestById so every surface binds the same copy. */
  function compareEvidence(a, b, f) {
    var ea = validEvidence(a) && count(a.n) >= f.min ? 1 : 0;
    var eb = validEvidence(b) && count(b.n) >= f.min ? 1 : 0;
    if (ea !== eb) return eb - ea;
    /* V19-7: valid suppressed beats corrupt (n>denom) when none eligible */
    var va = validEvidence(a) ? 1 : 0, vb = validEvidence(b) ? 1 : 0;
    if (va !== vb) return vb - va;
    if ((count(b.n) || 0) !== (count(a.n) || 0)) return (count(b.n) || 0) - (count(a.n) || 0);
    /* v26: equal evidence — prefer the copy that can draw a marker,
       so selection/inspector bind to the visible variant. */
    var xa = coord(a.x, 720) !== null && coord(a.y, 520) !== null ? 1 : 0;
    var xb = coord(b.x, 720) !== null && coord(b.y, 520) !== null ? 1 : 0;
    if (xa !== xb) return xb - xa;
    if (provenanceRank(a) !== provenanceRank(b)) return provenanceRank(b) - provenanceRank(a);
    var la = coord(a.lx, 720) !== null && coord(a.ly, 520) !== null ? 1 : 0;
    var lb = coord(b.lx, 720) !== null && coord(b.ly, 520) !== null ? 1 : 0;
    if (la !== lb) return lb - la;
    return completeness(b) - completeness(a) || compareDeterministic(a, b);
  }
  function bestForId(records, tid, f) {
    var cands = records.filter(function (x) { return x && typeof x === 'object' && idOf(x.id) === tid; });
    cands.sort(function (a, b) { return compareEvidence(a, b, f); });
    return cands[0] || null;
  }
  /* Best variant per id in one pass. Per-play bestForId scans made
     render O(plays x records): 3k records + 303 plays took ~7s. */
  function bestById(records, f) {
    var map = Object.create(null);
    records.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var id = idOf(r.id);
      if (id === null) return;
      if (!Object.prototype.hasOwnProperty.call(map, id) || compareEvidence(r, map[id], f) < 0)
        map[id] = r;
    });
    return map;
  }
  function operatorRecord(f) {
    /* G3: ETL operator records carry kind:'operator' with descriptive
       ids (a-long-hold), not id 'operator'. Combo-level headline:
       opponent/map/side only, valid evidence, largest n. */
    if (!f.opponent || !f.map || !f.side) return null;
    var byKey = Object.create(null), order = [];
    dataRecords().map(snapshotRecord).forEach(function (r) {
      /* A throwing phase/utility/kind getter is excluded evidence
         everywhere (visible/eligibleTendencyIds already guard it):
         without the guard the KPI/ribbon headlined an operator copy
         the Operator panel hid as unreadable. */
      if (!r || kindOf(r) !== 'operator' || idOf(r.id) === null ||
          r.phase === UNREADABLE || r.utility === UNREADABLE || r.kind === UNREADABLE ||
          blankPhaseUtility(r) || !inScope(r, f) || !validEvidence(r)) return;
      /* Duplicate copies of one cluster resolve exactly as visible()
         resolves them (compareDuplicate), or the KPI fraction/title
         disagreed with the Operator card for the same evidence. */
      var key = dedupeKey(r);
      if (!Object.prototype.hasOwnProperty.call(byKey, key)) { byKey[key] = r; order.push(key); }
      else if (compareDuplicate(r, byKey[key], f) < 0) byKey[key] = r;
    });
    var cands = order.map(function (k) { return byKey[k]; });
    /* Headline across distinct clusters: largest eligible n first
       (compareEvidence), id 'operator' only as the final tiebreak. */
    cands.sort(function (a, b) {
      var c = compareEvidence(a, b, f);
      if (c !== 0) return c;
      var ia = idOf(a.id) === 'operator' ? 1 : 0, ib = idOf(b.id) === 'operator' ? 1 : 0;
      return ib - ia;
    });
    return cands[0] || null;
  }
  function shown(records, f) { return records.filter(function (r) { return validEvidence(r) && count(r.n) >= f.min; }); }
  function suppressed(records, f) { return records.filter(function (r) { return !validEvidence(r) || count(r.n) < f.min; }); }
  function esc(s) {
    var t;
    try { t = cleanText(s == null ? '' : String(s)); } catch (e) { t = ''; }
    return t.replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  /* GRID/ETL values are untrusted once real data lands: coerce numeric
     interpolations and esc() string interpolations into innerHTML (B6). */
  function num(v, fallback) { var n = Number(v); return isFinite(n) ? n : (fallback || 0); }
  /* Prototype-safe lookup for untrusted GRID keys (N2): 'toString' or
     'constructor' must never resolve through Object.prototype. */
  function own(obj, key) {
    if (!obj || (typeof key !== 'string' && typeof key !== 'number')) return undefined;
    try { return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined; }
    catch (e) { return undefined; }
  }
  /* v18 F2 residual: ids arrive via dataset as strings, so a numeric id
     (0, 123) never matched its own record on click, while ''/false/{}
     ids rendered unselectable markers. Normalise: non-empty string or
     finite number -> string id; anything else is not an identity. */
  function idOf(v) {
    /* Raw-length cap before trim, like scope labels: trimming first
       copied a multi-MB space-padded id on every surface/render. */
    if (typeof v === 'string' && v.length <= 1024 && v.trim() !== '') {
      var t = v.trim();
      /* Control/format chars in an identity are invisible in the UI:
         two ids differing only by one would look identical while
         selecting different evidence (ETL rejects them in labels). */
      /* Full Cf/invisible set, same as CONTROL_RE plus braille blank. */
      if (/[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{110bd}\u{110cd}\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0001}\u{e0020}-\u{e007f}\u{e0100}-\u{e01ef}]/u.test(t)) return null;
      return t;
    }
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return null;
  }
  /* Same tendency id can legitimately recur per combo/kind/phase/utility
     (ETL clusters): selection identity is the full composite key, not id
     alone, or clicking the late-phase card showed early-phase evidence,
     an operator record collapsed into its utility namesake in visible()
     dedupe, and cross-combo rows shared one data-key. */
  function safeEncode(x) {
    /* Lone surrogates are valid JSON strings but encodeURIComponent
       throws URIError on them; percent-encode the raw code unit so
       distinct corrupt ids keep distinct keys instead of crashing. */
    try { return encodeURIComponent(x); } catch (e) {
      var out = '';
      for (var i = 0; i < x.length; i++) {
        try { out += encodeURIComponent(x[i]); }
        catch (e2) { out += '%u' + x.charCodeAt(i).toString(16); }
      }
      return out;
    }
  }
  /* v23: a non-string phase/utility (1, true) must not collide with its
     string namesake ('1', 'true') in dedupe/selection keys, or one
     variant silently hid the other. '+' never appears in
     encodeURIComponent output, so a '+'-tagged segment can never be
     mimicked by a plain string segment. Normal string keys are
     byte-identical to the pre-v23 format. */
  /* v26: identity tags for values with no structural serialisation
     (Date/RegExp/Map/Set/class instances, functions, revoked
     Proxies): two distinct such variants must not dedupe into each
     other, while the same reference keeps a stable key. */
  var identityIds = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var identitySeq = 0, symbolIds = [];
  function identityTag(v) {
    try {
      if (identityIds && (typeof v === 'object' || typeof v === 'function')) {
        if (!identityIds.has(v)) identityIds.set(v, ++identitySeq);
        return identityIds.get(v);
      }
    } catch (e) { /* fall through to shared tag */ }
    return 0;
  }
  /* Bounded string segment: long strings hash (length + two hashes)
     instead of a megabyte data-key. Past 4k chars the hash samples
     ~2k strided positions plus the tail — full scans of multi-MB
     nested strings / 128 huge object keys ran seconds per render.
     '+' tag cannot be mimicked by a plain segment
     (encodeURIComponent escapes '+'). */
  function longStringSegment(v) {
    var h1 = 0x811c9dc5, h2 = 5381, ci;
    /* v31: full hash up to 16k — sampling from 4k meant variants
       differing only at an unsampled index shared a segment and
       deduped into each other. Past 16k sampling keeps huge corrupt
       object keys (128x50k) from dominating render time. */
    var step = v.length <= 16384 ? 1 : Math.ceil(v.length / 2048);
    for (ci = 0; ci < v.length; ci += step) {
      h1 = Math.imul(h1 ^ v.charCodeAt(ci) ^ ci, 0x01000193);
      h2 = Math.imul(h2, 33) ^ v.charCodeAt(ci) ^ ci;
    }
    for (ci = Math.max(0, v.length - 256); ci < v.length; ci++) {
      h1 = Math.imul(h1 ^ v.charCodeAt(ci), 0x01000193);
      h2 = Math.imul(h2, 33) ^ v.charCodeAt(ci);
    }
    return '+long:' + v.length + ':' + (h1 >>> 0).toString(36) + ':' + (h2 >>> 0).toString(36);
  }
  function stringSegment(v, budget) {
    if (v.length > 1024 || (v.length > 32 && v.length * 3 > budget.chars))
      return longStringSegment(v);
    var enc = safeEncode(v);
    budget.chars -= enc.length;
    return enc;
  }
  function keySegment(v, depth, budget) {
    /* v24: distinct corrupt variants ([] vs [1], {} vs {x:1}, NaN vs
       Infinity) must not dedupe into each other.
       v26: Date/RegExp/Map/Set/{} all collapsed to '+object{}',
       functions/symbols/bigints to '+function'/'+symbol'/'+bigint',
       and -0 collided with 0 — distinct variants hid each other.
       Total caps: per-level width alone did not bound the key —
       128x128x128 nested arrays built a 4.4MB data-key (775ms
       render), 128 huge object keys 6.4MB, a 200k-digit bigint
       200KB. One shared node/char budget now bounds the whole
       segment; a truncated container carries its identity tag, so
       distinct truncated variants still cannot hide each other,
       while tail differences inside the budget stay distinct. */
    depth = depth || 0;
    if (!budget) budget = { nodes: 384, chars: 4096 };
    if (v === UNREADABLE) return '+unreadable';
    if (typeof v === 'string') return stringSegment(v, budget);
    if (typeof v === 'number') return Object.is(v, -0) ? '+n-0' : '+n' + safeEncode(String(v));
    if (typeof v === 'boolean') return '+b' + String(v);
    if (typeof v === 'bigint') {
      /* String(v) on a huge bigint is a huge segment; past the exact
         range, three prime residues identify it in bounded space. */
      var limit = BigInt(9007199254740991);
      if (v <= limit && v >= -limit) return '+bigint' + String(v);
      return '+bigint:big:' + [1000000007, 1000000009, 998244353].map(function (prime) {
        return String(v % BigInt(prime));
      }).join(':');
    }
    if (typeof v === 'symbol') {
      var si = symbolIds.indexOf(v);
      if (si === -1) {
        if (symbolIds.length >= 1024) /* registry cap, description fallback (bounded) */
          return '+symbol:' + stringSegment(v.description || '', budget);
        symbolIds.push(v); si = symbolIds.length - 1;
      }
      return '+symbol#' + si;
    }
    if (typeof v === 'function') return '+function#' + identityTag(v);
    if (v === null) return '+null';
    if (v === undefined) return '+undef';
    if (depth > 3 || budget.nodes <= 0) return '+' + typeof v + ':deep#' + identityTag(v);
    budget.nodes--;
    if (safeIsArray(v)) {
      var arrLen = 0;
      try { arrLen = v.length; } catch (e) { arrLen = 0; }
      if (typeof arrLen !== 'number' || !isFinite(arrLen) || arrLen < 0) arrLen = 0;
      var width = Math.min(Math.floor(arrLen), budget.nodes);
      var items = trySlice(v, width) || [];
      budget.nodes -= items.length;
      var parts = items.map(function (x) { return keySegment(x, depth + 1, budget); });
      if (items.length < arrLen) parts.push('+trunc#' + identityTag(v));
      return '+array[' + arrLen + ':' + parts.join(',') + ']';
    }
    if (typeof v === 'object') {
      try {
        var proto = Object.getPrototypeOf(v);
        if (proto !== Object.prototype && proto !== null)
          return '+object#' + identityTag(v);
        var keys = Object.keys(v);
        /* Sorting is canonicalisation, not identity: skip it when it
           is the expensive part (many/huge keys) — insertion order is
           stable for the same object, and equal-content objects in a
           different order showing twice is the safe direction. */
        var sortable = keys.length <= 512 && keys.every(function (k) { return k.length <= 128; });
        var shownKeys = (sortable ? keys.slice().sort() : keys).slice(0, Math.max(0, budget.nodes));
        budget.nodes -= shownKeys.length;
        var entries = shownKeys.map(function (k) {
          return stringSegment(k, budget) + ':' + keySegment(safeGet(v, k), depth + 1, budget);
        });
        if (shownKeys.length < keys.length) entries.push('+trunc#' + identityTag(v));
        return '+object{' + keys.length + ':' + entries.join(',') + '}';
      } catch (e) { return '+object:unreadable#' + identityTag(v); }
    }
    return '+' + typeof v;
  }
  /* Snapshot objects are fresh per render and never mutated after
     creation, so identity-caching their composite key is safe and
     stops marker/card/selection recomputing it several times each. */
  var keyCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function keyOf(r) {
    r = r || {};
    if (keyCache && typeof r === 'object') {
      try {
        var hit = keyCache.get(r);
        if (hit !== undefined) return hit;
      } catch (e) { /* revoked proxy: uncached */ }
    }
    var key = [keySegment(scopeText(r.opponent)), keySegment(scopeText(r.map)),
      keySegment(canonSide(r.side)), safeEncode(kindOf(r)),
      safeEncode(idOf(r.id) || ''), keySegment(canonPhase(r.phase)),
      keySegment(canonUtility(r.utility))].join('|');
    if (keyCache && typeof r === 'object') {
      try { keyCache.set(r, key); } catch (e) { /* revoked proxy: uncached */ }
    }
    return key;
  }
  /* Combo change only: the same kind/id/phase/utility variant in the new
     combo keeps the selection; a phase/utility/kind change does not.
     Compare encoded segments directly: decodeURIComponent throws on
     the %uXXXX lone-surrogate form, which used to drop the selection
     on every combo change for such ids. */
  function remappedSelection(list) {
    if (!state.selectedKey) return null;
    var old = state.selectedKey.split('|');
    if (old.length !== 7) return null;
    return list.filter(function (r) {
      var seg = keyOf(r).split('|');
      return seg[3] === old[3] && seg[4] === old[4] && seg[5] === old[5] && seg[6] === old[6];
    })[0] || null;
  }
  function text(v, fallback) {
    if (typeof v === 'string' && cleanText(v).trim() !== '') return capDisplay(cleanText(v), 4096);
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return fallback == null ? '—' : fallback;
  }
  /* Denominator provenance (v23): token variants (case, spaces, hyphens,
     the meta observed_cast_ form) are the same lower bound; an explicit
     unknown/estimated source must not be presented as an exact
     eligible-rounds rate. Missing source stays legacy-exact (sample). */
  /* Provenance token: '' = absent/whitespace-only (legacy), null =
     present but unverified, otherwise the folded token. An
     invisible-only string (ZWSP/BOM/soft-hyphen/tag chars) folded to
     '' and passed as exact legacy provenance; it is a present corrupt
     token, not an absent one. Real whitespace alone stays legacy. */
  function sourceToken(v) {
    if (v === UNREADABLE) return null;
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string' || v.length > 256) return null; /* over-cap token: unverified */
    var t = cleanText(v); /* invisible/fullwidth token variants fold */
    try { t = t.normalize('NFKC'); } catch (e) { /* keep as-is */ }
    t = t.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (t === '')
      return /^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/.test(v) ? '' : null;
    return t;
  }
  function denomSource(r) {
    return sourceToken(r ? r.denominator_source : undefined);
  }
  function isLowerBound(r) {
    var t = denomSource(r);
    return t === 'observed_rounds_lower_bound' || t === 'observed_cast_rounds_lower_bound';
  }
  function denomNote(r) {
    if (isLowerBound(r))
      return 'Denominator is observed rounds only (lower bound) — % is an upper bound, not eligible-rounds rate.';
    var t = denomSource(r);
    if (t !== '' && t !== 'eligible_rounds')
      return 'Denominator source is unverified — % is not a proven eligible-rounds rate.';
    return '';
  }
  /* Eligible tendency ids in one pass over the raw records. The old
     per-play scan (snapshot + filter + bestForId per duplicate play)
     made render quadratic in records x plays. Existence of a valid
     n>=min variant is exactly bestForId-eligibility (eligible sorts
     first), so the set answers the same question. */
  function eligibleTendencyIds(f) {
    var ids = Object.create(null);
    dataRecords().forEach(function (rawR) {
      var r = snapshotRecord(rawR);
      /* v26: mirror visible() — a throwing phase/utility/kind getter
         is excluded evidence, not a wildcard. Without this it counted
         as eligible here and blocked an eligible duplicate play in
         scopedPlays dedupe while visible() hid the tendency. */
      if (!r || !inScope(r, f) ||
          r.phase === UNREADABLE || r.utility === UNREADABLE || r.kind === UNREADABLE ||
          blankPhaseUtility(r) ||
          (f.phase !== 'All phases' && canonPhase(r.phase) !== f.phase) ||
          (f.utility !== 'All utility' && canonUtility(r.utility) !== f.utility)) return;
      var id = idOf(r.id);
      if (id !== null && validEvidence(r) && count(r.n) >= f.min) ids[id] = true;
    });
    return ids;
  }
  function playEvidenceEligible(p, f, eligibleIds) {
    if (!drawablePlay(p)) return false;
    var tid = idOf(p.tendencyId);
    if (tid === null) return false;
    return own(eligibleIds || eligibleTendencyIds(f), tid) === true;
  }
  /* V19-4: plays are scoped to opponent/map/side; cross-team plays (ids
     repeat per combo, NEW-2) never leak into the anti panel/KPI/route
     for another combo. Dedupe happens INSIDE the scope (a global first-
     wins dedupe deleted the second combo's play '01' outright), a scoped
     play beats an unscoped legacy namesake, and a present-but-invalid
     scope field (null/''/false) excludes instead of acting as wildcard.
     Only an absent field is a legacy wildcard. */
  function scopedPlays(f) {
    if (!f.opponent || !f.map || !f.side) return [];
    var byId = Object.create(null), order = [], eligibleIds = null;
    var eligibleCached = function (p) {
      if (eligibleIds === null) eligibleIds = eligibleTendencyIds(f);
      return playEvidenceEligible(p, f, eligibleIds);
    };
    dataPlays().forEach(function (rawP) {
      var p = snapshotPlay(rawP);
      if (!p) return;
      var id = idOf(p.id);
      if (id === null) return;
      var spec = 0, ok = true;
      ['opponent', 'map', 'side'].forEach(function (k) {
        if (p[k] === UNREADABLE) { ok = false; return; }
        if (p[k] === undefined) return;
        var v = k === 'side' ? canonSide(p[k]) : scopeFold(p[k]); /* v26 */
        if (v !== (k === 'side' ? f[k] : foldCase(f[k]))) ok = false; else spec++; /* f scopeText'd: fold once */
      });
      if (!ok) return;
      if (!Object.prototype.hasOwnProperty.call(byId, id)) { byId[id] = { p: p, spec: spec }; order.push(id); }
      else if (spec > byId[id].spec) byId[id] = { p: p, spec: spec };
      /* Equal-scope duplicate: a corrupt first copy must not hide a
         valid later copy, same rule as record dedupe in visible().
         v23: 'corrupt' includes a drawable copy whose tendency is
         missing/invalid/suppressed under the current filters while the
         later copy's tendency is eligible. Higher-spec scoped copy
         stays authoritative over unscoped legacy even when corrupt. */
      else if (spec === byId[id].spec) {
        var prev = byId[id].p;
        var prevBroken = !drawablePlay(prev) || idOf(prev.tendencyId) === null;
        var nextUsable = drawablePlay(p) && idOf(p.tendencyId) !== null;
        /* A titled copy also beats an untitled one at equal eligibility
           (panel showed 'Untitled play' while a complete copy existed);
           never at the cost of an eligible prev for a suppressed next. */
        var prevTitle = text(prev.title, ''), nextTitle = text(p.title, '');
        /* v32: a broken copy must never replace a usable one (the
           geometry tiebreak below did when its route string sorted
           first, so panel evidence flipped with play order), and two
           broken copies resolve title/tendency/geometry
           deterministically instead of by order. prevBroken in the
           title/geometry clauses implies both copies are broken
           (prev broken + next usable already replaced above), and
           both-broken eligibility is equally false, so no scan. */
        if ((prevBroken && nextUsable) ||
            (nextUsable && !eligibleCached(prev) && eligibleCached(p)) ||
            ((prevBroken || nextUsable) &&
              (prevBroken || eligibleCached(p) === eligibleCached(prev)) &&
              ((prevTitle === '' && nextTitle !== '') ||
               (nextTitle !== '' && nextTitle < prevTitle) ||
               (nextTitle === prevTitle &&
                 String(idOf(p.tendencyId)) < String(idOf(prev.tendencyId))))))
          byId[id] = { p: p, spec: spec };
        /* v31: same title/tendency/eligibility — route geometry must
           not resolve by play order either. v33: geometry is only
           that final tiebreak; without the title/tendency equality
           guard it overrode a better title/tendency already kept,
           so the winner flipped with play order. */
        else if ((prevBroken || nextUsable) &&
                 (prevBroken || eligibleCached(p) === eligibleCached(prev)) &&
                 nextTitle === prevTitle &&
                 String(idOf(p.tendencyId)) === String(idOf(prev.tendencyId))) {
          var geom = function (q) {
            return [typeof q.route === 'string' ? q.route.slice(0, 4096) : '',
              typeof q.arrow === 'string' ? q.arrow.slice(0, 1024) : '',
              coord(safeIsArray(q.badge) ? q.badge[0] : null, 720),
              coord(safeIsArray(q.badge) ? q.badge[1] : null, 520),
              coord(safeIsArray(q.anchor) ? q.anchor[0] : null, 720),
              coord(safeIsArray(q.anchor) ? q.anchor[1] : null, 520)]
              .map(function (v) { return v === null ? '' : String(v); }).join('|');
          };
          if (geom(p) < geom(prev)) byId[id] = { p: p, spec: spec };
        }
      }
    });
    return order.map(function (id) { return byId[id].p; });
  }
  /* R3/R4 validation: counts are non-negative integers (numeric strings from
     ETL accepted); null/''/boolean/NaN/negative/fractional are corrupt. */
  function count(v) {
    if ((typeof v !== 'number' && typeof v !== 'string') || (typeof v === 'string' && (v.length > 64 || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v.trim())))) return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && Math.floor(n) === n ? n : null;
  }
  function validEvidence(r) {
    if (!r || typeof r !== 'object') return false;
    var n = count(r.n), d = count(r.denom);
    return n !== null && d !== null && d > 0 && n <= d;
  }
  /* pct is derived from n/denom, never trusted from the payload. */
  function pctOf(r) {
    if (!validEvidence(r)) return 0;
    var n = count(r.n), d = count(r.denom);
    /* 100*n overflows to Infinity for huge corrupt counts (n=5e307,
       denom=1e308 displayed Infinity% and marker r="Infinity").
       Reordering to (n/d)*100 is not safe either: it breaks half-up
       parity (29/200 -> 14, not 15) and exact ceil (11/20 -> 56).
       Above the exact-integer range compute the rational exactly. */
    if (n > 90071992547409) { /* 100*n would exceed 2^53 */
      if (typeof BigInt !== 'undefined') {
        /* Constructor form, not 100n literals: literals are a parse
           error on pre-BigInt browsers and would kill the whole app. */
        var bn = BigInt(n), bd = BigInt(d);
        var exact = isLowerBound(r)
          ? Number((BigInt(100) * bn + bd - BigInt(1)) / bd)
          : Number((BigInt(200) * bn + bd) / (BigInt(2) * bd));
        if (!isLowerBound(r)) {
          if (n > 0 && exact === 0) exact = 1;
          if (n < d && exact === 100) exact = 99;
        }
        return exact;
      }
      var scaled = (n / d) * 100; /* no BigInt: bounded, if imprecise */
      if (isLowerBound(r)) return Math.ceil(scaled);
      var sp = Math.round(scaled);
      if (n > 0 && sp === 0) sp = 1;
      if (n < d && sp === 100) sp = 99;
      return sp;
    }
    /* Lower-bound denominator: the displayed % is an upper bound (<=), so
       it must ceil, never round down (21/63 = 33.3% shown as <=33% was
       a false bound). Exact denominators keep round + interior clamps. */
    if (isLowerBound(r)) return Math.ceil(100 * n / d);
    var p = Math.round(100 * n / d);
    if (n > 0 && p === 0) p = 1;
    if (n < d && p === 100) p = 99;
    return p;
  }
  function coord(v, max) {
    if ((typeof v !== 'number' && typeof v !== 'string') || (typeof v === 'string' && (v.length > 64 || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v.trim())))) return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n <= max ? n : null;
  }
  /* v23 drawable grammar: parse SVG path/points properly instead of
     charset+token guessing. The old check counted routes the browser
     cannot draw ('M,100,,100 L,200,200', negative arc radii, a
     zero-length segment, a degenerate arrowhead) as eligible plays in
     the KPI/panel, and rejected valid routes ('l.9 0' from x=719, a
     relative segment after Z whose current point resets to the
     subpath start). Require: valid separators (single comma only
     between numbers), SVG numbers (.5 / 5. / +5 / exponent), arc
     radii >= 0 with 0/1 flags and the actual arc inside the viewBox,
     S/T reflected controls inside, and >=1 segment that actually
     moves (a control loop counts, a point does not). */
  /* v26: sticky, so arg parsing never copies the remaining string
     per number (v.slice(i) on a huge corrupt route). */
  var SVG_NUM_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
  function inBox(x, y) { return x >= -1e-9 && x <= 720 + 1e-9 && y >= -1e-9 && y <= 520 + 1e-9; }
  function arcInBox(x1, y1, rx, ry, rotDeg, largeArc, sweep, x2, y2) {
    if (rx === 0 || ry === 0) return inBox(x2, y2); /* degenerates to a line */
    /* Huge radii/rotation overflowed the centre maths to NaN, rejecting
       arcs the browser draws inside the box (A1e308 1e308, rot 1e308).
       Clamping radii at 1e7 (>> viewBox diagonal) preserves the in-box
       verdict: a minor arc is then within ~0.1px of its limit shape and
       a major arc still loops far outside. Rotation is periodic. */
    rx = Math.min(rx, 1e7); ry = Math.min(ry, 1e7);
    rotDeg = ((rotDeg % 360) + 360) % 360;
    var phi = rotDeg * Math.PI / 180, cosP = Math.cos(phi), sinP = Math.sin(phi);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var x1p = cosP * dx + sinP * dy, y1p = -sinP * dx + cosP * dy;
    var lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { var sc = Math.sqrt(lam); rx *= sc; ry *= sc; }
    var num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    var den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    var co = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
    if (largeArc === sweep) co = -co;
    var cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
    var cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
    var cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
    function angle(ux, uy, vx, vy) {
      var d = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
      var a = d === 0 ? 0 : Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / d)));
      return ux * vy - uy * vx < 0 ? -a : a;
    }
    var th1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    var dth = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!sweep && dth > 0) dth -= 2 * Math.PI;
    if (sweep && dth < 0) dth += 2 * Math.PI;
    function pointAt(th) {
      var ex = rx * Math.cos(th), ey = ry * Math.sin(th);
      return [cx + cosP * ex - sinP * ey, cy + sinP * ex + cosP * ey];
    }
    /* Sample the swept arc plus its exact x/y extrema when swept. */
    var steps = 180, i, th;
    for (i = 0; i <= steps; i++) {
      var pt = pointAt(th1 + dth * i / steps);
      if (!inBox(pt[0], pt[1])) return false;
    }
    var extrema = [Math.atan2(-ry * sinP, rx * cosP), Math.atan2(ry * cosP, rx * sinP)];
    for (i = 0; i < extrema.length; i++) {
      for (var k = 0; k < 2; k++) {
        th = extrema[i] + k * Math.PI;
        var rel = dth >= 0 ? ((th - th1) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
                           : ((th1 - th) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        if (rel <= Math.abs(dth) + 1e-12) {
          var ep = pointAt(th);
          if (!inBox(ep[0], ep[1])) return false;
        }
      }
    }
    return true;
  }
  function safePath(v) {
    /* v26: length cap first — a 1.1M-char route (100k segments, arcs
       sampling 180 points each) took ~1.7s per render, repeated on
       every filter change. Real routes are tens of chars; 4096 is
       ~300 segments of headroom. Over-cap is not drawable. */
    if (typeof v !== 'string' || v.length > 4096 || v.trim() === '') return '';
    if (/[^\x20\t\n\f\r]/.test(v.replace(/[^\s]/g, ''))) return ''; /* v24: NBSP/VT are not SVG whitespace */
    var i = 0, n = v.length;
    function skipWs() { while (i < n && /[ \t\n\f\r]/.test(v[i])) i++; }
    /* One argument: optional single comma separator (never leading,
       doubled or trailing), then an SVG number or an arc flag. */
    function arg(first, flag, groupStart) {
      skipWs();
      if (!first || groupStart) {
        if (v[i] === ',') { i++; skipWs(); }
      } else if (v[i] === ',') return null;
      if (flag) {
        if (v[i] !== '0' && v[i] !== '1') return null;
        return Number(v[i++]);
      }
      SVG_NUM_RE.lastIndex = i;
      var m = SVG_NUM_RE.exec(v);
      if (!m) return null;
      i += m[0].length;
      var num = Number(m[0]);
      return isFinite(num) ? num : null;
    }
    var cmd = null, started = false, visibleSegs = 0, groupsInCmd = 0;
    var cx = 0, cy = 0, startX = 0, startY = 0;
    var prevCubic = null, prevQuad = null; /* reflected-control sources */
    var need = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 };
    skipWs();
    while (i < n) {
      if (/[A-Za-z]/.test(v[i])) {
        cmd = v[i++]; groupsInCmd = 0;
        if ('MmLlHhVvCcSsQqTtAaZz'.indexOf(cmd) === -1) return '';
        if (cmd === 'Z' || cmd === 'z') {
          if (!started) return '';
          if (cx !== startX || cy !== startY) visibleSegs++;
          cx = startX; cy = startY; prevCubic = prevQuad = null; cmd = null;
          skipWs();
          continue;
        }
      }
      if (!cmd) return '';
      var rel = cmd === cmd.toLowerCase(), up = cmd.toUpperCase(), args = [];
      for (var a = 0; a < need[up]; a++) {
        var val = arg(a === 0, up === 'A' && (a === 3 || a === 4), a === 0 && groupsInCmd > 0); /* v24: comma-wsp between implicit groups is valid SVG */
        if (val === null) return '';
        args.push(val);
      }
      var sx = cx, sy = cy, pts = [], j;
      function pt(x, y) { return [rel ? sx + x : x, rel ? sy + y : y]; }
      if (up === 'H') pts = [pt(args[0], rel ? 0 : sy)];
      else if (up === 'V') pts = [pt(rel ? 0 : sx, args[0])];
      else if (up === 'A') pts = [pt(args[5], args[6])];
      else for (j = 0; j < args.length; j += 2) pts.push(pt(args[j], args[j + 1]));
      for (j = 0; j < pts.length; j++) if (!inBox(pts[j][0], pts[j][1])) return '';
      var end = pts[pts.length - 1];
      if (!started && up !== 'M') return '';
      if (up === 'M') {
        started = true; startX = end[0]; startY = end[1];
        prevCubic = prevQuad = null;
        cmd = rel ? 'l' : 'L'; /* implicit lineto for further pairs */
      } else if (up === 'A') {
        if (args[0] < 0 || args[1] < 0) return '';
        /* Identical endpoints: SVG omits the arc entirely, so its
           (undrawn) radius must not gate the route — r=400 rejected
           a route r=10 accepted, same drawn geometry. */
        if (end[0] !== sx || end[1] !== sy) {
          if (!arcInBox(sx, sy, args[0], args[1], args[2], args[3] === 1, args[4] === 1, end[0], end[1])) return '';
          visibleSegs++;
        }
        prevCubic = prevQuad = null;
      } else {
        var controls = pts.slice(0, -1);
        if (up === 'S') {
          var reflS = prevCubic ? [2 * sx - prevCubic[0], 2 * sy - prevCubic[1]] : [sx, sy];
          if (!inBox(reflS[0], reflS[1])) return '';
          controls = [reflS].concat(controls);
        }
        if (up === 'T') {
          var reflT = prevQuad ? [2 * sx - prevQuad[0], 2 * sy - prevQuad[1]] : [sx, sy];
          if (!inBox(reflT[0], reflT[1])) return '';
          controls = [reflT];
        }
        var moves = end[0] !== sx || end[1] !== sy ||
          controls.some(function (c) { return c[0] !== sx || c[1] !== sy; });
        if (moves) visibleSegs++;
        prevCubic = (up === 'C' || up === 'S') ? pts[pts.length - 2] : null;
        prevQuad = up === 'Q' ? pts[0] : up === 'T' ? controls[0] : null;
      }
      cx = end[0]; cy = end[1]; groupsInCmd++;
      skipWs();
    }
    return started && visibleSegs >= 1 ? v : '';
  }
  function safePoints(v) {
    if (typeof v !== 'string' || v.length > 1024 || v.trim() === '') return ''; /* v26 cap, as safePath */
    if (/[^\x20\t\n\f\r]/.test(v.replace(/[^\s]/g, ''))) return '';
    var i = 0, n = v.length, nums = [];
    while (i < n) {
      while (i < n && /[ \t\n\f\r]/.test(v[i])) i++;
      if (i >= n) break;
      if (nums.length && v[i] === ',') { i++; while (i < n && /[ \t\n\f\r]/.test(v[i])) i++; }
      SVG_NUM_RE.lastIndex = i;
      var m = SVG_NUM_RE.exec(v);
      if (!m) return '';
      i += m[0].length;
      var num = Number(m[0]);
      if (!isFinite(num)) return '';
      nums.push(num);
    }
    if (nums.length < 6 || nums.length % 2) return ''; /* arrowhead needs >=3 pairs */
    /* Fan-triangulation absolute area: signed shoelace cancels to 0
       for a bowtie (self-intersecting) arrowhead, which the browser
       draws as two triangles — it is not degenerate. Point/collinear
       polygons still sum to 0. */
    var area2 = 0;
    for (var j = 0; j < nums.length; j += 2)
      if (!inBox(nums[j], nums[j + 1])) return '';
    for (var m = 2; m + 3 < nums.length; m += 2)
      area2 += Math.abs((nums[m] - nums[0]) * (nums[m + 3] - nums[1]) -
        (nums[m + 2] - nums[0]) * (nums[m + 1] - nums[1]));
    if (area2 <= 1e-9) return '';
    return v;
  }
  function drawablePlay(p) {
    return !!p && safeIsArray(p.badge) && safeIsArray(p.anchor) &&
      coord(p.badge[0], 720) !== null && coord(p.badge[1], 520) !== null &&
      coord(p.anchor[0], 720) !== null && coord(p.anchor[1], 520) !== null &&
      safePath(p.route) !== '' && safePoints(p.arrow) !== '';
  }
  function eligiblePlays(records, f) {
    var best = bestById(records, f); /* one pass, not bestForId per play */
    return scopedPlays(f).filter(function (p) {
      if (!drawablePlay(p)) return false;
      var tid = idOf(p.tendencyId);
      var r = tid === null ? null : own(best, tid);
      return validEvidence(r) && count(r.n) >= f.min; /* B1: routes/KPI obey filters + suppression */
    });
  }

  function markerSVG(r) {
    var key = keyOf(r), sel = state.selectedKey === key;
    r = Object.assign({}, r, { x: coord(r.x, 720), y: coord(r.y, 520), n: count(r.n) || 0, denom: count(r.denom) || 0, pct: pctOf(r) });
    if (r.x === null || r.y === null) return ''; /* corrupt coords: no fabricated 0,0 marker */
    var op = kindOf(r) === 'operator';
    var coreR = Math.round(10 + r.pct / 12); /* radius scales with frequency */
    var haloR = coreR + 11;
    var upperBound = isLowerBound(r);
    var pillW = upperBound ? 64 : 56;
    var pill = own(PILL, idOf(r.id));
    if (!pill || Math.abs(pill[0] - r.x) > 220 || Math.abs(pill[1] - r.y) > 180) pill = [r.x + 24, r.y - 30];
    pill = [Math.max(4, Math.min(720 - pillW - 4, pill[0])), Math.max(4, Math.min(489, pill[1]))]; /* pill never leaves the 720x520 viewBox */
    var core = op
      ? '<rect class="core" x="' + (r.x - 15) + '" y="' + (r.y - 15) + '" width="30" height="30" rx="4" transform="rotate(45 ' + r.x + ' ' + r.y + ')"/>'
      : '<circle class="core" cx="' + r.x + '" cy="' + r.y + '" r="' + coreR + '"/>';
    return '<path class="leader" d="M' + r.x + ' ' + r.y + ' L' + (pill[0] + 8) + ' ' + (pill[1] + 18) + '"/>' +
      '<g class="marker' + (op ? ' op' : '') + (sel ? ' sel' : '') + '" data-id="' + esc(idOf(r.id)) + '" data-key="' + esc(key) + '" tabindex="0" role="button" aria-pressed="' + sel + '" aria-label="' + esc([text(r.title, 'Untitled tendency'),
        text(canonSide(r.side), ''), text(canonPhase(r.phase), ''), text(canonUtility(r.utility), '')]
        .filter(Boolean).join(', ')) + ', ' + r.n + ' of ' + r.denom + ' rounds, ' + (upperBound ? 'at most ' : '') + r.pct + ' percent' + (upperBound ? ' (observed rounds lower bound)' : denomNote(r) ? ' (denominator source unverified)' : '') + '">' +
      '<circle class="markerHit" cx="' + r.x + '" cy="' + r.y + '" r="54"/>' +
      '<circle class="halo" cx="' + r.x + '" cy="' + r.y + '" r="' + haloR + '"/>' + core + (own(GLYPH, typeof r.glyph === 'string' ? foldCase(scopeText(r.glyph)) : r.glyph) || GLYPH.unknown)(r.x, r.y) +
      '<rect class="pctPill" x="' + pill[0] + '" y="' + pill[1] + '" width="' + pillW + '" height="27" rx="13.5"/>' +
      '<text class="pct" x="' + (pill[0] + pillW / 2) + '" y="' + (pill[1] + 19) + '" text-anchor="middle">' + (upperBound ? '≤' : '') + r.pct + '%</text>' +
      (op ? '<text class="operatorLabel" x="' + Math.max(42, Math.min(678, r.x)) + '" y="' + Math.min(508, r.y + 69) + '" text-anchor="middle" fill="#fb8aa5" font-size="11" font-weight="700" letter-spacing=".1em">OPERATOR</text>' : '') +
      '</g>';
  }

  /* Render cap: a corrupt/oversized payload (100k-record snapshot cap)
     built multi-MB card/marker HTML per render (3k shown records =
     ~1.1MB panel + ~2.2MB cast layer). Counts/KPIs/selection still
     use every record; only the drawn rows are capped, labelled. */
  var RENDER_CAP = 250;
  function truncationNote(total, noun) {
    return '<div class="empty">Showing first ' + RENDER_CAP + ' of ' + total + ' ' + noun +
      ' — narrow filters to see the rest.</div>';
  }
  /* v34 (Gemini v33 P2-1): the map cap is over utility+Operator
     COMBINED, but only the per-kind panels carried a truncation
     note — 200 utility + 100 Operator silently omitted 50 Operator
     markers while neither panel truncated. Label it on the map card
     itself, naming how many of each kind were not drawn. The note
     element is created here (index.html has none) directly after
     the map SVG, reused across renders, hidden when nothing is
     omitted; role=status + aria-describedby tie it to the map for
     assistive tech. Ordering is untouched: shown() is already
     eligible-only and the first RENDER_CAP drawable records in
     record order are drawn, exactly as before. */
  function renderMapTruncationNote(drawable, drawn) {
    var note = $('mapTruncationNote');
    var svg = document.querySelector ? document.querySelector('svg.map') : null;
    if (!note) {
      if (!document.createElement) return;
      note = document.createElement('p');
      note.setAttribute('id', 'mapTruncationNote');
      if (svg && svg.parentNode && svg.parentNode.insertBefore) {
        svg.parentNode.insertBefore(note, svg.nextSibling || null);
      } else {
        var title = $('mapTitle');
        if (title && title.parentNode && title.parentNode.appendChild) {
          title.parentNode.appendChild(note);
        }
      }
    }
    note.setAttribute('class', 'empty mapTruncationNote');
    note.setAttribute('role', 'status');
    var omitted = drawable.length - drawn;
    if (omitted <= 0) {
      note.textContent = '';
      note.setAttribute('hidden', '');
      if (svg && svg.removeAttribute) svg.removeAttribute('aria-describedby');
      return;
    }
    var opOmitted = 0, i;
    for (i = drawn; i < drawable.length; i++) {
      if (kindOf(drawable[i]) === 'operator') opOmitted++;
    }
    var utilOmitted = omitted - opOmitted, parts = [];
    if (utilOmitted) parts.push(utilOmitted + ' utility');
    if (opOmitted) parts.push(opOmitted + ' Operator');
    note.textContent = 'Map truncated: showing first ' + drawn + ' of ' + drawable.length +
      ' markers — ' + parts.join(' and ') + (omitted === 1 ? ' marker' : ' markers') +
      ' not drawn. Narrow filters to see the rest.';
    note.removeAttribute('hidden');
    if (svg && svg.setAttribute) svg.setAttribute('aria-describedby', 'mapTruncationNote');
  }
  function renderMap(records, f) {
    /* v31: cap after the drawable filter — undrawable shown records
       consumed cap slots and hid drawable markers past them. */
    var drawable = shown(records, f).filter(function (r) {
      return coord(r.x, 720) !== null && coord(r.y, 520) !== null;
    });
    var list = drawable.slice(0, RENDER_CAP);
    renderMapTruncationNote(drawable, list.length);
    $('heatLayer').innerHTML = list.filter(function (r) { return coord(r.x, 720) !== null && coord(r.y, 520) !== null; }).map(function (r) {
      var fill = kindOf(r) === 'operator' ? 'url(#heatRed)' : idOf(r.id) === 'mid-smoke' ? 'url(#heatViolet)' : 'url(#heatCyan)';
      return '<circle class="heat" cx="' + coord(r.x, 720) + '" cy="' + coord(r.y, 520) + '" r="' + (44 + pctOf(r)) + '" fill="' + fill + '"/>';
    }).join('');
    $('castLayer').innerHTML = list.map(markerSVG).join('');
    /* Phone bug: hidden on SVG <g> is not honoured, so EST rings leaked
       into Cast mode. Populate only when landing is on. */
    /* Inline presentation attributes on every landing element: a stale
       cached stylesheet (service-worker SWR on phone) must never be able
       to hide/thin the amber estimate layer again. Dark underlays first
       for contrast, then bright amber on top. Layer sits above cast. */
    /* Landing is a utility-cast inference; an Operator hold has no
       landing, so corrupt/ETL lx/ly on an operator record draws no ring. */
    $('landingLayer').innerHTML = !state.landing ? '' : list.filter(function (r) { return kindOf(r) !== 'operator' && coord(r.x, 720) !== null && coord(r.y, 520) !== null && coord(r.lx, 720) !== null && coord(r.ly, 520) !== null; }).map(function (r) {
      r = Object.assign({}, r, { x: coord(r.x, 720), y: coord(r.y, 520), lx: coord(r.lx, 720), ly: coord(r.ly, 520) });
      /* a-smoke is the 42% setup: its EST. tag sat under the A SITE plate.
         Pin it above its ring, clear of plate, pill and the 68% ring. */
      var tagPos = own({ 'a-smoke': [478, 40], 'b-flash': [572, 336] }, idOf(r.id));
      /* V19-8: hardcoded tag only near its own landing ring (per-combo
         records elsewhere must label their actual ring). */
      if (tagPos && (Math.abs(tagPos[0] - r.lx) > 140 || Math.abs(tagPos[1] - r.ly) > 140)) tagPos = null;
      var tagX = Math.max(42, Math.min(678, tagPos ? tagPos[0] : r.lx));
      var tagY = Math.max(24, Math.min(506, tagPos ? tagPos[1] : r.ly + 52));
      var d = 'M' + r.x + ' ' + r.y + ' C' + ((r.x + r.lx) / 2) + ' ' + r.y + ' ' + ((r.x + r.lx) / 2) + ' ' + r.ly + ' ' + r.lx + ' ' + r.ly;
      return '<circle class="landGlow" cx="' + r.lx + '" cy="' + r.ly + '" r="38" fill="rgba(255,194,77,.08)" stroke="none" pointer-events="none"/>' +
        '<path d="' + d + '" fill="none" stroke="#070a10" stroke-width="8" stroke-dasharray="9 6" stroke-linecap="round" opacity=".85" pointer-events="none"/>' +
        '<path class="landPath" d="' + d + '" fill="none" stroke="#ffc24d" stroke-width="4.5" stroke-dasharray="9 6" stroke-linecap="round" opacity="1" pointer-events="none"/>' +
        '<circle cx="' + r.lx + '" cy="' + r.ly + '" r="30" fill="none" stroke="#070a10" stroke-width="9" stroke-dasharray="10 6" stroke-linecap="round" opacity=".85" pointer-events="none"/>' +
        '<circle class="landRing" data-for="' + esc(idOf(r.id)) + '" cx="' + r.lx + '" cy="' + r.ly + '" r="30" fill="rgba(255,194,77,.13)" stroke="#ffc24d" stroke-width="5" stroke-dasharray="10 6" stroke-linecap="round" opacity="1" pointer-events="none"/>' +
        '<circle class="landCenter" cx="' + r.lx + '" cy="' + r.ly + '" r="6" fill="#ffd166" stroke="#7a4a00" stroke-width="2" pointer-events="none"/>' +
        '<text class="landTag" data-for="' + esc(idOf(r.id)) + '" x="' + tagX + '" y="' + tagY + '" text-anchor="middle" fill="#ffd166" font-size="16" font-weight="800" letter-spacing="2" paint-order="stroke" stroke="#070a10" stroke-width="6" stroke-linejoin="round" pointer-events="none">EST.</text>';
    }).join('');
    $('antiLayer').innerHTML = state.tab !== 'anti' ? '' : eligiblePlays(records, f).slice(0, RENDER_CAP).filter(function (p) {
      return safeIsArray(p.badge) && safeIsArray(p.anchor) &&
        coord(p.badge[0], 720) !== null && coord(p.badge[1], 520) !== null &&
        coord(p.anchor[0], 720) !== null && coord(p.anchor[1], 520) !== null;
    }).map(function (p) {
      var on = state.play === idOf(p.id);
      /* Badge is a label, not a position: clamp it (and its id text)
         inside the viewBox like the % pill; anchor dot likewise. */
      var bx = Math.max(16, Math.min(704, coord(p.badge[0], 720)));
      var by = Math.max(16, Math.min(504, coord(p.badge[1], 520)));
      var ax = Math.max(4, Math.min(716, coord(p.anchor[0], 720)));
      var ay = Math.max(4, Math.min(516, coord(p.anchor[1], 520)));
      return '<path class="arrow' + (on ? ' on' : '') + '" data-play="' + esc(idOf(p.id)) + '" d="' + esc(safePath(p.route)) + '"/>' +
        '<path class="badgeLink" d="M' + bx + ' ' + by + ' L' + ax + ' ' + ay + '"/>' +
        '<circle class="anchorDot" cx="' + ax + '" cy="' + ay + '" r="4"/>' +
        '<polygon class="bendArrow' + (on ? ' on' : '') + '" data-play="' + esc(idOf(p.id)) + '" points="' + esc(safePoints(p.arrow)) + '"/>' +
        /* B8: transparent r=50 hit disc (~45 CSS px at 326px map width) */
        '<g class="step' + (on ? ' on' : '') + '" data-play="' + esc(idOf(p.id)) + '" tabindex="0" role="button" aria-pressed="' + on + '" aria-label="Anti-strat play ' + esc(idOf(p.id)) + ': ' + esc(text(p.title, 'Untitled play')) + '"><circle class="stepHit" cx="' + bx + '" cy="' + by + '" r="50"/><circle class="stepBadge" cx="' + bx + '" cy="' + by + '" r="15"/><text x="' + bx + '" y="' + (by + 5) + '" text-anchor="middle"' + (idOf(p.id).length > 3 ? ' textLength="26" lengthAdjust="spacingAndGlyphs"' : '') + '>' + esc(idOf(p.id)) + '</text></g>';
    }).join('');
    bindMarkers();
  }

  function cardHTML(r) {
    var note = denomNote(r), key = keyOf(r), sel = state.selectedKey === key;
    return '<button class="tend' + (sel ? ' sel' : '') + '" data-id="' + esc(idOf(r.id)) + '" data-key="' + esc(key) + '" aria-pressed="' + sel + '">' +
      '<span class="row"><b>' + esc(text(r.title, 'Untitled tendency')) + '<span class="phaseTag">' + esc(text(r.phaseTag, '')) + '</span></b>' +
      '<span class="frac">' + (count(r.n) || 0) + '/' + (count(r.denom) || 0) + ' · ' + (isLowerBound(r) ? '≤' : '') + pctOf(r) + '%*</span></span>' +
      '<span>' + esc([text(canonSide(r.side), ''), text(canonPhase(r.phase), '').toLowerCase(),
        text(canonUtility(r.utility), '').toLowerCase()].filter(Boolean).join(' · ')) + '</span>' +
      (note ? '<span class="denomNote">' + esc(note) + '</span>' : '') +
      '<span class="bar' + (kindOf(r) === 'operator' ? ' red' : '') + '"><i style="width:' + pctOf(r) + '%"></i></span></button>';
  }
  function quietHTML(r, f) {
    var title = esc(text(r.title, 'Untitled tendency'));
    /* Same-title suppressed variants (phase/utility clusters) were
       identical rows; name the variant like cardHTML does. */
    var variant = [text(canonSide(r.side), ''), text(canonPhase(r.phase), '').toLowerCase(),
      text(canonUtility(r.utility), '').toLowerCase()].filter(Boolean).join(' · ');
    if (variant) title += ' <span>' + esc(variant) + '</span>';
    /* Gemini v13 P2: suppressed() also catches corrupt evidence, but the
       old copy always claimed 'n<min / not enough data' and coerced an
       invalid n to a fabricated n=0. Invalid data is not a small sample:
       label it invalid and show no invented count. */
    if (!validEvidence(r)) {
      return '<div class="quiet">' + title + ' <span class="phaseTag suppressedTag">◌ INVALID DATA HIDDEN</span> — evidence hidden; invalid sample data, no tendency shown.</div>';
    }
    return '<div class="quiet">' + title + ' <span class="phaseTag suppressedTag">◌ n&lt;' + f.min + ' HIDDEN</span> — not enough data <span class="mono">n=' + count(r.n) + '</span>, below minimum; tendency hidden.</div>';
  }

  function renderPanels(records, f) {
    var util = records.filter(function (r) { return r && typeof r === 'object' && kindOf(r) !== 'operator'; });
    var ops = records.filter(function (r) { return r && typeof r === 'object' && kindOf(r) === 'operator'; });
    var rowsHTML = function (list) {
      var s = shown(list, f), q = suppressed(list, f), total = s.length + q.length;
      return s.slice(0, RENDER_CAP).map(cardHTML).join('') +
        q.slice(0, Math.max(0, RENDER_CAP - s.length)).map(function (r) { return quietHTML(r, f); }).join('') +
        (total > RENDER_CAP ? truncationNote(total, 'tendencies') : '');
    };
    $('panel-tend').innerHTML = rowsHTML(util) ||
      (shown(ops, f).length
        ? '<div class="empty">Operator tendency matches these filters — see the Operator tab and the inspector.</div>'
        : '<div class="empty">No tendencies match these filters. Loosen phase, utility or minimum rounds.</div>');
    $('panel-op').innerHTML = rowsHTML(ops) ||
      '<div class="empty">No Operator tendency matches these filters.</div>';
    var plays = scopedPlays(f);
    /* Best-variant and in-combo lookups precomputed once: per-play
       bestForId + full dataRecords rescan made this O(plays x records). */
    var best = bestById(records, f), comboIds = Object.create(null);
    if (plays.length) dataRecords().forEach(function (rawR) {
      var x = snapshotRecord(rawR);
      /* v26: unreadable phase/utility/kind is not combo evidence
         (visible() excludes it under every filter). */
      if (x && inScope(x, f) &&
          x.phase !== UNREADABLE && x.utility !== UNREADABLE && x.kind !== UNREADABLE &&
          !blankPhaseUtility(x)) {
        var xid = idOf(x.id);
        if (xid !== null) comboIds[xid] = true;
      }
    });
    /* v33: eligible plays first (stable within each group), as shown
       cards precede quiet rows — the cap sliced scoped order, so
       250 ineligible plays hid every eligible play card while its
       route/step still drew on the map. */
    var playRows = plays.map(function (p) {
      var tid = idOf(p.tendencyId);
      var r = tid === null ? null : own(best, tid);
      /* v23: no linked tendency / tendency absent from this combo is
         not 'below current filters' — loosening filters cannot fix it. */
      var inCombo = tid !== null && own(comboIds, tid) === true;
      var drawable = drawablePlay(p);
      var ev = !drawable ? 'Route not drawable — missing/invalid route geometry.'
        : tid === null ? 'No tendency linked to this play.'
        : !r ? (inCombo ? 'Evidence below current filters.' : 'Linked tendency not in this combo data.')
        : !validEvidence(r) ? 'Evidence hidden — invalid sample data.'
        : count(r.n) < f.min ? 'Evidence hidden — below minimum sample n≥' + f.min + '.'
        : 'Evidence: ' + esc(text(r.title, 'Untitled tendency')) + ' ' + count(r.n) + '/' + count(r.denom) + ' · ' + (isLowerBound(r) ? '≤' : '') + pctOf(r) + '%*' + (denomNote(r) ? ' — ' + esc(denomNote(r)) : '');
      return { p: p, tid: tid, ev: ev,
        eligible: drawable && !!r && validEvidence(r) && count(r.n) >= f.min };
    });
    playRows = playRows.filter(function (row) { return row.eligible; })
      .concat(playRows.filter(function (row) { return !row.eligible; }));
    $('panel-anti').innerHTML = plays.length ? playRows.slice(0, RENDER_CAP).map(function (row) {
      var p = row.p;
      return '<button class="play' + (state.play === idOf(p.id) ? ' on' : '') + '" data-play="' + esc(idOf(p.id)) + '" data-id="' + esc(row.tid || '') + '" aria-pressed="' + (state.play === idOf(p.id)) + '">' +
        '<span class="mono">' + esc(idOf(p.id)) + '</span> ' + esc(text(p.title, 'Untitled play')) + '<small>' + row.ev + '</small></button>';
    }).join('') + (plays.length > RENDER_CAP ? truncationNote(plays.length, 'plays') : '')
      : '<div class="empty">No anti-strat plays in this data set.</div>';
    bindCards();
  }

  function renderKpis(records, f) {
    /* Top-setup ranking: exact ratio (float division ties huge-count
       ratios whose exact order differs, then the n tiebreak crowned
       the lower ratio — pctOf is already BigInt-exact), then larger
       n, provenance, drawable coords, completeness. Without the
       later tiebreaks the headline provenance/coords depended on
       record order at equal ratio+n. */
    var list = shown(records, f).slice().sort(function (a, b) {
      var cmp = 0;
      if (typeof BigInt !== 'undefined') {
        var lhs = BigInt(count(a.n)) * BigInt(count(b.denom));
        var rhs = BigInt(count(b.n)) * BigInt(count(a.denom));
        cmp = lhs > rhs ? -1 : lhs < rhs ? 1 : 0;
      } else cmp = (count(b.n) / count(b.denom)) - (count(a.n) / count(a.denom));
      if (cmp !== 0) return cmp;
      if (count(a.n) !== count(b.n)) return count(b.n) - count(a.n);
      if (provenanceRank(a) !== provenanceRank(b)) return provenanceRank(b) - provenanceRank(a);
      var xa = coord(a.x, 720) !== null && coord(a.y, 520) !== null ? 1 : 0;
      var xb = coord(b.x, 720) !== null && coord(b.y, 520) !== null ? 1 : 0;
      if (xa !== xb) return xb - xa;
      return completeness(b) - completeness(a) || compareDeterministic(a, b);
    });
    var top = list[0];
    /* Operator KPI is a combo-level headline: compute it from opponent/map/side
       only, so utility/phase filters cannot blank it, but still respect the
       minimum-sample suppression rule. */
    var op = operatorRecord(f); /* G3: kind-based, valid, largest-n */
    var meta = dataMeta();
    var combo = safeGet(meta, 'roundsByCombo');
    if (!combo || typeof combo !== 'object' || safeIsArray(combo)) combo = {};
    var comboKey = f.opponent + '|' + f.map;
    /* B7/R3: a real 0-round combo displays 0*; missing or corrupt values
       (null/''/boolean/negative/fractional/non-numeric) display an honest
       dash, never the sampled fallback or a coerced/fabricated total.
       v23: nested meta getters/Proxies degrade to the dash, and a
       whitespace-variant combo key still finds its rounds. */
    var rawRounds = null;
    try {
      /* '|' inside a label makes the opponent|map key ambiguous
         ('A|B'+'C' collides with 'A'+'B|C' and showed the other
         combo's rounds). The ETL rejects '|' in labels; here the
         honest display is the dash, never a guessed combo total. */
      if (f.opponent.indexOf('|') === -1 && f.map.indexOf('|') === -1) {
        var exact = Object.prototype.hasOwnProperty.call(combo, comboKey)
          ? count(safeGet(combo, comboKey)) : null;
        if (exact !== null) rawRounds = exact;
        else {
          var keys = [];
          try { keys = Object.keys(combo); } catch (e) { keys = []; }
          var foldedComboKey = foldCase(comboKey).replace(/\s*\|\s*/g, '|'); /* parts scopeText'd: fold once */
          /* Bounded variant scan: a corrupt 100k-key combo object must
             not be folded key-by-key on every render. */
          for (var ki = 0; ki < Math.min(keys.length, 10000); ki++) {
            if (keys[ki].length > 2048) continue;
            var normKey = scopeFold(keys[ki]).replace(/\s*\|\s*/g, '|'); /* v26 */
            if (normKey === foldedComboKey) {
              /* Conflicting variant keys: smallest valid count wins
                 regardless of key order (never overstate rounds). */
              var cand = count(safeGet(combo, keys[ki]));
              if (cand !== null && (rawRounds === null || cand < rawRounds)) rawRounds = cand;
            }
          }
        }
      }
    } catch (e) { rawRounds = null; }
    var roundsSrc = sourceToken(safeGet(meta, 'roundsByComboSource'));
    /* v26: exact allowlist (ETL emits 'lower_bound'; record-level
       tokens mirror isLowerBound). The old suffix rule labelled
       'fake_lower_bound'/'evil_lower_bound' as a proven lower bound. */
    var roundsLb = ['lower_bound', 'observed_rounds_lower_bound',
      'observed_cast_rounds_lower_bound'].indexOf(roundsSrc) !== -1;
    var roundsUnknownSrc = roundsSrc === null ||
      (roundsSrc !== '' && !roundsLb &&
      ['eligible_rounds', 'observed_rounds', 'sample', 'rounds_sampled'].indexOf(roundsSrc) === -1);
    var rounds = rawRounds === null ? '—'
      : rawRounds + '*' + (roundsLb ? ' (lb)' : roundsUnknownSrc ? ' (unverified source)' : '');
    $('kpiRounds').textContent = rounds;
    $('kpiTop').textContent = top ? count(top.n) + '/' + count(top.denom) + '*' + (isLowerBound(top) ? ' (lb)' : '') : '—';
    $('kpiTopLabel').textContent = top ? 'top · ' + text(top.title, 'setup') + ' · ' + (isLowerBound(top) ? '≤' : '') + pctOf(top) + '%' + (isLowerBound(top) ? ' (upper bound)' : denomNote(top) ? ' (unverified denominator)' : '') : 'top setup';
    $('kpiOp').textContent = validEvidence(op) && count(op.n) >= f.min ? count(op.n) + '/' + count(op.denom) + '*' + (isLowerBound(op) ? ' (lb)' : '') : '—';
    var opLabel = $('kpiOpLabel');
    /* Unverified denominator labelled here and on the ribbon, as the
       top-setup label already did — plain KPI/ribbon presented it as
       an exact eligible-rounds rate. */
    if (opLabel) opLabel.textContent = op && count(op.n) >= f.min
      ? 'Operator · ' + text(op.title, 'holds') + (isLowerBound(op) ? ' (upper bound)' : denomNote(op) ? ' (unverified denominator)' : '')
      : 'Operator holds';
    $('kpiPlays').textContent = eligiblePlays(records, f).length;
    $('ribbonRounds').textContent = rounds;
    /* N3: ribbon side denominator obeys the same suppression as KPI;
       a missing/suppressed side is a bare dash, not '—*'. */
    $('ribbonSide').textContent = validEvidence(op) && count(op.n) >= f.min ? count(op.denom) + '*' + (isLowerBound(op) ? ' (lb)' : denomNote(op) ? ' (unverified source)' : '') : '—';
    $('ribbonSideLabel').textContent = f.side.toLowerCase();
    $('ribbonMin').textContent = 'n≥' + f.min;
    $('legendMin').textContent = 'n<' + f.min;
  }

  function syncPlays() {
    document.querySelectorAll('.play,.step').forEach(function (e) {
      var on = e.dataset.play === state.play;
      e.classList.toggle('on', on);
      if (e.hasAttribute('aria-pressed')) e.setAttribute('aria-pressed', String(on));
    });
    document.querySelectorAll('.arrow,.bendArrow').forEach(function (e) {
      e.classList.toggle('on', e.dataset.play === state.play);
    });
  }

  function select(id, records, key) {
    var f = filters();
    var pool = records || visible();
    /* Never fall back to another opponent/map/side combo: that presented
       evidence from outside the active filters as if it matched them.
       Composite key wins so same-id phase/utility variants select the
       exact card/marker clicked. */
    var r = key ? pool.filter(function (x) {
      return x && typeof x === 'object' && validEvidence(x) && count(x.n) >= f.min && keyOf(x) === key;
    })[0] : bestForId(pool, idOf(id), f);
    if (r && (!validEvidence(r) || count(r.n) < f.min)) r = null;
    if (!r) {
      state.selectedId = null; state.selectedKey = null;
      $('insTitle').textContent = 'No tendency meets these filters';
      $('insFrac').textContent = '—'; $('insPct').textContent = '—';
      $('insPhase').textContent = '—'; $('insTiming').textContent = '—';
      $('insTarget').textContent = '—'; $('insConf').textContent = '—';
      $('insDesc').textContent = 'Loosen phase, utility or minimum rounds to see evidence. Suppressed tendencies stay hidden.';
      $('insCue').textContent = 'NO EVIDENCE SELECTED';
      $('execEyebrow').textContent = 'EXECUTION';
      $('insSteps').innerHTML = '';
      $('ctxEvidence').textContent = '—';
      document.querySelectorAll('[data-id]:not(.play)').forEach(function (e) {
        e.classList.remove('sel');
        if (e.hasAttribute('aria-pressed')) e.setAttribute('aria-pressed', 'false');
      });
      syncPlays();
      return;
    }
    state.selectedId = idOf(r.id); state.selectedKey = keyOf(r);
    /* Linked play sync must obey the same eligibility as route/KPI:
       a suppressed or non-drawable linked play must not be revived as
       the selected play after render() shifted away from it. A play the
       user explicitly picked for this same tendency (even a manual
       suppressed/non-drawable one, or an alternate play) is kept, not
       overridden by r.play. Otherwise sync to the eligible linked play,
       or clear the selection when there is none. */
    var linkedId = idOf(r.play);
    var linked = linkedId === null ? null
      : eligiblePlays(pool, f).filter(function (p) { return idOf(p.id) === linkedId; })[0] || null;
    var current = scopedPlays(f).filter(function (p) { return idOf(p.id) === state.play; })[0] || null;
    var currentMatches = !!(current && idOf(current.tendencyId) === idOf(r.id));
    if (!currentMatches) state.play = linked ? linkedId : null;
    var shownPlay = currentMatches ? idOf(current.id) : (linked ? linkedId : null);
    $('insTitle').textContent = text(r.title, 'Untitled tendency');
    $('insFrac').textContent = count(r.n) + '/' + count(r.denom) + '*' + (isLowerBound(r) ? ' (lb)' : '');
    $('insPct').textContent = (isLowerBound(r) ? '≤' : '') + pctOf(r) + '%*';
    var phaseLabel = text(canonPhase(r.phase), '');
    $('insPhase').textContent = ['Early 0\u201320s', 'Mid 20\u201340s', 'Late 40s+'].indexOf(phaseLabel) !== -1
      ? phaseLabel.replace(/^(Early|Mid|Late) /, '') : phaseLabel || '—';
    $('insTiming').textContent = text(r.timing);
    $('insTarget').textContent = text(r.target);
    $('insConf').textContent = text(r.confidence);
    $('insDesc').textContent = text(r.desc) + (denomNote(r) ? ' ' + denomNote(r) : '');
    $('insCue').textContent = text(r.cue);
    $('execEyebrow').textContent = 'EXECUTION' + (shownPlay === null ? '' : ' · LINKED PLAY ' + shownPlay);
    $('insSteps').innerHTML = (safeIsArray(r.steps) ? r.steps : []).map(function (s) {
      var label = text(s, ''); return label ? '<span class="stepChip">' + esc(label) + '</span>' : '';
    }).join('');
    $('ctxEvidence').textContent = count(r.n) + '/' + count(r.denom) + ' rounds*' + (isLowerBound(r) ? ' (lb)' : '');
    /* B2: .play data-id=tendencyId desynced aria-pressed from state.play. */
    document.querySelectorAll('[data-id]:not(.play)').forEach(function (e) {
      var on = e.dataset.key ? e.dataset.key === state.selectedKey : e.dataset.id === state.selectedId;
      e.classList.toggle('sel', on);
      if (e.hasAttribute('aria-pressed')) e.setAttribute('aria-pressed', String(on));
    });
    syncPlays();
  }

  function syncContext(f) {
    $('ctxOpponent').textContent = f.opponent;
    $('ctxMap').textContent = f.map;
    $('ctxSide').textContent = f.side;
    $('ctxPhase').textContent = f.phase;
    $('filterFabLabel').textContent = 'Filters · ' + f.side + ' · ' + f.phase.split(' ')[0] + ' · n≥' + f.min;
  }

  function render(keepSelection) {
    var f = filters(), records = visible();
    var list = shown(records, f);
    /* N1: if filters/suppression made the active play ineligible, shift
       to the first eligible play (or none) instead of leaving state.play
       pointing at a hidden route/card/inspector evidence. */
    var plays = eligiblePlays(records, f);
    /* R1: only filter/tab changes (keepSelection=false) auto-shift away from
       a suppressed play. A manual click on a suppressed play card
       (setPlay -> render(true)) stays selected with an honestly empty
       inspector, instead of being silently overridden. */
    if (!keepSelection && !plays.some(function (p) { return idOf(p.id) === state.play; })) {
      state.play = plays.length ? idOf(plays[0].id) : null;
      if (state.tab === 'anti') { state.selectedId = plays.length ? idOf(plays[0].tendencyId) : null; state.selectedKey = null; }
    }
    if (!list.some(function (r) { return keyOf(r) === state.selectedKey; })) {
      var remapped = remappedSelection(list);
      if (remapped) { state.selectedId = idOf(remapped.id); state.selectedKey = keyOf(remapped); }
      var activePlay = scopedPlays(f).filter(function (p) { return idOf(p.id) === state.play; })[0];
      /* No exact variant chosen yet (initial state / play click): honour
         selectedId regardless of ETL record order instead of silently
         selecting whichever utility row happens to be first. A stale
         exact key does not get this fallback (no variant revival). */
      var byId = !remapped && !state.selectedKey && state.selectedId
        ? bestForId(list, state.selectedId, f) : null;
      var first = remapped ? remapped : byId ? byId
        : state.tab === 'op' ? list.filter(function (r) { return kindOf(r) === 'operator'; })[0]
        : state.tab === 'anti' ? (activePlay ? bestForId(list, idOf(activePlay.tendencyId), f) : null)
        : list.filter(function (r) { return kindOf(r) !== 'operator'; })[0] || list[0]; /* utility=Operator: operator-only list still selects */
      /* keepSelection manual suppressed play: selectedId names evidence
         outside shown list; do not silently swap in unrelated evidence. */
      if (!(keepSelection && state.tab === 'anti' && activePlay && idOf(activePlay.tendencyId) === state.selectedId && !first)) {
        state.selectedId = first ? idOf(first.id) : null;
        state.selectedKey = first ? keyOf(first) : null;
      }
    }
    syncHeaderHeight();
    renderMap(records, f);
    renderPanels(records, f);
    renderKpis(records, f);
    syncContext(f);
    select(state.selectedId, records, state.selectedKey);
    applyLayer();
    setLayer($('antiLayer'), state.tab === 'anti');
  }

  function bindMarkers() {
    document.querySelectorAll('.marker,.step').forEach(function (e) {
      e.addEventListener('click', function () {
        if (e.dataset.play) return setPlay(e.dataset.play);
        select(e.dataset.id, null, e.dataset.key);
      });
      e.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); e.dispatchEvent(new Event('click')); }
      });
    });
  }
  function bindCards() {
    document.querySelectorAll('.tend').forEach(function (e) {
      e.addEventListener('click', function () { select(e.dataset.id, null, e.dataset.key); });
    });
    document.querySelectorAll('.play').forEach(function (e) {
      e.addEventListener('click', function () { setPlay(e.dataset.play); });
    });
  }
  function setPlay(n) {
    /* B3: render() recreates step/play DOM, dropping keyboard focus. */
    var ae = document.activeElement;
    var focusSel = ae && ae.dataset && ae.dataset.play
      ? (ae.classList.contains('step') ? '.step' : ae.classList.contains('play') ? '.play' : null)
      : null;
    var p = scopedPlays(filters()).filter(function (x) { return idOf(x.id) === idOf(n); })[0];
    if (!p) return; /* cross-combo/unknown play id: never phantom state */
    state.play = idOf(p.id);
    state.selectedId = idOf(p.tendencyId); state.selectedKey = null;
    render(true); /* select() empties inspector if evidence is filtered/suppressed */
    if (focusSel) {
      var next = Array.prototype.filter.call(document.querySelectorAll(focusSel),
        function (e) { return e.dataset.play === state.play; })[0];
      if (next) next.focus({ preventScroll: true });
    }
  }

  function setLayer(el, visible) {
    /* SVG <g> has no reflected `hidden` IDL property in Chrome: assigning
       assigning .hidden=false only creates an expando, leaving the content
       attribute in place. With [hidden]{display:none!important} that kept
       the populated landing/anti layers permanently invisible on phone.
       Toggle the attribute itself. */
    if (visible) el.removeAttribute('hidden');
    else el.setAttribute('hidden', '');
    el.style.display = visible ? '' : 'none';
    el.setAttribute('aria-hidden', String(!visible));
  }
  function applyLayer() {
    setLayer($('landingLayer'), state.landing);
    /* v33: the landing layer is decorative (index: aria-hidden +
       pointer-events none, no interactive children); setLayer flips
       aria-hidden with visibility for the interactive anti layer,
       but EST rings/text must stay hidden from AT or every ring
       announces a bare 'EST.' when the layer is shown. */
    $('landingLayer').setAttribute('aria-hidden', 'true');
    /* Phone readability: .30 made markers/% pills/map unreadable under the
       EST layer. Keep cast clearly secondary to amber, but legible. */
    $('castLayer').style.opacity = state.landing ? '.62' : '1';
    $('heatLayer').style.opacity = state.landing ? '.50' : '1';
    $('castBtn').setAttribute('aria-pressed', String(!state.landing));
    $('landBtn').setAttribute('aria-pressed', String(state.landing));
    $('mapTitle').textContent = state.landing ? 'Estimated landing zones — dashed rings' : 'Utility cast positions — observed';
  }
  $('castBtn').onclick = function () { state.landing = false; render(true); };
  $('landBtn').onclick = function () { state.landing = true; render(true); };

  var tabBtns = Array.prototype.slice.call(document.querySelectorAll('[data-tab]'));
  function activateTab(b, focus) {
    state.tab = b.dataset.tab;
    tabBtns.forEach(function (x) {
      x.setAttribute('aria-selected', String(x === b));
      x.tabIndex = x === b ? 0 : -1;
    });
    ['tend', 'op', 'anti'].forEach(function (k) { $('panel-' + k).hidden = k !== state.tab; });
    if (state.tab === 'op') { var opRec = operatorRecord(filters()); state.selectedId = opRec ? idOf(opRec.id) : null; state.selectedKey = opRec ? keyOf(opRec) : null; }
    if (state.tab === 'anti') {
      var p = scopedPlays(filters()).filter(function (x) { return idOf(x.id) === state.play; })[0];
      if (p) { state.play = idOf(p.id); state.selectedId = idOf(p.tendencyId); state.selectedKey = null; }
    }
    render(false);
    if (focus) b.focus();
  }
  tabBtns.forEach(function (b, i) {
    b.onclick = function () { activateTab(b, false); };
    b.onkeydown = function (ev) {
      var j = null;
      if (ev.key === 'ArrowRight') j = (i + 1) % tabBtns.length;
      else if (ev.key === 'ArrowLeft') j = (i - 1 + tabBtns.length) % tabBtns.length;
      else if (ev.key === 'Home') j = 0;
      else if (ev.key === 'End') j = tabBtns.length - 1;
      if (j !== null) { ev.preventDefault(); activateTab(tabBtns[j], true); }
    };
  });

  function fill(id, options) {
    var seen = Object.create(null), clean = [];
    (trySlice(options) || []).forEach(function (o) {
      /* Option value is the raw label, text is its canonical form:
         scopeText is not idempotent (U+FE58 -> em dash -> hyphen),
         so a canonicalised value re-folded in filters() selected a
         different combo than the records it was derived from. */
      var value = typeof o === 'string' ? o : o && o.value;
      var label = typeof o === 'string' ? o : o && o.label;
      if (typeof value !== 'string' || value.length > 1024 || value.trim() === '' ||
          clean.length >= 1024 || Object.prototype.hasOwnProperty.call(seen, value)) return;
      seen[value] = true;
      /* v31: cap the display label — NFKC expansion turned a 1024-char
         vocab entry into an ~18k option label (x1024 options). */
      clean.push({ value: value, label: capDisplay(typeof label === 'string' && label !== '' ? label : value, 512) });
    });
    /* Explicit value=: without it the browser derives the option value
       from its text with whitespace stripped/collapsed, so a vocab
       entry could silently stop matching its own records. */
    $(id).innerHTML = clean.map(function (o) {
      return '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>';
    }).join('');
  }
  /* Corrupt/partial option lists must not hide combos: canonicalise the
     vocab and union it with values derived from the records themselves
     (provided order first, derived additions after). */
  var derive = function (field) {
    var seen = Object.create(null), out = [], records = dataRecords();
    for (var i = 0; i < records.length && out.length < 1024; i++) {
      var r = records[i];
      if (!r || typeof r !== 'object') continue;
      var raw = safeGet(r, field);
      if (typeof raw === 'string' && raw.length > 1024) continue; /* over-cap label: no option */
      var v = canonField(field, raw);
      /* Dedupe on the comparison fold of the canonical form (fold
         once: v is scopeText output), keep the raw label as the
         option value (see fill). */
      if (typeof v === 'string' && v !== '' &&
          !Object.prototype.hasOwnProperty.call(seen, foldCase(v))) {
        seen[foldCase(v)] = true; out.push(raw);
      }
    }
    return out;
  };
  var pick = function (opts, field, prefix) {
    /* v31: record-derived values reserve cap slots — 1024 junk vocab
       entries crowded the real combos out of the select entirely.
       Output order is unchanged (prefix, provided order, derived
       additions); only which entries survive the cap changes. */
    var entry = function (o) {
      if (typeof o === 'string' && o.length > 1024) return null;
      var v = canonField(field, o);
      if (typeof v !== 'string' || v === '') return null;
      var isPrefix = prefix && foldCase(v) === foldCase(prefix);
      if (isPrefix) v = prefix;
      return { value: isPrefix ? prefix : o, label: v, key: foldCase(v) };
    };
    var derivedEntries = [], derivedSeen = Object.create(null);
    derive(field).forEach(function (o) {
      var e = entry(o);
      if (e && !Object.prototype.hasOwnProperty.call(derivedSeen, e.key)) {
        derivedSeen[e.key] = true; derivedEntries.push(e);
      }
    });
    var seen = Object.create(null), out = [];
    var reservedLeft = derivedEntries.length;
    var push = function (e) {
      if (!e || out.length >= 1024 ||
          Object.prototype.hasOwnProperty.call(seen, e.key)) return false;
      seen[e.key] = true;
      if (Object.prototype.hasOwnProperty.call(derivedSeen, e.key)) reservedLeft--;
      out.push({ value: e.value, label: e.label });
      return true;
    };
    if (prefix) push(entry(prefix));
    var provided = trySlice(opts) || [];
    for (var i = 0; i < provided.length && out.length < 1024; i++) {
      var e = entry(provided[i]);
      if (!e || Object.prototype.hasOwnProperty.call(seen, e.key)) continue;
      if (!Object.prototype.hasOwnProperty.call(derivedSeen, e.key) &&
          out.length + reservedLeft >= 1024) continue; /* keep derived slots */
      push(e);
    }
    derivedEntries.forEach(push);
    return out;
  };
  fill('fOpponent', pick(dataList('opponents'), 'opponent')); fill('fMap', pick(dataList('maps'), 'map'));
  fill('fSide', pick(dataList('sides'), 'side')); fill('fPhase', pick(dataList('phases'), 'phase', 'All phases'));
  fill('fUtility', pick(dataList('utilities'), 'utility', 'All utility'));
  ['fOpponent', 'fMap', 'fSide', 'fPhase', 'fUtility', 'fMin'].forEach(function (id) {
    $(id).addEventListener('change', function () { render(false); });
  });

  /* mobile bottom sheet: move the same filter bar, never duplicate ids */
  var mq = matchMedia('(max-width:860px)'), bar = $('filterBar');
  function place() {
    /* Moving the filter bar across the breakpoint must not strand focus
       inside the closed inert sheet (mobile) or drop it to <body>
       (desktop): remember a focused filter control and restore sanely. */
    var ae = document.activeElement, focusedInBar = false, el = ae;
    while (el) { if (el === bar) { focusedInBar = true; break; } el = el.parentElement || el.parent; }
    if (mq.matches) {
      $('sheetFilters').appendChild(bar);
      if (focusedInBar && !$('sheet').classList.contains('open')) $('openFilters').focus();
    } else {
      document.querySelector('.row3').insertBefore(bar, document.querySelector('.kpis'));
      /* B4: resize to desktop with sheet open left .open/scrim/aria stuck. */
      var wasSheetOpen = $('sheet').classList.contains('open');
      closeSheet(false);
      if (focusedInBar && ae && ae.focus) ae.focus();
      else if (wasSheetOpen && ae === $('closeFilters')) { var firstFilter = bar.querySelector ? bar.querySelector('select') : null; if (firstFilter) firstFilter.focus(); }
    }
  }
  if (mq.addEventListener) mq.addEventListener('change', place);
  window.addEventListener('resize', syncHeaderHeight);
  window.addEventListener('orientationchange', syncHeaderHeight);
  if (window.visualViewport && window.visualViewport.addEventListener) window.visualViewport.addEventListener('resize', syncHeaderHeight);
  if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(syncHeaderHeight);
  if (window.ResizeObserver) {
    var headEl = document.querySelector('header');
    if (headEl) new ResizeObserver(syncHeaderHeight).observe(headEl, { box: 'border-box' });
  }
  place();
  /* Gemini v13 P2: a translated-off-screen sheet is still keyboard/AT
     reachable. Closed sheet must be inert + visibility:hidden (CSS) +
     aria-hidden, in sync; open removes inert before focusing inside. */
  function setBackgroundInert(inert) {
    /* F8: aria-modal sheet must trap focus: background regions inert
       while open, restored on close (before focus returns to FAB). */
    document.querySelectorAll('header,.row2,main,footer').forEach(function (el) {
      if (inert) el.setAttribute('inert', ''); else el.removeAttribute('inert');
      el.inert = inert;
    });
  }
  function setSheetInert(inert) {
    var sheet = $('sheet');
    if (inert) sheet.setAttribute('inert', ''); else sheet.removeAttribute('inert');
    sheet.inert = inert;
  }
  var moreChip = document.querySelector ? document.querySelector('.moreChip') : null;
  if (moreChip) moreChip.onclick = function () {
    var strip = $('contextStrip'), open = strip.classList.toggle('contextExpanded');
    moreChip.setAttribute('aria-expanded', String(open));
    moreChip.setAttribute('aria-label', open ? 'Hide side and phase' : 'Show side and phase');
    moreChip.textContent = open ? '- less' : '+2 more';
  };
  $('openFilters').onclick = function () { if (document.body) document.body.classList.add('sheetOpen'); $('sheet').classList.add('open'); setSheetInert(false); setBackgroundInert(true); $('sheet').setAttribute('aria-hidden', 'false'); $('scrim').classList.add('open'); $('openFilters').setAttribute('aria-expanded', 'true'); var firstSel = $('sheet').querySelector ? $('sheet').querySelector('select') : null; (firstSel || $('closeFilters')).focus(); };
  function closeSheet(restoreFocus) { var wasOpen = $('sheet').classList.contains('open'); if (document.body) document.body.classList.remove('sheetOpen'); $('sheet').classList.remove('open'); setSheetInert(true); setBackgroundInert(false); $('sheet').setAttribute('aria-hidden', 'true'); $('scrim').classList.remove('open'); $('openFilters').setAttribute('aria-expanded', 'false'); if (wasOpen && restoreFocus !== false) $('openFilters').focus(); }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeSheet(); });
  $('closeFilters').onclick = closeSheet;
  $('scrim').onclick = closeSheet;

  render(false);

  /* PWA install: native prompt on Chromium, Share-sheet hint on iOS Safari. */
  var installBtn = $('installBtn'), deferredPrompt = null;
  var standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  var isIOS = (/iphone|ipad|ipod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) && !window.MSStream;
  if (installBtn && !standalone && isIOS) { installBtn.hidden = false; syncHeaderHeight(); }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferredPrompt = e;
    if (installBtn && !standalone) { installBtn.hidden = false; syncHeaderHeight(); }
  });
  window.addEventListener('appinstalled', function () {
    deferredPrompt = null; if (installBtn) installBtn.hidden = true; syncHeaderHeight();
  });
  if (installBtn) installBtn.onclick = function () {
    if (deferredPrompt) {
      var promptEvent = deferredPrompt; deferredPrompt = null;
      try {
        var shown = promptEvent.prompt();
        if (shown && shown.catch) shown.catch(function () {});
      } catch (e) { /* prompt already used / unavailable */ }
      if (promptEvent.userChoice && promptEvent.userChoice.then) {
        promptEvent.userChoice.then(function () { installBtn.hidden = true; syncHeaderHeight(); })
          .catch(function () { installBtn.hidden = true; syncHeaderHeight(); });
      } else { installBtn.hidden = true; syncHeaderHeight(); }
    } else {
      var hint = $('installHint');
      if (hint) { hint.hidden = false; hint.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); }
    }
  };

  /* Offline badge: visible only when the device reports offline, so the
     cached PWA state is explicit instead of silently stale. */
  function syncOffline() { var b = $('offlineBadge'); if (b) b.hidden = navigator.onLine; syncHeaderHeight(); }
  window.addEventListener('online', syncOffline);
  window.addEventListener('offline', syncOffline);
  syncOffline();

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(function (reg) { return reg.update(); })
      .catch(function () { /* PWA is progressive enhancement */ });
  }
})();
