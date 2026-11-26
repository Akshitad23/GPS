# Confidence-Aware HMM-Based Map Matching Under Bursty GPS Errors

Person 1 implementation: synthetic directed roads, reproducible journeys, independent/burst GPS errors and gaps, nearest-segment baseline, HMM-style candidate-lattice inference, and road-level confidence.

## Run

Python 3.12 was used for development. From this directory:

```powershell
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
python -m gpsmatch demo --output results/demo
python -m gpsmatch benchmark --seeds 30 --output results/benchmark_with_slack
```

The `gpsmatch demo` command writes a static comparison figure and CSV/JSON outputs.

## Android navigation pilot

The standalone Android app uses Valhalla and Nominatim for Bengaluru driving routes and destination search. Its on-device matcher supplies the road estimate for live guidance. See the [Android setup and recording instructions](android-nav/README.md) and the [field-test checklist](docs/NAVIGATION_TODO.md).

## Bellandur navigation demo

Run `python -m gpsmatch.demo_server` and open [the Bellandur replay](http://127.0.0.1:8765/junction). The page serves bundled replay data and needs no map API key or internet connection.

1. Choose **Stay on the main road** and play or scrub to 18 seconds to see the GPS drift toward the frontage road while the route stays on the ORR.
2. Choose **Take the service-road exit** and scrub to 29 seconds to see the route update from the confirmed frontage-road segment.

The two traces use mapped geometry near RMZ Ecospace. The Android matcher processed the simulated GPS fixes, and Valhalla returned the replacement route. The comparison uses the nearest mapped road as a baseline. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the ODbL.

## GPS and Google Maps companion

Run `python -m gpsmatch.demo_server` and open [the GPS companion](http://localhost:8765/companion). Select the Hosur Road or Service Road destination preset, then choose **Open in Google Maps** to see which route Google calculates. The presets set the endpoints. Google chooses the route between them. This works without an API key.

Select **Start GPS** to check the device's current road near the Kudlu Gate fork. **Use GPS as origin** copies a recent, precise device reading into the route form. The HMM uses the bundled road graph and shows a road after two consecutive estimates agree with at least 85% model confidence. It withholds the road estimate for stale or imprecise readings and outside the mapped junction. Keep Google Maps open for turn-by-turn navigation. The companion shows a planned route preview and an experimental road estimate while it is open.

To use GPS on an Android phone with USB debugging or on an Android emulator, start the server on your computer, run `adb reverse tcp:8765 tcp:8765`, and open `http://localhost:8765/companion` in Chrome on the device. Grant precise location when prompted. Browsers require HTTPS or localhost for geolocation. The laptop's plain HTTP LAN address does not qualify.

To preview the route in the companion, enable **Maps JavaScript API** and **Routes API** on a billing-enabled Google Cloud project. Restrict the browser key to those APIs and the site's referrer, such as `http://localhost:8765/*` for local testing. Set `GOOGLE_MAPS_BROWSER_KEY` in the shell before launching the server. The browser uses this key to render Google's route and planned steps. It passes only the entered route endpoints to Google for route planning. The phone readings go to the local matcher. [Google Routes Library setup](https://developers.google.com/maps/documentation/javascript/routes/start)

## Person 2: calibration study and interactive demo

```powershell
python -m unittest discover -s tests -v
python -m gpsmatch.study all --output results/calibration_study_new
python -m gpsmatch.demo_server                                      # open http://127.0.0.1:8765
```

- `gpsmatch/evaluation.py`: matcher-independent metrics (accuracy, unmatched rate, candidate recall, Brier, log loss, ECE, reliability tables, tie-aware risk–coverage, threshold transfer, journey-group bootstrap).
- `gpsmatch/calibration.py`: Platt (2-parameter) and isotonic calibration maps.
- `gpsmatch/study.py`: frozen development/calibration/test seed blocks, independent-only vs mixture calibration fits, test evaluation, slack sensitivity, figures and `results.md`.
- `gpsmatch/demo_server.py`: local offline demo calling the same `run_pipeline`.

Results and discussion: [docs/PERSON2_RESULTS.md](docs/PERSON2_RESULTS.md).

## API

```python
from gpsmatch import Config, run_pipeline
result = run_pipeline(Config(noise_kind="burst"), seed=42)
print(result["metrics"])
```

Read [the implementation notes](docs/PART1_IMPLEMENTATION.md), [Person 2 handoff](docs/PERSON2_HANDOFF.md), and [learning guide](docs/GPS_PROJECT_GUIDE.md).

See [the current project status](docs/PROJECT_STATUS.md) for the verified implementation, saved results and remaining work.

## Scope and limitations

This is a small synthetic research baseline, not a production navigation system or an exact reproduction of Newson–Krumm. Roads are straight segments. Candidate transitions are observation-derived distance scores, row-normalised over legal destinations. Posteriors are relative to this approximate candidate lattice and are not guaranteed calibrated.

Directed connectivity is used for routing, while hidden states and confidence use physical segment positions without heading continuity. selected_directed_edge records canonical geometry orientation, not inferred heading. Speed screening includes an explicit projection-uncertainty allowance of projection_slack_sigma × sqrt(2) × assumed_sigma (default multiplier 3). If no full path exists, the trajectory is explicitly unmatched; it is not silently repaired. Both end-to-end and matched-only metrics are reported. Calibrated confidence, risk–coverage analysis, a larger experiment suite and interactive demo are Person 2 work.

Research foundation: [Newson and Krumm (2009)](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/12/map-matching-ACM-GIS-camera-ready.pdf).

## Development validation

29 unit tests pass, verified on 5 November 2026. The baseline development benchmark contains 120 trajectories over independent noise, burst noise, RMSE-matched independent noise and gaps. See results/benchmark_with_slack/aggregate.json. The earlier results/benchmark folder records strict-screening development failures; it is not the current default run. These runs informed debugging and are not a held-out research evaluation.

## Optional improved models

The baseline remains the default for reproducibility. Select `--model motion`, `--model robust` or `--model bias`. Robust includes the GPS-only motion model plus Student-t emissions; bias includes motion plus persistent offset hypotheses and Gaussian emissions. Bias is experimental and may reduce accuracy on ambiguous parallel roads. See [IMPROVEMENTS.md](docs/IMPROVEMENTS.md).

```powershell
python -m gpsmatch demo --model robust --output results/robust_demo_new
python -m gpsmatch.compare --split evaluation --first-seed 20000 --seeds 12 --output results/comparison_new
```

Comparison runs require a fresh output directory and save a pre-run manifest. Existing model comparisons: `results/improvements_development_v2` (seeds 1000–1005) and `results/improvements_evaluation` (seeds 10000–10011). The failed `results/improvements_development` run has a metric dtype bug and no complete aggregate; use v2. Changed road spacing is tested, but the same six synthetic route families remain. No real GPS validation is claimed.
