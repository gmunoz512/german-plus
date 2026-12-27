# Atlas 360 v5.0 — continuous sweep

User-facing default is a continuous front sweep, explicit flip, and back sweep, rather than ten manual shots. Independent Atlas design: segment coverage dial and card-edge rails, with one contextual instruction. No copied Face ID interface; browser RGB camera only, not Apple TrueDepth or a 3D scanner.

- Collects up to one sharp, frame-rechecked candidate from each broad relative-pose sector (center, four directions) on each side while the phone moves. No shutter or per-photo dialog during continuous scan. Sector order after center is flexible. Short continuity check, no stale frames credited after loss. Finish a side with missing sectors only after acknowledging partial coverage; flipping explicitly starts the back. Candidate samples are stored locally and are not professionally validated.
- Same-side baseline comes from the first centered sample; uncalibrated edge foreshortening is an advisory direction cue, not a physical angle/depth measurement. No fallback progress by elapsed time, no false completion of missing sectors. Full directional coverage is not full condition validation.
- Manual photo/upload, corner verification and strict experimental opt-in capture remain available as fallback. Current capture transaction lock and local storage/export constraints kept. Sweep candidate metadata explicitly labels acquisition, unverified geometry, angle not manually confirmed, and no rectified derivative; if replaced by manually confirmed photo the old manual path applies.
- Review shows side-specific coverage and a Grade review section for user-entered centering, corners, edges, surface, overall 1–10 self-assessment and notes. No automatic grade inference exists yet; never suggest a grade from image coverage or image quality. Grade claim remains null in exports. Separate user assessment is clearly labeled. Automated subgrades require a validated grading pipeline and real reference data/measurements; no false Black Label prediction.
- Manifest schema v0.5 adds capture workflow, directional coverage, acquisition, and labeled user assessment.

Tests:
- Existing 4.9 edge regression suite passes.
- Sweep tests: center-first, four relative direction sectors, short continuous observation, no double-credit, blank/loss/gap/blur/glare/margin rejection, reference baseline.
- DOM/canvas + simulated background-worker integration: clean camera-region recording center sample, loss leaves progress unchanged, explicit front/back flip, partial review and ZIP provenance; user-entered grade separate from null automated claim. Full synthetic demo completed both side sweeps without photo shutter taps. No actual Apple device test; browser executable unavailable locally. Benchmark uses non-calibrated selected preview images, not raw sensor or physical-grade validation.
- Brand assets and other repository projects unchanged. No personal footage included.
