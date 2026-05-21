# Phase 1 Pre-Phase Spike Report

This document tracks the four de-risking spikes (S1–S4) and the commit gate
(S5) defined in
[`plans/2026-05-14-self-trading-pivot-phase1-plan.md`](./plans/2026-05-14-self-trading-pivot-phase1-plan.md).

Each spike's pass criteria are recorded below alongside the actual measured
result. When a spike is run in **mock mode** (no real network / no real LLM),
the live pass criteria are marked **DEFERRED** with the reason and a link to
what the mock run did verify.

## Table of contents

- [S1: akshare full-sector bootstrap](#s1-akshare-full-sector-bootstrap)
- [S2: akshare news quality](#s2-akshare-news-quality)
- [S3: 10-ticker mini-pipeline cost validation](#s3-10-ticker-mini-pipeline-cost-validation)
- [S4: end-to-end on historical date with schema validation](#s4-end-to-end-on-historical-date-with-schema-validation)
- [S5: commit gate](#s5-commit-gate)

---

## S1: akshare full-sector bootstrap

**Status:** mock-mode dry run **DONE**, live verification **DEFERRED**
**Date:** 2026-05-15
**Script:** [`scripts/spike/s1_akshare_bootstrap.py`](../../scripts/spike/s1_akshare_bootstrap.py)
**Tests:** [`services/agent-py/tests/spike/test_s1_bootstrap.py`](../../services/agent-py/tests/spike/test_s1_bootstrap.py)
**Output artifact:** `/tmp/spike_quotes.parquet`

### What we ran

```bash
cd services/agent-py && uv run python ../../scripts/spike/s1_akshare_bootstrap.py --mock
```

Mock mode generates a deterministic synthetic dataset for 82 fabricated 食品饮料-style
symbols (10 real seed tickers + 72 synthesized codes), 1 250 daily bars per
symbol, and writes a single parquet at `/tmp/spike_quotes.parquet`. No network
calls.

### Pass criteria

| Criterion | Target | Mock-mode result | Live-mode result |
|---|---|---|---|
| Wall time | < 30 min | 0.04 s | **DEFERRED** — mock mode only |
| Symbols with ≥ 1 100 trading days | ≥ 95 % | 100 % (82 / 82) | **DEFERRED** — mock mode only |
| No HTTP 429 / IP block | 0 incidents | n/a (no network) | **DEFERRED** — mock mode only |

Reason for deferral: user requested a mock dry run; live verification will
happen once the user authorizes hitting akshare. The script's `--live` path is
guarded behind `NotImplementedError("live path validated by user before
unmasking")` to prevent accidental live execution.

### What the mock run did verify

- Script structure: `main()` + `generate_mock_universe()` +
  `generate_mock_data()` + `fetch_one_symbol()` + `write_parquet()` +
  `summarize()` factor cleanly into single-responsibility functions.
- Parquet round-trip: 102 500 rows × 9 columns written and re-read via
  `pd.read_parquet` without loss.
- Schema columns match plan §3.3 exactly:
  `symbol, date, open, high, low, close, volume, amount, adj_factor`.
- Symbol coverage: 82 unique tickers (≥ 80 sector target).
- Determinism: identical seed + symbol → identical DataFrame across calls
  (`test_generate_mock_data_is_deterministic`).
- Live-path normalization logic exercised via mocked akshare response in
  `test_fetch_one_symbol_live_path_normalizes_akshare_columns` — Chinese
  column names (`日期`/`开盘`/…) get renamed correctly and `adj_factor`
  defaults to 1.0.
- Live-mode guardrail: `--live` raises `NotImplementedError` before any
  network I/O (`test_live_mode_is_not_silently_executed`).

### Tests

```bash
cd services/agent-py && uv run pytest tests/spike/test_s1_bootstrap.py -v
```

Result: 6 passed in 3.34 s.

### Open follow-ups before the live run

- Replace `fetch_sector_live()` stub with `ak.stock_board_industry_cons_em(symbol="食品饮料")`
  to enumerate the real sector universe.
- Decide rate-limit strategy (sleep between symbols / threadpool size) before
  unmasking — plan §S1 sets a 30-minute wall-time budget and zero HTTP 429s as
  the bar.

### Follow-ups (post-review fixes)

Code-quality review on 2026-05-15 surfaced 5 Important issues; 4 fixed in this
pass, 1 partially deferred:

- **I1 (fixed)** — `generate_mock_data()` previously seeded its RNG via
  `hash(symbol)`, which is randomized per-process under CPython's default
  `PYTHONHASHSEED=random`. Replaced with a stable SHA-256-based hash
  (`_stable_hash()`), so two separate `python s1_…` invocations now produce
  byte-identical parquet output. New regression test
  `test_generate_mock_data_default_seed_is_stable_across_processes` runs the
  script in two subprocesses and shasum-compares the artifact.
- **I2 (fixed)** — `date` column was `object` dtype (Python `datetime.date`).
  Switched to `datetime64[ns]` (`pd.date_range` without `.date`); pyarrow
  downcasts to `datetime64[us]` on parquet write but `dtype.kind == "M"` is
  preserved both pre- and post-roundtrip. Live-path `fetch_one_symbol` now
  also coerces with `pd.to_datetime`. New tests:
  `test_generate_mock_data_date_is_datetime64` and a dtype assertion in the
  live-path test.
- **I3 (partial — deferred)** — `generate_mock_universe` used to silently
  truncate when `size` exceeded the synthesized candidate space. Now raises
  `ValueError` explicitly with a hint to extend the candidate ranges; the
  ranges themselves are unchanged for the spike (cap ~2400). New test
  `test_generate_mock_universe_raises_on_overflow`.
- **I4 (fixed)** — Mock dates now use `freq="B"` (business days), so 1 250
  bars ≈ 5 trading years and matches the plan's "≥ 1 100 trading days"
  criterion. New test `test_generate_mock_data_uses_business_days` asserts no
  weekend dates appear.
- **I5 (fixed)** — `numpy` is now an explicit dependency in
  `services/agent-py/pyproject.toml` (was previously only transitive via
  pandas). `uv sync` clean.
- **M1–M7** — deferred (style/comment issues; not blocking spike validation).

**Post-fix test result:** 10 passed in 1.21 s.

**Post-fix parquet shasum** (deterministic across runs):
```
8d54dc734197238607b0ac36788cf251ac8e30de59bfca5161fc62423d80ba4e  /tmp/spike_quotes.parquet
```

---

## S2: akshare news quality

**Status:** mock-mode dry run **DONE**, live verification **DEFERRED**
**Date:** 2026-05-15
**Script:** [`scripts/spike/s2_akshare_news.py`](../../scripts/spike/s2_akshare_news.py)
**Tests:** [`services/agent-py/tests/spike/test_s2_news.py`](../../services/agent-py/tests/spike/test_s2_news.py)
**Output artifact:** `/tmp/spike_news.json`

### What we ran

```bash
cd services/agent-py && uv run python ../../scripts/spike/s2_akshare_news.py --mock
```

Mock mode synthesizes news items for the 10 watchlist tickers (verbatim from
plan §S2: 600519/000001/000858/300750/600036/601318/000725/002594/600276/300059)
× last 60 days, with a target `material_ratio=0.65`. Each symbol gets a uniform
5–15 items; categories drawn from the 5-bucket taxonomy
{`earnings`, `mgmt_change`, `policy`, `fluff`, `macro`}. No network calls.

### Pass criteria

| Criterion | Target | Mock-mode result | Live-mode result |
|---|---|---|---|
| Material event share (50-item hand-classify sample) | ≥ 60 % | **DEFERRED** — see below | **DEFERRED** — mock mode only |
| Per-category breakdown recorded | yes | yes (table below) | **DEFERRED** — mock mode only |
| No HTTP 429 / IP block | 0 incidents | n/a (no network) | **DEFERRED** — mock mode only |

**Why "≥ 60% material" is DEFERRED:** the mock generator stamps each row with
its own `category` label at synthesis time, so the "classifier" routine
(`classify()`) is just a groupby on that pre-labelled column — tautologically
correct. Validating the *real* signal-to-noise ratio of `akshare.stock_news_em`
requires hitting the live endpoint and a human review of ~50 random items;
that work waits on the user authorizing live unmasking.

### Breakdown table from the mock run

```
category       count   share   material?
-------------  -----   -----   ---------
earnings          14   14.9%   yes
mgmt_change       17   18.1%   yes
policy            10   10.6%   yes
fluff             38   40.4%   no
macro             15   16.0%   yes

material: 56/94 = 59.6%
```

The 59.6% reflects this single seeded run with `material_ratio=0.65`; sampling
variance pulls below the 60% bar in some seeds (the test fixture with
`seed=42` lands at 61.5%, within the ±5pp tolerance band). Since the
classification labels are synthetic, the value is informational only.

### What the mock run did verify

- **Schema parity with plan §3.5 `news` table:**
  `news_id, symbol, title, abstract, publish_ts, source, url, category` —
  same column order the Stage-3 `sync_news` writer will emit.
- **`news_id` dedup hash construction:** SHA-256 (truncated to 16 hex chars)
  over `(title, url, publish_ts)` — the exact tuple plan §3.5 will dedup on.
  Test `test_generate_mock_news_news_id_is_dedup_safe` asserts uniqueness on
  the synthesized output.
- **`publish_ts` dtype:** `datetime64[ns]` (kind `M`), matching what the live
  path produces after `pd.to_datetime`. Live-path normalization (Chinese
  column rename + `pd.to_datetime` coercion) exercised via mocked
  `_ak_stock_news_em` in `test_fetch_one_symbol_live_path_normalizes_akshare_columns`.
- **Classifier I/O contract:** `classify(df)` returns
  `{by_category, material, total, material_ratio}` — the shape the spike
  report quotes and Stage-5 `news` agent will consume. `test_classify_buckets_categories`
  + `test_classify_handles_empty_input` cover non-empty and empty inputs.
- **Determinism:** identical args + identical seed → identical DataFrame
  (`test_generate_mock_news_is_deterministic`). When `seed=None` the script
  derives a stable seed from `_stable_hash("s2_news::" + sorted(symbols))`,
  so two subprocess runs of the script produce byte-identical JSON
  (`test_generate_mock_news_default_seed_stable_across_processes`).
- **Input validation:** `material_ratio` outside `[0,1]` and `days <= 0`
  raise `ValueError` rather than silently producing garbage
  (avoids the S1 I3 "silent truncation" bug).
- **Live-mode guardrail:** `--live` raises `NotImplementedError` before any
  network I/O (`test_live_mode_is_not_silently_executed`).

### Tests

```bash
cd services/agent-py && uv run pytest tests/spike/test_s2_news.py -v
```

Result: **15 passed in 1.01 s.**

### Artifact shasum (deterministic across runs)

```
346e8bf4deee18b7e8216a8e15aa18f5399c510a9fb4c0948c7b9ad132097d75  /tmp/spike_news.json
```

Verified by running the script twice with default args and comparing
`shasum -a 256` on the output.

### Open follow-ups before the live run

- Replace `fetch_news_live()` stub with a loop over `WATCHLIST` calling
  `ak.stock_news_em(symbol=code)` with sleep between calls (akshare's
  Eastmoney endpoint has been touchy — see commit 5fd157e).
- Build a small notebook / sampler to draw a random 50 items from the live
  pull and hand-classify into the 5 buckets. Record the actual material
  share + category breakdown here.
- Decide whether to ship a real classifier (small LLM or keyword rules)
  before Stage-5's `news` agent, or leave `category` NULL in the live path
  and let the agent do the classification itself.



## S3: 10-ticker mini-pipeline cost validation

**Status:** mock-mode dry run **DONE_WITH_CONCERNS**, live verification **DEFERRED**
**Date:** 2026-05-15
**Script:** [`scripts/spike/s3_cost_check.py`](../../scripts/spike/s3_cost_check.py)
**Tests:** [`services/agent-py/tests/spike/test_s3_cost_check.py`](../../services/agent-py/tests/spike/test_s3_cost_check.py)
**Output artifact:** `/tmp/spike_costs.json`

### What we ran

```bash
cd services/agent-py && uv run python ../../scripts/spike/s3_cost_check.py --mock
```

Mock mode stubs all 8 LLM-calling agents (Fundamental, Technical, News,
Industry, Bull, Bear, Risk, PM; memory deferred to §5.9) with a
`MockLLMClient` that has the same call signature the
future real `LLMClient` from plan §4.4 will expose: `call(agent, system, user,
…) -> (text, usage)`. Token counts are drawn from a deterministic per-agent
RNG (seeded by `_stable_hash(agent + user)`) using the realistic ranges from
the task spec; cost is priced via plan §4.4's table (Haiku 3/15, Sonnet 15/75,
Opus 105/525 USD per 1M tokens; USD→CNY at 7.2). PM is invoked once per cycle
(plan §5.8). No network calls, no Anthropic SDK import.

PM `current_portfolio` and `memory` placeholders are deferred to Stage 5/§5.8/§5.9 (memory agent is §5.9, no LLM call).

### Pass criteria

| Criterion | Target | Mock-mode result | Live-mode result |
|---|---|---|---|
| Per-ticker cost within 20% of ¥0.12 | ±20% | **DEFERRED** — see below | **DEFERRED** — mock mode only |
| Pipeline wires end-to-end (8 LLM-calling agents, sequential; memory deferred to §5.9) | yes | yes — 71 calls per cycle | **DEFERRED** — mock mode only |
| `usage` schema matches plan §4.4 | yes | yes (`input_tokens`, `output_tokens`, `cost_cny`, `model`) | **DEFERRED** — mock mode only |

**Why "per-ticker cost within 20% of ¥0.12" is DEFERRED:** in mock mode the
token counts are *synthesized* from the realistic ranges in the task spec
(analyst ~1500/400, bull/bear ~2500/600, risk ~3000/300, pm-batched
~12000/1500), not measured against real Anthropic billing. We cannot tell from
mock-mode numbers whether the real prompts will land within those ranges; the
plan's spec estimate of ~¥0.12/ticker also has unknown provenance and may
itself be off — see "Concern" below. The pass criterion needs live billing
data and is left for live unmasking.

### Per-agent breakdown from the mock run (10-ticker cycle)

```
agent          tier      calls   in_tok   out_tok   cost_cny
-------------  --------  -----   ------   -------   --------
fundamental    haiku        10    14975      4237     0.7811
technical      haiku        10    15951      4212     0.7994
news           haiku        10    15055      4154     0.7738
industry       haiku        10    14950      4096     0.7653
bull           sonnet       10    24515      5715     5.7337
bear           sonnet       10    25558      6027     6.0148
risk           sonnet       10    30286      3213     5.0059
pm             opus          1    11718      1555    14.7367

TOTAL          —            71   153008     33209   34.6108
per-ticker (cycle/10): ¥3.4611
```

### Concern: synthetic per-ticker cost is ~30× the plan's spec estimate

Even though the cost is synthetic, the simulated number (¥3.46/ticker) is
consistent with the task-spec realistic prompt sizes — it just falls way
outside the plan §4.4 "~¥0.12/ticker" target. Doing the algebra by hand at
plan §4.4 prices:

- 4 analysts × Haiku × (1500 in + 400 out) = ¥0.30/ticker
- bull + bear × Sonnet × (2500 in + 600 out each) = ¥1.19/ticker
- risk × Sonnet × (3000 in + 300 out) = ¥0.49/ticker
- pm/10 × Opus × (12000 in + 1500 out) ÷ 10 tickers = ¥1.47/ticker
- **Total: ~¥3.45/ticker** — matches the mock output to the cent.

So the discrepancy is structural, not a mock artifact. **Either the prompt
sizes in the task description are too large, or the plan's ¥0.12/ticker
target is too low.** Stage-4 schema design (S4) should:

1. **Cap analyst input tokens at ~500** (would put a haiku call at ~$0.0024 →
   ¥0.017, 4 of them ≈ ¥0.07/ticker), OR
2. **Demote bull/bear/risk to Haiku** (sonnet's 5× cost vs haiku is doing the
   damage: 3 × Sonnet calls = ¥3.55/ticker by themselves), OR
3. **Update the plan's spec estimate** with the actually-achievable number.

Action: flag this in Stage 4 prompt sizing review. The mock spike has done
its job — it surfaced a sizing inconsistency between the task spec and the
plan target before any real API tokens were burned.

### Resolution (2026-05-20, Phase B close-out)

Picked option **(c) update the target to match reality**: the spec's
¥0.12/ticker number was aspirational, not measured, and the prompt sizes
that produce ¥3.46 are the ones the agents actually need. Closing the gap by
shrinking prompts (option a) or demoting tiers (option b) was deferred —
both are levers we can still pull once we have audit data showing where
quality vs cost actually trades off.

Concrete updates landed in this resolution:

- `docs/superpowers/specs/2026-05-14-self-trading-pivot-design.md`
  §"LLM model tiering & cost budget" rewritten with the calibrated
  ¥3.46/ticker number and the production-cycle / live / backtest
  derivations.
- Phase 1 default monthly cap dropped from ¥3 000 → ¥1 000 across the four
  hard-coded defaults (`app/llm/budget.py`, `app/main.py`,
  `app/pipeline/__main__.py`, `app/backtest/__main__.py`). At ¥1 000 the
  budget guard becomes a real safety net for experimentation; daily live
  trading or a backtest sweep now requires an explicit
  `LLM_BUDGET_CNY=…` opt-in.
- Demoting bull/bear/risk to Haiku via the existing
  `AGENT_<NAME>_TIER` env hooks remains the biggest single cost lever
  (~¥1.30/ticker savings); flagged in the spec for revisit after we have
  enough audit data to compare debate quality across tiers.

### What the mock run did verify

- **Call count invariant:** 10 tickers × 7 per-ticker agents (4 analysts +
  bull + bear + risk) + 1 PM = **71 calls per cycle**. Locked by
  `test_run_pipeline_total_call_count_for_full_watchlist`.
- **Pipeline wiring:** analysts → debate (bull/bear) → risk → pm. Each
  downstream agent's user prompt carries the upstream artifacts: bull/bear
  see all 4 analyst reports, risk sees both bull + bear, PM sees every
  ticker's full bundle. Locked by `test_run_pipeline_passes_analyst_outputs_into_debate`,
  `test_run_pipeline_passes_debate_into_risk`,
  `test_run_pipeline_pm_sees_all_tickers`.
- **Agent → tier mapping** matches plan §4.4 verbatim: analysts haiku, debate
  + risk sonnet, PM opus. Locked by `test_agent_tier_mapping_matches_plan`.
- **Pricing table** matches plan §4.4 verbatim: Haiku 3/15, Sonnet 15/75,
  Opus 105/525 USD per 1M tokens; USD→CNY at 7.2. Locked by
  `test_pricing_table_matches_plan` + `test_cost_calculation_matches_pricing_table`
  (against round-number 1M-token inputs).
- **`usage` schema:** every `MockLLMClient.call` returns
  `(text:str, {input_tokens:int, output_tokens:int, cost_cny:float, model:str})`
  — same shape Stage-4 `LLMClient` will produce. Locked by
  `test_mock_llm_call_returns_expected_schema`.
- **Determinism:** identical args → identical totals + per_agent rollups
  (`test_run_pipeline_is_deterministic`); two subprocess runs of the script
  with default args produce byte-identical JSON
  (`test_main_output_is_deterministic_across_processes`).
- **Input validation:** empty tickers list raises `ValueError`
  (`test_run_pipeline_empty_tickers_raises`); unknown tier raises
  `ValueError` (`test_cost_calculation_rejects_unknown_tier`).
- **Live-mode guardrail:** `--live` raises `NotImplementedError` BEFORE any
  I/O — no half-populated artifact left on disk
  (`test_live_path_raises_before_io`).

### Tests

```bash
cd services/agent-py && uv run pytest tests/spike/test_s3_cost_check.py -v
```

Result: **24 passed in 0.26 s.**

Full spike suite (S1 + S2 + S3): **50 passed in 1.65 s.**

### Artifact shasum (deterministic across runs)

```
ef500a8e0e06167f6eff78257bff452a92fb54ca6368774a2a9803702d273de1  /tmp/spike_costs.json
```

Verified by running the script twice with default args and comparing
`shasum -a 256` on the output.

### Open follow-ups before the live run

- **Reconcile prompt sizing vs cost target:** before live unmasking, decide
  whether to (a) shrink prompts (cap analyst input ~500 tokens; pre-summarize
  raw financials/news), (b) demote bull/bear/risk to Haiku, or (c) revise the
  plan's ¥0.12/ticker target to match the actually-achievable number. Stage-4
  prompt design should pick one.
- **Wire real `LLMClient`:** replace `MockLLMClient` with the Anthropic SDK
  per plan §4.4 (`anthropic.Anthropic()` + `messages.create`); preserve the
  `(text, usage)` return shape so the pipeline doesn't change.
- **Confirm model ids at unmasking time:** `TIER_MODEL` in the spike script
  pins to the names from plan §4.4. Re-confirm against the live Anthropic
  catalog when Stage 4 lands.
- **Add a budget guard before live runs:** plan §4.5 specifies a
  `BudgetedLLMClient` wrapper with a ¥3000/mo cap. Wire that BEFORE the first
  live call so a runaway loop can't blow the monthly budget.

## S4: end-to-end on historical date with schema validation

**Status:** mock-mode dry run **DONE_WITH_CONCERNS**, live verification **DEFERRED**
**Date:** 2026-05-15
**Script:** [`scripts/spike/s4_e2e_validate.py`](../../scripts/spike/s4_e2e_validate.py)
**Schemas:** [`scripts/spike/s4_schemas.py`](../../scripts/spike/s4_schemas.py)
**Tests:** [`services/agent-py/tests/spike/test_s4_e2e.py`](../../services/agent-py/tests/spike/test_s4_e2e.py)
**Output artifact:** `/tmp/spike_e2e.json`

### What we ran

```bash
cd services/agent-py && uv run python ../../scripts/spike/s4_e2e_validate.py --mock
```

Mock mode synthesizes point-in-time fixtures for the 5-ticker watchlist
(`600519.SH`, `000001.SZ`, `000858.SZ`, `300750.SZ`, `600036.SH`) pinned at
`as_of = 2023-06-15`: per-ticker financials with `reported_at ≤ as_of`, news
with `publish_date ≤ as_of`, and ~30 trailing OHLCV bars. Each of the 8
LLM-calling agents (Fundamental, Technical, News, Industry, Bull, Bear, Risk,
PM) is stubbed with a deterministic JSON renderer that produces output
matching its draft Pydantic schema. A small `failure_schedule` deliberately
forces 3 first-attempt failures so the retry-with-feedback path is exercised
(not dead code). No network calls, no real LLM.

### Pass criteria

| Criterion | Target | Mock-mode result | Live-mode result |
|---|---|---|---|
| 5 × 8 = 40 schema validations succeed | 40/40 | **40/40** | **DEFERRED** — mock mode only |
| Per-agent retry budget (≤ 1 retry / agent) | ≤ 8 retries total | **3 retries** (fundamental, bull, risk) | **DEFERRED** — mock mode only |
| Retry path is exercised (not dead code) | ≥ 1 first-pass fail | **3 first-pass fails** | **DEFERRED** — mock mode only |
| Point-in-time correctness (news ≤ as_of) | yes | yes — verified via leakage-injection test | **DEFERRED** — mock mode only |
| `--live` guard before any I/O | yes | yes — `NotImplementedError` before write | **DEFERRED** — mock mode only |

**Why "schema fields LLMs struggle with" is DEFERRED-but-stubbed:** in mock
mode the JSON renderer always emits structurally valid output (with the
exception of the 3 deliberately-forced first-attempt failures, which are
truncated JSON, not field-specific failures). To learn which fields a real
LLM struggles with, we'd have to call a real model and inspect the
`ValidationError` traces. That work waits on user-authorized live unmasking;
the schemas are committed as-is for Stage 4 to refine.

### "5 × 8 = 40" bookkeeping

The plan's math collapses to:

- **4 analysts** (Fundamental, Technical, News, Industry) × 5 tickers = **20 validations**
- **2 debate sides** (Bull, Bear) × 5 tickers = **10 validations** — both wrap
  in the same `DebateOutcome` artifact, but each is counted separately because
  each is a distinct LLM call in the sequential debate (Bull round-1, Bear
  round-2 sees Bull). The bear's `DebateOutcome` is the canonical artifact
  retained for downstream agents.
- **Risk** × 5 tickers = **5 validations**
- **PM** is one batched LLM call producing `list[PMDecision]`, but each
  per-ticker decision is validated separately = **5 validations**

Total: 20 + 10 + 5 + 5 = **40**.

### Concern: `DebateOutcome` accounting is interpretive

The plan says "5 × 8 = 40 schema validations". The pipeline produces:

- 4 analyst LLM calls × 5 tickers = 20 calls
- 2 debate LLM calls (bull, bear) × 5 tickers = 10 calls (each producing a
  `DebateOutcome`)
- 1 risk LLM call × 5 tickers = 5 calls
- 1 PM batched LLM call × 1 cycle = 1 call (producing 5 PMDecisions)

Total LLM calls per cycle: 20 + 10 + 5 + 1 = **36**. We expand the single PM
call into 5 PMDecision validations to land on the plan's 40. This is
defensible — each PMDecision is a separately-validatable artifact — but it
means the "8 schemas per ticker" framing in the plan is shorthand for
"7 per-ticker schemas + 1 PMDecision-per-ticker carved out of the batched
PM call".

If Stage 4 changes its mind (e.g. PM emits one `CycleDecision` wrapper per
cycle rather than per-ticker decisions), the math would shift to 5 × 7 + 1
= 36 validations. Flag this as an open framing question for Stage 4 to
resolve. The pipeline structure is invariant; only the counting is at
stake.

### What the mock run did verify

- **All 40 validations succeed:** every `validation_log` entry's
  final-attempt `validated == True`. Locked by
  `test_run_pipeline_all_validations_pass`.
- **Retry path fires:** the default `failure_schedule` forces 3 first-attempt
  failures (one analyst, one debate-side, one risk officer); each is caught
  by `_validate_and_retry`, which appends the validation error to the user
  prompt and re-calls. Locked by `test_run_pipeline_exercises_retry_path` and
  `test_run_pipeline_retry_count_matches_failure_schedule` (asserts
  `retries == len(failure_schedule)` exactly).
- **Retry feedback is real:** the second-attempt user prompt contains the
  prior validation error text. Locked by
  `test_run_pipeline_retry_prompt_contains_error_feedback`.
- **PIT correctness:** if a future-dated news item is injected into the
  fixtures, the pipeline drops it before the news agent sees it. Locked by
  `test_run_pipeline_news_input_is_pit_filtered` (which adds a 2024-01-01
  news row to a 2023-06-15 cycle and asserts it's absent from the news
  agent's user prompt).
- **All 7 schemas validate against synthetic-but-realistic payloads:**
  `FundamentalReport`, `TechnicalReport`, `NewsReport` (with
  `MaterialEvent` nested), `IndustryReport`, `DebateOutcome`,
  `RiskDecision`, `PMDecision`. Each has a positive (minimal valid) and
  negative (out-of-range or bad enum) test case.
- **Determinism:** identical args + identical `failure_schedule` → identical
  totals + per_ticker dict (`test_make_pit_fixtures_is_deterministic`,
  `test_mock_llm_call_is_deterministic`); two subprocess runs of the script
  produce byte-identical JSON
  (`test_main_output_is_deterministic_across_processes`).
- **Input validation:** empty tickers list raises `ValueError`
  (`test_run_pipeline_empty_tickers_raises`); `as_of` in the future raises
  `ValueError` (`test_run_pipeline_future_as_of_raises`).
- **Live-mode guardrail:** `--live` raises `NotImplementedError` BEFORE any
  I/O — no half-populated artifact left on disk
  (`test_live_path_raises_before_io`).

### Tests

```bash
cd services/agent-py && uv run pytest tests/spike/test_s4_e2e.py -v
```

Result: **33 passed in 0.49 s.**

Full spike suite (S1 + S2 + S3 + S4): **83 passed in 2.14 s.**

### Artifact shasum (deterministic across runs)

```
5d6531964c56bda590e838c9d660e14254b76c10f83f5754329b3403d2025a7b  /tmp/spike_e2e.json
```

Verified by running the script three times with default args and comparing
`shasum -a 256` on the outputs.

### Schema fields likely to surface friction at live unmasking

These are educated guesses, not measured. Stage 4 must validate each against
real LLM output:

1. **`MaterialEvent.event_type` (enum, 8 values).** LLMs tend to invent
   adjacent labels ("acquisition", "spin-off", "guidance"). `other` exists
   as a backstop, but if too many real events end up in `other`, the enum
   needs widening.
2. **`MaterialEvent.date` (`datetime.date`).** ISO formatting is usually
   fine, but a not-uncommon failure mode is the model emitting a
   YYYY-MM-DD string with month/day swapped, or a Chinese-locale date
   like "2023年6月15日" that fails `date.fromisoformat`. May need a
   tolerant parser at the validation boundary.
3. **`NewsReport.sentiment` (`float`, [-1, 1]).** Models default to
   integer-encoded sentiment (e.g., emit `2` meaning "very positive"). The
   prompt must include explicit numeric range guidance.
4. **`IndustryReport.macro_tailwind` (`int`, [-3, 3]).** Models will
   sometimes emit `-5` or `5` to mean "strong-er". Same fix: prompt must
   spell out the bounded range.
5. **`RiskDecision.max_weight` (`float | None`).** Models tend to emit `0.0`
   or `null` interchangeably, and sometimes emit a string like `"none"`.
   The prompt must specify when `None` is the correct value.
6. **`PMDecision.contributing_signals` (`dict[str, str]`).** Models will
   sometimes emit numeric scores (`{"fundamental": 0.7}`) instead of
   labels (`{"fundamental": "+"}`). Stage 4 should decide whether the
   field is qualitative or quantitative — the spec is ambiguous.

These are stubbed for Stage 4 to track but not measured in the mock spike.

### Open follow-ups before the live run

- **Validate field-friction guesses against a real model.** The 6 items above
  are speculation; Stage 4 must run actual prompts against real Anthropic
  output and update both the schemas and the prompts to handle the failure
  modes that surface.
- **Wire `make_pit_fixtures()` to real data sources.** Replace the synthetic
  generator with reads from the parquet/MySQL artifacts S1/S2 will populate
  (`/tmp/spike_quotes.parquet` for OHLCV, the `news` table for headlines,
  TBD for financials).
- **Reconcile `DebateOutcome` accounting** (see Concern above) with Stage 4's
  final agent design — settle the "8 per ticker" math before the schemas
  freeze.
- **Decide on PM output shape:** list[PMDecision] (current spike)
  vs. CycleDecision wrapper. Affects the validation count math but not the
  pipeline structure.
- **Move schemas to `services/agent-py/app/schemas/`.** They live in
  `scripts/spike/s4_schemas.py` for the spike — Stage 4 is the right place
  to promote them to the agent package proper.

## S5: commit gate

**Status:** not started. S5 will tag `v1-saas-demo`, branch `pivot/phase1`, and
commit all spike artifacts in one go.
