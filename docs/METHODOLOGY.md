# CASTLINE methodology

## Question
Where does the opponent set up utility, where does their Operator hold, and
which counter-play does the evidence support?

## Data
- Source shape: GRID cast telemetry — cast position + cast time per utility
  event. GRID does **not** provide landing location.
- This public demo uses **fictional sample aggregates** in that shape,
  badged SAMPLE DATA everywhere. Real aggregates are only published once
  hosting permission for GRID-derived data is confirmed with the organizer.
- ETL (`etl/aggregate.py`) groups cast events into tendency clusters per
  opponent/map/side/phase/utility/cluster. `round_id` must be globally
  unique across matches (prefix with match id) or rounds undercount.

## Evidence rules (the product's edge)
1. **Denominators are phase-eligible rounds.** When no eligible-rounds
   file is supplied, the ETL falls back to distinct observed rounds
   (`denominator_source: observed_rounds_lower_bound`): that denominator
   is a lower bound, the percentage an upper bound, and the UI labels it
   as such wherever the tendency is shown. `44/65 · 68%` means the setup
   appeared in 44 of 65 eligible defense-early rounds — never of all rounds
   sampled. With "All phases" selected each tendency keeps its own phase
   denominator.
2. **`n` counts rounds with the setup**, not raw cast events.
3. **Minimum sample:** tendencies below the selected minimum (default
   n ≥ 20) are hidden and shown only as a quiet "not enough data" note. Corrupt evidence
   (invalid n/denominator) is labelled `INVALID DATA HIDDEN`, never as a
   small sample, and no count is fabricated for it.
4. **Cast ≠ landing.** Solid markers are observed cast positions. Dashed
   amber rings are inferred landing estimates, shown only behind an explicit
   toggle that dims the cast layer, and labelled EST.
5. **Confidence** is sample-size based (High n≥2×min, Medium n≥min, Low below min; default min 20) and shown
   next to every tendency in the Evidence Inspector.
6. **Anti-strat plays cite their evidence** and link back to the tendency
   and route they counter (execution steps S1–S3).

## Limitations
- Schematic map is original artwork, not to scale; positions are illustrative
  until real telemetry is wired.
- Landing inference is a coaching hypothesis to confirm against VOD, not a
  measurement.
- Sample numbers are invented; do not quote them as scouting facts.
