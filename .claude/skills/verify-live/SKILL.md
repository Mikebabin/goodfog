---
name: verify-live
description: Use after any change to Good Fog and after every deploy, before saying it works. Runs the built page in a real browser against recorded data and reads the live site, so the owner does not have to send screenshots.
---

# Verify Good Fog

The owner should never be the one who finds out whether a change works. Run these and report
what they printed. Say plainly which of the three parts you did not run.

## 1. Before merging: tests, then the page, locally

```sh
(cd backend && uv run pytest -q -W error)
(cd frontend && npm ci --ignore-scripts && npm test && npm run build)
uv run --project backend python scripts/serve_fixture.py --drive &   # http://127.0.0.1:8790, note the pid
node scripts/drive.mjs --out <scratch>/shots                         # phone, dark
node scripts/drive.mjs --out <scratch>/shots --size 1280x800 --light
kill <pid>
```

- `serve_fixture.py` is the real app with the forecast replayed from
  `backend/tests/fixtures/open_meteo.json` and made-up routing. **No network.** Never start
  `uvicorn goodfog.app:app` or `docker compose up` for a check: both poll Open-Meteo, and with
  a key set they spend OpenRouteService quota. The fixture's dates are the day it was recorded.
- It serves `frontend/dist`, so rebuild after a frontend change. Without `--drive` the address
  box must be absent; the walk checks that too.
- `drive.mjs` compares the page with `/api/snapshot` (buttons, map dots, tabs, Plan cells,
  verdicts, selection, drive times) and exits 1 on a page error, the error box, a printed
  `undefined`/`NaN`, or a wrong count. Look at the screenshots it saved: a page with no errors
  can still look wrong.
- A new feature gets its own check: write `async (page) => {...}` in a scratch file and pass
  `--steps`. If it is worth repeating, add it to the walk in `drive.mjs`.

## 2. After a merge to main: the deploy

Merging deploys (Coolify, a few minutes). Confirm the new commit is the one serving:

```sh
git fetch origin && python3 scripts/live_check.py --expect-commit "$(git rev-parse origin/main)"
```

If it still shows the old commit after about ten minutes, the deploy failed: say so; the build
log is in Coolify (the `coolify-deploy` skill, for sessions that have it).

## 3. The live site, read-only

```sh
python3 scripts/live_check.py
```

- Two GETs to https://goodfog.babins.net (`/api/health`, `/api/snapshot`), nothing else. Exits
  1 when the forecast is stale, the last poll failed, a viewpoint or window is missing, or a
  score is outside 0-100.
- **Read only.** Never call `/api/geocode` or `POST /api/drive` on the live site: each spends
  the routing quota (`MATRIX_DAILY_LIMIT` a day). Do not point `drive.mjs --steps` at it (it refuses).
- The footer's `v… · sha` is baked into the page at build time; `/api/health` is the same sha.

## What an agent cannot check (the owner's part)

- Whether the forecast is **right**: only the live cameras and Windy, linked on the page, say
  whether there is fog. The checks prove the numbers are served, not that they are true.
- "Use my location" (📍): needs a real device and a permission prompt.
- Installing the PWA, its offline snapshot, and how it looks on a real phone.
- Real drive times: local runs use made-up routing, and the live endpoints are off limits.

## Feature map

How to reach each thing, for the browser driver and for vague reports ("the map is wrong").
The page has no element ids; these are classes from `frontend/src/components/`.

| Feature | Where | Handles |
|---|---|---|
| Snapshot | whole page renders it | `GET /api/snapshot` (503 `warming_up` before the first poll); `build_snapshot` in `snapshot.py` |
| Map | top, `Map.svelte` | `svg g.dot` (one per viewpoint, score inside), `circle.ring` + `text.name` = selected, `path.land` |
| Viewpoint picker | `LocationPicker.svelte` | `.loc-btn`, `.loc-btn.active`, `.loc-name`; saved as `goodfog.viewpoint` in localStorage |
| Day strip | `Tabs.svelte` | `.tabs .tab` (Tonight, Tomorrow, two weekdays, Plan), `.tab.active`; grouping in `src/lib/days.js` |
| Sunrise/Sunset toggle | `HalfToggle.svelte`, absent on Tonight | `.half button` |
| Verdict | `VerdictBanner.svelte` | `.verdict-banner`, `.verdict-label`, `.verdict-score`; maths in `fog.py` `score` |
| Above/in the fog | `ElevationBanner.svelte`, `ElevationBar.svelte` | `.elevation-banner`, `.elev-title`; `elevation_verdict` |
| Timing | `TimingCard.svelte` | `.timing-row` (sun event, Arrive by, Drive, Leave by, Gate); `windows.py` |
| Conditions and factors | `ConditionsCard.svelte` | `.wx-value`, `.factor` |
| Plan | Plan tab, `PlanView.svelte` | `button.cell` (one per window), `.cell.best`, `.cell.outlook`; `src/lib/plan.js` |
| Outlook label | day 2 and 3 windows | `p.outlook`, `.tag`; `outlook` flag set in `windows.py` |
| Drive times | `OriginPicker.svelte`, only when `features.drive` | `.origin input`, `.origin .err`, `.resolved`, `.clear`, `.loc-drive`; `GET /api/geocode?q=`, `POST /api/drive` (**call OpenRouteService**) |
| Verify links and cameras | `VerifyLinks.svelte` | `a.resource-link` |
| Version and freshness | footer `Footer.svelte` | `footer .build`; `GET /api/health` (`commit`, `stale`, `last_error`, `drive`) |
| Light/dark | follows the system | tokens in `frontend/src/app.css`; `drive.mjs --light` |

Keep this table true: a change that adds, moves or renames something here updates the row in
the same commit.
