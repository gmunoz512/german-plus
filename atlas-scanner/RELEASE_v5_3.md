# Atlas 360 v5.3 — condition measurement prototype

## Measurement engine
- On completion or reopening an Atlas ZIP, independently decode originals and measure at up to 1920 px on the long axis. Do not treat low-resolution live outline coordinates as verified physical boundaries.
- Estimate a physically distinct outer line and a separate light-border/dark-printed-field inner line on each side, with robust spatial support. Perspective-normalize and compute opposing printed-margin percentages. Require three or more images and <=5 percentage-point disagreement in each axis; otherwise abstain. The method currently applies to eligible border designs, not full-art fronts or arbitrary printing.
- Report localized physical edge support, repeatable edge-fit deviations, and bright corner outlier candidates; neither is verified damage. Report visibility in nine interior regions per side; do not infer scratch/dent absence. Candidate-only source geometry is explicitly advisory.
- The grade result is now a condition-measurement report. The overall numerical card grade remains null because front-design reference and calibrated condition scoring are not implemented. No Black Label promise or condition score from photo quality.
- The original continuous scanning layout and automatic front/back evaluation remain intact.

## Local ZIP reopening
- Existing photo picker now accepts original Atlas stored-format scan ZIPs. Limit size and files, validate names and slots, verify original SHA-256s, preserve original image bytes and provenance, treat the saved outline as an advisory seed. Reset both consent toggles and do not reuse imported manual/automated grades. No network transmission. Unsupported ZIP compression is rejected.
- Tests: dual borders with known asymmetric margins, geometry validation, repeatability and borderless abstention; ZIP parser integrity, path/slot checks, truncation and consent isolation; all previous guide, sweep and evaluation tests; simulated full two-sided scan and ZIP reimport/re-export. One supplied real scan evaluated locally, with no images, personally identifying metadata or scan values committed. No physical iPhone verification or population-level accuracy validation yet.
