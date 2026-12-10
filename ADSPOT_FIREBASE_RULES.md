# Firebase rules needed for `adspot.html` / `adspot-live.html`

**Status (checked Fri Dec 11 2026, ~1:40 AM IST, with real Firestore REST read + write calls on project `mango-catch`):**
`adspot_events` and `adspot_taps` both return `403 PERMISSION_DENIED` for read and write. The currently published rules only allow `scores`, and the catch-all denies everything else.
The game and dashboard handle this gracefully (the game still plays; the dashboard shows "Waiting for Firebase rule" and no numbers). Analytics (GA4/Clarity) is unaffected.

## What to publish
Firebase console → Firestore Database → Rules. **Add** these two `match` blocks inside `match /databases/{database}/documents { ... }` **above** the catch-all deny, and keep the existing `scores` rule untouched. Publish.

```
    // ---- adspot study (new collections only) ----
    match /adspot_events/{id} {
      allow read: if true;
      allow create: if request.resource.data.keys().hasOnly([
          'type','session','created_at','input','ua_mobile','vw','vh',
          'ad_no','side','kind','viewed','dwell_ms','source','t_ms',
          'score','best_streak','taps','ads','gaze_ready','gaze_l_ms','gaze_c_ms','gaze_r_ms'])
        && request.resource.data.type in ['session','ad','summary']
        && request.resource.data.session is string && request.resource.data.session.size() < 40;
      allow update, delete: if false;
    }
    match /adspot_taps/{id} {
      allow read: if true;
      allow create: if request.resource.data.keys().hasOnly([
          'session','created_at','final','n','adl','adr',
          'r0','r1','r2','r3','r4','r5','r6','r7','r8'])
        && request.resource.data.session is string && request.resource.data.session.size() < 40;
      allow update, delete: if false;
    }
```

Notes
- Data is aggregate only (side, dwell ms, tap-region counts, score). No video, images or personal data.
- `read: if true` lets the public dashboard (`adspot-live.html`) work without login, same as `scores`. Tighten later if the dashboard should be private.
- Once published, no code change is needed; open `adspot-live.html` and it goes from "Waiting for Firebase rule" to "Live".
