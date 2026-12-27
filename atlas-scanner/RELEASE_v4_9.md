# Atlas 360 v4.9 — capture and guidance reliability

Scope: atlas-scanner only. Homepage, front/back five-view sequence, capture transaction lock, manual review, local privacy, and ZIP format retained. No grading estimates. No copying of competitor interface or code.

## Changes

- Advisory boundary acquisition now runs on all ten live views in the existing background worker, not only straight-on. The broad four-edge line search is retained, with a contrasting foreground component fallback for smaller / off-center cards on a flat backdrop.
- Fit four separate current-frame edges around the preceding proposal; show a draft only if fresh independent pixel evidence supports it. Reject invalid geometry, near-uniform contents and stale worker results. Reacquire after movement or loss. Generic geometry can still confuse a physical border with a holder or printed edge.
- One card-relative instruction for position, rotation, coverage, focus, glare or stability. Accepted straight-on reference corners can bias advisory tilt cues on the same side only; relative perspective measures are uncalibrated, not physical degrees. Straight-on and strict auto gates stay absolute.
- Frozen-photo draft starts from independent boundary acquisition, with local full-resolution edge fitting where supported. These points are suggestions requiring explicit confirmation. If fit fails the coarse suggestion/manual editor remains; imports over 18 megapixels skip full-resolution refinement to limit memory use.
- Auto-capture remains experimental and opt-in. On real frames, both independent detectors must agree along with existing print-content, holder, pose, blur, glare and stability checks. Continuous hold extended to about 750 ms; reset on a missed check or excessive frame interval. Capture snapshot is independently rechecked before saving. The synthetic demo keeps its existing detector. Real-image auto/crop can abstain more often by design.
- Original untouched imports / camera JPEG and user-confirmed derivative remain separate. Export adds a nullable independent boundary agreement observation.

## Test results

- Node regression suite: original broad-edge fixture, synthetic empty and blank cases, 5 new small/off-center/tilted card fixtures; all 5 acquisition and small-motion local fitting checks (mean corner error under 5 px on these generated 320-wide fixtures); five corresponding removal checks; direction cues for every requested position; blank-content guard.
- Offline first user screen recording: 10 of 10 selected visible dark-foil card frames still returned advisory proposals; local refit succeeded on 7 of 10. Visually closer than legacy primary corners; not calibrated or independently annotated ground truth. Some proposals still require adjustment.
- Two selected no-card frames from second user recording did not return a proposal. Successful scans in that recording have the competing app's drawn box/crosshairs and were not treated as raw camera benchmark inputs.
- DOM/canvas integration smoke test with simulated worker and clean crops of the provided recordings: advisory acquire, same-frame frozen photo, manual corner confirmation, saved front straight-on, left-tilt direction prompt, auto opt-in abstention with draft only, clear on card loss, ZIP manifest and manual derivative provenance. The local native browser executable was not available, so this is not a Safari/Chromium device end-to-end test. A real iPhone scan and a larger diverse physical-card dataset are still needed.
- User images, video frames and screen recordings are not included in the repository.
