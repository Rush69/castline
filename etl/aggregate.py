#!/usr/bin/env python3
"""CASTLINE ETL: GRID-shaped cast telemetry -> tendency aggregates.

IMPORTANT: round_id must be globally unique across matches (prefix it
with match_id, e.g. "m7-r12"); n and denominators count distinct
round_ids, so per-match ids reused across matches would undercount.

Input CSV columns (one row per utility cast event):
  opponent,map,side,round_id,phase,utility,cluster,cast_x,cast_y,cast_time_s
Optional: eligible_rounds per (opponent,map,side,phase) via a second CSV
  opponent,map,side,phase,eligible_rounds
Without it, denominators fall back to distinct round_ids observed.

Labels are canonicalised so spelling variants cannot split one tendency:
opponent/map/cluster group case-insensitively (whitespace collapsed, NFC;
display spelling = most frequent variant), side must be Defense/Attack,
utility must be Recon/Smoke/Flash/Operator, and phase spellings such as
"early 0-20s" map to the canonical phase names. Unknown side/utility/
phase values are rejected, never passed through as new filter buckets.

GRID provides cast position + time, NOT landing location. This script
therefore never emits landing coordinates; the app's dashed landing layer
is inference and is labelled as such.

Usage:
  python3 etl/aggregate.py data/sample_casts.csv --sample [--eligible data/sample_eligible.csv] [--min 20]
Output: JSON aggregates to stdout in the app-ready record shape
(id/kind/title/x/y/lx/ly + evidence fields) consumed by src/app.js.
Sample CSVs in data/ are fictional.
"""
import argparse, csv, functools, hashlib, itertools, json, math, re, sys, unicodedata
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from fractions import Fraction

PHASES = [(20, "Early 0–20s"), (40, "Mid 20–40s"), (float("inf"), "Late 40s+")]


def phase_for(seconds: float) -> str:
    # v30: NaN/inf/negative/over-round times silently bucketed as
    # Late/Early; an invalid cast time is an error, not a phase.
    # v31: bounds compare exactly, never via float(): math.isfinite
    # on a huge int/Fraction raised OverflowError, not ValueError.
    if isinstance(seconds, bool) \
            or not isinstance(seconds, (int, float, Fraction, Decimal)) \
            or (isinstance(seconds, float) and not math.isfinite(seconds)) \
            or (isinstance(seconds, Decimal) and not seconds.is_finite()) \
            or not 0 <= seconds <= 180:
        raise ValueError(f"cast_time_s outside a VALORANT round (0..180s): {_short(seconds)}")
    for limit, name in PHASES:
        if seconds < limit:
            return name
    return PHASES[-1][1]

VALID_PHASES = {name for _, name in PHASES}
REQUIRED = ("opponent", "map", "side", "round_id", "utility", "cast_x", "cast_y", "cast_time_s")
# v31: only these input keys are ever read; extra GRID columns are
# dropped at copy time (they cannot affect dedupe/grouping, and
# copying an unbounded extra-column set per row was pure overhead).
# Internal keys (_event_id/_exact_base/_frac_*) are not in the set,
# so input can never hijack them (v28/v29).
_KNOWN_KEYS = frozenset(REQUIRED + ("cluster", "phase", "event_id"))
SIDES = {"defense": "Defense", "attack": "Attack"}
UTILITIES = {"recon": "Recon", "smoke": "Smoke", "flash": "Flash", "operator": "Operator"}


def _short(value):
    """Bounded repr for error messages: user values must never echo
    unbounded into logs/stderr (v28 fixed the --min echo; a huge list
    opponent / eligible value / row dict still dumped megabytes).
    Containers are summarised, never repr'd whole."""
    if isinstance(value, str):
        return repr(value[:80] + ("..." if len(value) > 80 else ""))
    if isinstance(value, (bytes, bytearray)):
        return repr(bytes(value[:80])) + ("..." if len(value) > 80 else "")
    if isinstance(value, dict):
        return f"dict({len(value)} keys)"
    if isinstance(value, (list, set, frozenset)):
        return f"{type(value).__name__}({len(value)} items)"
    if isinstance(value, tuple):
        inner = ", ".join(_short(v) for v in value[:4])
        return f"({inner}{', ...' if len(value) > 4 else ''})"
    if isinstance(value, bool) or value is None or isinstance(value, float):
        return repr(value)
    if isinstance(value, int):
        return repr(value) if value.bit_length() <= 512 else f"<int {value.bit_length()} bits>"
    if isinstance(value, Decimal):
        return f"Decimal({len(value.as_tuple().digits)} digits)"
    if isinstance(value, Fraction):
        return (f"Fraction(num {value.numerator.bit_length()} bits, "
                f"den {value.denominator.bit_length()} bits)")
    try:
        text = repr(value)
    except Exception:
        return f"<{type(value).__name__}>"
    return text if len(text) <= 120 else text[:117] + "..."


_NUMERIC_RE = re.compile(r"[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?")


def _finite(row, field):
    raw = row.get(field)
    # v31: exact-type fast paths (bool/subclasses fall through to the
    # isinstance checks below): 150k isinstance chains per 50k rows.
    if type(raw) is float:
        if not math.isfinite(raw):
            raise ValueError(f"non-finite {field}: {_short(raw)}")
        return raw if raw else 0.0  # normalise -0.0
    if type(raw) is int:
        try:
            return float(raw)
        except OverflowError:
            raise ValueError(f"invalid numeric {field}: {_short(raw)}") from None
    if isinstance(raw, bool):
        raise ValueError(f"invalid numeric {field}: {_short(raw)}")
    if isinstance(raw, str):
        text = raw.strip()
        # v28: a cast coordinate/time needs nowhere near 64 chars; cap it
        # so exact-Fraction conversion cannot be fed a megabyte of digits.
        if len(text) > 64 or not _NUMERIC_RE.fullmatch(text):
            raise ValueError(f"invalid numeric {field}: {_short(raw)}")
    if isinstance(raw, Decimal) and len(raw.as_tuple().digits) > 64:
        raise ValueError(f"invalid numeric {field}: {_short(raw)}")
    # v29: Fraction bypassed the Decimal/string digit caps — exact
    # median arithmetic on a 200k-digit numerator is a DoS. 4096 bits
    # is far beyond any cast coordinate/time precision.
    if isinstance(raw, Fraction) and (raw.numerator.bit_length() > 4096
                                      or raw.denominator.bit_length() > 4096):
        raise ValueError(f"invalid numeric {field}: {_short(raw)}")
    try:
        value = float(raw)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"invalid numeric {field}: {_short(raw)}") from None
    if not math.isfinite(value):
        raise ValueError(f"non-finite {field}: {_short(raw)}")
    if value == 0.0:
        # v28: underflow is about the MANTISSA, not any digit in the
        # string: "0e10"/"0.0e1" are exactly zero and valid, while
        # "1e-999" is a real cast position silently becoming 0. The same
        # applies to Decimal/Fraction inputs, not just strings.
        if isinstance(raw, str):
            mantissa = re.split(r"[eE]", raw.strip(), maxsplit=1)[0]
            underflow = bool(re.search(r"[1-9]", mantissa))
        else:
            underflow = raw != 0
        if underflow:
            raise ValueError(f"numeric underflow {field}: {_short(raw)}")
    return value if value else 0.0  # normalise -0.0: it is the same cast as 0.0


def _exact_fraction(row, field):
    """Exact value of a numeric field as a Fraction (call after _finite).

    v28: medians of float pairs drift across half-up boundaries
    (median(0.13, 23.97) is exactly 12.05 -> 12.1, but the float median
    12.049999... rounded to 12.0), so median/rounding arithmetic is
    exact. Strings/Decimals/Fractions convert exactly; floats convert
    via repr, so 1.15 means the decimal 1.15 a human wrote.
    """
    raw = row[field]
    try:
        if type(raw) is int:  # v31: fast paths, subclasses fall through
            return Fraction(raw)
        if type(raw) is str:
            return Fraction(Decimal(raw.strip()))
        if type(raw) is float:
            return Fraction(Decimal(str(raw)))
        if isinstance(raw, Fraction):
            return raw
        if isinstance(raw, Decimal):
            return Fraction(raw)
        if isinstance(raw, int):
            return Fraction(raw)
        return Fraction(Decimal(str(raw).strip()))
    except (InvalidOperation, ValueError, OverflowError):
        raise ValueError(f"invalid numeric {field}: {_short(raw)}") from None


def pct_half_up(n, denom):
    """Match JS Math.round (half-up), not Python bankers rounding.
    v28: exact integer arithmetic, no float division near .5 boundaries."""
    return (200 * n + denom) // (2 * denom) if denom else 0


def pct_for(n, denom, denom_source):
    """Same semantics as app pctOf(): a lower-bound denominator makes
    pct an upper bound, so it must ceil (21/63 -> 34, never <=33);
    exact denominators round half-up with 1..99 interior clamps."""
    if not denom:
        return 0
    if denom_source == "observed_rounds_lower_bound":
        return -(-100 * n // denom)  # exact ceil, no float
    pct = pct_half_up(n, denom)
    if n > 0 and pct == 0:
        pct = 1
    if n < denom and pct == 100:
        pct = 99
    return pct


def _median_exact(values):
    """Exact median of Fractions. v30: sort by (float, Fraction) —
    float rounding is monotone, so float order never contradicts
    exact order and the Fraction tiebreak only fires for
    sub-float-epsilon neighbours; sorting Fractions directly paid a
    cross-multiplying richcmp per comparison (the 50k-row hotspot).
    Values here are bounded cast coords/times, so float() is safe.
    v31: count distinct values first — cast coords/times repeat at
    export precision, so sorting 50k values to find a median among
    ~500 distinct ones was the remaining hotspot. The distinct sort
    keeps the exact (float, Fraction) order, so sub-epsilon
    neighbours still resolve exactly."""
    if len(values) == 1:  # most rounds have one cast per tendency
        return values[0]
    counts = Counter(values)
    ordered = sorted(counts, key=lambda v: (float(v), v))
    mid = len(values) // 2
    targets = (mid,) if len(values) % 2 else (mid - 1, mid)
    picked, seen, ti = [], 0, 0
    for value in ordered:
        seen += counts[value]
        while ti < len(targets) and targets[ti] < seen:
            picked.append(value); ti += 1
        if ti == len(targets):
            break
    return picked[0] if len(picked) == 1 else (picked[0] + picked[1]) / 2


def _clean(value):
    """F6: strip string keys; whitespace-only is blank, not a real key.
    v28: ASCII whitespace only. Python's bare strip() also removes
    \\x1c-\\x1f/\\x85, so "Team\\x1c" silently merged with "Team" before
    _norm_label could reject the control character (JS trim does not
    remove them either: ETL/JS normalisation parity)."""
    return value.strip(" \t\n\r") if isinstance(value, str) else value


# v29: bounded caches — opponent/map/cluster/side/utility/phase labels
# repeat on every row and _fold was called ~26x/row (50k rows ~16s).
# Pure functions; exceptions are not cached by lru_cache.
_ASCII_LABEL_RE = re.compile(r"[\t\n\r\x20-\x7e]*\Z")


@functools.lru_cache(maxsize=8192)
def _norm_label(value):
    """Canonical label text: NFC, whitespace runs (incl. tabs/NBSP) collapsed.

    Control/format characters (NUL, zero-width, ...) are rejected: they are
    invisible in the UI, so two labels differing only by one would look
    identical while splitting a tendency.
    """
    # v30: ASCII fast path (distinct round_ids/labels evict the cache
    # on large exports; the per-char category scan dominated). Pure
    # printable ASCII + tab/newline/CR has no NFC/braille/control/
    # combining cases, so collapse is the whole job. Anything else
    # falls through to the full validation below.
    if len(value) <= 200 and value.isascii() \
            and _ASCII_LABEL_RE.match(value):
        return " ".join(value.split())
    # v27: braille blank renders as a space but str.split() misses it,
    # so "A\u2800B" split from "A B"; treat it as the space it looks like.
    text = unicodedata.normalize("NFC", value).replace("\u2800", " ")
    if len(text) > 200:
        raise ValueError(f"label too long (>200 chars): {_short(value)}")
    for ch in text:
        # v28: ASCII Cc separators \x1c-\x1f and NEL \x85 are whitespace
        # to Python str.split() but not to JS/HTML, so "A\x1cB" merged
        # with "A B" in the ETL while rendering differently in the app;
        # reject every Cc except tab/newline/CR (collapsed below).
        # Private-use (Co), unassigned/noncharacter (Cn) and lone
        # surrogates (Cs) render as nothing/tofu and split tendencies
        # invisibly (a surrogate also breaks JSON stdout encoding).
        if unicodedata.category(ch) in ("Cc", "Cf", "Co", "Cn", "Cs") \
                and ch not in "\t\n\r":
            raise ValueError(f"control character in label: {_short(value)}")
        # v27: all variation selectors (not just U+FE0F), hangul/Khmer/
        # Mongolian fillers are default-ignorable: "Team\ufe0e" looked
        # identical to "Team" while splitting the tendency.
        if ch in ("\u034f", "\u180e", "\u3164", "\u061c", "\u115f",
                  "\u1160", "\uffa0", "\u17b4", "\u17b5") \
                or "\ufe00" <= ch <= "\ufe0f" \
                or "\u180b" <= ch <= "\u180f" \
                or "\U000e0100" <= ch <= "\U000e01ef":
            raise ValueError(f"invisible character in label: {_short(value)}")
    collapsed = " ".join(text.split())
    # v27: a label of bare combining marks renders as nothing on its own.
    if collapsed and all(unicodedata.category(c).startswith("M")
                         for c in collapsed.replace(" ", "")):
        raise ValueError(f"label has no visible characters: {_short(value)}")
    return collapsed


# Latin-skeleton map for _fold (module-level: rebuilding it per call
# made every label fold pay for a ~150-entry dict construction).
_SKELETON = {}
for _latin, _chars in {
        "a": "\u2c6dАаΑαᴀɑԱա", "b": "\u1c80ВвΒβʙ", "c": "\u1c83СсϲᴄҫҪς", "d": "ᴅ",
        "e": "ЕеΕεᴇєЄәӘԵե", "f": "\u0191ꜰϝϜՖֆƒ", "g": "\ua7acɢɡ",
        "h": "НнҺһΗʜՀհ", "i": "\ua7aeІіΙιɪӀӏԻի", "j": "\u037fЈјᴊϳ",
        "k": "КкΚκᴋԿկ", "l": "ʟԼլ", "m": "МмΜᴍՄմ",
        "n": "ΝηɴпПπՆնո", "o": "\u1c82ОоΟοՕօᴏ", "p": "РрΡρᴘՊպ",
        "q": "ꞯ", "r": "\u01a6ʀгγ", "s": "Ѕѕꜱſ", "t": "\u1c84\u1c85ТтΤτᴛҭҬտ",
        "u": "μυᴜՍսՈ", "v": "νᴠѵѴՎվ", "w": "ωᴡ",
        "x": "ХхΧχҳҲ", "y": "УуΥʏҮү", "z": "Ζᴢ"}.items():
    _SKELETON.update(dict.fromkeys(_chars, _latin))
del _latin, _chars


@functools.lru_cache(maxsize=8192)
def _fold(value):
    """Grouping key for labels: case/whitespace/NFC variants are one label.
    v24: also NFKC (fullwidth), dash and curly-apostrophe variants, so
    'A-main'/'A–main' and "Team's"/'Team’s' cannot split a tendency."""
    text = _norm_label(value)
    # v30: ASCII fast path — dash/quote-prime/skeleton/İ-ı folds are
    # all non-ASCII and NFKC is identity on ASCII; only the backtick
    # quote fold and underscore remain (see _norm_label fast path).
    if text.isascii():
        return " ".join(text.replace("`", "'").replace("_", " ").split()).casefold()
    # v26: U+2018 left quote (and other quote primes) fold like U+2019;
    # previously 'Team‘s' split from "Team's". U+2212 already folded.
    text = re.sub(r"[\u2010-\u2015\u2212]", "-", text)
    text = re.sub(r"[\u2018\u2019\u201a\u201b\u02bc\u02b9\u2032\u2035`´]", "'", text)
    text = re.sub(r"[\u201c\u201d\u201e\u201f\u2033\u2036]", '"', text)
    # v32: capital lunate sigma Ϲ is a C lookalike (lowercase ϲ already
    # folds to c), but NFKC rewrites it to Σ before the skeleton runs,
    # so "ϹTeam" split from "CTeam"; fold it before NFKC.
    text = text.replace("\u03f9", "c")
    text = unicodedata.normalize("NFKC", text).replace("_", " ")
    # v32: compatibility forms NFKC turns INTO dash/quote variants
    # (small/vertical dashes ﹘︱︲, superscript minus ⁻, fullwidth grave
    # ＀, triple prime ‴, ŉ) missed the pre-NFKC folds above and split
    # "A﹘main" from "A-main"; repeat those two folds after NFKC.
    text = re.sub(r"[\u2010-\u2015\u2212]", "-", text)
    text = re.sub(r"[\u2018\u2019\u201a\u201b\u02bc\u02b9\u2032\u2035`´]", "'", text)
    # v25/v26: Cyrillic/Greek lookalikes fold to Latin skeleton. Applied
    # BEFORE casefold: uppercase shapes (В/Κ/Ν/Χ) look Latin but casefold
    # to в/κ/ν/χ, which the v25 lowercase-only map missed; a few lowercase
    # shapes differ from their uppercase (Η->h but η->n, Μ->m but μ->u).
    # v27: small-capital letters and Armenian Օ/օ are Latin lookalikes;
    # Turkish İ casefolds to i+combining-dot and ı stays dotless, so
    # "İstanbul"/"Istanbul" split — fold both to i.
    # v28: remaining clear lookalikes in those scripts (Cyrillic
    # palochka/izhitsa/Ukrainian ie/schwa, Greek digamma/yot/final
    # sigma, Armenian Հհ/Իի/Մմ/Նն/Վվ/Եե/Կկ/Պպ/Ֆֆ/Սս/Ոո, small-cap
    # ꞯ, Latin ɑ/ɡ/ſ/ƒ) split tendencies the same way.
    # v32: capital forms whose lowercase already mapped but whose own
    # shape is the same Latin lookalike (Ƒ/Ʀ/Ϳ/Ɑ/Ɡ/Ɪ, Cyrillic
    # ᲀᲂᲃᲄᲅ) casefolded past the skeleton and split the same way.
    text = text.replace("\u0130", "i").replace("\u0131", "i")
    # v33: full-casefold expansions must expand BEFORE the skeleton,
    # or their products bypass it: ᾳ/ᾈ casefold to αι/ἀι but plain
    # αι/ἀι skeleton-fold to ai/ἀi, so the ypogegrammeni spelling
    # split from the plain one (likewise U+0345 -> ι, ΐ -> ι+0308+
    # 0301, ᾶ/ῖ -> α/ι+0342 vs the uppercase Α/Ι+0342 spellings).
    # Dialytika precomposed ΪΫϊϋ decompose for the same reason:
    # NFC in _norm_label composes Ι+0308 to Ϊ, whose casefold ϊ
    # never skeleton-folds, splitting ΐ from its uppercase spelling.
    # Shape distinctions survive: ῆ/ῦ expand to η/υ+0342 and fold
    # to n/u+0342, still split from Η/Υ+0342 (h/y), as η/Η and υ/Υ
    # already were; Γ/Π/Ω (unmapped capitals) still fold to γ/π/ω,
    # not to the lowercase-shape r/n/w.
    expanded = []
    for ch in text:
        if ch in ("\u03aa", "\u03ab", "\u03ca", "\u03cb"):
            expanded.append({"\u03aa": "\u0399\u0308", "\u03ab": "\u03a5\u0308",
                             "\u03ca": "\u03b9\u0308", "\u03cb": "\u03c5\u0308"}[ch])
        elif ch == "\u0345" or len(ch.casefold()) > 1:
            expanded.append(ch.casefold())
        else:
            expanded.append(ch)
    text = "".join(_SKELETON.get(ch, ch) for ch in "".join(expanded))
    return " ".join(text.split()).casefold()


@functools.lru_cache(maxsize=8192)
def _variant_rank(variant):
    """Display-spelling preference for one variant (lower is better):
    mixed case, then non-shouting, then lexicographically smallest."""
    cased = [c for c in variant if c.islower() or c.isupper()]
    mixed = any(c.islower() for c in cased) and any(c.isupper() for c in cased)
    # Long all-caps is shouting; short all-caps is an acronym (NRG, T*).
    shouting = len(cased) > 4 and all(c.isupper() for c in cased)
    return (not mixed, shouting, variant)


def _display_choice(counter):
    """Pick the display spelling for a folded label, order-independently:
    most frequent variant wins; ties prefer mixed case, then non-shouting,
    then lexicographically smallest."""
    if len(counter) == 1:  # v31: common case, skip rank computation
        return next(iter(counter))
    return min(counter, key=lambda v: (-counter[v],) + _variant_rank(v))


def _event_id(r):
    """Normalised event_id or None. v27: whitespace collapsed and
    invisible/control characters rejected like labels — "e1\ufe0e" was a
    distinct event from "e1" while looking identical in every log.
    v28: strict type (123/[]/b"e1" used to coerce via str() and collide
    with the string "123"/"[]"/"b'e1'"), and "_event_id" is internal
    only: aggregate() strips it from input rows, so an input column of
    that name can no longer hijack event identity."""
    if "_event_id" in r:
        return r["_event_id"]
    eid = r.get("event_id")
    if eid is None:
        return None
    if not isinstance(eid, str):
        raise ValueError(f"event_id must be a string: {_short(eid)}")
    return _norm_label(eid) or None  # whitespace-only is no id


def _exact_key(r, include_eid=True):
    """Exact-duplicate key for a prepared row: labels compare folded, so
    rows differing only in opponent/map/cluster casing are one event."""
    # v24: only the event-defining fields — extra GRID columns
    # (event_id/player/...) must not defeat exact-duplicate dedupe.
    # v29: numerics compare by exact Fraction, not str(float):
    # 12.0499999999999999 and 12.05 share a float, so they deduped
    # into whichever came first and the median depended on row order.
    # v29: prepared rows carry their base key (computed once in pass 1;
    # display-spelling assignment later cannot change it — variants
    # share a fold). Rebuilding it 3x/row was the next hotspot.
    base = r.get("_exact_base")
    if base is None:
        fields = REQUIRED + ("cluster", "phase")
        base = tuple((k, _fold(r[k]) if k in ("opponent", "map", "cluster")
                      else r["_frac_" + k] if k in ("cast_x", "cast_y", "cast_time_s")
                      and "_frac_" + k in r else str(r.get(k)))
                     for k in fields)
    eid = _event_id(r) if include_eid else None
    return base + (("event_id", eid),) if eid else base


def _label_registry(values):
    """folded label -> display spelling, from every observed variant."""
    variants = defaultdict(Counter)
    for value in values:
        variants[_fold(value)][_norm_label(value)] += 1
    return {fold: _display_choice(counter) for fold, counter in variants.items()}


@functools.lru_cache(maxsize=8192)
def _slug(value):
    # Accent-fold (Café -> cafe) so composed/decomposed spellings slug the
    # same; remaining collisions are suffixed by the caller.
    # v31: cached like _fold — slug was recomputed per group/priority.
    folded = unicodedata.normalize("NFKD", str(value).casefold())
    ascii_only = folded.encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_only).strip("-")
    return slug or "tendency"


def _canon_side(value):
    """Canonical side, or None if not Defense/Attack (whitelist)."""
    return SIDES.get(_fold(value)) if isinstance(value, str) else None


def _canon_utility(value):
    """Canonical utility, or None if outside the app whitelist."""
    return UTILITIES.get(_fold(value)) if isinstance(value, str) else None


def _canon_phase(value):
    """Canonical phase name, or None. Accepts case/dash/spacing variants
    ("early 0-20s", "Late 40s +", bare "Early"); the result must still
    match the phase derived from cast_time_s, so this cannot mislabel."""
    if not isinstance(value, str):
        return None
    text = _fold(value).replace("–", "-").replace("—", "-")
    text = re.sub(r"\s*-\s*", "-", text).replace(" +", "+")
    return {"early": "Early 0–20s", "early 0-20s": "Early 0–20s",
            "mid": "Mid 20–40s", "mid 20-40s": "Mid 20–40s",
            "late": "Late 40s+", "late 40s+": "Late 40s+"}.get(text)


def aggregate(rows, eligible=None, min_n=20):
    if isinstance(min_n, bool) or not isinstance(min_n, int) or min_n < 1 or min_n > 1_000_000:
        raise ValueError("min_n must be an integer in 1..1000000")
    if eligible is not None and not isinstance(eligible, dict):
        raise ValueError("eligible_rounds must be a dict")
    if rows is None or isinstance(rows, (str, bytes, dict)):
        raise ValueError("cast rows must be an iterable of dicts")
    try:
        rows = list(rows)
    except TypeError:
        raise ValueError("cast rows must be an iterable of dicts") from None
    if not rows:
        raise ValueError("cast rows must not be empty")

    # Pass 1: validate + normalise every row before grouping, so label
    # display spellings can be chosen from all variants (majority wins)
    # instead of whichever spelling happened to appear first.
    prepared = []
    for raw in rows:
        if not isinstance(raw, dict):
            raise ValueError(f"cast row must be a dict: {_short(raw)}")
        # v31: known keys only (see _KNOWN_KEYS) — extra columns and
        # internal-key forgeries are dropped here, never copied.
        r = {k: _clean(v) for k, v in raw.items() if k in _KNOWN_KEYS}
        missing = [f for f in REQUIRED if r.get(f) in (None, "")]
        if missing:
            raise ValueError(f"missing required field(s) {missing}")
        for f in ("opponent", "map", "side", "round_id", "utility"):
            if not isinstance(r[f], str):
                raise ValueError(f"{f} must be a string: {_short(r[f])}")
            r[f] = _norm_label(r[f])
            if not r[f]:
                raise ValueError(f"missing required field(s) {[f]}")
            # v26: '|' is the opponent|map key separator (roundsByCombo /
            # app lookup); a label containing it merges distinct combos
            # ("A|B"+"C" == "A"+"B|C"), so reject rather than mis-count.
            # v30: check the FOLDED label — fullwidth "｜" NFKC-folds to
            # '|' in _fold/scopeText, so "A｜B"+"C" merged the same way
            # while the raw-'|' check let it through.
            # v27: "_" folds to "" (underscore -> space), so "_" and "__"
            # merged into one opponent/map; a label with no folded
            # identity is not a label.
            if f in ("opponent", "map"):
                folded = _fold(r[f])
                if "|" in folded:
                    raise ValueError(f"{f} must not contain '|': {_short(r[f])}")
                if not folded:
                    raise ValueError(f"{f} has no visible identity: {_short(r[f])}")
        if r.get("cluster") not in (None, "") and not isinstance(r["cluster"], str):
            raise ValueError(f"cluster must be a string: {_short(r['cluster'])}")
        seconds = _finite(r, "cast_time_s")
        cast_x_in = _finite(r, "cast_x"); cast_y_in = _finite(r, "cast_y")
        # v29: bounds/phase use the EXACT value, not its float rounding:
        # "19.999999999999999" floats to 20.0 and was phase Mid with a
        # 19.9 median; "180.00000000000001" floated inside the round.
        for field in ("cast_x", "cast_y", "cast_time_s"):
            r["_frac_" + field] = _exact_fraction(r, field)
        if not (0 <= r["_frac_cast_time_s"] <= 180):
            raise ValueError("cast_time_s outside a VALORANT round "
                             f"(0..180s; ms export?): {_short(r['cast_time_s'])}")
        # Schematic is 720x520: out-of-bounds casts would render a card/KPI
        # with no marker, so reject them at the ETL boundary instead.
        if not (0 <= r["_frac_cast_x"] <= 720 and 0 <= r["_frac_cast_y"] <= 520):
            raise ValueError("cast position outside 720x520 schematic: "
                             f"({_short(r['cast_x'])}, {_short(r['cast_y'])})")
        # Whitelist + canonical casing: unknown side/utility is a data
        # error, not a new filter bucket the app has no glyph/label for.
        side = _canon_side(r["side"])
        if side is None:
            raise ValueError(f"unknown side: {_short(r['side'])} (expected Defense or Attack)")
        r["side"] = side
        utility = _canon_utility(r["utility"])
        if utility is None:
            raise ValueError(f"unknown utility: {_short(r['utility'])} "
                             f"(expected one of {sorted(UTILITIES.values())})")
        r["utility"] = utility
        derived = ("Early 0–20s" if r["_frac_cast_time_s"] < 20
                   else "Mid 20–40s" if r["_frac_cast_time_s"] < 40
                   else "Late 40s+")  # v29: exact, see bounds above
        if r.get("phase") not in (None, "") and not isinstance(r["phase"], str):
            raise ValueError(f"phase must be a string: {_short(r['phase'])}")
        # v28: any blank spelling (NBSP/braille blank, not just ASCII
        # space) means "derive from cast_time_s", consistently.
        phase = _canon_phase(r["phase"]) if r.get("phase") \
            and _norm_label(r["phase"]) else derived
        if phase is None:
            raise ValueError(f"unknown phase: {_short(r['phase'])}")
        if phase != derived:
            raise ValueError(f"phase {phase!r} inconsistent with "
                             f"cast_time_s={_short(r['cast_time_s'])} (expected {derived!r})")
        r["phase"] = phase
        # Store numerics as floats; exact Fractions (computed above)
        # drive bounds/phase/dedupe/median arithmetic (v28/v29).
        r["cast_x"], r["cast_y"], r["cast_time_s"] = cast_x_in, cast_y_in, seconds
        if "cluster" in r and r.get("cluster") in (None, ""):
            raise ValueError("blank cluster: unclustered casts must not merge into a utility tendency")
        r["cluster"] = _norm_label(r["cluster"]) if r.get("cluster") else utility
        if not r["cluster"]:
            # v28: braille-blank cluster normalised to "" and silently
            # became the utility tendency; blank is blank, reject it
            # like the ASCII-space spelling above.
            raise ValueError("blank cluster: unclustered casts must not merge into a utility tendency")
        if not _fold(r["cluster"]):  # v27: "_" cluster, see opponent/map
            raise ValueError(f"cluster has no visible identity: {_short(r['cluster'])}")
        eid = _event_id(r)  # v28: validate now, store internal-only
        if eid:
            r["_event_id"] = eid
        r["_exact_base"] = _exact_key(r, include_eid=False)
        prepared.append(r)

    # v25: one round_id = one (opponent,map,side); contradictory
    # identity is a corrupt/merged export, never double-counted.
    round_identity = {}
    for r in prepared:
        ident = (_fold(r["opponent"]), _fold(r["map"]), r["side"])
        prev = round_identity.setdefault(r["round_id"], ident)
        if prev != ident:
            raise ValueError(f"round_id {_short(r['round_id'])} has contradictory opponent/map/side")
    # v30: dedupe keeps one copy of an exact-duplicate / same-event_id
    # row, and that copy's opponent/map/cluster spelling feeds the
    # display registry — keeping whichever came first made the display
    # spelling row-order-dependent (TEAM vs Team), defeating
    # _display_choice's order independence. Sort by variant preference
    # first so the kept copy is a function of the row set, not order.
    # (All other outputs are already order-independent: groups are
    # sorted, medians exact, counts set-based.)
    prepared.sort(key=lambda r: (_variant_rank(r["opponent"]),
                                 _variant_rank(r["map"]),
                                 _variant_rank(r["cluster"])))
    # v25: event_id, when present, is authoritative identity: same id
    # with conflicting fields rejects; distinct ids never exact-dedupe.
    event_seen = {}
    deduped = []
    for r in prepared:
        # v31: pass 1 stored the validated id internal-only and the
        # exact base key; reuse both instead of rebuilding the key
        # tuple (4 _exact_key calls/row was a 50k-row hotspot).
        eid = r.get("_event_id")
        if eid:
            key = r["_exact_base"] + (("event_id", eid),)
            if eid in event_seen:
                if event_seen[eid] != key:
                    raise ValueError(f"event_id {_short(eid)} re-exported with conflicting fields")
                continue
            event_seen[eid] = key
        deduped.append(r)
    # Exact duplicates are one event: they must not bias the display
    # spelling majority any more than they bias n or the median.
    # v27: a re-export that drops event_id is still the same event —
    # previously [x=0 eid=e1, x=0 no-id, x=720 eid=e2] kept both x=0
    # copies and biased the round median 360 -> 0. A no-id row whose
    # event fields match an identified event is that event; distinct
    # event_ids with identical fields still both count (v24).
    identified_bases = {r["_exact_base"] for r in deduped if "_event_id" in r}
    unique, seen_keys = [], set()
    for r in deduped:
        eid = r.get("_event_id")
        base = r["_exact_base"]
        key = base + (("event_id", eid),) if eid else base
        if key in seen_keys:
            continue
        if not eid and base in identified_bases:
            continue
        seen_keys.add(key)
        unique.append(r)
    prepared = unique
    opponents = _label_registry(r["opponent"] for r in unique)
    maps = _label_registry(r["map"] for r in unique)
    # v26: cluster display spelling is per opponent|map combo, not global:
    # one team's "Alpha" majority must not rename another team's "ALPHA".
    cluster_variants = defaultdict(Counter)
    for r in unique:
        scope = (_fold(r["opponent"]), _fold(r["map"]), _fold(r["cluster"]))
        cluster_variants[scope][_norm_label(r["cluster"])] += 1
    clusters = {scope: _display_choice(counter)
                for scope, counter in cluster_variants.items()}
    for r in prepared:
        scope = (_fold(r["opponent"]), _fold(r["map"]), _fold(r["cluster"]))
        r["opponent"] = opponents[_fold(r["opponent"])]
        r["map"] = maps[_fold(r["map"])]
        r["cluster"] = clusters[scope]

    # Eligible denominators keyed by canonical display labels, so an
    # eligible row spelled "team aurora*/defense/early 0-20s" still matches
    # casts spelled "Team Aurora*/Defense/Early 0–20s" instead of silently
    # falling back to the observed-rounds lower bound.
    eligible_in = eligible or {}
    eligible = {}
    for k, v in eligible_in.items():
        if not isinstance(k, tuple) or len(k) != 4:
            raise ValueError(f"eligible_rounds key must be (opponent,map,side,phase): {_short(k)}")
        if any(not isinstance(part, str) or not _norm_label(part) for part in k):
            raise ValueError(f"blank eligible_rounds key field: {_short(k)}")
        if "|" in _fold(k[0]) or "|" in _fold(k[1]):  # v26/v30: folded, see above
            raise ValueError(f"eligible_rounds opponent/map must not contain '|': {_short(k)}")
        if not _fold(k[0]) or not _fold(k[1]):  # v27: "_" eligible key
            raise ValueError(f"eligible_rounds opponent/map has no visible identity: {_short(k)}")
        side = _canon_side(k[2])
        if side is None:
            raise ValueError(f"unknown eligible_rounds side: {_short(k[2])} (expected Defense or Attack)")
        phase = _canon_phase(k[3])
        if phase is None:
            raise ValueError(f"unknown eligible_rounds phase: {_short(k[3])}")
        key = (opponents.get(_fold(k[0]), _fold(k[0])),
               maps.get(_fold(k[1]), _fold(k[1])), side, phase)
        if key in eligible:
            raise ValueError(f"duplicate eligible_rounds key after canonicalisation: {_short(key)}")
        eligible[key] = v
    for key, denom in eligible.items():
        if isinstance(denom, bool) or not isinstance(denom, int) or denom <= 0 or denom > 1_000_000:
            raise ValueError(f"eligible_rounds must be a positive integer for {_short(key)}: {_short(denom)}")

    groups = defaultdict(list)
    rounds_seen = defaultdict(set)
    for r in prepared:
        key = (r["opponent"], r["map"], r["side"], r["phase"], r["utility"], r["cluster"])
        groups[key].append(r)
        rounds_seen[key[:4]].add(r["round_id"])
    # Cross-phase consistency: rounds reaching Mid/Late are a subset of
    # Early-eligible rounds, so eligible denominators must be
    # non-increasing by phase and later-phase observed rounds can never
    # exceed an earlier phase's eligible count (swapped/typo'd rows).
    phase_rank = {name: i for i, (_, name) in enumerate(PHASES)}
    # v28: group once. The pairwise eligible x eligible and eligible x
    # rounds_seen scans were quadratic (3,000 eligible rows took ~1.6s;
    # a full-season export would hang the CLI).
    eligible_by_combo = defaultdict(list)
    for (opp, mp, sd, ph), denom in eligible.items():
        eligible_by_combo[(opp, mp, sd)].append((phase_rank[ph], ph, denom))
    for combo, entries in eligible_by_combo.items():
        entries.sort()
        for (rank, ph, denom), (rank2, ph2, denom2) in zip(entries, entries[1:]):
            if denom2 > denom:
                raise ValueError(
                    f"eligible_rounds impossible for {_short(combo)}: {ph2}={denom2} "
                    f"exceeds earlier phase {ph}={denom}")
    # v26: union, not per-phase counts: a round observed only in Mid
    # still reached Early, so disjoint Early/Mid round sets sum
    # against the Early denominator (10+10 disjoint > eligible 15
    # was previously accepted). Precompute per combo, cumulative from
    # the latest phase backwards.
    union_from_rank = {}
    for (opp, mp, sd, ph), seen in rounds_seen.items():
        union_from_rank.setdefault((opp, mp, sd), [set(), set(), set()])[phase_rank[ph]] |= seen
    for unions in union_from_rank.values():
        for rank in (1, 0):
            unions[rank] |= unions[rank + 1]
    for (opp, mp, sd, ph), denom in eligible.items():
        union = union_from_rank.get((opp, mp, sd), ((), (), ()))[phase_rank[ph]]
        if len(union) > denom:
            raise ValueError(
                f"eligible_rounds={denom} impossible for {_short((opp, mp, sd, ph))}: "
                f"{len(union)} distinct rounds observed in {ph} or later phases")
    # v26: stable record ids. Previously ids were claimed in alphabetical
    # group order (Attack<Defense, Late<Mid, Flash<Recon), so adding an
    # Attack/Late/Flash record stole the bare id (a-recon) from the
    # existing Defense/Early/Recon record and broke plays[].tendencyId.
    # Now the bare slug goes to a fixed-priority owner and colliders get
    # a descriptive side-phase-utility suffix (a function of their own
    # identity, not their rank), so adding a lower-priority record never
    # renames an existing one. Priority: a cluster naming its own
    # side/phase/utility (late-lurk=Late, operator=Operator) owns the
    # bare id; then Defense<Early<Recon canonical order. Non-colliding
    # and sample ids (a-recon/mid-smoke/a-smoke/b-flash) are unchanged.
    # Residual: adding a HIGHER-priority collider to a sole record still
    # renames it to its descriptive id — unavoidable while sole/sample
    # records keep the bare slug.
    # v28: collider ids are slug~side-phase-utility~hash(own identity).
    # The v26 hyphen form was itself a valid slug, so adding a literal
    # cluster named "a-main-defense-early-recon" stole the collider's
    # id and renamed it "...-2"; and same-identity slug colliders
    # ("A main!"/"A main?") got rank suffixes, so adding "A main#"
    # renamed "A main?". "~" never occurs in a slug and the hash is a
    # function of the record's own identity only, so neither addition
    # renames an existing collider. (One-time rename of v26/v27
    # collider ids; bare/sample ids unchanged.)
    def _id_priority(key):
        _opp, _mp, sd, ph, util, cluster = key
        slug = _slug(cluster)
        tokens = set(slug.split("-"))
        named = sum(word in tokens for word in
                    (sd.lower(), ph.split()[0].lower(), util.lower()))
        # v30: a cluster literally named its slug ("a-main",
        # "tendency") owns the bare id over punctuation variants that
        # merely slug to it ("A main!", "!!!") — previously adding
        # "!!!" stole "tendency" from the cluster so named and renamed
        # the existing record. Named-own-phase/utility still ranks
        # first (v26); literal ranks before side/phase/utility order.
        literal = cluster.casefold() == slug
        return (-named, not literal, sd != "Defense", phase_rank[ph],
                list(UTILITIES.values()).index(util),
                _fold(cluster), cluster)
    record_ids, used_ids = {}, defaultdict(set)
    by_slug = defaultdict(list)
    for key in groups:
        by_slug[(key[0], key[1], _slug(key[5]))].append(key)
    colliders = []
    for (opp, mp, slug), keys in by_slug.items():  # reserve bare ids first
        if len(keys) > 1:  # v31: sole owner needs no priority ranking
            keys.sort(key=_id_priority)
            colliders.extend(keys[1:])
        record_ids[keys[0]] = slug
        used_ids[(opp, mp)].add(slug)
    for key in sorted(colliders, key=_id_priority):
        opp, mp, sd, ph, util, cluster = key
        digest = hashlib.sha1("\0".join(
            (_fold(cluster), sd, ph, util)).encode("utf-8")).hexdigest()[:12]
        base = (f"{_slug(cluster)}~{sd.lower()}-"
                f"{ph.split()[0].lower()}-{util.lower()}~{digest}")
        record_id, suffix = base, 2
        while record_id in used_ids[(opp, mp)]:  # hash collision only
            record_id = f"{base}-{suffix}"; suffix += 1
        used_ids[(opp, mp)].add(record_id)
        record_ids[key] = record_id
    out = []
    for (opponent, map_, side, phase, utility, cluster), events in sorted(groups.items()):
        denom_key = (opponent, map_, side, phase)
        if denom_key in eligible:
            denom, denom_source = eligible[denom_key], "eligible_rounds"
            observed = len(rounds_seen[denom_key])
            if observed > denom:
                raise ValueError(
                    f"eligible_rounds={denom} impossible for {_short(denom_key)}: "
                    f"{observed} distinct rounds observed in cast telemetry")
        else:
            # Lower bound only: rounds with no cast in this phase are invisible
            # in cast telemetry, so pct is an upper bound. Label it as such.
            denom, denom_source = len(rounds_seen[denom_key]), "observed_rounds_lower_bound"
        # One observation per round first, so duplicate casts in a round
        # cannot bias the median position/time or inflate n.
        # v31: no per-group exact-dedupe re-check — the global dedupe
        # above already made exact keys unique (distinct event_ids
        # with identical fields intentionally both count), so the
        # re-check could never fire and only rebuilt 1 key/row.
        per_round = defaultdict(list)
        for e in events:
            per_round[e["round_id"]].append(e)
        n = len(per_round)  # rounds with setup, not raw casts
        if n > denom:
            raise ValueError(f"n={n} exceeds denominator {denom} for {_short((opponent, map_, side, phase, utility, cluster))}")
        def round_median(field):
            # v28: exact Fraction medians (see _exact_fraction): float
            # pair-medians drift below exact .x5 boundaries and rounded
            # the wrong way (12.05 -> 12.0, median_t 1.30 -> 1.2).
            # v31: singleton rounds (the common case) skip the inner
            # median call entirely.
            key = "_frac_" + field
            return _median_exact([
                evts[0][key] if len(evts) == 1
                else _median_exact([e[key] for e in evts])
                for evts in per_round.values()])
        cast_x = math.floor(round_median("cast_x") * 10 + Fraction(1, 2)) / 10  # half-up like JS
        cast_y = math.floor(round_median("cast_y") * 10 + Fraction(1, 2)) / 10
        median_t_raw = round_median("cast_time_s")
        median_t = math.floor(median_t_raw * 10) / 10  # never round across phase boundary
        kind = "operator" if utility == "Operator" else "utility"
        glyph = {"Recon": "eye", "Smoke": "cloud", "Flash": "burst",
                 "Operator": "diamond"}[utility]
        phase_tag = {"Early 0–20s": "EARLY", "Mid 20–40s": "MID",
                     "Late 40s+": "LATE"}[phase]
        # v26: id pre-assigned above (unique within opponent|map, v24).
        record_id = record_ids[(opponent, map_, side, phase, utility, cluster)]
        out.append({
            # App-ready shape (src/app.js): id/kind/title/x/y/lx/ly/... so
            # ETL records render instead of being dropped by visible().
            "id": record_id, "kind": kind,
            "title": f"{utility} cast — {cluster}",
            "x": cast_x, "y": cast_y, "lx": None, "ly": None,
            "glyph": glyph, "phaseTag": phase_tag,
            # Floor total seconds: display never crosses the phase boundary.
            "timing": (lambda t: f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}" if t >= 3600
                       else f"{t // 60}:{t % 60:02d}")(int(median_t_raw)),
            "target": cluster,
            "cue": "Review tendency evidence before committing utility.",
            "desc": "Observed cast position from telemetry. Landing is not observed.",
            "steps": [], "play": None,
            "confidence": "High" if n >= 2 * min_n else "Medium" if n >= min_n else "Low",
            "opponent": opponent, "map": map_, "side": side, "phase": phase,
            "utility": utility, "cluster": cluster, "n": n, "denom": denom,
            "denominator_source": denom_source,
            "pct": pct_for(n, denom, denom_source),
            "cast_x": cast_x, "cast_y": cast_y,
            "median_cast_time_s": median_t,
            "suppressed": n < min_n,  # app hides tendencies below minimum sample
            "landing": None,  # never observed in cast telemetry; inference only
        })
    return out


def _header_key(text):
    """Folded header comparison key, or None if the header is not a
    foldable label (too long / control characters): such headers keep
    their literal name and simply match no known column."""
    if len(text) > 200:
        return None
    try:
        return " ".join(_fold(text).replace("-", " ").split())
    except ValueError:
        return None


def _read_csv(path, label, required, known_extra=()):
    """Read a CSV with canonical headers.

    v29: known columns canonicalise like labels (_fold + space/hyphen/
    underscore equivalence), so "event id"/"Event-ID"/"cast-x" are the
    columns they plainly name — previously "event id" was silently
    ignored as an extra column, dropping event identity and biasing
    medians, and "cast x" silently shadowed cast_x. A leading "_"
    is never canonicalised away: "_event_id" stays internal/ignored
    (v28 hijack guard). Unknown extra columns keep literal names.
    strict=True: an unclosed quote is malformed CSV, not a row that
    silently swallows the rest of the file into one field.

    Every failure is a clean SystemExit, never a traceback: missing file,
    directory, unreadable/invalid-UTF-8 content, ragged rows, duplicate
    or missing columns.
    """
    # v31: squashed/camelCase/punctuation spellings ("eventid",
    # "eventId", "event.id", "castX") plainly name the same column —
    # for the optional event_id they were silently dropped, biasing
    # medians exactly as "event id" did before v29. Register the
    # alphanumeric-only form of every known name as an alias too.
    aliases = {}
    for name in tuple(required) + tuple(known_extra):
        key = _header_key(name)
        aliases.setdefault(key, name)
        aliases.setdefault(re.sub(r"[^a-z0-9]", "", key), name)

    def _alias_for(key):
        if key is None:
            return None
        return aliases.get(key) or aliases.get(re.sub(r"[^a-z0-9]", "", key))

    def _names_known(text):
        """True if a malformed/long header still plainly names a known
        column: its alphanumeric core, skeleton-folded, is a known
        name ("еvent_id" + 300 dots, "event\\u200bid" + 300 dots).
        v33: the v31 invisible-char probe only tried the header key
        of the cleaned probe (None once punctuation made it >200
        chars) and the v31 long-header probe only kept ASCII, so
        both spellings silently dropped event_id and biased medians
        exactly as "event id" did before v29."""
        if re.sub(r"[^a-z0-9]", "",
                  unicodedata.normalize("NFKC", text).casefold()) in aliases:
            return True
        core = "".join(ch for ch in unicodedata.normalize("NFKC", text)
                       if ch.isalnum()
                       and ch not in ("\u115f", "\u1160", "\u3164", "\uffa0"))
        return bool(core) and len(core) <= 200 \
            and bool(_alias_for(_header_key(core)))

    try:
        with open(path, newline="", encoding="utf-8-sig") as fh:
            # v32: csv skips blank lines in the body, but a leading
            # blank line became the header row and the whole file
            # failed as "missing column(s)"; skip empty lines up
            # front too (a whitespace-only line still errors below).
            lines = iter(fh)
            first = next((line for line in lines if line.strip("\r\n")), None)
            source = itertools.chain([first], lines) if first is not None else []
            reader = csv.DictReader(source, strict=True)
            raw_headers = reader.fieldnames or []
            headers = []
            for h in raw_headers:
                stripped = (h or "").strip(" \t\n\r")
                # v31: a leading underscore in any spelling (fullwidth
                # ＿, small ﹳ, low-line lookalikes) is still the
                # internal-column guard, never canonicalised away:
                # "＿event_id" used to become event_id and hijack it.
                if stripped[:1] in ("_", "\u02cd", "\u2017") \
                        or unicodedata.normalize("NFKC", stripped).startswith("_"):
                    headers.append(stripped.casefold())
                    continue
                # v31: invisible/control characters in a header that
                # otherwise names a known column ("event\u200bid")
                # are malformed, not a silently ignored extra column
                # (labels reject the same characters). Unknown extra
                # headers keep their literal name as before.
                if any(unicodedata.category(ch) in ("Cc", "Cf", "Co", "Cn", "Cs")
                       and ch not in "\t\n\r" for ch in stripped):
                    probe = "".join(
                        ch for ch in stripped
                        if unicodedata.category(ch) not in ("Cc", "Cf", "Co", "Cn", "Cs"))
                    if _alias_for(_header_key(" ".join(probe.split()))) \
                            or _names_known(stripped):
                        raise SystemExit(
                            f"ETL error: {label} CSV malformed column header "
                            f"(invisible/control character): {_short(stripped)}")
                    headers.append(stripped.casefold())
                    continue
                # Collapse whitespace runs before the length check in
                # _header_key: "event" + 300 spaces + "id" is the
                # event_id column, not an ignored extra.
                collapsed = " ".join(stripped.split())
                key = _header_key(collapsed)
                if key is None:
                    # Too long / invisible-only fold: if it still
                    # plainly names a known column alphanumerically
                    # ("event_id" + 300 dots, variation-selector
                    # spelling), error cleanly instead of dropping it.
                    if _names_known(collapsed):
                        raise SystemExit(
                            f"ETL error: {label} CSV malformed column header: "
                            f"{_short(stripped)}")
                    headers.append(collapsed.casefold())
                else:
                    headers.append(_alias_for(key) or collapsed.casefold())
            if any(not h for h in headers):
                raise SystemExit(f"ETL error: {label} CSV has a blank column header: {_short(tuple(raw_headers))}")
            if len(set(headers)) != len(headers):
                raise SystemExit(f"ETL error: {label} CSV duplicate column(s) after "
                                 f"canonicalisation: {_short(tuple(raw_headers))}")
            missing_cols = [c for c in required if c not in headers]
            if missing_cols:
                raise SystemExit(f"ETL error: {label} CSV missing column(s): {missing_cols}")
            rows = []
            for raw in reader:
                if None in raw or any(v is None for v in raw.values()):
                    raise SystemExit(f"ETL error: {label} CSV has ragged row(s) "
                                     "with missing/extra columns")
                rows.append(dict(zip(headers, raw.values())))
            return rows
    except SystemExit:
        raise
    except (OSError, UnicodeDecodeError, csv.Error) as exc:
        raise SystemExit(f"ETL error: cannot read {label} CSV {_short(str(path))}: "
                         f"{_short(str(exc))}") from None


def _min_n_arg(text):
    """--min value: reject absurd digit counts with a short message.
    v28: type=int echoed a 5,000-digit value back in the argparse error
    (and past Python's int-conversion limit the message was the whole
    input); range itself is still validated by aggregate()."""
    if not re.fullmatch(r"[+-]?[0-9]{1,7}", text):
        raise argparse.ArgumentTypeError(
            "must be an integer in 1..1000000")
    return int(text)


class _BoundedParser(argparse.ArgumentParser):
    """v31: argparse echoes unknown arguments verbatim — a 5,000-char
    bogus flag dumped 5,000 chars to stderr, the same log-flooding
    class _short/_min_n_arg already guard. Bound the message."""
    def error(self, message):
        super().error(message if len(message) <= 300
                      else message[:297] + "...")


def main(argv=None):
    ap = _BoundedParser(description=__doc__)
    ap.add_argument("casts_csv")
    ap.add_argument("--eligible", help="CSV with eligible_rounds denominators")
    ap.add_argument("--min", type=_min_n_arg, default=20, dest="min_n")
    ap.add_argument("--sample", action="store_true", help="mark output as fictional sample data")
    args = ap.parse_args(argv)
    rows = _read_csv(args.casts_csv, "casts", REQUIRED + ("cluster",),
                     known_extra=("phase", "event_id"))  # renamed cluster column must error, not silently merge tendencies
    if not rows:
        raise SystemExit("ETL error: casts CSV has no data rows (refusing empty dataset)")
    eligible = {}
    if args.eligible:
        elig_rows = _read_csv(args.eligible, "eligible",
                              ("opponent", "map", "side", "phase", "eligible_rounds"))
        if not elig_rows:
            raise SystemExit("ETL error: eligible CSV has no data rows")
        seen_keys = set()
        for r in elig_rows:
            key = tuple((r[k] or "").strip(" \t\n\r") for k in ("opponent", "map", "side", "phase"))
            if any(not part for part in key):
                raise SystemExit("ETL error: blank eligible_rounds key field")
            # Canonicalisation rejects control/format characters with
            # ValueError; at the CLI boundary that is a clean ETL error,
            # never a traceback.
            try:
                side = _canon_side(key[2])
                phase = _canon_phase(key[3])
                folded = (_fold(key[0]), _fold(key[1]), side, phase)
            except ValueError as exc:
                raise SystemExit(f"ETL error: {exc}") from None
            if side is None:
                raise SystemExit(f"ETL error: unknown eligible_rounds side: {_short(key[2])} "
                                 "(expected Defense or Attack)")
            if phase is None:
                raise SystemExit(f"ETL error: unknown eligible_rounds phase: {_short(key[3])}")
            # Duplicate detection on the folded key: rows differing only by
            # opponent/map casing are the same denominator, not two.
            if folded in seen_keys:
                raise SystemExit(f"ETL error: duplicate eligible_rounds row for "
                                 f"{_short((key[0], key[1], side, phase))}")
            seen_keys.add(folded)
            raw_denom = str(r["eligible_rounds"] or "").strip(" \t\n\r")
            if not re.fullmatch(r"[+-]?[0-9]{1,7}", raw_denom) or not (0 < int(raw_denom) <= 1_000_000):
                raise SystemExit(f"ETL error: invalid eligible_rounds value: {_short(r['eligible_rounds'])}")
            eligible[(key[0], key[1], side, phase)] = int(raw_denom)
    try:
        records = aggregate(rows, eligible, args.min_n)
    except ValueError as exc:
        raise SystemExit(f"ETL error: {exc}") from None
    if eligible:
        used = {(_fold(r["opponent"]), _fold(r["map"]), r["side"], r["phase"]) for r in records}
        eligible_folded = {(_fold(o), _fold(m), s, p) for (o, m, s, p) in eligible}
        if not (eligible_folded & used):
            raise SystemExit("ETL error: no eligible_rounds row matches any cast record (check opponent/map/side/phase spelling)")
        for key in sorted(eligible_folded - used):
            print(f"warning: eligible_rounds row matches no cast record: {_short(key)} "
                  "(check spelling)", file=sys.stderr)
        # Partial coverage is the dangerous case: some pcts are true
        # eligible-round rates while others silently remain upper bounds.
        fallback = sorted({(r["opponent"], r["map"], r["side"], r["phase"])
                           for r in records
                           if r["denominator_source"] != "eligible_rounds"})
        for key in fallback:
            print(f"warning: no eligible_rounds row for {_short(key)}; its pct is an "
                  "observed-rounds upper bound, not an eligible-round rate",
                  file=sys.stderr)
    # roundsByCombo must use the same canonical display labels as the
    # records, or the app lookup by opponent|map misses case variants.
    # Take them from the records themselves: recomputing the registry
    # from raw rows could diverge (exact duplicates are deduped there).
    opponents = {_fold(r["opponent"]): r["opponent"] for r in records}
    maps = {_fold(r["map"]): r["map"] for r in records}
    seen_rounds = {}
    for r in rows:
        combo = f"{opponents[_fold(str(r['opponent']))]}|{maps[_fold(str(r['map']))]}"
        seen_rounds.setdefault(combo, set()).add(_norm_label(str(r["round_id"])))
    rounds_by_combo = {k: len(v) for k, v in sorted(seen_rounds.items())}
    # Eligible denominators prove at least that many rounds were sampled
    # per side; observed cast rounds alone undercount (sample: 44 < 65).
    # Still a lower bound (rounds with no cast / other side unknown).
    eligible_floor = {}
    for (opp, mp, sd, ph), denom in eligible.items():
        combo = f"{opponents.get(_fold(opp), _norm_label(opp))}|{maps.get(_fold(mp), _norm_label(mp))}"
        per_side = eligible_floor.setdefault(combo, {})
        per_side[sd] = max(per_side.get(sd, 0), denom)
    for combo, per_side in eligible_floor.items():
        if combo in rounds_by_combo:
            rounds_by_combo[combo] = max(rounds_by_combo[combo], sum(per_side.values()))
    try:
        if args.sample:
            for r in records:
                r["sample"] = True
        json.dump({"sample": bool(args.sample),
                   "meta": {"sample": bool(args.sample), "min_n": args.min_n,
                             "input_rows": len(rows), "records": len(records),
                             "roundsByCombo": rounds_by_combo,
                             "roundsByComboSource": "lower_bound",
                             "label": "SAMPLE DATA — fictional" if args.sample else "GRID cast telemetry aggregates",
                             "source": "etl/aggregate.py cast position + cast time; landing not observed",
                             "patchWindow": "sample*" if args.sample else "unspecified"},
                   "opponents": sorted({r["opponent"] for r in records}),
                   "maps": sorted({r["map"] for r in records}),
                   "sides": [s for s in ("Defense", "Attack") if any(r["side"] == s for r in records)],
                   "phases": ["All phases"] + [name for _, name in PHASES],
                   "utilities": ["All utility"] + sorted({r["utility"] for r in records}),
                   "plays": [],
                   "records": records}, sys.stdout, indent=2)
        print()
    except BrokenPipeError:
        return 0  # downstream closed the pipe (e.g. `| head`); not an ETL error
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
