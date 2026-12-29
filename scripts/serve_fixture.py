"""Serve the built page and the API from recorded data, for checking a change offline.

    cd frontend && npm run build && cd ..
    uv run --project backend python scripts/serve_fixture.py [--port 8790] [--drive]

Network requests: none. The forecast is replayed from backend/tests/fixtures/open_meteo.json
(so the dates are the day the fixture was recorded, not today), and with --drive the drive-time
feature is switched on with made-up places and durations instead of OpenRouteService. This is
the real FastAPI app (`create_app`) with its two providers swapped, plus frontend/dist mounted
at /. Never start `uvicorn goodfog.app:app` for a check: that one polls Open-Meteo.

Exits 1 when frontend/dist is missing. Stop it with Ctrl-C or by its pid.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import uvicorn
from fastapi.staticfiles import StaticFiles

from goodfog.app import create_app
from goodfog.config import Settings
from goodfog.poller import Poller
from goodfog.providers.open_meteo import parse_open_meteo
from goodfog.providers.ors import Leg, Place
from goodfog.viewpoints import VIEWPOINTS

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "backend" / "tests" / "fixtures" / "open_meteo.json"


class FixtureForecasts:
    async def fetch(self):
        return parse_open_meteo(json.loads(FIXTURE.read_text()), len(VIEWPOINTS))


class MadeUpRouting:
    """Stands in for OrsProvider. "nowhere" finds no match; anything else is one fixed place."""

    async def geocode(self, text: str) -> Place | None:
        if text.strip().lower() == "nowhere":
            return None
        return Place(label="Fixture Street, San Francisco, CA, USA", lat=37.77, lon=-122.42)

    async def matrix(self, origin, dests) -> list[Leg | None]:
        return [Leg(seconds=1500 + 420 * i, meters=20000 + 4000 * i) for i in range(len(dests))]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--dist", type=Path, default=ROOT / "frontend" / "dist")
    parser.add_argument("--drive", action="store_true", help="switch drive times on, with made-up routing")
    args = parser.parse_args()
    if not (args.dist / "index.html").is_file():
        print(f"{args.dist}/index.html is missing: run `npm run build` in frontend/ first", file=sys.stderr)
        return 1
    # Explicit settings, never Settings.from_env(): a real ORS key in the shell must not be used.
    settings = Settings(poll_minutes=15, open_meteo_models="fixture", app_version="fixture", commit="fixture")
    poller = Poller(FixtureForecasts(), settings.poll_minutes, settings.app_version, settings.commit,
                    features={"drive": args.drive})
    app = create_app(settings, poller=poller, ors=MadeUpRouting() if args.drive else None)
    app.mount("/", StaticFiles(directory=args.dist, html=True), name="page")
    print(f"fixture server: http://127.0.0.1:{args.port}/  drive={'on' if args.drive else 'off'}  no network")
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")
    return 0


if __name__ == "__main__":
    sys.exit(main())
