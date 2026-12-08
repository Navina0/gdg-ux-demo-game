# gaze.html — "Kannu Paarvai" (standalone attention experiment)

Standalone page; no existing game file is modified. Files: `gaze.html`, `gaze-page.css`, `gaze-page.js`, `gaze-boy-girl.jpg`.

* Picture: AI-generated cartoon illustration (boy left, girl right) made for this demo — no real people, no third-party licence.
* Camera mode: [WebGazer.js 3.5.3](https://webgazer.cs.brown.edu/) (GPL-3.0) is **not vendored**; it is loaded from jsDelivr (with an SRI hash) only after "Enable camera" is tapped.
  Its MediaPipe face-mesh files are loaded from jsDelivr too (`faceMeshSolutionPath`), because WebGazer's default `./mediapipe/face_mesh` does not exist on GitHub Pages.
* Needs HTTPS (or http://localhost) for the camera. Tap mode works anywhere.
* GA4 (same G-5H41CS4QKG, via the unchanged analytics.js `track()`): `attention_consent`, `attention_calibrated`, `attention_session_start`,
  `attention_batch` (25 points: `xs`/`ys` = comma lists of 0–100 ints = 0.01 resolution, `source`=gaze|tap), `attention_summary`, `attention_fallback`.
  No video, no name, no free text is sent. Optional Firestore storage would need a new rule (the deployed rules only allow `scores`), e.g.
  `match /attention_sessions/{id} { allow create: if request.resource.data.keys().hasOnly([...]) && ...; allow read: if true; allow update, delete: if false; }`
* Local test: `python3 -m http.server 8141` in this folder, open `http://localhost:8141/gaze.html`; automated: `python3 tests/gaze_page_test.py` (Playwright + fake camera).
