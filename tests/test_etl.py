"""CASTLINE ETL tests. Run: python3 -m pytest tests/test_etl.py  (or plain python3)"""
import pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "etl"))
from aggregate import aggregate, phase_for

ROWS = [
    {"opponent": "T*", "map": "M*", "side": "Defense", "round_id": f"r{i}", "phase": "",
     "utility": "Recon", "cluster": "a-recon", "cast_x": 450 + i, "cast_y": 150, "cast_time_s": 12}
    for i in range(44)
] + [
    {"opponent": "T*", "map": "M*", "side": "Defense", "round_id": "r1", "phase": "",
     "utility": "Recon", "cluster": "a-recon", "cast_x": 452, "cast_y": 151, "cast_time_s": 13}
]


def test_phase_buckets():
    assert phase_for(5) == "Early 0–20s"
    assert phase_for(25) == "Mid 20–40s"
    assert phase_for(55) == "Late 40s+"


def test_rounds_not_casts_and_denominator():
    [rec] = aggregate(ROWS, {("T*", "M*", "Defense", "Early 0–20s"): 65})
    assert rec["n"] == 44 and rec["denom"] == 65 and rec["pct"] == 68
    assert rec["suppressed"] is False
    assert rec["landing"] is None  # cast telemetry never observes landing


def test_suppression_below_min():
    [rec] = aggregate(ROWS[:5], {("T*", "M*", "Defense", "Early 0–20s"): 65}, min_n=20)
    assert rec["suppressed"] is True


def test_v24_etl_slice():
    import os, tempfile  # v26: dropped unused contextlib/io
    from aggregate import main as etl_main
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    # v25: event_id is authoritative identity
    rows = [dict(base, event_id="e1"), dict(base, event_id="e2"),
            dict(base, event_id="e3", cast_x=720)]
    [rec] = aggregate(rows, {})
    assert rec["x"] == 100.0, rec  # v25 event_id identity: distinct events count
    # id unique within opponent|map across phase/utility/side
    rows = [dict(base, cluster="a-main", cast_time_s=t, utility=u, side=s, round_id=f"rx{i}")
            for i, (t, u, s) in enumerate([(12, "Recon", "Defense"), (25, "Smoke", "Defense"),
                            (12, "Recon", "Attack"), (50, "Flash", "Defense")])]
    recs = aggregate(rows, {})
    assert len({r["id"] for r in recs}) == 4, [r["id"] for r in recs]
    # eligible validation fires for opponent absent from casts
    for elig in [{("Team X*", "M*", "Defense", "Early 0–20s"): 65,
                  ("TEAM X*", "M*", "Defense", "early"): 66},
                 {("Team X*", "M*", "Defense", "Early 0–20s"): 10,
                  ("TEAM X*", "M*", "Defense", "Mid 20–40s"): 62}]:
        try:
            aggregate([base], elig); assert False, elig
        except ValueError:
            pass
    # dash/apostrophe/fullwidth variants are one tendency
    for a, b in [("A-main", "A\u2013main"), ("Team's", "Team\u2019s")]:
        recs = aggregate([dict(base, cluster=a), dict(base, cluster=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)
    recs = aggregate([dict(base, opponent="Team"), dict(base, opponent="\uff34\uff45\uff41\uff4d", round_id="r2")], {})
    assert len(recs) == 1 and recs[0]["n"] == 2, recs
    # non-ASCII digits are malformed, not silently parsed
    for bad in ["\u0661\u0662", "\uff11\uff12", "1e\u0662"]:
        try:
            aggregate([dict(base, cast_x=bad)], {}); assert False, bad
        except ValueError:
            pass
    # huge eligible digits: clean SystemExit, no traceback
    casts = ("opponent,map,side,round_id,phase,utility,cluster,cast_x,cast_y,cast_time_s\n"
             "T*,M*,Defense,r1,,Recon,a-recon,100,100,12\n")
    elig = ("opponent,map,side,phase,eligible_rounds\n"
            "T*,M*,Defense,Early 0–20s," + "9" * 5000 + "\n")
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "c.csv"); ep = os.path.join(td, "e.csv")
        pathlib.Path(cp).write_text(casts); pathlib.Path(ep).write_text(elig)
        try:
            etl_main([cp, "--eligible", ep]); assert False
        except SystemExit as exc:
            assert "ETL error" in str(exc), exc


def test_audit_half_up_and_validation():
    import aggregate as agg
    assert agg.pct_half_up(5, 8) == 63  # 62.5 -> 63 like JS Math.round, not bankers 62
    assert agg.phase_for(20) == "Mid 20–40s" and agg.phase_for(40) == "Late 40s+"
    bad = [dict(ROWS[0], cast_time_s=-1)]
    try:
        aggregate(bad, {}); assert False, "negative time accepted"
    except ValueError:
        pass
    try:
        aggregate(ROWS, {("T*", "M*", "Defense", "Early 0–20s"): 10}); assert False, "n>denom accepted"
    except ValueError:
        pass
    try:
        aggregate([dict(ROWS[0], phase="Late 40s+")], {}); assert False, "phase/time mismatch accepted"
    except ValueError:
        pass
    [rec] = aggregate(ROWS, {})  # no eligible file: labelled lower-bound denominator
    assert rec["denominator_source"] == "observed_rounds_lower_bound"

def test_gemini_f5_app_ready_shape():
    [rec] = aggregate(ROWS, {("T*", "M*", "Defense", "Early 0–20s"): 65})
    for field in ("id", "kind", "title", "x", "y", "lx", "ly", "glyph",
                  "phaseTag", "timing", "target", "confidence", "steps", "play"):
        assert field in rec, field
    assert rec["id"] == "a-recon" and rec["kind"] == "utility"
    assert rec["x"] == rec["cast_x"] and rec["y"] == rec["cast_y"]
    assert rec["lx"] is None and rec["ly"] is None  # no fabricated landing


def test_gemini_f6_validation_and_stripping():
    # whitespace-only required field rejected
    try:
        aggregate([dict(ROWS[0], opponent="   ")], {}); assert False
    except ValueError:
        pass
    # round_id stripped: 'r0' and 'r0 ' are one round, keys stripped
    rows = [dict(ROWS[0], opponent=" T* ", round_id="r0"),
            dict(ROWS[0], opponent="T*", round_id="r0 ")]
    [rec] = aggregate(rows, {(" T* ", "M*", "Defense", "Early 0–20s"): 65})
    assert rec["n"] == 1 and rec["opponent"] == "T*"
    # bool is not an integer denominator / min_n
    for bad_call in (lambda: aggregate(ROWS, {("T*", "M*", "Defense", "Early 0–20s"): True}),
                     lambda: aggregate(ROWS, {}, min_n=True)):
        try:
            bad_call(); assert False
        except ValueError:
            pass


def test_v18_validation():
    def bad(fn, label):
        try:
            fn(); assert False, label
        except ValueError:
            pass
    bad(lambda: aggregate([dict(ROWS[0], cast_x=True)], {}), "bool cast_x accepted")
    bad(lambda: aggregate([dict(ROWS[0], cast_x=721)], {}), "cast_x out of schematic accepted")
    bad(lambda: aggregate([dict(ROWS[0], cast_y=-1)], {}), "cast_y out of schematic accepted")
    bad(lambda: aggregate([dict(ROWS[0], opponent=7)], {}), "non-string opponent accepted")
    bad(lambda: aggregate([dict(ROWS[0], round_id=7)], {}), "non-string round_id accepted")
    bad(lambda: aggregate(ROWS, {("T*", "M*", "Defense"): 65}), "short eligible key accepted")
    bad(lambda: aggregate(ROWS, {("T*", "M*", "Defense", "Whenever"): 65}), "bad eligible phase accepted")
    bad(lambda: aggregate(ROWS, {(" T* ", "M*", "Defense", "Early 0–20s"): 65,
                                  ("T*", "M*", "Defense", "Early 0–20s"): 66}),
        "duplicate eligible key after strip accepted")
    # slug collision: distinct clusters keep distinct ids, neither dropped
    rows = [dict(ROWS[0], cluster="A main!"), dict(ROWS[0], cluster="A main?", round_id="r9")]
    recs = aggregate(rows, {})
    # v26/v28: collider gets descriptive ~suffix, not rank-based -2
    assert recs[0]["id"] == "a-main" and \
        recs[1]["id"].startswith("a-main~defense-early-recon~"), recs
    # eligible denominator still honoured after validation rework
    [rec] = aggregate(ROWS, {("T*", "M*", "Defense", "Early 0–20s"): 65})
    assert rec["denom"] == 65 and rec["denominator_source"] == "eligible_rounds"

def test_v19_new1_new2_new8_and_denominator():
    import csv as _csv
    # NEW-1 literal a-main-2 + NEW-2 per-combo id stability
    rows = [dict(ROWS[0], cluster="A main!"),
            dict(ROWS[0], cluster="A main-2", round_id="r8"),
            dict(ROWS[0], cluster="A main?", round_id="r9"),
            dict(ROWS[0], cluster="A main!", opponent="T2*", round_id="r10")]
    recs = aggregate(rows, {})
    # v26: literal a-main-2 keeps its slug; slug-collider is descriptive
    t_ids = [r["id"] for r in recs if r["opponent"] == "T*"]
    assert t_ids[:2] == ["a-main", "a-main-2"] and \
        t_ids[2].startswith("a-main~defense-early-recon~"), recs
    assert [r["id"] for r in recs if r["opponent"] == "T2*"] == ["a-main"], recs
    # impossible eligible denominator: 44 observed rounds > eligible 30
    rows = [dict(ROWS[0], cluster="a", round_id=f"r{i}") for i in range(30)] + \
           [dict(ROWS[0], cluster="b", round_id=f"r{i}") for i in range(30, 44)]
    try:
        aggregate(rows, {("T*", "M*", "Defense", "Early 0–20s"): 30}); assert False
    except ValueError:
        pass
    # NEW-8 sample CSV reproduces data.js mid-smoke
    root = pathlib.Path(__file__).resolve().parents[1]
    with open(root / "data/sample_casts.csv", newline="", encoding="utf-8") as fh:
        casts = list(_csv.DictReader(fh))
    with open(root / "data/sample_eligible.csv", newline="", encoding="utf-8") as fh:
        eligible = {(r["opponent"], r["map"], r["side"], r["phase"]): int(r["eligible_rounds"])
                    for r in _csv.DictReader(fh)}
    recs = aggregate(casts, eligible)
    [mid] = [r for r in recs if r["id"] == "mid-smoke"]
    assert mid["phase"] == "Early 0–20s" and mid["n"] == 35 and mid["denom"] == 65 and mid["pct"] == 54, mid
    # timing floor + phase type + canonical casing
    [rec] = aggregate([dict(ROWS[0], cast_time_s=19.96, utility="recon", side="defense")], {})
    assert rec["timing"] == "0:19" and rec["utility"] == "Recon" and rec["side"] == "Defense"
    try:
        aggregate([dict(ROWS[0], phase=False)], {}); assert False
    except ValueError:
        pass

def test_v20_v19_6_cli_and_guards():
    import contextlib, io, json as _json, tempfile, os
    from aggregate import main as etl_main
    casts = ("opponent,map,side,round_id,phase,utility,cluster,cast_x,cast_y,cast_time_s\n"
             "T*,M*,Defense,r1,,Recon,a-recon,455,150,12\n")
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "casts.csv"); ep = os.path.join(td, "elig.csv")
        pathlib.Path(cp).write_text(casts)
        # lowercase side canonicalised: eligible used, no false warning
        pathlib.Path(ep).write_text(
            "opponent,map,side,phase,eligible_rounds\nT*,M*,defense,Early 0–20s,65\n")
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            assert etl_main([cp, "--eligible", ep, "--sample"]) == 0
        data = _json.loads(out.getvalue())
        assert data["records"][0]["denominator_source"] == "eligible_rounds"
        assert data["records"][0]["denom"] == 65 and err.getvalue() == "", err.getvalue()
        # duplicate after canonicalisation -> clean SystemExit, no traceback type
        pathlib.Path(ep).write_text(
            "opponent,map,side,phase,eligible_rounds\n"
            "T*,M*,defense,Early 0–20s,65\nT*,M*,Defense,Early 0–20s,66\n")
        try:
            etl_main([cp, "--eligible", ep]); assert False
        except SystemExit as exc:
            assert "ETL error" in str(exc)
        # blank eligible field -> clean SystemExit
        pathlib.Path(ep).write_text(
            "opponent,map,side,phase,eligible_rounds\nT*,M*,,Early 0–20s,65\n")
        try:
            etl_main([cp, "--eligible", ep]); assert False
        except SystemExit as exc:
            assert "ETL error" in str(exc)
        # empty casts / empty eligible / no-match eligible refuse
        pathlib.Path(cp).write_text(casts.split("\n")[0] + "\n")
        try:
            etl_main([cp]); assert False
        except SystemExit:
            pass
    # median floor, time cap, exact-duplicate median, underscore numeric
    [rec] = aggregate([dict(ROWS[0], cast_time_s=19.96)], {})
    assert rec["median_cast_time_s"] == 19.9 and rec["phase"] == "Early 0–20s"
    for bad_row in (dict(ROWS[0], cast_time_s=12500), dict(ROWS[0], cast_x="1_0")):
        try:
            aggregate([bad_row], {}); assert False
        except ValueError:
            pass
    rows = [dict(ROWS[0], cast_x=0), dict(ROWS[0], cast_x=0),
            dict(ROWS[0], cast_x=720)]
    [rec] = aggregate(rows, {})
    assert rec["x"] == 360.0, rec  # exact duplicate does not bias median

def test_v21_canonicalisation_and_whitelist():
    from aggregate import main as etl_main
    rows = [dict(ROWS[0], opponent="Team Aurora*", map="Skyline*", cluster="a-recon"),
            dict(ROWS[0], opponent="team  aurora*", map="SKYLINE*", cluster="A-RECON", round_id="r2")]
    [rec] = aggregate(rows, {("TEAM AURORA*", "skyline*", "defense", "early 0-20s"): 65})
    assert rec["n"] == 2 and rec["denom"] == 65 and rec["opponent"] == "Team Aurora*", rec
    for bad in (dict(ROWS[0], side="Banana"), dict(ROWS[0], side="Defence"),
                dict(ROWS[0], utility="Recon Dart"), dict(ROWS[0], utility="Banana"),
                dict(ROWS[0], opponent="T\x00*")):
        try:
            aggregate([bad], {}); assert False, bad
        except ValueError:
            pass
    recs = aggregate([dict(ROWS[0], cluster="Cafe"),
                      dict(ROWS[0], cluster="Café", round_id="r9")], {})
    assert recs[0]["id"] == "cafe" and \
        recs[1]["id"].startswith("cafe~defense-early-recon~"), recs  # v26/v28 descriptive
    try:
        aggregate(ROWS, {("T*", "M*", "Defense", "Early 0–20s"): 65,
                         ("t*", "m*", "defense", "early"): 66}); assert False
    except ValueError:
        pass
    try:
        etl_main(["/tmp/does-not-exist-castline.csv"]); assert False
    except SystemExit as exc:
        assert "ETL error" in str(exc)
    root = pathlib.Path(__file__).resolve().parents[1]
    import csv as _csv
    with open(root / "data/sample_casts.csv", newline="", encoding="utf-8") as fh:
        casts = list(_csv.DictReader(fh))
    with open(root / "data/sample_eligible.csv", newline="", encoding="utf-8") as fh:
        eligible = {(r["opponent"], r["map"], r["side"], r["phase"]): int(r["eligible_rounds"])
                    for r in _csv.DictReader(fh)}
    sample_recs = aggregate(casts, eligible)
    assert {(r["id"], r["n"], r["denom"], r["timing"]) for r in sample_recs} == {
        ("a-recon", 44, 65, "0:12"), ("mid-smoke", 35, 65, "0:18"),
        ("a-smoke", 27, 65, "0:09"), ("b-flash", 29, 62, "0:31")}, sample_recs

def test_v22_cross_phase_pct_cluster_rounds():
    from aggregate import main as etl_main
    import io, json as _json, contextlib, tempfile, os
    # impossible cross-phase eligible
    rows = [dict(ROWS[0], round_id=f"e{i}") for i in range(10)] + \
           [dict(ROWS[0], round_id=f"m{i}", cast_time_s=25, phase="Mid 20–40s") for i in range(10)]
    try:
        aggregate(rows, {("T*", "M*", "Defense", "Early 0–20s"): 10,
                         ("T*", "M*", "Defense", "Mid 20–40s"): 62}); assert False
    except ValueError:
        pass
    # pct upper bound ceils + interior clamps
    rows = [dict(ROWS[0], round_id=f"r{i}", cluster="a-main") for i in range(21)] + \
           [dict(ROWS[0], round_id=f"x{i}", cluster="b-main") for i in range(42)]
    recs = {r["cluster"]: r for r in aggregate(rows, {})}
    assert recs["a-main"]["pct"] == 34, recs["a-main"]
    [one] = aggregate([ROWS[0]], {("T*", "M*", "Defense", "Early 0–20s"): 1000})
    assert one["pct"] == 0 or one["n"] == 1  # n=1/1000 clamps to 1 below
    assert one["pct"] == 1, one
    # renamed cluster column errors via CLI; roundsByCombo floor 65 on sample
    root = pathlib.Path(__file__).resolve().parents[1]
    with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as fh:
        fh.write("opponent,map,side,round_id,phase,utility,clustre,cast_x,cast_y,cast_time_s\n")
        fh.write("T*,M*,Defense,r1,Early 0–20s,Recon,a-main,100,100,5\n")
        bad = fh.name
    try:
        etl_main([bad]); assert False
    except SystemExit as exc:
        assert "cluster" in str(exc), exc
    finally:
        os.unlink(bad)
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        etl_main([str(root / "data/sample_casts.csv"), "--sample",
                  "--eligible", str(root / "data/sample_eligible.csv")])
    out = _json.loads(buf.getvalue())
    assert out["meta"]["roundsByCombo"] == {"Team Aurora*|Skyline*": 65}, out["meta"]
    assert "lower_bound" in out["meta"]["roundsByComboSource"]

def test_v23_etl_slice():
    import contextlib, io, json as _json, math, os, tempfile
    from aggregate import main as etl_main
    # -0.0 is the same cast as 0.0: exact-duplicate dedupe must see it,
    # and -0.0 must never reach the output.
    rows = [dict(ROWS[0], cast_x=-0.0), dict(ROWS[0], cast_x=0.0),
            dict(ROWS[0], cast_x=720)]
    [rec] = aggregate(rows, {})
    assert rec["x"] == 360.0, rec
    [rec] = aggregate([dict(ROWS[0], cast_x=-0.0, cast_time_s=-0.0)], {})
    assert math.copysign(1, rec["x"]) == 1 and math.copysign(1, rec["median_cast_time_s"]) == 1
    # huge int numeric is a ValueError, not an OverflowError traceback
    try:
        aggregate([dict(ROWS[0], cast_x=10 ** 400)], {}); assert False
    except ValueError:
        pass
    # exact duplicates must not swing the display-spelling majority;
    # a genuine majority across distinct rounds still wins.
    rows = [dict(ROWS[0], opponent="Team Aurora*"),
            dict(ROWS[0], opponent="TEAM AURORA*"),
            dict(ROWS[0], opponent="TEAM AURORA*")]
    [rec] = aggregate(rows, {})
    assert rec["opponent"] == "Team Aurora*" and rec["n"] == 1, rec
    rows = [dict(ROWS[0], opponent="Team Aurora*"),
            dict(ROWS[0], opponent="TEAM AURORA*", round_id="r2"),
            dict(ROWS[0], opponent="TEAM AURORA*", round_id="r3")]
    [rec] = aggregate(rows, {})
    assert rec["opponent"] == "TEAM AURORA*", rec
    casts = ("opponent,map,side,round_id,phase,utility,cluster,cast_x,cast_y,cast_time_s\n"
             "Team Aurora*,Skyline*,Defense,r1,,Recon,a-recon,100,100,12\n"
             "TEAM AURORA*,Skyline*,Defense,r1,,Recon,a-recon,100,100,12\n"
             "TEAM AURORA*,Skyline*,Defense,r1,,Recon,a-recon,100,100,12\n")
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "casts.csv"); ep = os.path.join(td, "elig.csv")
        pathlib.Path(cp).write_text(casts)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            assert etl_main([cp]) == 0
        data = _json.loads(out.getvalue())
        # roundsByCombo key uses the record's display label, not raw rows
        assert data["records"][0]["opponent"] == "Team Aurora*"
        assert data["meta"]["roundsByCombo"] == {"Team Aurora*|Skyline*": 1}, data["meta"]
        # control/format characters in the eligible CSV are a clean
        # SystemExit at the CLI boundary, never a ValueError traceback
        for bad_elig in (
                "opponent,map,side,phase,eligible_rounds\n"
                "Team Aurora*\x00,Skyline*,Defense,Early 0–20s,65\n",
                "opponent,map,side,phase,eligible_rounds\n"
                "Team Aurora*,Skyline*,Def\u200bense,Early 0–20s,65\n"):
            pathlib.Path(ep).write_text(bad_elig)
            try:
                etl_main([cp, "--eligible", ep]); assert False
            except SystemExit as exc:
                assert "ETL error" in str(exc), exc


def test_v25_etl_slice():
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    # huge denom / min capped
    for fn in [lambda: aggregate([base], {("T*","M*","Defense","Early 0\u201320s"): 10**18}),
               lambda: aggregate([base], {}, min_n=10**400),
               lambda: aggregate([], {})]:
        try:
            fn(); assert False
        except ValueError:
            pass
    # contradictory round identity
    try:
        aggregate([base, dict(base, side="Attack")], {}); assert False
    except ValueError:
        pass
    # same event_id conflicting fields
    try:
        aggregate([dict(base, event_id="e1"), dict(base, event_id="e1", cast_x=101)], {}); assert False
    except ValueError:
        pass
    # blank cluster rejected
    try:
        aggregate([dict(base, cluster="")], {}); assert False
    except ValueError:
        pass
    # lookalike folding
    recs = aggregate([dict(base, opponent="Team Aurora*"),
                      dict(base, opponent="Team \u0410urora*", round_id="r2")], {})
    assert len(recs) == 1 and recs[0]["n"] == 2, recs
    # half-up + underflow
    [rec] = aggregate([dict(base, cast_x=100.25)], {})
    assert rec["x"] == 100.3, rec
    try:
        aggregate([dict(base, cast_x="1e-999")], {}); assert False
    except ValueError:
        pass


def test_v26_etl_slice():
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    def ids(rows):
        return {(r["side"], r["phase"], r["utility"], r["cluster"]): r["id"]
                for r in aggregate(rows, {})}
    # ID stability: adding Attack/Late/Flash must not steal the bare id
    # from the existing Defense/Early/Recon record (tendencyId refs).
    before = ids([base])
    after = ids([base, dict(base, side="Attack", round_id="r2"),
                 dict(base, cast_time_s=50, round_id="r3"),
                 dict(base, utility="Flash", round_id="r4")])
    assert before[("Defense", "Early 0–20s", "Recon", "a-recon")] == "a-recon"
    assert after[("Defense", "Early 0–20s", "Recon", "a-recon")] == "a-recon", after
    assert after[("Attack", "Early 0–20s", "Recon", "a-recon")].startswith(
        "a-recon~attack-early-recon~"), after
    assert len(set(after.values())) == 4, after
    # cluster naming its own phase/utility owns the bare id
    got = ids([dict(base, cluster="late-lurk", cast_time_s=50),
               dict(base, cluster="late-lurk", round_id="r2"),
               dict(base, cluster="operator", utility="Operator", round_id="r3"),
               dict(base, cluster="operator", round_id="r4")])
    assert got[("Defense", "Late 40s+", "Recon", "late-lurk")] == "late-lurk", got
    assert got[("Defense", "Early 0–20s", "Operator", "operator")] == "operator", got
    # _fold: U+2018 left quote + uppercase-shape lookalikes (В/Κ/Ν/Χ)
    for a, b in [("Team's", "Team\u2018s"), ('"A"', "\u201cA\u201d"),
                 ("Bravo", "\u0412ravo"), ("Kappa", "\u039aappa"),
                 ("Nu", "\u039du"), ("Xhi", "\u03a7hi"), ("Hotel", "\u041dotel")]:
        recs = aggregate([dict(base, opponent=a),
                          dict(base, opponent=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)
    # cross-phase union: disjoint Early/Mid rounds sum vs Early eligible
    rows = [dict(base, round_id=f"e{i}") for i in range(10)] + \
           [dict(base, round_id=f"m{i}", cast_time_s=25) for i in range(10)]
    try:
        aggregate(rows, {("T*", "M*", "Defense", "Early 0–20s"): 15,
                         ("T*", "M*", "Defense", "Mid 20–40s"): 10}); assert False
    except ValueError:
        pass
    # same rounds in both phases: union is 10, eligible 15 is fine
    rows = [dict(base, round_id=f"r{i}") for i in range(10)] + \
           [dict(base, round_id=f"r{i}", cast_time_s=25) for i in range(10)]
    assert len(aggregate(rows, {("T*", "M*", "Defense", "Early 0–20s"): 15,
                                ("T*", "M*", "Defense", "Mid 20–40s"): 10})) == 2
    # '|' in opponent/map would merge roundsByCombo keys: rejected
    for bad in (dict(base, opponent="A|B"), dict(base, map="B|C")):
        try:
            aggregate([bad], {}); assert False, bad
        except ValueError:
            pass
    # cluster display spelling is per combo, not global majority
    rows = [dict(base, opponent="Team1", cluster="Alpha", round_id=f"a{i}")
            for i in range(3)] + \
           [dict(base, opponent="Team2", cluster="ALPHA", round_id="b1")]
    assert {(r["opponent"], r["cluster"]) for r in aggregate(rows, {})} == \
        {("Team1", "Alpha"), ("Team2", "ALPHA")}


def test_v27_etl_slice():
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    # mixed event_id presence: no-id re-export of an identified event
    # must not bias the median (was 0.0); distinct ids still both count
    for rows in ([dict(base, cast_x=0, event_id="e1"), dict(base, cast_x=0),
                  dict(base, cast_x=720, event_id="e2")],
                 [dict(base, cast_x=0), dict(base, cast_x=0, event_id="e1"),
                  dict(base, cast_x=720, event_id="e2")]):
        [rec] = aggregate(rows, {})
        assert rec["x"] == 360.0, rec
    # ...but e1+e2 at x=0 are two events: median(0,0,720) stays 0
    [rec] = aggregate([dict(base, cast_x=0, event_id="e1"), dict(base, cast_x=0),
                       dict(base, cast_x=0, event_id="e2"),
                       dict(base, cast_x=720)], {})
    assert rec["x"] == 0.0, rec
    # invisible event_id variant is rejected, not a distinct event
    try:
        aggregate([dict(base, event_id="e1\ufe0e")], {}); assert False
    except ValueError:
        pass
    # fold-to-empty labels ("_" vs "__") rejected, not merged
    for bad in (dict(base, opponent="_"), dict(base, map="__"),
                dict(base, cluster="_")):
        try:
            aggregate([bad], {}); assert False, bad
        except ValueError:
            pass
    try:
        aggregate([base], {("_", "M*", "Defense", "Early 0–20s"): 65})
        assert False
    except ValueError:
        pass
    # invisible/default-ignorable label chars rejected; braille blank
    # is the space it renders as; bare combining marks rejected
    for ch in ("\ufe0e", "\ufe00", "\U000e0100", "\u115f", "\uffa0",
               "\u17b4", "\u180b"):
        try:
            aggregate([dict(base, opponent="Team" + ch)], {}); assert False, hex(ord(ch))
        except ValueError:
            pass
    try:
        aggregate([dict(base, opponent="\u0301")], {}); assert False
    except ValueError:
        pass
    recs = aggregate([dict(base, opponent="A B"),
                      dict(base, opponent="A\u2800B", round_id="r2")], {})
    assert len(recs) == 1 and recs[0]["n"] == 2, recs
    # lookalike folds: Turkish İ/ı, Armenian Օ/օ, small capitals
    for a, b in [("Istanbul", "\u0130stanbul"), ("Istanbul", "\u0131stanbul"),
                 ("Team O", "Team \u0555"), ("Team o", "Team \u0585"),
                 ("BRAVO", "\u0299\u0280\u1d00\u1d20\u1d0f")]:
        recs = aggregate([dict(base, opponent=a),
                          dict(base, opponent=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)


def test_v28_etl_slice():
    import contextlib, io, os, tempfile
    from decimal import Decimal
    from fractions import Fraction
    from aggregate import main as etl_main
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    def bad(fn, label):
        try:
            fn(); assert False, label
        except ValueError:
            pass
    # _finite underflow scans the mantissa only: exact-zero exponents
    # are valid, real underflow (string/Decimal/Fraction) still rejects
    for ok in ("0e10", "0.0e1", "-0e10", "0.00e999", Decimal("0e10")):
        [rec] = aggregate([dict(base, cast_x=ok)], {})
        assert rec["x"] == 0.0, ok
    for no in ("1e-999", "0.1e-999", Decimal("1e-999"),
               Fraction(1, 10 ** 999), "7" * 65):
        bad(lambda no=no: aggregate([dict(base, cast_x=no)], {}), repr(no))
    # exact median arithmetic: float pair-medians drifted below .x5
    rows = [dict(base, cast_x=0.13), dict(base, cast_x=23.97, round_id="r2")]
    assert aggregate(rows, {})[0]["x"] == 12.1  # median 12.05 half-up
    rows = [dict(base, cast_time_s=0.07),
            dict(base, cast_time_s=2.53, round_id="r2")]
    assert aggregate(rows, {})[0]["median_cast_time_s"] == 1.3  # median 1.30
    assert aggregate([dict(base, cast_x="1.15")], {})[0]["x"] == 1.2
    # event_id strict type + no _event_id input hijack
    for no in (123, 1.0, [], ["e1"], b"e1", {"a": 1}, "e1\x1c"):
        bad(lambda no=no: aggregate([dict(base, event_id=no)], {}), repr(no))
    rows = [dict(base, _event_id="x", event_id="e1", cast_x=0),
            dict(base, _event_id="x", event_id="e2", cast_x=0),
            dict(base, cast_x=720, event_id="e3")]
    assert aggregate(rows, {})[0]["x"] == 0.0  # e1/e2 distinct, no hijack
    [rec] = aggregate([dict(base, event_id="   ")], {})  # whitespace = no id
    assert rec["n"] == 1
    # Cc separators / private-use / unassigned / surrogate labels reject,
    # including trailing (bare strip() used to eat \x1c before validation)
    for ch in ("\x1c", "\x1f", "\x85", "\x0b", "\ue000", "\ufdd0",
               "\ufffe", "\ud800", "\u0378"):
        bad(lambda ch=ch: aggregate([dict(base, opponent="Team" + ch + "X")], {}),
            hex(ord(ch)))
        bad(lambda ch=ch: aggregate([dict(base, opponent="Team" + ch)], {}),
            hex(ord(ch)))
    # skeleton: remaining Cyrillic/Greek/Armenian/small-cap lookalikes
    for a, b in [("Istanbul", "\u04c0stanbul"), ("Team V", "Team \u0475"),
                 ("Team e", "Team \u0454"), ("Team e", "Team \u04d9"),
                 ("Team Y", "Team \u04ae"), ("Team c", "Team \u04ab"),
                 ("Team t", "Team \u04ad"), ("Team x", "Team \u04b3"),
                 ("Team r", "Team \u0433"), ("Team n", "Team \u043f"),
                 ("Team f", "Team \u03dd"), ("Team j", "Team \u03f3"),
                 ("Team c", "Team \u03c2"), ("Team r", "Team \u03b3"),
                 ("Team n", "Team \u03c0"), ("Team H", "Team \u0540"),
                 ("Team h", "Team \u0570"), ("Team i", "Team \u056b"),
                 ("Team l", "Team \u056c"), ("Team m", "Team \u0574"),
                 ("Team n", "Team \u0576"), ("Team v", "Team \u057e"),
                 ("Team e", "Team \u0565"), ("Team k", "Team \u056f"),
                 ("Team p", "Team \u057a"), ("Team f", "Team \u0586"),
                 ("Team u", "Team \u057d"), ("Team n", "Team \u0578"),
                 ("Team a", "Team \u0561"), ("Team t", "Team \u057f"),
                 ("Team q", "Team \ua7af"), ("Team a", "Team \u0251"),
                 ("Team g", "Team \u0261"), ("Team s", "Team \u017f")]:
        recs = aggregate([dict(base, opponent=a),
                          dict(base, opponent=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)
    # braille-blank cluster is blank (was silently the utility tendency);
    # blank phase spellings derive from cast_time_s consistently
    bad(lambda: aggregate([dict(base, cluster="\u2800")], {}), "braille cluster")
    [rec] = aggregate([dict(base, phase="\u00a0")], {})
    assert rec["phase"] == "Early 0–20s"
    # collider id stability: literal descriptive slug and a third
    # same-identity collider must not rename existing colliders
    def ids(rows):
        return {r["cluster"]: r["id"] for r in aggregate(rows, {})}
    before = ids([dict(base, cluster="A main!"),
                  dict(base, cluster="A main?", round_id="r2")])
    after = ids([dict(base, cluster="A main!"),
                 dict(base, cluster="A main?", round_id="r2"),
                 dict(base, cluster="a-main~defense-early-recon",
                      round_id="r3"),
                 dict(base, cluster="A main#", round_id="r4")])
    assert after["A main!"] == before["A main!"] == "a-main", after
    assert after["A main?"] == before["A main?"], (before, after)
    assert len(set(after.values())) == 4, after
    # argparse huge --min: short clean error, no 5,000-digit echo
    root = pathlib.Path(__file__).resolve().parents[1]
    err = io.StringIO()
    try:
        with contextlib.redirect_stderr(err):
            etl_main([str(root / "data/sample_casts.csv"),
                      "--min", "9" * 5000])
        assert False
    except SystemExit as exc:
        assert exc.code == 2 and "9" * 100 not in err.getvalue(), err.getvalue()[:200]


def test_v29_etl_slice():
    import contextlib, io, json as _json, os, tempfile
    from fractions import Fraction
    from aggregate import main as etl_main
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    def bad(fn, label):
        try:
            fn(); assert False, label
        except ValueError as exc:
            return exc
    # Exact-vs-float: phase/bounds/dedupe must use the exact value, not
    # the float rounding of it. 19.999... is Early with median 19.9
    # (was: phase Mid, median_cast_time_s 19.9, timing 0:19), an
    # explicit Early phase agrees, and just-over-bound values reject.
    [rec] = aggregate([dict(base, cast_time_s="19.999999999999999")], {})
    assert rec["phase"] == "Early 0–20s" and rec["median_cast_time_s"] == 19.9, rec
    [rec] = aggregate([dict(base, phase="Early 0-20s",
                            cast_time_s="19.999999999999999")], {})
    assert rec["phase"] == "Early 0–20s", rec
    bad(lambda: aggregate([dict(base, cast_time_s="180.00000000000001")], {}),
        "cast_time_s just over 180 accepted")
    bad(lambda: aggregate([dict(base, cast_x="720.00000000000001")], {}),
        "cast_x just over 720 accepted")
    # Sub-float-epsilon distinct casts are not exact duplicates:
    # output must not depend on row order (was x=12.0 vs 12.1), and
    # the same event_id with those two values is a conflict.
    a = dict(base, cast_x="12.0499999999999999")
    b = dict(base, cast_x="12.05")
    assert aggregate([a, b], {})[0]["x"] == aggregate([b, a], {})[0]["x"] == 12.0
    bad(lambda: aggregate([dict(a, event_id="e1"), dict(b, event_id="e1")], {}),
        "event_id sub-epsilon conflict accepted")
    # Huge Fraction inputs are capped like Decimal/string digits
    # (exact median arithmetic on 5,000-digit numerators is a DoS).
    bad(lambda: aggregate([dict(base, cast_x=Fraction(10 ** 5000 + 1, 10 ** 4998))], {}),
        "huge Fraction cast_x accepted")
    assert aggregate([dict(base, cast_x=Fraction(201, 2))], {})[0]["x"] == 100.5
    # Error messages never echo unbounded user values (log flooding;
    # the --min echo was fixed in v28, these paths were not).
    for fn, label in [
            (lambda: aggregate([dict(base, opponent=list(range(5000)))], {}),
             "huge list opponent"),
            (lambda: aggregate([dict(base, map="", note="x" * 5000)], {}),
             "missing field + huge extra column"),
            (lambda: aggregate([dict(base, event_id=list(range(5000)))], {}),
             "huge list event_id"),
            (lambda: aggregate([dict(base, cast_x=10 ** 4000)], {}),
             "huge int cast_x")]:
        exc = bad(fn, label + " accepted")
        assert len(str(exc)) < 300, (label, len(str(exc)))
    # CSV: header spellings of known columns canonicalise like labels
    # ("event id"/"Event-ID" silently dropped event identity and
    # biased the median 0 -> 360; "cast x" shadowed cast_x silently).
    # "_event_id" stays internal/ignored (v28 hijack guard).
    def run_cli(casts, elig=None):
        with tempfile.TemporaryDirectory() as td:
            cp = os.path.join(td, "c.csv")
            pathlib.Path(cp).write_text(casts)
            args = [cp]
            if elig is not None:
                ep = os.path.join(td, "e.csv")
                pathlib.Path(ep).write_text(elig)
                args += ["--eligible", ep]
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                assert etl_main(args) == 0
            return _json.loads(out.getvalue())
    hdr = ("opponent,map,side,round_id,phase,utility,cluster,"
           "cast_x,cast_y,cast_time_s,{eid}\n")
    rows = ("T*,M*,Defense,r1,,Recon,a-recon,0,100,12,e1\n"
            "T*,M*,Defense,r1,,Recon,a-recon,0,100,12,e2\n"
            "T*,M*,Defense,r1,,Recon,a-recon,720,100,12,e3\n")
    for eid in ("event_id", "event id", "Event-ID", "EVENT ID"):
        data = run_cli(hdr.format(eid=eid) + rows)
        assert data["records"][0]["x"] == 0.0, (eid, data["records"])
    data = run_cli(hdr.format(eid="_event_id") + rows)
    assert data["records"][0]["x"] == 360.0, data["records"]  # ignored
    # duplicate known column under a variant spelling is a clean error
    dup = ("opponent,map,side,round_id,phase,utility,cluster,"
           "cast_x,cast x,cast_y,cast_time_s\n"
           "T*,M*,Defense,r1,,Recon,a-recon,100,999,100,12\n")
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "c.csv"); pathlib.Path(cp).write_text(dup)
        try:
            etl_main([cp]); assert False, "cast_x + 'cast x' accepted"
        except SystemExit as exc:
            assert "ETL error" in str(exc) and len(str(exc)) < 300, exc
        # unclosed quote is malformed CSV, not a silently merged row;
        # a legit quoted newline still parses.
        pathlib.Path(cp).write_text(
            "opponent,map,side,round_id,phase,utility,cluster,"
            "cast_x,cast_y,cast_time_s\n"
            'T*,M*,Defense,r1,,Recon,a-recon,100,100,"12\n')
        try:
            etl_main([cp]); assert False, "unclosed quote accepted"
        except SystemExit as exc:
            assert "ETL error" in str(exc), exc
    data = run_cli(
        "opponent,map,side,round_id,phase,utility,cluster,"
        "cast_x,cast_y,cast_time_s\n"
        '"T\nX*",M*,Defense,r1,,Recon,a-recon,100,100,12\n')
    assert data["records"][0]["opponent"] == "T X*", data["records"]
    # eligible header variant + huge eligible value echo is bounded
    casts = ("opponent,map,side,round_id,phase,utility,cluster,"
             "cast_x,cast_y,cast_time_s\n"
             "T*,M*,Defense,r1,,Recon,a-recon,100,100,12\n")
    data = run_cli(casts, "opponent,map,side,phase,eligible rounds\n"
                          "T*,M*,Defense,Early 0–20s,65\n")
    assert data["records"][0]["denom"] == 65, data["records"]
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "c.csv"); ep = os.path.join(td, "e.csv")
        pathlib.Path(cp).write_text(casts)
        pathlib.Path(ep).write_text(
            "opponent,map,side,phase,eligible_rounds\n"
            "T*,M*,Defense,Early 0–20s," + "9" * 5000 + "\n")
        try:
            etl_main([cp, "--eligible", ep]); assert False
        except SystemExit as exc:
            assert "ETL error" in str(exc) and len(str(exc)) < 300, len(str(exc))
    # Internal exact-key cache is never input (same hijack class as
    # _event_id/_frac_*): a forged _exact_base must not dedupe casts.
    rows = [dict(base, cast_x=0, _exact_base="forged"),
            dict(base, cast_x=720, _exact_base="forged")]
    assert aggregate(rows, {})[0]["x"] == 360.0
    # Label folding is cached (bounded): 26 _fold calls/row made a
    # 50k-row export take ~16s; repeated labels must not re-fold.
    import aggregate as agg
    assert agg._fold.cache_info().maxsize == 8192
    assert agg._norm_label.cache_info().maxsize == 8192


def test_v30_etl_slice():
    import math as _math
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    def bad(fn, label):
        try:
            fn(); assert False, label
        except ValueError:
            pass
    # Fullwidth pipe folds to '|' (NFKC in _fold/scopeText), so it is
    # the opponent|map separator too: "A｜B"+"C" vs "A"+"B｜C" merged
    # in the app combo key while the raw-'|' check let it through.
    for row in (dict(base, opponent="A\uff5cB"), dict(base, map="B\uff5cC")):
        bad(lambda row=row: aggregate([row], {}), "fullwidth pipe label accepted")
    bad(lambda: aggregate([base], {("A\uff5cB", "M*", "Defense",
                                    "Early 0–20s"): 65}),
        "fullwidth pipe eligible key accepted")
    # Literal-slug cluster owns the bare id: adding "!!!"/"A main!"
    # must not steal "tendency"/"a-main" from the cluster so named.
    def ids(rows):
        return {r["cluster"]: r["id"] for r in aggregate(rows, {})}
    got = ids([dict(base, cluster="tendency"),
               dict(base, cluster="!!!", round_id="r2")])
    assert got["tendency"] == "tendency", got
    got = ids([dict(base, cluster="a-main", cast_time_s=50),
               dict(base, cluster="A main!", round_id="r2")])
    assert got["a-main"] == "a-main", got
    assert len(set(got.values())) == 2, got
    # Display spelling is order-independent even when the variants are
    # exact duplicates / same event_id (dedupe kept whichever came
    # first, so TEAM/Team flipped with row order).
    for rows in ([dict(base, opponent="TEAM"), dict(base, opponent="Team")],
                 [dict(base, opponent="Team"), dict(base, opponent="TEAM")],
                 [dict(base, opponent="TEAM", event_id="e1"),
                  dict(base, opponent="Team", event_id="e1")],
                 [dict(base, opponent="Team", event_id="e1"),
                  dict(base, opponent="TEAM", event_id="e1")]):
        [rec] = aggregate(rows, {})
        assert rec["opponent"] == "Team" and rec["n"] == 1, rec
    for rows in ([dict(base, cluster="ALPHA"), dict(base, cluster="Alpha")],
                 [dict(base, cluster="Alpha"), dict(base, cluster="ALPHA")]):
        assert aggregate(rows, {})[0]["cluster"] == "Alpha", rows
    # phase_for must not silently bucket invalid times as Late/Early.
    for no in (_math.nan, _math.inf, -1, 181, True, "12"):
        bad(lambda no=no: phase_for(no), f"phase_for({no!r}) accepted")
    assert phase_for(0) == "Early 0–20s" and phase_for(180) == "Late 40s+"
    # ASCII fast paths in _norm_label/_fold keep exact semantics:
    # backtick/underscore folds, tab collapse, control rejection.
    import aggregate as agg
    assert agg._fold("Team`s_A") == "team's a"
    assert agg._norm_label("  Team\t A  ") == "Team A"
    for ch in ("\x0b", "\x0c", "\x7f", "\x00"):
        bad(lambda ch=ch: agg._norm_label("Team" + ch), repr(ch))
    # Exact median ordering survives sub-float-epsilon neighbours
    # (float-key sort must not merge distinct exact values).
    rows = [dict(base, cast_x="12.0499999999999999"),
            dict(base, cast_x="12.05", round_id="r2"),
            dict(base, cast_x="12.0500000000000001", round_id="r3")]
    assert aggregate(rows, {})[0]["x"] == 12.1  # median is exactly 12.05


def test_v31_etl_slice():
    import contextlib, io, json as _json, os, tempfile
    from fractions import Fraction
    from aggregate import main as etl_main
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    # phase_for bounds compare exactly: huge int/Fraction raised
    # OverflowError from math.isfinite, not the documented ValueError.
    for no in (10 ** 400, Fraction(10 ** 400, 1)):
        try:
            phase_for(no); assert False, type(no)
        except ValueError:
            pass
    assert phase_for(Fraction(1, 10 ** 400)) == "Early 0–20s"
    # Header spellings that plainly name event_id must not silently
    # drop event identity (median was 360, not 0): squashed, camelCase,
    # punctuation and whitespace-run forms canonicalise like v29's
    # "event id"/"Event-ID". Leading-underscore spellings (fullwidth,
    # small, low-line lookalikes) stay internal/ignored (v28 hijack
    # guard), and invisible-character spellings are a clean error,
    # never a silently ignored extra column.
    def run_cli(casts, elig=None):
        with tempfile.TemporaryDirectory() as td:
            cp = os.path.join(td, "c.csv")
            pathlib.Path(cp).write_text(casts, encoding="utf-8")
            args = [cp]
            if elig is not None:
                ep = os.path.join(td, "e.csv")
                pathlib.Path(ep).write_text(elig, encoding="utf-8")
                args += ["--eligible", ep]
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                assert etl_main(args) == 0
            return _json.loads(out.getvalue())
    hdr = ("opponent,map,side,round_id,phase,utility,cluster,"
           "cast_x,cast_y,cast_time_s,{eid}\n")
    rows = ("T*,M*,Defense,r1,,Recon,a-recon,0,100,12,e1\n"
            "T*,M*,Defense,r1,,Recon,a-recon,0,100,12,e2\n"
            "T*,M*,Defense,r1,,Recon,a-recon,720,100,12,e3\n")
    for eid in ("eventid", "eventId", "EventId", "event.id", "event/id",
                "EVENTID", "event" + " " * 300 + "id"):
        data = run_cli(hdr.format(eid=eid) + rows)
        assert data["records"][0]["x"] == 0.0, (eid, data["records"])
    for eid in ("_event_id", "\uff3fevent_id", "\ufe33event_id",
                "\u02cdevent_id", "\u2017event_id"):
        data = run_cli(hdr.format(eid=eid) + rows)
        assert data["records"][0]["x"] == 360.0, (eid, data["records"])
    for eid in ("event\u200bid", "\u200bevent_id", "event_id\u200b",
                "event\ufe0fid"):
        with tempfile.TemporaryDirectory() as td:
            cp = os.path.join(td, "c.csv")
            pathlib.Path(cp).write_text(hdr.format(eid=eid) + rows,
                                         encoding="utf-8")
            try:
                etl_main([cp]); assert False, repr(eid)
            except SystemExit as exc:
                assert "ETL error" in str(exc) and len(str(exc)) < 300, exc
    # event_id + eventid is a duplicate column, not two identities;
    # eligibleRounds canonicalises in the eligible CSV too.
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "c.csv")
        pathlib.Path(cp).write_text(
            hdr.format(eid="event_id,eventid") + rows.replace("\n", ",e9\n"),
            encoding="utf-8")
        try:
            etl_main([cp]); assert False, "event_id + eventid accepted"
        except SystemExit as exc:
            assert "ETL error" in str(exc), exc
    casts = ("opponent,map,side,round_id,phase,utility,cluster,"
             "cast_x,cast_y,cast_time_s\n"
             "T*,M*,Defense,r1,,Recon,a-recon,100,100,12\n")
    data = run_cli(casts, "opponent,map,side,phase,eligibleRounds\n"
                          "T*,M*,Defense,Early 0–20s,65\n")
    assert data["records"][0]["denom"] == 65, data["records"]
    # argparse must not echo an unbounded unknown argument to stderr
    # (5,000-char flag dumped 5,113 chars; same class as the v28 --min
    # echo and v29 _short bounds).
    err = io.StringIO()
    try:
        with contextlib.redirect_stderr(err):
            etl_main([str(pathlib.Path(__file__).resolve().parents[1]
                          / "data/sample_casts.csv"),
                      "--bogus" + "x" * 5000])
        assert False
    except SystemExit as exc:
        assert exc.code == 2 and len(err.getvalue()) < 600, len(err.getvalue())
    # Exact median with repeated values (distinct-count path) keeps
    # exact sub-epsilon resolution and pair averaging.
    rows = [dict(base, cast_x="12.05", round_id=f"r{i}") for i in range(3)] + \
           [dict(base, cast_x="12.0499999999999999", round_id="r3"),
            dict(base, cast_x="720", round_id="r4")]
    assert aggregate(rows, {})[0]["x"] == 12.1  # median exactly 12.05
    rows = [dict(base, cast_x=0, round_id="r1"),
            dict(base, cast_x=0, round_id="r2"),
            dict(base, cast_x=720, round_id="r3"),
            dict(base, cast_x=720, round_id="r4")]
    assert aggregate(rows, {})[0]["x"] == 360.0
    # Extra/internal input keys are dropped, never copied or honoured:
    # forged internals still cannot dedupe or hijack (v28/v29), and a
    # wide extra-column set cannot change the result.
    rows = [dict(base, cast_x=0, _event_id="x", _exact_base="forged",
                 **{f"extra{i}": i for i in range(200)}),
            dict(base, cast_x=720, _event_id="x", _exact_base="forged")]
    assert aggregate(rows, {})[0]["x"] == 360.0


def test_v32_etl_slice():
    import contextlib, io, json as _json, os, tempfile
    from aggregate import main as etl_main
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    # Compatibility forms NFKC turns into dash/quote variants missed
    # the pre-NFKC folds: "A﹘main" (small em dash) split from
    # "A-main", likewise vertical dashes, superscript minus,
    # fullwidth grave and triple prime.
    for a, b in [("A-main", "A\ufe58main"), ("A-main", "A\ufe31main"),
                 ("A-main", "A\ufe32main"), ("A-main", "A\u207bmain"),
                 ("Team's", "Team\uff40s"), ("A'''", "A\u2034")]:
        recs = aggregate([dict(base, cluster=a),
                          dict(base, cluster=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)
    # Capital lookalikes whose lowercase already folded to Latin
    # casefolded past the skeleton (Ƒ/Ʀ/Ϳ/Ɑ/Ɡ/Ɪ, Cyrillic
    # ᲀᲂᲃᲄᲅ), and capital lunate sigma Ϲ was rewritten to Σ by
    # NFKC before the skeleton could fold it to c.
    for a, b in [("Flash", "\u0191lash"), ("Rush", "\u01a6ush"),
                 ("Jump", "\u037fump"), ("Alpha", "\u2c6dlpha"),
                 ("Golf", "\ua7acolf"), ("Iro", "\ua7aero"),
                 ("Beta", "\u1c80eta"), ("Omega", "\u1c82mega"),
                 ("City", "\u1c83ity"), ("Top", "\u1c84op"),
                 ("Top", "\u1c85op"), ("City", "\u03f9ity")]:
        recs = aggregate([dict(base, cluster=a),
                          dict(base, cluster=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)
    # Leading blank lines: csv skips blank lines in the body, but a
    # leading one became the header and the file failed as missing
    # every column. Both casts and eligible CSVs accept them now;
    # a whitespace-only first line is still a blank-header error.
    casts = ("opponent,map,side,round_id,phase,utility,cluster,"
             "cast_x,cast_y,cast_time_s\n"
             "T*,M*,Defense,r1,,Recon,a-recon,100,100,12\n")
    elig = ("opponent,map,side,phase,eligible_rounds\n"
            "T*,M*,Defense,Early 0–20s,65\n")
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "c.csv"); ep = os.path.join(td, "e.csv")
        pathlib.Path(cp).write_text("\n\r\n" + casts, encoding="utf-8")
        pathlib.Path(ep).write_text("\n" + elig, encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            assert etl_main([cp, "--eligible", ep]) == 0
        assert _json.loads(out.getvalue())["records"][0]["denom"] == 65
        pathlib.Path(cp).write_text("   \n" + casts, encoding="utf-8")
        try:
            etl_main([cp]); assert False, "whitespace-only header accepted"
        except SystemExit as exc:
            assert "ETL error" in str(exc), exc


def test_v33_etl_slice():
    import contextlib, hashlib, io, json as _json, os, tempfile
    import aggregate as agg
    from aggregate import main as etl_main
    base = dict(ROWS[0], round_id="r1", cast_x=100)
    # Greek full-casefold expansions expand before the skeleton:
    # ypogegrammeni/prosgegrammeni spellings group with the plain
    # iota spelling (ᾳ=ai, ᾀ=ἀi, ῃ=ni, ῳ=wi), U+0345 folds to i,
    # and ΐ/ᾶ/ῖ group with their uppercase sequences. Exact fold
    # outputs (JS parity table): expansion products are decomposed
    # (i+U+0308+U+0301, a/i/n/u+U+0342), never recomposed.
    assert agg._fold("a\u0345") == "ai"
    assert agg._fold("\u0390") == "i\u0308\u0301"
    assert agg._fold("\u03b0") == "u\u0308\u0301"
    assert agg._fold("\u1f80") == agg._fold("\u1f88") == "\u1f00i"
    assert agg._fold("\u1f90") == agg._fold("\u1f98") == "\u1f20i"
    assert agg._fold("\u1fa0") == agg._fold("\u1fa8") == "\u1f60i"
    assert agg._fold("\u1fb6") == "a\u0342"
    assert agg._fold("\u1fc6") == "n\u0342"
    assert agg._fold("\u1fd6") == "i\u0342"
    assert agg._fold("\u1fe6") == "u\u0342"
    for a, b in [("\u1fb3", "ai"), ("\u1fbc", "\u0391\u0399"),
                 ("\u1f80", "\u1f00i"), ("\u1f88", "\u1f08\u0399"),
                 ("\u1fc3", "ni"), ("\u1ff3", "wi"),
                 ("a\u0345", "ai"), ("\u03b1\u0345", "ai"),
                 ("\u0390", "\u0399\u0308\u0301"),
                 ("\u03b0", "\u03cb\u0301"),
                 ("\u1fb6", "\u0391\u0342"), ("\u1fd6", "\u0399\u0342")]:
        recs = aggregate([dict(base, cluster=a),
                          dict(base, cluster=b, round_id="r2")], {})
        assert len(recs) == 1 and recs[0]["n"] == 2, (a, b, recs)
    # Shape distinctions survive: η/υ expansions fold to n/u, still
    # split from Η/Υ capital shapes (h/y), and unmapped capitals
    # Γ/Π/Ω still fold to γ/π/ω, not lowercase-shape r/n/w.
    for a, b in [("\u1fc6", "\u0397\u0342"), ("\u1fe6", "\u03a5\u0342"),
                 ("\u03b0", "\u03ab\u0301"), ("\u03a9", "\u03c9"),
                 ("\u0393", "\u03b3"), ("\u03a0", "\u03c0")]:
        recs = aggregate([dict(base, cluster=a),
                          dict(base, cluster=b, round_id="r2")], {})
        assert len(recs) == 2, (a, b, recs)
    # Malformed headers that still plainly name event_id are a clean
    # error, never a silently dropped identity (median was 360, not
    # 0): invisible-char + long punctuation, and skeleton-lookalike
    # spellings made long with punctuation.
    hdr = ("opponent,map,side,round_id,phase,utility,cluster,"
           "cast_x,cast_y,cast_time_s,{eid}\n")
    rows = ("T*,M*,Defense,r1,,Recon,a-recon,0,100,12,e1\n"
            "T*,M*,Defense,r1,,Recon,a-recon,0,100,12,e2\n"
            "T*,M*,Defense,r1,,Recon,a-recon,720,100,12,e3\n")
    for eid in ("event\u200bid" + "." * 300, "event\u00adid" + "." * 300,
                "\u0435vent_id" + "." * 300, "event_\u0456d" + "." * 300):
        with tempfile.TemporaryDirectory() as td:
            cp = os.path.join(td, "c.csv")
            pathlib.Path(cp).write_text(hdr.format(eid=eid) + rows,
                                         encoding="utf-8")
            try:
                etl_main([cp]); assert False, repr(eid[:20])
            except SystemExit as exc:
                assert "ETL error" in str(exc) and len(str(exc)) < 300, exc
    # A long unknown extra column is still just an extra column.
    with tempfile.TemporaryDirectory() as td:
        cp = os.path.join(td, "c.csv")
        pathlib.Path(cp).write_text(
            hdr.format(eid="event_id,note" + "." * 300)
            + rows.replace("\n", ",x\n"), encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            assert etl_main([cp]) == 0
        assert _json.loads(out.getvalue())["records"][0]["x"] == 0.0
    # Sample CLI output stays byte-identical (v32 hash).
    root = pathlib.Path(__file__).resolve().parents[1]
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        assert etl_main([str(root / "data/sample_casts.csv"), "--sample",
                         "--eligible",
                         str(root / "data/sample_eligible.csv")]) == 0
    digest = hashlib.sha256(out.getvalue().encode("utf-8")).hexdigest()
    assert digest.startswith("74448573"), digest


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items())
             if n.startswith("test_") and callable(f)]
    for name, fn in tests:
        fn(); print("ok -", name)
    print(f"{len(tests)} etl tests passed")
