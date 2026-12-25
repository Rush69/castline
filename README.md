# CASTLINE — Cast Telemetry to Anti-Strat

One screen for a VALORANT coach's pre-match question: **where do they set up,
where is the Operator, and what do we do about it?**

CASTLINE turns utility **cast telemetry** (cast position + cast time) into
evidence-backed tendencies and linked anti-strat plays. Every tendency shows
its evidence (`n/denom · %`), tendencies below a minimum sample are hidden,
and inferred landing zones are always dashed and labelled as estimates —
never presented as observed fact.

> **Sample data:** this demo ships with fictional teams, maps and numbers
> (badged `SAMPLE DATA` in the UI). No real telemetry, no Riot assets; the
> map is an original schematic.

Built for Cloud9 x JetBrains, Category 1 (VALORANT Tactical Scouting).
Deadline: 13 Jan 2027 02:00 WIB.

## Run

```bash
python3 -m http.server 8000   # then open http://localhost:8000
# deploy: Vercel config included (local http.server has no CSP/headers, so
# header/CSP bugs only show on the deployed host)
```

## Test

```bash
node tests/test_app.js     # data model, filters, PWA, wiring
python3 tests/test_etl.py  # ETL aggregation, denominators, suppression
```

## How it works

- `src/data.js` — sample data model in the app-ready aggregate shape the ETL
  emits (id/kind/title/x/y/lx/ly + evidence fields): one record per opponent/map/side/phase/utility tendency with
  `n`, `denom`, `pct`, cast coordinates, timing, confidence, linked play.
- `src/app.js` — renders markers, heat, tendency/Operator/Anti-Strat tabs,
  KPIs and the Evidence Inspector from the data model. Filters (opponent,
  map, side, phase, utility, minimum rounds), marker/card selection,
  anti-strat routes and the cast/estimated-landing toggle are all live.
- `etl/aggregate.py` — converts GRID-shaped cast-event CSV
  (`opponent,map,side,round_id,phase,utility,cluster,cast_x,cast_y,cast_time_s`)
  into tendency aggregates. Denominators are eligible rounds per
  opponent/map/side/phase when `--eligible` is supplied, else distinct
  observed rounds (labelled lower bound; pct is then an upper bound).
  `n` counts rounds with the setup, not raw casts. `round_id` must be
  globally unique across matches (prefix with match id). It never
  emits landing coordinates: cast telemetry does not observe landing.
  Fictional example input lives in `data/sample_casts.csv`.
- PWA: `manifest-v4.webmanifest` + `sw.js` (network-first shell/code/data/assets, cache as 5xx/offline fallback), name
  **CASTLINE**, zoom-locked mobile layout, no horizontal scroll.

See `docs/METHODOLOGY.md` for the evidence rules and `docs/JETBRAINS.md`
for tooling status.

## License

MIT — see `LICENSE`.
