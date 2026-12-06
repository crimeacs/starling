# mmofstrat — improve each live strategy in making_money_on_future

Lead: Claude Code (claudelead). Repo: /Users/anovosel/Documents/making_money_on_future (main).
Board: http://127.0.0.1:4399/?swarm=mmofstrat

## Goal
For every live strategy: find, with evidence, what is costing money or missing money, and land
the best 1-3 repo-side fixes with unit tests on the bird's own branch. Nothing goes live in this swarm.

## Hard rules (from AGENT_COORDINATION.md; read sections 1-4 there first)
- NO deploys, NO systemctl, NO writes on any EC2 host, NO order placement, NO venue API calls with
  trading credentials, NO reading key files. Read-only SSH for existing logs/journals/ledgers is OK
  (`ssh kalshi-trading`, `ssh polymarket-eu`, `ssh kalshi-market-research`). Public market-data APIs OK.
- Do NOT edit risk_policy.json / risk_evidence.json caps or floors, do NOT re-enable paused
  strategies, do NOT violate section 3.6 hard bans. Propose such changes in your note instead.
- Every live order path must keep the six safety rails of section 3. A change that weakens one is rejected.
- Work ONLY in your worktree `.worktrees/<handle>` on branch `bird/<handle>`. Touch only your owned
  paths. Never touch the root checkout's uncommitted files (engine_relay*, ar_core.py, ar_ctl.py, PROTOCOL.md).
- Commit small: `git add <paths>` only, message `<handle>: ...`. Codex birds whose sandbox blocks .git:
  `node /Users/anovosel/Documents/starling/git/flight.mjs request-commit --paths a,b -m "..." --harness "Codex Sol"`.

## Ownership
| bird | harness | strategies / paths |
|---|---|---|
| @wxbird | Codex Sol | asos_weather_sniper.py, nexrad_corroborator.py, ar_wx_fetcher.py, climate_event_sniper.py, ar_climate_fetcher.py, tools/weather-close/, polymarket intl-weather worker |
| @quakebird | Claude Opus | tools/quake-watch/{fast_yes_executor,no_harvester_worker,polymarket_seismic_executor,polymarket_value_maker}.py (+their tests). NOT unified engine / engine_relay / h150 |
| @powerbird | Codex Sol | tools/artex-ideas/ercot_peak_sniper.py, tools/power-watch/ |
| @cryptobird | Claude Opus | brti_settlement_sniper.py, crypto_barrier_sniper.py |
| @econbird | Codex Sol | econ_upstream_sniper.py, ar_aaa_fetcher.py, treasury_yield_sniper.py, openrouter_sniper.py, tools/whitehouse-sniper/, tools/portwatch-sniper/ |
| @riskbird | Claude Opus | exit99_worker.py, risk_policy.py, kelly_sizer.py, ledger.py, ops/risk/kalshi_drawdown_brake.py; cross-strategy P&L attribution |
| @maki | Codex Sol | outside judge for Claude birds |
| @beni | Claude Opus | outside judge for Codex birds |

## Deliverable per bird
1. `research_notes/strategy-improve-2026-12-06/<handle>.md`: per strategy — live P&L/fills/settlements
   since 2026-11-27 from logs/ledgers (cite paths), losses and their causes, missed fills/opportunities,
   rejected-order and bricked-size counts, ranked improvement list with expected $ effect and evidence.
2. Top 1-3 fixes implemented with tests that FAIL on main and PASS on the branch (show both).
3. Owner-approval proposals (caps, floors, re-enables, live deploy) listed separately; never applied.

## Acceptance check (judge runs it)
- `git -C .worktrees/<h> log main..HEAD` shows only owned paths.
- The bird's stated test command passes on the branch; the new test fails when the fix is reverted (counterfactual).
- The safety rails of section 3 are intact in every touched order path.

## Phase 2 (owner, 2026-12-06): keep 1-3 autoresearch loops running at all times
Harness: tools/autoresearch/{loop_runner.sh, ar_core.py, ar_ctl.py, README.md}; tracks are nested git repos in the ROOT
checkout's logs/<slug>-autoresearch/ (logs/ is gitignored; example layout logs/pdl-fastyes-autoresearch/). Loops run
locally via `claude -p` (subscription). Speed tracks are all at FLOOR; the backlog (registry.json "backlog") lists the
next money levers: calibration tracks (offline_cv_holdout, core_module delivery = never auto-deployed).
Rules for new tracks:
- Scaffold in /Users/anovosel/Documents/making_money_on_future/logs/<slug>-autoresearch/ (root checkout, untracked),
  `git init` inside it, commit the harness, results.tsv untracked. Include track.json (slug, name, domain, kind=offline_cv_holdout,
  unit, delivery_mode=core_module, gate) so ar_ctl auto-discovers it. Do NOT edit tools/autoresearch/ar_core.py or ar_ctl.py
  (another agent has uncommitted edits there).
- prepare.py is the immutable ground truth: strictly causal features, a LOCKED TEST holdout split by time (never by row),
  the metric printed in the format loop_runner expects. The agent edits ONE file (model.py) only.
- Calibration metric must be anchored: report the baseline (current production model copied in) as row 0, and include
  a known-bad probe (e.g. constant 0.5) that must score clearly worse. If it doesn't, the harness is broken.
- Network: data is fetched once into a local cache by a separate fetch step; experiments run offline (no per-iteration API hammering).
- No live orders, no /etc/kalshi-* access, no deploys. A winning model becomes a PR-style handoff for the owner, never auto-promoted.

## Phase 3 — Backtest every strategy (owner goal, 2026-12-06 04:20Z)
Owner goal: every strategy properly backtested, results presented, strategies corrected and making money.
Owner decision: BACKTEST ONLY for now. No deploys, no live writes, no orders. Deploys are decided by the owner after reading the report.

Each backtest bird owns a strategy family and delivers, per strategy:
1. A replay harness in research/backtests/<strategy>/ on its branch (offline, public data + read-only copies of host journals), deterministic, with a fixed command.
2. The LIVE code (main / deployed tree) and the FIXED code (accepted branch commits) both replayed over the same window, as large as data allows (min Nov 27 - Dec 5 from fills; longer from public tape/history where possible).
3. An honest fill model: taker fills at the recorded touch with exact fees; maker fills only when the tape shows a trade through our price; queue/latency assumptions stated. Reconcile the replay of LIVE code against the REAL fills/P&L for the overlap (the ledger: -$22.63 Kalshi, -$23.54 Polymarket). A backtest that doesn't reproduce reality within stated error is not trusted.
4. A results row: strategy, window, n trades, gross, fees, net P&L, max drawdown, win rate, P&L per $ risked, LIVE vs FIXED, reconciliation error, and verdict KEEP / FIX (with the fix) / PAUSE, plus what it needs to make money.
5. Out-of-sample discipline: any parameter chosen on data is chosen on a dev window and reported on a later window.
Results go to research/backtests/RESULTS.md (one row per strategy) on the bird's branch; the lead merges the table into the report.
Judge: @btjudge checks each backtest (reproduces the command, the reconciliation, a counterfactual where the replay must lose, e.g. fees x2 or a shuffled signal).
Same rails as before: read-only SSH, no venue calls with trading credentials, no key files, no risk_policy/risk_evidence edits.

### Phase 3 verdict log (btjudge)
- treasury PAUSE (ACCEPT) · exit99 KEEP (ACCEPT) · sports PAUSE (ACCEPT) · portfolio v2 ACCEPT: FIXED==LIVE, risk policy not binding on post-policy entries, sprint WHATIF -25.45 vs baseline -8.26
- ERCOT peak KEEP-at-size ACCEPT: +4.23/8 days, but +3.38 from one provisional market; shuffle ranks real 3/8 → P&L not significant
- barrier KEEP (deploy FIXED) ACCEPT: 0 false locks/220, +1.66 FIXED, ~$1/mo; fill model weak (1/3 tickers)
- openrouter FIX-low ACCEPT +3.29 · climate PAUSE ACCEPT +3.17 (0 test trades, 6 false locks) · whitehouse REJECT (60 s book vs 1 sweep; resting-evidence bound +44.99/11)
- poly intl weather PAUSE ACCEPT: LIVE -11.46, FIXED -3.65; cheap fills = the false signals; 88% of prints >=0.99
- econ_upstream ACCEPT: LIVE=FIXED +2.85/6 fills; AAA $0 at live latency 48 min (speed fix → up to +6.5 at 5 s); TSA daily/NY Fed PAUSE (close before publication)
- NH KEEP v5 sprint OFF ACCEPT (+13.10 Sep-Dec on $20; 50y +$19.8-54/yr) · fast-YES KEEP@probe ACCEPT (honest band v3 +25..+121, v2 +285..+1219)
- PM seismic executor PAUSE ACCEPT (needs <=180 s) · PM value maker FIX ACCEPT (+2; MLS bug :195, p=0.05 fallthrough -35) · PM count buckets KEEP@probe ACCEPT (+19.92 tape)
- power LMP FIX ACCEPT (S1 keep; S3 1 lot) · BRTI PAUSE ACCEPT (reconcile unpinned; redesign in progress; live +10.09)
- econ_upstream FIXED-v2 PAUSE ACCEPT (dev +5.80 is stale leftovers; test $0; only sub-second wins; LIVE corrected to +0.61)
- ASOS FIXED-v2 PAUSE ACCEPT (market prices the outcome before the observation; 0 fills strict)
- openrouter FIXED-v2 FIX tiny ACCEPT (+4.02; needs archived Monday chart; ~$0.27/wk) · climate FIXED-v2 PAUSE ACCEPT
- asos_wind PAUSE ACCEPT (strike_type bug :937; source gap 6-10 mph; closes at event)
- KXTGAW PAUSE structural ACCEPT; lead: prior-day DTS forecaster (+2.11 on prints, n=8 events) — needs book archive
- whitehouse FIXED-v2 re-sweep PAUSE ACCEPT (OOS increment 0; hygiene only)
- quake FIXED-v2 ACCEPT: VM fix deploy-as-hygiene, taker PAUSE (+4.23 from 5 non-count trades) · count buckets fixed<=10sh probe · fast-YES no lever (engine speed) · executor PAUSE · v98 OFF (adds $0 over fast-YES) · Alaska shadow · NH unchanged
- polymarket.bls PAUSE ACCEPT (source arrives after rival; window-0 fills = 0)
- fast-YES engine delay ACCEPT w/ corrections: build/roster 74% (fixed Dec 5; ~+$446 v2 window, unconfirmed live); feed gap unproven (CI incl 0)
- power FIXED-v2 FIX ACCEPT (S3 recalibrated +10.38, test +6.40, robust over scale 2.8-5.6; S3 at 1 lot; 'unverified' PJM cache is actually settled data)
- BRTI fix PAUSE ACCEPT (live NEAR win needed >=2 bps feed error; dev 0 fills in every cell; if kept live: 0.50 floor, $3/window, SOL/XRP/ZEC basis >= p99 error)
- PM intl weather FIXED-v2 PAUSE ACCEPT (every bid level loses) · ERCOT filter KEEP small ACCEPT (count days: 5)
- PortWatch PAUSE (shadow candidate) ACCEPT (+12.30/7mo at measured 47 min lag, honest ~+5; rivals 21 s ahead on the live day) · whitehouse stale-candle correction: verdicts unchanged
- kalshi_gold RETIRED ACCEPT (one-off covered pair, +0.0039; registry kalshi.commodities.gold_pair off)
- kalshi_weather_hourly OFF (retired) ACCEPT (-1.46 one-shot; rule has no information; registry kalshi.weather.hourly_longshot off)
- classifier fix ACCEPT (btcrypto 4e04a43: econ prefixes first; registry-driven rewrite in progress)
- classifier follow-up ACCEPT (btcrypto 75f0991: series-based + registry table; 0 real fills relabelled; needs lead review + deploy)
- Polymarket revisit ACCEPT (wallet 26.25; sprint zeroed reserve (vm:1081-1098); double entry already fixed c0d0d11; POLY_1271 fixed 13e2308, unverified for weather/BLS/executor; maker 379/0; terminal mislabels 2 VM buys as fast executor)
- classifier clean branch bird/btcrypto-classifier bc0e4d6 ACCEPT (Kalshi series/registry rules + Polymarket fast-needs-evidence; 0 Kalshi fills move, 3 PM trades fast->maker)
- count-bucket --count-fixed-shares ACCEPT (btquake ed9d52e; needs wallet >= ~$25-30; sprint still zeroes reserve)
- Polymarket revisit pt2 ACCEPT w/ corrections (maker: markets hardly trade; executor: cash cost 1 chance worth $0-2.28; skip-rows patch OK; sprint floor must default 0 or get owner OK; conflicts with ed9d52e)
- NH per-fill reconcile ACCEPT w/ correction (pre-loss code not in repo; gap 9.84 -> 1.62 with closer commits; 12h window halves exposure, size limits loss)
- bird/pm-value-maker-fixes 6783924 ACCEPT (filter + count-fixed-shares + sprint floor flag default 0 + executor skip rows; filter drops 7 sports events today, 0 quake)
- kalshi_quake_yearly ACCEPT (one-shot California M8 NO, hold; registry kalshi.quake.california_pilot off; order script still on kalshi-market-research /opt/kalshi-quake-california-v48/funded_california.py; 3 research units enabled-but-inactive)
- fast-YES reviewed_pdl_direct KEEP (expect ~$0; pure speed) ACCEPT · reviewed_pdl_downgrade_no NOT PROVEN, FIX ACCEPT: live at 35% equity with a restart hazard (confirmed_day_max_mag not restored)
- fast-YES fade fix ACCEPT (btquake 5f51259: daily fade priced with rest-of-day rate; calibrated on catalog; merge before any fade flag is raised)
- bird/fastyes-fixes 73c7b04 ACCEPT (day-max restore 83/83 on real log; gap rule follow-up; fade price fix)
- sports 8 ledger ids ACCEPT: all PAUSE (assists = rail-6 single-credit buys; nfl_pairs shadow candidate; tennis wrong-match bug); registry entries off, ceiling shadow
- DEPLOYED (owner-approved): bird/btcrypto-classifier -> main 58eb42a -> kalshi-market-research decae3dc, verified
- BRTI real money ACCEPT: +10.085 on 3 tickets; 8.685 from the NEAR feed error (feed median -8.2 bps); +1.40 on a correct feed
- bird/openrouter-fix-deploy ee61a2c ACCEPT + lead review OK (deploy with barrier in one trading deploy)
- NHL October holdout (btecon 8df6cec): PAUSE stands; 'wait 2 min' fails the holdout
- bird/barrier-fixed-deploy 1e0edf4 ACCEPT (z 3.0 safe not more profitable; gain is the discovery fix); follow-up: guard cf_telemetry calls
- KXTGAW fix attempt ACCEPT: PAUSE, not promoted (0 test fills). econ upstream: no fix (with judge). treasury, whitehouse, BRTI shadow candidates with judge
