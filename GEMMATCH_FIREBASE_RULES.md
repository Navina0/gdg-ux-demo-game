# Gem Match: Ad Zone edition (gemmatch.html / gemmatch-live.html) — Firebase rule needed

Project: **mango-catch** (Mango Catch project only; no Steam-a project is used).

Checked on 11 Dec 2026 with real anonymous requests against the published rules:

| Collection | Read | Create |
|---|---|---|
| `gemmatch_sessions` | **403 PERMISSION_DENIED** | **403 PERMISSION_DENIED** |

The catch-all `match /{document=**} { allow read, write: if false; }` blocks it, so:
- `gemmatch.html` plays normally, tries one write per round, gets denied, and keeps the round on the device only (GA4 still gets every event).
- `gemmatch-live.html` shows **"Waiting for Firebase rule"** and only this device's own rounds, labelled "This device only · not shared".

## Rule block
Add inside `match /databases/{database}/documents { ... }` in `firestore.rules`, **before** the catch-all.
(If you already added the Snake rule, `snInt`/`snMap` exist — keep only one copy of those two functions.)

```
    function snInt(v, mx) { return v is int && v >= 0 && v <= mx; }
    function snMap(m, ks, mx) {
      return m is map && m.keys().hasOnly(ks) && m.keys().hasAll(ks)
        && (ks.size() < 1 || snInt(m[ks[0]], mx)) && (ks.size() < 2 || snInt(m[ks[1]], mx))
        && (ks.size() < 3 || snInt(m[ks[2]], mx)) && (ks.size() < 4 || snInt(m[ks[3]], mx))
        && (ks.size() < 5 || snInt(m[ks[4]], mx)) && (ks.size() < 6 || snInt(m[ks[5]], mx))
        && (ks.size() < 7 || snInt(m[ks[6]], mx)) && (ks.size() < 8 || snInt(m[ks[7]], mx))
        && (ks.size() < 9 || snInt(m[ks[8]], mx));
    }
    // Gem Match: one aggregated doc per round (counts only; no video, no names)
    match /gemmatch_sessions/{docId} {
      allow read: if true;
      allow create: if request.resource.data.keys().hasOnly(['created_at','layout','input','score','matches','max_combo','round_s','gaze_samples','gaze','taps_grid','taps_zone','side','ad_viewed','ad_method','ad_gaze_ms'])
        && request.resource.data.keys().hasAll(['created_at','layout','input','score','matches','max_combo','round_s','gaze_samples','gaze','taps_grid','taps_zone','side','ad_viewed','ad_method','ad_gaze_ms'])
        && request.resource.data.created_at == request.time
        && request.resource.data.layout in ['A', 'B']
        && request.resource.data.input in ['camera', 'touch']
        && snInt(request.resource.data.score, 20000)
        && snInt(request.resource.data.matches, 500)
        && snInt(request.resource.data.max_combo, 500)
        && snInt(request.resource.data.round_s, 90)
        && snInt(request.resource.data.gaze_samples, 2000)
        && request.resource.data.ad_viewed is bool
        && request.resource.data.ad_method in ['gaze', 'tap', 'none']
        && snInt(request.resource.data.ad_gaze_ms, 90000)
        && snMap(request.resource.data.gaze, ['top','bottom','left','right','center'], 2000)
        && snMap(request.resource.data.taps_zone, ['top','bottom','left','right','center'], 2000)
        && snMap(request.resource.data.taps_grid, ['r0c0','r0c1','r0c2','r1c0','r1c1','r1c2','r2c0','r2c1','r2c2'], 2000)
        && snMap(request.resource.data.side, ['collected_left','collected_right','missed_left','missed_right'], 500);
      allow update, delete: if false;
    }
```

Notes: create-only, `hasOnly` keys, `created_at == request.time` (app sends `serverTimestamp()`), integer bounds, never touches `scores`. Read is public so the dashboard can `onSnapshot` (aggregated counts only). Not run through the emulator (no Java on the build box) — if the console flags a syntax error on Publish, report it.
