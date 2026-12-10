# Live dashboard (live.html) — Firebase rule needed

Checked on 11 Dec 2026 against the published rules of Firebase project **mango-catch** (the Mango Catch project; no Steam-a project is used):

| Collection | Read | Create |
|---|---|---|
| `scores` | 200 | (allowed by rules) |
| `obs_presence` | **403 PERMISSION_DENIED** | **403 PERMISSION_DENIED** |
| `obs_answers` | **403 PERMISSION_DENIED** | **403 PERMISSION_DENIED** |

So `observability.html` tries to write presence/answers, gets denied, and carries on (GA4 still records everything).
`live.html` shows **"Waiting for Firebase rule"** and no numbers until the rule below is published.

## Rule block to add inside `match /databases/{database}/documents { ... }` in `firestore.rules`
(before the catch-all `match /{document=**} { allow read, write: if false; }`)

```
    // Nod or Shake live dashboard: anonymous presence (one doc per viewer, random id, layout only)
    match /obs_presence/{vid} {
      allow read: if true;
      allow create, update: if vid.matches('^v_[a-z0-9]{6,20}$')
        && request.resource.data.keys().hasOnly(['layout', 'state', 'input', 'last_seen'])
        && request.resource.data.layout in ['1', '2']
        && request.resource.data.state in ['viewing', 'playing']
        && request.resource.data.input in ['camera', 'touch']
        && request.resource.data.last_seen == request.time;
      allow delete: if false;
    }
    // YES/NO answers (no names, no video)
    match /obs_answers/{docId} {
      allow read: if true;
      allow create: if request.resource.data.keys().hasOnly(['layout', 'question_id', 'answer', 'method', 'correct', 'reaction_ms', 'created_at'])
        && request.resource.data.layout in ['1', '2']
        && request.resource.data.answer in ['yes', 'no']
        && request.resource.data.method in ['nod', 'shake', 'tap']
        && request.resource.data.question_id is string && request.resource.data.question_id.size() <= 40
        && request.resource.data.reaction_ms is int && request.resource.data.reaction_ms >= 0 && request.resource.data.reaction_ms <= 60000
        && request.resource.data.created_at == request.time;
      allow update, delete: if false;
    }
```

Publishing needs a Firebase console/CLI login for the mango-catch project (the Firebase CLI on the box is not logged in).
Nothing is written to `scores`.
