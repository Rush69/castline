/* CASTLINE sample data model.
   ALL records are fictional sample data (labelled SAMPLE in the UI).
   Shape mirrors what the GRID ETL (etl/aggregate.py) emits from real
   cast-position + cast-time telemetry: one aggregate record per
   opponent/map/side/phase/utility tendency. Landing coordinates are
   INFERENCE for the dashed estimate layer, never observed telemetry. */
(function (root) {
  'use strict';
  var OPPONENTS = ['Team Aurora*', 'Team Nova*'];
  var MAPS = ['Skyline*', 'Harbor*'];
  var SIDES = ['Defense', 'Attack'];

  /* Base tendency templates (fictional). x/y = observed cast position on the
     original schematic (720x520). lx/ly = inferred landing estimate. */
  var TEMPLATES = [
    { id: 'a-recon', kind: 'utility', title: 'A-main recon cast', utility: 'Recon', phase: 'Early 0–20s', phaseTag: 'EARLY',
      n: 44, denom: 65, x: 455, y: 150, lx: 540, ly: 160, glyph: 'eye', timing: '0:12*', target: 'A main',
      cue: 'WAIT · swing on recon expiry', play: '01',
      desc: 'Observed cast position, early phase. Landing shown only as a dashed estimate.',
      steps: ['S1 bait recon', 'S2 swing on expiry', 'S3 execute A'] },
    { id: 'mid-smoke', kind: 'utility', title: 'Mid smoke cast', utility: 'Smoke', phase: 'Early 0–20s', phaseTag: 'EARLY',
      n: 35, denom: 65, x: 330, y: 285, lx: 392, ly: 242, glyph: 'cloud', timing: '0:18*', target: 'Mid doors',
      cue: 'FORCE · pressure before smoke', play: '01',
      desc: 'Observed cast position controlling mid timing, early phase.',
      steps: ['S1 pressure mid', 'S2 force smoke', 'S3 rotate'] },
    { id: 'b-flash', kind: 'utility', title: 'B-entry flash cast', utility: 'Flash', phase: 'Mid 20–40s', phaseTag: 'MID',
      n: 29, denom: 62, x: 455, y: 370, lx: 572, ly: 380, glyph: 'burst', timing: '0:31*', target: 'B entry',
      cue: 'HOLD · anti-flash B entry', play: '03',
      desc: 'Observed cast position before B contact, mid phase.',
      steps: ['S1 anti-flash angle', 'S2 hold entry', 'S3 trade contact'] },
    { id: 'a-smoke', kind: 'utility', title: 'A choke smoke cast', utility: 'Smoke', phase: 'Early 0–20s', phaseTag: 'EARLY',
      n: 27, denom: 65, x: 402, y: 98, lx: 478, ly: 82, glyph: 'cloud', timing: '0:09*', target: 'A choke',
      cue: 'SAVE · flash the smoke exit', play: '01',
      desc: 'Observed cast position at the A choke, early phase.',
      steps: ['S1 save flash', 'S2 flash smoke exit', 'S3 clear choke'] },
    { id: 'operator', kind: 'operator', title: 'Operator holds A-long', utility: 'Operator', phase: 'Early 0–20s', phaseTag: 'OPENING',
      n: 41, denom: 65, x: 610, y: 165, lx: null, ly: null, glyph: 'diamond', timing: '0:05*', target: 'A long',
      cue: 'FLASH · before crossing mid', play: '02',
      desc: 'Operator opening-angle tendency across sampled rounds.',
      steps: ['S1 flash angle', 'S2 cross mid', 'S3 no dry-peek'] },
    { id: 'late-lurk', kind: 'utility', title: 'Late-round lurk', utility: 'Recon', phase: 'Late 40s+', phaseTag: 'LATE',
      n: 12, denom: 58, x: 250, y: 430, lx: 320, ly: 420, glyph: 'eye', timing: '0:47*', target: 'B lane',
      cue: 'WATCH · late lurk timing', play: '03',
      desc: 'Below minimum sample — tendency hidden until more rounds are sampled.',
      steps: ['S1 watch flank', 'S2 time the lurk', 'S3 punish rotate'] },
    { id: 'b-op-rotate', kind: 'operator', title: 'B Operator rotation', utility: 'Operator', phase: 'Mid 20–40s', phaseTag: 'MID',
      n: 9, denom: 62, x: 560, y: 395, lx: null, ly: null, glyph: 'diamond', timing: '0:28*', target: 'B site',
      cue: 'TRACK · rotation timing', play: '02',
      desc: 'Below minimum sample — tendency hidden until more rounds are sampled.',
      steps: ['S1 track rotation', 'S2 fake B pressure', 'S3 hit A'] }
  ];

  var PLAYS = [
    { id: '01', tendencyId: 'a-recon', title: 'Bait the A recon, swing on its expiry.', route: 'M150 442 C235 430 292 372 330 312 C362 262 402 214 436 184', badge: [150, 442], anchor: [330, 312], arrow: '436,184 419,181 427,197' },
    { id: '02', tendencyId: 'operator', title: 'Flash the Operator angle before crossing mid.', route: 'M360 300 C440 292 515 252 578 202', badge: [382, 338], anchor: [470, 282], arrow: '578,202 561,200 569,215' },
    { id: '03', tendencyId: 'b-flash', title: 'Late B split after entry utility is spent.', route: 'M300 462 C400 458 472 432 518 400', badge: [300, 462], anchor: [488, 420], arrow: '518,400 501,399 508,414' }
  ];

  /* Deterministic fictional variants so every filter combination has data.
     Multipliers only scale the invented counts; nothing here is real. */
  var OPP_FACTOR = { 'Team Aurora*': 1, 'Team Nova*': 0.82 };
  var MAP_FACTOR = { 'Skyline*': 1, 'Harbor*': 0.9 };
  var SIDE_FACTOR = { Defense: 1, Attack: 0.74 };

  function buildRecords() {
    var records = [];
    OPPONENTS.forEach(function (opponent) {
      MAPS.forEach(function (map) {
        SIDES.forEach(function (side) {
          TEMPLATES.forEach(function (t) {
            var ownF = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : 1; };
            var f = ownF(OPP_FACTOR, opponent) * ownF(MAP_FACTOR, map) * ownF(SIDE_FACTOR, side);
            /* v25: one denominator per (combo,side,phase), non-increasing
               by phase — template denom is the phase base (65/62/58). */
            var denom = Math.max(24, Math.round(t.denom * (0.72 + 0.28 * f)));
            var n = Math.min(denom, Math.max(3, Math.round(t.n * f)));
            /* 100*n/denom order: (n/denom)*100 breaks half-up parity
               (29/200 -> 14, not 15), diverging from app pctOf/ETL. */
            var pct = Math.round(100 * n / denom);
            if (n > 0 && pct === 0) pct = 1;
            if (n < denom && pct === 100) pct = 99;
            records.push(Object.assign({}, t, {
              key: [opponent, map, side, t.phase, t.utility, t.id].join('|'),
              opponent: opponent, map: map, side: side, n: n, denom: denom,
              pct: pct,
              /* Sample denominators are exact within the fictional set;
                 state provenance explicitly like the ETL does. Steps
                 are copied per record: the shared template array meant
                 mutating one combo's steps mutated every combo. */
              denominator_source: 'eligible_rounds',
              steps: t.steps.slice(),
              confidence: n >= 40 ? 'High*' : n >= 20 ? 'Medium*' : 'Low*',
              sample: true
            }));
          });
        });
      });
    });
    return records;
  }

  var DATA = {
    meta: {
      sample: true,
      label: 'SAMPLE DATA — fictional teams, maps and numbers',
      source: 'Fictional sample aggregates in GRID-ETL shape (cast position + cast time). No real telemetry yet.',
      roundsSampled: 125,
      /* v25: combo rounds = Defense early denom + Attack early denom */
      roundsByCombo: (function () {
        var out = {};
        OPPONENTS.forEach(function (o) { MAPS.forEach(function (m) {
          var total = 0;
          SIDES.forEach(function (s) {
            var f = OPP_FACTOR[o] * MAP_FACTOR[m] * SIDE_FACTOR[s];
            total += Math.max(24, Math.round(65 * (0.72 + 0.28 * f)));
          });
          out[o + '|' + m] = total;
        }); });
        return out;
      })(),
      patchWindow: 'sample*'
    },
    opponents: OPPONENTS.slice(), maps: MAPS.slice(), sides: SIDES.slice(),
    phases: ['All phases', 'Early 0–20s', 'Mid 20–40s', 'Late 40s+'],
    utilities: ['All utility', 'Recon', 'Smoke', 'Flash', 'Operator'],
    plays: PLAYS.map(function (p) {
      return Object.assign({}, p, { badge: p.badge.slice(), anchor: p.anchor.slice() });
    }),
    records: buildRecords()
  };

  /* Pure filter used by the app and unit tests. Scope matching uses the
     same canonicalisation as src/app.js (v23): whitespace/NFKC-folded
     opponent/map, canonical side/utility/phase casing and dash form,
     so a spelling variant cannot silently empty a combo. Corrupt
     records/filters (throwing getters, Proxy arrays) degrade to
     excluded/empty instead of throwing. */
  var UNREADABLE = { unreadable: true };
  function safeGet(o, k) { try { return o == null ? undefined : o[k]; } catch (e) { return UNREADABLE; } }
  /* v26: mirror src/app.js scopeText exactly (NFKC + ETL _fold dash/
     apostrophe/underscore/lookalike folds, full Cf invisible set incl.
     U+00AD/U+034F/U+3164/tag chars — v25 NFC-only diverged from the
     ETL grouping, so a fullwidth/underscore variant emptied a combo
     the ETL treats as the same label). */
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
  /* Bounded label cache, as in src/app.js: filterRecords folds
     every record's scope fields, and the same labels repeat. */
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
  /* v26: comparison fold (ETL grouping is case-insensitive); display
     keeps scopeText casing. */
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
    return Object.prototype.hasOwnProperty.call(table, foldCase(t))
      ? table[foldCase(t)] : t;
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
    return Object.prototype.hasOwnProperty.call(table, folded) ? table[folded] : t;
  }
  function filterRecords(records, f) {
    var list = null;
    try {
      if ((function () { try { return Array.isArray(records); } catch (e) { return false; } })()) {
        list = [];
        var cap = Math.min(Math.floor(records.length) || 0, 100000);
        for (var i = 0; i < cap; i++) list.push(safeGet(records, i));
      }
    } catch (e) { list = null; }
    if (!list) return [];
    f = f || {};
    function want(field, canon, sentinel, folded) {
      var v = safeGet(f, field);
      if (v === UNREADABLE) return false; /* throwing filter field matches nothing */
      if (v === undefined || v === null || v === '') return null; /* wildcard */
      if (typeof v !== 'string' || v.length > 1024) return false; /* present-but-invalid matches nothing */
      var t = canon(v);
      /* A present filter that folds to blank (whitespace/invisible/
         underscore-only) is invalid, not a wildcard: it silently
         widened scope to every combo. Only ''/null/absent wildcards. */
      if (t === '') return false;
      if (sentinel && typeof t === 'string' && foldCase(t) === sentinel) return null;
      /* Opponent/map compare folded: return the fold itself, or the
         comparison below folds the filter a second time and a
         non-idempotent label (U+FE58 -> em dash -> hyphen) matches
         a different combo than the same label on a record. */
      return folded ? foldCase(t) : t;
    }
    var opponent = want('opponent', scopeText, null, true);
    var map = want('map', scopeText, null, true);
    var side = want('side', canonSide);
    var phase = want('phase', canonPhase, 'all phases');
    var utility = want('utility', canonUtility, 'all utility');
    if (opponent === false || map === false || side === false || phase === false || utility === false)
      return [];
    return list.filter(function (r) {
      /* v26: a throwing-getter element snapshots to the UNREADABLE
         sentinel object; it is not a record and must not pass an
         all-wildcard filter as {"unreadable":true}. Likewise a
         throwing scope field is excluded even when that filter is a
         wildcard — unreadable is not absent. */
      if (!r || typeof r !== 'object' || r === UNREADABLE) return false;
      var rOpponent = safeGet(r, 'opponent'), rMap = safeGet(r, 'map'),
        rSide = safeGet(r, 'side'), rPhase = safeGet(r, 'phase'),
        rUtility = safeGet(r, 'utility');
      if (rOpponent === UNREADABLE || rMap === UNREADABLE || rSide === UNREADABLE ||
          rPhase === UNREADABLE || rUtility === UNREADABLE) return false;
      /* Over-cap scope labels are corrupt (app snapshot agrees): never
         fold a megabyte label per record, never match it. */
      if ([rOpponent, rMap, rSide, rPhase, rUtility].some(function (x) {
        return typeof x === 'string' && x.length > 1024;
      })) return false;
      /* Present-but-blank scope (whitespace/invisible/underscore
         only) is corrupt, not a wildcard match — the ETL rejects
         blank-fold labels. Absent fields stay legacy wildcard. */
      if ([rOpponent, rMap, rSide, rPhase, rUtility].some(function (x) {
        return typeof x === 'string' && scopeText(x) === '';
      })) return false;
      if (opponent !== null && scopeFold(rOpponent) !== opponent) return false;
      if (map !== null && scopeFold(rMap) !== map) return false;
      if (side !== null && canonSide(rSide) !== side) return false;
      if (phase !== null && canonPhase(rPhase) !== phase) return false;
      if (utility !== null && canonUtility(rUtility) !== utility) return false;
      return true;
    });
  }

  root.CASTLINE_DATA = DATA;
  root.CASTLINE_FILTER = filterRecords;
  if (typeof module !== 'undefined' && module.exports) module.exports = { DATA: DATA, filterRecords: filterRecords };
})(typeof window !== 'undefined' ? window : globalThis);
