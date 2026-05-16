# Data Sync Schedule

Mac launchd schedule for nightly DuckDB incremental sync.

## Install

```bash
bash scripts/launchd/install.sh
```

Verify:

```bash
launchctl list | grep quantagent
```

## What it does

Runs `cmd/data-sync/main.py --mode incremental` Mon-Fri at 18:00 local time
via `uv run` from `services/agent-py/`. Output is written to
`logs/datasync.out.log` and `logs/datasync.err.log` at the repo root
(install.sh creates `logs/` if missing). `RunAtLoad` is false, so the job
fires only on schedule, not at login.

## Uninstall

```bash
launchctl unload ~/Library/LaunchAgents/com.quantagent.datasync.plist \
  && rm ~/Library/LaunchAgents/com.quantagent.datasync.plist
```

## Hardcoded paths note

The plist hardcodes `/Users/justin/project/school/quantAgent` (WorkingDirectory
+ log paths) and `/usr/local/bin/uv` (ProgramArguments[0]). This is a
deliberate single-user assumption for the Phase 1 pivot. If the repo moves or
`uv` lives elsewhere (e.g. `/opt/homebrew/bin/uv` on Apple Silicon Homebrew),
either edit `scripts/launchd/com.quantagent.datasync.plist` before installing
or create a symlink (`sudo ln -s "$(command -v uv)" /usr/local/bin/uv`).
`install.sh` warns when the detected `uv` path differs from the baked-in one.

## Manual one-shot

To trigger a sync manually outside the schedule:

```bash
cd services/agent-py
uv run python ../../cmd/data-sync/main.py --mode <full|incremental|universe|news>
```
