# Laser Eyes: Gaze Blaster (laser-eyes.html / laser-eyes-live.html) — Firebase rule needed

Project: **mango-catch** (Mango Catch project only; no Steam-a project is used).

Checked on 11 Dec 2026 with real anonymous requests against the published rules:

| Collection | Read | Create |
|---|---|---|
| `laser_sessions` | **403 PERMISSION_DENIED** | **403 PERMISSION_DENIED** |

Until the rule is published: `laser-eyes.html` plays normally and keeps each round on the device ("Saved on this device only"); `laser-eyes-live.html` shows **"Waiting for Firebase rule"** and only this device's rounds, labelled "This device only · not shared". GA4 gets every event either way.

## Rule block
Add inside `match /databases/{database}/documents { ... }` in `firestore.rules`, **before** the catch-all `match /{document=**}`.
Helper names are prefixed `lz` so they can sit next to the Snake / Gem Match helpers (`snInt`, `snMap`) without clashing.

```
    function lzInt(v, lo, hi) { return v is int && v >= lo && v <= hi; }
    function lzMap(m, ks, lo, hi) {
      return m is map && m.keys().hasOnly(ks) && m.keys().hasAll(ks)
        && (ks.size() < 1 || lzInt(m[ks[0]], lo, hi)) && (ks.size() < 2 || lzInt(m[ks[1]], lo, hi))
        && (ks.size() < 3 || lzInt(m[ks[2]], lo, hi)) && (ks.size() < 4 || lzInt(m[ks[3]], lo, hi))
        && (ks.size() < 5 || lzInt(m[ks[4]], lo, hi)) && (ks.size() < 6 || lzInt(m[ks[5]], lo, hi))
        && (ks.size() < 7 || lzInt(m[ks[6]], lo, hi)) && (ks.size() < 8 || lzInt(m[ks[7]], lo, hi))
        && (ks.size() < 9 || lzInt(m[ks[8]], lo, hi));
    }
    // Laser Eyes: one aggregated doc per round (per-tile counts only; no video, no images, no names)
    match /laser_sessions/{docId} {
      allow read: if true;
      allow create: if request.resource.data.keys().hasOnly(['created_at','layout','input','score','max_combo','round_s','gaze_samples','hits','shots','targets','unseen','first_look_ms','gaze_ms','zero_gaze_pct','triggers','rage_taps','taps_grid'])
        && request.resource.data.keys().hasAll(['created_at','layout','input','score','max_combo','round_s','gaze_samples','hits','shots','targets','unseen','first_look_ms','gaze_ms','zero_gaze_pct','triggers','rage_taps','taps_grid'])
        && request.resource.data.created_at == request.time
        && request.resource.data.layout in ['A', 'B']
        && request.resource.data.input in ['camera', 'touch']
        && lzInt(request.resource.data.score, 0, 100000)
        && lzInt(request.resource.data.max_combo, 0, 1000)
        && lzInt(request.resource.data.round_s, 0, 90)
        && lzInt(request.resource.data.gaze_samples, 0, 5000)
        && lzInt(request.resource.data.rage_taps, 0, 1000)
        && lzMap(request.resource.data.hits, ['sq1','sq2','big'], 0, 1000)
        && lzMap(request.resource.data.targets, ['sq1','sq2','big'], 0, 1000)
        && lzMap(request.resource.data.unseen, ['sq1','sq2','big'], 0, 1000)
        && lzMap(request.resource.data.shots, ['sq1','sq2','big','none'], 0, 5000)
        && lzMap(request.resource.data.first_look_ms, ['sq1','sq2','big'], -1, 90000)
        && lzMap(request.resource.data.gaze_ms, ['sq1','sq2','big','none'], 0, 90000)
        && lzMap(request.resource.data.zero_gaze_pct, ['sq1','sq2','big'], 0, 100)
        && lzMap(request.resource.data.triggers, ['blink','jaw','tap'], 0, 5000)
        && lzMap(request.resource.data.taps_grid, ['r0c0','r0c1','r0c2','r1c0','r1c1','r1c2','r2c0','r2c1','r2c2'], 0, 5000);
      allow update, delete: if false;
    }
```

Notes: create-only, `hasOnly`/`hasAll` keys, `created_at == request.time` (app sends `serverTimestamp()`), integer bounds (`first_look_ms` = -1 means the tile was never looked at), nothing ever goes to `scores`. Read is public so the dashboard can `onSnapshot` (aggregated counts only). Not run through the emulator (no Java on the build box).
