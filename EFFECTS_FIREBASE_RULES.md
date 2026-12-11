# Mango Catch · Effects Play (effects-play.html) — Firebase rule needed

Project: **mango-catch** only (no Steam-a project). The page never writes to `scores`.

Checked on 12 Dec 2026 with real anonymous requests: `effects_sessions` read **403**, create **403** (blocked by the catch-all deny).
Until the rule is published the game plays normally and the end card says "Saved on this device only."

Add inside `match /databases/{database}/documents { ... }`, **before** the catch-all. Helper prefix `fx` avoids clashing with `snInt`/`snMap`/`lzInt`/`lzMap`.

```
    function fxInt(v, mx) { return v is int && v >= 0 && v <= mx; }
    // Effects Play: one doc per round. nickname only for Entry Play (2-16 safe chars); no email, no account.
    match /effects_sessions/{docId} {
      allow read: if false;
      allow create: if request.resource.data.keys().hasOnly(['created_at','mode','nickname','score','caught','missed','gold','rotten','round_s'])
        && request.resource.data.keys().hasAll(['created_at','mode','score','caught','missed','gold','rotten','round_s'])
        && request.resource.data.created_at == request.time
        && request.resource.data.mode in ['quick', 'entry']
        && (request.resource.data.mode == 'entry') == ('nickname' in request.resource.data)
        && (!('nickname' in request.resource.data) || (request.resource.data.nickname is string && request.resource.data.nickname.matches('^[A-Za-z0-9 _.\\-]{2,16}$')))
        && fxInt(request.resource.data.score, 5000)
        && fxInt(request.resource.data.caught, 1000) && fxInt(request.resource.data.missed, 1000)
        && fxInt(request.resource.data.gold, 1000) && fxInt(request.resource.data.rotten, 1000)
        && fxInt(request.resource.data.round_s, 60);
      allow update, delete: if false;
    }
```

Read is closed (nicknames aren't shown publicly anywhere); open it to `if true` only if you build a public board. Not emulator-tested (no Java on the build box).
