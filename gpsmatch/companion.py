"""Bounded device-location matching for the Kudlu Gate companion."""

from functools import lru_cache
import json
import math

import numpy as np

from .junction import (
    EXTRACT, MATCH_CONFIG, MIN_CONFIDENCE, PROMPT_FAR, ROAD_NAMES, WINDOW,
    estimate_latest, load_junction, project_to_local,
)

MAX_ACCURACY_METRES = 15
MAX_GAP_SECONDS = 5
MAX_FIXES = WINDOW + 1
FORK_RADIUS_METRES = PROMPT_FAR + MATCH_CONFIG.candidate_radius


@lru_cache(maxsize=1)
def _junction():
    data = json.loads(EXTRACT.read_text(encoding="utf8"))
    _, roads, groups, fork, paths = load_junction()
    return data["nodes"], roads, groups, fork, paths


def companion_config(browser_key):
    nodes, _, _, fork, paths = _junction()
    return {
        "browser_key": browser_key,
        "junction": nodes[fork],
        "origin": nodes[paths["stay"][0].u],
        "destinations": {"stay": nodes[paths["stay"][-1].v], "exit": nodes[paths["exit"][2].v]},
        "max_fixes": MAX_FIXES,
    }


def match_fixes(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("fixes"), list):
        raise ValueError("Expected a list of location fixes")
    fixes = payload["fixes"]
    if not 1 <= len(fixes) <= MAX_FIXES:
        raise ValueError(f"Send between 1 and {MAX_FIXES} location fixes")
    limits = (("timestamp", 0, 9_007_199_254_740_991), ("latitude", -90, 90),
              ("longitude", -180, 180), ("accuracy", 0, 1_000_000))
    rows = []
    for fix in fixes:
        if not isinstance(fix, dict):
            raise ValueError("Invalid location fix")
        row = []
        for key, low, high in limits:
            value = fix.get(key)
            if type(value) not in (int, float) or not low <= value <= high:
                raise ValueError(f"Invalid fix {key}")
            row.append(value)
        rows.append(row)
    raw_times, latitudes, longitudes, accuracies = np.asarray(rows).T
    times = (raw_times - raw_times[0]) / 1000
    gaps = np.diff(times)
    if (gaps <= 0).any():
        raise ValueError("Location timestamps must increase")

    nodes, roads, groups, fork, _ = _junction()
    points = project_to_local(np.column_stack((latitudes, longitudes)), nodes[fork])
    accuracy = float(accuracies[-1])
    if accuracy > MAX_ACCURACY_METRES:
        return {"status": "poor_accuracy", "accuracy": accuracy}
    if math.hypot(*points[-1]) > FORK_RADIUS_METRES:
        return {"status": "outside_junction", "accuracy": accuracy}

    # A bad fix or a gap starts a new sequence. Never count it toward stability.
    breaks = np.flatnonzero((accuracies[:-1] > MAX_ACCURACY_METRES) | (gaps > MAX_GAP_SECONDS))
    start = int(breaks[-1]) + 1 if breaks.size else 0
    if len(times) - start < 3:
        return {"status": "collecting", "accuracy": accuracy}

    end = len(times)
    latest_start = max(start, end - WINDOW)
    latest = estimate_latest(roads, groups, times[latest_start:], points[latest_start:])
    confidence = latest["confidence"]
    response = {"status": "uncertain", "accuracy": accuracy, "confidence": confidence}
    if confidence is not None and confidence >= MIN_CONFIDENCE:
        previous_start = max(start, end - 1 - WINDOW)
        previous = estimate_latest(roads, groups, times[previous_start:-1], points[previous_start:-1])
        if previous["road"] == latest["road"] and previous["confidence"] >= MIN_CONFIDENCE:
            response.update(status="estimated", road=ROAD_NAMES[latest["road"]])
    return response
