# Snake & Ladder (snake.html / snake-live.html) — Firebase rule needed

Project: **mango-catch** (Mango Catch project only; no Steam-a project is used).

Checked on 11 Dec 2026 with real requests against the published rules (anonymous, REST):

| Collection | Read | Create |
|---|---|---|
| `snake_sessions` | **403 PERMISSION_DENIED** | **403 PERMISSION_DENIED** |

The catch-all `match /{document=**} { allow read, write: if false; }` blocks it, so:
- `snake.html` plays normally, tries one write per round, gets denied, and keeps the round on the device only (GA4 still gets every event).
- `snake-live.html` shows **"Waiting for Firebase rule"** (and only this device's own rounds, clearly labelled) until the rule below is published.

## Rule block
Add inside `match /databases/{database}/documents { ... }` in `firestore.rules`, **before** the catch-all `match /{document=**}`:

```
    // Snake & Ladder: one aggregated doc per round (counts only; no video, no names)
    function snInt(v, mx) { return v is int && v >= 0 && v <= mx; }
    function snMap(m, ks, mx) {
      return m is map && m.keys().hasOnly(ks) && m.keys().hasAll(ks)
        && (ks.size() < 1 || snInt(m[ks[0]], mx)) && (ks.size() < 2 || snInt(m[ks[1]], mx))
        && (ks.size() < 3 || snInt(m[ks[2]], mx)) && (ks.size() < 4 || snInt(m[ks[3]], mx))
        && (ks.size() < 5 || snInt(m[ks[4]], mx)) && (ks.size() < 6 || snInt(m[ks[5]], mx))
        && (ks.size() < 7 || snInt(m[ks[6]], mx)) && (ks.size() < 8 || snInt(m[ks[7]], mx))
        && (ks.size() < 9 || snInt(m[ks[8]], mx));
    }
    match /snake_sessions/{docId} {
      allow read: if true;
      allow create: if request.resource.data.keys().hasOnly(['created_at','input','score','ladders','round_s','gaze_samples','gaze','taps_grid','taps_zone','collected','missed'])
        && request.resource.data.keys().hasAll(['created_at','input','score','ladders','round_s','gaze_samples','gaze','taps_grid','taps_zone','collected','missed'])
        && request.resource.data.created_at == request.time
        && request.resource.data.input in ['camera', 'touch']
        && snInt(request.resource.data.score, 5000)
        && snInt(request.resource.data.ladders, 100)
        && snInt(request.resource.data.round_s, 90)
        && snInt(request.resource.data.gaze_samples, 2000)
        && snMap(request.resource.data.gaze, ['top','bottom','left','right','center'], 2000)
        && snMap(request.resource.data.taps_zone, ['top','bottom','left','right','center'], 2000)
        && snMap(request.resource.data.taps_grid, ['r0c0','r0c1','r0c2','r1c0','r1c1','r1c2','r2c0','r2c1','r2c2'], 2000)
        && snMap(request.resource.data.collected, ['egg','milk','fruit_left','fruit_right'], 500)
        && snMap(request.resource.data.missed, ['fruit_left','fruit_right'], 500);
      allow update, delete: if false;
    }
```

Notes
- Create-only, `hasOnly` keys, `created_at == request.time` (the app sends `serverTimestamp()`), integer bounds, nothing is ever written to `scores`.
- Read is public so the dashboard can `onSnapshot` it (only aggregated counts live there).
- After publishing, play one round on snake.html: the end card says "Saved to the live dashboard ✓" and snake-live.html switches from "Waiting for Firebase rule" to "Live · Firebase".
