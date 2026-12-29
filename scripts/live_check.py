"""Read-only summary of the live site: what is deployed and whether the forecast is fresh.

    python3 scripts/live_check.py [--expect-commit SHA] [https://goodfog.babins.net]

Network requests: two GETs to our own site (/api/health, /api/snapshot). None to Open-Meteo
or OpenRouteService, and it never calls /api/geocode or /api/drive (those spend the routing
quota). Needs only the standard library and curl.

Exits 1 when the site does not answer, the forecast is stale or the last poll failed, the
snapshot is missing a viewpoint or a window, a score is outside 0-100, the build has no commit
sha, or --expect-commit names a commit other than the deployed one (use it after a merge:
`--expect-commit "$(git rev-parse origin/main)"`).
"""

import argparse
import json
import subprocess
import sys

WINDOW_IDS = ["tonight", "d1_am", "d1_pm", "d2_am", "d2_pm", "d3_am", "d3_pm"]  # CLAUDE.md
VIEWPOINTS = 8  # backend/goodfog/viewpoints.py


def get(base: str, path: str):
    done = subprocess.run(
        ["curl", "-s", "--max-time", "30", "-w", "\n%{http_code}", base + path],
        capture_output=True, text=True, check=False,
    )
    body, _, status = done.stdout.rpartition("\n")
    if status != "200":
        sys.exit(f"{base}{path}: HTTP {status if status != '000' else 'no answer'}"
                 + (" (still warming up)" if status == "503" else ""))
    try:
        return json.loads(body)
    except ValueError:
        sys.exit(f"{base}{path}: answered 200 but not JSON")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("base", nargs="?", default="https://goodfog.babins.net")
    parser.add_argument("--expect-commit", help="fail unless the deployed commit is this sha (any length >= 7)")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    problems = []

    health = get(base, "/api/health")
    snap = get(base, "/api/snapshot")
    print(f"health: {health}")
    if health.get("status") != "ok":
        problems.append(f"health status is {health.get('status')!r}")
    if health.get("stale"):
        problems.append(f"the forecast is stale (generated {health.get('generated_at')})")
    if health.get("last_error"):
        problems.append(f"the last poll failed: {health['last_error']}")
    commit = health.get("commit") or ""
    if commit in ("", "dev"):
        problems.append("the build carries no commit sha (SOURCE_COMMIT build arg missing)")
    if args.expect_commit and not args.expect_commit.startswith(commit or "?"):
        problems.append(f"deployed commit is {commit}, expected {args.expect_commit[:7]}")
    if snap.get("app_version") != health.get("app_version"):
        problems.append(f"snapshot says v{snap.get('app_version')}, health says v{health.get('app_version')}")

    ids = [w.get("id") for w in snap.get("windows", [])]
    print(f"snapshot: v{snap.get('app_version')} {snap.get('commit')}, generated {snap.get('generated_at')}, "
          f"features {snap.get('features')}")
    print("windows: " + ", ".join(f"{w.get('id')}={w.get('title')} {w.get('sun_event')}" for w in snap.get("windows", [])))
    if ids != WINDOW_IDS:
        problems.append(f"window ids are {ids}")
    viewpoints = snap.get("viewpoints", [])
    if len(viewpoints) != VIEWPOINTS:
        problems.append(f"{len(viewpoints)} viewpoints, expected {VIEWPOINTS}")
    for vp in viewpoints:
        scores = []
        for wid in WINDOW_IDS:
            result = (vp.get("results") or {}).get(wid)
            score = result.get("score") if result else None
            scores.append("-" if score is None else str(score))
            if result is None:
                problems.append(f"{vp.get('id')} has no result for {wid}")
            elif not isinstance(score, int) or not 0 <= score <= 100:
                problems.append(f"{vp.get('id')} {wid} score is {score!r}")
        print(f"  {vp.get('id'):<20} {vp.get('elev_ft'):>5} ft  scores {' '.join(f'{s:>3}' for s in scores)}")
    for problem in problems:
        print("PROBLEM:", problem)
    print("live check:", "FAILED" if problems else "ok")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
