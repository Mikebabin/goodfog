# Good Fog — project rules for Claude Code

Marin marine-layer inversion checker for photographers. Design spec: `docs/superpowers/specs/2026-09-02-goodfog-design.md` · three-day outlook: `docs/superpowers/specs/2026-09-02-three-day-outlook-design.md`.
New contributor? Read `docs/GETTING-STARTED.md`.

## Layout
- `backend/` — Python 3.12 + FastAPI. `viewpoints.py` (data), `fog.py` (pure math), `windows.py`, `providers/open_meteo.py`, `drive.py` (pure drive helpers + cache), `providers/ors.py`, `snapshot.py`, `poller.py`, `app.py`, `config.py` (settings).
- `frontend/` — Svelte 5 + Vite PWA. Pure helpers in `src/lib/` (tested, node env), components in `src/components/` (smoke-tested with `@testing-library/svelte`; each `*.test.js` opts into jsdom with a `// @vitest-environment jsdom` header and uses the hand-written snapshot fragments in `src/components/fixtures.js`). Navigation is a day strip (Tonight · Tomorrow · Fri · Sat · Plan) plus a Sunrise/Sunset toggle; window grouping lives in `src/lib/days.js`.
- `data/` — generated coastline GeoJSON for the map; regenerate with `uv run --project backend python scripts/build_geo.py`, never hand-edit (a test guards winding and the frame).

## Commands
- Backend tests: `cd backend && uv run pytest`
- Frontend tests: `cd frontend && npm test` · build: `npm run build`
- Run locally: backend `cd backend && uv run uvicorn goodfog.app:app --port 8000`; frontend `cd frontend && npm run dev` (proxies `/api` to 8000)
- Full stack: `docker compose up --build` → http://localhost:8080
- **Verify before saying it works**: follow `.claude/skills/verify-live/SKILL.md`. It runs `scripts/serve_fixture.py` (the real app on the recorded forecast, no network; the two run commands above poll Open-Meteo), `scripts/drive.mjs` (the built page in headless Chrome, exits 1 on a page error or a count that disagrees with the snapshot) and `scripts/live_check.py` (the live site, two GETs, read-only). Extend those scripts instead of writing a throwaway one, and keep the skill's feature map true.
- When Mike corrects the same thing twice, turn it into a failing test, lint rule or CI step rather than another line of prose here.

## Rules
- Work on a branch; open a PR. Never push to `main` — merging `main` auto-deploys to https://goodfog.babins.net.
- CI (`.github/workflows/ci.yml`) runs both suites on every PR, backend with `-W error`; it is PR-only on purpose (a post-merge run gates nothing and doubles Actions minutes). Keep it green before asking for review.
- Follow the testing policy in the global CLAUDE.md. Fog math in `fog.py` stays pure: no I/O, no clock; `now` is passed in.
- The scoring rubric, thresholds, and copy were ported 1:1 from the original single-file app; `tests/test_score.py` holds a parity table computed from that JS. Changing behavior means changing the table deliberately, in the same PR.
- The frontend never computes scores; it renders `/api/snapshot`. Only small pure helpers (bar geometry, time formatting, plan best-window) live in `src/lib/`.
- Window ids are `tonight, d1_am, d1_pm, d2_am, d2_pm, d3_am, d3_pm`; `outlook` (day ≥ 2) is set by the backend and only ever changes labels, never scores. Refresh the Open-Meteo fixture with `uv run --project backend python scripts/fetch_fixture.py`.
- npm: pin exact versions, no `^`/`~`, commit `package-lock.json`, `npm ci --ignore-scripts`. Python: `uv`, exact pins in `pyproject.toml`.
- Secrets only via env vars: `ORS_API_KEY` (optional; drive times hidden without it, never logged or sent to the browser). Non-secret config: `POLL_MINUTES`, `OPEN_METEO_MODELS`. Never commit `.env`.
- Feet, °F, mph everywhere; feet are shown with thousands separators.
- Theme: dark is the base palette on `:root` in `frontend/src/app.css`; light mode overrides the same tokens under `prefers-color-scheme: light` (no manual toggle). Every colour is a token; `src/lib/theme.test.js` rejects raw hex/rgba in component `<style>` blocks and keeps the two palettes' token sets identical. Map dot fills are the one deliberate exception (`scoreColor`, with `textColorFor` for contrast).
- Version lives in both `frontend/package.json` (+ lockfile) and `backend/pyproject.toml`; bump both together in PRs that change what users see (a test enforces they match). The footer and `/api/health` show it with the deployed commit sha, baked from the `SOURCE_COMMIT` build arg as `BUILD_COMMIT`; the Coolify setting this needs and why the name differs are in the infra repo runbook (https://github.com/Mikebabin/infra, `docs/coolify-deploy.md`, "Showing the deployed commit").
