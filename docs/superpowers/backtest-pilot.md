# Backtest Pilot — 2022 Q1, 食品饮料 sector

Status: **Pending live run**. Code shipped in Stage 7; actual run requires
live ANTHROPIC_API_KEY + populated DuckDB.

## Plan

- Window: 2022-01-01 → 2022-03-31
- Frequency: monthly (3 cycles)
- Universe filter: sector = 食品饮料 (apply via custom universe selector or post-filter)
- Expected calls: 3 cycles × ~20 candidates × ~9 LLM calls ≈ 540 calls
- Expected cost: ~¥3-4 (per Spike S3 sizing; actual TBD)

## Run command

```bash
cd /Users/justin/project/school/quantAgent/services/agent-py
uv run python -m app.backtest --start 2022-01-01 --end 2022-03-31 --freq monthly
```

## Pre-flight checklist

- [ ] `ANTHROPIC_API_KEY` set in `.env` at repo root
- [ ] DuckDB populated: `universe`, `daily_quotes` (2021-01-01 onward), `financials`, `news` for 食品饮料 symbols
- [ ] Benchmark `000300.SH` quotes loaded for the same window
- [ ] Spike S3 cost finding (¥3.46/ticker vs ¥0.12 plan target) acknowledged — the pilot may exceed the ¥3-4 estimate; bring `LLM_BUDGET_CNY` higher if needed

## Pending: results section

Sections to fill in after the run:
- Decisions per cycle (count, top picks)
- Realized 30d/90d returns (after backfill)
- Buy-and-hold benchmark comparison
- Cost actual vs estimate
